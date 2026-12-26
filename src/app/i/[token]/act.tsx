"use client";
import { Form } from "@/components/client";
import { useState } from "react";
import { useRouter } from "next/navigation";

export function Act({ token, mode, label, needEmail, order = false, whole = null }: { /** Offers to pay the whole rest at once. */ whole?: string | null; token: string; mode: "pay" | "quote"; label: string; needEmail: boolean; order?: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false), [error, setError] = useState(""), [email, setEmail] = useState("");
  const go = async (what: "pay" | "all" | "accept" | "decline") => {
    setBusy(true); setError("");
    try {
      const res = await fetch(`/api/public/invoices/${token}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(what === "pay" || what === "all" ? { do: "pay", all: what === "all", email: email || null } : { do: what }) }), j = (await res.json().catch(() => ({}))) as { url?: string; error?: string };
      if (!res.ok) throw new Error(j.error ?? "Please try again.");
      if (j.url) { window.location.assign(j.url); return; }
      router.refresh();
    } catch (e) { setError((e as Error).message); }
    setBusy(false);
  };
  const main = "min-h-12 w-full rounded-xl bg-[#17181b] px-5 font-medium text-[#fff] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#17181b] disabled:opacity-60";
  return (
    <Form className="mt-8 grid gap-3" onSubmit={(e) => { e.preventDefault(); void go(mode === "pay" ? "pay" : "accept"); }}>
      {needEmail && <label className="grid gap-1.5 text-sm">Your email, for the Paystack receipt<input type="email" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} className="min-h-12 rounded-xl border border-[#8b8e96] bg-[#fff] px-4 text-base" /></label>}
      <button className={main} disabled={busy}>{busy ? "One moment…" : mode === "pay" ? label : order ? "Confirm order" : "Accept quote"}</button>
      {mode === "quote" && <button type="button" disabled={busy} onClick={() => void go("decline")} className="min-h-12 rounded-xl px-5">{order ? "I do not want this" : "Decline"}</button>}
      {whole && <button type="button" disabled={busy} onClick={(e) => { if (e.currentTarget.form!.reportValidity()) void go("all"); }} className="min-h-12 rounded-xl border border-[#8b8e96] px-5">{whole}</button>}
      {mode === "pay" && <p className="text-center text-sm text-[#5b5e66]">You pay on Paystack&apos;s own page.</p>}
      {error && <p role="alert" className="text-sm text-[#a3271b]">{error}</p>}
    </Form>
  );
}
