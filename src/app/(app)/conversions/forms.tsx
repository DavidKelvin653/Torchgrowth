"use client";
import { useState } from "react";
import { Button } from "@/components/ui";
import { Form, ErrorText, useAction, useApi } from "@/components/client";

export function LinkForm({ products, campaigns }: { products: { id: string; name: string; url: string }[]; campaigns: { id: string; name: string }[] }) {
  const api = useApi();
  const { run, busy, error } = useAction();
  const [productId, setProductId] = useState(products[0]?.id ?? "");
  const [url, setUrl] = useState(products[0]?.url ?? "");
  const [label, setLabel] = useState("");
  const [platform, setPlatform] = useState("linkedin");
  const [campaignId, setCampaignId] = useState("");
  const [appendClickId, setAppendClickId] = useState(false);
  const [made, setMade] = useState<string | null>(null);
  return (
    <Form className="space-y-3" onSubmit={(e) => { e.preventDefault(); run(async () => { const r = await api<{ shortUrl: string }>("/api/links", { body: { destinationUrl: url, label, productId: productId || null, platform, campaignId: campaignId || null, appendClickId } }); setMade(r.shortUrl); }); }}>
      {products.length > 0 && <label className="label">Product<select className="input" value={productId} onChange={(e) => { setProductId(e.target.value); setUrl(products.find((p) => p.id === e.target.value)?.url ?? ""); }}><option value="">None</option>{products.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>}
      <label className="label">Destination (https)<input className="input" type="url" required value={url} onChange={(e) => setUrl(e.target.value)} /></label>
      <div className="grid grid-cols-2 gap-2">
        <label className="label">Label<input className="input" value={label} maxLength={120} onChange={(e) => setLabel(e.target.value)} /></label>
        <label className="label">Used on<select className="input" value={platform} onChange={(e) => setPlatform(e.target.value)}>{["linkedin", "facebook", "instagram", "youtube", "tiktok", "other"].map((p) => <option key={p}>{p}</option>)}</select></label>
      </div>
      {campaigns.length > 0 && <label className="label">Campaign<select className="input" value={campaignId} onChange={(e) => setCampaignId(e.target.value)}><option value="">None</option>{campaigns.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>}
      <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-0.5 size-5 shrink-0 accent-[#FF6A27]" checked={appendClickId} onChange={(e) => setAppendClickId(e.target.checked)} /><span>Add a click id (<code>tg_click</code>, plus <code>tg_campaign</code>) to the destination so your site can report conversions per click. Turn on only if your site handles extra query parameters.</span></label>
      <Button variant="primary" disabled={busy || !url}>Create link</Button>
      {made && <p role="status" className="break-all text-sm text-ok">Created: <code>{made}</code></p>}
      <ErrorText error={error} />
    </Form>
  );
}

const EVENTS = [["purchase", "Purchase"], ["subscription", "Subscription"], ["trial", "Trial start"], ["registration", "Registration"], ["app_download", "App download"], ["lead", "Lead"], ["other", "Other"]] as const;
export function ConversionForm({ codes, campaigns }: { codes: { code: string; label: string }[]; campaigns: { id: string; name: string }[] }) {
  const api = useApi();
  const { run, busy, error } = useAction();
  const [f, setF] = useState({ when: new Date().toISOString().slice(0, 16), revenue: "", currency: "NGN", code: "", ref: "", eventType: "purchase", campaignId: "" });
  return (
    <Form className="space-y-3" onSubmit={(e) => { e.preventDefault(); run(async () => { await api("/api/conversions", { body: { occurredAt: new Date(f.when).toISOString(), revenue: f.revenue ? Number(f.revenue) : null, currency: f.revenue ? f.currency.toUpperCase() : null, linkCode: f.code || null, externalRef: f.ref || null, eventType: f.eventType, campaignId: f.campaignId || null } }); setF({ ...f, revenue: "", ref: "" }); }); }}>
      <label className="label">What happened<select className="input" value={f.eventType} onChange={(e) => setF({ ...f, eventType: e.target.value })}>{EVENTS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
      <label className="label">When<input className="input" type="datetime-local" required value={f.when} onChange={(e) => setF({ ...f, when: e.target.value })} /></label>
      <div className="grid grid-cols-[1fr_90px] gap-2"><label className="label">Amount<input className="input" inputMode="decimal" value={f.revenue} onChange={(e) => setF({ ...f, revenue: e.target.value })} /></label><label className="label">Currency<input className="input" maxLength={3} value={f.currency} onChange={(e) => setF({ ...f, currency: e.target.value })} /></label></div>
      <label className="label">From link<select className="input" value={f.code} onChange={(e) => setF({ ...f, code: e.target.value })}><option value="">Not attributed</option>{codes.map((c) => <option key={c.code} value={c.code}>{c.label}</option>)}</select></label>
      {campaigns.length > 0 && !f.code && <label className="label">Campaign (if known)<select className="input" value={f.campaignId} onChange={(e) => setF({ ...f, campaignId: e.target.value })}><option value="">Unknown</option>{campaigns.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>}
      <label className="label">Order reference (prevents duplicates)<input className="input" value={f.ref} maxLength={120} onChange={(e) => setF({ ...f, ref: e.target.value })} /></label>
      <Button disabled={busy}>{f.eventType === "purchase" ? "Record sale" : "Record conversion"}</Button>
      <ErrorText error={error} />
    </Form>
  );
}
