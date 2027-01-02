"use client";
import Link from "next/link";
import { useState } from "react";
import { Check } from "lucide-react";
import { Button, cn } from "@/components/ui";
import { ErrorText, useAction, useApi } from "@/components/client";

export type Todo = { id: string | null; text: string; note?: string | null; done: boolean; href?: string; late?: boolean };
/** My own tasks are ticked here. What Torch found in the records goes away when it is done, so it opens the place instead. */
export function TodoList({ items, roomy }: { items: Todo[]; roomy?: boolean }) {
  const api = useApi(), { run, busy, error } = useAction(), [ticked, setTicked] = useState<Record<string, boolean>>({});
  const box = (on: boolean) => <span aria-hidden className={cn("grid size-5 shrink-0 place-items-center rounded-[5px] border-2", on ? "border-ok bg-ok text-black" : "border-fg/70")}>{on && <Check size={15} strokeWidth={4} />}</span>;
  return <><ul className="divide-y divide-line">{items.map((t, i) => { const done: boolean = (t.id ? ticked[t.id] : undefined) ?? t.done, text = <span className={cn("min-w-0 flex-1 text-[15px]", roomy ? "break-words" : "truncate", done && "text-muted line-through")}>{t.text}{t.note && roomy && <span className="block text-sm text-muted">{t.note}</span>}</span>, c = cn("flex w-full items-center gap-3 text-left", roomy ? "min-h-12 py-2" : "min-h-10 py-1.5");
    return <li key={t.id ?? i}>{t.id ? <button type="button" role="checkbox" aria-checked={done} disabled={busy} className={c} onClick={() => { const id = t.id!; setTicked((x) => ({ ...x, [id]: !done })); void run(async () => { try { await api("/api/rise", { body: { op: "task.state", id, state: done ? "open" : "done" } }); } catch (e) { setTicked((x) => ({ ...x, [id]: done })); throw e; } }); }}>{box(done)}{text}{done ? <span className="flex items-center gap-1 text-sm text-ok"><Check size={16} aria-hidden />Done</span> : t.late && <span className="text-sm text-warn">Late</span>}</button>
      : done ? <span className={c}>{box(true)}{text}<span className="flex items-center gap-1 text-sm text-ok"><Check size={16} aria-hidden />Done</span></span> : <Link href={t.href ?? "/today"} className={cn(c, "hover:text-ember")}>{box(false)}{text}</Link>}</li>; })}</ul><ErrorText error={error} /></>;
}
export function AddTodo() {
  const api = useApi(), { run, busy, error } = useAction(), [text, setText] = useState("");
  return <form className="mt-4" onSubmit={(e) => { e.preventDefault(); void run(async () => { await api("/api/rise", { body: { op: "task.add", kind: "task", text, due: null } }); setText(""); }); }}><label className="label" htmlFor="todo">Add a task</label><div className="flex gap-2"><input id="todo" className="input min-w-0 flex-1" maxLength={300} required value={text} onChange={(e) => setText(e.target.value)} placeholder="Call the printer about the flyers" /><Button type="submit" variant="primary" disabled={busy || !text.trim()}>Add</Button></div><ErrorText error={error} /></form>;
}
