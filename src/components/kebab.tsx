"use client";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { EllipsisVertical } from "lucide-react";
import { ErrorText, useAction, useApi } from "./client";
import { cn } from "./ui";

export type Item = { label: string; bad?: boolean } & ({ href: string } | { path: string; body?: Record<string, unknown>; method?: string; /** Asked before it is done. */ ask?: string; /** A page to open afterwards, where {id} is the answer's id. */ then?: string } | { run: () => void });
/** The three dots of a row. The list opens over the page, so a table never cuts it off. */
export function Kebab({ name, items, className }: { name: string; items: Item[]; className?: string }) {
  const api = useApi(), router = useRouter(), { run, busy, error } = useAction(), [at, setAt] = useState<{ right: number; top: number } | null>(null), box = useRef<HTMLDivElement>(null);
  useEffect(() => { if (!at) return; const off = () => setAt(null), d = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) off(); }, k = (e: KeyboardEvent) => { if (e.key === "Escape") off(); }; document.addEventListener("mousedown", d); document.addEventListener("keydown", k); const y = box.current?.getBoundingClientRect().top, moved = () => { if (box.current?.getBoundingClientRect().top !== y) off(); }; window.addEventListener("scroll", moved, { capture: true, passive: true }); return () => { document.removeEventListener("mousedown", d); document.removeEventListener("keydown", k); window.removeEventListener("scroll", moved, { capture: true }); }; }, [at]);
  if (!items.length) return null;
  const go = (i: Item) => { setAt(null); if ("href" in i) return router.push(i.href); if ("run" in i) return i.run(); if (i.ask && !confirm(i.ask)) return; void run(async () => { const r = await api<{ id?: string }>(i.path, { method: i.method, body: i.body ?? {} }); if (i.then) router.push(i.then.replace("{id}", r.id ?? "")); }, { refresh: !i.then }); };
  return <div ref={box} className={cn("relative inline-block", className)}><button type="button" disabled={busy} aria-haspopup="menu" aria-expanded={Boolean(at)} aria-label={`More for ${name}`} onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setAt(at ? null : { right: Math.max(8, document.documentElement.clientWidth - r.right), top: Math.min(r.bottom + 4, innerHeight - items.length * 44 - 20) }); }} className="grid size-10 place-items-center rounded-[10px] text-fg/85 hover:bg-white/10"><EllipsisVertical size={19} aria-hidden /></button>
    {at && <div role="menu" className="fixed z-50 min-w-48 rounded-[14px] border border-ember/40 bg-surface p-1.5 text-left shadow-2xl" style={at}>{items.map((i) => <button key={i.label} type="button" role="menuitem" onClick={() => go(i)} className={cn("flex min-h-11 w-full items-center rounded-[10px] px-3 text-left text-sm hover:bg-elevated", i.bad && "text-bad")}>{i.label}</button>)}</div>}
    {error && <div className="absolute right-0 top-11 z-40 w-64 rounded-[10px] bg-surface p-2"><ErrorText error={error} /></div>}</div>;
}
