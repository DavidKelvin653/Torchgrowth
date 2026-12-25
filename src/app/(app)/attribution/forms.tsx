"use client";
import { useState } from "react";
import { Button } from "@/components/ui";
import { Form, ErrorText, useAction, useApi } from "@/components/client";

export function CostForm({ campaigns, launches }: { campaigns: { id: string; name: string }[]; launches: { id: string; name: string }[] }) {
  const api = useApi();
  const { run, busy, error } = useAction();
  const first = campaigns[0] ? `c:${campaigns[0].id}` : `l:${launches[0]!.id}`;
  const [f, setF] = useState({ target: first, kind: "ad_spend", amount: "", currency: "NGN", incurredOn: new Date().toISOString().slice(0, 10), note: "" });
  return (
    <Form className="space-y-2.5" onSubmit={(e) => { e.preventDefault(); void run(async () => {
      await api("/api/costs", { body: { campaignId: f.target.startsWith("c:") ? f.target.slice(2) : null, launchId: f.target.startsWith("l:") ? f.target.slice(2) : null, kind: f.kind, amount: Number(f.amount), currency: f.currency.toUpperCase(), incurredOn: f.incurredOn, ...(f.note ? { note: f.note } : {}) } });
      setF({ ...f, amount: "", note: "" });
    }); }}>
      <div className="grid gap-2 sm:grid-cols-2 [&>*]:min-w-0">
        <label className="label">For<select className="input" value={f.target} onChange={(e) => setF({ ...f, target: e.target.value })}>
          {campaigns.map((c) => <option key={c.id} value={`c:${c.id}`}>{c.name}</option>)}{launches.map((l) => <option key={l.id} value={`l:${l.id}`}>Launch: {l.name}</option>)}</select></label>
        <label className="label">Type<select className="input" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })}><option value="ad_spend">Ad spend</option><option value="production">Production</option><option value="tools">Tools</option><option value="other">Other</option></select></label>
        <div className="grid grid-cols-[1fr_90px] gap-2"><label className="label">Amount<input className="input" required inputMode="decimal" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} /></label><label className="label">Currency<input className="input" maxLength={3} value={f.currency} onChange={(e) => setF({ ...f, currency: e.target.value })} /></label></div>
        <label className="label">Date<input className="input" type="date" required value={f.incurredOn} onChange={(e) => setF({ ...f, incurredOn: e.target.value })} /></label>
      </div>
      <label className="label">Note (optional)<input className="input" maxLength={200} value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></label>
      <Button disabled={busy || !f.amount || Number.isNaN(Number(f.amount))}>Add cost</Button>
      <ErrorText error={error} />
    </Form>
  );
}

export function DeleteCost({ id }: { id: string }) {
  const api = useApi();
  const { run, busy } = useAction();
  return <Button size="sm" variant="ghost" disabled={busy} onClick={() => { if (confirm("Delete this cost entry?")) void run(() => api(`/api/costs/${id}`, { method: "DELETE" })); }}>Delete</Button>;
}
