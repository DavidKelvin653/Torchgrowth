"use client";
import { useRouter } from "next/navigation";
import { readDraft, saveDraft } from "@/lib/phone";
import { useAction, useApi, useApp } from "@/components/client";

export function usePath() {
  const api = useApi(), router = useRouter(), { user, workspaceId } = useApp(), { run, busy, error } = useAction();
  return { busy, error, router, op: (op: string, body: Record<string, unknown> = {}) => run(async () => { const r = await api<{ ok?: boolean; id?: string }>("/api/path", { body: { op, ...body } }); router.refresh(); return r; }),
    /** Puts a request in the Arena for the person to read and send. What they were writing there stays above it. */
    ask: (text: string) => { const k = `${user}:${workspaceId}:arena:new`, had = readDraft<string>(k); saveDraft(k, had && had !== text ? `${had}\n\n${text}` : text); router.push("/"); } };
}
