import type { RunRow } from "@/agents/tests";
import { Badge } from "@/components/ui";

/** What the last test run says. The judge is the brand's own AI model, so the reason is always shown. */
export function TestResult({ run, worse = [] }: { run: RunRow | null; worse?: string[] }) {
  if (!run) return <p className="text-sm text-muted">Not tested yet.</p>;
  if (run.status === "queued" || run.status === "running") return <p role="status" className="text-sm text-muted">Testing. {run.results.length} done so far.</p>;
  if (run.status === "failed") return <p className="text-sm text-bad">The tests stopped: {run.error}</p>;
  return <div className="text-sm"><p className="mt-1 flex flex-wrap items-center gap-2"><Badge tone={run.passed ? "ok" : "bad"}>{run.passed ? "Passed" : "Not passed"}</Badge>{run.results.filter((x) => x.pass).length} of {run.results.length} tests are fine (version {run.version})</p>
    {worse.length > 0 && <p className="mt-1 text-bad">Worse than the version before: {worse.join(", ")}</p>}
    <details open={!run.passed}><summary className="cursor-pointer py-1 font-medium">Each test</summary><ul className="divide-y divide-line">{run.results.map((x) => <li key={x.testId} className="py-2"><p className="flex flex-wrap items-center gap-2"><Badge tone={x.pass ? "ok" : "bad"}>{x.pass ? "Fine" : "Not fine"}</Badge><b className="font-medium">{x.name}</b>{x.must && <span className="text-muted">must pass</span>}</p>{x.why && <p>{x.why}</p>}{x.answer && <details><summary className="cursor-pointer py-1 text-muted">Its answer</summary><p className="whitespace-pre-wrap break-words text-muted">{x.answer}</p></details>}</li>)}</ul></details>
    <p className="text-muted">Your AI model judges the answers, so read those that matter to you.</p></div>;
}
