"use client";
import Link from "next/link";
import { Badge, Button, fmtDate } from "./ui";
import { ErrorText, useAction, useApi, useApp } from "./client";

export type FindingView = { id: string; bot: string; kind: string; severity: string; title: string; detail: string; data: Record<string, unknown>; updated_at: string | Date };
const TONE: Record<string, "bad" | "warn" | "ember" | "info"> = { danger: "bad", warning: "warn", opportunity: "ember", info: "info" };

export function FindingsList({ items, empty }: { items: FindingView[]; empty: string }) {
  const api = useApi();
  const { tz } = useApp();
  const { run, busy, error } = useAction();
  if (!items.length) return <p className="text-sm text-muted">{empty}</p>;
  return (
    <ul className="space-y-2">
      {items.map((f) => (
        <li key={f.id} className="rounded-[12px] border border-line bg-elevated/30 p-3">
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone={TONE[f.severity] ?? "info"}>{f.severity}</Badge>
            <span className="text-xs text-muted">{f.bot} · {fmtDate(f.updated_at, tz)}</span>
          </div>
          <p className="mt-1 font-semibold">{f.title}</p>
          {f.detail && <p className="text-sm text-muted">{f.detail}</p>}
          <div className="mt-2 flex flex-wrap gap-2">
            {typeof f.data.postId === "string" && <Link className="text-sm text-ember underline" href={`/posts/${f.data.postId}`}>Open post</Link>}
            {typeof f.data.campaignId === "string" && <Link className="text-sm text-ember underline" href={`/campaigns/${f.data.campaignId}`}>Open campaign</Link>}
            {typeof f.data.url === "string" && /^https:\/\//.test(f.data.url) && <a className="text-sm text-ember underline" href={f.data.url} target="_blank" rel="noopener noreferrer">Details</a>}
            <Button size="sm" disabled={busy} onClick={() => run(() => api(`/api/findings/${f.id}`, { method: "PATCH", body: { status: "done" } }))}>Done</Button>
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => run(() => api(`/api/findings/${f.id}`, { method: "PATCH", body: { status: "dismissed" } }))}>Dismiss</Button>
          </div>
        </li>
      ))}
      <ErrorText error={error} />
    </ul>
  );
}
