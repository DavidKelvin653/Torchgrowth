"use client";
import { AbMark } from "./ab-mark";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Binoculars, Calculator, CircleDot, FileText, FlaskConical, House, ImageIcon, Link2, Megaphone, Menu, Sparkles, Target, TrendingUp, Users, Workflow, X, Bot, ChartNoAxesCombined, ChevronDown, CircleHelp, ClipboardList, Compass, Flame, Handshake, LayoutGrid, LogOut, Monitor, Moon, PenLine, Pin, PinOff, Rocket, Search, Sun } from "lucide-react";
import { ACCOUNT_PAGES, ALL_PAGES, GROWTH_MENU, QUICK_ACTIONS, isActive, menuActive, type Area } from "@/lib/nav-map";
import { STUDIOS, areaIn, areasFor, homeStudio } from "@/lib/studios";
import { cn } from "./ui";
import { useApi, useApp } from "./client";
import { OtherStudio } from "./studio";
import { useSignOut } from "./drafts";
import { startTour } from "./tour";

const ICON: Record<string, typeof Flame> = { arena: Flame, growth: Rocket, workspace: LayoutGrid, insights: ChartNoAxesCombined, agents: Bot, discover: Compass, create: PenLine, launchpad: Rocket, board: ChartNoAxesCombined, sales: Handshake, operations: ClipboardList, more: LayoutGrid };
const OPEN_PALETTE = "torch:palette";
const PINS_CHANGED = "torch:pins";
export const openPalette = () => window.dispatchEvent(new Event(OPEN_PALETTE));

const helpHref = (path: string) => (path.startsWith("/help") ? "/help" : `/help?from=${encodeURIComponent(path)}`);
/** Help about the page you are on. On a phone it is in the account menu, except for people without that menu. */
export function HelpLink({ always = false }: { always?: boolean }) {
  return <Link href={helpHref(usePathname())} aria-label="Help" className={cn("size-11 place-items-center rounded-full text-muted hover:bg-elevated hover:text-fg", always ? "grid" : "hidden sm:grid")}><CircleHelp size={20} aria-hidden /></Link>;
}
/** Desktop and tablet: five destinations, then the owner's pins. */
export function SideNav({ pins, decisions, wide = false }: { pins: string[]; decisions: number; /** In the drawer of a phone, where there is room for the names. */ wide?: boolean }) {
  const path = usePathname();
  const { studio = null } = useApp(), area = areaIn(studio, path);
  const live = usePins(pins);
  const pinned = live.map((h) => ALL_PAGES.find((p) => p.href === h)).filter((p) => p !== undefined);
  const name = wide ? undefined : "md:sr-only lg:not-sr-only", below = wide ? "block" : "hidden lg:block";
  // On a growth screen the growth menu comes first, and the five areas follow under it.
  const first = !studio && ownScreen(path);
  return (
    <div className="flex flex-col">{studio === "growth" ? <GrowthMenu decisions={decisions} wide={wide} label="Main" /> : <nav aria-label="Main" className={cn("flex flex-col gap-1", first && "lg:order-1 lg:mt-3 lg:border-t lg:border-line lg:pt-3")}>
      {areasFor(studio).map((a) => { const I = ICON[a.id]!; const on = area?.id === a.id; return (
        <Link key={a.id} href={a.home} aria-current={on ? "page" : undefined} title={a.label}
          className={cn("relative flex min-h-11 items-center gap-3 rounded-[12px] px-3 text-[15px] font-medium text-muted transition-colors hover:bg-white/[.05] hover:text-fg md:justify-center lg:justify-start", wide && "md:justify-start", on && "nav-on")}>
          <I size={19} aria-hidden />
          <span className={name}>{a.label}</span>
          {a.id === "arena" && decisions > 0 && <span className={cn("ml-auto rounded-full bg-ember px-1.5 text-[11px] font-bold text-black", !wide && "hidden lg:inline")} aria-label={`${decisions} decisions waiting`}>{decisions > 99 ? "99+" : decisions}</span>}
        </Link>); })}</nav>}
      {!studio && <GrowthMenu decisions={0} wide={wide} label="Growth engine" first={first} />}
      {pinned.length > 0 && (
        <nav aria-label="Pinned" className={cn("mt-4", first && "lg:order-2", below)}>
          <p className="mb-1 px-3 text-xs text-muted">Pinned</p>
          {pinned.map((p) => <Link key={p.href} href={p.href} aria-current={isActive(path, p.href) ? "page" : undefined} className="flex min-h-9 items-center rounded-[10px] px-3 text-sm text-muted hover:bg-white/[.05] hover:text-fg aria-[current]:text-fg">{p.label}</Link>)}
        </nav>
      )}
    </div>
  );
}

const MENU_ICON: Record<string, React.ComponentType<{ size?: number; strokeWidth?: number; className?: string; "aria-hidden"?: boolean }>> = { home: House, send: Rocket, ab: AbMark, megaphone: Megaphone, file: FileText, flow: Workflow, users: Users, chart: ChartNoAxesCombined, link: Link2, sparkles: Sparkles, image: ImageIcon, target: Target, calculator: Calculator, flask: FlaskConical, binoculars: Binoculars, trend: TrendingUp, grid: LayoutGrid };
/** Screens that carry their own head and views, as all of the growth engine does. */
const SCREENS = new Set(GROWTH_MENU.flatMap((g) => g.items.map((i) => i.href.split("?")[0]!)).filter((h) => h !== "/" && h !== "/connections"));
const ownScreen = (path: string) => SCREENS.has(path) || path.startsWith("/promote");
/** Growth work in one list. In Growth Studio it is the menu itself; without studios it stands under the five areas. */
function GrowthMenu({ decisions, wide, label, first }: { decisions: number; wide: boolean; label: string; first?: boolean }) {
  const path = usePathname(), view = useSearchParams().get("view"), on = menuActive(path, view), main = label === "Main", groups = main ? GROWTH_MENU : GROWTH_MENU.map((g) => ({ title: g.title ?? "Growth engine", items: g.items.filter((i) => i.href !== "/") }));
  return <nav aria-label={label} className={cn("flex flex-col gap-1", !main && (wide ? "mt-5" : "mt-5 hidden lg:flex"), first && "lg:mt-0")}>{groups.map((g, n) => <div key={n} className={cn("flex flex-col gap-1", n > 0 && "mt-3 border-t border-line pt-3")}>{g.title && <p className={cn("px-3 pb-1 text-sm text-muted", main && !wide && "hidden lg:block", first && n === 0 && "lg:sr-only")}>{g.title}</p>}
    {g.items.map((i) => { const I = MENU_ICON[i.icon] ?? CircleDot, here = on === i.href; return <Link key={i.href} href={i.href} title={i.label} aria-current={here ? "page" : undefined} className={cn("flex min-h-11 items-center gap-3.5 rounded-[11px] px-3 text-[15px] font-medium text-fg/85 lg:min-h-10 lg:gap-3 lg:px-2.5 lg:text-[13.5px] 2xl:gap-3.5 2xl:px-3 2xl:text-[15px] transition-colors hover:bg-white/[.05] hover:text-fg", main && !wide && "md:justify-center lg:justify-start", here && "nav-on")}><I size={20} strokeWidth={1.75} aria-hidden className="shrink-0" /><span className={cn("min-w-0", main && !wide && "md:sr-only lg:not-sr-only")}>{i.label}</span>{i.tag && <span aria-hidden className={cn("ml-auto rounded-[6px] border border-ember/50 bg-ember/15 px-1.5 text-[11px] font-bold text-ember-2", main && !wide && "hidden lg:inline")}>{i.tag}</span>}{main && i.href === "/" && decisions > 0 && <span aria-label={`${decisions} decisions waiting`} className={cn("ml-auto rounded-full bg-ember px-1.5 text-[11px] font-bold text-black", !wide && "hidden lg:inline")}>{decisions > 99 ? "99+" : decisions}</span>}</Link>; })}</div>)}</nav>;
}

/** The same menu on a phone, behind one button. */
export function MenuDrawer({ pins, decisions, children }: { pins: string[]; decisions: number; children?: React.ReactNode }) {
  const [open, setOpen] = useState(false), ref = useRef<HTMLDialogElement>(null), path = usePathname(), view = useSearchParams().toString();
  useEffect(() => { const d = ref.current; if (!d) return; if (open && !d.open) d.showModal(); else if (!open && d.open) d.close(); }, [open]);
  useEffect(() => { ref.current?.close(); }, [path, view]);
  return <><button type="button" aria-label="Menu" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(true)} className="grid size-11 shrink-0 place-items-center rounded-[12px] text-fg hover:bg-elevated md:hidden"><Menu size={22} aria-hidden /></button>
    <dialog ref={ref} aria-label="Menu" onClose={() => setOpen(false)} onClick={(e) => { if (e.target === e.currentTarget) setOpen(false); }} className="sidebar m-0 h-dvh max-h-none w-[min(19rem,86vw)] max-w-none overflow-y-auto border-r border-line p-0 text-fg backdrop:bg-black/60"><div className="p-4 pb-[calc(1rem+env(safe-area-inset-bottom))]"><div className="mb-4 flex items-center justify-between gap-3">{children}<button type="button" aria-label="Close menu" onClick={() => setOpen(false)} className="grid size-11 place-items-center rounded-[12px] text-muted hover:bg-elevated"><X size={20} aria-hidden /></button></div>{open && <SideNav pins={pins} decisions={decisions} wide />}</div></dialog></>;
}

function usePins(initial: string[]) {
  const [pins, setPins] = useState(initial);
  useEffect(() => {
    const on = (e: Event) => setPins((e as CustomEvent<string[]>).detail);
    window.addEventListener(PINS_CHANGED, on);
    return () => window.removeEventListener(PINS_CHANGED, on);
  }, []);
  return pins;
}

/** Contextual tabs for the current area. The page you are on is always visible, even when it lives under "More". */
export function AreaTabs({ pins }: { pins: string[] }) {
  const path = usePathname();
  const api = useApi();
  const live = usePins(pins);
  const { studio = null } = useApp(), area = areaIn(studio, path);
  if (!area) return <OtherStudio />; if (path === "/") return null;
  const current = area.pages.find((p) => isActive(path, p.href));
  const pinned = current ? live.includes(current.href) : false;
  const toggle = async () => {
    if (!current) return;
    const next = pinned ? live.filter((h) => h !== current.href) : [...live, current.href].slice(-8);
    window.dispatchEvent(new CustomEvent(PINS_CHANGED, { detail: next }));
    await api("/api/prefs", { body: { pins: next } }).catch(() => window.dispatchEvent(new CustomEvent(PINS_CHANGED, { detail: live })));
  };
  return (
    <div className={cn("mb-6 flex items-center gap-1 border-b border-line", ownScreen(path) && "lg:hidden")}>
      <TabStrip area={area} path={path} />
      {current && ALL_PAGES.some((p) => p.href === current.href) && <button onClick={() => void toggle()} aria-pressed={pinned} aria-label={pinned ? `Unpin ${current.label}` : `Pin ${current.label}`} title={pinned ? "Unpin" : "Pin to sidebar"} className="ml-auto hidden size-10 shrink-0 place-items-center rounded-full text-muted hover:text-fg lg:grid">{pinned ? <PinOff size={16} /> : <Pin size={16} />}</button>}
    </div>
  );
}

function TabStrip({ area, path }: { area: Area; path: string }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useDismiss(ref, () => setOpen(false));
  const shown = area.pages.slice(0, area.visible);
  const rest = area.pages.slice(area.visible);
  const extra = rest.find((p) => isActive(path, p.href));
  const tab = (href: string, label: string) => (
    <Link key={href} href={href} aria-current={isActive(path, href) ? "page" : undefined}
      className="relative flex min-h-11 shrink-0 items-center px-3 text-sm font-medium text-muted hover:text-fg aria-[current]:text-fg aria-[current]:after:absolute aria-[current]:after:inset-x-3 aria-[current]:after:-bottom-px aria-[current]:after:h-0.5 aria-[current]:after:bg-ember">{label}</Link>
  );
  return (
    <>
      <nav aria-label={`${area.label} pages`} className="no-scrollbar flex min-w-0 overflow-x-auto">{shown.map((p) => tab(p.href, p.label))}{extra && tab(extra.href, extra.label)}</nav>
      {rest.length > 0 && (
        <div ref={ref} className="relative shrink-0">
          <button onClick={() => setOpen((o) => !o)} aria-haspopup="menu" aria-expanded={open} className="flex min-h-11 items-center gap-1 px-3 text-sm font-medium text-muted hover:text-fg">More <ChevronDown size={14} aria-hidden /></button>
          {open && <div role="menu" className="card absolute right-0 top-12 z-40 w-60 p-1.5">{rest.map((p) => (
            <Link key={p.href} role="menuitem" href={p.href} onClick={() => setOpen(false)} className="block rounded-[10px] px-3 py-2 hover:bg-elevated"><span className="block text-sm font-medium">{p.label}</span><span className="block text-xs text-muted">{p.hint}</span></Link>))}</div>}
        </div>
      )}
    </>
  );
}

function useDismiss(ref: React.RefObject<HTMLElement | null>, close: () => void) {
  const fn = useRef(close);
  useEffect(() => { fn.current = close; });
  useEffect(() => {
    const down = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) fn.current(); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") fn.current(); };
    document.addEventListener("mousedown", down);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", down); document.removeEventListener("keydown", esc); };
  }, [ref]);
}

export function SearchTrigger() {
  return (
    <button onClick={openPalette} aria-label="Search and commands" className="flex size-11 items-center justify-center gap-2.5 rounded-full text-muted hover:text-fg lg:h-11 lg:w-full lg:max-w-2xl lg:justify-start lg:rounded-[12px] lg:border lg:border-line lg:bg-elevated lg:px-3">
      <Search size={18} aria-hidden /><span className="hidden truncate text-sm lg:inline">Search campaigns, customers and pages…</span><kbd className="ml-auto hidden rounded border border-line px-1.5 text-[11px] lg:inline">Ctrl K</kbd>
    </button>
  );
}

type Row = { key: string; label: string; detail: string; href: string; group: string };
/** Command palette: pages, quick actions and brand data. Ctrl/Cmd+K anywhere. */
export function CommandPalette() {
  const api = useApi();
  const router = useRouter();
  const { studio = null } = useApp();
  const [open, setOpen] = useState(false);
  const [term, setTerm] = useState("");
  const [hits, setHits] = useState<Row[]>([]);
  const [at, setAt] = useState(0);
  const back = useRef<HTMLElement | null>(null);
  const close = useCallback(() => { setOpen(false); setTerm(""); setHits([]); setAt(0); back.current?.focus(); }, []);
  useEffect(() => {
    const show = () => { back.current = document.activeElement as HTMLElement; setOpen(true); };
    const key = (e: KeyboardEvent) => { if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") { e.preventDefault(); show(); } };
    window.addEventListener(OPEN_PALETTE, show);
    window.addEventListener("keydown", key);
    return () => { window.removeEventListener(OPEN_PALETTE, show); window.removeEventListener("keydown", key); };
  }, []);
  useEffect(() => {
    const t = term.trim();
    if (t.length < 2) return;
    let live = true;
    const id = setTimeout(() => { api<{ hits: { kind: string; id: string; title: string; detail: string | null; href: string }[] }>(`/api/search?q=${encodeURIComponent(t)}`)
      .then((r) => { if (live) setHits(r.hits.map((h) => ({ key: `${h.kind}:${h.id}`, label: h.title, detail: h.kind, href: h.href, group: "In this brand" }))); }).catch(() => { if (live) setHits([]); }); }, 160);
    return () => { live = false; clearTimeout(id); };
  }, [term, api]);
  const rows = useMemo<Row[]>(() => {
    const t = term.trim().toLowerCase();
    const has = (...x: string[]) => !t || x.some((v) => v.toLowerCase().includes(t));
    const actions = QUICK_ACTIONS.filter((a) => has(a.label)).map((a) => ({ key: `a:${a.label}`, label: a.label, detail: a.hint, href: a.href, group: "Actions" }));
    // Pages of the studio first, under the names they have there. The others can still be found.
    const only = areasFor(studio).flatMap((a) => a.pages.filter((p) => !ALL_PAGES.some((x) => x.href === p.href)).map((p) => ({ ...p, area: a.label })));
    const named = [...only, ...ALL_PAGES].map((p) => { const a = studio ? areaIn(studio, p.href) : undefined, other = studio && homeStudio(studio, p.href); return { ...p, label: a?.pages.find((x) => x.href === p.href)?.label ?? p.label, known: p.label, area: a?.label ?? (other ? STUDIOS[other].name : p.area), last: Boolean(other) }; }).sort((a, b) => Number(a.last) - Number(b.last));
    const pages = named.filter((p) => has(p.label, p.known, p.hint, p.area)).map((p) => ({ key: `p:${p.href}`, label: p.label, detail: t && !p.last ? p.hint : p.area, href: p.href, group: "Go to" }));
    const help = t.length >= 3 ? [{ key: "help", label: `Help with “${term.trim()}”`, detail: "Help guide", href: `/help?q=${encodeURIComponent(term.trim())}`, group: "Help" }] : [];
    return [...actions, ...(t.length >= 2 ? hits : []), ...pages].slice(0, 39).concat(help);
  }, [term, hits, studio]);
  if (!open) return null;
  const go = (r?: Row) => { if (!r) return; close(); router.push(r.href); };
  return (
    <div role="dialog" aria-modal="true" aria-label="Search and commands" className="fixed inset-0 z-[60] bg-black/60 p-3 sm:pt-[12vh]" onMouseDown={(e) => { if (e.target === e.currentTarget) close(); }}>
      <div className="card mx-auto flex max-h-[70vh] max-w-xl flex-col overflow-hidden !p-0">
        <label className="flex items-center gap-3 border-b border-line px-4"><Search size={18} className="text-muted" aria-hidden /><span className="sr-only">Search or jump to</span>
          <input autoFocus role="combobox" aria-expanded="true" aria-controls="palette-list" aria-activedescendant={rows[at] ? `pal-${at}` : undefined} value={term} maxLength={100} placeholder="Search customers, missions, pages…"
            className="h-14 w-full bg-transparent text-base outline-none" onChange={(e) => { setTerm(e.target.value); setAt(0); }}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") { e.preventDefault(); setAt((i) => Math.min(i + 1, rows.length - 1)); }
              else if (e.key === "ArrowUp") { e.preventDefault(); setAt((i) => Math.max(i - 1, 0)); }
              else if (e.key === "Enter") { e.preventDefault(); go(rows[at]); }
              else if (e.key === "Escape") close();
              else if (e.key === "Tab") e.preventDefault();
            }} /></label>
        <ul id="palette-list" role="listbox" aria-label="Results" className="overflow-y-auto p-2">
          {rows.map((r, i) => (
            <li key={r.key} id={`pal-${i}`} role="option" aria-selected={i === at} ref={(el) => { if (i === at) el?.scrollIntoView({ block: "nearest" }); }}>
              {r.group !== rows[i - 1]?.group && <p className="px-3 pb-1 pt-2 text-xs text-muted" aria-hidden>{r.group}</p>}
              <button tabIndex={-1} onClick={() => go(r)} onMouseMove={() => { if (i !== at) setAt(i); }} className={cn("flex min-h-11 w-full items-center gap-3 rounded-[10px] px-3 text-left text-sm", i === at && "bg-elevated")}>
                <span className="min-w-0 flex-1 truncate font-medium">{r.label}</span><span className="max-w-[45%] shrink-0 truncate text-xs text-muted">{r.detail}</span></button>
            </li>))}
          {!rows.length && <li className="p-6 text-center text-sm text-muted">Nothing matches “{term}”.</li>}
        </ul>
      </div>
    </div>
  );
}

const THEMES = [["light", "Light", Sun], ["dark", "Dark", Moon], ["system", "Match device", Monitor]] as const;
/** Kept on this device at once, so reloading before the server has answered does not undo the choice. */
function rememberTheme(t: string) { document.cookie = `tg_theme=${t}; path=/; max-age=31536000; samesite=lax${location.protocol === "https:" ? "; secure" : ""}`; }
function ThemePicker() {
  const api = useApi();
  const [theme, setTheme] = useState(() => document.documentElement.dataset.theme ?? "dark");
  const pick = (t: string) => { setTheme(t); document.documentElement.dataset.theme = t; rememberTheme(t); void api("/api/prefs", { body: { theme: t }, keepalive: true }).catch(() => undefined); };
  return (
    <div role="group" aria-label="Theme" className="my-1.5 grid grid-cols-3 gap-1 rounded-[12px] bg-elevated p-1">
      {THEMES.map(([id, label, I]) => <button key={id} aria-pressed={theme === id} aria-label={label} title={label} onClick={() => pick(id)} className={cn("grid min-h-9 place-items-center rounded-[9px] text-muted", theme === id && "bg-surface text-fg shadow")}><I size={16} aria-hidden /></button>)}
    </div>
  );
}

/** Mobile: the same five destinations. */
export function BottomNav({ decisions }: { decisions: number }) {
  const path = usePathname();
  const { studio = null } = useApp(), area = areaIn(studio, path);
  return (
    <nav aria-label="Main" className="fixed inset-x-0 bottom-0 z-40 grid grid-cols-5 border-t border-line bg-surface/95 pb-[env(safe-area-inset-bottom)] backdrop-blur md:hidden">
      {areasFor(studio).map((a) => { const I = ICON[a.id]!; const on = area?.id === a.id; return (
        <Link key={a.id} href={a.home} aria-current={on ? "page" : undefined} className={cn("relative flex min-h-16 min-w-0 flex-col items-center justify-center gap-1 text-center text-[11px] font-medium leading-tight text-muted", on && "text-fg")}>
          <I size={21} aria-hidden className={on ? "text-ember" : undefined} />{a.label}
          {a.id === "arena" && decisions > 0 && <span className="absolute right-[calc(50%-20px)] top-2 size-2 rounded-full bg-ember" aria-label={`${decisions} decisions waiting`} />}
        </Link>); })}
    </nav>
  );
}

/** Avatar menu: real account email, settings and sign-out. */
export function ProfileMenu({ email, role }: { email: string; role: string }) {
  const path = usePathname();
  const signOut = useSignOut();
  const { studio = null } = useApp(), [open, setOpen] = useState(false);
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
        <span className="hidden text-left leading-tight xl:block"><span className="block max-w-[160px] truncate text-sm font-semibold">{name}</span><span className="block text-xs text-muted">{role}</span></span>
      </button>
      {open && (
        <div role="menu" className="card absolute right-0 top-12 z-50 max-h-[calc(100dvh-9.5rem)] w-64 overflow-y-auto p-2 md:max-h-[calc(100dvh-5rem)]">
          <p className="truncate px-3 py-2 text-xs text-muted" title={email}>Signed in as<br /><span className="text-sm text-fg">{email}</span></p>
          {ACCOUNT_PAGES.map((p) => <Link key={p.href} role="menuitem" href={p.href === "/help" ? helpHref(path) : p.href} aria-current={isActive(path, p.href) ? "page" : undefined} onClick={() => setOpen(false)} className="flex min-h-10 items-center rounded-[10px] px-3 text-sm hover:bg-elevated aria-[current]:text-ember">{p.label}</Link>)}
          {studio && <Link role="menuitem" href="/career?view=benefits" onClick={() => setOpen(false)} className="flex min-h-10 items-center rounded-[10px] px-3 text-sm hover:bg-elevated">My benefits</Link>}
          <button role="menuitem" onClick={() => { setOpen(false); startTour(); }} className="flex min-h-10 w-full items-center rounded-[10px] px-3 text-left text-sm hover:bg-elevated">Walkthrough</button>
          <ThemePicker />
          <button role="menuitem" className="flex min-h-11 w-full items-center gap-2 rounded-[10px] px-3 text-left text-sm text-ember hover:bg-elevated"
            onClick={() => void signOut()}>
            <LogOut size={16} aria-hidden /> Sign out
          </button>
        </div>
      )}
    </div>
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
