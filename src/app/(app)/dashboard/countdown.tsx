"use client";
import { useEffect, useState } from "react";

export function DashCountdown({ at }: { at: string }) {
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => { setNow(Date.now()); const h = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(h); }, []);
  const s = now === null ? null : Math.max(0, Math.floor((new Date(at).getTime() - now) / 1000));
  const parts = [["Days", s === null ? null : Math.floor(s / 86400)], ["Hours", s === null ? null : Math.floor((s % 86400) / 3600)], ["Minutes", s === null ? null : Math.floor((s % 3600) / 60)], ["Seconds", s === null ? null : s % 60]] as const;
  return (
    <div className="grid grid-cols-4 gap-2 sm:gap-3" role="timer" aria-label="Time until launch">
      {parts.map(([l, v]) => (
        <div key={l} className="rounded-[14px] border border-ember/50 bg-black/30 px-1 py-2.5 text-center backdrop-blur-sm">
          <b className="block text-2xl font-extrabold tabular-nums sm:text-3xl">{v ?? "–"}</b>
          <span className="text-xs text-fg/80">{l}</span>
        </div>
      ))}
    </div>
  );
}
