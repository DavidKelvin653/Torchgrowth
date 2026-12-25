"use client";
import { useState } from "react";
import { Badge, Button } from "@/components/ui";
import { Form, ErrorText, useAction, useApi } from "@/components/client";

type Auth = { id: string; status: string; status_reason: string | null; connection_ids: string[]; angles: string[]; content_types: string[]; max_daily: number; max_weekly: number; window_start: string; window_end: string; expires_at: string; created_at: string; ai_cost_limit_usd: string | null };
type Preview = { issues: string[]; slots: { at: string; local: string; outcome: "auto" | "approval"; reason: string }[]; note: string };
const SAFETY = [["facts_only", "Only text generated from the product's approved facts"], ["brand_rules", "Caption passes your brand's forbidden-claims and length rules"], ["confirmed_links", "Links only to confirmed product URLs"], ["licensed_media", "Only media with confirmed usage rights"]] as const;
const TONE: Record<string, "ok" | "warn" | "bad" | "muted"> = { active: "ok", paused: "warn", revoked: "muted", expired: "muted", needs_renewal: "bad", superseded: "muted" };

export function AutopublishPanel({ campaignId, campaignActive, current, history, connections, angles, contentTypes, maxPerDay, tz }: { campaignId: string; campaignActive: boolean; current: Auth | null; history: Auth[];
  connections: { id: string; name: string; provider: string; eligible: boolean; reason: string | null; isCampaign: boolean }[]; angles: string[]; contentTypes: string[]; maxPerDay: number; tz: string }) {
  const api = useApi();
  const { run, busy, error } = useAction();
  const open = current && ["active", "paused"].includes(current.status) ? current : null;
  const [f, setF] = useState({ connectionIds: connections.filter((c) => c.isCampaign).map((c) => c.id), angles, contentTypes, maxDaily: 1, maxWeekly: Math.min(7, 50), windowStart: "08:00", windowEnd: "20:00", days: 30, aiCost: "" });
  const [safety, setSafety] = useState<string[]>([]);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [confirm, setConfirm] = useState(false);
  const body = () => ({ connectionIds: f.connectionIds, angles: f.angles, contentTypes: f.contentTypes, maxDaily: f.maxDaily, maxWeekly: f.maxWeekly, windowStart: f.windowStart, windowEnd: f.windowEnd, days: f.days, aiCostLimitUsd: f.aiCost ? Number(f.aiCost) : null, safety });
  const toggle = (k: "connectionIds" | "angles" | "contentTypes", v: string) => { setPreview(null); setConfirm(false); setF({ ...f, [k]: f[k].includes(v) ? f[k].filter((x) => x !== v) : [...f[k], v] }); };
  const set = (patch: Partial<typeof f>) => { setPreview(null); setConfirm(false); setF({ ...f, ...patch }); };
  const ctl = (action: string, ask?: string) => { if (!ask || confirm_(ask)) void run(() => api(`/api/campaigns/${campaignId}/autopublish/control`, { body: { action } })); };
  return (
    <div className="space-y-4">
      {open ? (
        <div className="rounded-[14px] border border-ember/50 bg-ember/5 p-4">
          <p className="flex flex-wrap items-center gap-2"><b>Autonomous publishing</b><Badge tone={TONE[open.status]}>{open.status}</Badge><span className="text-sm text-muted">until {new Date(open.expires_at).toLocaleDateString("en-GB", { timeZone: tz, day: "numeric", month: "short", year: "numeric" })}</span></p>
          <ul className="mt-2 grid gap-1 text-sm sm:grid-cols-2">
            <li>Accounts: {connections.filter((c) => open.connection_ids.includes(c.id)).map((c) => c.name).join(", ")}</li>
            <li>Up to {open.max_daily}/day and {open.max_weekly}/week</li>
            <li>Window {open.window_start.slice(0, 5)}–{open.window_end.slice(0, 5)} ({tz})</li>
            <li>Types: {open.content_types.join(", ")}{open.ai_cost_limit_usd ? ` · AI ≤ $${Number(open.ai_cost_limit_usd).toFixed(2)}/month` : ""}</li>
            <li className="sm:col-span-2">Categories: {open.angles.join(", ")}</li>
          </ul>
          <div className="mt-3 flex flex-wrap gap-2">
            {open.status === "active" ? <Button size="sm" disabled={busy} onClick={() => ctl("pause")}>Pause</Button> : <Button size="sm" variant="primary" disabled={busy} onClick={() => ctl("resume")}>Resume</Button>}
            <Button size="sm" disabled={busy} onClick={() => ctl("revoke", "Revoke the authorization? Scheduled automatic posts go back to your approval queue.")}>Revoke</Button>
            <Button size="sm" variant="danger" disabled={busy} onClick={() => ctl("emergency_stop", "Emergency stop: revoke, pause the campaign and return every unsent automatic post to your approval queue?")}>Emergency stop</Button>
          </div>
          <p className="mt-2 text-xs text-muted">Pausing or revoking returns unsent automatic posts to your approval queue. Posts already sending cannot be recalled.</p>
        </div>
      ) : !campaignActive ? <p className="text-sm text-muted">Authorize and activate the campaign first; then you can let it publish within limits.</p> : (
        <Form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void run(async () => { await api(`/api/campaigns/${campaignId}/autopublish`, { body: { ...body(), confirm: true } }); setPreview(null); setConfirm(false); }); }}>
          <fieldset><legend className="label">Accounts</legend><div className="flex flex-wrap gap-2">{connections.map((c) => (
            <label key={c.id} className={`chip ${f.connectionIds.includes(c.id) ? "chip-on" : ""} ${c.eligible ? "" : "opacity-50"}`} title={c.reason ?? undefined}>
              <input type="checkbox" className="sr-only" disabled={!c.eligible || c.isCampaign} checked={f.connectionIds.includes(c.id)} onChange={() => toggle("connectionIds", c.id)} />{c.name}{c.reason ? ` (${c.reason})` : ""}</label>))}</div></fieldset>
          <fieldset><legend className="label">Allowed content categories</legend><div className="flex flex-wrap gap-2">{angles.map((a) => (
            <label key={a} className={`chip ${f.angles.includes(a) ? "chip-on" : ""}`}><input type="checkbox" className="sr-only" checked={f.angles.includes(a)} onChange={() => toggle("angles", a)} />{a}</label>))}</div></fieldset>
          <fieldset><legend className="label">Content types</legend><div className="flex flex-wrap gap-2">{contentTypes.map((a) => (
            <label key={a} className={`chip ${f.contentTypes.includes(a) ? "chip-on" : ""}`}><input type="checkbox" className="sr-only" checked={f.contentTypes.includes(a)} onChange={() => toggle("contentTypes", a)} />{a}</label>))}</div></fieldset>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 [&>*]:min-w-0">
            <label className="label">Max per day<input className="input" type="number" min={1} max={maxPerDay} value={f.maxDaily} onChange={(e) => set({ maxDaily: Number(e.target.value) })} /></label>
            <label className="label">Max per week<input className="input" type="number" min={1} max={50} value={f.maxWeekly} onChange={(e) => set({ maxWeekly: Number(e.target.value) })} /></label>
            <label className="label">Window from<input className="input" type="time" value={f.windowStart} onChange={(e) => set({ windowStart: e.target.value })} /></label>
            <label className="label">Window to<input className="input" type="time" value={f.windowEnd} onChange={(e) => set({ windowEnd: e.target.value })} /></label>
            <label className="label">Duration (days, max 90)<input className="input" type="number" min={1} max={90} value={f.days} onChange={(e) => set({ days: Number(e.target.value) })} /></label>
            <label className="label">AI spend limit $/month<input className="input" inputMode="decimal" placeholder="none" value={f.aiCost} onChange={(e) => set({ aiCost: e.target.value })} /></label>
          </div>
          <fieldset><legend className="label">Content safety (all required)</legend>{SAFETY.map(([k, l]) => (
            <label key={k} className="mt-1 flex items-start gap-2 text-sm"><input type="checkbox" className="mt-0.5 size-5 shrink-0 accent-[#FF6A27]" checked={safety.includes(k)} onChange={(e) => { setPreview(null); setConfirm(false); setSafety(e.target.checked ? [...safety, k] : safety.filter((x) => x !== k)); }} />{l}</label>))}</fieldset>
          <Button type="button" disabled={busy} onClick={() => run(async () => setPreview(await api<Preview>(`/api/campaigns/${campaignId}/autopublish/preview`, { body: body() })), { refresh: false })}>Preview next 7 days</Button>
          {preview && <div className="rounded-[12px] border border-line p-3 text-sm">
            {preview.issues.length > 0 && <ul className="mb-2 space-y-1 text-bad">{preview.issues.map((x) => <li key={x}>⚠ {x}</li>)}</ul>}
            {preview.slots.length ? <ul className="space-y-1">{preview.slots.map((s) => <li key={s.at} className="flex flex-wrap gap-2"><span className="w-32 shrink-0">{s.local}</span><Badge tone={s.outcome === "auto" ? "ok" : "warn"}>{s.outcome === "auto" ? "publishes automatically" : "needs your approval"}</Badge><span className="text-muted">{s.reason}</span></li>)}</ul> : <p className="text-muted">No campaign slots in the next 7 days.</p>}
            <p className="mt-2 text-xs text-muted">{preview.note}</p>
            <label className="mt-2 flex items-start gap-2"><input type="checkbox" className="mt-0.5 size-5 shrink-0 accent-[#FF6A27]" checked={confirm} onChange={(e) => setConfirm(e.target.checked)} /><span>I reviewed this and authorize these posts to publish without individual approval, within these limits. This does not allow any paid advertising.</span></label>
          </div>}
          <Button variant="primary" disabled={busy || !preview || preview.issues.length > 0 || !confirm}>Authorize autonomous publishing</Button>
        </Form>
      )}
      <ErrorText error={error} />
      {history.length > 0 && <details className="text-sm"><summary className="cursor-pointer text-muted">Authorization history ({history.length})</summary>
        <ul className="mt-2 space-y-1">{history.map((h) => <li key={h.id} className="flex flex-wrap gap-2"><Badge tone={TONE[h.status]}>{h.status}</Badge><span>{new Date(h.created_at).toLocaleString("en-GB", { timeZone: tz })}</span><span className="text-muted">{h.status_reason ?? ""}</span></li>)}</ul></details>}
    </div>
  );
}
const confirm_ = (m: string) => window.confirm(m);
