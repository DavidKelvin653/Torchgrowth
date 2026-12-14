import Link from "next/link";
import { Bell } from "lucide-react";
import { pageContext, workerStatus } from "@/lib/page";
import { q1 } from "@/lib/db";
import { AppProvider } from "@/components/client";
import { BottomNav, SideNav, WorkspaceSwitcher } from "@/components/nav";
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
          <span className="block text-[11px] text-muted">Plan · Create · Publish</span>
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
  const workerBadge = worker.state === "online" ? <Badge tone="ok">● Worker online</Badge> : worker.state === "offline" ? <Badge tone="bad">● Worker offline</Badge> : <Badge tone="warn">● Worker not started</Badge>;
  return (
    <AppProvider value={{ csrf: user.csrfToken, workspaceId: ws?.id ?? null, tz: ws?.timezone ?? "Africa/Lagos" }}>
      <div className="md:grid md:grid-cols-[76px_1fr] lg:grid-cols-[248px_1fr]">
        <aside className="sticky top-0 hidden h-dvh flex-col gap-6 border-r border-line bg-[#0d1014] p-3 md:flex lg:p-4">
          <div className="hidden lg:block"><Logo /></div>
          <div className="lg:hidden"><Logo compact /></div>
          <SideNav />
          <div className="mt-auto hidden text-xs text-muted lg:block">
            <p className="truncate" title={user.email}>Signed in as {user.email}</p>
            <LogoutButton />
          </div>
        </aside>
        <div className="min-w-0">
          <header className="sticky top-0 z-30 flex items-center gap-2 border-b border-line bg-bg/90 px-4 py-2.5 backdrop-blur sm:gap-3 sm:px-6">
            <div className="md:hidden"><Logo compact /></div>
            {workspaces.length > 0 && <WorkspaceSwitcher workspaces={workspaces} current={ws?.id ?? null} />}
            <div className="ml-auto flex items-center gap-2">
              {stop?.value.stopped && <Badge tone="bad">Publishing stopped</Badge>}
              <Link href="/" className="hidden sm:block" title={worker.lastSeenAt ? `Last heartbeat ${worker.lastSeenAt.toISOString()}` : "No heartbeat yet"}>{workerBadge}</Link>
              <Link href="/#notifications" className="relative grid size-11 place-items-center rounded-full text-muted hover:bg-elevated hover:text-fg" aria-label={`Notifications${unread?.n ? `, ${unread.n} unread` : ""}`}>
                <Bell size={20} />
                {!!unread?.n && <span className="absolute right-2 top-2 grid min-w-4 place-items-center rounded-full bg-ember px-1 text-[10px] font-bold text-black">{unread.n > 9 ? "9+" : unread.n}</span>}
              </Link>
            </div>
          </header>
          <main className="mx-auto max-w-[1280px] px-4 pb-28 pt-5 sm:px-6 md:pb-10">{children}</main>
        </div>
      </div>
      <BottomNav />
    </AppProvider>
  );
}
