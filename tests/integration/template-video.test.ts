import { beforeEach, describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import { q1 } from "@/lib/db";
import { processTemplateVideo, requestTemplateVideo } from "@/domain/assets";
import { renderTemplateVideo, sceneTiming, scenes } from "@/media/template-video";
import { assetPath } from "@/media/storage";
import { publishPost } from "@/domain/publish";
import { installMock, resetDb, seedConnection, seedOwner, seedScheduledPost, seedWorkspace } from "../helpers";

/** Mean and standard deviation of a frame's luminance, sampled with ffmpeg at time t. */
async function frameStats(file: string, t: number) {
  const png = execFileSync("ffmpeg", ["-v", "error", "-ss", String(t), "-i", file, "-frames:v", "1", "-f", "image2pipe", "-vcodec", "png", "-"]);
  const s = await sharp(png).greyscale().stats();
  return { mean: s.channels[0]!.mean, std: s.channels[0]!.stdev, png };
}

describe("scene timing", () => {
  it("always lands in the 15–30 s range for 3–5 scenes", () => {
    for (const n of [3, 4, 5]) {
      const t = sceneTiming(n);
      expect(t.totalSec).toBeGreaterThanOrEqual(15);
      expect(t.totalSec).toBeLessThanOrEqual(30);
    }
  });
  it("builds 3–5 scenes from approved inputs only", () => {
    expect(scenes({ brandName: "B", headline: "H", subheadline: "S" })).toHaveLength(3);
    expect(scenes({ brandName: "B", headline: "H", benefits: ["a", "b", "c", "d"] })).toHaveLength(5);
  });
});

describe("template video render (CPU FFmpeg)", () => {
  it("produces a playable H.264 1080x1080 video with distinct scenes and no blank frames", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tv-"));
    const cover = path.join(dir, "cover.png");
    await sharp({ create: { width: 600, height: 900, channels: 3, background: "#1F3B57" } }).png().toFile(cover);
    const out = path.join(dir, "v.mp4");
    const t = await renderTemplateVideo({ brandName: "Money Mechanics", headline: "Understand how money moves", subheadline: "A practical guide", benefits: ["Cash flow with worked examples", "Price services for profit"], cta: "Get the book", footerUrl: "https://example.com/b", coverPath: cover }, dir, out);
    const probe = JSON.parse(execFileSync("ffprobe", ["-v", "error", "-print_format", "json", "-show_streams", "-show_format", out]).toString());
    const v = probe.streams.find((x: { codec_type: string }) => x.codec_type === "video");
    expect([v.codec_name, v.pix_fmt, v.width, v.height]).toEqual(["h264", "yuv420p", 1080, 1080]);
    expect(probe.streams.some((x: { codec_type: string }) => x.codec_type === "audio")).toBe(false);
    expect(Math.abs(Number(probe.format.duration) - t.totalSec)).toBeLessThan(0.3);
    // opening, each transition midpoint, midpoint of video, end
    const times = [0.3, ...t.transitions.map((x) => x + t.fadeSec / 2), t.totalSec / 2, t.totalSec - 0.2];
    const frames = await Promise.all(times.map((x) => frameStats(out, x)));
    for (const f of frames) expect(f.std, "frame is not blank/uniform").toBeGreaterThan(8);
    // Scenes differ from each other (sampled mid-scene)
    const mids = await Promise.all(Array.from({ length: t.count }, (_, k) => frameStats(out, k * (t.sceneSec - t.fadeSec) + t.sceneSec / 2)));
    const bufs = mids.map((m) => m.png.toString("base64"));
    expect(new Set(bufs).size).toBe(t.count);
    fs.rmSync(dir, { recursive: true, force: true });
  }, 120000);
});

describe("render job → asset → publish as video", () => {
  beforeEach(async () => { await resetDb(); });
  it("renders via the worker task and publishes through the video path (mock provider)", async () => {
    const mock = installMock();
    const owner = await seedOwner();
    const ws = await seedWorkspace(owner);
    const a = await requestTemplateVideo(ws, owner, { productId: null, headline: "Separate your accounts", subheadline: "It shows your real margin", benefits: ["Clear numbers"], cta: "Learn more" });
    await processTemplateVideo({ assetId: a.id, productId: null, headline: "Separate your accounts", subheadline: "It shows your real margin", benefits: ["Clear numbers"], cta: "Learn more" });
    const row = (await q1<{ validation_status: string; duration_ms: number; storage_key: string; width: number }>(`SELECT * FROM assets WHERE id=$1`, [a.id]))!;
    expect(row.validation_status).toBe("VALID");
    expect(row.width).toBe(1080);
    expect(row.duration_ms).toBeGreaterThanOrEqual(15000);
    expect(fs.existsSync(assetPath(row.storage_key))).toBe(true);
    const conn = await seedConnection(ws);
    const { postId, revisionId } = await seedScheduledPost(ws, conn, { mediaAssetId: a.id });
    expect((await publishPost({ postId, revisionId }, { mediaPollDelayMs: 1 })).outcome).toBe("accepted");
    expect(mock.calls.publish[0]!.media?.kind).toBe("video");
  }, 120000);
  it("rejects copy that cannot fit, instead of clipping", async () => {
    const owner = await seedOwner();
    const ws = await seedWorkspace(owner);
    const long = "word ".repeat(150);
    const a = await requestTemplateVideo(ws, owner, { productId: null, headline: long });
    await processTemplateVideo({ assetId: a.id, productId: null, headline: long });
    const row = (await q1<{ validation_status: string; validation_error: string }>(`SELECT * FROM assets WHERE id=$1`, [a.id]))!;
    expect(row.validation_status).toBe("INVALID");
    expect(row.validation_error).toMatch(/too long/);
  }, 60000);
});
