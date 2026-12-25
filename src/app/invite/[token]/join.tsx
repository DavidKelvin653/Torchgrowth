"use client";
import { Form } from "@/components/client";
import { useState } from "react";
import { Button } from "@/components/ui";

function useJoin(path: string, headers: Record<string, string> = {}) {
  const [s, set] = useState<{ busy?: boolean; error?: string }>({});
  const go = async (body: unknown) => {
    set({ busy: true });
    const res = await fetch(path, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) }).catch(() => null);
    if (res?.ok) { window.location.href = "/"; return; }
    set({ error: ((await res?.json().catch(() => null)) as { error?: { message?: string } } | null)?.error?.message ?? "Could not join. Try again." });
  };
  return { ...s, go };
}
export function JoinNew({ token, email }: { token: string; email: string }) {
  const { busy, error, go } = useJoin("/api/public/invite");
  const [password, setPassword] = useState("");
  return <Form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void go({ token, password }); }}><input type="hidden" autoComplete="username" value={email} readOnly /><label className="label">Choose a password<input className="input mt-1.5" type="password" autoComplete="new-password" required minLength={12} maxLength={500} value={password} onChange={(e) => setPassword(e.target.value)} /></label><p className="text-sm text-muted">At least 12 characters.</p><Button variant="primary" className="w-full" disabled={busy || password.length < 12}>Join</Button>{error && <p role="alert" className="text-sm text-bad">{error}</p>}</Form>;
}
export function JoinExisting({ token, csrf }: { token: string; csrf: string }) {
  const { busy, error, go } = useJoin("/api/team/accept", { "x-csrf-token": csrf });
  return <><Button variant="primary" className="w-full" disabled={busy} onClick={() => void go({ token })}>Join</Button>{error && <p role="alert" className="mt-2 text-sm text-bad">{error}</p>}</>;
}
