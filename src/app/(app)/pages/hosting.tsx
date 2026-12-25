"use client";
import { useState } from "react";
import { Button, cn } from "@/components/ui";
import { Form, ErrorText, useAction, useApi } from "@/components/client";

type P = { workspaceId: string; canChange: boolean; limits: { sites: number; storageMb: number; bandwidthMb: number }; used: { sites: number; storageMb: number; bandwidthMb: number; views: number } };
const size = (mb: number) => (mb >= 1024 ? `${(mb / 1024).toFixed(1)} GB` : `${mb < 10 ? mb.toFixed(1) : Math.round(mb)} MB`);
export function Hosting({ workspaceId, canChange, limits, used }: P) {
  const api = useApi();
  const { run, busy, error } = useAction();
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ sites: String(limits.sites), storageMb: String(limits.storageMb), bandwidthMb: String(limits.bandwidthMb) });
  const rows = [{ label: "Websites", now: String(used.sites), max: String(limits.sites), share: used.sites / Math.max(1, limits.sites) }, { label: "Files stored", now: size(used.storageMb), max: size(limits.storageMb), share: used.storageMb / Math.max(1, limits.storageMb) }, { label: "Bandwidth this month", now: size(used.bandwidthMb), max: size(limits.bandwidthMb), share: used.bandwidthMb / Math.max(1, limits.bandwidthMb) }];
  return (
    <section className="mt-12"><h2 className="text-xl font-semibold">Hosting</h2><p className="text-sm text-muted">Page sizes are estimated; pictures are measured. When the month&apos;s bandwidth is used up, pictures are hidden. At twice the limit, pages pause until next month.</p>
      <dl className="mt-4 grid gap-6 sm:grid-cols-3">{rows.map((r) => <div key={r.label}><dt className="text-sm text-muted">{r.label}</dt><dd className="mt-0.5 font-medium tabular-nums">{r.now} of {r.max}</dd><div className="mt-2 h-1.5 overflow-hidden rounded-full bg-elevated"><div className={cn("h-full rounded-full", r.share >= 1 ? "bg-bad" : r.share >= 0.8 ? "bg-warn" : "bg-ember")} style={{ width: `${Math.min(100, r.share * 100)}%` }} /></div></div>)}</dl>
      {canChange && !open && <Button className="mt-4" size="sm" onClick={() => setOpen(true)}>Change limits</Button>}
      {canChange && open && <Form className="mt-4 flex flex-wrap items-end gap-3" onSubmit={(e) => { e.preventDefault(); void run(async () => { await api("/api/hosting", { body: { workspaceId, sites: Number(f.sites), storageMb: Number(f.storageMb), bandwidthMb: Number(f.bandwidthMb) } }); setOpen(false); }); }}>{([["sites", "Websites"], ["storageMb", "Storage (MB)"], ["bandwidthMb", "Bandwidth per month (MB)"]] as const).map(([k, l]) => <label key={k} className="label !mb-0 w-40">{l}<input className="input mt-1.5" type="number" min={0} required value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} /></label>)}<Button disabled={busy}>Save limits</Button></Form>}<ErrorText error={error} />
    </section>
  );
}
