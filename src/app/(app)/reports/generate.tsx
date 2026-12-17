"use client";
import { Button } from "@/components/ui";
import { ErrorText, useAction, useApi } from "@/components/client";

export function GenerateReport() {
  const api = useApi();
  const { run, busy, error } = useAction();
  return <div><Button disabled={busy} onClick={() => run(() => api("/api/reports", { body: {} }))}>Generate today&apos;s report so far</Button><ErrorText error={error} /></div>;
}
