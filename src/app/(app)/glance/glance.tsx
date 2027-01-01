"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { Activity, Banknote, Compass, Eye, EyeOff, Mic, RefreshCw, Sprout, Sun } from "lucide-react";
import { Button, cn } from "@/components/ui";
import { ErrorText, useAction, useApi, useApp, useReady } from "@/components/client";
import { saveLook } from "@/lib/phone";
import type { Choice, Detail, Kind, Tile } from "@/glance/glance";

const ICON = { morning: Sun, business: Banknote, growth: Sprout, radar: Compass, voice: Mic, activity: Activity }, FIVE = 5 * 60_000;
const ADD: [string, string, { kind: Kind; source?: string }][] = [["morning", "Morning briefing", { kind: "morning" }], ["business", "Live business", { kind: "business" }], ["path", "My next step: your path", { kind: "growth", source: "path" }], ["career", "My next step: your career", { kind: "growth", source: "career" }], ["market", "Opportunities: this business", { kind: "radar", source: "market" }], ["jobs", "Opportunities: my saved roles", { kind: "radar", source: "career" }], ["voice", "Talk to Torch", { kind: "voice" }], ["activity", "Agent activity", { kind: "activity" }]];
type Look = { tiles: Tile[]; at: string };

export function Glance({ first, pick }: { first: Look; pick: Choice }) {
  const api = useApi(), ready = useReady(), { user, workspaceId, studio, tz } = useApp(), { run, busy, error } = useAction();
  const [look, setLook] = useState(first), [late, setLate] = useState(false), [open, setOpen] = useState<Record<string, Detail>>({}), [edit, setEdit] = useState(false), at = useRef(Date.parse(first.at));
  const [what, setWhat] = useState("business"), [ws, setWs] = useState(workspaceId ?? ""), [room, setRoom] = useState<string>(studio ?? "business"), [mission, setMission] = useState("");
  const clock = (iso: string, day = false) => new Date(iso).toLocaleString("en-GB", { timeZone: tz, ...(day ? { day: "numeric", month: "long" } : {}), hour: "2-digit", minute: "2-digit" });
  const op = (name: string, b: Record<string, unknown> = {}) => run(async () => { setLook(await api<Look>("/api/glance", { body: { op: name, ...b } })); }, { refresh: false });
  const read = useCallback(async () => { try { const l = await api<Look>("/api/glance", { body: { op: "read" } }); at.current = Date.parse(l.at); setLook(l); setLate(false); } catch { setLate(true); } }, [api]);
  // Kept for the moment without a connection. A private tile leaves only its name there.
  useEffect(() => saveLook({ user, at: look.at, tiles: look.tiles.map((t) => ({ name: t.name, scope: t.scope, workspaceId: t.workspaceId, lines: t.detail?.lines ?? [t.line] })) }), [look, user]);
  // What was shown on a tap is covered again once the page is left or the phone is locked. Coming back after a while reads everything again.
  useEffect(() => { const f = () => { if (document.hidden) setOpen({}); else if (Date.now() - at.current > FIVE) void read(); }; document.addEventListener("visibilitychange", f); return () => document.removeEventListener("visibilitychange", f); }, [read]);
  const show = (id: string) => void run(async () => { const r = await api<{ detail: Detail }>("/api/glance", { body: { op: "show", id } }); setOpen((o) => ({ ...o, [id]: r.detail })); }, { refresh: false });
  /** Opens the page in the business and studio of this tile. The other tiles keep theirs. */
  const go = (t: Tile) => void run(async () => { if (t.workspaceId && t.workspaceId !== workspaceId) await api("/api/workspaces/select", { body: { workspaceId: t.workspaceId } }); if (t.studio && t.studio !== studio) await api("/api/prefs", { body: { studio: t.studio } }); window.location.assign(t.href); }, { refresh: false });
  const chosen = ADD.find(([k]) => k === what)![2], own = chosen.source === "career", missions = pick.workspaces.find((w) => w.id === ws)?.missions ?? [];
  const pill = (on: boolean) => cn("min-h-11 rounded-full border px-4 text-sm font-medium", on ? "border-ember bg-ember/10" : "border-line");

  if (!look.tiles.length && !edit) return <div inert={!ready}><p className="max-w-prose">Tiles for your briefing, your agents, your next step and a way to talk to Torch. Names and figures stay covered until you tap them.</p><div className="mt-4 flex flex-wrap gap-2"><Button disabled={busy} onClick={() => void op("usual", { workspaceId, studio })}>Use the usual four</Button><Button variant="secondary" onClick={() => setEdit(true)}>Choose myself</Button></div><ErrorText error={error} /></div>;
  return <div inert={!ready}>
    <p className={cn("flex flex-wrap items-center gap-x-4 gap-y-1 text-sm", late ? "text-warn" : "text-muted")} role="status">{late ? `Torch could not be reached. This is from ${clock(look.at)}.` : `Read at ${clock(look.at)}. It does not change by itself.`}<button type="button" className="inline-flex min-h-11 items-center gap-2 font-medium text-fg" onClick={() => void read()}><RefreshCw size={16} aria-hidden />Read again</button></p>
    <ul className="mt-2 grid grid-cols-2 gap-3 lg:grid-cols-4">{look.tiles.map((t, n) => { const I = ICON[t.kind], d = t.detail ?? open[t.id], lines = d ? (t.size === "small" ? d.lines.slice(0, 1) : t.size === "medium" ? d.lines.slice(0, 2) : d.lines) : [];
      return <li key={t.id} className={cn("min-w-0 rounded-[18px] border border-line bg-surface p-4", t.size !== "small" && "col-span-2", t.size === "large" && "lg:row-span-2")}><section aria-label={`${t.name}, ${t.scope}`} className="flex h-full flex-col">
        <h2 className="flex items-start gap-2 font-semibold leading-tight"><I size={18} className="mt-0.5 shrink-0 text-ember" aria-hidden /><span className="min-w-0 [overflow-wrap:anywhere]">{t.name}</span></h2><p className="mt-1 text-sm text-muted [overflow-wrap:anywhere]">{t.scope}</p>
        <div className="mt-3 flex-1 [overflow-wrap:anywhere]">{d ? lines.map((l, i) => <p key={i} className={i ? "mt-1 text-sm text-muted" : "font-medium"}>{l}</p>) : <p className="text-sm">{t.line}</p>}{d?.asOf && <p className={cn("mt-1 text-sm", d.old ? "text-warn" : "text-muted")}>{d.old ? "Old: from" : "From"} {clock(d.asOf, true)}</p>}</div>
        {!edit && <div className="mt-3 flex flex-wrap gap-2"><Button size="sm" variant="secondary" disabled={busy} onClick={() => go(t)}>{t.act}</Button>{t.privacy === "private" && t.kind !== "voice" && <Button size="sm" variant="ghost" disabled={busy} aria-expanded={Boolean(d)} onClick={() => (d ? setOpen(({ [t.id]: _gone, ...rest }) => rest) : show(t.id))}>{d ? <EyeOff size={16} aria-hidden /> : <Eye size={16} aria-hidden />}{d ? "Cover" : "Show"}</Button>}</div>}
        {edit && <div className="mt-3 grid gap-3 border-t border-line pt-3"><label><span className="label">Size</span><select className="input" value={t.size} disabled={busy} onChange={(e) => void op("set", { id: t.id, size: e.target.value })}><option value="small">Small</option><option value="medium">Medium</option><option value="large">Large</option></select></label><label><span className="label">Names and figures</span><select className="input" value={t.privacy} disabled={busy} onChange={(e) => void op("set", { id: t.id, privacy: e.target.value })}><option value="private">Covered until I tap</option><option value="shown">Always shown</option><option value="hidden">Never here</option></select></label><div className="flex flex-wrap gap-2">{n > 0 && <Button size="sm" variant="secondary" disabled={busy} onClick={() => void op("up", { id: t.id })}>Move up</Button>}<Button size="sm" variant="ghost" disabled={busy} onClick={() => void op("remove", { id: t.id })}>Remove</Button></div></div>}
      </section></li>; })}</ul>
    {edit && <section aria-label="Add a tile" className="mt-8 max-w-xl border-t border-line pt-5"><h2 className="text-lg font-semibold">Add a tile</h2><div className="mt-3 grid gap-4">
      <label><span className="label">What should it show?</span><select className="input" value={what} onChange={(e) => { setWhat(e.target.value); setMission(""); }}>{ADD.filter(([, , x]) => x.source !== "career" || pick.career).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
      {!own && pick.workspaces.length > 1 && <label><span className="label">For which business?</span><select className="input" value={ws} onChange={(e) => { setWs(e.target.value); setMission(""); }}>{pick.workspaces.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</select></label>}
      {what === "business" && missions.length > 0 && <label><span className="label">Which figures?</span><select className="input" value={mission} onChange={(e) => setMission(e.target.value)}><option value="">Confirmed payments, last 7 days</option>{missions.map((m) => <option key={m.id} value={m.id}>{m.title}</option>)}</select></label>}
      {!own && <div role="group" aria-label="Open it in"><span className="label">Open it in</span><div className="flex flex-wrap gap-2">{[["growth", "Growth Studio"], ["business", "Business Studio"]].map(([k, l]) => <button key={k} type="button" aria-pressed={room === k} className={pill(room === k)} onClick={() => setRoom(k!)}>{l}</button>)}</div></div>}
      <div><Button disabled={busy} onClick={() => void op("add", { ...chosen, ...(own ? {} : { workspaceId: ws, studio: room, missionId: mission || null }) })}>Add it</Button></div></div></section>}
    <ErrorText error={error} />
    <p className="mt-6"><Button variant="secondary" aria-pressed={edit} onClick={() => setEdit(!edit)}>{edit ? "Done" : "Change the tiles"}</Button></p>
    <p className="mt-4 max-w-prose text-sm text-muted">Tiles only open pages. You approve, pay and publish there, never here. A web app cannot put tiles on your phone&apos;s home screen; install Torch and open this page instead. Without a connection you see your last look, for up to three days. Signing out removes it.</p>
  </div>;
}
