"use client";
import { Form } from "@/components/client";
import { useState } from "react";
import { Button } from "@/components/ui";

export function LoginForm() {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <Form
      className="space-y-4"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError(null);
        const f = new FormData(e.currentTarget);
        const res = await fetch("/api/auth/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: f.get("email"), password: f.get("password") }) });
        if (res.ok) window.location.href = ((await res.json().catch(() => null)) as { to?: string } | null)?.to ?? "/";
        else {
          setError((await res.json().catch(() => null))?.error?.message ?? "Sign in failed");
          setBusy(false);
        }
      }}
    >
      <div><label className="label" htmlFor="email">Email</label><input id="email" name="email" type="email" autoComplete="username" required className="input" /></div>
      <div><label className="label" htmlFor="password">Password</label><input id="password" name="password" type="password" autoComplete="current-password" required className="input" /></div>
      {error && <p role="alert" className="text-sm text-bad">{error}</p>}
      <Button variant="primary" className="w-full" disabled={busy}>{busy ? "Signing in…" : "Sign in"}</Button>
      <p className="text-sm text-muted">Forgot your password? Ask the person who gave you access for a new password link.</p>
    </Form>
  );
}
