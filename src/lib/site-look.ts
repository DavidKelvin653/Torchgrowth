import type { CSSProperties } from "react";

/** The look of a public page: an accent colour, a background, a typeface and corners. Text colours are computed for contrast. */
export const BACKGROUNDS = { white: "#ffffff", warm: "#faf6f0", cool: "#f3f6fa", dark: "#121316" } as const;
export const FONTS = { modern: 'Inter, ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif', classic: 'Georgia, "Times New Roman", serif', technical: 'ui-monospace, "SF Mono", Menlo, Consolas, monospace' } as const;
export const CORNERS = { square: "0px", soft: "12px" } as const;
export type Look = { accent: string; background: keyof typeof BACKGROUNDS; font: keyof typeof FONTS; corners: keyof typeof CORNERS };
export const DEFAULT_LOOK: Look = { accent: "#c2410c", background: "white", font: "modern", corners: "soft" };

const rgb = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)) as [number, number, number];
const lum = (h: string) => { const [r, g, b] = rgb(h).map((v) => { const c = v / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }) as [number, number, number]; return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
export const contrast = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m) as [number, number]; return (x + 0.05) / (y + 0.05); };
const mix = (a: string, b: string, t: number) => { const x = rgb(a), y = rgb(b); return `#${x.map((v, i) => Math.round(v + (y[i]! - v) * t).toString(16).padStart(2, "0")).join("")}`; };
/** Moves a colour towards black or white until it reads on the background, so any brand colour stays legible. */
export function readable(color: string, on: string, ratio: number) {
  const target = lum(on) > 0.18 ? "#000000" : "#ffffff";
  for (let t = 0; t <= 1; t += 0.05) { const c = mix(color, target, t); if (contrast(c, on) >= ratio) return c; }
  return target;
}
export function siteVars(l: Look): CSSProperties {
  const bg = BACKGROUNDS[l.background], dark = l.background === "dark", fg = dark ? "#f5f5f4" : "#17181b";
  const accent = readable(l.accent, bg, 3);
  return { colorScheme: dark ? "dark" : "light", fontFamily: FONTS[l.font], "--s-bg": bg, "--s-fg": fg, "--s-soft": readable(mix(fg, bg, 0.35), bg, 4.5), "--s-line": mix(fg, bg, 0.85), "--s-field": readable(mix(fg, bg, 0.55), bg, 3), "--s-accent": accent, "--s-on": contrast("#ffffff", accent) >= 4.5 ? "#ffffff" : contrast("#111111", accent) >= 4.5 ? "#111111" : contrast("#ffffff", accent) > contrast("#111111", accent) ? "#ffffff" : "#111111", "--s-accent-text": readable(l.accent, bg, 4.5), "--s-error": dark ? "#ff9b91" : "#b42318", "--s-round": CORNERS[l.corners] } as CSSProperties;
}
