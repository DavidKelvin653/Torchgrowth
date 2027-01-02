"use client";
import { useId, useState } from "react";

/**
 * Small multi-series line chart (SVG). One y-axis, 2px lines, 8px markers, crosshair + tooltip on hover/touch,
 * a legend, and a table view for screen readers and anyone who prefers numbers. Colours validated for the dark surface.
 */
export type Series = { name: string; color: string; values: number[]; /** A soft fill under the line. */ area?: boolean };
export function LineChart({ labels, series, height = 220, title, wide = false }: { labels: string[]; series: Series[]; height?: number; title: string; /** Full-width charts get a wider drawing area so text and lines keep their size. */ wide?: boolean }) {
  const uid = useId(), [hover, setHover] = useState<number | null>(null);
  const W = wide ? 1100 : 640, H = height, L = 40, R = 20, T = 12, B = 28;
  const max = Math.max(1, ...series.flatMap((s) => s.values));
  const step = niceStep(max);
  const top = Math.ceil(max / step) * step;
  const x = (i: number) => L + (labels.length <= 1 ? 0 : (i * (W - L - R)) / (labels.length - 1));
  const y = (v: number) => T + (H - T - B) * (1 - v / top);
  const ticks = Array.from({ length: Math.round(top / step) + 1 }, (_, k) => k * step);
  const every = Math.max(1, Math.ceil(labels.length / (wide ? 12 : 7)));
  return (
    <figure className="min-w-0">
      <div className="mb-2 flex flex-wrap gap-4 text-sm" aria-hidden>
        {series.map((s) => <span key={s.name} className="inline-flex items-center gap-2"><span className="size-2.5 rounded-full" style={{ background: s.color }} />{s.name}</span>)}
      </div>
      <div className="relative">
        <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full touch-none select-none" role="img" aria-label={title}
          onPointerMove={(e) => { const r = e.currentTarget.getBoundingClientRect(); const px = ((e.clientX - r.left) / r.width) * W; const i = Math.round(((px - L) / (W - L - R)) * (labels.length - 1)); setHover(Math.min(labels.length - 1, Math.max(0, i))); }}
          onPointerLeave={() => setHover(null)}>
          {ticks.map((t) => <g key={t}><line x1={L} x2={W - R} y1={y(t)} y2={y(t)} stroke="var(--color-line)" /><text x={L - 8} y={y(t) + 4} textAnchor="end" fontSize="11" fill="var(--color-muted)">{compact(t)}</text></g>)}
          {labels.map((l, i) => (i === labels.length - 1 || (i % every === 0 && labels.length - 1 - i >= every / 2)) && <text key={l} x={x(i)} y={H - 8} textAnchor="middle" fontSize="11" fill="var(--color-muted)">{l}</text>)}
          {hover !== null && <line x1={x(hover)} x2={x(hover)} y1={T} y2={H - B} stroke="var(--color-muted)" />}
          {series.some((s) => s.area) && <defs>{series.map((s, n) => <linearGradient key={s.name} id={`${uid}${n}`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor={s.color} stopOpacity=".38" /><stop offset="1" stopColor={s.color} stopOpacity="0" /></linearGradient>)}</defs>}
          {series.map((s, n) => (
            <g key={s.name}>
              {s.area && <path d={`${s.values.map((v, i) => `${i ? "L" : "M"}${x(i)},${y(v)}`).join(" ")} L${x(s.values.length - 1)},${y(0)} L${x(0)},${y(0)} Z`} fill={`url(#${uid}${n})`} />}
              <path d={s.values.map((v, i) => `${i ? "L" : "M"}${x(i)},${y(v)}`).join(" ")} fill="none" stroke={s.color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
              {s.values.map((v, i) => (labels.length <= 14 || hover === i) && <circle key={i} cx={x(i)} cy={y(v)} r={4} fill={s.color} stroke="var(--color-surface)" strokeWidth={2} />)}
            </g>
          ))}
        </svg>
        {hover !== null && (
          <div className="pointer-events-none absolute top-1 rounded-[10px] border border-line bg-surface px-3 py-2 text-xs shadow-lg"
            style={{ left: `${(x(hover) / W) * 100}%`, transform: hover > labels.length / 2 ? "translateX(calc(-100% - 8px))" : "translateX(8px)" }}>
            <p className="mb-1 font-semibold">{labels[hover]}</p>
            {series.map((s) => <p key={s.name} className="flex items-center gap-2"><span className="size-2 rounded-full" style={{ background: s.color }} />{s.name}: <b>{s.values[hover]!.toLocaleString("en-GB")}</b></p>)}
          </div>
        )}
      </div>
      <details className="mt-2 text-xs text-muted">
        <summary className="cursor-pointer">Show as table</summary>
        <div className="mt-2 overflow-x-auto"><table className="w-full text-left"><thead><tr><th className="py-1">Day</th>{series.map((s) => <th key={s.name}>{s.name}</th>)}</tr></thead>
          <tbody>{labels.map((l, i) => <tr key={l} className="border-t border-line"><td className="py-1">{l}</td>{series.map((s) => <td key={s.name}>{s.values[i]}</td>)}</tr>)}</tbody></table></div>
      </details>
    </figure>
  );
}

const compact = (n: number) => new Intl.NumberFormat("en-GB", { notation: "compact", maximumFractionDigits: 1 }).format(n);

function niceStep(max: number) {
  const raw = max / 4;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const n = raw / mag;
  return Math.max(1, (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * mag);
}
