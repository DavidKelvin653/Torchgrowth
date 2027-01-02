"use client";
import { useEffect, useRef } from "react";
/** Brings the open view into sight in a row that scrolls. Only the row moves, never the page. */
export function Reveal({ on }: { on: string }) { const ref = useRef<HTMLSpanElement>(null); useEffect(() => { const n = ref.current?.parentElement, a = n?.querySelector<HTMLElement>("[aria-current]"); if (n && a) n.scrollLeft = a.offsetLeft - n.offsetLeft - (n.clientWidth - a.clientWidth) / 2; }, [on]); return <span ref={ref} hidden />; }
