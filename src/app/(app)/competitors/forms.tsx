"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui";
import { Form, ErrorText, useAction, useApi } from "@/components/client";

export function AddCompetitor() {
  const api = useApi(), router = useRouter();
  const { run, busy, error } = useAction();
  const [channel, setChannel] = useState("");
  const [label, setLabel] = useState("");
  return (
    <Form className="space-y-3" onSubmit={(e) => { e.preventDefault(); run(async () => { await api("/api/competitors", { body: { channel, label: label || undefined } }); setChannel(""); setLabel(""); router.push("/competitors"); }); }}>
      <label className="label">@handle or channel ID<input className="input" required value={channel} onChange={(e) => setChannel(e.target.value)} placeholder="@somechannel" /></label>
      <label className="label">Label (optional)<input className="input" value={label} maxLength={80} onChange={(e) => setLabel(e.target.value)} /></label>
      <Button variant="primary" disabled={busy || channel.length < 2}>Add channel</Button>
      <ErrorText error={error} />
    </Form>
  );
}
