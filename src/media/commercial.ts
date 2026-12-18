import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import sharp from "sharp";
import { z } from "zod";
import { drawable, fit, loadFonts } from "./graphics";

const run = promisify(execFile);

/**
 * Torch Commercial Studio renderer (CPU only: Sharp for frames, FFmpeg for motion, transitions and audio).
 * A commercial is a timeline of scenes. Each scene has a background (colour, image, or video such as an authorised
 * screen recording), animated text and image layers, an optional subtitle, and a transition into the next scene.
 * Audio: licensed music and a consent-confirmed voiceover, mixed with volume controls and loudness normalisation.
 * Nothing is generated that the owner did not supply: text comes from the timeline, media from the library.
 */
export const PRESETS = {
  vertical: { w: 1080, h: 1920, label: "Vertical 9:16 (Reels, Shorts, TikTok)" },
  square: { w: 1080, h: 1080, label: "Square 1:1 (feeds)" },
  portrait: { w: 1080, h: 1350, label: "Portrait 4:5 (Instagram, Facebook)" },
  landscape: { w: 1920, h: 1080, label: "Landscape 16:9 (YouTube, LinkedIn)" },
} as const;
export type Preset = keyof typeof PRESETS;
export const COMMERCIAL_VERSION = 1;

const hex = z.string().regex(/^#[0-9a-fA-F]{6}$/);
const id = z.string().regex(/^[a-z0-9_-]{1,24}$/i);
const TextLayer = z.object({
  id, type: z.literal("text"), text: z.string().trim().min(1).max(220),
  style: z.enum(["headline", "body", "caption", "cta"]), position: z.enum(["top", "center", "bottom"]),
  animation: z.enum(["none", "fade", "slide_up"]).default("fade"), startMs: z.number().int().min(0).max(19000).default(0), color: hex.optional(),
}).strict();
const ImageLayer = z.object({
  id, type: z.literal("image"), assetId: z.string().uuid(), position: z.enum(["top", "center", "bottom"]), widthPct: z.number().int().min(10).max(100).default(60),
  animation: z.enum(["none", "fade", "slide_up"]).default("fade"), startMs: z.number().int().min(0).max(19000).default(0),
}).strict();
export const Scene = z.object({
  id,
  durationMs: z.number().int().min(1000).max(20000),
  background: z.discriminatedUnion("type", [
    z.object({ type: z.literal("color"), color: hex }).strict(),
    z.object({ type: z.literal("image"), assetId: z.string().uuid() }).strict(),
    z.object({ type: z.literal("video"), assetId: z.string().uuid(), startMs: z.number().int().min(0).default(0) }).strict(),
  ]),
  layers: z.array(z.discriminatedUnion("type", [TextLayer, ImageLayer])).max(6).default([]),
  subtitle: z.string().trim().max(200).optional(),
  transition: z.enum(["cut", "fade", "slide"]).default("fade"),
  showLogo: z.boolean().default(false),
}).strict();
export const Timeline = z.object({
  preset: z.enum(["vertical", "square", "portrait", "landscape"]),
  scenes: z.array(Scene).min(1).max(20),
  audio: z.object({
    musicAssetId: z.string().uuid().nullable().default(null), musicVolume: z.number().min(0).max(1).default(0.35),
    voiceoverAssetId: z.string().uuid().nullable().default(null), voiceVolume: z.number().min(0).max(1.5).default(1),
    /** The owner confirms the voiceover is their own voice or used with the speaker's consent. */
    voiceConsent: z.boolean().default(false),
  }).strict().default({ musicAssetId: null, musicVolume: 0.35, voiceoverAssetId: null, voiceVolume: 1, voiceConsent: false }),
  subtitles: z.object({ burnIn: z.boolean().default(true) }).strict().default({ burnIn: true }),
  /** language code → key (`sceneId.layerId` or `sceneId.subtitle`) → translated text, provided by the owner. */
  translations: z.record(z.string().regex(/^[a-z]{2}(-[A-Z]{2})?$/), z.record(z.string().max(60), z.string().max(220))).default({}),
}).strict().superRefine((t, ctx) => {
  const total = t.scenes.reduce((n, s) => n + s.durationMs, 0);
  if (total > 180_000) ctx.addIssue({ code: "custom", message: "A commercial can be at most 3 minutes long" });
  if (t.audio.voiceoverAssetId && !t.audio.voiceConsent) ctx.addIssue({ code: "custom", path: ["audio", "voiceConsent"], message: "Confirm the voiceover is your voice or used with the speaker's consent" });
  const ids = new Set<string>();
  for (const s of t.scenes) {
    if (ids.has(s.id)) ctx.addIssue({ code: "custom", message: `Duplicate scene id ${s.id}` });
    ids.add(s.id);
    for (const l of s.layers) if ("startMs" in l && l.startMs >= s.durationMs) ctx.addIssue({ code: "custom", message: `Layer ${l.id} starts after its scene ends` });
  }
});
export type TimelineT = z.infer<typeof Timeline>;
export type SceneT = z.infer<typeof Scene>;

export type Brand = { accentColor: string; secondaryColor?: string; logoPath?: string | null };
export type MediaResolver = (assetId: string, kind: "image" | "video" | "audio") => Promise<string>;

const FADE = 0.5;
const transitionSec = (s: SceneT) => (s.transition === "cut" ? 0.04 : FADE);

/** Scene start times on the final timeline (transitions overlap neighbouring scenes). */
export function timing(t: TimelineT) {
  const starts: number[] = [];
  let at = 0;
  t.scenes.forEach((s, i) => {
    starts.push(at);
    const next = t.scenes[i + 1];
    at += s.durationMs / 1000 - (next ? transitionSec(next) : 0);
  });
  const total = t.scenes.reduce((n, s) => n + s.durationMs / 1000, 0) - t.scenes.slice(1).reduce((n, s) => n + transitionSec(s), 0);
  return { starts, totalSec: Math.round(total * 1000) / 1000 };
}

export function localise(t: TimelineT, lang: string | null): TimelineT {
  const tr = lang ? t.translations[lang] ?? {} : {};
  return { ...t, scenes: t.scenes.map((s) => ({
    ...s, subtitle: tr[`${s.id}.subtitle`] ?? s.subtitle,
    layers: s.layers.map((l) => (l.type === "text" && tr[`${s.id}.${l.id}`] ? { ...l, text: tr[`${s.id}.${l.id}`]! } : l)),
  })) };
}

const srtTime = (sec: number) => {
  const ms = Math.max(0, Math.round(sec * 1000));
  const p = (n: number, w = 2) => String(n).padStart(w, "0");
  return `${p(Math.floor(ms / 3600000))}:${p(Math.floor(ms / 60000) % 60)}:${p(Math.floor(ms / 1000) % 60)},${p(ms % 1000, 3)}`;
};

/** SubRip subtitles from scene subtitles, timed to the final timeline. */
export function toSrt(t: TimelineT) {
  const { starts } = timing(t);
  let n = 0;
  return t.scenes.map((s, i) => {
    if (!s.subtitle) return "";
    const next = t.scenes[i + 1];
    const end = starts[i]! + s.durationMs / 1000 - (next ? transitionSec(next) / 2 : 0);
    return `${++n}\n${srtTime(starts[i]! + (i ? transitionSec(s) / 2 : 0))} --> ${srtTime(end)}\n${s.subtitle}\n`;
  }).filter(Boolean).join("\n");
}

const STYLE = { headline: { weight: "extrabold", size: 96, lines: 4 }, body: { weight: "semibold", size: 56, lines: 6 }, caption: { weight: "semibold", size: 46, lines: 3 }, cta: { weight: "extrabold", size: 64, lines: 2 } } as const;

/** Full-frame transparent PNG with one text block (fitted, never overflowing). */
async function textLayerPng(W: number, H: number, l: Extract<SceneT["layers"][number], { type: "text" }>, brand: Brand, field: string) {
  const f = loadFonts();
  const st = STYLE[l.style];
  const font = f[st.weight];
  const s = W / 1080;
  const maxW = W * (l.style === "caption" ? 0.84 : 0.86);
  const text = drawable(font, l.text);
  const { size, lines } = fit(font, text, { maxWidth: maxW, maxLines: st.lines, maxSize: Math.round(st.size * s), minSize: Math.round(st.size * s * 0.55), field });
  const lh = 1.18;
  const blockH = lines.length * size * lh;
  const y0 = l.position === "top" ? H * 0.1 : l.position === "center" ? (H - blockH) / 2 : H * 0.86 - blockH;
  const fill = l.color ?? (l.style === "cta" ? "#0B0D10" : "#F5F6F8");
  const widths = lines.map((ln) => font.getAdvanceWidth(ln, size));
  const parts: string[] = [];
  if (l.style === "caption" || l.style === "cta") {
    const bw = Math.max(...widths) + size * 1.1;
    const bg = l.style === "cta" ? brand.accentColor : "rgba(11,13,16,0.72)";
    parts.push(`<rect x="${(W - bw) / 2}" y="${y0 - size * 0.45}" width="${bw}" height="${blockH + size * 0.6}" rx="${size * 0.35}" fill="${bg}"/>`);
  }
  lines.forEach((ln, i) => {
    const x = (W - widths[i]!) / 2;
    parts.push(`<path d="${font.getPath(ln, x, y0 + size * 0.95 + i * size * lh, size).toPathData(2)}" fill="${fill}"/>`);
  });
  return sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">${parts.join("")}</svg>`)).png().toBuffer();
}

async function imageLayerPng(W: number, H: number, l: Extract<SceneT["layers"][number], { type: "image" }>, file: string) {
  const w = Math.round((W * l.widthPct) / 100);
  const img = await sharp(file).rotate().resize({ width: w, height: Math.round(H * 0.6), fit: "inside" }).png().toBuffer({ resolveWithObject: true });
  const top = l.position === "top" ? Math.round(H * 0.08) : l.position === "center" ? Math.round((H - img.info.height) / 2) : Math.round(H * 0.9 - img.info.height);
  return sharp({ create: { width: W, height: H, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
    .composite([{ input: img.data, left: Math.round((W - img.info.width) / 2), top }]).png().toBuffer();
}

async function logoPng(W: number, H: number, file: string) {
  const w = Math.round(W * 0.16);
  const img = await sharp(file).rotate().resize({ width: w, height: w, fit: "inside" }).png().toBuffer({ resolveWithObject: true });
  return sharp({ create: { width: W, height: H, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
    .composite([{ input: img.data, left: W - img.info.width - Math.round(W * 0.05), top: Math.round(H * 0.04) }]).png().toBuffer();
}

async function renderScene(sc: SceneT, i: number, W: number, H: number, brand: Brand, resolve: MediaResolver, dir: string, burnSubtitles: boolean) {
  const d = sc.durationMs / 1000;
  const args = ["-nostdin", "-y", "-v", "error", "-threads", "2"];
  if (sc.background.type === "video") {
    args.push("-ss", String(sc.background.startMs / 1000), "-t", String(d), "-i", await resolve(sc.background.assetId, "video"));
  } else {
    const bgFile = path.join(dir, `bg-${i}.png`);
    if (sc.background.type === "color") {
      // Brand treatment: accent glow and bottom bar on top of the chosen colour (same look as Torch graphics).
      const c = sc.background.color, ac = brand.accentColor;
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}"><defs><radialGradient id="g" cx="0.85" cy="0.08" r="0.95"><stop offset="0" stop-color="${ac}" stop-opacity="0.4"/><stop offset="0.55" stop-color="${ac}" stop-opacity="0.05"/><stop offset="1" stop-color="${c}" stop-opacity="0"/></radialGradient></defs>
        <rect width="${W}" height="${H}" fill="${c}"/><rect width="${W}" height="${H}" fill="url(#g)"/><rect x="0" y="${H - Math.round(H * 0.006)}" width="${W}" height="${Math.round(H * 0.006)}" fill="${ac}"/></svg>`;
      await sharp(Buffer.from(svg)).png().toFile(bgFile);
    }
    else await sharp(await resolve(sc.background.assetId, "image")).rotate().resize(W, H, { fit: "cover" }).png().toFile(bgFile);
    args.push("-loop", "1", "-framerate", "30", "-t", String(d), "-i", bgFile);
  }
  const overlays: { file: string; animation: string; start: number }[] = [];
  for (const [k, l] of sc.layers.entries()) {
    const file = path.join(dir, `l-${i}-${k}.png`);
    await fs.promises.writeFile(file, l.type === "text" ? await textLayerPng(W, H, l, brand, `scene ${i + 1} text "${l.text.slice(0, 24)}"`) : await imageLayerPng(W, H, l, await resolve(l.assetId, "image")));
    overlays.push({ file, animation: l.animation, start: l.startMs / 1000 });
  }
  if (burnSubtitles && sc.subtitle) {
    const file = path.join(dir, `sub-${i}.png`);
    await fs.promises.writeFile(file, await textLayerPng(W, H, { id: "sub", type: "text", text: sc.subtitle, style: "caption", position: "bottom", animation: "none", startMs: 0 }, brand, `scene ${i + 1} subtitle`));
    overlays.push({ file, animation: "none", start: 0 });
  }
  if (sc.showLogo && brand.logoPath) {
    const file = path.join(dir, `logo-${i}.png`);
    await fs.promises.writeFile(file, await logoPng(W, H, brand.logoPath));
    overlays.push({ file, animation: "none", start: 0 });
  }
  for (const o of overlays) args.push("-loop", "1", "-framerate", "30", "-t", String(d), "-i", o.file);
  const f: string[] = [`[0:v]scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},setsar=1,fps=30,format=yuv420p[b0]`];
  let prev = "b0";
  overlays.forEach((o, k) => {
    const st = o.start.toFixed(2);
    f.push(`[${k + 1}:v]format=rgba${o.animation !== "none" ? `,fade=t=in:st=${st}:d=0.45:alpha=1` : ""}[o${k}]`);
    const y = o.animation === "slide_up" ? `'max(0,${Math.round(H * 0.04)}*(1-(t-${st})/0.5))'` : "0";
    f.push(`[${prev}][o${k}]overlay=x=0:y=${y}:enable='gte(t,${st})'[b${k + 1}]`);
    prev = `b${k + 1}`;
  });
  const out = path.join(dir, `scene-${i}.mp4`);
  args.push("-filter_complex", f.join(";"), "-map", `[${prev}]`, "-an", "-t", String(d), "-r", "30", "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p", out);
  await run("ffmpeg", args, { timeout: 4 * 60 * 1000, maxBuffer: 4 * 1024 * 1024 });
  return out;
}

/** Renders the commercial for one language. Returns duration and SRT text. */
export async function renderCommercial(input: { timeline: TimelineT; lang: string | null; brand: Brand; resolve: MediaResolver; workDir: string; outFile: string }) {
  const t = localise(input.timeline, input.lang);
  const { w: W, h: H } = PRESETS[t.preset];
  const clips: string[] = [];
  for (const [i, sc] of t.scenes.entries()) clips.push(await renderScene(sc, i, W, H, input.brand, input.resolve, input.workDir, t.subtitles.burnIn));
  const { totalSec } = timing(t);
  const args = ["-nostdin", "-y", "-v", "error", "-threads", "2"];
  for (const c of clips) args.push("-i", c);
  const f: string[] = [];
  let prev = "0:v";
  let offset = 0;
  t.scenes.forEach((s, i) => {
    if (i === 0) { offset = s.durationMs / 1000; return; }
    const tr = transitionSec(s);
    offset -= tr;
    const kind = s.transition === "slide" ? "slideleft" : "fade";
    const label = i === t.scenes.length - 1 ? "vout" : `x${i}`;
    f.push(`[${prev}][${i}:v]xfade=transition=${kind}:duration=${tr}:offset=${offset.toFixed(3)}[${label}]`);
    prev = label;
    offset += s.durationMs / 1000;
  });
  if (t.scenes.length === 1) f.push(`[0:v]null[vout]`);
  let n = clips.length;
  const mix: string[] = [];
  if (t.audio.musicAssetId) {
    args.push("-stream_loop", "-1", "-i", await input.resolve(t.audio.musicAssetId, "audio"));
    const vol = t.audio.voiceoverAssetId ? Math.min(t.audio.musicVolume, 0.25) : t.audio.musicVolume; // keep speech intelligible
    f.push(`[${n}:a]atrim=0:${totalSec},asetpts=PTS-STARTPTS,volume=${vol},afade=t=in:st=0:d=0.6,afade=t=out:st=${Math.max(0, totalSec - 1.2).toFixed(2)}:d=1.2[m]`);
    mix.push("[m]");
    n++;
  }
  if (t.audio.voiceoverAssetId) {
    args.push("-i", await input.resolve(t.audio.voiceoverAssetId, "audio"));
    f.push(`[${n}:a]atrim=0:${totalSec},asetpts=PTS-STARTPTS,volume=${t.audio.voiceVolume}[vo]`);
    mix.push("[vo]");
  }
  if (mix.length) f.push(`${mix.join("")}amix=inputs=${mix.length}:normalize=0:duration=longest,loudnorm=I=-16:TP=-1.5:LRA=11,aresample=48000[aout]`);
  args.push("-filter_complex", f.join(";"), "-map", "[vout]");
  if (mix.length) args.push("-map", "[aout]", "-c:a", "aac", "-b:a", "128k");
  else args.push("-an");
  args.push("-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p", "-r", "30", "-movflags", "+faststart", "-t", String(totalSec), input.outFile);
  await run("ffmpeg", args, { timeout: 8 * 60 * 1000, maxBuffer: 4 * 1024 * 1024 });
  return { totalSec, srt: toSrt(t) };
}
