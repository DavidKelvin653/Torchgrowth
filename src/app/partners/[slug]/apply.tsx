"use client";
import { Form } from "@/components/client";
import { useState } from "react";
import { Button } from "@/components/ui";

export function ApplyForm({ slug }: { slug: string }) {
  const [f, setF] = useState({ name: "", email: "", website: "", acceptTerms: false, website2: "" });
  const [state, setState] = useState<{ busy?: boolean; error?: string; done?: boolean }>({});
  if (state.done) return <p role="status" className="rounded-[14px] border border-ok/40 p-4">Thank you. Your application was sent; you will hear back by email.</p>;
  return (
    <Form className="space-y-3" onSubmit={(e) => { e.preventDefault(); setState({ busy: true }); void fetch(`/api/public/partners/${slug}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: f.name, email: f.email, website: f.website || null, acceptTerms: f.acceptTerms, website2: f.website2 }) })
      .then(async (r) => (r.ok ? setState({ done: true }) : setState({ error: ((await r.json().catch(() => ({}))) as { error?: string }).error ?? "Something went wrong" }))).catch(() => setState({ error: "Network error" })); }}>
      <label className="label">Name<input className="input" required maxLength={120} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
      <label className="label">E-mail<input className="input" type="email" required value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></label>
      <label className="label">Website or profile (optional)<input className="input" type="url" value={f.website} onChange={(e) => setF({ ...f, website: e.target.value })} /></label>
      <label className="sr-only" aria-hidden>Leave empty<input tabIndex={-1} autoComplete="off" value={f.website2} onChange={(e) => setF({ ...f, website2: e.target.value })} /></label>
      <label className="flex items-start gap-2 text-sm"><input type="checkbox" required className="mt-0.5 size-5 accent-[#FF6A27]" checked={f.acceptTerms} onChange={(e) => setF({ ...f, acceptTerms: e.target.checked })} />I accept the programme terms. I will promote honestly, disclose that I earn a commission, and never use spam or misleading claims.</label>
      <Button variant="primary" className="w-full" disabled={state.busy || !f.acceptTerms}>Apply</Button>
      {state.error && <p role="alert" className="text-sm text-bad">{state.error}</p>}
    </Form>
  );
}
