"use client";
import Link from "next/link";
import { useEffect, useRef } from "react";
import { cn } from "./ui";

/** Views of one page. On a small phone not all fit, so the open one is brought into sight. Only the row moves, never the page. */
export function ViewTabs({ label, base, tabs, view, query }: { label: string; base: string; tabs: readonly (readonly [string, string])[]; view: string; /** Kept in every link, such as which item is open. */ query?: Record<string, string> }) {
  const nav = useRef<HTMLElement>(null);
  useEffect(() => { const n = nav.current, a = n?.querySelector<HTMLElement>("[aria-current]"); if (n && a) n.scrollLeft = a.offsetLeft - n.offsetLeft - (n.clientWidth - a.clientWidth) / 2; }, [view]);
  return <nav ref={nav} aria-label={label} className="mt-6 flex gap-1 overflow-x-auto border-b border-line">{tabs.map(([k, l]) => <Link key={k} href={`${base}${k || query ? `?${new URLSearchParams({ ...(k ? { view: k } : {}), ...query })}` : ""}`} aria-current={view === k ? "page" : undefined} className={cn("whitespace-nowrap border-b-2 px-3 py-3 text-sm font-medium", view === k ? "border-ember text-fg" : "border-transparent text-muted hover:text-fg")}>{l}</Link>)}</nav>;
}
