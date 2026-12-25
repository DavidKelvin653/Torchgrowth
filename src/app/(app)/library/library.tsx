"use client";
import { useState } from "react";
import Link from "next/link";
import { Badge, Button, Card } from "@/components/ui";
import { Form, ErrorText, useAction, useApi } from "@/components/client";

type P = { id: string; name: string; kind: string; description: string; facts: string[]; url: string | null; urlConfirmed: boolean; price: string | null; currency: string | null; coverAssetId: string | null };

export function ProductEditor({ product, images }: { product: P | null; images: { id: string; name: string }[] }) {
  const api = useApi();
  const { run, busy, error } = useAction();
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ name: product?.name ?? "", kind: product?.kind ?? "book", description: product?.description ?? "", facts: (product?.facts ?? []).join("\n"), url: product?.url ?? "", price: product?.price ?? "", currency: product?.currency ?? "", coverAssetId: product?.coverAssetId ?? "" });
  const payload = () => ({ name: f.name, kind: f.kind, approvedDescription: f.description, approvedFacts: f.facts.split("\n").map((s) => s.trim()).filter(Boolean), purchaseUrl: f.url.trim() || null, price: f.price.trim() || null, currency: f.currency.trim().toUpperCase() || null, coverAssetId: f.coverAssetId || null });
  if (!product && !open) return <Button variant="primary" onClick={() => setOpen(true)}>+ Add product</Button>;
  return (
    <Card>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        {product?.coverAssetId && <img src={`/api/assets/${product.coverAssetId}/file`} alt="" className="h-16 w-12 rounded object-cover" />}
        <div className="min-w-0 flex-1"><p className="font-bold">{product ? product.name : "New product"}</p>
          {product && <p className="text-xs text-muted">{product.facts.length} approved facts · {product.url ? (product.urlConfirmed ? <Badge tone="ok">link confirmed</Badge> : <Badge tone="bad">link not confirmed</Badge>) : "no link"}</p>}</div>
        {product && <Button size="sm" asChild><Link href={`/studio?product=${product.id}`}>Create post</Link></Button>}
        {product && <Button size="sm" variant="ghost" onClick={() => setOpen(!open)} aria-expanded={open}>{open ? "Close" : "Edit"}</Button>}
      </div>
      {product && product.url && !product.urlConfirmed && (
        <div className="mb-3 rounded-[10px] border border-warn/40 bg-warn/10 p-3 text-sm">
          <p>Open and check this link before automated posts may use it:</p>
          <a href={product.url} target="_blank" rel="noopener noreferrer" className="break-all font-mono text-xs text-ember underline">{product.url}</a>
          <Button size="sm" className="mt-2" disabled={busy} onClick={() => run(() => api(`/api/products/${product.id}`, { method: "PATCH", body: { confirmUrl: true } }))}>I checked it: confirm link</Button>
        </div>
      )}
      {(open || !product) && (
        <Form className="grid gap-3 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); run(async () => { if (product) await api(`/api/products/${product.id}`, { method: "PATCH", body: payload() }); else { await api("/api/products", { body: payload() }); setOpen(false); setF({ ...f, name: "", description: "", facts: "", url: "", price: "", currency: "" }); } }); }}>
          <div><label className="label" htmlFor={`n-${product?.id}`}>Name</label><input id={`n-${product?.id}`} className="input" required value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></div>
          <div><label className="label" htmlFor={`k-${product?.id}`}>Type</label><select id={`k-${product?.id}`} className="input" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })}><option value="book">Book</option><option value="course">Course / masterclass</option><option value="service">Service</option><option value="other">Other</option></select></div>
          <div className="sm:col-span-2"><label className="label" htmlFor={`d-${product?.id}`}>Approved description</label><textarea id={`d-${product?.id}`} className="input !min-h-[90px]" value={f.description} maxLength={1500} onChange={(e) => setF({ ...f, description: e.target.value })} placeholder="Accurate description you are happy to publish." /></div>
          <div className="sm:col-span-2"><label className="label" htmlFor={`f-${product?.id}`}>Approved facts / benefits (one per line)</label><textarea id={`f-${product?.id}`} className="input !min-h-[110px]" value={f.facts} onChange={(e) => setF({ ...f, facts: e.target.value })} placeholder={"Covers cash-flow basics for small businesses\n12 chapters with worked examples"} />
            <p className="mt-1 text-xs text-muted">Only true, verifiable statements. Generated posts use nothing else.</p></div>
          <div className="sm:col-span-2"><label className="label" htmlFor={`u-${product?.id}`}>Purchase link (https)</label><input id={`u-${product?.id}`} className="input" type="url" value={f.url} onChange={(e) => setF({ ...f, url: e.target.value })} placeholder="https://selar.co/…" /><p className="mt-1 text-xs text-muted">Changing the link requires re-confirmation and re-authorizes campaigns.</p></div>
          <div><label className="label" htmlFor={`p-${product?.id}`}>Price (optional)</label><input id={`p-${product?.id}`} className="input" inputMode="decimal" value={f.price} onChange={(e) => setF({ ...f, price: e.target.value })} /></div>
          <div><label className="label" htmlFor={`c-${product?.id}`}>Currency</label><input id={`c-${product?.id}`} className="input" maxLength={3} value={f.currency} onChange={(e) => setF({ ...f, currency: e.target.value })} placeholder="NGN" /></div>
          <div className="sm:col-span-2"><label className="label" htmlFor={`cv-${product?.id}`}>Cover image</label><select id={`cv-${product?.id}`} className="input" value={f.coverAssetId} onChange={(e) => setF({ ...f, coverAssetId: e.target.value })}><option value="">None</option>{images.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}</select></div>
          <div className="flex gap-2 sm:col-span-2">
            <Button variant="primary" disabled={busy}>{product ? "Save changes" : "Add product"}</Button>
            {!product && <Button type="button" variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>}
            {product && <Button type="button" variant="danger" size="sm" className="ml-auto" disabled={busy} onClick={() => { if (confirm("Archive this product? Campaigns using it will need re-authorization.")) run(() => api(`/api/products/${product.id}`, { method: "PATCH", body: { archive: true } })); }}>Archive</Button>}
          </div>
        </Form>
      )}
      <ErrorText error={error} />
    </Card>
  );
}

export function UploadForm() {
  const api = useApi();
  const { run, busy, error } = useAction();
  const [rights, setRights] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  return (
    <Form className="space-y-3" onSubmit={(e) => { e.preventDefault(); if (!file) return; const fd = new FormData(); fd.set("file", file); fd.set("rightsConfirmed", String(rights)); run(async () => { await api("/api/assets", { form: fd }); setFile(null); (e.target as HTMLFormElement).reset(); }); }}>
      <input type="file" accept="image/png,image/jpeg,image/webp,video/mp4,video/quicktime,audio/mpeg,audio/wav,audio/mp4,.m4a" className="input" aria-label="Choose file" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
      <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-0.5 size-5 accent-[#FF6A27]" checked={rights} onChange={(e) => setRights(e.target.checked)} /> I own or am licensed to publish this media (required for music).</label>
      <Button variant="primary" disabled={busy || !file}>{busy ? "Uploading…" : "Upload"}</Button>
      <ErrorText error={error} />
    </Form>
  );
}

type A = { id: string; kind: string; original_name: string | null; mime: string; width: number | null; height: number | null; duration_ms: number | null; byte_size: string; validation_status: string; validation_error: string | null; rights_confirmed: boolean; template_id: string | null };

export function AssetCard({ a }: { a: A }) {
  const api = useApi();
  const { run, busy, error } = useAction();
  const ok = a.validation_status === "VALID";
  return (
    <div className="card overflow-hidden">
      <div className="grid aspect-square place-items-center bg-black/40">
        {ok && a.kind === "audio" ? <audio src={`/api/assets/${a.id}/file`} controls className="w-[92%]" preload="none" /> :
          ok && a.kind === "rendered_document" ? <a href={`/api/assets/${a.id}/file`} target="_blank" rel="noopener" className="p-3 text-center text-sm text-ember underline">📄 Open carousel PDF</a> :
          ok && a.kind.includes("video") ? <video src={`/api/assets/${a.id}/file`} className="h-full w-full object-contain" controls preload="metadata" /> :
          a.kind.includes("video") ? <span className="p-2 text-center text-xs text-muted">Video {a.validation_status.toLowerCase()}</span> :
            <img src={`/api/assets/${a.id}/file`} alt={a.original_name ?? "media"} className="h-full w-full object-contain" loading="lazy" />}
      </div>
      <div className="space-y-1 p-2.5 text-xs">
        <p className="truncate font-semibold" title={a.original_name ?? ""}>{a.template_id ? `Graphic · ${a.template_id}` : a.original_name}</p>
        <p className="text-muted">{a.width}×{a.height}{a.duration_ms ? ` · ${Math.round(a.duration_ms / 1000)}s` : ""} · {Math.round(Number(a.byte_size) / 1024)} KB</p>
        <div className="flex flex-wrap gap-1">
          {a.validation_status === "VALID" ? <Badge tone="ok">valid</Badge> : a.validation_status === "PROCESSING" ? <Badge tone="info">processing</Badge> : <Badge tone="bad">invalid</Badge>}
          {!a.rights_confirmed && <Badge tone="warn">rights unconfirmed</Badge>}
        </div>
        {a.validation_error && <p className="text-bad">{a.validation_error}</p>}
        <div className="flex gap-1 pt-1">
          {!a.rights_confirmed && ok && <Button size="sm" disabled={busy} onClick={() => run(() => api(`/api/assets/${a.id}`, { method: "PATCH", body: { rightsConfirmed: true } }))}>Confirm rights</Button>}
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => { if (confirm("Delete this media?")) run(() => api(`/api/assets/${a.id}`, { method: "DELETE" })); }}>Delete</Button>
        </div>
        <ErrorText error={error} />
      </div>
    </div>
  );
}
