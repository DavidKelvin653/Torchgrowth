"use client";
import type { ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Button } from "./ui";
import { ErrorText, useAction, useApi } from "./client";

/** One-shot action button for server-rendered pages: calls an API, refreshes or navigates, and shows errors in place. */
export function OpButton({ path, body, method, then, ask, variant, size = "sm", children }: { path: string; body?: unknown; method?: string; then?: string; ask?: string; variant?: "primary" | "secondary" | "ghost" | "danger"; size?: "sm" | "md"; children: ReactNode }) {
  const api = useApi();
  const router = useRouter();
  const { run, busy, error } = useAction();
  return <span className="inline-flex flex-col items-start"><Button size={size} variant={variant} disabled={busy} onClick={() => { if (!ask || confirm(ask)) void run(async () => { await api(path, { method, body }); if (then) router.push(then); }); }}>{busy ? "Working…" : children}</Button><ErrorText error={error} /></span>;
}
