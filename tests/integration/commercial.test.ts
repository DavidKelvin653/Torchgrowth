import { beforeEach, describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { q, q1 } from "@/lib/db";
import { ingestUpload } from "@/domain/assets";
import { getProject, processCommercialRender, requestRender, saveProject, timelineFromTemplate } from "@/domain/commercial";
import { timing, toSrt, Timeline } from "@/media/commercial";
import { probeVideo } from "@/media/video";
import { assetPath } from "@/media/storage";
import { resetDb, seedImageAsset, seedOwner, seedProduct, seedWorkspace } from "../helpers";

// Real FFmpeg/Sharp renders (CPU), small and short.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cs-"));
let owner: string, ws: string;
beforeEach(async () => {
  await resetDb();
  owner = await seedOwner();
  ws = await seedWorkspace(owner);
});

async function audioAsset(workspaceId: string) {
  const f = path.join(dir, "tone.wav");
  execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "sine=frequency=440:duration=4", "-ac", "2", "-ar", "48000", f]);
  const a = await ingestUpload(workspaceId, owner, { name: "music.wav", data: fs.readFileSync(f) }, true);
  await q(`UPDATE assets SET validation_status='VALID' WHERE id=$1`, [a.id]);
  return a.id;
}

const tl = (over: Record<string, unknown> = {}) => ({
  preset: "square",
  scenes: [
    { id: "s0", durationMs: 1200, background: { type: "color", color: "#0B0D10" }, layers: [{ id: "t1", type: "text", text: "Cash flow first", style: "headline", position: "center", animation: "fade" }], subtitle: "Cash flow first", transition: "cut" },
    { id: "s1", durationMs: 1200, background: { type: "color", color: "#14171C" }, layers: [{ id: "t1", type: "text", text: "Learn more", style: "cta", position: "center", animation: "slide_up" }], subtitle: "Learn more", transition: "fade" },
  ],
  ...over,
});

describe("timeline rules", () => {
  it("validates scenes, limits, voice consent; computes timing and SRT", () => {
    const t = Timeline.parse(tl());
    expect(timing(t)).toEqual({ starts: [0, 0.7], totalSec: 1.9 });
    expect(toSrt(t)).toBe("1\n00:00:00,000 --> 00:00:00,950\nCash flow first\n\n2\n00:00:00,950 --> 00:00:01,900\nLearn more\n");
    expect(() => Timeline.parse(tl({ audio: { voiceoverAssetId: "11111111-1111-4111-8111-111111111111" } }))).toThrow(/consent/);
    expect(() => Timeline.parse(tl({ scenes: Array.from({ length: 10 }, (_, i) => ({ id: `s${i}`, durationMs: 20000, background: { type: "color", color: "#000000" } })) }))).toThrow(/3 minutes/);
    expect(() => Timeline.parse(tl({ scenes: [{ id: "a", durationMs: 1000, background: { type: "color", color: "#000000" }, layers: [{ id: "x", type: "text", text: "hi", style: "body", position: "top", startMs: 1500 }] }] }))).toThrow(/after its scene ends/);
  });
});

describe("templates never invent content", () => {
  it("product showcase uses only approved facts; app demo requires the owner's own recordings", async () => {
    const product = await seedProduct(ws, { facts: ["Explains cash flow with worked examples", "Includes a monthly money routine"] });
    const t = await timelineFromTemplate(ws, { template: "product_showcase", productId: product, preset: "vertical" });
    const texts = t.timeline.scenes.flatMap((s) => s.layers.filter((l) => l.type === "text").map((l) => (l as { text: string }).text));
    expect(texts).toEqual(["Money Mechanics", "Explains cash flow with worked examples", "Includes a monthly money routine", "Learn more"]);
    await expect(timelineFromTemplate(ws, { template: "product_showcase" })).rejects.toMatchObject({ code: "PRODUCT_REQUIRED" });
    await expect(timelineFromTemplate(ws, { template: "app_demo", headline: "Our app" })).rejects.toMatchObject({ code: "RECORDING_REQUIRED" });
  });
});

describe("brand isolation and rights", () => {
  it("refuses media from another brand or with unconfirmed rights", async () => {
    const other = await seedWorkspace(owner, "Other brand");
    const foreign = await seedImageAsset(other);
    const bg = (assetId: string) => tl({ scenes: [{ id: "s0", durationMs: 1000, background: { type: "image", assetId } }] });
    await expect(saveProject(ws, "test", { name: "x", timeline: bg(foreign) })).rejects.toMatchObject({ code: "COMMERCIAL_ASSET_INVALID" });
    const mine = await seedImageAsset(ws);
    await q(`UPDATE assets SET rights_confirmed=false WHERE id=$1`, [mine]);
    await expect(saveProject(ws, "test", { name: "x", timeline: bg(mine) })).rejects.toMatchObject({ code: "ASSET_RIGHTS_UNCONFIRMED" });
  });
});

describe("rendering (real FFmpeg)", () => {
  it("renders scenes with animated text, an image layer, transitions, burned subtitles and music; SRT stored", async () => {
    const img = await seedImageAsset(ws, 600, 600);
    const music = await audioAsset(ws);
    const t = tl({ audio: { musicAssetId: music, musicVolume: 0.5 } });
    (t.scenes as { layers: unknown[] }[])[0]!.layers.push({ id: "pic", type: "image", assetId: img, position: "top", widthPct: 30, animation: "fade" });
    const { id } = await saveProject(ws, "test", { name: "Test ad", timeline: t });
    const { renderId, assetId } = await requestRender(ws, "test", id);
    expect(await q1(`SELECT task_identifier FROM graphile_worker.jobs WHERE key=$1`, [`commercial:${renderId}`])).toEqual({ task_identifier: "render_commercial" });
    await processCommercialRender(renderId);
    const a = await q1<{ validation_status: string; width: number; height: number; duration_ms: number; storage_key: string }>(`SELECT validation_status, width, height, duration_ms, storage_key FROM assets WHERE id=$1`, [assetId]);
    expect(a).toMatchObject({ validation_status: "VALID", width: 1080, height: 1080 });
    expect(a!.duration_ms).toBeGreaterThanOrEqual(1800);
    expect(a!.duration_ms).toBeLessThanOrEqual(2100);
    expect((await probeVideo(assetPath(a!.storage_key))).audioCodec).toBe("aac");
    const { renders } = await getProject(ws, id);
    expect(renders[0]).toMatchObject({ status: "done", srt: expect.stringContaining("Cash flow first") });
  }, 120000);
  it("renders a translated version and another preset; reports text that cannot fit instead of cutting it", async () => {
    const t = tl({ translations: { fr: { "s0.t1": "La trésorerie d'abord", "s0.subtitle": "La trésorerie d'abord" } } });
    const { id } = await saveProject(ws, "test", { name: "FR", timeline: t });
    const r = await requestRender(ws, "test", id, { language: "fr", preset: "vertical" });
    await processCommercialRender(r.renderId);
    expect(await q1(`SELECT width, height FROM assets WHERE id=$1`, [r.assetId])).toEqual({ width: 1080, height: 1920 });
    expect((await q1<{ srt: string }>(`SELECT srt FROM commercial_renders WHERE id=$1`, [r.renderId]))!.srt).toContain("La trésorerie d'abord");
    await expect(requestRender(ws, "test", id, { language: "de" })).rejects.toMatchObject({ code: "NO_TRANSLATION" });
    const long = tl({ scenes: [{ id: "s0", durationMs: 1000, background: { type: "color", color: "#000000" }, layers: [{ id: "t1", type: "text", text: "word ".repeat(40).trim(), style: "cta", position: "center" }] }] });
    const p2 = await saveProject(ws, "test", { name: "Long", timeline: long });
    const r2 = await requestRender(ws, "test", p2.id);
    await processCommercialRender(r2.renderId);
    expect(await q1(`SELECT status, error FROM commercial_renders WHERE id=$1`, [r2.renderId])).toMatchObject({ status: "failed", error: expect.stringMatching(/too long to fit/) });
  }, 180000);
});

describe("Creative agent tools", () => {
  it("creates an explainer project and queues a render through the Guardian; other agents are refused", async () => {
    const { executeTool } = await import("@/agents/guardian");
    const ctx = { workspaceId: ws, tz: "UTC", userId: owner, agent: "creative" };
    const c = await executeTool(ctx, "create_commercial", { template: "explainer", preset: "square", headline: "Close books faster", points: ["Connect your bank"] });
    expect(c.status).toBe("ok");
    if (c.status !== "ok") throw new Error("create failed");
    const projectId = (c.result as { data: { projectId: string } }).data.projectId;
    expect((await getProject(ws, projectId)).project.created_by).toBe("agent:creative");
    const r = await executeTool(ctx, "render_commercial", { projectId });
    expect(r.status).toBe("ok");
    expect((await q1<{ n: number }>(`SELECT count(*)::int n FROM commercial_renders WHERE project_id=$1 AND status='queued'`, [projectId]))!.n).toBe(1);
    expect((await executeTool({ ...ctx, agent: "scout" }, "create_commercial", { template: "explainer", headline: "x", points: ["y"] })).status).toBe("denied");
  });
});
