import sharp from "sharp";
import { drawable, fit, loadFonts, textPaths, TextOverflowError } from "./graphics";

/** Advertising pictures: a photo over the whole surface, the brand on top, the words below. Made on this server, without any model. */
export const AD_SIZES = { square: [1080, 1080], landscape: [1280, 720], tall: [1080, 1440], portrait: [1080, 1350], vertical: [1080, 1920] } as const;
export type AdFormat = keyof typeof AD_SIZES;
export type AdLook = { layout: "left" | "center" | "columns"; brand: string; headline: string; sub: string; facts: string[]; cta: string; color: string; photo: string | null; format: AdFormat };

const rgb = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)) as [number, number, number];
const mix = (h: string, part: number) => `rgb(${rgb(h).map((c) => Math.round(c * part + 8 * (1 - part))).join(",")})`;
/** Black or white, whichever can be read on the colour. */
export const inkOn = (h: string) => { const [r, g, b] = rgb(h).map((c) => { const x = c / 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }) as [number, number, number], l = 0.2126 * r + 0.7152 * g + 0.0722 * b; return 1.05 / (l + 0.05) >= (l + 0.05) / 0.053 ? "#ffffff" : "#120a05"; };

// Small line drawings on a 24 by 24 field, chosen by a word of the fact. A tick stands for everything else.
const ICONS: [RegExp, string][] = [
  [/\b(secur|safe|guard|protect|warrant|guarante)/i, "M12 3l7 3v5c0 5-3 8-7 10-4-2-7-5-7-10V6z M9 12l2 2 4-4"], [/\b(home|house|estate|room|apartment|bed)/i, "M4 11l8-7 8 7 M6 10v10h12V10 M10 20v-6h4v6"], [/\b(green|garden|nature|organic|fresh|plant)/i, "M5 19C5 9 11 5 20 4c0 9-4 15-12 14 M5 19c2-5 5-8 9-10"],
  [/\b(location|lagos|abuja|near|minutes from|centre|center)/i, "M12 21c-4-5-6-8-6-11a6 6 0 0 1 12 0c0 3-2 6-6 11z M12 12a2 2 0 1 0 0-4 2 2 0 0 0 0 4z"], [/\b(price|money|profit|pay|cash|save|saving|instal)/i, "M3 7h18v11H3z M12 15a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z"], [/\b(deliver|shipping|transport)/i, "M2 7h11v9H2z M13 10h4l4 3v3h-8 M6 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4z M17 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4z"],
  [/\b(month|week|day|daily|hour|time|24)/i, "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z M12 7v5l3 2"], [/\b(learn|course|lesson|guide|example|book|read|class)/i, "M12 6C9 4 6 4 3 5v14c3-1 6-1 9 1 3-2 6-2 9-1V5c-3-1-6-1-9 1z M12 6v14"],
];
const TICK = "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z M8 12l3 3 5-6";

export async function renderAd(a: AdLook): Promise<{ png: Buffer; width: number; height: number }> {
  let last: unknown; for (const s of [1, 0.9, 0.8, 0.7]) { try { return await draw(a, s); } catch (e) { if (!(e instanceof TextOverflowError)) throw e; last = e; } } throw last;
}
async function draw(a: AdLook, s: number) {
  const F = loadFonts(), [W, H] = AD_SIZES[a.format], wide = W > H, U = wide ? H : W, pad = Math.round(U * 0.075), color = /^#[0-9a-f]{6}$/i.test(a.color) ? a.color : "#ff6a27", half = wide ? W * 0.6 : W, boxW = half - pad * 2, center = a.layout === "center" && !wide;
  const head = drawable(F.extrabold, a.headline), sub = drawable(F.regular, a.sub), cta = drawable(F.bold, a.cta), brand = drawable(F.bold, a.brand).slice(0, 40), facts = a.facts.map((f) => drawable(F.semibold, f)).filter(Boolean).slice(0, 3); if (!head) throw new TextOverflowError("headline (empty)", 0);
  const shade = mix(color, 0.16), out: string[] = [], at = (lines: string[], font: typeof F.bold, size: number, y: number, lh: number, fill: string, x = pad, w = boxW, mid2 = center) => lines.map((l, i) => textPaths(font, [l], mid2 ? x + (w - font.getAdvanceWidth(l, size)) / 2 : x, y + i * size * lh, size, 1, fill)).join("");
  // From the bottom up, so that the button always stands in the same place.
  let y = H - pad * 0.95;
  if (cta) { const c = fit(F.bold, cta, { maxWidth: boxW * 0.8, maxLines: 1, maxSize: U * 0.036 * s, minSize: U * 0.024 * s, field: "button" }), t = F.bold.getAdvanceWidth(c.lines[0]!, c.size), w = t + c.size * 3.6, h = c.size * 2.5, x = wide ? pad : pad + (boxW - w) / 2; y -= h; out.push(`<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${h * 0.24}" fill="${color}"/>`, textPaths(F.bold, c.lines, x + c.size * 1.1, y + h / 2 + c.size * 0.36, c.size, 1, inkOn(color)), `<path d="M${x + t + c.size * 1.65} ${y + h / 2} h${c.size * 0.9} m-${c.size * 0.38} -${c.size * 0.38} l${c.size * 0.38} ${c.size * 0.38} l-${c.size * 0.38} ${c.size * 0.38}" fill="none" stroke="${inkOn(color)}" stroke-width="${c.size * 0.12}" stroke-linecap="round" stroke-linejoin="round"/>`); y -= U * 0.04 * s; }
  let columns = false;
  if (a.layout !== "center" && facts.length > 1) { try { const n = facts.length, cw = boxW / n, size = U * 0.027 * s, set = facts.map((f) => fit(F.semibold, f, { maxWidth: cw - U * 0.035, maxLines: 3, maxSize: size, minSize: size * 0.86, field: "fact" })), rows = Math.max(...set.map((x) => x.lines.length)), icon = U * 0.05 * s, h = icon + size * 0.7 + rows * size * 1.22; y -= h;
    set.forEach((f, i) => { const x = pad + i * cw, k = icon / 24; out.push(`<g transform="translate(${x + cw / 2 - icon / 2} ${y}) scale(${k})"><path d="${ICONS.find(([r]) => r.test(facts[i]!))?.[1] ?? TICK}" fill="none" stroke="#fff" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></g>`, at(f.lines, F.semibold, f.size, y + icon + size * 1.45, 1.22, "#fff", x, cw, true)); if (i) out.push(`<rect x="${x}" y="${y + icon * 0.3}" width="2" height="${h * 0.8}" fill="#fff" opacity=".3"/>`); });
    y -= U * 0.04 * s; columns = true; } catch (e) { if (!(e instanceof TextOverflowError)) throw e; } }
  if (!columns && sub) { const t = fit(F.regular, sub, { maxWidth: boxW, maxLines: 3, maxSize: U * 0.036 * s, minSize: U * 0.027 * s, field: "text under the headline" }); y -= t.lines.length * t.size * 1.35; out.push(at(t.lines, F.regular, t.size, y + t.size, 1.35, "#eef1f5")); y -= U * 0.025 * s; }
  if (a.layout === "left") { y -= U * 0.006; out.push(`<rect x="${pad}" y="${y}" width="${U * 0.22}" height="${U * 0.006}" rx="${U * 0.003}" fill="${color}"/>`); y -= U * 0.03 * s; }
  const hl = fit(F.extrabold, head, { maxWidth: a.layout === "center" ? boxW : boxW * 0.94, maxLines: 4, maxSize: U * 0.085 * s, minSize: U * 0.046 * s, field: "headline" }); y -= hl.lines.length * hl.size * 1.13; out.push(at(hl.lines, F.extrabold, hl.size, y + hl.size * 0.95, 1.13, "#fff"));
  const top = pad + U * 0.045; if (y < top + U * 0.06) throw new TextOverflowError("words together", 0);
  if (brand) { const size = fit(F.bold, brand, { maxWidth: boxW * 0.8, maxLines: 1, maxSize: U * 0.042, minSize: U * 0.02, field: "brand name" }).size, w = F.bold.getAdvanceWidth(brand, size), x = a.layout === "left" || wide ? pad : pad + (boxW - w) / 2; out.push(`<rect x="${x}" y="${pad * 0.72}" width="${U * 0.05}" height="${U * 0.007}" rx="2" fill="${color}"/>`, textPaths(F.bold, [brand], x, pad * 0.72 + U * 0.02 + size, size, 1, "#fff")); }
  // The words stay readable on any photo: dark enough behind them, clear above.
  const from = Math.max(0.04, (y - U * 0.3) / H), dark = Math.max(from + 0.02, (y + U * 0.02) / H), grade = wide ? `<linearGradient id="g" x1="0" x2="1"><stop offset="0" stop-color="${shade}" stop-opacity=".95"/><stop offset=".55" stop-color="${shade}" stop-opacity=".82"/><stop offset=".8" stop-color="${shade}" stop-opacity="0"/></linearGradient>` : `<linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="${from}" stop-color="${shade}" stop-opacity="0"/><stop offset="${dark}" stop-color="${shade}" stop-opacity=".78"/><stop offset="${Math.min(1, dark + 0.2)}" stop-color="${shade}" stop-opacity=".93"/><stop offset="1" stop-color="${shade}" stop-opacity=".97"/></linearGradient>`;
  const defs = `<defs>${grade}<linearGradient id="t" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#000" stop-opacity=".62"/><stop offset="1" stop-color="#000" stop-opacity="0"/></linearGradient><radialGradient id="p" cx=".72" cy=".2" r=".95"><stop offset="0" stop-color="${color}" stop-opacity=".85"/><stop offset=".6" stop-color="${mix(color, 0.3)}" stop-opacity=".7"/><stop offset="1" stop-color="${shade}"/></radialGradient></defs>`;
  const over = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">${defs}${a.photo ? "" : `<rect width="${W}" height="${H}" fill="${shade}"/><rect width="${W}" height="${H}" fill="url(#p)"/>`}<rect width="${W}" height="${H * 0.26}" fill="url(#t)"/><rect width="${W}" height="${H}" fill="url(#g)"/>${out.join("")}</svg>`);
  const ground = a.photo ? sharp(a.photo).rotate().resize(W, H, { fit: "cover", position: wide ? "right" : "centre" }).flatten({ background: shade }) : sharp({ create: { width: W, height: H, channels: 3, background: "#0b0d10" } });
  return { png: await ground.composite([{ input: over }]).png({ compressionLevel: 9 }).toBuffer(), width: W, height: H };
}
