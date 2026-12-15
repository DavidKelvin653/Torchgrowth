"use client";
import { useState } from "react";
import { Button, Card, CardTitle } from "@/components/ui";
import { ErrorText, useAction, useApi } from "@/components/client";

const opt = (v: string) => (v.trim() === "" ? null : Number(v));

export function NewPlanForm({ today }: { today: string }) {
  const api = useApi();
  const { run, busy, error } = useAction();
  const [f, setF] = useState({ name: "", platform: "LinkedIn Ads", objective: "conversions", currency: "NGN", totalBudget: "", startsOn: today, endsOn: today, cpc: "", cpm: "", cvr: "", price: "", margin: "" });
  const field = (k: keyof typeof f, label: string, props: Record<string, unknown> = {}) => (
    <div><label className="label" htmlFor={`bp-${k}`}>{label}</label><input id={`bp-${k}`} className="input" value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} {...props} /></div>
  );
  return (
    <Card className="h-fit">
      <CardTitle title="New budget plan" subtitle="Benchmarks are optional. Use figures from your own past campaigns or your ad platform's forecast tool." />
      <form className="grid gap-3" onSubmit={(e) => { e.preventDefault(); run(async () => {
        await api("/api/budget", { body: { name: f.name, platform: f.platform, objective: f.objective, currency: f.currency.toUpperCase(), totalBudget: Number(f.totalBudget), startsOn: f.startsOn, endsOn: f.endsOn,
          benchmarkCpc: opt(f.cpc), benchmarkCpm: opt(f.cpm), benchmarkCvr: opt(f.cvr), productPrice: opt(f.price), grossMarginPct: opt(f.margin) } });
        setF({ ...f, name: "", totalBudget: "" });
      }); }}>
        {field("name", "Plan name", { required: true, maxLength: 120 })}
        <div className="grid grid-cols-2 gap-3">
          <div><label className="label" htmlFor="bp-platform">Ad platform</label><select id="bp-platform" className="input" value={f.platform} onChange={(e) => setF({ ...f, platform: e.target.value })}>{["LinkedIn Ads", "Meta (Facebook/Instagram)", "Google Ads", "TikTok Ads", "Other"].map((p) => <option key={p}>{p}</option>)}</select></div>
          <div><label className="label" htmlFor="bp-obj">Goal</label><select id="bp-obj" className="input" value={f.objective} onChange={(e) => setF({ ...f, objective: e.target.value })}><option value="conversions">Sales / sign-ups</option><option value="clicks">Clicks</option><option value="reach">Reach</option></select></div>
        </div>
        <div className="grid grid-cols-[90px_1fr] gap-3">{field("currency", "Currency", { maxLength: 3, required: true })}{field("totalBudget", "Total budget", { inputMode: "decimal", required: true })}</div>
        <div className="grid grid-cols-2 gap-3">{field("startsOn", "Start", { type: "date", required: true })}{field("endsOn", "End", { type: "date", required: true })}</div>
        <div className="grid grid-cols-3 gap-3">{field("cpc", "Cost/click", { inputMode: "decimal" })}{field("cpm", "Cost/1k views", { inputMode: "decimal" })}{field("cvr", "Conv. rate %", { inputMode: "decimal" })}</div>
        <div className="grid grid-cols-2 gap-3">{field("price", "Product price", { inputMode: "decimal" })}{field("margin", "Gross margin %", { inputMode: "decimal" })}</div>
        <Button variant="primary" disabled={busy || !f.name || !f.totalBudget}>Create plan</Button>
        <ErrorText error={error} />
      </form>
    </Card>
  );
}

export function ResultForm({ planId, currency }: { planId: string; currency: string }) {
  const api = useApi();
  const { run, busy, error } = useAction();
  const [f, setF] = useState({ start: "", end: "", spend: "", impressions: "", clicks: "", conversions: "" });
  return (
    <form onSubmit={(e) => { e.preventDefault(); run(async () => { await api(`/api/budget/${planId}/results`, { body: { periodStart: f.start, periodEnd: f.end, spend: Number(f.spend), impressions: opt(f.impressions), clicks: opt(f.clicks), conversions: opt(f.conversions) } }); setF({ start: "", end: "", spend: "", impressions: "", clicks: "", conversions: "" }); }); }}>
      <p className="mb-2 text-sm font-semibold">Record real results from your ad platform report</p>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-6">
        <input aria-label="Period start" type="date" required className="input" value={f.start} onChange={(e) => setF({ ...f, start: e.target.value })} />
        <input aria-label="Period end" type="date" required className="input" value={f.end} onChange={(e) => setF({ ...f, end: e.target.value })} />
        <input aria-label={`Spend (${currency})`} placeholder={`Spend ${currency}`} inputMode="decimal" required className="input" value={f.spend} onChange={(e) => setF({ ...f, spend: e.target.value })} />
        <input aria-label="Impressions" placeholder="Views" inputMode="numeric" className="input" value={f.impressions} onChange={(e) => setF({ ...f, impressions: e.target.value })} />
        <input aria-label="Clicks" placeholder="Clicks" inputMode="numeric" className="input" value={f.clicks} onChange={(e) => setF({ ...f, clicks: e.target.value })} />
        <input aria-label="Conversions" placeholder="Sales" inputMode="numeric" className="input" value={f.conversions} onChange={(e) => setF({ ...f, conversions: e.target.value })} />
      </div>
      <Button size="sm" className="mt-2" disabled={busy}>Add results</Button>
      <ErrorText error={error} />
    </form>
  );
}

export function DeletePlan({ id }: { id: string }) {
  const api = useApi();
  const { run, busy } = useAction();
  return <Button size="sm" variant="ghost" disabled={busy} onClick={() => { if (confirm("Delete this budget plan and its recorded results?")) run(() => api(`/api/budget/${id}`, { method: "DELETE" })); }}>Delete plan</Button>;
}
