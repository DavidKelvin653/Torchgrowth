"use client";
import { useState } from "react";
import { Button } from "@/components/ui";
import { Form, ErrorText, useAction, useApi } from "@/components/client";

export function AddCompetitor() {
  const api = useApi();
  const { run, busy, error } = useAction();
  const [channel, setChannel] = useState("");
  const [label, setLabel] = useState("");
  return (
    <Form className="space-y-3" onSubmit={(e) => { e.preventDefault(); run(async () => { await api("/api/competitors", { body: { channel, label: label || undefined } }); setChannel(""); setLabel(""); }); }}>
      <label className="label">@handle or channel ID<input className="input" required value={channel} onChange={(e) => setChannel(e.target.value)} placeholder="@somechannel" /></label>
      <label className="label">Label (optional)<input className="input" value={label} maxLength={80} onChange={(e) => setLabel(e.target.value)} /></label>
      <Button variant="primary" disabled={busy || channel.length < 2}>Add channel</Button>
      <ErrorText error={error} />
    </Form>
  );
}

export function RemoveCompetitor({ id }: { id: string }) {
  const api = useApi();
  const { run, busy } = useAction();
  return <Button size="sm" variant="ghost" disabled={busy} onClick={() => { if (confirm("Stop tracking this channel? Its history is deleted.")) run(() => api(`/api/competitors/${id}`, { method: "DELETE" })); }}>Remove</Button>;
}
