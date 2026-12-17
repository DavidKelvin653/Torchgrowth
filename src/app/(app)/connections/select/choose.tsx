"use client";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui";
import { ErrorText, useAction, useApi } from "@/components/client";

export function ChooseAccount({ choiceId, options }: { choiceId: string; options: { sub: string; name: string; picture: string | null }[] }) {
  const api = useApi();
  const router = useRouter();
  const { run, busy, error } = useAction();
  return (
    <div>
      <ul className="space-y-2">{options.map((o) => (
        <li key={o.sub} className="flex items-center gap-3 rounded-[12px] border border-line p-3">
          {o.picture ? <img src={o.picture} alt="" className="size-10 rounded-full object-cover" /> : <span className="grid size-10 place-items-center rounded-full bg-elevated text-sm font-bold">{o.name.slice(0, 1)}</span>}
          <span className="min-w-0 flex-1 truncate font-semibold">{o.name}</span>
          <Button size="sm" variant="primary" disabled={busy} onClick={() => run(async () => { const r = await api<{ connectionId: string; outcome: string }>("/api/connections/select", { body: { choiceId, sub: o.sub } }); router.push(`/connections?result=${r.outcome}&id=${r.connectionId}`); }, { refresh: false })}>Connect</Button>
        </li>
      ))}</ul>
      <ErrorText error={error} />
    </div>
  );
}
