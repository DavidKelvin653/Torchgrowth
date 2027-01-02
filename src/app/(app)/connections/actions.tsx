"use client";
import { useState } from "react";
import { Button } from "@/components/ui";
import { ErrorText, useAction, useApi } from "@/components/client";

export function ConnectionActions({ id, status, name, workspace, isMock, provider = "linkedin" }: { id: string; status: string; name: string; workspace: string; isMock: boolean; provider?: string }) {
  const api = useApi();
  const { run, busy, error } = useAction();
  const [ack, setAck] = useState(false);
  return (
    <div className="mt-3 border-t border-line pt-3">
      {status === "PENDING_CONFIRMATION" && (
        <div className="mb-3 space-y-2">
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" className="mt-1 size-5 accent-[#FF6A27]" checked={ack} onChange={(e) => setAck(e.target.checked)} />
            <span>I confirm <b>{name}</b> is the profile the <b>{workspace}</b> workspace should publish to.</span>
          </label>
          <Button variant="primary" disabled={!ack || busy} onClick={() => run(() => api(`/api/connections/${id}/confirm`, { method: "POST" }))}>Confirm account</Button>
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        {!isMock && status === "ACTIVE" && <TestConnection id={id} />}
        {!isMock && status !== "DISCONNECTED" && (
          <Button size="sm" disabled={busy} onClick={() => run(async () => { const r = await api<{ url: string }>(`/api/connections/${provider}/start`, { body: { reconnectConnectionId: id } }); window.location.href = r.url; }, { refresh: false })}>Reconnect</Button>
        )}
        {status !== "DISCONNECTED" && (
          <Button size="sm" variant="danger" disabled={busy} onClick={() => {
            if (confirm(`Disconnect ${name}? Campaigns using it will be paused. Posts already on LinkedIn are not deleted.`)) run(() => api(`/api/connections/${id}/disconnect`, { method: "POST" }));
          }}>Disconnect</Button>
        )}
      </div>
      <ErrorText error={error} />
    </div>
  );
}


function TestConnection({ id }: { id: string }) {
  const api = useApi();
  const { run, busy, error } = useAction();
  const [msg, setMsg] = useState<string | null>(null);
  return (
    <span className="inline-flex flex-col">
      <Button size="sm" disabled={busy} onClick={() => run(async () => { const r = await api<{ ok: boolean | null; detail: string }>(`/api/connections/${id}/check`, { method: "POST" }); setMsg(`${r.ok ? "✓" : "✕"} ${r.detail}`); })}>Test connection</Button>
      {msg && <span role="status" className="mt-1 text-xs text-muted">{msg}</span>}
      <ErrorText error={error} />
    </span>
  );
}


/** An account that pays for ads. Connecting it spends nothing. */
export function MetaAds({ configured, missing }: { configured: boolean; missing: string[] }) {
  const api = useApi(), { run, busy, error } = useAction();
  return <div className="mb-4 space-y-2"><Button className="w-full" disabled={!configured || busy} onClick={() => run(async () => { const r = await api<{ url: string }>("/api/connections/meta_ads/start", { body: {} }); window.location.href = r.url; }, { refresh: false })}>Connect a Meta advertising account</Button>
    <p className="text-xs text-muted">{configured ? "For the Ads Manager. Connecting it spends nothing: every campaign needs your yes to its total." : `Not set up on this server: missing ${missing.join(", ")}.`}</p><ErrorText error={error} /></div>;
}

/** Secondary connections: Google Ads (read-only reporting) and the local-only MOCK account. */
export function GoogleAdsAndMock({ configured, missing, mockAllowed }: { configured: boolean; missing: string[]; mockAllowed: boolean }) {
  const api = useApi();
  const { run, busy, error } = useAction();
  return (
    <div className="space-y-2">
      <Button className="w-full" disabled={!configured || busy} onClick={() => run(async () => { const r = await api<{ url: string }>("/api/connections/google_ads/start", { body: {} }); window.location.href = r.url; }, { refresh: false })}>Connect Google Ads (reporting only)</Button>
      <p className="text-xs text-muted">{configured ? "Read-only: spend, clicks and conversions for campaigns you link in the Budget Planner. Never creates or changes ads." : `Not set up on this server: missing ${missing.join(", ")}.`}</p>
      {mockAllowed && <Button className="w-full" disabled={busy} onClick={() => run(() => api("/api/connections/mock", { method: "POST" }))}>Add MOCK account (local demo, publishes nothing)</Button>}
      <ErrorText error={error} />
    </div>
  );
}
