"use client";
import { useState } from "react";
import { Button } from "@/components/ui";
import { ErrorText, Form } from "@/components/client";
import { useOrders } from "../orders/ui";

const L = "label !mb-0";
function Made({ url, label }: { url: string; label: string }) {
  const [copied, setCopied] = useState(false);
  return <div className="mt-3 grid gap-2"><label className={L}>{label}<input readOnly className="input mt-1.5" value={url} onFocus={(e) => e.target.select()} /></label><div className="flex flex-wrap gap-2"><Button size="sm" onClick={() => void navigator.clipboard.writeText(url).then(() => setCopied(true))}>{copied ? "Copied" : "Copy"}</Button><Button asChild size="sm"><a target="_blank" rel="noreferrer" href={`https://wa.me/?text=${encodeURIComponent(url)}`}>Share on WhatsApp</a></Button></div><p className="text-sm text-muted">You see this link only now. Copy it before you leave the page.</p></div>;
}
export function SignupLink() {
  const { op, busy, error, setError } = useOrders("/api/signup"), [f, setF] = useState({ accounts: "5", days: "14", note: "" }), [url, setUrl] = useState("");
  return <><Form className="mt-4 grid items-end gap-3 sm:grid-cols-[8rem_8rem_1fr_auto]" onSubmit={(e) => { e.preventDefault(); const accounts = Number(f.accounts); if (!(accounts >= 1 && accounts <= 100)) return setError("Choose from 1 to 100 businesses"); void op("link", { link: { accounts, days: Number(f.days), note: f.note.trim() || null } }).then((r) => { if (r) setUrl(r.url as string); }); }}>
    <label className={L}>Businesses<input inputMode="numeric" required className="input mt-1.5" value={f.accounts} onChange={(e) => setF({ ...f, accounts: e.target.value })} /></label><label className={L}>Works for<select className="input mt-1.5" value={f.days} onChange={(e) => setF({ ...f, days: e.target.value })}><option value="3">3 days</option><option value="14">14 days</option><option value="60">60 days</option></select></label>
    <label className={L}>Note for you<input maxLength={80} placeholder="Pilot vendors" className="input mt-1.5" value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></label><Button variant="primary" disabled={busy}>Make a sign-up link</Button></Form><ErrorText error={error} />{url && <Made key={url} url={url} label="Sign-up link" />}</>;
}
export function PasswordLink({ id, email }: { id: string; email: string }) {
  const { op, busy, error } = useOrders("/api/signup"), [url, setUrl] = useState("");
  return <div className={url || error ? "basis-full" : ""}>{!url && <Button size="sm" disabled={busy} aria-label={`New password link for ${email}`} onClick={() => { if (confirm(`Make a new password link for ${email}? Anyone who has the link can enter the account, so send it only to them.`)) void op("password", { id }).then((r) => { if (r) setUrl(r.url as string); }); }}>New password link</Button>}{url && <Made url={url} label={`Password link for ${email}, works once within 24 hours`} />}<ErrorText error={error} /></div>;
}
