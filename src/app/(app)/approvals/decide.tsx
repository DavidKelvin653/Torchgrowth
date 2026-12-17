"use client";
import { Check, X } from "lucide-react";
import { Button } from "@/components/ui";
import { ErrorText, useAction, useApi } from "@/components/client";

export function Decide({ id }: { id: string }) {
  const api = useApi();
  const { run, busy, error } = useAction();
  return (
    <div className="mt-2">
      <div className="flex gap-2">
        <Button size="sm" variant="primary" disabled={busy} onClick={() => run(() => api(`/api/agents/approvals/${id}`, { body: { decision: "approve" } }))}><Check size={14} /> Approve</Button>
        <Button size="sm" disabled={busy} onClick={() => run(() => api(`/api/agents/approvals/${id}`, { body: { decision: "reject" } }))}><X size={14} /> Reject</Button>
      </div>
      <ErrorText error={error} />
    </div>
  );
}
