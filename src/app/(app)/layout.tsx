import Link from "next/link";
import { Bell } from "lucide-react";
import { formatUptime, pageContext, setupChecklist, workerStatus } from "@/lib/page";
import { InstallButton } from "@/components/pwa";
import { q1 } from "@/lib/db";
import { AppProvider } from "@/components/client";
import { AreaTabs, BottomNav, CommandPalette, HelpLink, MenuDrawer, ProfileMenu, SearchTrigger, SideNav, WorkspaceSwitcher } from "@/components/nav";
import { Badge } from "@/components/ui";
import { Tour } from "@/components/tour";
import { ROLE_INFO } from "@/lib/roles";
import { StudioSwitch } from "@/components/studio";
import { currentStudio } from "@/domain/studios";
import { setupOf, steps } from "@/domain/setup";
import { planNotice, planOf } from "@/domain/plans";
import { LogoutButton } from "./logout-button";
import { Connection } from "@/components/drafts";
import { LookGuard } from "@/components/look-guard";

export const dynamic = "force-dynamic";

function Logo({ compact = false }: { compact?: boolean }) {
  return (
    <Link href="/" className="flex items-center gap-2.5" aria-label="Torch Growth home">
      <img src="/icon.svg" alt="" width={36} height={36} className="rounded-[10px]" />
      {!compact && (
        <span className="leading-tight">
          <span className="block text-[17px] font-extrabold">Torch <span className="text-ember">Growth</span></span>
          <span className="block text-[11px] text-muted">The CEO's Dream Engine</span>
        </span>
      )}
    </Link>
  );
}

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const { user, workspaces, ws } = await pageContext({ staff: true });
  // Only their own customers: no menus, search, alerts or counts, because those speak about everyone.
  if (ws?.role === "staff") return (
    <AppProvider value={{ user: user.id, csrf: user.csrfToken, workspaceId: ws.id, tz: ws.timezone }}>
      <header className="sticky top-0 z-30 flex items-center gap-3 border-b border-white/[.06] bg-bg/85 px-4 py-2.5 backdrop-blur sm:px-6"><Logo compact />{workspaces.length > 1 ? <WorkspaceSwitcher workspaces={workspaces} current={ws.id} /> : <b className="min-w-0 truncate font-semibold">{ws.name}</b>}<div className="ml-auto flex items-center gap-2"><InstallButton /><HelpLink always /><LogoutButton /></div></header>
      <Connection /><LookGuard user={user.id} workspaces={workspaces.filter((w) => w.role !== "staff").map((w) => w.id)} />
      <main className="mx-auto max-w-[1280px] px-4 pb-16 pt-6 sm:px-6">{children}</main>
    </AppProvider>
  );
  const { studio } = ws ? await currentStudio(user.id) : { studio: null };
  const worker = await workerStatus();
  const unread = ws ? await q1<{ n: number }>(`SELECT count(*)::int n FROM notifications WHERE workspace_id=$1 AND read_at IS NULL`, [ws.id]) : null;
  const stop = await q1<{ value: { stopped: boolean } }>(`SELECT value FROM system_settings WHERE key='global_stop'`);
  // A business that joined by itself gets its own three steps, not the set-up of this installation.
  const guest = ws ? await setupOf(ws.id) : null, own = Boolean(guest?.signedUp), plan = own ? await planOf(ws!.id) : null, notice = planNotice(plan), checklist = ws ? (own ? steps(guest!) : await setupChecklist(ws.id)) : [];
  const done = checklist.filter((c) => c.done).length;
  const prefs = await q1<{ pins: string[]; tour_done: boolean; lessons: string[] }>(`SELECT pins, tour_done, lessons FROM user_prefs WHERE user_id=$1`, [user.id]);
  const pins = prefs?.pins ?? [];
  const decisions = ws ? (await q1<{ n: number }>(`SELECT ((SELECT count(*) FROM agent_approvals WHERE workspace_id=$1 AND status='pending' AND expires_at > now()) + (SELECT count(*) FROM proposals WHERE workspace_id=$1 AND status='pending' AND expires_at > now()))::int n`, [ws.id]))!.n : 0;
  const project = ws ? await q1<{ id: string; name: string; launch_at: Date; published: boolean; status: string; product: string }>(
    `SELECT l.id, l.name, l.launch_at, l.published, l.status, p.name product FROM launches l JOIN products p ON p.id=l.product_id
      WHERE l.workspace_id=$1 AND l.status <> 'archived' ORDER BY (l.launch_at < now()), abs(extract(epoch FROM l.launch_at - now())) LIMIT 1`, [ws.id]) : null;
  const daysLeft = project ? Math.ceil((project.launch_at.getTime() - Date.now()) / 86400_000) : 0;
  const workerBadge = worker.state === "online" ? <Badge tone="ok">● Worker online · up {formatUptime(worker.startedAt)}</Badge> : worker.state === "offline" ? <Badge tone="bad">● Worker offline</Badge> : <Badge tone="warn">● Worker not started</Badge>;
  return (
    <AppProvider value={{ user: user.id, csrf: user.csrfToken, workspaceId: ws?.id ?? null, tz: ws?.timezone ?? "Africa/Lagos", studio }}>
      <div className="md:grid md:grid-cols-[76px_1fr] lg:grid-cols-[226px_1fr] 2xl:grid-cols-[268px_1fr]">
        <aside className="sidebar sticky top-0 hidden h-dvh flex-col gap-5 overflow-y-auto border-r border-white/[.06] p-3 md:flex 2xl:p-4">
          <div className="hidden lg:block"><Logo /></div>
          <div className="lg:hidden"><Logo compact /></div>
          {workspaces.length > 0 && <div className="hidden lg:block"><WorkspaceSwitcher workspaces={workspaces} current={ws?.id ?? null} wide /></div>}
          <SideNav pins={pins} decisions={decisions} />
          {project && (
            <div className="hidden shrink-0 lg:block">
              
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
            <Link href={own ? "/start" : "/launch"} className="mt-auto hidden shrink-0 rounded-[14px] border border-ember/60 bg-gradient-to-br from-ember/20 to-transparent p-4 hover:border-ember lg:block">
              <span className="flex justify-between text-sm font-medium">Finish setup <span className="text-muted">{done}/{checklist.length}</span></span>
              <span className="progress mt-2 block !h-1.5" role="progressbar" aria-valuemin={0} aria-valuemax={checklist.length} aria-valuenow={done} aria-label="Setup progress"><span style={{ width: `${(done / checklist.length) * 100}%` }} /></span>
              <span className="mt-2 block text-sm text-muted">Next: {checklist.find((c) => !c.done)?.label}</span>
            </Link>
          )}
          <div className={`${checklist.length && done < checklist.length ? "" : "mt-auto "}hidden text-xs text-muted lg:block`}>
            <p className="truncate" title={user.email}>Signed in as {user.email}</p>
            <LogoutButton />
          </div>
        </aside>
        <div className="min-w-0">
          <header className="sticky top-0 z-30 flex items-center gap-2 border-b border-white/[.06] bg-bg/85 px-4 py-2.5 backdrop-blur sm:gap-3 sm:px-6">
            <MenuDrawer pins={pins} decisions={decisions}><Logo /></MenuDrawer>
            {workspaces.length > 0 && <div className="lg:hidden"><WorkspaceSwitcher workspaces={workspaces} current={ws?.id ?? null} /></div>}
            <StudioSwitch className="hidden shrink-0 lg:block" />
            <div className="hidden flex-1 lg:block"><SearchTrigger /></div>
            <div className="ml-auto flex items-center gap-2">
              <div className="lg:hidden"><SearchTrigger /></div>
              <InstallButton />
              {stop?.value.stopped && <Badge tone="bad">Publishing stopped</Badge>}
              {(!own || worker.state !== "online") && <Link href="/dashboard" className="hidden sm:block" title={worker.lastSeenAt ? `Last heartbeat ${worker.lastSeenAt.toISOString()}` : "No heartbeat yet"}>{workerBadge}</Link>}
              <Link href="/dashboard#notifications" className="relative grid size-11 place-items-center rounded-full text-muted hover:bg-elevated hover:text-fg" aria-label={`Notifications${unread?.n ? `, ${unread.n} unread` : ""}`}>
                <Bell size={20} />
                {!!unread?.n && <span className="absolute right-2 top-2 grid min-w-4 place-items-center rounded-full bg-ember px-1 text-[10px] font-bold text-black">{unread.n > 9 ? "9+" : unread.n}</span>}
              </Link>
              <HelpLink />
              <ProfileMenu email={user.email} role={ws ? ROLE_INFO[ws.role].label : "Owner"} />
            </div>
          </header>
          <StudioSwitch className="px-4 pt-3 sm:px-6 lg:hidden" />
          <Connection /><LookGuard user={user.id} workspaces={workspaces.filter((w) => w.role !== "staff").map((w) => w.id)} />
          <main className="mx-auto max-w-[1280px] has-[.wide-page]:max-w-[1480px] px-4 pb-28 pt-4 sm:px-6 md:pb-10"><AreaTabs pins={pins} />{notice && <p className="mb-4 rounded-[10px] border border-line px-3 text-sm"><Link href="/plan" className="flex min-h-11 items-center underline underline-offset-2">{notice}</Link></p>}{children}</main>
        </div>
      </div>
      <CommandPalette />
      {ws && <Tour offer={!(prefs?.tour_done ?? own)} done={prefs?.lessons ?? []} role={ws.role} />}
      <BottomNav decisions={decisions} />
    </AppProvider>
  );
}
