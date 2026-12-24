import { requireWs } from "@/lib/page";
import { DNA_CATEGORIES, DNA_LABEL, dnaProfile } from "@/agents/dna";
import { AddStatement, Ask, ExportDna, StatementRow } from "./forms";

export const metadata = { title: "Business DNA" };

export default async function Dna() {
  const { ws } = await requireWs();
  const p = await dnaProfile(ws.id);
  const suggestions = p.statements.filter((s) => s.certainty !== "verified");
  const next = p.missing[0];
  const cats = DNA_CATEGORIES.filter((c) => p.records.some((r) => r.category === c) || p.statements.some((s) => s.category === c && s.certainty === "verified"));
  return (
    <div className="mx-auto max-w-4xl">
      <div className="flex flex-wrap items-end justify-between gap-4"><div><h1 className="text-3xl font-semibold tracking-tight">Business DNA</h1><p className="mt-1 text-muted">What your agents know about {ws.name}. {p.known.length} of {DNA_CATEGORIES.length} areas covered.</p></div><ExportDna /></div>
      <div className="mt-4 h-1.5 overflow-hidden rounded-full bg-elevated" role="progressbar" aria-label="Areas covered" aria-valuemin={0} aria-valuemax={100} aria-valuenow={p.completeness}><span className="block h-full bg-ember" style={{ width: `${p.completeness}%` }} /></div>
      {next && <Ask key={next.category} category={next.category} question={next.ask} left={p.missing.length} />}
      {suggestions.length > 0 && <section className="mt-10"><h2 className="text-xl font-semibold">Is this right?</h2><p className="text-sm text-muted">Your agents noticed these. Until you confirm, they treat them as unverified.</p><ul className="mt-2 divide-y divide-line">{suggestions.map((s) => <StatementRow key={s.id} s={{ id: s.id, statement: s.statement, label: DNA_LABEL[s.category], certainty: s.certainty, evidence: s.evidence }} />)}</ul></section>}
      <section className="mt-10"><h2 className="text-xl font-semibold">Confirmed</h2>
        {cats.length ? <dl className="mt-2 divide-y divide-line">{cats.map((c) => (
          <div key={c} className="grid gap-2 py-4 sm:grid-cols-[180px_1fr]"><dt className="text-sm text-muted">{DNA_LABEL[c]}</dt><dd><ul className="space-y-2">
            {p.records.filter((r) => r.category === c).map((r, i) => <li key={i} className="flex flex-wrap justify-between gap-x-4">{r.statement}<span className="text-xs text-muted">from {r.source}</span></li>)}
            {p.statements.filter((s) => s.category === c && s.certainty === "verified").map((s) => <StatementRow key={s.id} s={{ id: s.id, statement: s.statement, label: "", certainty: s.certainty, evidence: null }} />)}
          </ul></dd></div>))}</dl> : <p className="mt-2 text-muted">Nothing yet. Answer the question above to begin.</p>}</section>
      <AddStatement categories={DNA_CATEGORIES.map((c) => ({ id: c, label: DNA_LABEL[c] }))} />
    </div>
  );
}
