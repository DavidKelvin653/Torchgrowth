"use client";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Binoculars, Bot, BrainCircuit, Layers, Palette, Clapperboard, Globe, Cpu, Film, Flag, Flame, FlaskConical, GitBranch, LayoutDashboard, ShieldCheck, Brain, Camera, MonitorPlay, Newspaper, Lightbulb, MousePointerClick, Rocket, BarChart3, BookOpen, CalendarDays, Calculator, Home, Link2, LogOut, Map as MapIcon, Megaphone, MoreHorizontal, PenSquare, ScrollText, Settings, Plug, Users, Mail, ShoppingBag, Search, ListChecks, ChevronRight, Sparkles, X } from "lucide-react";
import { cn } from "./ui";
import { useApi } from "./client";

type Item = { href: string; label: string; short?: string; icon: typeof Home };

/** Grouped navigation. Every item is a working page; "Later" items are labelled. The first group is always visible. */
export const SECTIONS: { title: string; items: Item[]; primary?: boolean }[] = [
  { title: "Main", primary: true, items: [
    { href: "/", label: "Torch Arena", short: "Arena", icon: Flame },
    { href: "/dashboard", label: "Dashboard", icon: LayoutDashboard },
    { href: "/launches", label: "Launches", icon: Rocket },
    { href: "/campaigns", label: "Campaigns", icon: Megaphone },
    { href: "/crm", label: "Customers", icon: Users },
    { href: "/messaging", label: "Mail & WhatsApp", short: "Messaging", icon: Mail },
    { href: "/commerce", label: "Store & Partners", short: "Store", icon: ShoppingBag },
    { href: "/studio", label: "Content Studio", short: "Studio", icon: PenSquare },
    { href: "/commercial", label: "Commercial Studio", short: "Commercials", icon: Film },
    { href: "/attribution", label: "Campaign Intelligence", short: "Attribution", icon: GitBranch },
    { href: "/approvals", label: "Approval Centre", short: "Approvals", icon: ShieldCheck },
    { href: "/missions", label: "Missions", icon: Flag },
    { href: "/memory", label: "Business Memory", short: "Memory", icon: BrainCircuit },
  ] },
  { title: "Publish", items: [
    { href: "/launch", label: "Go Live Checklist", short: "Go live", icon: ListChecks },
    { href: "/connections", label: "Connected Accounts", short: "Accounts", icon: Link2 },
    { href: "/youtube", label: "YouTube Studio", short: "YouTube", icon: MonitorPlay },
    { href: "/instagram", label: "Instagram Studio", short: "Instagram", icon: Camera },
    { href: "/facebook", label: "Facebook Studio", short: "Facebook", icon: Globe },
    { href: "/tiktok", label: "TikTok Studio", short: "TikTok", icon: Clapperboard },
    { href: "/library", label: "Products & Media", short: "Library", icon: BookOpen },
    { href: "/calendar", label: "Calendar", icon: CalendarDays },
    { href: "/history", label: "Publication History", short: "History", icon: ScrollText },
  ] },
  { title: "Grow", items: [
    { href: "/intelligence", label: "Growth Intelligence", short: "Intelligence", icon: Brain },
    { href: "/seo", label: "SEO", icon: Search },
    { href: "/experiments", label: "Growth Lab", short: "Growth Lab", icon: FlaskConical },
    { href: "/opportunities", label: "Opportunity Centre", short: "Opportunities", icon: Lightbulb },
    { href: "/competitors", label: "Competitor Intelligence", short: "Competitors", icon: Binoculars },
    { href: "/conversions", label: "Conversion Analytics", short: "Conversions", icon: MousePointerClick },
    { href: "/analytics", label: "Post Analytics", short: "Analytics", icon: BarChart3 },
    { href: "/reports", label: "Daily Growth Reports", short: "Reports", icon: Newspaper },
  ] },
  { title: "Brands & automation", items: [
    { href: "/portfolio", label: "Brand Portfolio", short: "Portfolio", icon: Layers },
    { href: "/brand", label: "Brand", icon: Palette },
    { href: "/bots", label: "Tracking Bots", short: "Bots", icon: Bot },
    { href: "/budget", label: "Boost Centre", short: "Boost", icon: Calculator },
    { href: "/ai", label: "AI Engine", short: "AI", icon: Cpu },
    { href: "/builder", label: "Agent Builder", short: "Builder", icon: Sparkles },
    { href: "/agents", label: "Agent Connect", short: "Agents", icon: Plug },
    { href: "/settings", label: "Settings", icon: Settings },
  ] },
];
export const NAV: Item[] = SECTIONS.flatMap((s) => s.items);

/** Roadmap entry: clearly labelled, leads to an honest status page (no non-functional ad controls). */
export const ROADMAP = { href: "/roadmap", label: "Ads Manager", short: "Roadmap", icon: MapIcon };

const isActive = (path: string, href: string) => (href === "/" ? path === "/" : path.startsWith(href));

function NavLink({ n, path }: { n: Item; path: string }) {
  const on = isActive(path, n.href);
  return (
    <Link href={n.href} aria-current={on ? "page" : undefined} title={n.label}
      className={cn("flex min-h-10 items-center gap-3 rounded-[12px] px-3 text-[14.5px] font-medium text-muted hover:bg-white/[.04] hover:text-fg",
        on && "bg-gradient-to-b from-[#f26419] to-[#c2410c] text-white shadow-[0_8px_22px_-10px_rgba(255,106,39,.9)] hover:bg-none hover:text-white")}>
      <n.icon size={18} aria-hidden />
      <span className="md:hidden lg:inline">{n.label}</span>
    </Link>
  );
}

export function SideNav() {
  const path = usePathname();
  return (
    <nav aria-label="Main" className="flex flex-col gap-0.5">
      {SECTIONS.map((sec) => sec.primary ? (
        <div key={sec.title} className="mb-2 flex flex-col gap-0.5">{sec.items.map((n) => <NavLink key={n.href} n={n} path={path} />)}</div>
      ) : (
        <details key={sec.title} className="group mb-1" open={sec.items.some((n) => isActive(path, n.href)) || undefined}>
          <summary className="flex min-h-9 cursor-pointer list-none items-center gap-2 rounded-[10px] px-3 text-[11px] font-semibold uppercase tracking-wider text-muted/80 hover:text-fg [&::-webkit-details-marker]:hidden">
            <span className="md:hidden lg:inline">{sec.title}</span><span className="hidden md:inline lg:hidden">···</span>
            <ChevronRight size={14} className="ml-auto transition-transform group-open:rotate-90" aria-hidden />
          </summary>
          <div className="mt-0.5 flex flex-col gap-0.5">{sec.items.map((n) => <NavLink key={n.href} n={n} path={path} />)}</div>
        </details>
      ))}
      <Link href={ROADMAP.href} aria-current={isActive(path, ROADMAP.href) ? "page" : undefined}
        className={cn("flex min-h-10 items-center gap-3 rounded-[12px] px-3 text-[14.5px] font-medium text-muted/80 hover:bg-white/[.04] hover:text-fg", isActive(path, ROADMAP.href) && "bg-elevated text-fg")}>
        <ROADMAP.icon size={18} aria-hidden />
        <span className="md:hidden lg:inline">{ROADMAP.label}</span>
        <span className="ml-auto hidden rounded-full border border-line px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-muted lg:inline">Later</span>
      </Link>
    </nav>
  );
}

/** Avatar menu: real account email, settings and sign-out. */
export function ProfileMenu({ email }: { email: string }) {
  const api = useApi();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const close = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", close); document.removeEventListener("keydown", esc); };
  }, []);
  const initial = email.slice(0, 1).toUpperCase();
  const name = email.split("@")[0]!.replace(/[._-]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()).slice(0, 24);
  return (
    <div ref={ref} className="relative">
      <button onClick={() => setOpen((o) => !o)} aria-haspopup="menu" aria-expanded={open} aria-label="Account menu" className="flex items-center gap-2.5 rounded-full">
        <span className="grid size-11 place-items-center rounded-full border-2 border-ember/70 bg-gradient-to-br from-ember/40 to-ember/5 text-sm font-bold text-fg shadow-[0_0_16px_-4px_rgba(255,106,39,.7)]">{initial}</span>
        <span className="hidden text-left leading-tight xl:block"><span className="block max-w-[160px] truncate text-sm font-semibold">{name}</span><span className="block text-xs text-muted">Owner</span></span>
      </button>
      {open && (
        <div role="menu" className="card absolute right-0 top-12 z-50 w-64 p-2">
          <p className="truncate px-3 py-2 text-xs text-muted" title={email}>Signed in as<br /><span className="text-sm text-fg">{email}</span></p>
          <Link role="menuitem" href="/settings" onClick={() => setOpen(false)} className="flex min-h-11 items-center gap-2 rounded-[10px] px-3 text-sm hover:bg-elevated"><Settings size={16} aria-hidden /> Settings</Link>
          <button role="menuitem" className="flex min-h-11 w-full items-center gap-2 rounded-[10px] px-3 text-left text-sm text-ember hover:bg-elevated"
            onClick={async () => { await api("/api/auth/logout", { method: "POST" }); window.location.href = "/login"; }}>
            <LogOut size={16} aria-hidden /> Sign out
          </button>
        </div>
      )}
    </div>
  );
}

const BOTTOM = ["/", "/dashboard", "/launches", "/missions", "/campaigns"];

export function BottomNav() {
  const path = usePathname();
  const [open, setOpen] = useState(false);
  const items = BOTTOM.map((h) => NAV.find((n) => n.href === h)!);
  return (
    <>
      <nav aria-label="Main" className="fixed inset-x-0 bottom-0 z-40 grid grid-cols-6 rounded-t-[20px] border-t border-ember/25 bg-[#0c0d10]/95 shadow-[0_-10px_30px_-12px_rgba(255,106,39,.35)] pb-[env(safe-area-inset-bottom)] backdrop-blur md:hidden">
        {items.map((n) => (
          <Link key={n.href} href={n.href} aria-current={isActive(path, n.href) ? "page" : undefined}
            className={cn("relative flex min-h-16 min-w-0 flex-col items-center justify-center gap-1 text-[10.5px] font-medium text-muted sm:text-[11px]", isActive(path, n.href) && "text-ember after:absolute after:inset-x-4 after:top-0 after:h-0.5 after:rounded-full after:bg-ember after:shadow-[0_0_12px_rgba(255,106,39,.9)]")}>
            <n.icon size={20} aria-hidden />
            {n.short ?? n.label}
          </Link>
        ))}
        <button onClick={() => setOpen(true)} className="flex min-h-16 min-w-0 flex-col items-center justify-center gap-1 text-[10.5px] font-medium text-muted sm:text-[11px]" aria-haspopup="dialog">
          <MoreHorizontal size={20} aria-hidden /> More
        </button>
      </nav>
      {open && (
        <div role="dialog" aria-modal="true" aria-label="More navigation" className="fixed inset-0 z-50 bg-black/60 md:hidden" onClick={() => setOpen(false)}>
          <div className="absolute inset-x-0 bottom-0 rounded-t-[18px] border-t border-line bg-surface p-4 pb-[calc(1rem+env(safe-area-inset-bottom))]" onClick={(e) => e.stopPropagation()}>
            <div className="mb-2 flex items-center justify-between"><span className="font-bold">Menu</span>
              <button onClick={() => setOpen(false)} className="grid size-11 place-items-center rounded-full text-muted" aria-label="Close menu"><X size={20} /></button></div>
            <div className="grid grid-cols-2 gap-2">
              {[...NAV, ROADMAP].map((n) => (
                <Link key={n.href} href={n.href} onClick={() => setOpen(false)} className={cn("flex min-h-12 items-center gap-2 rounded-[10px] border border-line px-3 text-sm", isActive(path, n.href) && "border-ember text-ember")}>
                  <n.icon size={18} aria-hidden /> {n.short ?? n.label}
                </Link>
              ))}
            </div>
          </div>
        </div>
      )}
    </>
  );
}

export function WorkspaceSwitcher({ workspaces, current, wide = false }: { workspaces: { id: string; name: string }[]; current: string | null; wide?: boolean }) {
  const api = useApi();
  const router = useRouter();
  return (
    <label className="flex min-w-0 items-center gap-2">
      <span className="sr-only">Workspace</span>
      <select className={cn("input !min-h-10 truncate !py-1.5 text-sm font-semibold", wide ? "w-full !min-h-12 !rounded-[14px] !bg-white/[.04]" : "max-w-[200px]")} value={current ?? ""}
        onChange={async (e) => { await api("/api/workspaces/select", { body: { workspaceId: e.target.value } }); router.refresh(); }}>
        {workspaces.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
      </select>
    </label>
  );
}
