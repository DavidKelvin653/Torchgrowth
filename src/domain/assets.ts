import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { q, q1, type Queryable, pool } from "@/lib/db";
import { env } from "@/lib/env";
import { AppError, notFound } from "@/lib/errors";
import { sha256Hex } from "@/lib/crypto";
import { audit } from "@/lib/audit";
import { sniff } from "@/media/sniff";
import { assetPath, newStorageKey, sanitizeFilename, tmpDir, writeAsset } from "@/media/storage";
import { decodeCheck, mediaError, needsNormalize, normalizeVideo, probeAudio, probeVideo, videoProblems } from "@/media/video";
import { enqueue } from "./queue";

export type AssetRow = {
  id: string;
  workspace_id: string;
  kind: "image" | "video" | "rendered_image" | "rendered_video";
  storage_key: string;
  original_name: string | null;
  sha256: string;
  mime: string;
  width: number | null;
  height: number | null;
  duration_ms: number | null;
  byte_size: string;
  validation_status: "PENDING" | "VALID" | "INVALID" | "PROCESSING";
  validation_error: string | null;
  rights_confirmed: boolean;
  template_id: string | null;
  created_at: Date;
};

const MAX_PIXELS = 36_000_000;

/** Validates and stores an upload. Images are decoded and re-encoded (strips metadata/payloads). */
export async function ingestUpload(workspaceId: string, userId: string, file: { name: string; data: Buffer }, rightsConfirmed: boolean): Promise<AssetRow> {
  const e = env();
  const s = sniff(file.data);
  if (!s) throw new AppError("UNSUPPORTED_MEDIA", "Unsupported file type. Upload PNG, JPEG, WebP or MP4/MOV.", 415);
  if (s.kind === "audio" && file.data.length > 20 * 1024 * 1024) throw new AppError("FILE_TOO_LARGE", "Audio files must be under 20 MB", 413);
  if (s.kind === "image" && file.data.length > e.MAX_IMAGE_BYTES) throw new AppError("FILE_TOO_LARGE", `Images must be under ${Math.round(e.MAX_IMAGE_BYTES / 1048576)} MB`, 413);
  if (s.kind === "video" && file.data.length > e.MAX_VIDEO_BYTES) throw new AppError("FILE_TOO_LARGE", `Videos must be under ${Math.round(e.MAX_VIDEO_BYTES / 1048576)} MB`, 413);
  const { assertCanStore } = await import("./hosting");
  await assertCanStore(workspaceId, file.data.length);
  const name = sanitizeFilename(file.name);

  if (s.kind === "image") {
    let meta: Awaited<ReturnType<ReturnType<typeof sharp>["metadata"]>>;
    try {
      meta = await sharp(file.data, { limitInputPixels: MAX_PIXELS }).metadata();
    } catch {
      throw new AppError("MALFORMED_IMAGE", "The image could not be decoded", 422);
    }
    if (!meta.width || !meta.height || meta.width < 200 || meta.height < 200) throw new AppError("IMAGE_TOO_SMALL", "Images must be at least 200×200 pixels", 422);
    // Re-encode: applies EXIF rotation, strips metadata and any trailing data.
    const out = s.mime === "image/png"
      ? await sharp(file.data, { limitInputPixels: MAX_PIXELS }).rotate().png().toBuffer({ resolveWithObject: true })
      : await sharp(file.data, { limitInputPixels: MAX_PIXELS }).rotate().jpeg({ quality: 90, mozjpeg: true }).toBuffer({ resolveWithObject: true });
    const ext = s.mime === "image/png" ? "png" : "jpg";
    const key = newStorageKey(ext);
    await writeAsset(key, out.data);
    const row = await q1<AssetRow>(
      `INSERT INTO assets(workspace_id, kind, storage_key, original_name, sha256, mime, width, height, byte_size, validation_status, rights_confirmed)
       VALUES ($1,'image',$2,$3,$4,$5,$6,$7,$8,'VALID',$9) RETURNING *`,
      [workspaceId, key, name, sha256Hex(out.data), ext === "png" ? "image/png" : "image/jpeg", out.info.width, out.info.height, out.data.length, rightsConfirmed],
    );
    await audit({ workspaceId, actor: `user:${userId}`, action: "asset.upload", entityType: "asset", entityId: row!.id, metadata: { kind: "image", bytes: out.data.length } });
    return row!;
  }

  if (s.kind === "audio") {
    if (!rightsConfirmed) throw new AppError("ASSET_RIGHTS_UNCONFIRMED", "Confirm you own or license this audio before uploading it", 422);
    const key = newStorageKey(s.ext);
    await writeAsset(key, file.data);
    let duration: number;
    try {
      const p = await probeAudio(assetPath(key));
      if (p.durationMs < 1000 || p.durationMs > 10 * 60 * 1000) throw new Error("Audio must be between 1 second and 10 minutes");
      duration = p.durationMs;
    } catch (err) {
      await fs.promises.rm(assetPath(key), { force: true });
      throw new AppError("MALFORMED_AUDIO", (err as Error).message.includes("between") ? (err as Error).message : "The audio file could not be read", 422);
    }
    const row = await q1<AssetRow>(
      `INSERT INTO assets(workspace_id, kind, storage_key, original_name, sha256, mime, duration_ms, byte_size, validation_status, rights_confirmed)
       VALUES ($1,'audio',$2,$3,$4,$5,$6,$7,'VALID',true) RETURNING *`,
      [workspaceId, key, name, sha256Hex(file.data), s.mime, duration, file.data.length],
    );
    await audit({ workspaceId, actor: `user:${userId}`, action: "asset.upload", entityType: "asset", entityId: row!.id, metadata: { kind: "audio" } });
    return row!;
  }

  // Video: store original privately, probe now, normalize in the worker if needed.
  const key = newStorageKey(s.ext);
  await writeAsset(key, file.data);
  let row = (await q1<AssetRow>(
    `INSERT INTO assets(workspace_id, kind, storage_key, original_name, sha256, mime, byte_size, validation_status, rights_confirmed)
     VALUES ($1,'video',$2,$3,$4,$5,$6,'PROCESSING',$7) RETURNING *`,
    [workspaceId, key, name, sha256Hex(file.data), s.mime, file.data.length, rightsConfirmed],
  ))!;
  try {
    const p = await probeVideo(assetPath(key));
    const problems = videoProblems(p);
    if (problems.length) {
      row = (await q1<AssetRow>(`UPDATE assets SET validation_status='INVALID', validation_error=$2, width=$3, height=$4, duration_ms=$5 WHERE id=$1 RETURNING *`, [row.id, problems.join("; "), p.width, p.height, p.durationMs]))!;
    } else {
      row = (await q1<AssetRow>(`UPDATE assets SET width=$2, height=$3, duration_ms=$4 WHERE id=$1 RETURNING *`, [row.id, p.width, p.height, p.durationMs]))!;
      await enqueue(pool(), "process_video", { assetId: row.id }, { jobKey: `video:${row.id}`, maxAttempts: 2 });
    }
  } catch {
    row = (await q1<AssetRow>(`UPDATE assets SET validation_status='INVALID', validation_error='Video could not be read (corrupt or unsupported)' WHERE id=$1 RETURNING *`, [row.id]))!;
  }
  await audit({ workspaceId, actor: `user:${userId}`, action: "asset.upload", entityType: "asset", entityId: row.id, metadata: { kind: "video", bytes: file.data.length } });
  return row;
}

/** Worker task: decode-check and normalize to the supported MP4 profile when necessary. */
export async function processVideo(assetId: string) {
  const a = await q1<AssetRow>(`SELECT * FROM assets WHERE id=$1`, [assetId]);
  if (!a || a.validation_status !== "PROCESSING") return;
  const src = assetPath(a.storage_key);
  const dir = await tmpDir();
  try {
    await decodeCheck(src);
    const p = await probeVideo(src);
    if (!needsNormalize(p)) {
      await q(`UPDATE assets SET validation_status='VALID', validation_error=NULL WHERE id=$1`, [assetId]);
      return;
    }
    const out = path.join(dir, "out.mp4");
    await normalizeVideo(src, out);
    const p2 = await probeVideo(out);
    if (needsNormalize(p2) || videoProblems(p2).length) throw new Error("Normalized output did not meet the target profile");
    const data = await fs.promises.readFile(out);
    if (data.length > env().MAX_VIDEO_BYTES) throw new Error("Normalized video exceeds size limit");
    const key = newStorageKey("mp4");
    await writeAsset(key, data);
    await q(
      `INSERT INTO assets(workspace_id, kind, storage_key, original_name, sha256, mime, width, height, duration_ms, byte_size, validation_status, rights_confirmed, source_asset_id)
       VALUES ($1,'video',$2,$3,$4,'video/mp4',$5,$6,$7,$8,'VALID',$9,$10)`,
      [a.workspace_id, key, (a.original_name ?? "video") + " (normalized)", sha256Hex(data), p2.width, p2.height, p2.durationMs, data.length, a.rights_confirmed, a.id],
    );
    await q(`UPDATE assets SET validation_status='INVALID', validation_error='Superseded by normalized copy (see next item)' WHERE id=$1`, [assetId]);
  } catch (e) {
    await q(`UPDATE assets SET validation_status='INVALID', validation_error=$2 WHERE id=$1`, [assetId, `Video processing failed: ${mediaError(e)}`.slice(0, 300)]);
  } finally {
    await fs.promises.rm(dir, { recursive: true, force: true });
  }
}

export async function storeRendered(workspaceId: string, png: Buffer, width: number, height: number, templateId: string, templateVersion: number, c: Queryable = pool()) {
  const hash = sha256Hex(png);
  const existing = await q1<AssetRow>(`SELECT * FROM assets WHERE workspace_id=$1 AND sha256=$2 AND kind='rendered_image' AND deleted_at IS NULL`, [workspaceId, hash], c);
  if (existing) return existing;
  const key = newStorageKey("png");
  await writeAsset(key, png);
  // Rendered from owner-approved inputs only; rights follow the source assets (checked by caller).
  return (await q1<AssetRow>(
    `INSERT INTO assets(workspace_id, kind, storage_key, original_name, sha256, mime, width, height, byte_size, validation_status, rights_confirmed, template_id, template_version)
     VALUES ($1,'rendered_image',$2,$3,$4,'image/png',$5,$6,$7,'VALID',true,$8,$9) RETURNING *`,
    [workspaceId, key, `${templateId}.png`, hash, width, height, png.length, templateId, templateVersion],
    c,
  ))!;
}

export async function getAsset(workspaceId: string, assetId: string) {
  const a = await q1<AssetRow>(`SELECT * FROM assets WHERE workspace_id=$1 AND id=$2 AND deleted_at IS NULL`, [workspaceId, assetId]);
  if (!a) throw notFound("Asset");
  return a;
}

export async function deleteAsset(workspaceId: string, assetId: string, userId: string) {
  const inUse = await q1(`SELECT 1 FROM post_revisions r JOIN posts p ON p.latest_revision_id=r.id WHERE r.media_asset_id=$1 AND p.workspace_id=$2 AND p.status NOT IN ('CANCELLED','PROVIDER_ACCEPTED','VERIFIED','FAILED')`, [assetId, workspaceId]);
  if (inUse) throw new AppError("ASSET_IN_USE", "This media is used by a pending post", 409);
  const a = await getAsset(workspaceId, assetId);
  await q(`UPDATE assets SET deleted_at=now() WHERE id=$1`, [a.id]);
  await q(`DELETE FROM item_photos WHERE asset_id=$1`, [a.id]);
  // Keep the audit row; remove bytes unless referenced by publication history.
  const published = await q1(`SELECT 1 FROM post_revisions r JOIN publications pb ON pb.revision_id=r.id WHERE r.media_asset_id=$1`, [a.id]);
  if (!published) await fs.promises.rm(assetPath(a.storage_key), { force: true });
  await audit({ workspaceId, actor: `user:${userId}`, action: "asset.delete", entityType: "asset", entityId: a.id });
}

// ---- Template video (worker job) -----------------------------------------------------------
import { renderTemplateVideo, VIDEO_TEMPLATE_VERSION, type TemplateVideoInput } from "@/media/template-video";
import { TextOverflowError } from "@/media/graphics";

/** Creates a PROCESSING placeholder asset and enqueues the render; the UI polls the asset status. */
export async function requestTemplateVideo(workspaceId: string, userId: string, spec: Omit<TemplateVideoInput, "brandName" | "accentColor" | "coverPath" | "footerUrl" | "audioPath"> & { productId: string | null; audioAssetId?: string | null }, actorName?: string) {
  if (spec.audioAssetId) {
    const au = await q1<AssetRow>(`SELECT * FROM assets WHERE workspace_id=$1 AND id=$2 AND kind='audio' AND deleted_at IS NULL`, [workspaceId, spec.audioAssetId]);
    if (!au) throw notFound("Audio track");
    if (!au.rights_confirmed) throw new AppError("ASSET_RIGHTS_UNCONFIRMED", "Confirm the rights to this audio first", 422);
  }
  const key = newStorageKey("mp4");
  const a = (await q1<AssetRow>(
    `INSERT INTO assets(workspace_id, kind, storage_key, original_name, sha256, mime, byte_size, validation_status, rights_confirmed, template_id, template_version)
     VALUES ($1,'rendered_video',$2,'template-video.mp4','pending','video/mp4',0,'PROCESSING',true,'template-video',$3) RETURNING *`,
    [workspaceId, key, VIDEO_TEMPLATE_VERSION],
  ))!;
  await enqueue(pool(), "render_video", { assetId: a.id, ...spec }, { jobKey: `render_video:${a.id}`, maxAttempts: 1 });
  await audit({ workspaceId, actor: actorName ?? `user:${userId}`, action: "asset.render_video", entityType: "asset", entityId: a.id });
  return a;
}

export async function processTemplateVideo(payload: { assetId: string; productId: string | null; headline: string; subheadline?: string; benefits?: string[]; cta?: string; motion?: boolean; aspect?: "square" | "vertical"; audioAssetId?: string | null }) {
  const a = await q1<AssetRow>(`SELECT * FROM assets WHERE id=$1 AND kind='rendered_video'`, [payload.assetId]);
  if (!a || a.validation_status !== "PROCESSING") return;
  const { loadBrand, loadProductFacts } = await import("./content");
  const dir = await tmpDir();
  try {
    const brand = await loadBrand(a.workspace_id);
    const product = payload.productId ? await loadProductFacts(a.workspace_id, payload.productId) : null;
    const out = path.join(dir, "out.mp4");
    await renderTemplateVideo({
      brandName: brand.brandName, accentColor: brand.accentColor, headline: payload.headline, subheadline: payload.subheadline,
      benefits: payload.benefits, cta: payload.cta, coverPath: product?.coverPath ?? null, motion: payload.motion, aspect: payload.aspect,
      audioPath: payload.audioAssetId ? await (async () => {
        const au = await q1<AssetRow>(`SELECT * FROM assets WHERE workspace_id=$1 AND id=$2 AND kind='audio' AND deleted_at IS NULL AND rights_confirmed`, [a.workspace_id, payload.audioAssetId]);
        if (!au) throw new Error("Audio track no longer available");
        return assetPath(au.storage_key);
      })() : null,
      footerUrl: product?.urlConfirmed ? product.purchaseUrl ?? undefined : undefined,
    }, dir, out);
    await decodeCheck(out);
    const p = await probeVideo(out);
    if (needsNormalize(p) || videoProblems(p).length) throw new Error("Rendered video did not meet the target profile");
    const data = await fs.promises.readFile(out);
    await writeAsset(a.storage_key, data);
    await q(`UPDATE assets SET validation_status='VALID', validation_error=NULL, sha256=$2, byte_size=$3, width=$4, height=$5, duration_ms=$6 WHERE id=$1`,
      [a.id, sha256Hex(data), data.length, p.width, p.height, p.durationMs]);
  } catch (e) {
    const msg = e instanceof TextOverflowError ? e.message : `Video render failed: ${mediaError(e)}`;
    await q(`UPDATE assets SET validation_status='INVALID', validation_error=$2 WHERE id=$1`, [a.id, msg.slice(0, 300)]);
  } finally {
    await fs.promises.rm(dir, { recursive: true, force: true });
  }
}


// ---- Carousel (LinkedIn PDF document post) ------------------------------------------------
import { CAROUSEL_VERSION, renderCarousel, type CarouselInput } from "@/media/carousel";

/** Renders slides + PDF synchronously (a few seconds of CPU). Slide PNGs are kept as previews linked to the PDF. */
export async function createCarousel(workspaceId: string, userId: string, input: CarouselInput) {
  let out: Awaited<ReturnType<typeof renderCarousel>>;
  try {
    out = await renderCarousel(input);
  } catch (e) {
    if (e instanceof TextOverflowError) throw new AppError("TEXT_OVERFLOW", e.message, 422);
    throw new AppError("CAROUSEL_INVALID", (e as Error).message, 422);
  }
  const key = newStorageKey("pdf");
  await writeAsset(key, out.pdf);
  const doc = (await q1<AssetRow>(
    `INSERT INTO assets(workspace_id, kind, storage_key, original_name, sha256, mime, width, height, byte_size, validation_status, rights_confirmed, template_id, template_version)
     VALUES ($1,'rendered_document',$2,$3,$4,'application/pdf',1080,1080,$5,'VALID',true,'carousel',$6) RETURNING *`,
    [workspaceId, key, `${input.title.slice(0, 60)} (${out.pages} slides).pdf`, sha256Hex(out.pdf), out.pdf.length, CAROUSEL_VERSION],
  ))!;
  const slideIds: string[] = [];
  for (const [k, png] of out.slides.entries()) {
    const sk = newStorageKey("png");
    await writeAsset(sk, png);
    const r = await q1<{ id: string }>(
      `INSERT INTO assets(workspace_id, kind, storage_key, original_name, sha256, mime, width, height, byte_size, validation_status, rights_confirmed, template_id, template_version, source_asset_id)
       VALUES ($1,'rendered_image',$2,$3,$4,'image/png',1080,1080,$5,'VALID',true,'carousel-slide',$6,$7) RETURNING id`,
      [workspaceId, sk, `slide-${String(k + 1).padStart(2, "0")}.png`, sha256Hex(png), png.length, CAROUSEL_VERSION, doc.id],
    );
    slideIds.push(r!.id);
  }
  await audit({ workspaceId, actor: `user:${userId}`, action: "asset.carousel", entityType: "asset", entityId: doc.id, metadata: { pages: out.pages } });
  return { documentAssetId: doc.id, slideAssetIds: slideIds, pages: out.pages };
}

export async function carouselSlideIds(workspaceId: string, documentAssetId: string) {
  return (await q<{ id: string }>(`SELECT id FROM assets WHERE workspace_id=$1 AND source_asset_id=$2 AND template_id='carousel-slide' AND deleted_at IS NULL ORDER BY original_name`, [workspaceId, documentAssetId])).map((r) => r.id);
}
