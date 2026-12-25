"use client";
import { useState } from "react";
import { Badge, Button } from "@/components/ui";
import { Form, ErrorText, useAction, useApi } from "@/components/client";
import { OpButton } from "@/components/op-button";

type T = { id: string; hypothesis: string; a: number; b: number; min: number; va: number; vb: number; sa: number; sb: number; status: string; winner: string | null; verdict: string | null };
export function TestPanel({ pageId, live, versions, tests }: { pageId: string; live: number | null; versions: number[]; tests: T[] }) {
  const api = useApi();
  const { run, busy, error } = useAction();
  const others = versions.filter((v) => v !== live);
  const [f, setF] = useState({ versionB: others[0] ?? 0, hypothesis: "", minVisitors: 400 });
  const running = tests.find((t) => t.status === "running");
  const rate = (s: number, v: number) => (v ? `${((s / v) * 100).toFixed(1)}%` : "—");
  return (
    <section className="mt-12"><h2 className="text-xl font-semibold">A/B test</h2>
      {!live ? <p className="mt-1 text-muted">Publish the page, save a different version, then test them against each other.</p> : !running && others.length ? (
        <Form className="mt-3 grid gap-3 sm:grid-cols-[minmax(0,1fr)_150px_150px_auto] sm:items-end" onSubmit={(e) => { e.preventDefault(); void run(() => api("/api/page-tests", { body: { op: "start", pageId, test: f } })); }}>
          <label className="label !mb-0">What do you expect, and why?<input className="input mt-1.5" required minLength={5} maxLength={300} placeholder="A shorter form gets more answers" value={f.hypothesis} onChange={(e) => setF({ ...f, hypothesis: e.target.value })} /></label>
          <label className="label !mb-0">Test against live<select className="input mt-1.5" value={f.versionB} onChange={(e) => setF({ ...f, versionB: Number(e.target.value) })}>{others.map((v) => <option key={v} value={v}>Version {v}</option>)}</select></label>
          <label className="label !mb-0">Visitors each<input className="input mt-1.5" type="number" min={100} max={100000} value={f.minVisitors} onChange={(e) => setF({ ...f, minVisitors: Number(e.target.value) })} /></label>
          <Button variant="primary" disabled={busy}>Start test</Button></Form>) : !running ? <p className="mt-1 text-muted">Save a second version first. It becomes version B.</p> : null}
      <ErrorText error={error} />
      {tests.map((t) => <article key={t.id} className="mt-5 border-t border-line pt-4"><p className="flex flex-wrap items-center gap-2"><Badge tone={t.status === "running" ? "info" : t.winner ? "ok" : "muted"}>{t.status}</Badge><b className="font-medium">{t.hypothesis}</b></p>
        <table className="mt-2 w-full max-w-lg text-sm"><thead className="text-left text-muted"><tr><th className="py-1.5 font-normal">Version</th><th className="text-right font-normal">Visitors</th><th className="text-right font-normal">Sent the form</th><th className="text-right font-normal">Rate</th></tr></thead><tbody>{[["A", t.a, t.va, t.sa], ["B", t.b, t.vb, t.sb]].map(([k, v, n, s]) => <tr key={k} className="border-t border-line"><td className="py-2">{k} (version {v}){t.winner === k && <b className="text-ok"> better</b>}</td><td className="text-right">{n}</td><td className="text-right">{s}</td><td className="text-right">{rate(Number(s), Number(n))}</td></tr>)}</tbody></table>
        <p className="mt-2 text-sm">{t.verdict ?? `Judged once, when both versions reach ${t.min} visitors and 7 days have passed. Early leads often disappear.`}</p>
        {t.status === "running" && <div className="mt-2"><OpButton path="/api/page-tests" body={{ op: "stop", pageId }} ask="Stop the test without a result?">Stop test</OpButton></div>}{t.winner === "B" && live === t.a && <p className="mt-2 text-sm text-muted">To use version B, restore version {t.b} and publish it.</p>}</article>)}
    </section>
  );
}
