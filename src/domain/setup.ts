import { z } from "zod";
import { q, q1, tx } from "@/lib/db";
import { audit } from "@/lib/audit";
import { AppError, notFound } from "@/lib/errors";
import { CURRENCIES, type Currency } from "@/lib/minor";
import { saveStatement } from "@/agents/dna";
import { trackProduct } from "@/orders/stock";
import { Content, insertDoc, lockInvoice, markSent, publicUrl } from "@/payments/invoices";
import { getSettings, saveSettings } from "@/payments/records";
import { shareText } from "@/payments/reminders";
import { Birthday, ContactInput, upsertContact } from "./customers";
import { currencyOf } from "./signup";

/** Guided set-up. Everything here uses the same functions as the normal pages; it only asks for less. */
export type Setup = { business: "fashion" | "shop" | "services" | "other"; currency: Currency; signedUp: boolean; items: number; customers: number; pay: string | null; paystack: boolean; reminders: boolean; whatsapp: boolean; facts: string[]; invoice: { id: string; number: string } | null; site: boolean };
export async function setupOf(workspaceId: string): Promise<Setup> {
  const r = await q1<Omit<Setup, "invoice" | "business" | "currency"> & { business: Setup["business"] | null; currency: Currency | null; tz: string; invoice_id: string | null; number: string | null }>(`SELECT s.business, s.currency, w.timezone tz, s.signup_link_id IS NOT NULL "signedUp",
      (SELECT count(*)::int FROM products WHERE workspace_id=w.id AND status='ACTIVE' AND price IS NOT NULL) items, (SELECT count(*)::int FROM contacts WHERE workspace_id=w.id) customers,
      p.pay_details pay, COALESCE(p.reminders_on, false) reminders, EXISTS (SELECT 1 FROM payment_accounts WHERE workspace_id=w.id AND status='connected') paystack,
      EXISTS (SELECT 1 FROM messaging_channels WHERE workspace_id=w.id AND channel='whatsapp' AND status='ready') whatsapp,
      ARRAY(SELECT DISTINCT category FROM business_dna WHERE workspace_id=w.id AND certainty='verified' AND rejected_at IS NULL AND category IN ('location','hours')) facts,
      EXISTS (SELECT 1 FROM sites WHERE workspace_id=w.id) site, i.id invoice_id, i.number
    FROM workspaces w LEFT JOIN workspace_setup s ON s.workspace_id=w.id LEFT JOIN payment_settings p ON p.workspace_id=w.id
    LEFT JOIN LATERAL (SELECT id, number FROM invoices WHERE workspace_id=w.id AND kind='invoice' AND NOT test AND sent_at IS NOT NULL AND status<>'cancelled' ORDER BY sent_at LIMIT 1) i ON true WHERE w.id=$1`, [workspaceId]);
  if (!r) throw notFound("Workspace");
  const { invoice_id, number, tz, ...s } = r;
  return { ...s, business: r.business ?? "other", currency: r.currency ?? (currencyOf(tz) as Currency), invoice: invoice_id ? { id: invoice_id, number: number! } : null };
}
/** The three things a business needs before it can be paid. Everything else can wait. */
export const steps = (s: Setup) => [{ label: "Add what you sell", done: s.items > 0 }, { label: "Say where customers pay", done: Boolean(s.pay) || s.paystack }, { label: "Send your first invoice", done: Boolean(s.invoice) }];

const Price = z.number().int().min(1).max(1e13);
export const ItemsInput = z.object({ currency: z.enum(CURRENCIES), items: z.array(z.object({ name: z.string().trim().min(1).max(160), option: z.string().trim().max(80).default(""), price: Price, quantity: z.number().int().min(0).max(1_000_000).nullable().default(null) }).strict()).min(1).max(300) }).strict();
/** Adds only what is new. Sending the same list again, after a lost connection for example, changes nothing. */
export async function importItems(workspaceId: string, actor: string, raw: unknown) {
  const b = ItemsInput.parse(raw), groups = new Map<string, typeof b.items>();
  for (const i of b.items) { const k = i.name.toLowerCase(); groups.set(k, [...(groups.get(k) ?? []), i]); }
  const had = new Set((await q<{ n: string }>(`SELECT lower(name) n FROM products WHERE workspace_id=$1 AND status='ACTIVE' AND lower(name)=ANY($2)`, [workspaceId, [...groups.keys()]])).map((x) => x.n)), skipped: string[] = [];
  const fresh = [...groups.keys()].filter((k) => !had.has(k)).length;
  if (fresh) await (await import("./plan-limits")).assertRoom(workspaceId, "items", fresh);
  let added = 0;
  for (const [key, list] of groups) {
    const [first] = list as [(typeof list)[number]], names = new Set(list.map((x) => x.option.toLowerCase()));
    if (had.has(key)) { skipped.push(`${first.name}: already in Torch`); continue; }
    if (names.size !== list.length || (list.length > 1 && names.has("")) || list.length > 60) { skipped.push(`${first.name}: it is in the list more than once. Give each size or colour its own name.`); continue; }
    // Counting stock is only for things with a quantity. A service or custom work is just a name and a price.
    if (list.some((x) => x.quantity !== null || x.option)) await trackProduct(workspaceId, actor, { name: first.name, price: first.price, currency: b.currency, options: list.map((x) => ({ name: x.option, quantity: x.quantity ?? 0, price: x.price === first.price ? null : x.price })) });
    else await q(`INSERT INTO products(workspace_id, name, kind, price, currency) VALUES ($1,$2,'other',$3::numeric/100,$4)`, [workspaceId, first.name, first.price, b.currency]);
    added++;
  }
  await audit({ workspaceId, actor, action: "import.items", entityType: "workspace", entityId: workspaceId, metadata: { added, skipped: skipped.length } });
  return { added, skipped: skipped.slice(0, 20), already: skipped.length };
}

export const PeopleInput = z.object({ people: z.array(z.object({ name: z.string().trim().max(120).nullable(), phone: z.string().max(20).nullable(), email: z.string().max(254).nullable(), birthday: Birthday.optional() }).strict()).min(1).max(500) }).strict();
/** Someone who is already a customer is left exactly as they are, but a missing birthday is filled in. An import is never permission to send marketing. */
export async function importPeople(workspaceId: string, actor: string, raw: unknown) {
  const b = PeopleInput.parse(raw), people = b.people.map((p) => ContactInput.parse({ ...p, name: p.name || null }));
  return tx(async (c) => {
    let added = 0, birthdays = 0;
    for (const p of people) {
      if (await q1(`SELECT 1 FROM contacts WHERE workspace_id=$1 AND ((email IS NOT NULL AND email=$2) OR (phone IS NOT NULL AND phone=$3))`, [workspaceId, p.email, p.phone], c)) {
        if (p.birthday) birthdays += (await q(`UPDATE contacts SET birthday=$4, updated_at=now() WHERE workspace_id=$1 AND birthday IS NULL AND ((email IS NOT NULL AND email=$2) OR (phone IS NOT NULL AND phone=$3)) RETURNING id`, [workspaceId, p.email, p.phone, p.birthday], c)).length;
        continue;
      }
      await upsertContact(workspaceId, actor, { name: p.name, phone: p.phone, email: p.email, birthday: p.birthday ?? null }, "import", c); added++;
    }
    await audit({ workspaceId, actor, action: "import.people", entityType: "workspace", entityId: workspaceId, metadata: { added, already: people.length - added } }, c);
    return { added, already: people.length - added, birthdays };
  });
}

export const PayInput = z.object({ bank: z.string().trim().min(2, "Write the name of the bank").max(80), number: z.string().trim().regex(/^[\d ]{6,20}$/, "Check the account number"), name: z.string().trim().min(2, "Write the name on the account").max(120), remind: z.boolean() }).strict();
export async function savePay(workspaceId: string, userId: string, raw: unknown) {
  const b = PayInput.parse(raw), s = await getSettings(workspaceId);
  await saveSettings(workspaceId, userId, { remindersOn: b.remind, receiptsOn: b.remind || s.receipts_on, reminderDays: s.reminder_days, payDetails: `${b.bank}\nAccount number: ${b.number.replace(/ /g, "")}\nAccount name: ${b.name}` });
}
export const FactsInput = z.object({ location: z.string().trim().max(600), hours: z.string().trim().max(600) }).strict().refine((x) => x.location.length >= 3 || x.hours.length >= 3, "Write your address or your opening hours");
export async function saveFacts(workspaceId: string, userId: string, raw: unknown) {
  const b = FactsInput.parse(raw);
  for (const category of ["location", "hours"] as const) if (b[category].length >= 3) await saveStatement(workspaceId, userId, { category, statement: b[category] });
}

export const FirstInput = z.object({ name: z.string().trim().min(1, "Write the customer's name").max(120), phone: z.string().regex(/^\+[1-9]\d{6,14}$/, "Check the phone number"), item: z.string().trim().min(1, "Choose or write what they are buying").max(160), productId: z.string().uuid().nullable(), quantity: z.number().int().min(1).max(10_000), price: Price }).strict();
/** One step from a name and an item to an invoice that can be shared. A second tap gives the same invoice, not another one. */
export async function firstInvoice(workspaceId: string, userId: string, raw: unknown) {
  const b = FirstInput.parse(raw), actor = `user:${userId}`, now = await setupOf(workspaceId);
  const id = await tx(async (c) => {
    await q(`INSERT INTO workspace_setup(workspace_id, business, currency) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING`, [workspaceId, now.business, now.currency], c);
    const s = (await q1<{ first_invoice_id: string | null }>(`SELECT first_invoice_id FROM workspace_setup WHERE workspace_id=$1 FOR UPDATE`, [workspaceId], c))!;
    if (s.first_invoice_id) return s.first_invoice_id;
    if (b.productId && !(await q1(`SELECT 1 FROM products WHERE workspace_id=$1 AND id=$2`, [workspaceId, b.productId], c))) throw notFound("Product");
    const { contact } = await upsertContact(workspaceId, actor, { name: b.name, phone: b.phone }, "owner", c);
    const inv = await insertDoc(c, workspaceId, actor, { kind: "invoice", contactId: contact.id, currency: now.currency, test: false, content: Content.parse({ items: [{ name: b.item, quantity: b.quantity, unitPrice: b.price, productId: b.productId }] }), sourceType: null, sourceId: null });
    await markSent(c, workspaceId, actor, inv);
    await q(`UPDATE workspace_setup SET first_invoice_id=$2, first_invoice_at=now() WHERE workspace_id=$1`, [workspaceId, inv], c);
    return inv;
  });
  return shareOf(workspaceId, id);
}
export async function shareOf(workspaceId: string, id: string) {
  const w = (await q1<{ name: string }>(`SELECT name FROM workspaces WHERE id=$1`, [workspaceId]))!, i = await tx((c) => lockInvoice(c, workspaceId, id)), who = i.contact_id ? await q1<{ name: string | null; phone: string | null }>(`SELECT name, phone FROM contacts WHERE id=$1`, [i.contact_id]) : null;
  if (i.status === "cancelled") throw new AppError("CANCELLED", "This invoice was cancelled. Make a new one under Money.", 409);
  const text = shareText(i, w.name, who?.name ?? null);
  return { id, number: i.number, url: publicUrl(i), text, whatsapp: who?.phone ? `https://wa.me/${who.phone.replace(/\D/g, "")}?text=${encodeURIComponent(text)}` : null };
}
