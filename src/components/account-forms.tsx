"use client";
import { useState } from "react";
import { Button } from "./ui";
import { ErrorText, Form } from "./client";

const L = "label !mb-0";
function usePublic(path: string) {
  const [s, set] = useState<{ busy: boolean; error: string | null }>({ busy: false, error: null });
  const go = async (body: unknown) => {
    set({ busy: true, error: null });
    const res = await fetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).catch(() => null), j = (await res?.json().catch(() => null)) as { to?: string; error?: { message?: string } } | null;
    if (res?.ok) { window.location.assign(j?.to ?? "/"); return; }
    set({ busy: false, error: j?.error?.message ?? "No connection. Your answers are still here, so try again." });
  };
  return { ...s, go };
}
function PasswordField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const [show, setShow] = useState(false);
  return <div className="grid gap-2"><label className={L}>Password<input className="input mt-1.5" type={show ? "text" : "password"} autoComplete="new-password" required minLength={12} maxLength={500} value={value} onChange={(e) => onChange(e.target.value)} /></label>
    <p className="text-sm text-muted">At least 12 characters. Three words you remember work well.</p><label className="flex min-h-9 items-center gap-2 text-sm"><input type="checkbox" checked={show} onChange={(e) => setShow(e.target.checked)} />Show password</label></div>;
}
const KINDS = [["fashion", "I sew or sell clothes"], ["shop", "I sell other products"], ["services", "I offer a service"], ["other", "Something else"]] as const;
export function SignUp({ token }: { token: string }) {
  const { busy, error, go } = usePublic("/api/public/signup"), [f, setF] = useState({ business: "", kind: "", email: "", password: "" });
  return <Form className="grid gap-5" onSubmit={(e) => { e.preventDefault(); void go({ ...f, token, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone ?? "" }); }}>
    <label className={L}>Name of your business<input className="input mt-1.5" required maxLength={120} autoComplete="organization" value={f.business} onChange={(e) => setF({ ...f, business: e.target.value })} /></label>
    <label className={L}>What do you do?<select className="input mt-1.5" required value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })}><option value="" disabled>Choose one</option>{KINDS.map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
    <label className={L}>Your email<input className="input mt-1.5" type="email" required maxLength={200} autoComplete="username" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></label>
    <PasswordField value={f.password} onChange={(password) => setF({ ...f, password })} />
    <Button variant="primary" className="w-full" disabled={busy}>{busy ? "Setting up your business…" : "Create my account"}</Button><ErrorText error={error} /></Form>;
}
export function NewPassword({ token, email }: { token: string; email: string }) {
  const { busy, error, go } = usePublic("/api/public/password"), [password, setPassword] = useState("");
  return <Form className="grid gap-5" onSubmit={(e) => { e.preventDefault(); void go({ token, password }); }}><input type="hidden" autoComplete="username" value={email} readOnly /><PasswordField value={password} onChange={setPassword} /><Button variant="primary" className="w-full" disabled={busy}>{busy ? "One moment…" : "Save and sign in"}</Button><ErrorText error={error} /></Form>;
}
