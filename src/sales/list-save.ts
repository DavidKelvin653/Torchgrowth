import { z } from "zod";
import { q, tx } from "@/lib/db";
import { audit } from "@/lib/audit";
import { CURRENCIES, show, type Currency } from "@/lib/minor";
import { importItems } from "@/domain/setup";
import { itemKind } from "./match";
import { checkDetails, needSetup } from "./setup";

const Input = z.object({ currency: z.enum(CURRENCIES), items: z.array(z.object({
  name: z.string().trim().min(1).max(160), option: z.string().trim().max(80).default(""), price: z.number().int().min(1).max(1e13), quantity: z.number().int().min(0).max(1_000_000).nullable().default(null),
  availability: z.enum(["available", "reserved", "sold"]).nullable().default(null), details: z.record(z.string(), z.unknown()).default({}),
}).strict()).min(1).max(300) }).strict();
type Had = { id: string; name: string; details: Record<string, string | number>; availability: string; price: number | null; currency: string | null };
const same = (a: object, b: object) => { const l = (x: object) => JSON.stringify(Object.entries(x).map(([k, v]) => [k, String(v).toLowerCase()]).sort()); return l(a) === l(b); };

/**
 * Saves a checked list. The same list again changes nothing. An item that has no details yet gets them; one that is there keeps its
 * price, and only whether it is still available follows the list.
 */
export async function importList(workspaceId: string, userId: string, raw: unknown) {
  const b = Input.parse(raw), s = await needSetup(workspaceId), actor = `user:${userId}`, all = b.items.map((i) => ({ ...i, key: i.name.toLowerCase(), details: checkDetails(s.fields, i.details) })), notes: string[] = [], isStock = (r: (typeof all)[number]) => Boolean(r.option) || r.quantity !== null;
  // The same item twice in one list is added once. With two prices nobody can tell which one is right.
  const twin = (a: (typeof all)[number], x: (typeof all)[number]) => a !== x && a.key === x.key && !isStock(a) && !isStock(x) && same(a.details, x.details);
  const rows = all.filter((r, n) => { const l = all.filter((x) => twin(r, x)); if (!l.length) return true; const clash = l.some((x) => x.price !== r.price), first = all.findIndex((x) => x === r || twin(r, x)) === n; if (first) notes.push(clash ? `${r.name}: it is in the list more than once, with different prices. Nothing was added for it.` : `${r.name}: it is in the list more than once, so Torch took it once.`); return !clash && first; });
  const before = new Set((await q<{ n: string }>(`SELECT DISTINCT lower(name) n FROM products WHERE workspace_id=$1 AND status='ACTIVE' AND lower(name)=ANY($2)`, [workspaceId, [...new Set(rows.map((r) => r.key))]])).map((x) => x.n));
  const stock = new Set(rows.filter(isStock).map((r) => r.key)), counted = rows.filter((r) => stock.has(r.key)); let added = 0, updated = 0;
  // Things with a quantity, a size or a colour go through the stock book, with the same rules as every other list.
  if (counted.length) { const r = await importItems(workspaceId, actor, { currency: b.currency, items: counted.map(({ name, option, price, quantity }) => ({ name, option, price, quantity })) }); added += r.added; notes.push(...r.skipped); }
  await tx(async (c) => {
    // Two taps, or two phones, take turns.
    await q(`SELECT pg_advisory_xact_lock(hashtext('items:' || $1))`, [workspaceId], c);
    const visible = (d: Had["details"]) => Object.fromEntries(Object.entries(d).filter(([k]) => s.fields.some((f) => f.key === k)));
    const had = await q<Had>(`SELECT id, name, details, availability, round(price*100)::float8 price, currency FROM products WHERE workspace_id=$1 AND status='ACTIVE' AND lower(name)=ANY($2) ORDER BY created_at, id FOR UPDATE`, [workspaceId, [...new Set(rows.map((r) => r.key))]], c), used = new Set<string>(), fresh: typeof rows = [];
    for (const r of rows) {
      if (stock.has(r.key) && r !== counted.find((x) => x.key === r.key)) continue; // one item, several sizes
      const l = had.filter((h) => h.name.toLowerCase() === r.key && !used.has(h.id)), hit = l.find((h) => same(visible(h.details), r.details)) ?? l.find((h) => !Object.keys(visible(h.details)).length);
      if (!hit) {
        const others = rows.filter((x) => x.key === r.key).length > 1;
        if (l.length && !others) notes.push(`${r.name}: already in Torch with other details. Change it there, or give this one its own name.`); else if (!stock.has(r.key)) fresh.push(r);
        continue;
      }
      used.add(hit.id);
      const fill = !Object.keys(visible(hit.details)).length && Object.keys(r.details).length > 0, moves = r.availability !== null && r.availability !== hit.availability;
      if (fill || moves) { await q(`UPDATE products SET details=CASE WHEN $2 THEN details || $3::jsonb ELSE details END, availability=COALESCE($4, availability), updated_at=now() WHERE id=$1`, [hit.id, fill, JSON.stringify(r.details), r.availability], c); if (before.has(r.key)) updated++; }
      if (!stock.has(r.key) && hit.price !== null && (hit.price !== r.price || hit.currency !== b.currency)) notes.push(`${r.name}: Torch keeps the saved price of ${show(hit.price, hit.currency as Currency)}.`);
    }
    if (fresh.length) {
      await (await import("@/domain/plan-limits")).assertRoom(workspaceId, "items", fresh.length);
      for (const r of fresh) await q(`INSERT INTO products(workspace_id, name, kind, price, currency, details, availability) VALUES ($1,$2,$3,$4::numeric/100,$5,$6,$7)`, [workspaceId, r.name, itemKind(s), r.price, b.currency, JSON.stringify(r.details), r.availability ?? "available"], c);
      added += fresh.length;
    }
    await audit({ workspaceId, actor, action: "sales.import", entityType: "workspace", entityId: workspaceId, metadata: { rows: rows.length, added, updated } }, c);
  });
  return { added, updated, notes: notes.slice(0, 20), more: Math.max(0, notes.length - 20) };
}
