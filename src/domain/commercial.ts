import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { q, q1, tx } from "@/lib/db";
import { sha256Hex } from "@/lib/crypto";
import { audit } from "@/lib/audit";
import { AppError, notFound } from "@/lib/errors";
import { assetPath, newStorageKey, tmpDir, writeAsset } from "@/media/storage";
import { decodeCheck, probeVideo } from "@/media/video";
import { TextOverflowError } from "@/media/graphics";
import { mediaError } from "@/media/video";
import { COMMERCIAL_VERSION, PRESETS, Timeline, renderCommercial, type MediaResolver, type Preset, type TimelineT } from "@/media/commercial";
import { enqueue } from "./queue";
import { loadBrand, loadProductFacts } from "./content";

/**
 * Commercial Studio projects. Every media reference must be a valid, rights-confirmed asset of the SAME brand
 * (workspace); renders run on the worker and produce a rendered_video asset plus SRT subtitles.
 */
export type ProjectRow = { id: string; workspace_id: string; name: string; template: string | null; timeline: TimelineT; version: number; created_by: string; created_at: Date; updated_at: Date };

const KIND: Record<"image" | "video" | "audio", string[]> = { image: ["image", "rendered_image"], video: ["video", "rendered_video"], audio: ["audio"] };

/** Every asset the timeline references, checked against the workspace (brand isolation) and rights. */
export async function checkTimelineAssets(workspaceId: string, t: TimelineT) {
  const refs: { id: string; kind: "image" | "video" | "audio"; where: string }[] = [];
  for (const s of t.scenes) {
    if (s.background.type !== "color") refs.push({ id: s.background.assetId, kind: s.background.type, where: `scene ${s.id} background` });
    for (const l of s.layers) if (l.type === "image") refs.push({ id: l.assetId, kind: "image", where: `scene ${s.id} image ${l.id}` });
  }
  if (t.audio.musicAssetId) refs.push({ id: t.audio.musicAssetId, kind: "audio", where: "music" });
  if (t.audio.voiceoverAssetId) refs.push({ id: t.audio.voiceoverAssetId, kind: "audio", where: "voiceover" });
  for (const r of refs) {
    const a = await q1<{ kind: string; rights_confirmed: boolean; validation_status: string }>(`SELECT kind, rights_confirmed, validation_status FROM assets WHERE workspace_id=$1 AND id=$2 AND deleted_at IS NULL`, [workspaceId, r.id]);
    if (!a || !KIND[r.kind].includes(a.kind)) throw new AppError("COMMERCIAL_ASSET_INVALID", `The ${r.where} must be ${r.kind === "audio" ? "an audio track" : `an ${r.kind}`} from this brand's library`, 422);
    if (a.validation_status !== "VALID") throw new AppError("COMMERCIAL_ASSET_INVALID", `The ${r.where} is not ready yet`, 422);
    if (!a.rights_confirmed) throw new AppError("ASSET_RIGHTS_UNCONFIRMED", `Confirm you own or licensed the ${r.where} before using it`, 422);
  }
}

export async function listProjects(workspaceId: string) {
  return q<ProjectRow & { renders: number }>(`SELECT p.*, (SELECT count(*)::int FROM commercial_renders r WHERE r.project_id=p.id) renders FROM commercial_projects p WHERE workspace_id=$1 ORDER BY updated_at DESC LIMIT 100`, [workspaceId]);
}

export async function getProject(workspaceId: string, id: string) {
  const p = await q1<ProjectRow>(`SELECT * FROM commercial_projects WHERE workspace_id=$1 AND id=$2`, [workspaceId, id]);
  if (!p) throw notFound("Commercial project");
  const renders = await q<{ id: string; language: string | null; preset: string; status: string; error: string | null; asset_id: string; project_version: number; created_at: Date; srt: string | null }>(
    `SELECT r.id, r.language, r.preset, r.status, r.error, r.asset_id, r.project_version, r.created_at, r.srt FROM commercial_renders r WHERE r.project_id=$1 ORDER BY r.created_at DESC LIMIT 30`, [id]);
  return { project: p, renders };
}

export async function saveProject(workspaceId: string, actor: string, raw: { name: string; timeline: unknown; template?: string | null }, id?: string) {
  const name = z.string().trim().min(1).max(120).parse(raw.name);
  const t = Timeline.parse(raw.timeline);
  await checkTimelineAssets(workspaceId, t);
  const row = id
    ? await q1<{ id: string }>(`UPDATE commercial_projects SET name=$3, timeline=$4, version=version+1, updated_at=now() WHERE workspace_id=$1 AND id=$2 RETURNING id`, [workspaceId, id, name, JSON.stringify(t)])
    : await q1<{ id: string }>(`INSERT INTO commercial_projects(workspace_id, name, template, timeline, created_by) VALUES ($1,$2,$3,$4,$5) RETURNING id`, [workspaceId, name, raw.template ?? null, JSON.stringify(t), actor]);
  if (!row) throw notFound("Commercial project");
  await audit({ workspaceId, actor, action: id ? "commercial.update" : "commercial.create", entityType: "commercial_project", entityId: row.id });
  return { id: row.id };
}

export async function deleteProject(workspaceId: string, actor: string, id: string) {
  const r = await q1(`DELETE FROM commercial_projects WHERE workspace_id=$1 AND id=$2 RETURNING id`, [workspaceId, id]);
  if (!r) throw notFound("Commercial project");
  await audit({ workspaceId, actor, action: "commercial.delete", entityType: "commercial_project", entityId: id });
}

/** Queues a render for one language (null = original text) and an optional preset override. */
export async function requestRender(workspaceId: string, actor: string, projectId: string, opts: { language?: string | null; preset?: Preset } = {}) {
  const { project } = await getProject(workspaceId, projectId);
  const t = Timeline.parse(project.timeline);
  const lang = opts.language ?? null;
  if (lang && !t.translations[lang]) throw new AppError("NO_TRANSLATION", `Add ${lang} text before rendering that language`, 422);
  await checkTimelineAssets(workspaceId, t);
  const queued = await q1<{ n: number }>(`SELECT count(*)::int n FROM commercial_renders WHERE workspace_id=$1 AND status='queued'`, [workspaceId]);
  if ((queued?.n ?? 0) >= 3) throw new AppError("RENDER_QUEUE_FULL", "Three renders are already in progress for this brand; wait for one to finish", 429);
  const preset = opts.preset ?? t.preset;
  return tx(async (c) => {
    const a = await q1<{ id: string }>(
      `INSERT INTO assets(workspace_id, kind, storage_key, original_name, sha256, mime, byte_size, validation_status, rights_confirmed, template_id, template_version)
       VALUES ($1,'rendered_video',$2,$3,'pending','video/mp4',0,'PROCESSING',true,'commercial',$4) RETURNING id`,
      [workspaceId, newStorageKey("mp4"), `${project.name.slice(0, 60)}${lang ? ` (${lang})` : ""} · ${preset}.mp4`, COMMERCIAL_VERSION], c);
    const r = await q1<{ id: string }>(`INSERT INTO commercial_renders(project_id, workspace_id, project_version, language, preset, asset_id) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
      [projectId, workspaceId, project.version, lang, preset, a!.id], c);
    await enqueue(c, "render_commercial", { renderId: r!.id }, { jobKey: `commercial:${r!.id}`, maxAttempts: 1 });
    await audit({ workspaceId, actor, action: "commercial.render", entityType: "commercial_project", entityId: projectId, metadata: { renderId: r!.id, lang, preset } }, c);
    return { renderId: r!.id, assetId: a!.id };
  });
}

/** Worker job. Never leaves a render "queued": success → asset VALID + SRT; failure → asset INVALID + reason. */
export async function processCommercialRender(renderId: string) {
  const r = await q1<{ id: string; project_id: string; workspace_id: string; language: string | null; preset: Preset; asset_id: string; project_version: number }>(`SELECT * FROM commercial_renders WHERE id=$1 AND status='queued'`, [renderId]);
  if (!r) return;
  const dir = await tmpDir();
  try {
    const p = await q1<ProjectRow>(`SELECT * FROM commercial_projects WHERE id=$1`, [r.project_id]);
    if (!p) throw new Error("Project deleted");
    const t = { ...Timeline.parse(p.timeline), preset: r.preset };
    await checkTimelineAssets(r.workspace_id, t);
    const brand = await loadBrand(r.workspace_id);
    const ws = await q1<{ brand_settings: { secondaryColor?: string; logoAssetId?: string } }>(`SELECT brand_settings FROM workspaces WHERE id=$1`, [r.workspace_id]);
    const logo = ws?.brand_settings.logoAssetId ? await q1<{ storage_key: string }>(`SELECT storage_key FROM assets WHERE workspace_id=$1 AND id=$2 AND kind IN ('image','rendered_image') AND deleted_at IS NULL AND rights_confirmed`, [r.workspace_id, ws.brand_settings.logoAssetId]) : null;
    const resolve: MediaResolver = async (assetId) => {
      const a = await q1<{ storage_key: string }>(`SELECT storage_key FROM assets WHERE workspace_id=$1 AND id=$2 AND deleted_at IS NULL AND rights_confirmed`, [r.workspace_id, assetId]);
      if (!a) throw new Error("A media file is no longer available");
      return assetPath(a.storage_key);
    };
    const out = path.join(dir, "commercial.mp4");
    const res = await renderCommercial({ timeline: t, lang: r.language, brand: { accentColor: brand.accentColor ?? "#FF6A27", secondaryColor: ws?.brand_settings.secondaryColor, logoPath: logo ? assetPath(logo.storage_key) : null }, resolve, workDir: dir, outFile: out });
    await decodeCheck(out);
    const probe = await probeVideo(out);
    const data = await fs.promises.readFile(out);
    const asset = await q1<{ storage_key: string }>(`SELECT storage_key FROM assets WHERE id=$1`, [r.asset_id]);
    await writeAsset(asset!.storage_key, data);
    await q(`UPDATE assets SET validation_status='VALID', validation_error=NULL, sha256=$2, byte_size=$3, width=$4, height=$5, duration_ms=$6 WHERE id=$1`, [r.asset_id, sha256Hex(data), data.length, probe.width, probe.height, probe.durationMs]);
    await q(`UPDATE commercial_renders SET status='done', srt=$2, finished_at=now() WHERE id=$1`, [r.id, res.srt || null]);
  } catch (e) {
    const msg = e instanceof TextOverflowError ? e.message : `Render failed: ${mediaError(e)}`.slice(0, 400);
    await q(`UPDATE assets SET validation_status='INVALID', validation_error=$2 WHERE id=$1`, [r.asset_id, msg]);
    await q(`UPDATE commercial_renders SET status='failed', error=$2, finished_at=now() WHERE id=$1`, [r.id, msg]);
  } finally {
    await fs.promises.rm(dir, { recursive: true, force: true });
  }
}

// ---- Reusable templates. Text comes only from approved product facts or the owner's own input. ----------------
export const TEMPLATES = {
  product_showcase: "Product showcase (from approved product facts)",
  explainer: "Explainer (problem → steps → call to action)",
  announcement: "Announcement / teaser",
  app_demo: "App or product demo (your own screen recordings)",
} as const;

export const TemplateInput = z.object({
  template: z.enum(Object.keys(TEMPLATES) as [keyof typeof TEMPLATES, ...(keyof typeof TEMPLATES)[]]),
  preset: z.enum(["vertical", "square", "portrait", "landscape"]).default("vertical"),
  productId: z.string().uuid().nullable().default(null),
  headline: z.string().trim().min(1).max(120).optional(),
  points: z.array(z.string().trim().min(1).max(140)).max(5).default([]),
  cta: z.string().trim().max(40).optional(),
  recordingAssetIds: z.array(z.string().uuid()).max(5).default([]),
}).strict();

export async function timelineFromTemplate(workspaceId: string, raw: unknown): Promise<{ name: string; timeline: TimelineT }> {
  const i = TemplateInput.parse(raw);
  const brand = await loadBrand(workspaceId);
  const accent = brand.accentColor ?? "#FF6A27";
  const dark = "#0B0D10";
  const product = i.productId ? await loadProductFacts(workspaceId, i.productId) : null;
  const cta = i.cta || brand.defaultCta || "Learn more";
  const sceneOf = (k: number, text: string, style: "headline" | "body", extra: Partial<TimelineT["scenes"][number]> = {}): TimelineT["scenes"][number] => ({
    id: `s${k}`, durationMs: 3500, background: { type: "color", color: k % 2 ? "#14171C" : dark }, transition: k ? "fade" : "cut", showLogo: k === 0,
    layers: [{ id: "t1", type: "text", text, style, position: "center", animation: k ? "slide_up" : "fade", startMs: 0 }], subtitle: text, ...extra,
  });
  const close = (k: number): TimelineT["scenes"][number] => ({ id: `s${k}`, durationMs: 3500, background: { type: "color", color: dark }, transition: "fade", showLogo: true,
    layers: [{ id: "t1", type: "text", text: cta, style: "cta", position: "center", animation: "fade", startMs: 0, color: dark }], subtitle: cta });
  let scenes: TimelineT["scenes"];
  if (i.template === "product_showcase") {
    if (!product) throw new AppError("PRODUCT_REQUIRED", "Choose a product: the showcase uses only its approved facts", 422);
    if (!product.approvedFacts.length) throw new AppError("NO_FACTS", "Add approved facts to this product first", 422);
    const cover = await q1<{ cover_asset_id: string | null }>(`SELECT cover_asset_id FROM products WHERE workspace_id=$1 AND id=$2`, [workspaceId, i.productId]);
    scenes = [
      sceneOf(0, product.name, "headline", cover?.cover_asset_id ? { layers: [{ id: "cover", type: "image", assetId: cover.cover_asset_id, position: "center", widthPct: 60, animation: "fade", startMs: 0 }, { id: "t1", type: "text", text: product.name, style: "headline", position: "top", animation: "fade", startMs: 300 }] } : {}),
      ...product.approvedFacts.slice(0, 4).map((f, k) => sceneOf(k + 1, f, "body")),
    ];
  } else if (i.template === "explainer") {
    if (!i.headline || i.points.length < 1) throw new AppError("TEMPLATE_INPUT", "An explainer needs a headline (the problem) and at least one step", 422);
    scenes = [sceneOf(0, i.headline, "headline"), ...i.points.map((p, k) => sceneOf(k + 1, `${k + 1}. ${p}`, "body"))];
  } else if (i.template === "announcement") {
    if (!i.headline) throw new AppError("TEMPLATE_INPUT", "An announcement needs a headline", 422);
    scenes = [sceneOf(0, i.headline, "headline", { background: { type: "color", color: accent }, layers: [{ id: "t1", type: "text", text: i.headline, style: "headline", position: "center", animation: "fade", startMs: 0, color: dark }] }),
      ...i.points.map((p, k) => sceneOf(k + 1, p, "body"))];
  } else {
    if (!i.recordingAssetIds.length) throw new AppError("RECORDING_REQUIRED", "An app demo uses your own screen recordings: choose at least one video. Torch never fabricates a demo.", 422);
    scenes = [sceneOf(0, i.headline ?? product?.name ?? brand.brandName, "headline"),
      ...i.recordingAssetIds.map((rid, k) => ({ id: `s${k + 1}`, durationMs: 6000, background: { type: "video" as const, assetId: rid, startMs: 0 }, transition: "fade" as const, showLogo: false,
        layers: i.points[k] ? [{ id: "t1", type: "text" as const, text: i.points[k]!, style: "caption" as const, position: "bottom" as const, animation: "fade" as const, startMs: 300 }] : [], subtitle: i.points[k] }))];
  }
  scenes.push(close(scenes.length));
  const timeline = Timeline.parse({ preset: i.preset, scenes, audio: {}, subtitles: { burnIn: false }, translations: {} });
  await checkTimelineAssets(workspaceId, timeline);
  return { name: `${TEMPLATES[i.template].split(" (")[0]}: ${(i.headline ?? product?.name ?? brand.brandName).slice(0, 60)}`, timeline };
}

export const presetLabel = (p: string) => PRESETS[p as Preset]?.label ?? p;
