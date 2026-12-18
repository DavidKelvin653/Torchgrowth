"use client";
import Link from "next/link";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowRight, ArrowLeftRight, BarChart3, ChevronDown, IdCard, Layers, Lock, X } from "lucide-react";
import { ErrorText, useAction, useApi } from "@/components/client";
import { cn } from "@/components/ui";

export type PlatformId = "instagram" | "facebook" | "linkedin" | "youtube" | "tiktok";
export type Access = { kind: "details" | "analytics" | "publish"; label: string; requested: boolean; note?: string };
export type Account = { id: string; name: string; avatarUrl: string | null; kindLabel: string; status: string; handle?: string | null; via?: string };
export type Platform = { id: PlatformId; label: string; startVia: string; note: string | null; configured: boolean; missing: string[]; accountKind: string; access: Access[]; account: Account | null };

/** Official platform marks, drawn as simple inline SVGs (no external requests). */
export function PlatformMark({ id, size = 44 }: { id: PlatformId; size?: number }) {
  const s = { width: size, height: size };
  switch (id) {
    case "instagram": return (
      <svg viewBox="0 0 48 48" style={s} aria-hidden><defs><radialGradient id="ig" cx="30%" cy="107%" r="150%"><stop offset="0" stopColor="#fdf497" /><stop offset=".05" stopColor="#fdf497" /><stop offset=".45" stopColor="#fd5949" /><stop offset=".6" stopColor="#d6249f" /><stop offset=".9" stopColor="#285AEB" /></radialGradient></defs>
        <rect x="3" y="3" width="42" height="42" rx="12" fill="url(#ig)" /><rect x="12" y="12" width="24" height="24" rx="7" fill="none" stroke="#fff" strokeWidth="3" /><circle cx="24" cy="24" r="5.5" fill="none" stroke="#fff" strokeWidth="3" /><circle cx="31.5" cy="16.5" r="1.8" fill="#fff" /></svg>);
    case "facebook": return (
      <svg viewBox="0 0 48 48" style={s} aria-hidden><circle cx="24" cy="24" r="21" fill="#1877F2" /><path d="M26.6 45V30.6h4.8l.8-5.6h-5.6v-3.6c0-1.6.5-2.7 2.8-2.7h3V13.7c-.5-.1-2.3-.2-4.3-.2-4.3 0-7.2 2.6-7.2 7.4V25h-4.8v5.6h4.8V45z" fill="#fff" /></svg>);
    case "linkedin": return (
      <svg viewBox="0 0 48 48" style={s} aria-hidden><rect x="4" y="4" width="40" height="40" rx="7" fill="#0A66C2" /><path d="M13 19.5h5V35h-5zM15.5 11.8a2.9 2.9 0 1 1 0 5.8 2.9 2.9 0 0 1 0-5.8zM21.3 19.5h4.8v2.1h.1c.7-1.3 2.3-2.6 4.7-2.6 5 0 6 3.3 6 7.6V35h-5v-7.5c0-1.8 0-4.1-2.5-4.1s-2.9 1.9-2.9 4V35h-5z" fill="#fff" /></svg>);
    case "youtube": return (
      <svg viewBox="0 0 48 48" style={s} aria-hidden><rect x="3" y="10" width="42" height="28" rx="9" fill="#FF0000" /><path d="M20 17.5v13l11-6.5z" fill="#fff" /></svg>);
    case "tiktok": return (
      <svg viewBox="0 0 48 48" style={s} aria-hidden>
        <path d="M33.5 6.5c.6 4.5 3.2 7.4 7.5 7.7v5c-2.6.2-4.9-.6-7.5-2.2v9.4c0 12-13 15.7-18.3 7.1-3.4-5.5-1.3-15.2 9.6-15.6v5.3c-.8.1-1.7.3-2.5.6-2.4.8-3.8 2.4-3.4 5.1.7 5.3 10.4 6.8 9.6-3.5V6.5z" fill="#25F4EE" transform="translate(-1.6 -1.2)" />
        <path d="M33.5 6.5c.6 4.5 3.2 7.4 7.5 7.7v5c-2.6.2-4.9-.6-7.5-2.2v9.4c0 12-13 15.7-18.3 7.1-3.4-5.5-1.3-15.2 9.6-15.6v5.3c-.8.1-1.7.3-2.5.6-2.4.8-3.8 2.4-3.4 5.1.7 5.3 10.4 6.8 9.6-3.5V6.5z" fill="#FE2C55" transform="translate(1.4 1.2)" />
        <path d="M33.5 6.5c.6 4.5 3.2 7.4 7.5 7.7v5c-2.6.2-4.9-.6-7.5-2.2v9.4c0 12-13 15.7-18.3 7.1-3.4-5.5-1.3-15.2 9.6-15.6v5.3c-.8.1-1.7.3-2.5.6-2.4.8-3.8 2.4-3.4 5.1.7 5.3 10.4 6.8 9.6-3.5V6.5z" fill="#fff" /></svg>);
  }
}

const PALETTE = ["#0F5A4A", "#5B3A8C", "#8C3A3A", "#1F4E8C", "#7A5A12", "#245C2E"];
export function initialColor(name: string) { let h = 0; for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) >>> 0; return PALETTE[h % PALETTE.length]!; }
const Initial = ({ name, size }: { name: string; size: number }) => (
  <span className="grid shrink-0 place-items-center rounded-full font-bold text-white" style={{ width: size, height: size, background: initialColor(name), fontSize: size * 0.42 }} aria-hidden>{(name.trim()[0] ?? "?").toUpperCase()}</span>
);
const ACCESS_ICON = { details: IdCard, analytics: BarChart3, publish: Layers };

export function ConnectFlow({ workspaces, current, platforms, initial }: { workspaces: { id: string; name: string }[]; current: string; platforms: Platform[]; initial: PlatformId }) {
  const api = useApi();
  const router = useRouter();
  const { run, busy, error } = useAction();
  const [sel, setSel] = useState<PlatformId>(initial);
  const [ack, setAck] = useState(false);
  const p = platforms.find((x) => x.id === sel)!;
  const brand = workspaces.find((w) => w.id === current)!;
  const acc = p.account;
  const pending = acc?.status === "PENDING_CONFIRMATION";
  const start = (reconnectConnectionId?: string) => run(async () => { const r = await api<{ url: string }>(`/api/connections/${reconnectConnectionId && acc?.via ? acc.via : p.startVia}/start`, { body: reconnectConnectionId ? { reconnectConnectionId } : {} }); window.location.href = r.url; }, { refresh: false });
  const choose = (id: PlatformId) => { setSel(id); setAck(false); router.replace(`/connections?p=${id}`, { scroll: false }); };

  return (
    <section aria-labelledby="connect-title" className="mx-auto w-full max-w-[560px]">
      <h1 id="connect-title" className="text-[34px] font-extrabold leading-tight tracking-tight sm:text-[40px]">Connect account</h1>

      <label className="relative mt-5 flex min-h-[64px] items-center gap-3 rounded-[18px] border border-white/10 bg-white/[.03] px-4">
        <Initial name={brand.name} size={42} />
        <span className="min-w-0 flex-1 truncate text-lg font-semibold">{brand.name}</span>
        <ChevronDown size={20} className="shrink-0 text-muted" aria-hidden />
        <span className="sr-only">Brand</span>
        <select className="absolute inset-0 cursor-pointer opacity-0" value={current} aria-label="Brand"
          onChange={(e) => void run(() => api("/api/workspaces/select", { body: { workspaceId: e.target.value } }))}>
          {workspaces.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
        </select>
      </label>

      <h2 className="mt-6 text-lg font-semibold text-muted">Platform</h2>
      <div className="mt-3 grid grid-cols-5 gap-2 sm:gap-3" role="group" aria-label="Platform">
        {platforms.map((x) => (
          <button key={x.id} type="button" aria-pressed={x.id === sel} aria-label={x.label} onClick={() => choose(x.id)}
            className={cn("relative grid aspect-square place-items-center rounded-[16px] border bg-white/[.03] transition", x.id === sel ? "border-ember bg-ember/10 shadow-[0_0_0_1px_rgba(255,106,39,.5)]" : "border-white/10 hover:border-white/25")}>
            <PlatformMark id={x.id} size={36} />
            {x.id === sel && <span className="absolute -right-1.5 -top-1.5 grid size-6 place-items-center rounded-full bg-ember text-[13px] font-bold text-white" aria-hidden>✓</span>}
          </button>
        ))}
      </div>

      <div className="mt-6 rounded-[20px] border border-white/10 bg-white/[.03] p-5">
        <h3 className="text-xl font-bold">{acc ? `Confirm ${p.label} account` : `Choose your ${p.label} account`}</h3>
        <div className="mt-4 flex items-center gap-4">
          <span className="relative shrink-0">
            {acc?.avatarUrl ? <img src={acc.avatarUrl} alt="" width={72} height={72} className="size-[72px] rounded-full object-cover" /> : <Initial name={acc?.name ?? brand.name} size={72} />}
            <span className="absolute -bottom-1 -right-1 rounded-[8px] bg-bg p-0.5"><PlatformMark id={p.id} size={24} /></span>
          </span>
          <div className="min-w-0">
            {acc ? <>
              <p className="truncate text-lg font-bold">{acc.name}</p>
              {acc.handle && <p className="truncate text-muted">@{acc.handle}</p>}
              <p className="text-muted">{acc.kindLabel}{acc.status === "ACTIVE" ? " · connected" : pending ? " · waiting for your confirmation" : acc.status === "REAUTH_REQUIRED" ? " · reconnect required" : ""}</p>
            </> : <>
              <p className="text-lg font-bold">{p.accountKind}</p>
              <p className="text-sm text-muted">You pick the account on {p.label}&apos;s own sign-in page. Torch shows it here for you to confirm before anything can be published.</p>
            </>}
          </div>
        </div>
        {pending && acc && (
          <label className="mt-4 flex items-start gap-2 text-sm"><input type="checkbox" className="mt-0.5 size-5 shrink-0 accent-[#FF6A27]" checked={ack} onChange={(e) => setAck(e.target.checked)} />
            <span>I confirm <b>{acc.name}</b> is the account <b>{brand.name}</b> should publish to.</span></label>
        )}
        {acc && <button type="button" disabled={busy || !p.configured} onClick={() => start()} className="mt-4 flex w-full items-center gap-4 border-t border-white/10 pt-4 text-left disabled:opacity-50">
          <ArrowLeftRight size={22} className="text-ember" aria-hidden /><span>Choose another account</span></button>}
      </div>

      <h2 className="mt-6 text-xl font-bold">Access requested</h2>
      <ul className="mt-3 space-y-3">
        {p.access.map((a) => { const Icon = ACCESS_ICON[a.kind]; return (
          <li key={a.kind} className="flex items-center gap-4">
            <Icon size={24} className="shrink-0 text-muted" aria-hidden />
            <span className="min-w-0 flex-1"><span className={a.requested ? "" : "text-muted"}>{a.label}</span>{a.note && <span className="block text-xs text-muted">{a.note}</span>}</span>
            {a.requested ? <span className="text-xl font-bold text-ok" aria-label="Requested">✓</span> : <X size={20} className="text-muted" aria-label="Not requested" />}
          </li>); })}
      </ul>
      <p className="mt-5 flex items-center gap-3 text-muted"><Lock size={20} aria-hidden />Nothing will be posted when you connect.</p>
      {p.note && <p className="mt-2 text-sm text-muted">{p.note}</p>}

      {!p.configured && <p role="note" className="mt-4 rounded-[12px] border border-warn/40 bg-warn/10 p-3 text-sm">{p.label} is not set up on this server yet (missing {p.missing.join(", ")}). See the setup guide in docs, then restart the server.</p>}
      {pending && acc ? (
        <button type="button" disabled={busy || !ack} onClick={() => void run(() => api(`/api/connections/${acc.id}/confirm`, { method: "POST" }))}
          className="mt-5 flex min-h-[60px] w-full items-center justify-center gap-3 rounded-[18px] bg-ember text-lg font-bold text-[#1a0a02] disabled:opacity-50">Confirm account <ArrowRight size={22} aria-hidden /></button>
      ) : (
        <button type="button" disabled={busy || !p.configured} onClick={() => start(acc && acc.status !== "DISCONNECTED" ? acc.id : undefined)}
          className="mt-5 flex min-h-[60px] w-full items-center justify-center gap-3 rounded-[18px] bg-ember text-lg font-bold text-[#1a0a02] disabled:opacity-50">
          {acc ? `Reconnect ${p.label}` : `Connect ${p.label}`} <ArrowRight size={22} aria-hidden /></button>
      )}
      <ErrorText error={error} />
      <Link href="/" className="mt-2 block py-3 text-center text-lg text-muted hover:text-fg">Cancel</Link>
    </section>
  );
}
