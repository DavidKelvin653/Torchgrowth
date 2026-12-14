"use client";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useState } from "react";
import { BookOpen, CalendarDays, Home, Link2, Megaphone, MoreHorizontal, PenSquare, ScrollText, Settings, X } from "lucide-react";
import { cn } from "./ui";
import { useApi } from "./client";

export const NAV = [
  { href: "/", label: "Dashboard", icon: Home },
  { href: "/connections", label: "Connected Accounts", short: "Accounts", icon: Link2 },
  { href: "/studio", label: "Content Studio", short: "Studio", icon: PenSquare },
  { href: "/library", label: "Products & Media", short: "Library", icon: BookOpen },
  { href: "/calendar", label: "Calendar", icon: CalendarDays },
  { href: "/campaigns", label: "Campaigns", icon: Megaphone },
  { href: "/history", label: "Publication History", short: "History", icon: ScrollText },
  { href: "/settings", label: "Settings", icon: Settings },
];

const isActive = (path: string, href: string) => (href === "/" ? path === "/" : path.startsWith(href));

export function SideNav() {
  const path = usePathname();
  return (
    <nav aria-label="Main" className="flex flex-col gap-1">
      {NAV.map((n) => (
        <Link key={n.href} href={n.href} aria-current={isActive(path, n.href) ? "page" : undefined}
          className={cn("flex min-h-11 items-center gap-3 rounded-[10px] px-3 text-[15px] font-medium text-muted hover:bg-elevated hover:text-fg",
            isActive(path, n.href) && "bg-gradient-to-r from-ember/25 to-ember/5 text-fg ring-1 ring-ember/40")}>
          <n.icon size={19} className={isActive(path, n.href) ? "text-ember" : ""} aria-hidden />
          <span className="lg:inline md:hidden">{n.label}</span>
        </Link>
      ))}
    </nav>
  );
}

const BOTTOM = ["/", "/studio", "/calendar", "/history"];

export function BottomNav() {
  const path = usePathname();
  const [open, setOpen] = useState(false);
  const items = NAV.filter((n) => BOTTOM.includes(n.href));
  return (
    <>
      <nav aria-label="Main" className="fixed inset-x-0 bottom-0 z-40 grid grid-cols-5 border-t border-line bg-bg/95 pb-[env(safe-area-inset-bottom)] backdrop-blur md:hidden">
        {items.map((n) => (
          <Link key={n.href} href={n.href} aria-current={isActive(path, n.href) ? "page" : undefined}
            className={cn("flex min-h-14 flex-col items-center justify-center gap-0.5 text-[11px] font-medium text-muted", isActive(path, n.href) && "text-ember")}>
            <n.icon size={20} aria-hidden />
            {n.short ?? n.label}
          </Link>
        ))}
        <button onClick={() => setOpen(true)} className="flex min-h-14 flex-col items-center justify-center gap-0.5 text-[11px] font-medium text-muted" aria-haspopup="dialog">
          <MoreHorizontal size={20} aria-hidden /> More
        </button>
      </nav>
      {open && (
        <div role="dialog" aria-modal="true" aria-label="More navigation" className="fixed inset-0 z-50 bg-black/60 md:hidden" onClick={() => setOpen(false)}>
          <div className="absolute inset-x-0 bottom-0 rounded-t-[18px] border-t border-line bg-surface p-4 pb-[calc(1rem+env(safe-area-inset-bottom))]" onClick={(e) => e.stopPropagation()}>
            <div className="mb-2 flex items-center justify-between"><span className="font-bold">Menu</span>
              <button onClick={() => setOpen(false)} className="grid size-11 place-items-center rounded-full text-muted" aria-label="Close menu"><X size={20} /></button></div>
            <div className="grid grid-cols-2 gap-2">
              {NAV.map((n) => (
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

export function WorkspaceSwitcher({ workspaces, current }: { workspaces: { id: string; name: string }[]; current: string | null }) {
  const api = useApi();
  const router = useRouter();
  return (
    <label className="flex min-w-0 items-center gap-2">
      <span className="sr-only">Workspace</span>
      <select className="input !min-h-10 max-w-[200px] truncate !py-1.5 text-sm font-semibold" value={current ?? ""}
        onChange={async (e) => { await api("/api/workspaces/select", { body: { workspaceId: e.target.value } }); router.refresh(); }}>
        {workspaces.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
      </select>
    </label>
  );
}
