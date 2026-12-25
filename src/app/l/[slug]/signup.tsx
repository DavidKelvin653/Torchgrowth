"use client";
import { Form } from "@/components/client";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui";

export function Countdown({ at }: { at: string }) {
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => { setNow(Date.now()); const h = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(h); }, []);
  if (now === null) return null;
  const s = Math.max(0, Math.floor((new Date(at).getTime() - now) / 1000));
  const parts = [["days", Math.floor(s / 86400)], ["hours", Math.floor((s % 86400) / 3600)], ["minutes", Math.floor((s % 3600) / 60)], ["seconds", s % 60]] as const;
  return <div className="mt-2 grid grid-cols-4 gap-2 text-center" aria-live="off">{parts.map(([l, v]) => <div key={l}><b className="block text-2xl tabular-nums">{v}</b><span className="text-xs text-muted">{l}</span></div>)}</div>;
}

export function SignupForm({ slug, collectName, beta, consentText, privacyUrl, source, referral, live }: { slug: string; collectName: boolean; beta: boolean; consentText: string; privacyUrl: string; source?: string; referral?: string; live: boolean }) {
  const [f, setF] = useState({ email: "", name: "", wantsBeta: false, betaNote: "", consent: false, website: "" });
  const [state, setState] = useState<{ busy?: boolean; error?: string; done?: { referralUrl: string | null; removalUrl: string | null } }>({});
  const [copied, setCopied] = useState(false);
  if (state.done) return (
    <div role="status" className="space-y-2 rounded-[16px] border border-ok/40 p-4">
      <p className="font-semibold">You are on the list.</p>
      {state.done.referralUrl && <p className="text-sm">Share your personal link; we count how many people join through it:<br /><code className="break-all text-ember">{state.done.referralUrl}</code>
        <button type="button" className="ml-2 underline" onClick={() => { void navigator.clipboard.writeText(state.done!.referralUrl!).then(() => setCopied(true)); }}>{copied ? "Copied" : "Copy"}</button></p>}
      {state.done.removalUrl && <p className="text-xs text-muted">Keep this link to remove yourself later: <a className="break-all underline" href={state.done.removalUrl}>{state.done.removalUrl}</a></p>}
    </div>
  );
  return (
    <Form className="space-y-3" onSubmit={(e) => { e.preventDefault(); setState({ busy: true }); void (async () => {
      const res = await fetch(`/api/public/launch/${slug}/signup`, { method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: f.email, ...(collectName && f.name ? { name: f.name } : {}), wantsBeta: beta && f.wantsBeta, ...(beta && f.wantsBeta && f.betaNote ? { betaNote: f.betaNote } : {}), consent: f.consent, ...(source ? { source } : {}), ...(referral ? { ref: referral } : {}), website: f.website }) }).catch(() => null);
      const j = res ? ((await res.json().catch(() => ({}))) as { error?: string; referralUrl?: string | null; removalUrl?: string | null }) : { error: "Network error. Please try again." };
      setState(res?.ok ? { done: { referralUrl: j.referralUrl ?? null, removalUrl: j.removalUrl ?? null } } : { error: j.error ?? "Something went wrong" });
    })(); }}>
      {collectName && <label className="label">Name (optional)<input className="input" maxLength={80} autoComplete="name" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>}
      <label className="label">E-mail<input className="input" type="email" required maxLength={254} autoComplete="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></label>
      <label className="sr-only" aria-hidden>Leave empty<input tabIndex={-1} autoComplete="off" value={f.website} onChange={(e) => setF({ ...f, website: e.target.value })} /></label>
      {beta && <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-0.5 size-5 shrink-0 accent-[#FF6A27]" checked={f.wantsBeta} onChange={(e) => setF({ ...f, wantsBeta: e.target.checked })} /> I would like to be a beta tester</label>}
      {beta && f.wantsBeta && <label className="label">What would you use it for? (optional)<input className="input" maxLength={300} value={f.betaNote} onChange={(e) => setF({ ...f, betaNote: e.target.value })} /></label>}
      <label className="flex items-start gap-2 text-sm"><input type="checkbox" required className="mt-0.5 size-5 shrink-0 accent-[#FF6A27]" checked={f.consent} onChange={(e) => setF({ ...f, consent: e.target.checked })} /><span>{consentText} <a className="underline" href={privacyUrl} target="_blank" rel="noopener noreferrer">Privacy policy</a></span></label>
      <Button variant="primary" className="w-full" disabled={state.busy || !f.consent}>{live ? "Keep me updated" : "Join the waiting list"}</Button>
      {state.error && <p role="alert" className="text-sm text-bad">{state.error}</p>}
    </Form>
  );
}
