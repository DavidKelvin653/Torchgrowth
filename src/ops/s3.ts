import { createHash, createHmac } from "node:crypto";
import { createReadStream } from "node:fs";
import http from "node:http";
import https from "node:https";
import { checkEndpoint } from "@/lib/safe-http";

/** Outside storage that speaks S3: Cloudflare R2, Backblaze B2, Amazon and others. Only what backups need. */
export type Store = { endpoint: string; region: string; bucket: string; keyId: string; secret: string };
const hex = (d: string | Buffer) => createHash("sha256").update(d).digest("hex"), mac = (k: string | Buffer, d: string) => createHmac("sha256", k).update(d).digest(), EMPTY = hex("");
/** AWS Signature Version 4, headers only. Checked against Amazon's published example. */
export function signature(s: Pick<Store, "region" | "keyId" | "secret">, method: string, path: string, headers: Record<string, string>, bodyHash: string, stamp: string) {
  const names = Object.keys(headers).sort(), day = stamp.slice(0, 8), scope = `${day}/${s.region}/s3/aws4_request`;
  const request = [method, path, "", ...names.map((n) => `${n}:${headers[n]!.trim()}`), "", names.join(";"), bodyHash].join("\n");
  const key = mac(mac(mac(mac(`AWS4${s.secret}`, day), s.region), "s3"), "aws4_request");
  return `AWS4-HMAC-SHA256 Credential=${s.keyId}/${scope},SignedHeaders=${names.join(";")},Signature=${mac(key, ["AWS4-HMAC-SHA256", stamp, scope, hex(request)].join("\n")).toString("hex")}`;
}
type Body = { text: string } | { file: string; bytes: number; sha256: string };
function send(s: Store, method: "PUT" | "HEAD" | "DELETE", key: string, body?: Body): Promise<{ status: number; length: number }> {
  const u = checkEndpoint(s.endpoint), path = `/${[s.bucket, ...key.split("/")].map(encodeURIComponent).join("/")}`, stamp = new Date().toISOString().replace(/[-:]|\.\d{3}/g, "");
  const hash = !body ? EMPTY : "file" in body ? body.sha256 : hex(body.text), signed = { host: u.host, "x-amz-content-sha256": hash, "x-amz-date": stamp };
  return new Promise((done, fail) => {
    const req = (u.protocol === "https:" ? https : http).request({ protocol: u.protocol, hostname: u.hostname, port: u.port || undefined, method, path, timeout: 60_000, headers: { ...signed, authorization: signature(s, method, path, signed, hash, stamp), ...(body ? { "content-length": String("file" in body ? body.bytes : Buffer.byteLength(body.text)) } : {}) } }, (res) => { res.resume(); res.on("end", () => done({ status: res.statusCode ?? 0, length: Number(res.headers["content-length"] ?? -1) })); });
    req.on("timeout", () => req.destroy(new Error("The storage did not answer"))); req.on("error", fail);
    if (body && "file" in body) createReadStream(body.file).on("error", (e) => req.destroy(e)).pipe(req); else req.end(body?.text);
  });
}
const why = (status: number) => (status === 401 || status === 403 ? "The storage refused the key" : status === 404 ? "The storage does not know this bucket" : status >= 300 && status < 400 ? "The storage is at another address or region" : `The storage answered with error ${status}`);
/** Counts as kept away only when the storage confirms the size. */
export async function putFile(s: Store, key: string, f: { file: string; bytes: number; sha256: string }) {
  if (f.bytes > 5 * 1024 ** 3) throw new Error("The backup is larger than 5 GB, more than one upload can hold");
  const r = await send(s, "PUT", key, f); if (r.status !== 200) throw new Error(why(r.status));
  const h = await send(s, "HEAD", key); if (h.status !== 200 || h.length !== f.bytes) throw new Error("The storage did not keep the whole file");
}
export async function removeFile(s: Store, key: string) { const r = await send(s, "DELETE", key); if (![200, 204, 404].includes(r.status)) throw new Error(why(r.status)); }
/** Writes, checks and removes a small file, before anything depends on the storage. */
export async function tryStore(s: Store) { const key = `torch-check-${Date.now()}.txt`, r = await send(s, "PUT", key, { text: "Torch Growth storage check" }); if (r.status !== 200) throw new Error(why(r.status)); const h = await send(s, "HEAD", key); if (h.status !== 200) throw new Error("The storage took a file but does not show it again"); await removeFile(s, key); }
