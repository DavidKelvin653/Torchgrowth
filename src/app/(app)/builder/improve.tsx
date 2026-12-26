import type { improvementOf } from "@/agents/evolve";
import { Badge } from "@/components/ui";
import { AskImprovement, Decide } from "./improve-forms";

type X = Awaited<ReturnType<typeof improvementOf>>;
const lines = (t: string) => t.split(/\n|(?<=[.!?])\s+/).map((s) => s.trim()).filter(Boolean);
const score = (r: { results: { pass: boolean }[] } | null) => (r ? `${r.results.filter((t) => t.pass).length} of ${r.results.length}` : "not tested");
/** A better version that Torch wrote: what changes, both test results, and what it would like but does not get by itself. */
export function Improve({ agentId, x, manage }: { agentId: string; x: X; manage: boolean }) {
  if (x?.status === "writing") return <p role="status" className="text-sm text-muted">Torch writes a better version and tests both. This takes a few minutes.</p>;
  const old = x ? lines(x.base.instructions) : [], now = x?.config ? lines(x.config.instructions) : [], gone = old.filter((l) => !now.includes(l)), fresh = now.filter((l) => !old.includes(l)), tools = x?.config ? x.base.tools.filter((t) => !x.config!.tools.includes(t)) : [];
  return <div className="space-y-3 text-sm">
    {x?.status === "failed" && <p className="text-bad">The new version could not be made: {x.error}</p>}
    {x?.status === "not_better" && <p>{x.result ? `Torch wrote a version, but it was not better in the tests (${score(x.after)} instead of ${score(x.before)}${x.result.worse.length ? `; worse: ${x.result.worse.join(", ")}` : ""}). Your agent stays as it is.` : x.summary}</p>}
    {x?.status === "applied" && <p>The last improvement is in use. You can go back in the version history.</p>}
    {x?.status === "ready" && x.config && <><p className="text-base">{x.summary}</p>
      <p className="flex flex-wrap items-center gap-2"><Badge tone="ok">New: {score(x.after)} tests</Badge><Badge>Now: {score(x.before)} tests</Badge></p>{x.result && x.result.solved.length > 0 && <p>Solved: {x.result.solved.join(", ")}</p>}
      {fresh.length > 0 && <div><p className="font-semibold">New in its instructions</p><ul className="list-disc pl-5">{fresh.map((l) => <li key={l} className="text-ok">{l}</li>)}</ul></div>}{gone.length > 0 && <div><p className="font-semibold">Taken out</p><ul className="list-disc pl-5">{gone.map((l) => <li key={l} className="text-muted line-through">{l}</li>)}</ul></div>}
      {x.config.role !== x.base.role && <p>Role: {x.config.role}</p>}{tools.length > 0 && <p>It loses these tools: {tools.join(", ")}</p>}{x.config.tier !== x.base.tier && <p>It uses the lighter AI model, which costs less.</p>}
      {manage && <Decide agentId={agentId} id={x.id} wants={x.wants} />}</>}
    {manage && x?.status !== "ready" && <AskImprovement agentId={agentId} />}</div>;
}
