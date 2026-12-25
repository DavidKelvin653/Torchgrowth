import { z } from "zod";
import { q, q1, tx } from "@/lib/db";
import { audit } from "@/lib/audit";
import { AppError, notFound } from "@/lib/errors";
import { PACKS, packConfig } from "@/agents/packs";
import { createCustom } from "@/agents/custom";
import { addInvoiceTemplates, ORDER_TEMPLATES, TEMPLATES } from "@/payments/reminders";
import { confirmOrder, createIn, OrderInput, setProgress } from "./orders";

/**
 * Industry packs. A pack sets up what already exists (stages, deposits, reminders, replies, wording for WhatsApp, a draft agent,
 * a website starter) for one kind of business. It switches nothing on that sends messages: the owner does that.
 */
export type PackSettings = { steps: string[]; depositPercent: number };
export const FASHION: PackSettings & { reminderDays: number[]; replies: { title: string; body: string }[] } = {
  steps: ["Cutting", "Sewing", "Fitting", "Finishing"], depositPercent: 50, reminderDays: [-1, 0, 3],
  replies: [
    { title: "Ask size and colour", body: "Hello {{first_name}}, thank you for asking. Which size and colour would you like, and how many?" },
    { title: "Ask for measurements", body: "To sew this for you, please send these measurements in inches: chest or bust, waist, hips, shoulder, sleeve and full length. You can also come in and we will measure you." },
    { title: "Ask for the date", body: "What date do you need it for? Please tell me the day of the event too, so that we leave time for a fitting." },
    { title: "Explain the deposit", body: "I will send you a summary with the total and the deposit. We start when you confirm it and the deposit is in our account. The rest is due when your order is ready." },
    { title: "Payment screenshot", body: "Thank you, {{first_name}}. We will confirm as soon as the money shows in our account." },
    { title: "Sold out", body: "That one is sold out right now. We have [other sizes or colours]. Would you like one of those instead?" },
    { title: "Ask for the address", body: "Please send the full delivery address, the nearest bus stop or landmark, and a phone number the rider can call." },
    { title: "Pickup or delivery", body: "Would you like to pick it up, or should we send it to you? Delivery to your area costs [amount]." },
  ],
};
const Steps = z.array(z.string().trim().min(2).max(40)).max(8).refine((l) => new Set(l.map((x) => x.toLowerCase())).size === l.length, "Two stages have the same name");
export const PackInput = z.object({ steps: Steps, depositPercent: z.number().int().min(0).max(100) }).strict();
export const getPack = async (workspaceId: string) => (await q1<{ settings: PackSettings }>(`SELECT settings FROM workspace_packs WHERE workspace_id=$1 AND pack='fashion'`, [workspaceId]))?.settings ?? null;

/** Adds everything once. Later saves change only the stages and the deposit, so what the owner edited or removed stays that way. */
export async function addFashion(workspaceId: string, userId: string, raw: unknown) {
  const b = PackInput.parse(raw), actor = `user:${userId}`;
  if (!(await getPack(workspaceId))) {
    // Before the pack is recorded, so a set-up that failed halfway is completed by trying again.
    await addInvoiceTemplates(workspaceId, actor, { ...TEMPLATES, ...ORDER_TEMPLATES });
    const p = PACKS.find((x) => x.id === "fashion")!;
    if (!(await q1(`SELECT 1 FROM custom_agents WHERE workspace_id=$1 AND handle=$2`, [workspaceId, p.handle]))) await createCustom(workspaceId, userId, { handle: p.handle, name: p.name, icon: p.icon, color: p.color, config: packConfig(p), note: "Added with the fashion pack" });
  }
  return tx(async (c) => {
    const isNew = await q1(`INSERT INTO workspace_packs(workspace_id, pack, settings, added_by) VALUES ($1,'fashion',$2,$3) ON CONFLICT (workspace_id, pack) DO NOTHING RETURNING pack`, [workspaceId, JSON.stringify(b), actor], c);
    if (!isNew) { await q(`UPDATE workspace_packs SET settings=$2 WHERE workspace_id=$1 AND pack='fashion'`, [workspaceId, JSON.stringify(b)], c); return { added: false }; }
    for (const r of FASHION.replies) await q(`INSERT INTO quick_replies(workspace_id, title, body) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING`, [workspaceId, r.title, r.body], c);
    // Only the days. Whether reminders are sent at all stays the owner's switch.
    await q(`INSERT INTO payment_settings(workspace_id, reminder_days) VALUES ($1,$2) ON CONFLICT (workspace_id) DO NOTHING`, [workspaceId, FASHION.reminderDays], c);
    await audit({ workspaceId, actor, action: "pack.add", entityType: "workspace", entityId: workspaceId, metadata: { pack: "fashion" } }, c);
    return { added: true };
  });
}

/** What is still to do, read from the real records. */
export async function fashionStatus(workspaceId: string) {
  const r = (await q1<{ items: number; pay: boolean; wa: boolean; templates: number; agent_id: string | null; agent: string | null; site: boolean; reminders: boolean; samples: number; orders: number }>(`SELECT (SELECT count(*)::int FROM product_variants WHERE workspace_id=$1 AND archived_at IS NULL) items,
      EXISTS (SELECT 1 FROM payment_accounts WHERE workspace_id=$1 AND status='connected') OR EXISTS (SELECT 1 FROM payment_settings WHERE workspace_id=$1 AND pay_details IS NOT NULL) pay,
      EXISTS (SELECT 1 FROM messaging_channels WHERE workspace_id=$1 AND channel='whatsapp' AND status='ready') wa,
      (SELECT count(*)::int FROM message_templates WHERE workspace_id=$1 AND channel='whatsapp' AND name=ANY($2) AND status='draft') templates,
      (SELECT id FROM custom_agents WHERE workspace_id=$1 AND handle='fashion-desk') agent_id, (SELECT status FROM custom_agents WHERE workspace_id=$1 AND handle='fashion-desk') agent,
      EXISTS (SELECT 1 FROM sites WHERE workspace_id=$1) site, COALESCE((SELECT reminders_on FROM payment_settings WHERE workspace_id=$1), false) reminders,
      (SELECT count(*)::int FROM open_orders WHERE workspace_id=$1 AND sample_name IS NOT NULL) samples, (SELECT count(*)::int FROM open_orders WHERE workspace_id=$1 AND NOT test AND NOT walk_in) orders`, [workspaceId, Object.values({ ...TEMPLATES, ...ORDER_TEMPLATES }).map((t) => t.name)]))!;
  return r;
}

// ---- examples ---------------------------------------------------------------------------------------
const day = (n: number) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
/** Three example orders at different points. They have no customer record, use no stock, and count in no figure. */
export async function addSamples(workspaceId: string, actor: string) {
  const pack = await getPack(workspaceId); if (!pack) throw new AppError("NO_PACK", "Add the fashion pack first", 409);
  const EX = [
    { name: "Sample customer 1", item: "Sample ankara gown, made to measure", price: 4_500_000, ready: 10, note: "Example only. Sweetheart neck, side pockets.", to: "new" },
    { name: "Sample customer 2", item: "Sample senator wear, navy", price: 6_000_000, ready: 2, note: "Example only. Embroidery on the chest.", to: "making" },
    { name: "Sample customer 3", item: "Sample aso ebi blouse", price: 2_800_000, ready: 0, note: "Example only.", to: "ready" },
  ];
  const ids = await tx(async (c) => {
    await q(`SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`, [`samples:${workspaceId}`], c);
    if (await q1(`SELECT 1 FROM open_orders WHERE workspace_id=$1 AND sample_name IS NOT NULL LIMIT 1`, [workspaceId], c)) throw new AppError("HAVE_SAMPLES", "The examples are already there", 409);
    const made: string[] = [];
    for (const [n, e] of EX.entries()) {
      const { contactId: _none, ...b } = OrderInput.parse({ contactId: "00000000-0000-4000-8000-000000000000", currency: "NGN", test: true, items: [{ name: e.item, quantity: 1, unitPrice: e.price }], deposit: Math.round((e.price * pack.depositPercent) / 100), readyBy: day(e.ready), workNote: e.note });
      void _none; made.push((await createIn(c, workspaceId, actor, { ...b, contactId: null }, { name: e.name, number: `SAMPLE-${n + 1}` })).id);
    }
    return made;
  });
  await confirmOrder(workspaceId, actor, ids[1]!); await confirmOrder(workspaceId, actor, ids[2]!);
  if (pack.steps[0]) await q(`UPDATE open_orders SET step=$2 WHERE id=$1`, [ids[1], pack.steps[Math.min(1, pack.steps.length - 1)]]);
  await setProgress(workspaceId, actor, ids[2]!, "ready");
  return { added: ids.length };
}
/** Removes the examples and their papers, and nothing else. */
export async function removeSamples(workspaceId: string, actor: string) {
  return tx(async (c) => {
    const gone = await q<{ quote_id: string | null; invoice_id: string | null }>(`DELETE FROM open_orders WHERE workspace_id=$1 AND sample_name IS NOT NULL AND test RETURNING quote_id, invoice_id`, [workspaceId], c);
    await q(`DELETE FROM invoices WHERE workspace_id=$1 AND test AND id=ANY($2)`, [workspaceId, gone.flatMap((g) => [g.quote_id, g.invoice_id]).filter(Boolean)], c);
    await audit({ workspaceId, actor, action: "pack.samples_removed", entityType: "workspace", entityId: workspaceId, metadata: { orders: gone.length } }, c);
    return { removed: gone.length };
  });
}

// ---- quick replies ----------------------------------------------------------------------------------
export const ReplyInput = z.object({ id: z.string().uuid().nullable().default(null), title: z.string().trim().min(1).max(60), body: z.string().trim().min(1).max(1000) }).strict();
export type QuickReply = { id: string; title: string; body: string };
export const listReplies = (workspaceId: string) => q<QuickReply>(`SELECT id, title, body FROM quick_replies WHERE workspace_id=$1 ORDER BY created_at LIMIT 100`, [workspaceId]);
export async function saveReply(workspaceId: string, raw: unknown) {
  const b = ReplyInput.parse(raw);
  if (await q1(`SELECT 1 FROM quick_replies WHERE workspace_id=$1 AND lower(title)=lower($2) AND id IS DISTINCT FROM $3`, [workspaceId, b.title, b.id])) throw new AppError("SAME_NAME", "You already have a reply with that name", 409);
  if (!b.id && (await q1<{ n: number }>(`SELECT count(*)::int n FROM quick_replies WHERE workspace_id=$1`, [workspaceId]))!.n >= 100) throw new AppError("TOO_MANY", "Remove a reply before you add another", 409);
  const r = b.id ? await q1<{ id: string }>(`UPDATE quick_replies SET title=$3, body=$4 WHERE workspace_id=$1 AND id=$2 RETURNING id`, [workspaceId, b.id, b.title, b.body]) : await q1<{ id: string }>(`INSERT INTO quick_replies(workspace_id, title, body) VALUES ($1,$2,$3) RETURNING id`, [workspaceId, b.title, b.body]);
  if (!r) throw notFound("Reply");
  return r;
}
export async function removeReply(workspaceId: string, id: string) { if (!(await q1(`DELETE FROM quick_replies WHERE workspace_id=$1 AND id=$2 RETURNING id`, [workspaceId, id]))) throw notFound("Reply"); return { id }; }

// ---- measurements -----------------------------------------------------------------------------------
export const MEASURES = ["Chest or bust", "Waist", "Hips", "Shoulder", "Sleeve", "Neck", "Top length", "Trouser or skirt length", "Thigh"];
export const SizesInput = z.object({ contactId: z.string().uuid(), unit: z.enum(["in", "cm"]), sizes: z.array(z.object({ name: z.string().trim().min(1).max(40), value: z.number().min(0.5).max(400) }).strict()).max(30), note: z.string().trim().max(500).nullable().default(null) }).strict();
export type Sizes = { unit: "in" | "cm"; sizes: { name: string; value: number }[]; note: string | null; updated_at: Date };
/** Body measurements are only for people making the clothes. No agent tool reads them. */
export const getSizes = (workspaceId: string, contactId: string) => q1<Sizes>(`SELECT unit, sizes, note, updated_at FROM customer_measurements WHERE workspace_id=$1 AND contact_id=$2`, [workspaceId, contactId]);
export async function saveSizes(workspaceId: string, actor: string, raw: unknown) {
  const b = SizesInput.parse(raw);
  if (new Set(b.sizes.map((s) => s.name.toLowerCase())).size !== b.sizes.length) throw new AppError("SAME_NAME", "Two measurements have the same name", 422);
  if (!(await q1(`SELECT 1 FROM contacts WHERE workspace_id=$1 AND id=$2`, [workspaceId, b.contactId]))) throw notFound("Customer");
  if (!b.sizes.length && !b.note) await q(`DELETE FROM customer_measurements WHERE workspace_id=$1 AND contact_id=$2`, [workspaceId, b.contactId]);
  else await q(`INSERT INTO customer_measurements(contact_id, workspace_id, unit, sizes, note, updated_by) VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (contact_id) DO UPDATE SET unit=$3, sizes=$4, note=$5, updated_by=$6, updated_at=now()`, [b.contactId, workspaceId, b.unit, JSON.stringify(b.sizes), b.note || null, actor]);
  // The figures stay out of the audit log.
  await audit({ workspaceId, actor, action: "customer.measurements", entityType: "contact", entityId: b.contactId, metadata: { count: b.sizes.length } });
  return { ok: true };
}
