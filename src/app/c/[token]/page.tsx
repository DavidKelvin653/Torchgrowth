import { headers } from "next/headers";
import { rateLimit } from "@/lib/auth";
import { sha256Hex } from "@/lib/crypto";
import { masked } from "@/lib/private-data";
import { study } from "@/career/files";
import { when } from "@/career/rules";
import { openShare } from "@/career/store";

export const dynamic = "force-dynamic";
export const metadata = { title: { absolute: "Shared portfolio" }, robots: { index: false, follow: false }, referrer: "no-referrer" as const, manifest: null, other: { "torch-public": "1" } };

/** What one reader sees: only what the person ticked, read fresh, until they stop it or it ends. */
export default async function Shared({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params, ip = ((await headers()).get("x-forwarded-for") ?? "local").split(",")[0]!.trim(), s = (await rateLimit(`career-link:${sha256Hex(ip).slice(0, 24)}`, 120, 900)) ? await openShare(token) : null, g = "text-[#5b5e66]";
  if (!s) return <main className="mx-auto min-h-dvh max-w-md bg-[#fff] px-6 py-16 text-[#17181b]"><h1 className="text-3xl font-semibold tracking-tight">This link does not work any more</h1><p className={`mt-2 ${g}`}>It has ended or was stopped. Ask the person who sent it for a new one.</p></main>;
  return <main className="min-h-dvh bg-[#fff] px-5 py-10 text-[#17181b] sm:py-16"><div className="mx-auto max-w-2xl"><header><h1 className="text-balance text-4xl font-semibold tracking-tight">{s.name || "Portfolio"}</h1>{s.headline && <p className={`mt-1 text-lg ${g}`}>{s.headline}</p>}{s.about && <p className="mt-4 whitespace-pre-wrap">{masked(s.about)}</p>}{s.contact.length > 0 && <ul className="mt-3 flex flex-wrap gap-x-5 gap-y-1">{s.contact.map((c) => <li key={c} className="break-all">{/^https?:/.test(c) ? <a className="underline" href={c} rel="noreferrer noopener nofollow">{c.replace(/^https?:\/\//, "")}</a> : c}</li>)}</ul>}</header>
    {s.items.map((i) => <article key={i.id} className="mt-10 border-t border-[#dedcd6] pt-6"><h2 className="text-2xl font-semibold">{masked(i.title)}</h2><p className={g}>{[i.org && masked(i.org), when(i), i.tools.join(", ")].filter(Boolean).join(", ")}</p>{study(i).map(([k, v]) => <div key={k} className="mt-4"><h3 className="font-semibold">{k}</h3><p className="whitespace-pre-wrap break-words">{v}</p></div>)}{i.link && <p className="mt-4"><a className="underline" href={i.link} rel="noreferrer noopener nofollow">See it</a></p>}</article>)}
    {s.skills.length > 0 && <section className="mt-10 border-t border-[#dedcd6] pt-6"><h2 className="text-2xl font-semibold">Skills</h2><ul className="mt-3 divide-y divide-[#dedcd6]">{s.skills.map((k) => <li key={k.name} className="flex flex-wrap justify-between gap-x-4 py-2"><span className="font-medium">{k.name}</span><span className={g}>{k.state}</span>{k.seen && <span className="w-full text-sm">{k.seen}</span>}</li>)}</ul></section>}
    <footer className={`mt-12 border-t border-[#dedcd6] pt-4 text-sm ${g}`}>Written by {s.name || "the person who sent this"}, who says it is true. {s.skills.some((k) => k.seen) ? "Nobody has checked it, except where it says that somebody looked. That is no certificate." : "Nobody has checked it."} Made for {s.recipient}, until {new Date(s.expires).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" })}.</footer></div></main>;
}
