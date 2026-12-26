import { z } from "zod";
import { q, q1, tx } from "@/lib/db";
import { audit } from "@/lib/audit";
import { AppError, notFound } from "@/lib/errors";
import { CURRENCIES, show } from "@/lib/minor";
import { emptyWish, hasWish, mergeWish, telling, type Wish } from "./read";
import type { Field } from "./presets";
import { checkDetails, needSetup, type Setup } from "./setup";

/** Items with their details, and which of them fit what a customer asked for. Only saved facts at saved prices. */
export type Item = { id: string; name: string; price: number | null; currency: string | null; details: Record<string, string | number>; availability: "available" | "reserved" | "sold"; free: number | null; added: Date; changed: Date; /** In order: the first one goes with an offer. */ photos: string[] };
const ITEMS = `SELECT p.id, p.name, COALESCE(round(p.price*100)::bigint, v.price)::float8 price, p.currency, p.details, p.availability, v.free::int free, p.created_at added, p.updated_at changed,
    COALESCE((SELECT array_agg(h.asset_id ORDER BY h.position, h.created_at) FROM item_photos h JOIN assets a ON a.id=h.asset_id AND a.deleted_at IS NULL WHERE h.product_id=p.id),
      (SELECT ARRAY[a.id] FROM assets a WHERE a.id=p.cover_asset_id AND a.deleted_at IS NULL AND a.rights_confirmed AND a.kind IN ('image','rendered_image') AND a.validation_status='VALID'), '{}') photos
  FROM products p LEFT JOIN LATERAL (SELECT min(price) price, sum(greatest(on_hand-reserved,0)) free FROM product_variants WHERE product_id=p.id AND archived_at IS NULL HAVING count(*) > 0) v ON true WHERE p.workspace_id=$1 AND p.status='ACTIVE'`;
export const listItems = (workspaceId: string) => q<Item>(`${ITEMS} ORDER BY p.created_at DESC, p.id LIMIT 2000`, [workspaceId]);
export const canSell = (i: Item) => i.availability === "available" && i.free !== 0;
/** The texts saved on the items, so a customer's "Lekki" is recognised. */
export const savedTexts = (fields: Field[], items: Item[]) => Object.fromEntries(fields.filter((f) => f.type === "text").map((f) => [f.key, [...new Set(items.map((i) => String(i.details[f.key] ?? "")).filter(Boolean))]]));

export const detailText = (fields: Field[], d: Item["details"]) => fields.filter((f) => d[f.key] !== undefined).map((f) => `${f.label}: ${f.type === "number" ? Number(d[f.key]).toLocaleString("en-GB") : d[f.key]}`).join(", ");
export const itemLine = (fields: Field[], i: Item) => { const d = detailText(fields, i.details); return `${i.name}${i.price !== null && i.currency ? `, ${show(i.price, i.currency)}` : ""}${d ? ` (${d})` : ""}`; };
export function wishText(fields: Field[], w: Wish) {
  const parts = fields.filter((f) => w.want[f.key]?.length).map((f) => { const v = w.want[f.key]!.map((x) => (f.type === "text" ? String(x).replace(/\b[a-z]/g, (c) => c.toUpperCase()) : String(x))).join(" or "); return f.type === "number" ? `${f.label}: ${v}` : v; });
  if (w.max !== null) parts.push(`up to ${w.currency ? show(w.max, w.currency) : (w.max / 100).toLocaleString("en-GB")}`);
  return parts.join(", ");
}

/** What does not fit, in the business's own words. A detail that is not saved counts as not known, never as a fit. */
function misses(i: Item, w: Wish, fields: Field[]) {
  const out: string[] = [];
  if (w.max !== null && (i.price === null || i.price > w.max || (w.currency && w.currency !== i.currency))) out.push("price");
  for (const f of fields) {
    const want = w.want[f.key]; if (!want?.length) continue;
    const has = i.details[f.key];
    const fits = has !== undefined && want.some((x) => {
      if (f.type === "number" && f.rule !== "same") return f.rule === "least" ? Number(has) >= Number(x) : Number(has) <= Number(x);
      if (f.type === "text") { const own = new Set(telling(String(has))); return telling(String(x)).every((t) => own.has(t)); }
      return String(has).toLowerCase() === String(x).toLowerCase();
    });
    if (!fits) out.push(f.key);
  }
  return out;
}
/** Fitting items first, dearest within the budget first (nearest to what they said they can pay). Near ones miss exactly one thing. */
export function matchItems(items: Item[], w: Wish, fields: Field[]) {
  const all = items.filter(canSell).map((item) => ({ item, miss: misses(item, w, fields) })), order = (a: { item: Item }, b: { item: Item }) => (w.max !== null ? (b.item.price ?? 0) - (a.item.price ?? 0) : +new Date(b.item.added) - +new Date(a.item.added)) || a.item.id.localeCompare(b.item.id);
  const asked = Object.values(w.want).filter((x) => x.length).length + (w.max !== null ? 1 : 0);
  return { exact: all.filter((x) => !x.miss.length).sort(order).map((x) => x.item), near: asked < 2 ? [] : all.filter((x) => x.miss.length === 1).sort((a, b) => (w.max !== null && a.miss[0] === "price" && b.miss[0] === "price" ? (a.item.price ?? Infinity) - (b.item.price ?? Infinity) : order(a, b))) };
}
/** The next thing worth asking: only what the business asks for, and only one question. */
export function nextQuestion(fields: Field[], w: Wish) { const f = fields.find((x) => x.ask && !w.want[x.key]?.length); return f?.ask ?? (w.max === null ? "What is your budget?" : null); }

export const itemKind = (s: Setup) => (s.item === "Service" ? "service" : s.item === "Course" ? "course" : "other");
const NewItem = z.object({ name: z.string().trim().min(1).max(160), price: z.number().int().min(1).max(1e13).nullable(), currency: z.enum(CURRENCIES), details: z.record(z.string(), z.unknown()).default({}) }).strict();
export async function addItem(workspaceId: string, userId: string, raw: unknown) {
  const b = NewItem.parse(raw), s = await needSetup(workspaceId), d = checkDetails(s.fields, b.details); await (await import("@/domain/plan-limits")).assertRoom(workspaceId, "items");
  const r = (await q1<{ id: string }>(`INSERT INTO products(workspace_id, name, kind, price, currency, details) VALUES ($1,$2,$3,$4::numeric/100,$5,$6) RETURNING id`, [workspaceId, b.name, itemKind(s), b.price, b.price ? b.currency : null, JSON.stringify(d)]))!;
  await audit({ workspaceId, actor: `user:${userId}`, action: "product.create", entityType: "product", entityId: r.id }); return r;
}
const Avail = z.enum(["available", "reserved", "sold"]);
const ItemInput = z.object({ details: z.record(z.string(), z.unknown()).optional(), availability: Avail.optional() }).strict();
export async function saveItem(workspaceId: string, userId: string, id: string, raw: unknown) {
  const b = ItemInput.parse(raw), s = await needSetup(workspaceId), d = b.details ? checkDetails(s.fields, b.details) : null;
  return tx(async (c) => {
    const p = await q1<{ details: Item["details"] }>(`SELECT details FROM products WHERE workspace_id=$1 AND id=$2 AND status='ACTIVE' FOR UPDATE`, [workspaceId, id], c); if (!p) throw notFound("Item");
    // Details of an earlier kind of business stay saved, hidden, until the business records them again.
    const keep = d && { ...Object.fromEntries(Object.entries(p.details).filter(([k]) => !s.fields.some((f) => f.key === k))), ...d };
    await q(`UPDATE products SET details=COALESCE($3, details), availability=COALESCE($4, availability), updated_at=now() WHERE workspace_id=$1 AND id=$2`, [workspaceId, id, keep && JSON.stringify(keep), b.availability ?? null], c);
    await audit({ workspaceId, actor: `user:${userId}`, action: "sales.item", entityType: "product", entityId: id, metadata: { details: Boolean(d), availability: b.availability } }, c);
    return { ok: true };
  });
}

// ---- what customers are looking for -----------------------------------------------------------------
export type Want = { id: string; contact_id: string; thread_id: string | null; wish: Wish; offered: string[]; practice: boolean; told_at: Date | null; created_at: Date; updated_at: Date };
/** One open wish per customer. What they say later is added to it. */
export async function saveWant(workspaceId: string, actor: string, i: { contactId: string; threadId: string | null; wish: Wish; practice: boolean }) {
  if (!hasWish(i.wish)) throw new AppError("NO_WISH", "Nothing to look for was given", 422);
  return tx(async (c) => {
    if (!(await q1(`SELECT 1 FROM contacts WHERE workspace_id=$1 AND id=$2 FOR UPDATE`, [workspaceId, i.contactId], c))) throw notFound("Customer");
    const was = await q1<Want>(`SELECT * FROM sales_wants WHERE workspace_id=$1 AND contact_id=$2 AND practice=$3 AND status='open'`, [workspaceId, i.contactId, i.practice], c);
    if (was) return (await q1<Want>(`UPDATE sales_wants SET wish=$2, thread_id=COALESCE($3, thread_id), updated_at=now() WHERE id=$1 RETURNING *`, [was.id, JSON.stringify(i.wish), i.threadId], c))!;
    return (await q1<Want>(`INSERT INTO sales_wants(workspace_id, contact_id, thread_id, wish, practice, created_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`, [workspaceId, i.contactId, i.threadId, JSON.stringify(i.wish), i.practice, actor], c))!;
  });
}
export const openWant = (workspaceId: string, contactId: string, practice: boolean, days = 90) => q1<Want>(`SELECT * FROM sales_wants WHERE workspace_id=$1 AND contact_id=$2 AND practice=$3 AND status='open' AND updated_at > now() - make_interval(days => $4)`, [workspaceId, contactId, practice, days]);
export async function closeWant(workspaceId: string, userId: string, id: string) {
  if (!(await q1(`UPDATE sales_wants SET status='closed', updated_at=now() WHERE workspace_id=$1 AND id=$2 AND status='open' RETURNING id`, [workspaceId, id]))) throw notFound("Wish");
  await audit({ workspaceId, actor: `user:${userId}`, action: "sales.want_closed", entityType: "sales_want", entityId: id }); return { ok: true };
}
export const listWants = (workspaceId: string) => q<Want & { customer: string | null }>(`SELECT w.*, c.name customer FROM sales_wants w JOIN contacts c ON c.id=w.contact_id WHERE w.workspace_id=$1 AND w.status='open' AND w.updated_at > now() - interval '90 days' ORDER BY w.updated_at DESC LIMIT 100`, [workspaceId]);
/** For an agent: details as plain text or numbers, checked like the owner's own. */
export function wishFrom(s: Setup, raw: { maxPrice?: number; currency?: string; details?: Record<string, string | number> }): Wish {
  const d = checkDetails(s.fields.map((f) => ({ ...f, type: f.type === "year" ? "number" : f.type })), raw.details ?? {});
  return { ...emptyWish(), max: raw.maxPrice ? Math.round(raw.maxPrice * 100) : null, currency: raw.maxPrice ? raw.currency ?? null : null, want: Object.fromEntries(Object.entries(d).map(([k, v]) => [k, [v]])) };
}
export { mergeWish };
