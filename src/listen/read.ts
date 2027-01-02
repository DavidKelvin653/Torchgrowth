import { masked } from "@/lib/private-data";
import { safeRequest } from "@/lib/safe-http";
import { canonical, host, type Seen } from "./rules";

export type Get = (url: string) => Promise<{ status: number; body: string }>;
/** One public page that a person named, read once: no sign-in, no cookies, no following of redirects, never an address inside our own network. */
const fetchPage: Get = (url) => safeRequest(url, { headers: { "user-agent": "TorchGrowth/1 (reads one page that a person saved)", accept: "text/html,application/json" }, timeoutMs: 12_000, maxBytes: 2_000_000 });
/** They allow programs only through an access of their own, which is not connected. The person pastes the text. */
const CLOSED = /(^|\.)(reddit|linkedin|facebook|instagram|tiktok|x|twitter|threads|youtube|quora|discord|glassdoor)\.(com|net|gg)$/i;
export type Got = { ok: true; seen: Partial<Seen> & { title: string; body: string } } | { ok: false; gone?: boolean; why: string };
const text = (h: string) => h.replace(/<(script|style|noscript|svg|nav|footer|header|form)\b[\s\S]*?<\/\1>/gi, " ").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&#0?39;|&rsquo;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
const tag = (h: string, name: string) => { const m = new RegExp(`<meta[^>]+(?:property|name)=["']${name}["'][^>]*>`, "i").exec(h)?.[0]; return m ? text(/content=["']([^"']*)["']/i.exec(m)?.[1] ?? "") : ""; };
const day = (s: string | undefined | null) => { const d = s ? new Date(s) : null; return d && !Number.isNaN(d.getTime()) ? d.toISOString().slice(0, 10) : null; };

export async function readPage(url: string, get: Get = fetchPage): Promise<Got> {
  const at = canonical(url); if (!at) return { ok: false, why: "This is not a web address." };
  const h = host(at)!, issue = h === "github.com" ? /^\/([\w.-]+)\/([\w.-]+)\/(?:issues|pull)\/(\d+)/.exec(new URL(at).pathname) : null;
  if (CLOSED.test(h)) return { ok: false, why: "This site does not let programs read its pages." };
  let r: { status: number; body: string }; try { r = await get(issue ? `https://api.github.com/repos/${issue[1]}/${issue[2]}/issues/${issue[3]}` : at); } catch { return { ok: false, why: "Torch could not open this page." }; }
  if (r.status === 404 || r.status === 410) return { ok: false, gone: true, why: "This page does not exist any more." };
  if (r.status === 401 || (r.status === 403 && !issue)) return { ok: false, why: "This page is not public." };
  if (r.status === 429 || r.status === 403) return { ok: false, why: "The site asks us to come back later." };
  if (r.status !== 200) return { ok: false, why: "Torch could not open this page." };
  if (issue) { try { const d = JSON.parse(r.body) as { title?: string; body?: string | null; created_at?: string }; return { ok: true, seen: { title: masked(d.title ?? "").slice(0, 200), body: masked(d.body ?? "").slice(0, 4000), published_on: day(d.created_at) } }; } catch { return { ok: false, why: "GitHub did not answer as expected." }; } }
  const title = tag(r.body, "og:title") || text(/<title[^>]*>([\s\S]*?)<\/title>/i.exec(r.body)?.[1] ?? ""), main = text(/<(article|main)\b[^>]*>([\s\S]*?)<\/\1>/i.exec(r.body)?.[2] ?? "") || tag(r.body, "og:description") || tag(r.body, "description");
  if (!title && !main) return { ok: false, why: "There was nothing to read on this page." };
  return { ok: true, seen: { title: masked(title).slice(0, 200), body: masked(main).slice(0, 4000), published_on: day(tag(r.body, "article:published_time") || /<time[^>]+datetime=["']([^"']+)/i.exec(r.body)?.[1]) } };
}
