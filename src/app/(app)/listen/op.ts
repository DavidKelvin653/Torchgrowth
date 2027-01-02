"use client";
import { useRouter } from "next/navigation";
import { useAction, useApi } from "@/components/client";

export type Done = { ok: true; id?: string; /** Shown once. */ address?: string; body?: string; byModel?: boolean; added?: number; known?: number; left?: number; joined?: number; problems?: { url: string; why: string }[] };
export function useListen() {
  const api = useApi(), router = useRouter(), { run, busy, error } = useAction();
  return { busy, error, router, op: (op: string, body: Record<string, unknown> = {}) => run(async () => { const r = await api<Done>("/api/listen", { body: { op, ...body } }); router.refresh(); return r; }) };
}
