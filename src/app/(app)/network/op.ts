"use client";
import { useRouter } from "next/navigation";
import { useAction, useApi } from "@/components/client";

export function useNetwork(path = "/api/network") {
  const api = useApi(), router = useRouter(), { run, busy, error } = useAction();
  return { busy, error, router, op: (op: string, body: Record<string, unknown> = {}) => run(async () => { const r = await api<{ ok?: true; id?: string; state?: string }>(path, { body: { op, ...body } }); router.refresh(); return r; }) };
}
export const date = (iso: string) => new Date(`${iso.slice(0, 10)}T12:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "long" });
