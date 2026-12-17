import { BrainCircuit } from "lucide-react";
import { requireWs } from "@/lib/page";
import { listMemories, MEMORY_KINDS } from "@/agents/memory";
import { Badge, Card, CardTitle, Empty, PageHeader, fmtDate } from "@/components/ui";
import { AddMemory, MemoryActions } from "./forms";

export const metadata = { title: "Business Memory" };

const SOURCE: Record<string, string> = { owner: "You", conversation: "From a conversation", mission: "Mission result", bot: "Tracking bot", system: "Measured", agent: "Saved by an agent" };

export default async function MemoryPage({ searchParams }: { searchParams: Promise<{ kind?: string }> }) {
  const { ws } = await requireWs();
  const sp = await searchParams;
  const kind = MEMORY_KINDS.includes(sp.kind as never) ? sp.kind : undefined;
  const items = await listMemories(ws.id, kind);
  return (
    <>
      <PageHeader title="Business Memory" subtitle="What the agents remember about your business. Each request only receives the few memories relevant to it, plus pinned ones. You can add, pin or delete anything." />
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[340px_minmax(0,1fr)]">
        <Card className="h-fit"><CardTitle icon={<BrainCircuit size={20} />} title="Tell Torch something" /><AddMemory kinds={[...MEMORY_KINDS]} /></Card>
        <Card>
          <CardTitle title={`${items.length} memor${items.length === 1 ? "y" : "ies"}`} />
          <nav className="mb-3 flex flex-wrap gap-1.5 text-xs" aria-label="Filter">
            <a href="/memory" className={`rounded-full border px-2.5 py-1 ${!kind ? "border-ember text-ember" : "border-line text-muted"}`}>All</a>
            {MEMORY_KINDS.map((k) => <a key={k} href={`/memory?kind=${k}`} className={`rounded-full border px-2.5 py-1 ${kind === k ? "border-ember text-ember" : "border-line text-muted"}`}>{k}</a>)}
          </nav>
          {items.length ? <ul className="space-y-2">{items.map((m) => (
            <li key={m.id} className="rounded-[12px] border border-line p-3">
              <div className="flex flex-wrap items-center gap-2 text-xs"><Badge>{m.kind}</Badge>{m.pinned && <Badge tone="ember">pinned</Badge>}<span className="text-muted">{SOURCE[m.source] ?? m.source} · {fmtDate(m.created_at, ws.timezone, false)}{m.use_count ? ` · used ${m.use_count}×` : ""}</span></div>
              <p className="mt-1.5 break-words text-sm">{m.content}</p>
              <MemoryActions id={m.id} pinned={m.pinned} />
            </li>
          ))}</ul> : <Empty title="Nothing remembered yet">Agents add facts from conversations and missions; measured learnings are added nightly.</Empty>}
        </Card>
      </div>
    </>
  );
}
