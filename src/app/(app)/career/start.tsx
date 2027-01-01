"use client";
import Link from "next/link";
import { useState } from "react";
import { Button, cn } from "@/components/ui";
import { ErrorText, Form } from "@/components/client";
import { CAREER_GOALS, GOALS, LIKES, recommend, ROLES, type Goal, type Like } from "@/career/catalogue";
import type { View } from "@/career/store";
import { row, useCareer } from "./op";

const pick = "flex min-h-14 w-full items-center rounded-[14px] border border-line px-4 py-3 text-left font-medium hover:border-ember/60 hover:bg-elevated";
/** What someone would like to achieve, then a role. Two taps are enough; everything else has a sensible start and can be changed later. */
export function Start() {
  const [goal, setGoal] = useState<Goal | null>(null), c = useCareer();
  if (goal) return <section className="mt-8"><Roles busy={c.busy} start={goal === "explore" ? "help" : "list"} onPick={(r, skills) => void c.op("start", { goal, ...r, skills })} /><ErrorText error={c.error} /><button className="mt-4 min-h-11 text-sm underline underline-offset-2" onClick={() => setGoal(null)}>Choose another goal</button></section>;
  return <section className="mt-8"><h2 className="text-xl font-semibold">What would you like to achieve?</h2>
    <div className="mt-4 grid gap-2 sm:grid-cols-2">{GOALS.filter((g) => !g.path).map((g) => <button key={g.id} className={pick} onClick={() => setGoal(g.id as Goal)}>{g.label}</button>)}</div>
    <p className="mt-8 text-sm text-muted">Rather start something of your own? You can do both.</p><div className="mt-2 flex flex-wrap gap-x-5">{GOALS.filter((g) => g.path).map((g) => <Link key={g.id} href="/path" className="inline-flex min-h-11 items-center text-sm font-medium underline underline-offset-2">{g.label}</Link>)}</div></section>;
}

type Role = { roleKey: string | null; role: string | null };
/** A role from the list, a role in someone's own words, or three to compare. */
function Roles({ onPick, busy, start, skills = [] }: { onPick: (r: Role, skills: string[]) => void; busy: boolean; start: "list" | "help"; skills?: string[] }) {
  const [how, setHow] = useState(start), [own, setOwn] = useState(""), [likes, setLikes] = useState<Like[]>([]), [phone, setPhone] = useState(false), [can, setCan] = useState<string[]>(skills), [fits, setFits] = useState<ReturnType<typeof recommend> | null>(null);
  const flip = <T,>(l: T[], x: T) => (l.includes(x) ? l.filter((y) => y !== x) : [...l, x]);
  if (how === "list") return <><h2 className="text-xl font-semibold">Which role are you aiming for?</h2><p className="mt-1 text-muted">You can change it at any time. Your work stays.</p>
    <Form className="mt-4 flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); const k = ROLES.find((r) => r.title.toLowerCase() === own.trim().toLowerCase()); if (own.trim()) onPick({ roleKey: k?.key ?? null, role: own.trim() }, can); }}><label className="min-w-0 flex-1 basis-60"><span className="label">Write it in your own words</span><input className="input" maxLength={120} value={own} onChange={(e) => setOwn(e.target.value)} /></label><Button variant="primary" disabled={busy || !own.trim()}>Use this</Button></Form>
    <p className="label mt-6">Or choose one</p><div className="flex flex-wrap gap-2">{ROLES.map((r) => <button key={r.key} disabled={busy} title={r.about} onClick={() => onPick({ roleKey: r.key, role: r.title }, can)} className="min-h-11 rounded-full border border-line px-4 text-sm hover:border-ember/60 hover:bg-elevated">{r.title}</button>)}</div>
    <Button className="mt-6" onClick={() => setHow("help")}>I am not sure, help me choose</Button></>;
  if (fits) return <><h2 className="text-xl font-semibold">Three to compare</h2><p className="mt-1 text-sm text-muted">Chosen with fixed rules from what you tapped. Torch does not know how many jobs there are near you.</p>
    <ul className="mt-5 divide-y divide-line border-y border-line">{fits.map((f) => <li key={f.role.key} className="py-5"><h3 className="text-lg font-semibold">{f.role.title}</h3><p className="mt-1">{f.role.about}</p><p className="mt-2 text-sm"><b className="font-medium">Why this one: </b>{f.because.join(" ")}</p>{f.but && <p className="mt-1 text-sm text-warn">{f.but}</p>}<p className="mt-1 text-sm text-muted">You would still learn {f.missing.join(", ") || "nothing on our list"}. First small step: {f.role.first}</p><Button className="mt-3" variant="primary" disabled={busy} onClick={() => onPick({ roleKey: f.role.key, role: f.role.title }, can)}>Aim for this</Button></li>)}</ul>
    <div className="mt-4 flex flex-wrap gap-2"><Button onClick={() => setFits(null)}>Change my answers</Button><Button onClick={() => { setFits(null); setHow("list"); }}>See all roles</Button></div></>;
  const offer = [...new Set(ROLES.flatMap((r) => r.skills))];
  return <><h2 className="text-xl font-semibold">What do you enjoy?</h2><p className="mt-1 text-muted">Choose as many as you like.</p>
    <Form className="mt-4" onSubmit={(e) => { e.preventDefault(); setFits(recommend({ likes, skills: can, phoneOnly: phone })); }}>
      <div className="grid sm:grid-cols-2">{(Object.entries(LIKES) as [Like, string][]).map(([k, l]) => <label key={k} className={row}><input type="checkbox" className="size-5" checked={likes.includes(k)} onChange={() => setLikes(flip(likes, k))} />{l}</label>)}</div>
      <details className="mt-4 border-t border-line pt-2"><summary className="min-h-11 cursor-pointer py-2.5 font-medium">I can already do some things{can.length ? ` (${can.length})` : ""}</summary><div className="flex flex-wrap gap-2 pt-2">{offer.map((s) => <button type="button" key={s} aria-pressed={can.includes(s)} onClick={() => setCan(flip(can, s))} className={cn("min-h-11 rounded-full border px-4 text-sm", can.includes(s) ? "border-ember bg-ember/10" : "border-line")}>{s}</button>)}</div></details>
      <label className={cn(row, "mt-3")}><input type="checkbox" className="size-5" checked={phone} onChange={(e) => setPhone(e.target.checked)} />I only have a phone</label>
      <div className="mt-5 flex flex-wrap gap-2"><Button variant="primary">Show me three</Button><Button type="button" onClick={() => setHow("list")}>I know my role</Button></div></Form></>;
}
export function Find({ me }: { me: View }) {
  const c = useCareer(), k = me.career; return <><Roles busy={c.busy} start="help" skills={me.skills.filter((s) => s.level === "can").map((s) => s.name)} onPick={async (r) => { if (await c.op("target", { goal: k.goal, ...r, place: k.place, mode: k.mode, minutes: k.minutes })) c.router.push("/career"); }} /><ErrorText error={c.error} /></>;
}
export const goalLabel = (g: string) => GOALS.find((x) => x.id === g)?.label ?? "";
export const goals = CAREER_GOALS;
