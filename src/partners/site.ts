import { AppError } from "@/lib/errors";
import { checkEndpoint, safeRequest } from "@/lib/safe-http";

/** Reading a possible partner's own public pages, politely: their robots.txt is obeyed, nothing is signed in and no CAPTCHA is passed. */
const local = (h: string) => h === "localhost" || h === "127.0.0.1";
/** "https://www.Shop.example/x?y" and "shop.example" name the same partner. The port is kept only for local tests. */
export function hostOf(raw: string): string {
  const t = raw.trim(), u = checkEndpoint(/^[a-z]+:\/\//i.test(t) ? t : `https://${t}`), h = u.hostname.toLowerCase();
  if (local(h)) return u.host;
  if (!/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{1,61}$/.test(h) || u.port) throw new AppError("BAD_ENDPOINT", "Enter the partner's website, for example shop.example", 422);
  return h.replace(/^www\./, "");
}
export const originOf = (host: string) => (local(host.split(":")[0]!) ? `http://${host}` : `https://${host}`);
export const PATHS = ["/", "/about", "/about-us", "/contact", "/contact-us", "/partners", "/partner", "/partner-program", "/affiliates", "/affiliate", "/affiliate-program", "/wholesale", "/suppliers", "/resellers", "/distributors", "/dropshipping", "/developers", "/api", "/pricing", "/terms", "/shipping"];
const WANTED = /partner|affiliat|wholesale|supplier|reseller|distribut|dropship|developer|\bapi\b|contact|about|terms|shipping|commission|catalog/i;

const ENT: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "–", mdash: "—", rsquo: "’", lsquo: "‘", ldquo: "“", rdquo: "”", copy: "©", euro: "€", pound: "£" };
const decode = (s: string) => s.replace(/&(?:#(\d{1,7})|#x([0-9a-f]{1,6})|([a-z]+));/gi, (m, d: string, x: string, n: string) => { if (n) return ENT[n.toLowerCase()] ?? m; const c = d ? Number(d) : parseInt(x, 16); return c > 0 && c < 0x110000 && !(c >= 0xd800 && c < 0xe000) ? String.fromCodePoint(c) : " "; }).replaceAll(String.fromCharCode(0), " ");
const squash = (s: string) => s.replace(/\s+/g, " ").trim();
/** The words of a page as a visitor sees them. Hidden scripts, styles and comments are left out. */
export function readable(html: string, page: string) {
  const title = squash(decode(/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] ?? "")).slice(0, 200);
  const text = squash(decode(html.replace(/<!--[\s\S]*?-->/g, " ").replace(/<(script|style|noscript|template|svg|head)\b[\s\S]*?<\/\1>/gi, " ").replace(/<[^>]+>/g, " "))).slice(0, 20_000);
  const at = new URL(page), links = new Set<string>(), mails = new Set<string>();
  for (const m of html.matchAll(/<a\b[^>]*?href\s*=\s*["']([^"']{1,500})["'][^>]*>([\s\S]{0,300}?)<\/a>/gi)) {
    const to = decode(m[1]!);
    if (/^mailto:/i.test(to)) { mails.add(to.slice(7).split("?")[0]!); continue; }
    try { const u = new URL(to, at); if (u.origin === at.origin && u.pathname.length <= 200 && WANTED.test(`${u.pathname} ${m[2]!.replace(/<[^>]+>/g, " ")}`)) links.add(u.pathname); } catch { /* not a link */ }
  }
  for (const m of text.matchAll(/[a-z0-9._%+-]{1,64}@[a-z0-9.-]{3,190}\.[a-z]{2,24}/gi)) mails.add(m[0]);
  return { title, text, links: [...links].slice(0, 30), emails: [...mails].map((e) => e.trim().toLowerCase()).filter((e) => /^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,24}$/.test(e) && e.length <= 254 && !/^(no-?reply|donotreply|abuse|postmaster)@/.test(e)).slice(0, 10) };
}
/** Whether robots.txt lets everyone read this path. The longest matching rule wins; Allow wins a tie. */
export function mayRead(robots: string, path: string): boolean {
  let mine = false, inRules = false, best = -1, ok = true;
  for (const raw of robots.split(/\r?\n/)) {
    const m = /^\s*(user-agent|allow|disallow)\s*:\s*([^#]*)/i.exec(raw); if (!m) continue;
    const k = m[1]!.toLowerCase(), v = m[2]!.trim();
    if (k === "user-agent") { if (inRules) { mine = false; inRules = false; } if (v === "*") mine = true; continue; }
    inRules = true; if (!mine || !v) continue;
    const end = v.endsWith("$"), re = new RegExp(`^${v.replace(/\$$/, "").replace(/\*+/g, "*").slice(0, 300).split("*").map((p) => p.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*?")}${end ? "$" : ""}`);
    if (v.split("*").length <= 6 && re.test(path) && (v.length > best || (v.length === best && k === "allow"))) { best = v.length; ok = k === "allow"; }
  }
  return ok;
}
/** Many sites live only at www, so that name of the same site is tried when the bare one sends visitors on. */
export async function readPage(host: string, path: string) {
  try { return await readAt(host, path); } catch (e) { if (e instanceof AppError && ["MOVED", "UNREACHABLE"].includes(e.code) && !local(host.split(":")[0]!)) return readAt(`www.${host}`, path); throw e; }
}
async function readAt(host: string, path: string) {
  const base = originOf(host), url = new URL(path, base).toString();
  const get = async (u: string, maxBytes: number) => { try { return await safeRequest(u, { timeoutMs: 12_000, maxBytes, headers: { accept: "text/html,text/plain;q=0.8" } }); } catch (e) { if (e instanceof AppError && e.code === "REDIRECT_REFUSED") throw new AppError("MOVED", "This page sends visitors to another website", 502); throw e; } };
  const robots = await get(new URL("/robots.txt", base).toString(), 256 * 1024).then((r) => (r.status === 200 ? r.body : r.status >= 500 ? "User-agent: *\nDisallow: /" : "")).catch(() => "");
  if (!mayRead(robots, new URL(url).pathname)) throw new AppError("NOT_ALLOWED", "This website asks programs not to read this page. Look at it yourself", 403);
  const r = await get(url, 2 * 1024 * 1024);
  if (r.status === 200 && r.headers["content-type"] && !/text\/|html/i.test(r.headers["content-type"])) throw new AppError("NOT_A_PAGE", "This address is not a web page", 422);
  return { url, status: r.status, ...readable(r.body, url) };
}
