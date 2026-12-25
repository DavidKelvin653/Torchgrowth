"use client";
import { useState } from "react";
import { Button } from "@/components/ui";
import { Form, ErrorText, useAction, useApi } from "@/components/client";

export function BriefingSettings({ initial }: { initial: { daily: boolean; weekly: boolean; hour: number } }) {
  const api = useApi();
  const { run, busy, error } = useAction();
  const [f, setF] = useState({ daily: initial.daily, weekly: initial.weekly, hour: initial.hour });
  return (
    <details className="text-sm"><summary className="cursor-pointer font-medium">Schedule</summary>
      <Form className="mt-2 space-y-2" onSubmit={(e) => { e.preventDefault(); void run(() => api("/api/briefing", { body: { op: "settings", ...f } })); }}>
        <label className="flex items-center gap-2"><input type="checkbox" className="size-4 accent-ember" checked={f.daily} onChange={(e) => setF({ ...f, daily: e.target.checked })} />Every day</label>
        <label className="flex items-center gap-2"><input type="checkbox" className="size-4 accent-ember" checked={f.weekly} onChange={(e) => setF({ ...f, weekly: e.target.checked })} />Every Monday</label>
        <label className="label">At<select className="input" value={f.hour} onChange={(e) => setF({ ...f, hour: Number(e.target.value) })}>{Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{String(h).padStart(2, "0")}:00</option>)}</select></label>
        <Button size="sm" disabled={busy}>Save</Button><ErrorText error={error} />
      </Form></details>
  );
}
