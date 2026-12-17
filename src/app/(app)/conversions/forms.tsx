"use client";
import { useState } from "react";
import { Button } from "@/components/ui";
import { ErrorText, useAction, useApi } from "@/components/client";

export function LinkForm({ products }: { products: { id: string; name: string; url: string }[] }) {
  const api = useApi();
  const { run, busy, error } = useAction();
  const [productId, setProductId] = useState(products[0]?.id ?? "");
  const [url, setUrl] = useState(products[0]?.url ?? "");
  const [label, setLabel] = useState("");
  const [platform, setPlatform] = useState("linkedin");
  const [made, setMade] = useState<string | null>(null);
  return (
    <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); run(async () => { const r = await api<{ shortUrl: string }>("/api/links", { body: { destinationUrl: url, label, productId: productId || null, platform } }); setMade(r.shortUrl); }); }}>
      {products.length > 0 && <label className="label">Product<select className="input" value={productId} onChange={(e) => { setProductId(e.target.value); setUrl(products.find((p) => p.id === e.target.value)?.url ?? ""); }}><option value="">None</option>{products.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>}
      <label className="label">Destination (https)<input className="input" type="url" required value={url} onChange={(e) => setUrl(e.target.value)} /></label>
      <div className="grid grid-cols-2 gap-2">
        <label className="label">Label<input className="input" value={label} maxLength={120} onChange={(e) => setLabel(e.target.value)} /></label>
        <label className="label">Used on<select className="input" value={platform} onChange={(e) => setPlatform(e.target.value)}>{["linkedin", "youtube", "instagram", "other"].map((p) => <option key={p}>{p}</option>)}</select></label>
      </div>
      <Button variant="primary" disabled={busy || !url}>Create link</Button>
      {made && <p role="status" className="break-all text-sm text-ok">Created: <code>{made}</code></p>}
      <ErrorText error={error} />
    </form>
  );
}

export function ConversionForm({ codes }: { codes: { code: string; label: string }[] }) {
  const api = useApi();
  const { run, busy, error } = useAction();
  const [f, setF] = useState({ when: new Date().toISOString().slice(0, 16), revenue: "", currency: "NGN", code: "", ref: "" });
  return (
    <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); run(async () => { await api("/api/conversions", { body: { occurredAt: new Date(f.when).toISOString(), revenue: f.revenue ? Number(f.revenue) : null, currency: f.revenue ? f.currency.toUpperCase() : null, linkCode: f.code || null, externalRef: f.ref || null } }); setF({ ...f, revenue: "", ref: "" }); }); }}>
      <label className="label">When<input className="input" type="datetime-local" required value={f.when} onChange={(e) => setF({ ...f, when: e.target.value })} /></label>
      <div className="grid grid-cols-[1fr_90px] gap-2"><label className="label">Amount<input className="input" inputMode="decimal" value={f.revenue} onChange={(e) => setF({ ...f, revenue: e.target.value })} /></label><label className="label">Currency<input className="input" maxLength={3} value={f.currency} onChange={(e) => setF({ ...f, currency: e.target.value })} /></label></div>
      <label className="label">From link<select className="input" value={f.code} onChange={(e) => setF({ ...f, code: e.target.value })}><option value="">Not attributed</option>{codes.map((c) => <option key={c.code} value={c.code}>{c.label}</option>)}</select></label>
      <label className="label">Order reference (prevents duplicates)<input className="input" value={f.ref} maxLength={120} onChange={(e) => setF({ ...f, ref: e.target.value })} /></label>
      <Button disabled={busy}>Record sale</Button>
      <ErrorText error={error} />
    </form>
  );
}
