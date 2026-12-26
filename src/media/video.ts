import { execFile } from "node:child_process";
import { promisify } from "node:util";

const run = promisify(execFile);

/** Why a media program stopped, in its own last words. Node's message only repeats the command with our file paths. */
export function mediaError(e: unknown): string {
  const x = e as { message?: string; stderr?: string | Buffer; signal?: string | null; killed?: boolean; code?: unknown };
  if (x.stderr === undefined) return x.message ?? "Unknown problem";
  const said = String(x.stderr).trim().split("\n").slice(-3).join(" ").replace(/(?:\/[^\s/:'"]+){2,}/g, "a file").slice(-220);
  return [x.killed ? "It took too long and was stopped." : x.signal ? `The system stopped it (${x.signal}).` : `It stopped with code ${String(x.code)}.`, said].filter(Boolean).join(" ");
}

export type VideoProbe = {
  durationMs: number;
  width: number;
  height: number;
  videoCodec: string;
  pixFmt: string;
  audioCodec: string | null;
  rotation: number;
  formatName: string;
};

/** ffprobe with argument arrays (no shell), bounded time and output. */
export async function probeVideo(file: string): Promise<VideoProbe> {
  const { stdout } = await run("ffprobe", ["-v", "error", "-print_format", "json", "-show_format", "-show_streams", file], { timeout: 30000, maxBuffer: 4 * 1024 * 1024 });
  const j = JSON.parse(stdout) as {
    format?: { duration?: string; format_name?: string };
    streams?: { codec_type: string; codec_name: string; width?: number; height?: number; pix_fmt?: string; tags?: { rotate?: string }; side_data_list?: { rotation?: number }[] }[];
  };
  const v = j.streams?.find((s) => s.codec_type === "video");
  if (!v || !v.width || !v.height) throw new Error("No video stream found");
  const a = j.streams?.find((s) => s.codec_type === "audio");
  const rotation = Number(v.tags?.rotate ?? v.side_data_list?.find((d) => d.rotation !== undefined)?.rotation ?? 0);
  return {
    durationMs: Math.round(Number(j.format?.duration ?? 0) * 1000),
    width: v.width,
    height: v.height,
    videoCodec: v.codec_name,
    pixFmt: v.pix_fmt ?? "",
    audioCodec: a?.codec_name ?? null,
    rotation,
    formatName: j.format?.format_name ?? "",
  };
}

/**
 * Target profile (to verify against current LinkedIn video docs): MP4 container, H.264 video,
 * yuv420p, AAC audio, 3s–10min for this app (LinkedIn allows longer), <= app byte limit.
 */
export const VIDEO_LIMITS = { minMs: 3000, maxMs: 10 * 60 * 1000, maxDim: 4096, minDim: 256 };

export function videoProblems(p: VideoProbe): string[] {
  const out: string[] = [];
  if (p.durationMs < VIDEO_LIMITS.minMs) out.push("Video is shorter than 3 seconds");
  if (p.durationMs > VIDEO_LIMITS.maxMs) out.push("Video is longer than 10 minutes");
  if (Math.max(p.width, p.height) > VIDEO_LIMITS.maxDim) out.push("Video resolution is too large");
  if (Math.min(p.width, p.height) < VIDEO_LIMITS.minDim) out.push("Video resolution is too small");
  return out;
}

export function needsNormalize(p: VideoProbe): boolean {
  return !(p.formatName.includes("mp4") && p.videoCodec === "h264" && p.pixFmt === "yuv420p" && (p.audioCodec === null || p.audioCodec === "aac") && p.rotation === 0);
}

/** Normalizes to H.264/AAC MP4 with faststart, preserving aspect ratio; ffmpeg auto-applies rotation. */
export async function normalizeVideo(input: string, output: string) {
  await run(
    "ffmpeg",
    ["-nostdin", "-y", "-v", "error", "-i", input, "-map", "0:v:0", "-map", "0:a:0?", "-c:v", "libx264", "-preset", "veryfast", "-crf", "21", "-pix_fmt", "yuv420p",
      "-vf", "scale=trunc(iw/2)*2:trunc(ih/2)*2", "-c:a", "aac", "-b:a", "128k", "-movflags", "+faststart", "-t", "600", output],
    { timeout: 15 * 60 * 1000, maxBuffer: 4 * 1024 * 1024 },
  );
}

/** Decodes a bounded sample of frames to catch corrupt files that ffprobe accepts. */
export async function decodeCheck(file: string) {
  await run("ffmpeg", ["-nostdin", "-v", "error", "-t", "5", "-i", file, "-f", "null", "-"], { timeout: 60000, maxBuffer: 1024 * 1024 });
}

export async function posterFrame(file: string, output: string) {
  await run("ffmpeg", ["-nostdin", "-y", "-v", "error", "-ss", "1", "-i", file, "-frames:v", "1", "-vf", "scale=640:-2", output], { timeout: 60000 });
}

/** Audio probe for owner-supplied licensed music: must contain an audio stream and no video stream. */
export async function probeAudio(file: string): Promise<{ durationMs: number; codec: string }> {
  const { stdout } = await run("ffprobe", ["-v", "error", "-print_format", "json", "-show_format", "-show_streams", file], { timeout: 30000, maxBuffer: 4 * 1024 * 1024 });
  const j = JSON.parse(stdout) as { format?: { duration?: string }; streams?: { codec_type: string; codec_name: string; disposition?: { attached_pic?: number } }[] };
  const a = j.streams?.find((s) => s.codec_type === "audio");
  if (!a) throw new Error("No audio stream found");
  if (j.streams?.some((s) => s.codec_type === "video" && !s.disposition?.attached_pic)) throw new Error("File contains video; upload it as a video instead");
  return { durationMs: Math.round(Number(j.format?.duration ?? 0) * 1000), codec: a.codec_name };
}
