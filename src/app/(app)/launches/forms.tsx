"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { DateTime } from "luxon";
import { Button } from "@/components/ui";
import { Form, ErrorText, useAction, useApi } from "@/components/client";

export function NewLaunch({ products, tz }: { products: { id: string; name: string }[]; tz: string }) {
  const api = useApi();
  const router = useRouter();
  const { run, busy, error } = useAction();
  const [f, setF] = useState({ productId: products[0]!.id, name: "", slug: "", date: "", objective: "waitlist", betaEnabled: false, collectName: false, privacyUrl: "" });
  return (
    <Form className="space-y-2.5" onSubmit={(e) => { e.preventDefault(); void run(async () => {
      const r = await api<{ id: string }>("/api/launches", { body: { productId: f.productId, name: f.name, slug: f.slug, launchAt: DateTime.fromISO(f.date, { zone: tz }).toISO(), objective: f.objective, betaEnabled: f.betaEnabled, collectName: f.collectName, privacyUrl: f.privacyUrl || null } });
      router.push(`/launches?l=${r.id}`);
    }, { refresh: false }); }}>
      <label className="label">Product<select className="input" value={f.productId} onChange={(e) => setF({ ...f, productId: e.target.value })}>{products.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
      <label className="label">Launch name<input className="input" required maxLength={120} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value, slug: f.slug || "" })} /></label>
      <label className="label">Page address (/l/…)<input className="input" required pattern="[a-z0-9][a-z0-9\-]{2,48}" value={f.slug} onChange={(e) => setF({ ...f, slug: e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, "-") })} placeholder="money-app" /></label>
      <label className="label">Launch date and time ({tz})<input className="input" type="datetime-local" required value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></label>
      <label className="label">Goal<select className="input" value={f.objective} onChange={(e) => setF({ ...f, objective: e.target.value })}><option value="waitlist">Waiting list</option><option value="beta">Beta testers</option><option value="sales">Launch-day sales</option><option value="awareness">Awareness</option></select></label>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="size-5 accent-[#FF6A27]" checked={f.betaEnabled || f.objective === "beta"} disabled={f.objective === "beta"} onChange={(e) => setF({ ...f, betaEnabled: e.target.checked })} /> Recruit beta testers</label>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="size-5 accent-[#FF6A27]" checked={f.collectName} onChange={(e) => setF({ ...f, collectName: e.target.checked })} /> Ask for a name (optional field)</label>
      <label className="label">Privacy policy link (required to publish)<input className="input" type="url" value={f.privacyUrl} onChange={(e) => setF({ ...f, privacyUrl: e.target.value })} placeholder="https://…" /></label>
      <Button variant="primary" className="w-full" disabled={busy}>Create launch</Button>
      <ErrorText error={error} />
    </Form>
  );
}

type S = { id: string; slug: string; headline: string; summary: string; consentText: string; privacyUrl: string; published: boolean; betaEnabled: boolean; collectName: boolean; status: string };
export function LaunchSettings({ launch, url }: { launch: S; url: string }) {
  const api = useApi();
  const { run, busy, error } = useAction();
  const [f, setF] = useState(launch);
  const save = (extra: Partial<S> = {}) => run(() => api(`/api/launches/${launch.id}`, { method: "PATCH", body: { headline: f.headline, summary: f.summary, consentText: f.consentText, privacyUrl: f.privacyUrl || null, betaEnabled: f.betaEnabled, collectName: f.collectName, ...extra } }));
  return (
    <div className="space-y-2.5">
      <label className="label">Headline<input className="input" maxLength={140} value={f.headline} onChange={(e) => setF({ ...f, headline: e.target.value })} /></label>
      <label className="label">Description<textarea className="input !min-h-[80px]" maxLength={1200} value={f.summary} onChange={(e) => setF({ ...f, summary: e.target.value })} /></label>
      <label className="label">Consent statement (shown next to an unticked box)<textarea className="input !min-h-[64px]" maxLength={600} value={f.consentText} onChange={(e) => setF({ ...f, consentText: e.target.value })} /></label>
      <label className="label">Privacy policy link<input className="input" type="url" value={f.privacyUrl} onChange={(e) => setF({ ...f, privacyUrl: e.target.value })} /></label>
      <div className="flex flex-wrap gap-2">
        <Button disabled={busy} onClick={() => save()}>Save</Button>
        {launch.published
          ? <Button variant="danger" disabled={busy} onClick={() => save({ published: false } as Partial<S>)}>Take page offline</Button>
          : <Button variant="primary" disabled={busy || launch.status === "archived"} onClick={() => save({ published: true } as Partial<S>)}>Publish page</Button>}
        {launch.published && <a className="inline-flex min-h-10 items-center text-sm text-ember underline" href={url} target="_blank" rel="noreferrer">Open page</a>}
        {launch.status === "planning" && <Button disabled={busy} onClick={() => run(() => api(`/api/launches/${launch.id}`, { method: "PATCH", body: { status: "launched" } }))}>Mark launched</Button>}
        {launch.status !== "archived" && <Button disabled={busy} onClick={() => { if (confirm("Archive this launch? The page goes offline; sign-ups are kept until you delete them.")) void run(() => api(`/api/launches/${launch.id}`, { method: "PATCH", body: { status: "archived" } })); }}>Archive</Button>}
      </div>
      <ErrorText error={error} />
    </div>
  );
}

export function PlanButton({ id, has }: { id: string; has: boolean }) {
  const api = useApi();
  const { run, busy, error } = useAction();
  return <div><Button variant={has ? undefined : "primary"} disabled={busy} onClick={() => run(() => api(`/api/launches/${id}/plan`, { body: {} }))}>{has ? "Rebuild planned milestones" : "Build launch schedule"}</Button><ErrorText error={error} /></div>;
}

export function MilestoneActions({ id, connections, planned, label }: { id: string; connections: { id: string; name: string }[]; planned: boolean; label: string }) {
  const api = useApi();
  const { run, busy, error } = useAction();
  const [sel, setSel] = useState<string[]>(connections.slice(0, 1).map((c) => c.id));
  return (
    <div className="mt-2 space-y-1.5">
      {connections.length ? <div className="flex flex-wrap items-center gap-2">
        {connections.map((c) => <label key={c.id} className="flex items-center gap-1.5 text-xs"><input type="checkbox" className="size-4 accent-[#FF6A27]" checked={sel.includes(c.id)} onChange={(e) => setSel(e.target.checked ? [...sel, c.id] : sel.filter((x) => x !== c.id))} />{c.name}</label>)}
        <Button size="sm" disabled={busy || !sel.length} onClick={() => run(() => api(`/api/launches/milestones/${id}`, { body: { action: "draft", connectionIds: sel } }))}>Create {label.toLowerCase()} draft{sel.length > 1 ? "s" : ""}</Button>
        {planned && <Button size="sm" variant="ghost" disabled={busy} onClick={() => run(() => api(`/api/launches/milestones/${id}`, { body: { action: "skip" } }))}>Skip</Button>}
      </div> : <p className="text-xs text-muted">Connect LinkedIn or a Facebook Page to create text drafts; for Instagram, YouTube and TikTok use their studios with this milestone&apos;s link.</p>}
      <ErrorText error={error} />
    </div>
  );
}

export function DeleteSignup({ id }: { id: string }) {
  const api = useApi();
  const { run, busy } = useAction();
  return <Button size="sm" variant="ghost" disabled={busy} onClick={() => { if (confirm("Delete this sign-up permanently?")) void run(() => api(`/api/launches/signups/${id}`, { method: "DELETE" })); }}>Delete</Button>;
}
