import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { renderGraphic, type GraphicInput } from "./graphics";

const run = promisify(execFile);

export const VIDEO_TEMPLATE_VERSION = 1;

export type TemplateVideoInput = {
  brandName: string;
  accentColor?: string;
  headline: string;
  subheadline?: string;
  benefits?: string[];
  cta?: string;
  footerUrl?: string;
  coverPath?: string | null;
  /** "square" 1080x1080 (default) or "vertical" 1080x1920 for Shorts/Reels. */
  aspect?: "square" | "vertical";
  /** Subtle zoom-in per scene (default true). */
  motion?: boolean;
  /** Owner-supplied, rights-confirmed audio file. Faded in/out and loudness-normalized. */
  audioPath?: string | null;
};

export type SceneTiming = { count: number; sceneSec: number; fadeSec: number; totalSec: number; transitions: number[] };

/** 3–5 scenes; scene length chosen so the whole video lands in 15–30 s. */
export function sceneTiming(count: number, fadeSec = 0.6): SceneTiming {
  // Target 15.1 s so per-scene frame rounding can never land below the 15 s minimum.
  const sceneSec = Math.max(4, Math.min(6, (15.1 + (count - 1) * fadeSec) / count));
  const totalSec = count * sceneSec - (count - 1) * fadeSec;
  const transitions = Array.from({ length: count - 1 }, (_, i) => (i + 1) * (sceneSec - fadeSec));
  return { count, sceneSec: Math.round(sceneSec * 100) / 100, fadeSec, totalSec: Math.round(totalSec * 100) / 100, transitions };
}

/** The scene list: opening, up to three approved highlights, and a closing call to action. */
export function scenes(i: TemplateVideoInput): GraphicInput[] {
  const base = { brandName: i.brandName, accentColor: i.accentColor, footerUrl: i.footerUrl, size: i.aspect === "vertical" ? ("vertical" as const) : ("square" as const) };
  const out: GraphicInput[] = [
    i.coverPath
      ? { ...base, templateId: "book-spotlight", headline: i.headline, subheadline: i.subheadline, coverPath: i.coverPath }
      : { ...base, templateId: "educational-tip", valign: "center", label: "Introducing", headline: i.headline, subheadline: i.subheadline },
  ];
  for (const b of (i.benefits ?? []).map((x) => x.trim()).filter(Boolean).slice(0, 3)) out.push({ ...base, templateId: "educational-tip", valign: "center", label: "Highlight", headline: b });
  if (out.length < 2 && i.subheadline) out.push({ ...base, templateId: "educational-tip", valign: "center", label: "Highlight", headline: i.subheadline });
  out.push({ ...base, templateId: "educational-tip", valign: "center", label: "Next step", headline: i.cta?.trim() || "Learn more", subheadline: i.headline });
  return out;
}

/**
 * CPU-only FFmpeg render: each scene is a deterministic Sharp graphic (text overflow is rejected,
 * covers are never distorted), joined with short crossfades. No audio unless the owner supplies
 * licensed audio (not offered in this version). Argument arrays only, bounded time and threads.
 */
export async function renderTemplateVideo(input: TemplateVideoInput, workDir: string, outFile: string) {
  const list = scenes(input);
  const t = sceneTiming(list.length);
  const files: string[] = [];
  for (const [k, sc] of list.entries()) {
    const g = await renderGraphic(sc);
    const f = path.join(workDir, `scene-${k}.png`);
    await fs.promises.writeFile(f, g.png);
    files.push(f);
  }
  const args = ["-nostdin", "-y", "-v", "error", "-threads", "2"];
  const motion = input.motion !== false;
  const frames = Math.round(t.sceneSec * 30);
  for (const f of files) {
    if (motion) args.push("-framerate", "30", "-i", f); // single frame; zoompan generates the scene's frames
    else args.push("-loop", "1", "-framerate", "30", "-t", String(t.sceneSec), "-i", f);
  }
  // Gentle centred zoom (max 4%); upscaled first to avoid sub-pixel jitter.
  const [vw, vh] = input.aspect === "vertical" ? [1080, 1920] : [1080, 1080];
  const zoom = `scale=${vw * 2}:${vh * 2},zoompan=z='min(1+0.04*on/${frames},1.04)':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=${frames}:s=${vw}x${vh}:fps=30,`;
  const prep = files.map((_, k) => `[${k}:v]${motion ? zoom : ""}settb=AVTB,fps=30,format=yuv420p,setsar=1[s${k}]`);
  const chain: string[] = [];
  let prev = "s0";
  t.transitions.forEach((offset, k) => {
    const label = k === t.transitions.length - 1 ? "vout" : `x${k}`;
    chain.push(`[${prev}][s${k + 1}]xfade=transition=fade:duration=${t.fadeSec}:offset=${offset.toFixed(2)}[${label}]`);
    prev = label;
  });
  const audioIdx = files.length;
  const audio: string[] = [];
  if (input.audioPath) {
    args.push("-i", input.audioPath);
    audio.push(`[${audioIdx}:a]atrim=0:${t.totalSec},asetpts=PTS-STARTPTS,afade=t=in:st=0:d=0.5,afade=t=out:st=${Math.max(0, t.totalSec - 1.2).toFixed(2)}:d=1.2,loudnorm=I=-16:TP=-1.5:LRA=11,aresample=48000[aout]`);
  }
  args.push("-filter_complex", [...prep, ...chain, ...audio].join(";"), "-map", "[vout]");
  if (input.audioPath) args.push("-map", "[aout]", "-c:a", "aac", "-b:a", "128k");
  else args.push("-an");
  args.push("-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p", "-r", "30", "-movflags", "+faststart", "-t", String(t.totalSec), outFile);
  await run("ffmpeg", args, { timeout: 5 * 60 * 1000, maxBuffer: 4 * 1024 * 1024 });
  return t;
}
