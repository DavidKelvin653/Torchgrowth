"use client";
import { useState } from "react";
import { Pause, Play, ShieldCheck, Square } from "lucide-react";
import { Button, Card, CardTitle } from "@/components/ui";
import { ErrorText, useAction, useApi } from "@/components/client";

export function CampaignControls(p: { id: string; status: string; authorized: boolean; approvalMode: string; accountName: string; isMock: boolean; liveAllowed: boolean }) {
  const api = useApi();
  const { run, busy, error } = useAction();
  const [ack, setAck] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const needsAuth = ["DRAFT", "NEEDS_REAUTHORIZATION"].includes(p.status) || (p.status === "PAUSED" && !p.authorized);
  return (
    <Card className="ember-glow h-fit">
      <CardTitle title="Controls" />
      {!p.liveAllowed && <p className="mb-3 text-sm text-warn">ALLOW_LIVE_PUBLISH is false on this server, so live sends will be held.</p>}
      {needsAuth && (
        <div className="space-y-2">
          <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-0.5 size-5 accent-[#FF6A27]" checked={ack} onChange={(e) => setAck(e.target.checked)} />
            <span>I authorize this campaign to {p.approvalMode === "AUTO" ? <b>publish automatically</b> : "prepare posts for my approval and publish the ones I approve"} to <b>{p.accountName}</b>{p.isMock ? " (MOCK)" : ""}, exactly as configured.</span></label>
          <Button variant="primary" className="w-full" disabled={!ack || busy} onClick={() => run(() => api(`/api/campaigns/${p.id}/authorize`, { method: "POST" }))}><ShieldCheck size={18} /> Authorize & activate</Button>
        </div>
      )}
      {p.status === "ACTIVE" && <Button className="w-full" disabled={busy} onClick={() => run(async () => { const r = await api<{ inFlight: number }>(`/api/campaigns/${p.id}/pause`, { method: "POST" }); setMsg(r.inFlight ? "Paused. One send was already in progress and may still complete." : "Paused. No new sends will start."); })}><Pause size={18} /> Pause</Button>}
      {p.status === "PAUSED" && p.authorized && <Button variant="primary" className="w-full" disabled={busy} onClick={() => run(() => api(`/api/campaigns/${p.id}/resume`, { method: "POST" }))}><Play size={18} /> Resume</Button>}
      {p.status !== "STOPPED" && <Button variant="danger" size="sm" className="mt-3 w-full" disabled={busy} onClick={() => { if (confirm("Stop this campaign permanently? Pending posts are cancelled.")) run(() => api(`/api/campaigns/${p.id}/stop`, { method: "POST" })); }}><Square size={16} /> Stop campaign</Button>}
      {msg && <p className="mt-2 text-sm text-warn">{msg}</p>}
      <ErrorText error={error} />
    </Card>
  );
}


export function OptimizationMode({ id, mode }: { id: string; mode: "learn" | "rotate" }) {
  const api = useApi();
  const { run, busy, error } = useAction();
  return (
    <div>
      <label className="sr-only" htmlFor="optmode">Optimization mode</label>
      <select id="optmode" className="input !min-h-10 !py-1.5 text-sm" value={mode} disabled={busy}
        onChange={(e) => run(() => api(`/api/campaigns/${id}`, { method: "PATCH", body: { optimizationMode: e.target.value } }))}>
        <option value="learn">Learn (recommended)</option>
        <option value="rotate">Fixed rotation</option>
      </select>
      <ErrorText error={error} />
    </div>
  );
}
