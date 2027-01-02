"use client";
import { usePathname, useRouter } from "next/navigation";
import { useState } from "react";
import type { Flags } from "@/network/network";
import { BriefcaseBusiness, Rocket } from "lucide-react";
import { STUDIOS, STUDIO_IDS, areaIn, homeStudio, type StudioId } from "@/lib/studios";
import { Button, cn } from "./ui";
import { ErrorText, useAction, useApi, useApp, useReady } from "./client";

const ICONS = { growth: Rocket, business: BriefcaseBusiness };
/** Where someone was in each studio, on this device and for this brand only. */
function useOpenStudio() {
  const api = useApi(), router = useRouter(), path = usePathname(), { user, workspaceId, studio } = useApp(), { run, busy, error } = useAction();
  const key = (s: StudioId) => `torch:view:${user}:${workspaceId}:${s}`;
  const open = (to: StudioId, remember?: boolean, stay = false, page?: string) => void run(async () => {
    let last = "/";
    try { if (studio && areaIn(studio, path)) sessionStorage.setItem(key(studio), path + window.location.search); last = sessionStorage.getItem(key(to)) ?? "/"; } catch { /* storage is off: start in the Arena */ }
    await api("/api/prefs", { body: { studio: to, ...(remember === undefined ? {} : { studioNext: remember }) } });
    if (page) router.push(page); else if (!stay && last !== path + window.location.search) router.push(last);
    router.refresh();
  });
  return { open, busy, error };
}

/** Always in the header. Switching changes the menus: the brand, its records and everybody's rights stay the same. */
export function StudioSwitch({ className }: { className?: string }) {
  const { studio } = useApp(), { open, busy, error } = useOpenStudio(), ready = useReady(); if (!studio) return null;
  return <div className={className}><div role="group" aria-label="Studio" inert={!ready} className="grid grid-cols-2 gap-1 rounded-[12px] bg-elevated p-1">
    {STUDIO_IDS.map((s) => { const I = ICONS[s]; return <button key={s} type="button" disabled={busy} aria-pressed={studio === s} onClick={() => { if (s !== studio) open(s); }} className={cn("flex min-h-10 items-center justify-center gap-2 whitespace-nowrap rounded-[9px] px-3 text-sm font-medium text-muted", studio === s && "bg-surface text-fg shadow")}><I size={16} aria-hidden className={studio === s ? "text-ember" : undefined} />{STUDIOS[s].name.replace(" Studio", "")}<span className="sr-only"> Studio</span></button>; })}</div><ErrorText error={error} /></div>;
}

/** A link from elsewhere opens every page in any studio. This says where the page belongs. */
export function OtherStudio() {
  const { studio } = useApp(), path = usePathname(), { open, busy, error } = useOpenStudio(), other = studio && homeStudio(studio, path); if (!other) return null;
  return <div className="mb-6 border-b border-line pb-3"><p className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm text-muted">This page is part of {STUDIOS[other].name}.<Button type="button" size="sm" disabled={busy} onClick={() => open(other, undefined, true)}>Switch to it</Button></p><ErrorText error={error} /></div>;
}

export function StudioChoice({ name }: { name: string }) {
  const { open, busy, error } = useOpenStudio(), ready = useReady(), [next, setNext] = useState(false);
  return <div className="mx-auto w-full max-w-4xl py-6 sm:py-14"><h1 className="text-balance text-3xl font-semibold leading-tight tracking-tight sm:text-4xl">Where do you want to work?</h1><p className="mt-2 text-muted">Both open {name}, with the same agents and records. You can switch at any time.</p>
    <div inert={!ready} className="mt-8 grid gap-4 sm:grid-cols-2">{STUDIO_IDS.map((s) => { const x = STUDIOS[s], I = ICONS[s]; return <button key={s} type="button" disabled={busy} onClick={() => open(s, next)} className="group flex min-h-44 flex-col rounded-[18px] border border-line bg-surface p-6 text-left transition-colors hover:border-ember/60 disabled:opacity-60 sm:min-h-64"><I size={28} className="text-ember" aria-hidden /><span className="mt-4 block text-2xl font-semibold tracking-tight">{x.name}</span><span className="mt-1 block text-muted">{x.about}</span><span className="mt-auto block pt-5 font-medium text-ember">{x.open}</span></button>; })}</div>
    <p className="mt-5"><button type="button" disabled={busy || !ready} onClick={() => open("growth", next, false, "/path")} className="min-h-11 text-left font-medium text-ember">I&apos;m not sure where to start</button></p>
    <label className="mt-2 flex min-h-11 items-center gap-3 text-sm"><input type="checkbox" className="size-5" checked={next} onChange={(e) => setNext(e.target.checked)} />Open the same one next time</label><ErrorText error={error} /></div>;
}

export function StudiosPreview({ on }: { on: boolean }) {
  const api = useApi(), router = useRouter(), { run, busy, error } = useAction();
  return <><label className="flex items-start gap-3"><input type="checkbox" role="switch" className="mt-1 size-5 shrink-0" disabled={busy} checked={on} onChange={(e) => { const to = e.target.checked; void run(async () => { await api("/api/system/studios", { body: { on: to } }); router.refresh(); }); }} /><span><span className="block font-medium">Show two studios</span><span className="block text-sm text-muted">Everybody here chooses between Growth Studio and Business Studio. Only the menus change. Switch it off and the menus are as before.</span></span></label><ErrorText error={error} /></>;
}

/** Doors for the whole installation, all closed at first. Groups and skills stand inside the network, meetings inside groups. */
export function NetworkSwitches({ f }: { f: Flags }) {
  const api = useApi(), router = useRouter(), { run, busy, error } = useAction(), set = (x: Partial<Flags>) => void run(async () => { await api("/api/system/network", { body: { op: "flags", ...f, ...x } }); router.refresh(); });
  const one = (k: keyof Flags, name: string, text: string, inner = false) => <label className={cn("flex items-start gap-3", inner && "ml-8")}><input type="checkbox" role="switch" className="mt-1 size-5 shrink-0" disabled={busy} checked={f[k]} onChange={(e) => set({ [k]: e.target.checked })} /><span><span className="block font-medium">{name}</span><span className="block text-sm text-muted">{text}</span></span></label>;
  return <div className="mt-5 grid gap-3 border-t border-line pt-4">{one("members", "Open the member network", "Members can write requests and ask for introductions. You check first requests, suspicious ones and reports, so open it only if somebody looks every day.")}{f.members && <>{one("groups", "Groups", "Members start small groups and write in them. You read each new group first.", true)}{f.groups && one("events", "Meetings of groups", "Members plan meetings. Torch organises and checks none of them.", true)}{one("reviews", "Skills looked at by others", "Members you let look at work say which skill somebody showed. You decide on objections.", true)}</>}{one("helpers", "Show “Help elsewhere”", "TorchForge, Infarate and others, with a text to take there. Torch is not connected to them and sends nothing.")}<ErrorText error={error} /></div>;
}

/** Listening reads what people say about a subject and prepares answers. It posts nothing. */
export function ListenSwitch({ on }: { on: boolean }) {
  const api = useApi(), router = useRouter(), { run, busy, error } = useAction();
  return <><label className="mt-5 flex items-start gap-3 border-t border-line pt-4"><input type="checkbox" role="switch" className="mt-1 size-5 shrink-0" disabled={busy} checked={on} onChange={(e) => void run(async () => { await api("/api/system/listen", { body: { on: e.target.checked } }); router.refresh(); })} /><span><span className="block font-medium">Open Listening</span><span className="block text-sm text-muted">Torch ranks discussions that people paste or that the trackers found, and prepares an answer. It posts nothing by itself.</span></span></label><ErrorText error={error} /></>;
}

/** How many AI coaching credits may be given out on the career pages, over everybody. The AI cost is paid by each person's own business. */
export function CareerCredits({ cap, given }: { cap: number; given: number }) {
  const api = useApi(), router = useRouter(), { run, busy, error } = useAction(), [n, setN] = useState(String(cap));
  return <form className="mt-5 border-t border-line pt-4" onSubmit={(e) => { e.preventDefault(); void run(async () => { await api("/api/system/careers", { body: { cap: Number(n) } }); router.refresh(); }); }}><label><span className="label">Coaching credits to give out in total</span><span className="flex gap-2"><input className="input" type="number" inputMode="numeric" min={0} max={100000} value={n} onChange={(e) => setN(e.target.value)} /><Button disabled={busy || n === "" || Number(n) === cap}>Save</Button></span></label><p className="mt-2 text-sm text-muted">For new people on Your career. 0 gives none. {given} given out so far. One credit is one answer read by the AI model of the person&apos;s own business, within its limits.</p><ErrorText error={error} /></form>;
}
