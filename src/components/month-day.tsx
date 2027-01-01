"use client";
import { useState } from "react";
import { MONTHS, monthDay } from "@/lib/month-day";

/** Day and month without a year. Gives null until both are chosen and the day exists. */
export function MonthDay({ label, value, onChange }: { label: string; value: string | null; onChange: (v: string | null) => void }) {
  const [d, setD] = useState(value ? String(+value.slice(3)) : ""), [m, setM] = useState(value ? String(+value.slice(0, 2)) : ""), set = (a: string, b: string) => { setD(a); setM(b); onChange(monthDay(Number(b), Number(a))); };
  return <fieldset><legend className="label">{label}</legend><div className="grid grid-cols-[5.5rem_1fr] gap-2">
    <select className="input" aria-label={`${label}: day`} value={d} onChange={(e) => set(e.target.value, m)}><option value="">Day</option>{Array.from({ length: 31 }, (_, i) => <option key={i} value={i + 1}>{i + 1}</option>)}</select>
    <select className="input" aria-label={`${label}: month`} value={m} onChange={(e) => set(d, e.target.value)}><option value="">Month</option>{MONTHS.map((x, i) => <option key={x} value={i + 1}>{x}</option>)}</select></div>
    {d && m && !monthDay(Number(m), Number(d)) ? <p role="alert" className="mt-1 text-sm text-warn">{MONTHS[Number(m) - 1]} has no day {d}.</p> : null}</fieldset>;
}
