import { AppError } from "@/lib/errors";
import { masked } from "@/lib/private-data";
import { safeRequest } from "@/lib/safe-http";
import { skillsIn } from "./catalogue";
import { readPage, type Found } from "./rules";

export type Get = (url: string) => Promise<{ status: number; body: string }>;
/** One public page that the person named, read once. No sign-in, no cookies, no following of redirects, and never an address inside our own network. */
const fetchPage: Get = (url) => safeRequest(url, { headers: { "user-agent": "TorchGrowth/1 (reads one page that a person saved)", accept: "text/html,application/json" }, timeoutMs: 12_000, maxBytes: 2_000_000 });
/** These sites do not allow pages to be read by programs. */
const CLOSED = /(^|\.)(linkedin|indeed|glassdoor|facebook|instagram)\.[a-z.]+$/i;
const paste = (why: string) => new AppError("PASTE", `${why} Copy the text from the page and paste it here instead.`, 422);

export async function readLink(url: string, what: "job", get?: Get): Promise<Found>;
export async function readLink(url: string, what: "project", get?: Get): Promise<Record<string, unknown>>;
export async function readLink(url: string, what: "job" | "project", get: Get = fetchPage): Promise<Found | Record<string, unknown>> {
  const u = new URL(url), host = u.hostname.toLowerCase(), repo = what === "project" && (host === "github.com" || host === "www.github.com") ? /^\/([\w.-]+)\/([\w.-]+?)(?:\.git)?(?:\/|$)/.exec(u.pathname) : null;
  if (CLOSED.test(host)) throw paste("This site does not let programs read its pages.");
  const ask = async (x: string) => { try { return await get(x); } catch (e) { throw paste(e instanceof AppError && e.code === "REDIRECT_REFUSED" ? "This link leads on to another page." : "Torch could not open this page."); } };
  if (repo) {
    const r = await ask(`https://api.github.com/repos/${repo[1]}/${repo[2]}`); if (r.status !== 200) throw paste(r.status === 404 ? "This project is private or does not exist." : "GitHub did not answer.");
    const d = JSON.parse(r.body) as { name?: string; description?: string | null; language?: string | null; topics?: string[]; created_at?: string; pushed_at?: string; fork?: boolean }, text = [d.description, d.language, ...(d.topics ?? [])].filter(Boolean).join(", ");
    return { title: (d.name ?? repo[2]!).replace(/[-_]+/g, " ").slice(0, 160), problem: masked(d.description ?? "").slice(0, 2000), did: "", tools: [...new Set([...skillsIn(text), ...(d.language && !skillsIn(d.language).length ? [d.language] : []), "Git"])], from: d.created_at?.slice(0, 7), to: d.pushed_at?.slice(0, 7), note: d.fork ? "This is a copy of someone else's project. Say what you changed yourself." : "GitHub shows what the project is. It does not show what you did, so write that yourself." };
  }
  const r = await ask(url); if (r.status === 404 || r.status === 410) { if (what === "job") return { gone: true }; throw paste("This page does not exist any more."); } if (r.status !== 200) throw paste("Torch could not open this page.");
  const f = readPage(r.body); if (what === "job") { if (!f.title && !f.body) throw paste("There was nothing to read on this page."); return f; }
  return { title: f.title?.slice(0, 160) ?? "", problem: "", did: "", tools: skillsIn(f.body ?? ""), note: "Torch found the page. Write yourself what you did." };
}
