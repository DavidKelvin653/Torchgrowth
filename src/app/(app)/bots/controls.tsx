"use client";
import { useState } from "react";
import { Play } from "lucide-react";
import { Button } from "@/components/ui";
import { Form, ErrorText, useAction, useApi } from "@/components/client";

const PRESETS = [[30, "Every 30 min"], [60, "Hourly"], [360, "Every 6 h"], [720, "Every 12 h"], [1440, "Daily"], [10080, "Weekly"]] as const;

export function BotControls({ bot, enabled, interval, dailyLimit, config }: { bot: string; enabled: boolean; interval: number; dailyLimit: number; config: Record<string, unknown> }) {
  const api = useApi();
  const { run, busy, error } = useAction();
  const [result, setResult] = useState<string | null>(null);
  const [region, setRegion] = useState(String(config.regionCode ?? "NG"));
  const [maxDrafts, setMaxDrafts] = useState(String(config.maxPendingDrafts ?? 3));
  const patch = (b: Record<string, unknown>) => run(() => api(`/api/bots/${bot}`, { method: "PATCH", body: b }));
  return (
    <div className="mt-3 space-y-3 border-t border-line pt-3">
      <div className="flex flex-wrap items-end gap-2">
        <Button size="sm" variant={enabled ? "secondary" : "primary"} disabled={busy} onClick={() => patch({ enabled: !enabled })} aria-pressed={enabled}>{enabled ? "Turn off" : "Turn on"}</Button>
        <label className="text-xs text-muted">Schedule
          <select className="input !min-h-9 !py-1 text-sm" value={PRESETS.some(([m]) => m === interval) ? interval : ""} disabled={busy} onChange={(e) => patch({ intervalMinutes: Number(e.target.value) })}>
            {!PRESETS.some(([m]) => m === interval) && <option value="">Every {interval} min</option>}
            {PRESETS.map(([m, l]) => <option key={m} value={m}>{l}</option>)}
          </select></label>
        <label className="text-xs text-muted">Max runs/day
          <input className="input !min-h-9 !w-20 !py-1 text-sm" type="number" min={1} max={288} defaultValue={dailyLimit} onBlur={(e) => Number(e.target.value) !== dailyLimit && patch({ dailyRunLimit: Number(e.target.value) })} /></label>
        <Button size="sm" disabled={busy} onClick={() => run(async () => { const r = await api<{ status: string; summary: string }>(`/api/bots/${bot}/run`, { method: "POST" }); setResult(`${r.status}: ${r.summary}`); })}><Play size={14} /> Run now</Button>
      </div>
      {bot === "trends" && (
        <Form className="flex items-end gap-2" onSubmit={(e) => { e.preventDefault(); patch({ config: { ...config, regionCode: region.toUpperCase().slice(0, 2) } }); }}>
          <label className="text-xs text-muted">YouTube region (2 letters)<input className="input !min-h-9 !w-20 !py-1 text-sm uppercase" maxLength={2} value={region} onChange={(e) => setRegion(e.target.value)} /></label>
          <Button size="sm" disabled={busy}>Save</Button>
        </Form>
      )}
      {bot === "strategy" && (
        <Form className="flex items-end gap-2" onSubmit={(e) => { e.preventDefault(); patch({ config: { ...config, maxPendingDrafts: Math.max(1, Math.min(10, Number(maxDrafts))) } }); }}>
          <label className="text-xs text-muted">Max experiment drafts waiting for approval<input className="input !min-h-9 !w-20 !py-1 text-sm" type="number" min={1} max={10} value={maxDrafts} onChange={(e) => setMaxDrafts(e.target.value)} /></label>
          <Button size="sm" disabled={busy}>Save</Button>
        </Form>
      )}
      {result && <p role="status" className="text-sm text-muted">{result}</p>}
      <ErrorText error={error} />
    </div>
  );
}
