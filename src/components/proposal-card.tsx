"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Badge, Button } from "./ui";
import { ErrorText, useAction, useApi } from "./client";

export type ProposalView = { id: string; title: string; agent: string; discovered: string; prepared: string; why: string; impact: string; resources: string; risks: string; risk: "low" | "medium" | "high"; rank: number; evidence: { label: string; value: string; source: string }[]; scores: Record<string, number>; action: string; preview: string | null; tokens: number | null; status: string; note: string | null };
const RISK = { low: "ok", medium: "warn", high: "bad" } as const;
const SCORE: [string, string][] = [["impact", "Expected impact"], ["evidence", "Evidence"], ["alignment", "Fits your goals"], ["risk", "Safety"], ["cost", "Low cost"], ["difficulty", "Easy to do"], ["speed", "Fast results"]];

/** "Ready for your review": the decision first, the reasoning one tap away. */
export function ProposalCard({ p, open = false }: { p: ProposalView; open?: boolean }) {
  const api = useApi();
  const router = useRouter();
  const { run, busy, error } = useAction();
  const [mode, setMode] = useState<"revise" | "reject" | null>(null);
  const [note, setNote] = useState("");
  const [tokens, setTokens] = useState(p.tokens ?? 0);
  const decide = (decision: string) => run(async () => {
    const r = await api<{ href?: string }>("/api/proposals", { body: { id: p.id, decision, ...(note.trim() ? { note: note.trim() } : {}), ...(decision === "approve" && p.tokens ? { maxTokens: tokens } : {}) } });
    if (r.href) router.push(r.href); else setMode(null);
  });
  return (
    <article id={p.id} aria-label={p.title} className="scroll-mt-24 border-b border-line py-5 last:border-0">
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <h3 className="text-[17px] font-semibold leading-snug">{p.title}</h3>
          <p className="mt-1 text-sm text-muted">{p.discovered}</p>
        </div>
        <span className="shrink-0 text-right" title="Priority from impact, evidence, fit, safety, cost, effort and speed"><b className="block text-xl leading-none">{p.rank}</b><span className="text-[11px] text-muted">priority</span></span>
      </div>
      <p className="mt-2 flex flex-wrap items-center gap-2 text-xs text-muted"><Badge tone={RISK[p.risk]}>{p.risk} risk</Badge><span>From {p.agent}</span><span>{p.evidence.length ? `${p.evidence.length} evidence item${p.evidence.length > 1 ? "s" : ""}` : "No evidence attached"}</span>{p.status === "revision" && <Badge tone="info">you asked for changes</Badge>}</p>
      {p.note && <p className="mt-2 text-sm">Your note: {p.note}</p>}
      <details className="group mt-3" open={open}>
        <summary className="inline-flex min-h-9 cursor-pointer items-center text-sm font-medium text-ember">Review details</summary>
        <div className="mt-2 grid gap-x-8 gap-y-4 text-sm md:grid-cols-2">
          <dl className="space-y-3">{[["What is prepared", p.prepared], ["Why it matters", p.why], ["Expected impact", p.impact], ["Resources", p.resources], ["Risks", p.risks]].map(([k, v]) => <div key={k}><dt className="text-xs text-muted">{k}</dt><dd className="mt-0.5">{v}</dd></div>)}</dl>
          <div className="space-y-4">
            {p.evidence.length > 0 && <table className="w-full text-left"><caption className="mb-1 text-left text-xs text-muted">Evidence</caption><tbody>{p.evidence.map((e, i) => <tr key={i} className="border-t border-line"><td className="py-1.5 pr-3">{e.label}<span className="block text-xs text-muted">{e.source}</span></td><td className="py-1.5 text-right font-medium">{e.value}</td></tr>)}</tbody></table>}
            <ul className="space-y-1.5" aria-label="Scores out of 5">{SCORE.map(([k, l]) => <li key={k} className="grid grid-cols-[120px_1fr_16px] items-center gap-2 text-xs"><span className="text-muted">{l}</span><span className="h-1.5 overflow-hidden rounded-full bg-elevated"><span className="block h-full rounded-full bg-ember" style={{ width: `${(p.scores[k] ?? 0) * 20}%` }} /></span><span>{p.scores[k]}</span></li>)}</ul>
            {p.tokens !== null && <label className="block text-xs text-muted">AI token limit for this mission<input className="input mt-1" type="number" min={1000} max={500000} step={1000} value={tokens} onChange={(e) => setTokens(Number(e.target.value))} /></label>}
          </div>
        </div>
      </details>
      {mode ? (
        <div className="mt-3 max-w-xl space-y-2">
          <label className="label">{mode === "revise" ? "What should change?" : "Why not? (optional, helps your agents learn)"}<textarea autoFocus className="input !min-h-[70px]" maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} /></label>
          <div className="flex gap-2"><Button size="sm" variant="primary" disabled={busy || (mode === "revise" && !note.trim())} onClick={() => void decide(mode)}>{mode === "revise" ? "Send back" : "Reject"}</Button><Button size="sm" variant="ghost" onClick={() => setMode(null)}>Cancel</Button></div>
        </div>
      ) : (
        <div className="mt-3 flex flex-wrap gap-2">
          <Button size="sm" variant="primary" disabled={busy} onClick={() => void decide("approve")}>{p.action}</Button>
          {p.preview && <Button size="sm" asChild><a href={p.preview}>Preview</a></Button>}
          <Button size="sm" disabled={busy} onClick={() => setMode("revise")}>Ask for changes</Button>
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => setMode("reject")}>Reject</Button>
        </div>
      )}
      <ErrorText error={error} />
    </article>
  );
}
