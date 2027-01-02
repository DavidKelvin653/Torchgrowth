import { randomUUID } from "node:crypto";
import { z } from "zod";
import { q, q1, tx } from "@/lib/db";
import { AppError, notFound } from "@/lib/errors";
import { loadBrand, loadProductFacts } from "@/domain/content";
import { storeRendered } from "@/domain/assets";
import { assetPath } from "@/media/storage";
import { renderAd, type AdFormat, type AdLook } from "@/media/ad";
import { TextOverflowError } from "@/media/graphics";
import { templateContent } from "@/content/templates";
import type { Angle } from "@/content/types";

/** Ads made from the product's approved facts. No model is asked, nothing is published and nothing is spent. */
export const FORMAT_KEYS = ["square", "landscape", "tall", "portrait", "vertical"] as const satisfies readonly AdFormat[];
type Look = { layout: AdLook["layout"]; sub: string; facts: string[]; photo: string | null };
export type Creative = { id: string; batch: string; slot: number; product_id: string | null; product: string | null; format: AdFormat; color: string; headline: string; body: string; cta: string; look: Look; asset_id: string; saved: boolean; created_at: Date };
const SELECT = `SELECT a.*, p.name product FROM ad_creatives a LEFT JOIN products p ON p.id=a.product_id AND p.workspace_id=a.workspace_id WHERE a.workspace_id=$1`;
const color = z.string().regex(/^#[0-9a-fA-F]{6}$/), format = z.enum(FORMAT_KEYS), line = (n: number) => z.string().trim().max(n);
export const CreativeInput = z.discriminatedUnion("op", [
  z.object({ op: z.literal("make"), productId: z.uuid("Choose a product"), format, color, photos: z.array(z.uuid()).max(3, "Three pictures are the most") }).strict(),
  z.object({ op: z.literal("look"), batch: z.uuid(), format, color }).strict(),
  z.object({ op: z.literal("edit"), id: z.uuid(), headline: line(160).min(1, "Write a headline"), sub: line(300), facts: z.array(line(90)).max(3), cta: line(40), body: line(2000) }).strict(),
  z.object({ op: z.literal("save"), id: z.uuid(), saved: z.boolean() }).strict(),
  z.object({ op: z.literal("remove"), id: z.uuid() }).strict(),
]);

const short = (t: string, n: number) => { const x = t.replace(/\s+/g, " ").trim().replace(/[.,;:]+$/, ""); if (x.length <= n) return x; const cut = x.lastIndexOf(" ", n); return `${x.slice(0, cut > n * 0.5 ? cut : n - 1)}…`; };
async function photoPath(ws: string, id: string | null) { if (!id) return null; const a = await q1<{ storage_key: string }>(`SELECT storage_key FROM assets WHERE workspace_id=$1 AND id=$2 AND kind IN ('image','rendered_image') AND validation_status='VALID' AND rights_confirmed AND deleted_at IS NULL`, [ws, id]); if (!a) throw notFound("Picture"); return assetPath(a.storage_key); }
async function draw(ws: string, x: { headline: string; cta: string; color: string; format: AdFormat; look: Look }) {
  try { const r = await renderAd({ ...x.look, brand: (await loadBrand(ws)).brandName, headline: x.headline, cta: x.cta, color: x.color, format: x.format, photo: await photoPath(ws, x.look.photo) }); return (await storeRendered(ws, r.png, r.width, r.height, `ad-${x.look.layout}`, 1)).id; }
  catch (e) { if (e instanceof TextOverflowError) throw new AppError("TEXT_OVERFLOW", "The words are too long for this format. Shorten them.", 422); throw e; }
}
const of = (ws: string, batch: string) => q<Creative>(`${SELECT} AND a.batch=$2 ORDER BY a.slot, a.created_at`, [ws, batch]);

export async function creativeOp(ws: { id: string }, raw: z.infer<typeof CreativeInput>): Promise<Record<string, unknown>> {
  const b = raw;
  if (b.op === "make") {
    const p = await loadProductFacts(ws.id, b.productId), brand = await loadBrand(ws.id), own = await q1<{ cover_asset_id: string | null }>(`SELECT cover_asset_id FROM products WHERE workspace_id=$1 AND id=$2`, [ws.id, p.id]), photos = b.photos.length ? b.photos : p.hasCover && own?.cover_asset_id ? [own.cover_asset_id] : [null], facts = p.approvedFacts.map((f) => short(f, 48)).filter(Boolean), heads = p.approvedFacts.map((f) => short(f, 70)).filter((f) => f.length >= 18).sort((a, z) => z.length - a.length), points = (not: string) => { const rest = facts.filter((f) => !not.startsWith(f.replace("…", ""))); return (rest.length >= 2 ? rest : facts).slice(0, 3); };
    const plan: { layout: Look["layout"]; angle: Angle; turn: number }[] = [{ layout: "left", angle: "product-benefit", turn: 0 }, { layout: "center", angle: "problem-solution", turn: 0 }, { layout: "columns", angle: "product-benefit", turn: 1 }], batch = randomUUID();
    const made = await Promise.all(plan.map(async (x, slot) => { const c = templateContent(p, brand, x.angle, x.turn), headline = slot === 0 ? heads[0] ?? short(c.headline, 70) : slot === 2 ? heads[1] ?? short(`${p.name}: ${(facts.at(-1) ?? c.headline).replace(/^[A-Z](?=[a-z])/, (x) => x.toLowerCase())}`, 70) : short(c.headline, 70), look: Look = { layout: x.layout, sub: short(c.subheadline || p.approvedDescription, 120), facts: points(headline), photo: photos[slot % photos.length]! }; const row = { headline, cta: short(c.cta, 28), color: b.color, format: b.format, look }; return { ...row, slot, body: c.caption.slice(0, 2000), asset: await draw(ws.id, row) }; }));
    await tx(async (c) => { for (const m of made) await q(`INSERT INTO ad_creatives(workspace_id, batch, slot, product_id, format, color, headline, body, cta, look, asset_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`, [ws.id, batch, m.slot, p.id, m.format, m.color, m.headline, m.body, m.cta, JSON.stringify(m.look), m.asset], c); });
    return { ok: true, batch };
  }
  if (b.op === "look") { // The same words in another format or colour. What exists already is not drawn again.
    const all = await of(ws.id, b.batch); if (!all.length) throw notFound("Ad"); const slots = [...new Map(all.map((x) => [x.slot, x])).values()];
    await Promise.all(slots.map(async (x) => { const have = all.find((y) => y.slot === x.slot && y.format === b.format); if (have && have.color === b.color) return; const asset = await draw(ws.id, { ...x, color: b.color, format: b.format });
      await q(`INSERT INTO ad_creatives(workspace_id, batch, slot, product_id, format, color, headline, body, cta, look, asset_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) ON CONFLICT (batch, slot, format) DO UPDATE SET color=EXCLUDED.color, asset_id=EXCLUDED.asset_id`, [ws.id, b.batch, x.slot, x.product_id, b.format, b.color, x.headline, x.body, x.cta, JSON.stringify(x.look), asset]); })); return { ok: true, batch: b.batch };
  }
  const one = await q1<Creative>(`${SELECT} AND a.id=$2`, [ws.id, b.id]); if (!one) throw notFound("Ad");
  if (b.op === "save") { await q(`UPDATE ad_creatives SET saved=$3 WHERE workspace_id=$1 AND id=$2`, [ws.id, b.id, b.saved]); return { ok: true }; }
  if (b.op === "remove") { await q(`DELETE FROM ad_creatives WHERE workspace_id=$1 AND batch=$2 AND slot=$3`, [ws.id, one.batch, one.slot]); return { ok: true }; }
  const same = (await of(ws.id, one.batch)).filter((x) => x.slot === one.slot), next = { headline: b.headline, cta: b.cta, look: { ...one.look, sub: b.sub, facts: b.facts.filter(Boolean) } };
  const drawn = await Promise.all(same.map(async (x) => [x.id, await draw(ws.id, { ...next, color: x.color, format: x.format })] as const));
  await tx(async (c) => { for (const [id, asset] of drawn) await q(`UPDATE ad_creatives SET headline=$3, cta=$4, look=$5, body=$6, asset_id=$7 WHERE workspace_id=$1 AND id=$2`, [ws.id, id, next.headline, next.cta, JSON.stringify(next.look), b.body, asset], c); }); return { ok: true };
}
/** One picture for each ad, the newest brief first. */
export const creatives = (ws: string, o: { saved?: boolean } = {}) => q<Creative>(`SELECT * FROM (SELECT DISTINCT ON (x.batch, x.slot) x.* FROM (${SELECT}${o.saved ? " AND a.saved" : ""}) x ORDER BY x.batch, x.slot, x.created_at) y ORDER BY created_at DESC, slot LIMIT 90`, [ws]);
export const batchOf = async (ws: string, batch: string | null) => { const id = batch ?? (await q1<{ batch: string }>(`SELECT batch FROM ad_creatives WHERE workspace_id=$1 ORDER BY created_at DESC LIMIT 1`, [ws]))?.batch; return id ? of(ws, id) : []; };
