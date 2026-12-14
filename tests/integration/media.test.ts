import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import { q, q1 } from "@/lib/db";
import { ingestUpload, processVideo } from "@/domain/assets";
import { resetDb, seedOwner, seedWorkspace } from "../helpers";

let owner: string, ws: string;
const dir = path.join(os.tmpdir(), `media-test-${process.pid}`);
beforeAll(() => {
  fs.mkdirSync(dir, { recursive: true });
  // A valid-but-non-H.264 MP4 (MPEG-4 Part 2) that needs normalization.
  execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc=size=640x360:rate=25", "-f", "lavfi", "-i", "sine=frequency=440", "-t", "4", "-c:v", "mpeg4", "-c:a", "aac", "-shortest", path.join(dir, "mpeg4.mp4")]);
  execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc=size=640x360:rate=25", "-t", "4", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-movflags", "+faststart", path.join(dir, "h264.mp4")]);
});
beforeEach(async () => {
  await resetDb();
  owner = await seedOwner();
  ws = await seedWorkspace(owner);
});

describe("image uploads (T14)", () => {
  it("accepts a real image, re-encodes it and strips metadata", async () => {
    const jpg = await sharp({ create: { width: 800, height: 1200, channels: 3, background: "#123456" } }).withMetadata({ exif: { IFD0: { Copyright: "secret-meta" } } }).jpeg().toBuffer();
    const a = await ingestUpload(ws, owner, { name: "../../cover.jpg", data: jpg }, true);
    expect(a).toMatchObject({ validation_status: "VALID", width: 800, height: 1200, mime: "image/jpeg", original_name: ".._.._cover.jpg" });
    const stored = fs.readFileSync(path.resolve(process.env.ASSET_ROOT!, a.storage_key));
    expect(stored.includes(Buffer.from("secret-meta"))).toBe(false);
  });
  it("rejects HTML disguised as an image", async () => {
    await expect(ingestUpload(ws, owner, { name: "x.png", data: Buffer.from("<html><script>alert(1)</script></html>") }, true)).rejects.toMatchObject({ code: "UNSUPPORTED_MEDIA" });
  });
  it("rejects a truncated/malformed image with valid magic bytes", async () => {
    const png = await sharp({ create: { width: 400, height: 400, channels: 3, background: "#fff" } }).png().toBuffer();
    await expect(ingestUpload(ws, owner, { name: "x.png", data: png.subarray(0, 40) }, true)).rejects.toMatchObject({ code: "MALFORMED_IMAGE" });
  });
  it("rejects oversized files before processing", async () => {
    const big = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(11 * 1024 * 1024)]);
    await expect(ingestUpload(ws, owner, { name: "x.png", data: big }, true)).rejects.toMatchObject({ code: "FILE_TOO_LARGE" });
  });
  it("assets cannot be attached across workspaces", async () => {
    const other = await seedWorkspace(owner, "Other");
    const png = await sharp({ create: { width: 400, height: 400, channels: 3, background: "#fff" } }).png().toBuffer();
    const a = await ingestUpload(other, owner, { name: "x.png", data: png }, true);
    const c = await q1<{ id: string }>(`INSERT INTO social_connections(workspace_id, provider, external_account_id, author_urn, status) VALUES ($1,'mock','s','urn:li:person:s','ACTIVE') RETURNING id`, [ws]);
    const p = await q1<{ id: string }>(`INSERT INTO posts(workspace_id, connection_id, status) VALUES ($1,$2,'DRAFT') RETURNING id`, [ws, c!.id]);
    await expect(q(`INSERT INTO post_revisions(post_id, workspace_id, revision_no, caption, media_asset_id, author_connection_id, author_urn, content_hash, source) VALUES ($1,$2,1,'x',$3,$4,'u','h','manual')`, [p!.id, ws, a.id, c!.id])).rejects.toThrow(/foreign key/);
  });
});

describe("video validation and normalization (T16)", () => {
  it("normalizes a non-H.264 MP4 to a playable H.264/AAC copy", async () => {
    const a = await ingestUpload(ws, owner, { name: "promo.mp4", data: fs.readFileSync(path.join(dir, "mpeg4.mp4")) }, true);
    expect(a.validation_status).toBe("PROCESSING");
    await processVideo(a.id);
    const out = await q1<{ storage_key: string; validation_status: string; mime: string; width: number; duration_ms: number }>(`SELECT * FROM assets WHERE source_asset_id=$1`, [a.id]);
    expect(out).toMatchObject({ validation_status: "VALID", mime: "video/mp4", width: 640 });
    expect(out!.duration_ms).toBeGreaterThan(3500);
    const probe = execFileSync("ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=codec_name,pix_fmt", "-of", "csv=p=0", path.resolve(process.env.ASSET_ROOT!, out!.storage_key)]).toString().trim();
    expect(probe).toBe("h264,yuv420p");
  }, 60000);
  it("accepts an already-compliant H.264 file without re-encoding", async () => {
    const a = await ingestUpload(ws, owner, { name: "ok.mp4", data: fs.readFileSync(path.join(dir, "h264.mp4")) }, true);
    await processVideo(a.id);
    expect((await q1<{ validation_status: string }>(`SELECT validation_status FROM assets WHERE id=$1`, [a.id]))!.validation_status).toBe("VALID");
    expect(await q(`SELECT 1 FROM assets WHERE source_asset_id=$1`, [a.id])).toHaveLength(0);
  }, 60000);
  it("marks a malformed MP4 invalid", async () => {
    const fake = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from("ftypisom"), Buffer.alloc(4), Buffer.from("garbage".repeat(200))]);
    const a = await ingestUpload(ws, owner, { name: "bad.mp4", data: fake }, true);
    expect(a.validation_status).toBe("INVALID");
    expect(a.validation_error).toMatch(/could not be read/);
  });
});
