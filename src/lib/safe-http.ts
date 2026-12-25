import dns from "node:dns";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import { env } from "./env";
import { AppError } from "./errors";

/**
 * Outbound HTTP for untrusted third-party endpoints (external agents). Guards:
 * - https only (plain http only for loopback when AGENT_CONNECT_ALLOW_LOCAL is set, which is refused in production);
 * - the address is checked at connect time (custom lookup), so private, loopback, link-local and metadata addresses
 *   are refused even after DNS rebinding;
 * - no redirects, a hard timeout and a response size cap; no cookies or ambient credentials.
 */
export function isPrivateAddress(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split(".").map(Number) as [number, number];
    return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
  }
  const v = ip.toLowerCase();
  if (v.startsWith("::ffff:")) return isPrivateAddress(v.slice(7));
  return v === "::1" || v === "::" || v.startsWith("fc") || v.startsWith("fd") || v.startsWith("fe80") || v.startsWith("ff");
}

const allowLocal = () => Boolean(env().AGENT_CONNECT_ALLOW_LOCAL) && env().NODE_ENV !== "production";

export function checkEndpoint(raw: string): URL {
  let u: URL;
  try { u = new URL(raw); } catch { throw new AppError("BAD_ENDPOINT", "Enter a full https:// address", 422); }
  const local = u.hostname === "127.0.0.1" || u.hostname === "localhost";
  if (u.username || u.password) throw new AppError("BAD_ENDPOINT", "Addresses must not contain credentials", 422);
  if (u.protocol !== "https:" && !(local && allowLocal() && u.protocol === "http:")) throw new AppError("BAD_ENDPOINT", "External agents must use https://", 422);
  if (!local && (net.isIP(u.hostname) && isPrivateAddress(u.hostname))) throw new AppError("BAD_ENDPOINT", "Private network addresses are not allowed", 422);
  if (local && !allowLocal()) throw new AppError("BAD_ENDPOINT", "Local addresses are not allowed", 422);
  return u;
}

const guardedLookup: typeof dns.lookup = ((host: string, opts: dns.LookupOptions, cb: (err: NodeJS.ErrnoException | null, address: string | dns.LookupAddress[], family?: number) => void) => {
  dns.lookup(host, { ...opts, all: true }, (err, addrs) => {
    if (err) return cb(err, "", 0);
    const list = addrs as dns.LookupAddress[];
    const loopbackOk = allowLocal() && (host === "localhost" || host === "127.0.0.1");
    const bad = list.find((a) => isPrivateAddress(a.address) && !loopbackOk);
    if (bad || !list.length) return cb(Object.assign(new Error(`Blocked address for ${host}`), { code: "EBLOCKED" }), "", 0);
    if ((opts as { all?: boolean }).all) return cb(null, list);
    return cb(null, list[0]!.address, list[0]!.family);
  });
}) as never;

export type SafeResponse = { status: number; headers: http.IncomingHttpHeaders; body: string; /** When the server certificate ends, for https. */ certExpires?: Date | null };

export function safeRequest(url: string, init: { method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE"; headers?: Record<string, string>; body?: string; timeoutMs?: number; maxBytes?: number } = {}): Promise<SafeResponse> {
  const u = checkEndpoint(url);
  const timeoutMs = init.timeoutMs ?? 20000, maxBytes = init.maxBytes ?? 256 * 1024;
  const mod = u.protocol === "https:" ? https : http;
  return new Promise((resolve, reject) => {
    const req = mod.request(u, { method: init.method ?? "GET", headers: { "user-agent": "TorchGrowth-AgentConnect/1", ...(init.body ? { "content-length": String(Buffer.byteLength(init.body)) } : {}), ...init.headers }, lookup: guardedLookup, timeout: timeoutMs }, (res) => {
      if ((res.statusCode ?? 0) >= 300 && (res.statusCode ?? 0) < 400) { res.resume(); return reject(new AppError("REDIRECT_REFUSED", "The endpoint tried to redirect; redirects are not followed", 502)); }
      const cert = (res.socket as { getPeerCertificate?: () => { valid_to?: string } }).getPeerCertificate?.(), ends = cert?.valid_to ? new Date(cert.valid_to) : null;
      const certExpires = ends && !Number.isNaN(+ends) ? ends : null;
      const chunks: Buffer[] = []; let size = 0;
      res.on("data", (c: Buffer) => { size += c.length; if (size > maxBytes) { req.destroy(); reject(new AppError("RESPONSE_TOO_LARGE", `Response larger than ${Math.round(maxBytes / 1024)} KB`, 502)); } else chunks.push(c); });
      res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks).toString("utf8"), certExpires }));
      res.on("error", reject);
    });
    const timer = setTimeout(() => { req.destroy(); reject(new AppError("TIMEOUT", `No answer within ${Math.round(timeoutMs / 1000)} s`, 504)); }, timeoutMs);
    req.on("close", () => clearTimeout(timer));
    req.on("error", (e: NodeJS.ErrnoException) => reject(e instanceof AppError ? e : new AppError(e.code === "EBLOCKED" ? "BLOCKED_ADDRESS" : "UNREACHABLE", e.code === "EBLOCKED" ? "The endpoint resolves to a private or reserved address" : `Endpoint unreachable (${e.code ?? e.message})`, 502)));
    if (init.body) req.write(init.body);
    req.end();
  });
}
