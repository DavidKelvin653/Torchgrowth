import Link from "next/link";
import { Bell, Search } from "lucide-react";
import { formatUptime, pageContext, setupChecklist, workerStatus } from "@/lib/page";
import { TorchArt } from "@/components/torch";
import { InstallButton } from "@/components/pwa";
import { q1 } from "@/lib/db";
import { AppProvider } from "@/components/client";
import { BottomNav, ProfileMenu, SideNav, WorkspaceSwitcher } from "@/components/nav";
import { Badge } from "@/components/ui";
import { LogoutButton } from "./logout-button";

export const dynamic = "force-dynamic";

function Logo({ compact = false }: { compact?: boolean }) {
  return (
    <Link href="/" className="flex items-center gap-2.5" aria-label="Torch Growth home">
      <img src="/icon.svg" alt="" width={36} height={36} className="rounded-[10px]" />
      {!compact && (
        <span className="leading-tight">
          <span className="block text-[17px] font-extrabold">Torch <span className="text-ember">Growth</span></span>
          <span className="block text-[11px] text-muted">Launch · Grow · Convert</span>
        </span>
      )}
    </Link>
  );
}

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const { user, workspaces, ws } = await pageContext();
  const worker = await workerStatus();
  const unread = ws ? await q1<{ n: number }>(`SELECT count(*)::int n FROM notifications WHERE workspace_id=$1 AND read_at IS NULL`, [ws.id]) : null;
  const stop = await q1<{ value: { stopped: boolean } }>(`SELECT value FROM system_settings WHERE key='global_stop'`);
  const checklist = ws ? await setupChecklist(ws.id) : [];
  const done = checklist.filter((c) => c.done).length;
  const project = ws ? await q1<{ id: string; name: string; launch_at: Date; published: boolean; status: string; product: string }>(
    `SELECT l.id, l.name, l.launch_at, l.published, l.status, p.name product FROM launches l JOIN products p ON p.id=l.product_id
      WHERE l.workspace_id=$1 AND l.status <> 'archived' ORDER BY (l.launch_at < now()), abs(extract(epoch FROM l.launch_at - now())) LIMIT 1`, [ws.id]) : null;
  const daysLeft = project ? Math.ceil((project.launch_at.getTime() - Date.now()) / 86400_000) : 0;
  const workerBadge = worker.state === "online" ? <Badge tone="ok">● Worker online · up {formatUptime(worker.startedAt)}</Badge> : worker.state === "offline" ? <Badge tone="bad">● Worker offline</Badge> : <Badge tone="warn">● Worker not started</Badge>;
  return (
    <AppProvider value={{ csrf: user.csrfToken, workspaceId: ws?.id ?? null, tz: ws?.timezone ?? "Africa/Lagos" }}>
      <div className="md:grid md:grid-cols-[76px_1fr] lg:grid-cols-[264px_1fr]">
        <aside className="sidebar sticky top-0 hidden h-dvh flex-col gap-5 overflow-y-auto border-r border-white/[.06] p-3 md:flex lg:p-4">
          <div className="hidden lg:block"><Logo /></div>
          <div className="lg:hidden"><Logo compact /></div>
          {workspaces.length > 0 && <div className="hidden lg:block"><p className="mb-1.5 px-1 text-[11px] font-semibold uppercase tracking-wider text-muted/80">Workspace / Brand</p><WorkspaceSwitcher workspaces={workspaces} current={ws?.id ?? null} wide /></div>}
          <SideNav />
          {project && (
            <div className="hidden shrink-0 lg:block">
              <p className="mb-1.5 px-1 text-[11px] font-semibold uppercase tracking-wider text-muted/80">Current launch</p>
              <Link href={`/launches?l=${project.id}`} className="block rounded-[14px] border border-white/10 bg-white/[.03] p-3 hover:border-ember/50">
                <span className="block truncate text-sm font-semibold">{project.name}</span>
                <span className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-muted">
                  <Badge tone={project.published ? "ok" : "muted"}>{project.published ? "● Page live" : "Page offline"}</Badge>
                  {project.status === "launched" || daysLeft <= 0 ? "Launched" : `${daysLeft} day${daysLeft === 1 ? "" : "s"} to go`}
                </span>
              </Link>
            </div>
          )}
          {checklist.length > 0 && done < checklist.length && (
            <div className="relative mt-auto hidden shrink-0 overflow-hidden rounded-[16px] border border-ember/25 p-4 lg:block" style={{ background: "radial-gradient(90% 70% at 50% 0%, rgba(255,106,39,.22), transparent 70%), #13161b" }}>
              <TorchArt idPrefix="side" className="mx-auto -mt-1 mb-2 h-16 w-auto drop-shadow-[0_8px_24px_rgba(255,106,39,.35)]" />
              <p className="text-[15px] font-extrabold leading-tight">Ready to publish? <span className="text-ember">{done}/{checklist.length}</span></p>
              <div className="progress mt-2" role="progressbar" aria-valuemin={0} aria-valuemax={checklist.length} aria-valuenow={done} aria-label="Setup progress"><span style={{ width: `${(done / checklist.length) * 100}%` }} /></div>
              <Link href="/launch" className="mt-2 block text-xs font-semibold text-ember hover:underline">Open the go-live checklist →</Link>
              <ul className="mt-3 space-y-1.5 text-xs">
                {checklist.map((c) => (
                  <li key={c.label}><Link href={c.href} className={`flex items-start gap-2 hover:text-fg ${c.done ? "text-muted" : "text-fg"}`}>
                    <span aria-hidden className={`mt-px grid size-4 shrink-0 place-items-center rounded-full text-[10px] font-bold ${c.done ? "bg-ok text-black" : "border border-ember/60 text-ember"}`}>{c.done ? "✓" : ""}</span>
                    <span>{c.label}<span className="sr-only">{c.done ? " (done)" : " (to do)"}</span></span>
                  </Link></li>
                ))}
              </ul>
            </div>
          )}
          <div className={`${checklist.length && done < checklist.length ? "" : "mt-auto "}hidden text-xs text-muted lg:block`}>
            <p className="truncate" title={user.email}>Signed in as {user.email}</p>
            <LogoutButton />
          </div>
        </aside>
        <div className="min-w-0">
          <header className="sticky top-0 z-30 flex items-center gap-2 border-b border-white/[.06] bg-bg/85 px-4 py-2.5 backdrop-blur sm:gap-3 sm:px-6">
            <div className="md:hidden"><Logo compact /></div>
            {workspaces.length > 0 && <div className="lg:hidden"><WorkspaceSwitcher workspaces={workspaces} current={ws?.id ?? null} /></div>}
            <form action="/search" role="search" className="hidden max-w-md flex-1 lg:block">
              <label className="relative block"><span className="sr-only">Search</span>
                <Search size={18} aria-hidden className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-muted" />
                <input name="q" className="input !min-h-11 !rounded-full !pl-10" placeholder="Search launches, campaigns, content…" maxLength={100} />
              </label>
            </form>
            <div className="ml-auto flex items-center gap-2">
              <Link href="/search" className="grid size-11 place-items-center rounded-full text-muted hover:bg-elevated hover:text-fg lg:hidden" aria-label="Search"><Search size={20} /></Link>
              <InstallButton />
              {stop?.value.stopped && <Badge tone="bad">Publishing stopped</Badge>}
              <Link href="/dashboard" className="hidden sm:block" title={worker.lastSeenAt ? `Last heartbeat ${worker.lastSeenAt.toISOString()}` : "No heartbeat yet"}>{workerBadge}</Link>
              <Link href="/dashboard#notifications" className="relative grid size-11 place-items-center rounded-full text-muted hover:bg-elevated hover:text-fg" aria-label={`Notifications${unread?.n ? `, ${unread.n} unread` : ""}`}>
                <Bell size={20} />
                {!!unread?.n && <span className="absolute right-2 top-2 grid min-w-4 place-items-center rounded-full bg-ember px-1 text-[10px] font-bold text-black">{unread.n > 9 ? "9+" : unread.n}</span>}
              </Link>
              <ProfileMenu email={user.email} />
            </div>
          </header>
          <main className="mx-auto max-w-[1280px] px-4 pb-28 pt-5 sm:px-6 md:pb-10">{children}</main>
        </div>
      </div>
      <BottomNav />
    </AppProvider>
  );
}
