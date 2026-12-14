"use client";
import { useState } from "react";
import { OctagonX, Play } from "lucide-react";
import { Button } from "@/components/ui";
import { ErrorText, useAction, useApi } from "@/components/client";

export function MarkRead() {
  const api = useApi();
  const { run, busy } = useAction();
  return <Button size="sm" variant="ghost" disabled={busy} onClick={() => run(() => api("/api/notifications/read", { method: "POST" }))}>Mark all read</Button>;
}

export function StopSwitch({ stopped }: { stopped: boolean }) {
  const api = useApi();
  const { run, busy, error } = useAction();
  const [msg, setMsg] = useState<string | null>(null);
  return (
    <div>
      <div className="flex flex-wrap items-center gap-3">
        {stopped ? (
          <Button variant="primary" disabled={busy} onClick={() => run(() => api("/api/system/stop", { body: { stopped: false } }))}><Play size={18} /> Resume all publishing</Button>
        ) : (
          <Button variant="danger" disabled={busy} onClick={() => {
            if (!confirm("Stop ALL publishing across every workspace? Future sends will be held. A request already in progress cannot be recalled.")) return;
            run(async () => { const r = await api<{ inFlight: number }>("/api/system/stop", { body: { stopped: true } }); setMsg(r.inFlight ? `${r.inFlight} send(s) were already in progress and may still complete.` : "No sends were in progress."); });
          }}><OctagonX size={18} /> Emergency stop</Button>
        )}
        <p className="text-xs text-muted">{stopped ? "All sends are held until you resume." : "Holds every future send immediately."}</p>
      </div>
      {msg && <p className="mt-2 text-sm text-warn">{msg}</p>}
      <ErrorText error={error} />
    </div>
  );
}
