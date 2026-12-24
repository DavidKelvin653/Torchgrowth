"use client";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui";
import { ErrorText, useAction, useApi } from "@/components/client";

export type PackView = { id: string; industry: string; role: string; teach: string[]; agent: { handle: string; name: string; icon: string; color: string; config: unknown }; have: string | null };
export function Packs({ packs }: { packs: PackView[] }) {
  const api = useApi();
  const router = useRouter();
  const { run, busy, error } = useAction();
  return <><ul className="divide-y divide-line text-sm">{packs.map((p) => <li key={p.id} className="py-3"><details><summary className="flex cursor-pointer list-none items-center gap-3"><span aria-hidden className="text-xl">{p.agent.icon}</span><span className="min-w-0"><b className="block font-medium">{p.industry}</b><span className="block text-muted">{p.role}</span></span></summary>
    <div className="mt-2 pl-9"><p className="text-muted">Teach it: {p.teach.join(", ").toLowerCase()}.</p>{p.have ? <a className="mt-2 inline-block text-ember" href={`/builder?a=${p.have}`}>Open your {p.agent.name}</a> : <Button size="sm" className="mt-2" disabled={busy} onClick={() => void run(async () => { const a = await api<{ id: string }>("/api/builder", { body: { op: "create", agent: { ...p.agent, note: `Industry starter: ${p.industry}` } } }); router.push(`/builder?a=${a.id}`); })}>Add as draft</Button>}</div></details></li>)}</ul><ErrorText error={error} /></>;
}
