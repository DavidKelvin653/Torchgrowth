import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";
import opentype, { type Font } from "opentype.js";

/**
 * Deterministic template graphics. All text is converted to vector paths with the bundled Inter
 * font (OFL) so output does not depend on host fonts, and text is measured exactly for wrapping
 * and overflow detection. No user-supplied SVG/HTML is ever interpreted.
 */
export const TEMPLATE_VERSION = 1;
/** Canvas sizes: LinkedIn square/landscape, Instagram 4:5 portrait, 9:16 vertical (Reels/Shorts), YouTube 16:9 thumbnail. */
export const SIZES = { square: [1080, 1080], landscape: [1200, 627], portrait: [1080, 1350], vertical: [1080, 1920], youtube: [1280, 720] } as const;
export type GraphicSize = keyof typeof SIZES;
export const TEMPLATES = ["book-spotlight", "educational-tip", "product-offer"] as const;
export type TemplateId = (typeof TEMPLATES)[number];

export type GraphicInput = {
  templateId: TemplateId;
  brandName: string;
  accentColor?: string;
  headline: string;
  subheadline?: string;
  benefits?: string[];
  cta?: string;
  footerUrl?: string;
  coverPath?: string | null;
  size?: GraphicSize;
  /** Chip text for the educational-tip layout (default: practical tip). */
  label?: string;
  /** "center" vertically centres text-only layouts (used by video scenes). Ignored when a CTA or cover is drawn. */
  valign?: "top" | "center";
};

export class TextOverflowError extends Error {
  constructor(public readonly field: string, public readonly maxLines: number) {
    super(`The ${field} is too long to fit the template (max ${maxLines} lines at minimum size). Shorten it.`);
  }
}

type Fonts = { regular: Font; semibold: Font; bold: Font; extrabold: Font };
let fonts: Fonts | null = null;

export function loadFonts(): Fonts {
  if (fonts) return fonts;
  const dir = path.resolve(process.cwd(), "assets/fonts");
  const load = (f: string) => {
    const b = fs.readFileSync(path.join(dir, f));
    return opentype.parse(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer);
  };
  fonts = { regular: load("Inter-Regular.otf"), semibold: load("Inter-SemiBold.otf"), bold: load("Inter-Bold.otf"), extrabold: load("Inter-ExtraBold.otf") };
  return fonts;
}

/** Removes characters the font cannot draw (e.g. emoji) instead of rendering tofu boxes. */
export function drawable(font: Font, text: string): string {
  const f = font as Font & { charToGlyphIndex(c: string): number };
  return Array.from(text.normalize("NFC"))
    .filter((ch) => ch === " " || f.charToGlyphIndex(ch) > 0)
    .join("")
    .replace(/\s+/g, " ")
    .trim();
}

export function wrap(font: Font, text: string, size: number, maxWidth: number): string[] {
  const words = text.split(" ").filter(Boolean);
  const lines: string[] = [];
  let cur = "";
  for (const w of words) {
    const next = cur ? `${cur} ${w}` : w;
    if (font.getAdvanceWidth(next, size) <= maxWidth) cur = next;
    else {
      if (cur) lines.push(cur);
      // A single word wider than the box is split by characters.
      if (font.getAdvanceWidth(w, size) > maxWidth) {
        let chunk = "";
        for (const ch of w) {
          if (font.getAdvanceWidth(chunk + ch, size) > maxWidth) {
            lines.push(chunk);
            chunk = ch;
          } else chunk += ch;
        }
        cur = chunk;
      } else cur = w;
    }
  }
  if (cur) lines.push(cur);
  return lines;
}

export function fit(font: Font, text: string, opts: { maxWidth: number; maxLines: number; maxSize: number; minSize: number; field: string }) {
  for (let size = opts.maxSize; size >= opts.minSize; size -= 2) {
    const lines = wrap(font, text, size, opts.maxWidth);
    if (lines.length <= opts.maxLines) return { size, lines };
  }
  throw new TextOverflowError(opts.field, opts.maxLines);
}

export function textPaths(font: Font, lines: string[], x: number, y: number, size: number, lineHeight: number, fill: string) {
  return lines.map((l, i) => `<path d="${font.getPath(l, x, y + i * size * lineHeight, size).toPathData(2)}" fill="${fill}"/>`).join("");
}

function safeColor(c: string | undefined, fallback: string) {
  return c && /^#[0-9a-fA-F]{6}$/.test(c) ? c : fallback;
}

function base(w: number, h: number, accent: string) {
  return `<defs>
    <radialGradient id="glow" cx="0.85" cy="0.1" r="0.9"><stop offset="0" stop-color="${accent}" stop-opacity="0.45"/><stop offset="0.55" stop-color="${accent}" stop-opacity="0.06"/><stop offset="1" stop-color="#0B0D10" stop-opacity="0"/></radialGradient>
    <linearGradient id="cta" x1="0" x2="1"><stop offset="0" stop-color="${accent}"/><stop offset="1" stop-color="#FF8A3D"/></linearGradient>
  </defs>
  <rect width="${w}" height="${h}" fill="#0B0D10"/><rect width="${w}" height="${h}" fill="url(#glow)"/>
  <rect x="0" y="${h - 10}" width="${w}" height="10" fill="${accent}"/>`;
}

export async function renderGraphic(input: GraphicInput): Promise<{ png: Buffer; width: number; height: number; warnings: string[] }> {
  let last: unknown;
  for (const scale of [1, 0.9, 0.8, 0.72]) {
    try {
      return await renderAt(input, scale);
    } catch (e) {
      if (!(e instanceof TextOverflowError)) throw e;
      last = e;
    }
  }
  throw last;
}

async function renderAt(input: GraphicInput, s: number): Promise<{ png: Buffer; width: number; height: number; warnings: string[] }> {
  const F = loadFonts();
  const [W, H] = SIZES[input.size ?? "square"];
  const accent = safeColor(input.accentColor, "#FF6A27");
  const pad = Math.round(W * 0.07);
  const warnings: string[] = [];
  const clean = (font: Font, s: string | undefined, field: string) => {
    const out = drawable(font, s ?? "");
    if ((s ?? "").replace(/\s+/g, " ").trim() !== out) warnings.push(`Some characters in the ${field} cannot be drawn and were removed.`);
    return out;
  };

  const brand = clean(F.bold, input.brandName, "brand name");
  const headline = clean(F.extrabold, input.headline, "headline");
  if (!headline) throw new TextOverflowError("headline (empty)", 0);
  const sub = clean(F.regular, input.subheadline, "subheadline");
  const cta = clean(F.bold, input.cta, "call to action");
  const footer = clean(F.regular, input.footerUrl?.replace(/^https?:\/\//, ""), "URL");

  const svg: string[] = [base(W, H, accent)];
  const brandSize = Math.round(W * 0.03 * s);
  svg.push(`<rect x="${pad}" y="${pad - 4}" width="8" height="${brandSize + 8}" rx="3" fill="${accent}"/>`);
  svg.push(textPaths(F.bold, [brand.slice(0, 48)], pad + 22, pad + brandSize - 2, brandSize, 1.2, "#F5F6F8"));
  const contentStart = svg.length;

  const composites: NonNullable<Parameters<ReturnType<typeof sharp>["composite"]>[0]> = [];
  const textX = pad;
  let textW = W - pad * 2;
  const top = pad + brandSize + Math.round(H * 0.07 * s);

  const isLandscape = W > H;
  if (input.templateId === "book-spotlight" || (input.templateId === "product-offer" && input.coverPath)) {
    if (!input.coverPath) throw new TextOverflowError("cover image (required for book spotlight)", 0);
    const boxW = Math.round(input.templateId === "book-spotlight" ? W * 0.38 : W * 0.26);
    const boxH = Math.round(isLandscape ? H * 0.68 : H * (input.templateId === "book-spotlight" ? 0.62 : 0.4));
    const cover = await sharp(input.coverPath).rotate().resize({ width: boxW, height: boxH, fit: "inside", withoutEnlargement: false }).png().toBuffer({ resolveWithObject: true });
    const cx = W - pad - cover.info.width;
    const cy = input.templateId === "book-spotlight" ? Math.round((H - cover.info.height) / 2) + 20 : top;
    svg.push(`<rect x="${cx + 14}" y="${cy + 18}" width="${cover.info.width}" height="${cover.info.height}" rx="6" fill="#000" opacity="0.55"/>`);
    composites.push({ input: cover.data, left: cx, top: cy });
    textW = cx - pad - Math.round(W * 0.05);
  }

  let y = top;
  if (input.templateId === "educational-tip") {
    const chipSize = Math.round(W * 0.022 * s);
    const chip = drawable(F.bold, (input.label ?? "PRACTICAL TIP").toUpperCase()).slice(0, 28) || "PRACTICAL TIP";
    const chipW = F.bold.getAdvanceWidth(chip, chipSize) + 36;
    svg.push(`<rect x="${pad}" y="${y}" width="${chipW}" height="${chipSize * 2.1}" rx="${chipSize}" fill="${accent}" fill-opacity="0.16" stroke="${accent}" stroke-opacity="0.6"/>`);
    svg.push(textPaths(F.bold, [chip], pad + 18, y + chipSize * 1.45, chipSize, 1, accent));
    y += chipSize * 2.1 + Math.round(H * 0.05 * s);
  }

  const hl = fit(F.extrabold, headline, { maxWidth: textW, maxLines: isLandscape ? 3 : 4, maxSize: Math.round(W * (input.templateId === "educational-tip" ? 0.072 : 0.06) * s), minSize: Math.round(W * 0.034 * s), field: "headline" });
  svg.push(textPaths(F.extrabold, hl.lines, textX, y + hl.size, hl.size, 1.14, "#F5F6F8"));
  y += hl.size * 1.14 * hl.lines.length + Math.round(H * 0.035 * s);

  if (sub) {
    const st = fit(F.regular, sub, { maxWidth: textW, maxLines: isLandscape ? 3 : 5, maxSize: Math.round(W * 0.032 * s), minSize: Math.round(W * 0.022 * s), field: "supporting text" });
    svg.push(textPaths(F.regular, st.lines, textX, y + st.size, st.size, 1.35, "#C9D0DA"));
    y += st.size * 1.35 * st.lines.length + Math.round(H * 0.03 * s);
  }

  if (input.benefits?.length) {
    const bSize = Math.round(W * 0.027 * s);
    for (const raw of input.benefits.slice(0, 3)) {
      const b = clean(F.semibold, raw, "benefit");
      if (!b) continue;
      const lines = fit(F.semibold, b, { maxWidth: textW - bSize * 1.6, maxLines: 2, maxSize: bSize, minSize: Math.round(W * 0.02 * s), field: "benefit" });
      svg.push(`<circle cx="${textX + bSize * 0.45}" cy="${y + lines.size * 0.62}" r="${bSize * 0.45}" fill="${accent}"/>`);
      svg.push(`<path d="M${textX + bSize * 0.22} ${y + lines.size * 0.62} l${bSize * 0.16} ${bSize * 0.16} l${bSize * 0.3} -${bSize * 0.32}" stroke="#0B0D10" stroke-width="${Math.max(3, bSize * 0.12)}" fill="none" stroke-linecap="round" stroke-linejoin="round"/>`);
      svg.push(textPaths(F.semibold, lines.lines, textX + bSize * 1.4, y + lines.size * 0.95, lines.size, 1.3, "#F5F6F8"));
      y += lines.size * 1.3 * lines.lines.length + bSize * 0.6;
    }
  }

  const bottomLimit = H - pad - (footer ? Math.round(W * 0.05) : 0);
  if (cta) {
    const cSize = Math.round(W * 0.03 * s);
    const c = fit(F.bold, cta, { maxWidth: Math.min(textW, W * 0.6) - 56, maxLines: 1, maxSize: cSize, minSize: Math.round(W * 0.022 * s), field: "call to action" });
    const cw = F.bold.getAdvanceWidth(c.lines[0]!, c.size) + 56;
    const ch = c.size * 2.2;
    const cy = Math.max(y + 10, Math.min(bottomLimit - ch, H * 0.78));
    if (cy + ch > bottomLimit + 1) throw new TextOverflowError("headline and supporting text together", 0);
    svg.push(`<rect x="${textX}" y="${cy}" width="${cw}" height="${ch}" rx="${ch / 2}" fill="url(#cta)"/>`);
    svg.push(textPaths(F.bold, c.lines, textX + 28, cy + ch / 2 + c.size * 0.36, c.size, 1, "#120A05"));
    y = cy + ch;
  }
  if (y > bottomLimit + 1) throw new TextOverflowError("headline and supporting text together", 0);
  if (input.valign === "center" && !cta && !input.coverPath && composites.length === 0) {
    const free = bottomLimit - y;
    const dy = Math.max(0, Math.round(free / 2 - H * 0.04));
    if (dy > 0) svg.splice(contentStart, svg.length - contentStart, `<g transform="translate(0 ${dy})">${svg.slice(contentStart).join("")}</g>`);
  }
  if (footer) {
    const fSize = Math.round(W * 0.021 * s);
    const f = fit(F.regular, footer, { maxWidth: W - pad * 2, maxLines: 1, maxSize: fSize, minSize: Math.round(W * 0.015 * s), field: "URL" });
    svg.push(textPaths(F.regular, f.lines, pad, H - pad + f.size * 0.2, f.size, 1, "#A6AFBB"));
  }

  const svgDoc = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${svg.join("")}</svg>`;
  const png = await sharp(Buffer.from(svgDoc)).composite(composites).png({ compressionLevel: 9 }).toBuffer();
  return { png, width: W, height: H, warnings };
}
