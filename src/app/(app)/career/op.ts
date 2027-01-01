"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { useAction, useApi } from "@/components/client";

export function useCareer() {
  const api = useApi(), router = useRouter(), { run, busy, error } = useAction();
  return { busy, error, router, /** Saves and shows the page again. Null when it did not work; the reason is in `error`. */ op: <T = { ok?: true; id?: string }>(op: string, body: Record<string, unknown> = {}) => run(async () => { const r = await api<T>("/api/career", { body: { op, ...body } }); router.refresh(); return r; }),
    /** Asks without changing anything on the page. */ ask: <T,>(op: string, body: Record<string, unknown> = {}) => run(() => api<T>("/api/career", { body: { op, ...body } }), { refresh: false }),
    business: <T,>(body: Record<string, unknown>) => run(() => api<T>("/api/career/business", { body }), { refresh: false }) };
}
/** Copies, and says so only when the browser did. */
export function useCopy() { const [did, set] = useState<string | null>(null); return { did, copy: async (key: string, text: string) => { try { await navigator.clipboard.writeText(text); set(key); } catch { set("no"); } } }; }
export { dateOf } from "./date";
export const row = "flex min-h-11 items-center gap-2 font-medium";
