"use client";
import { useState } from "react";
import { Button } from "@/components/ui";
import { ErrorText, useAction, useApi } from "@/components/client";

export function ConnectButtons({ linkedinReady, mockAllowed }: { linkedinReady: boolean; mockAllowed: boolean }) {
  const api = useApi();
  const { run, busy, error } = useAction();
  return (
    <div className="space-y-2">
      <Button variant="primary" className="w-full" disabled={!linkedinReady || busy}
        onClick={() => run(async () => { const r = await api<{ url: string }>("/api/connections/linkedin/start", { body: {} }); window.location.href = r.url; }, { refresh: false })}>
        Connect LinkedIn profile
      </Button>
      {mockAllowed && (
        <Button className="w-full" disabled={busy} onClick={() => run(() => api("/api/connections/mock", { method: "POST" }))}>
          Add MOCK account (local demo, publishes nothing)
        </Button>
      )}
      <ErrorText error={error} />
    </div>
  );
}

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


/** Connect buttons for the other supported platforms. Disabled with the reason when the server isn't configured. */
export function PlatformConnect({ platforms }: { platforms: { id: string; label: string; configured: boolean; missing: string[]; note: string }[] }) {
  const api = useApi();
  const { run, busy, error } = useAction();
  return (
    <div className="space-y-3">
      {platforms.map((p) => (
        <div key={p.id} className="rounded-[10px] border border-line p-3">
          <Button className="w-full" variant={p.configured ? "primary" : "secondary"} disabled={!p.configured || busy}
            onClick={() => run(async () => { const r = await api<{ url: string }>(`/api/connections/${p.id}/start`, { body: {} }); window.location.href = r.url; }, { refresh: false })}>
            Connect {p.label}
          </Button>
          <p className="mt-1.5 text-xs text-muted">{p.configured ? p.note : `Server not configured: missing ${p.missing.join(", ")}.`}</p>
        </div>
      ))}
      <ErrorText error={error} />
    </div>
  );
}
