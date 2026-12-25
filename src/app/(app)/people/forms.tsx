"use client";
import { useState } from "react";
import { Button } from "@/components/ui";
import { Form, ErrorText, useAction, useApi } from "@/components/client";

type R = { id: string; label: string; does: string }[];
export function InviteForm({ roles }: { roles: R }) {
  const api = useApi();
  const { run, busy, error } = useAction();
  const [f, setF] = useState({ email: "", role: "editor" });
  const [link, setLink] = useState<{ url: string; email: string; copied: boolean } | null>(null);
  return (
    <Form onSubmit={(e) => { e.preventDefault(); void run(async () => { const r = await api<{ url: string }>("/api/team", { body: f }); setLink({ url: r.url, email: f.email, copied: false }); setF({ ...f, email: "" }); }); }}>
      <div className="grid gap-2 sm:grid-cols-[1fr_160px_auto] sm:items-end"><label className="label !mb-0">Email<input className="input mt-1.5" type="email" required maxLength={200} value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></label><label className="label !mb-0">Role<select className="input mt-1.5" value={f.role} onChange={(e) => setF({ ...f, role: e.target.value })}>{roles.map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}</select></label><Button variant="primary" disabled={busy}>Create invitation</Button></div>
      <p className="mt-1.5 text-sm text-muted">{roles.find((r) => r.id === f.role)?.does}</p>
      {link && <div role="status" className="mt-4 border-l-2 border-ember pl-4"><p className="font-medium">Send this link to {link.email} yourself. Torch does not email it.</p><p className="mt-1 text-sm text-muted">It works once, for 7 days, and is shown only now. Anyone who has it can join.</p><div className="mt-2 flex flex-wrap gap-2"><input aria-label="Invitation link" readOnly className="input min-w-0 flex-1 basis-60 font-mono text-xs" value={link.url} onFocus={(e) => e.target.select()} /><Button type="button" onClick={() => void navigator.clipboard.writeText(link.url).then(() => setLink({ ...link, copied: true }))}>{link.copied ? "Copied" : "Copy"}</Button></div></div>}
      <ErrorText error={error} />
    </Form>
  );
}
export function RoleSelect({ id, role, email, roles }: { id: string; role: string; email: string; roles: R }) {
  const api = useApi();
  const { run, busy, error } = useAction();
  return <span><select aria-label={`Role of ${email}`} className="input !min-h-10 !w-auto" disabled={busy} value={role} onChange={(e) => void run(() => api(`/api/team/${id}`, { body: { action: e.target.value } }))}>{roles.map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}</select><ErrorText error={error} /></span>;
}
