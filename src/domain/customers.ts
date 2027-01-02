import { z } from "zod";
import type { PoolClient } from "pg";
import { q, q1, tx, type Queryable } from "@/lib/db";
import { AppError, notFound } from "@/lib/errors";
import { audit } from "@/lib/audit";
import { isMonthDay, monthDayText } from "@/lib/month-day";

/**
 * Unified customer intelligence (specialist agents S1). One brand-scoped record per person, an append-only consent
 * history, a suppression list that outlives deletion, an interaction timeline, deterministic lead scoring, a sales
 * pipeline and rule-based segments. AI agents only ever see masked contact details (see `masked`).
 */
export const LIFECYCLES = ["subscriber", "lead", "customer", "churned"] as const;
export const STAGES = ["new", "qualified", "proposal", "negotiation", "won", "lost"] as const;
export type Channel = "email" | "whatsapp";
export type Purpose = "marketing" | "service";

/** Day and month, never the year: a greeting needs no age. */
export const Birthday = z.string().refine(isMonthDay, "Choose the day and the month of the birthday");
export const ContactInput = z.object({
  email: z.string().trim().toLowerCase().email().max(254).nullable().default(null),
  phone: z.string().trim().regex(/^\+[1-9][0-9]{6,14}$/, "Phone must be in international format, e.g. +2348012345678").nullable().default(null),
  name: z.string().trim().max(120).nullable().default(null),
  company: z.string().trim().max(120).nullable().default(null),
  lifecycle: z.enum(LIFECYCLES).optional(),
  tags: z.array(z.string().trim().toLowerCase().regex(/^[a-z0-9][a-z0-9 _-]{0,29}$/)).max(20).optional(),
  notes: z.string().trim().max(4000).nullable().optional(),
  birthday: Birthday.nullable().optional(),
}).strict().refine((x) => x.email || x.phone, "Give an email address or a phone number");

export type ContactRow = { id: string; workspace_id: string; email: string | null; phone: string | null; name: string | null; company: string | null; source: string; lifecycle: string; score: number; tags: string[]; notes: string | null; birthday: string | null; last_activity_at: Date | null; created_at: Date; updated_at: Date };

export const maskEmail = (e: string | null) => { if (!e) return null; const [u, d] = e.split("@"); return `${u!.slice(0, 1)}***@${d}`; };
export const maskPhone = (p: string | null) => (p ? `${p.slice(0, 4)}•••${p.slice(-2)}` : null);
/** The only contact shape AI agents receive: no full email or phone number. */
export const masked = (c: ContactRow) => ({ id: c.id, name: c.name, company: c.company, email: maskEmail(c.email), phone: maskPhone(c.phone), lifecycle: c.lifecycle, score: c.score, tags: c.tags, lastActivityAt: c.last_activity_at });

/** Starts "tag added" sequences for newly added tags. */
export async function tagsAdded(workspaceId: string, contactId: string, tags: string[], c?: PoolClient) {
  if (!tags.length) return;
  const { enrollFor } = await import("@/messaging/core");
  for (const t of tags) await enrollFor(workspaceId, contactId, "tag_added", t, c);
}

export async function upsertContact(workspaceId: string, actor: string, raw: unknown, source: "owner" | "import" | "signup" | "webhook" | "whatsapp" | "order", c?: PoolClient) {
  const i = ContactInput.parse(raw);
  const existing = await q1<ContactRow>(`SELECT * FROM contacts WHERE workspace_id=$1 AND ((email IS NOT NULL AND email=$2) OR (phone IS NOT NULL AND phone=$3)) ORDER BY created_at LIMIT 1`, [workspaceId, i.email, i.phone], c);
  if (existing) {
    const r = await q1<ContactRow>(`UPDATE contacts SET email=COALESCE(email,$2), phone=COALESCE(phone,$3), name=COALESCE($4,name), company=COALESCE($5,company), lifecycle=COALESCE($6,lifecycle),
       tags=CASE WHEN $7::text[] IS NULL THEN tags ELSE ARRAY(SELECT DISTINCT unnest(tags || $7::text[])) END, notes=COALESCE($8,notes), birthday=COALESCE(birthday,$9), updated_at=now() WHERE id=$1 RETURNING *`,
      [existing.id, i.email, i.phone, i.name, i.company, i.lifecycle ?? null, i.tags ?? null, i.notes ?? null, i.birthday ?? null], c);
    await tagsAdded(workspaceId, existing.id, (i.tags ?? []).filter((t) => !existing.tags.includes(t)), c);
    return { contact: r!, created: false };
  }
  const r = await q1<ContactRow>(`INSERT INTO contacts(workspace_id, email, phone, name, company, source, lifecycle, tags, notes, birthday) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
    [workspaceId, i.email, i.phone, i.name, i.company, source, i.lifecycle ?? (source === "signup" ? "subscriber" : "lead"), i.tags ?? [], i.notes ?? null, i.birthday ?? null], c);
  await audit({ workspaceId, actor, action: "contact.create", entityType: "contact", entityId: r!.id, metadata: { source } }, c);
  await tagsAdded(workspaceId, r!.id, i.tags ?? [], c);
  return { contact: r!, created: true };
}

export async function getContact(workspaceId: string, id: string, c?: Queryable) {
  const r = await q1<ContactRow>(`SELECT * FROM contacts WHERE workspace_id=$1 AND id=$2`, [workspaceId, id], c as never);
  if (!r) throw notFound("Contact");
  return r;
}

export async function searchContacts(workspaceId: string, f: { query?: string; lifecycle?: string; tag?: string; minScore?: number; limit?: number } = {}) {
  const like = f.query ? `%${f.query.replace(/[\\%_]/g, (x) => `\\${x}`)}%` : null;
  return q<ContactRow>(`SELECT * FROM contacts WHERE workspace_id=$1 AND ($2::text IS NULL OR email ILIKE $2 OR phone ILIKE $2 OR name ILIKE $2 OR company ILIKE $2)
      AND ($3::text IS NULL OR lifecycle=$3) AND ($4::text IS NULL OR $4 = ANY(tags)) AND score >= $5 ORDER BY score DESC, updated_at DESC LIMIT $6`,
    [workspaceId, like, f.lifecycle ?? null, f.tag ?? null, f.minScore ?? -1000, Math.min(f.limit ?? 50, 200)]);
}

// ---- consent & suppression -----------------------------------------------------------------------
export const ConsentInput = z.object({
  channel: z.enum(["email", "whatsapp"]), purpose: z.enum(["marketing", "service"]), status: z.enum(["granted", "withdrawn"]),
  source: z.string().trim().min(2).max(80), evidence: z.string().trim().min(5, "Describe how consent was given (form wording, date, place)").max(1000),
}).strict();

export async function recordConsent(workspaceId: string, actor: string, contactId: string, raw: unknown, c?: PoolClient) {
  const i = ConsentInput.parse(raw);
  const contact = await getContact(workspaceId, contactId, c);
  if (i.channel === "email" && !contact.email) throw new AppError("NO_EMAIL", "This contact has no email address", 422);
  if (i.channel === "whatsapp" && !contact.phone) throw new AppError("NO_PHONE", "This contact has no phone number", 422);
  await q(`INSERT INTO consents(workspace_id, contact_id, channel, purpose, status, source, evidence, recorded_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
    [workspaceId, contactId, i.channel, i.purpose, i.status, i.source, i.evidence, actor], c);
  if (i.status === "granted" && i.purpose === "marketing") {
    const address = i.channel === "email" ? contact.email! : contact.phone!;
    // A new, explicit opt-in lifts a previous unsubscribe (never a bounce or complaint).
    await q(`DELETE FROM suppressions WHERE workspace_id=$1 AND channel=$2 AND address=$3 AND reason IN ('unsubscribed','stop')`, [workspaceId, i.channel, address], c);
  }
  await logInteraction(workspaceId, contactId, `consent_${i.status}`, `${i.channel} ${i.purpose} consent ${i.status} (${i.source})`, { refType: "consent" }, c);
  await audit({ workspaceId, actor, action: `consent.${i.status}`, entityType: "contact", entityId: contactId, metadata: { channel: i.channel, purpose: i.purpose, source: i.source } }, c);
}

export async function consentState(contactId: string, c?: Queryable) {
  const rows = await q<{ channel: Channel; purpose: Purpose; status: string; source: string; evidence: string; recorded_at: Date }>(
    `SELECT DISTINCT ON (channel, purpose) channel, purpose, status, source, evidence, recorded_at FROM consents WHERE contact_id=$1 ORDER BY channel, purpose, recorded_at DESC`, [contactId], c as never);
  return rows;
}

export async function suppress(workspaceId: string, channel: Channel, address: string, reason: "unsubscribed" | "bounced" | "complaint" | "manual" | "stop", c?: PoolClient) {
  await q(`INSERT INTO suppressions(workspace_id, channel, address, reason) VALUES ($1,$2,$3,$4) ON CONFLICT (workspace_id, channel, address) DO UPDATE SET reason=CASE WHEN suppressions.reason IN ('bounced','complaint') THEN suppressions.reason ELSE EXCLUDED.reason END`, [workspaceId, channel, address.toLowerCase(), reason], c);
}
export const isSuppressed = async (workspaceId: string, channel: Channel, address: string, c?: Queryable) =>
  Boolean(await q1(`SELECT 1 FROM suppressions WHERE workspace_id=$1 AND channel=$2 AND address=$3`, [workspaceId, channel, address.toLowerCase()], c as never));

/** The single gate every outbound message passes: current consent for the purpose and no suppression. */
export async function canMessage(workspaceId: string, contactId: string, channel: Channel, purpose: Purpose, c?: Queryable): Promise<{ ok: true; address: string } | { ok: false; reason: string }> {
  const contact = await getContact(workspaceId, contactId, c);
  const address = channel === "email" ? contact.email : contact.phone;
  if (!address) return { ok: false, reason: channel === "email" ? "No email address" : "No phone number" };
  if (await isSuppressed(workspaceId, channel, address, c)) return { ok: false, reason: "Address is on the suppression list (unsubscribed, STOP, bounced or complaint)" };
  const consent = (await consentState(contactId, c)).find((x) => x.channel === channel && x.purpose === purpose);
  if (!consent || consent.status !== "granted") return { ok: false, reason: `No ${channel} ${purpose} consent on record` };
  return { ok: true, address };
}

// ---- interactions & lead scoring --------------------------------------------------------------------
const WEIGHTS: Record<string, { w: number; cap?: number }> = {
  signup: { w: 10 }, email_open: { w: 3, cap: 15 }, email_click: { w: 8, cap: 24 }, wa_inbound: { w: 12, cap: 36 }, wa_read: { w: 2, cap: 10 },
  order: { w: 25, cap: 75 }, conversion: { w: 25, cap: 75 }, deal_qualified: { w: 20 }, ticket_opened: { w: 2, cap: 6 },
  email_bounce: { w: -20 }, unsubscribed: { w: -10 },
};

export async function logInteraction(workspaceId: string, contactId: string, kind: string, summary: string, ref: { refType?: string; refId?: string; data?: Record<string, unknown>; at?: Date } = {}, c?: PoolClient) {
  await q(`INSERT INTO interactions(workspace_id, contact_id, kind, summary, ref_type, ref_id, data, occurred_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
    [workspaceId, contactId, kind, summary.slice(0, 500), ref.refType ?? null, ref.refId ?? null, JSON.stringify(ref.data ?? {}), ref.at ?? new Date()], c);
  await q(`UPDATE contacts SET last_activity_at=GREATEST(COALESCE(last_activity_at, 'epoch'), $2), updated_at=now() WHERE id=$1`, [contactId, ref.at ?? new Date()], c);
  if (WEIGHTS[kind]) await rescore(contactId, c);
  if (kind === "signup") { const { enrollFor } = await import("@/messaging/core"); await enrollFor(workspaceId, contactId, "signup", undefined, c); }
}

/** Deterministic score from the last 90 days of interactions; returns the explanation agents show. */
export async function rescore(contactId: string, c?: Queryable) {
  const rows = await q<{ kind: string; n: number }>(`SELECT kind, count(*)::int n FROM interactions WHERE contact_id=$1 AND occurred_at > now() - interval '90 days' GROUP BY kind`, [contactId], c as never);
  const parts = rows.filter((r) => WEIGHTS[r.kind]).map((r) => { const w = WEIGHTS[r.kind]!; const pts = w.w * r.n; return { kind: r.kind, n: r.n, points: w.cap ? Math.min(pts, w.cap) : pts }; });
  const score = Math.max(-50, Math.min(200, parts.reduce((a, p) => a + p.points, 0)));
  await q(`UPDATE contacts SET score=$2 WHERE id=$1`, [contactId, score], c as never);
  return { score, parts };
}

export async function timeline(workspaceId: string, contactId: string, limit = 50) {
  return q<{ kind: string; summary: string; occurred_at: Date; ref_type: string | null; ref_id: string | null }>(`SELECT kind, summary, occurred_at, ref_type, ref_id FROM interactions WHERE workspace_id=$1 AND contact_id=$2 ORDER BY occurred_at DESC LIMIT $3`, [workspaceId, contactId, limit]);
}

// ---- pipeline -------------------------------------------------------------------------------------
export const DealInput = z.object({ contactId: z.string().uuid(), title: z.string().trim().min(1).max(160), value: z.number().min(0).max(1e10).nullable().default(null), currency: z.string().regex(/^[A-Z]{3}$/).nullable().default(null), expectedClose: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().default(null) }).strict();

export async function createDeal(workspaceId: string, actor: string, raw: unknown) {
  const i = DealInput.parse(raw);
  await getContact(workspaceId, i.contactId);
  return tx(async (c) => {
    const r = await q1<{ id: string }>(`INSERT INTO deals(workspace_id, contact_id, title, value, currency, expected_close, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`, [workspaceId, i.contactId, i.title, i.value, i.currency, i.expectedClose, actor], c);
    await logInteraction(workspaceId, i.contactId, "deal_created", `Deal "${i.title}" opened`, { refType: "deal", refId: r!.id }, c);
    await audit({ workspaceId, actor, action: "deal.create", entityType: "deal", entityId: r!.id }, c);
    return { id: r!.id };
  });
}

export async function moveDeal(workspaceId: string, actor: string, id: string, stage: (typeof STAGES)[number], lostReason?: string) {
  return tx(async (c) => {
    const d = await q1<{ contact_id: string; stage: string; title: string }>(`SELECT contact_id, stage, title FROM deals WHERE workspace_id=$1 AND id=$2 FOR UPDATE`, [workspaceId, id], c);
    if (!d) throw notFound("Deal");
    if (["won", "lost"].includes(d.stage)) throw new AppError("DEAL_CLOSED", "This deal is already closed", 409);
    await q(`UPDATE deals SET stage=$3, lost_reason=$4, closed_at=CASE WHEN $3 IN ('won','lost') THEN now() END, updated_at=now() WHERE workspace_id=$1 AND id=$2`, [workspaceId, id, stage, stage === "lost" ? lostReason ?? null : null], c);
    if (stage === "won") {
      await q(`UPDATE contacts SET lifecycle='customer', updated_at=now() WHERE id=$1`, [d.contact_id], c);
      const { enrollFor } = await import("@/messaging/core");
      await enrollFor(workspaceId, d.contact_id, "became_customer", undefined, c);
    }
    await logInteraction(workspaceId, d.contact_id, stage === "qualified" ? "deal_qualified" : "deal_stage", `Deal "${d.title}" moved to ${stage}`, { refType: "deal", refId: id }, c);
    await audit({ workspaceId, actor, action: "deal.stage", entityType: "deal", entityId: id, metadata: { from: d.stage, to: stage } }, c);
  });
}

export async function pipeline(workspaceId: string) {
  const deals = await q<{ id: string; title: string; value: string | null; currency: string | null; stage: string; contact_id: string; contact_name: string | null; contact_email: string | null; expected_close: string | null; updated_at: Date }>(
    `SELECT d.id, d.title, d.value::text, d.currency, d.stage, d.contact_id, c.name contact_name, c.email contact_email, to_char(d.expected_close,'YYYY-MM-DD') expected_close, d.updated_at
       FROM deals d JOIN contacts c ON c.id=d.contact_id WHERE d.workspace_id=$1 ORDER BY d.updated_at DESC LIMIT 300`, [workspaceId]);
  const closed = deals.filter((d) => ["won", "lost"].includes(d.stage));
  return {
    deals,
    stages: STAGES.map((s) => { const list = deals.filter((d) => d.stage === s); const byCur: Record<string, number> = {}; for (const d of list) if (d.value && d.currency) byCur[d.currency] = (byCur[d.currency] ?? 0) + Number(d.value); return { stage: s, count: list.length, value: byCur }; }),
    winRate: closed.length ? closed.filter((d) => d.stage === "won").length / closed.length : null,
  };
}

// ---- segments -------------------------------------------------------------------------------------
export const SegmentRules = z.object({
  lifecycle: z.array(z.enum(LIFECYCLES)).optional(),
  tagsAny: z.array(z.string().max(30)).max(10).optional(),
  minScore: z.number().int().min(-50).max(200).optional(),
  consent: z.object({ channel: z.enum(["email", "whatsapp"]), purpose: z.enum(["marketing", "service"]) }).strict().optional(),
  activeWithinDays: z.number().int().min(1).max(730).optional(),
  inactiveForDays: z.number().int().min(1).max(730).optional().describe("no contact of any kind for this many days"),
  notBoughtForDays: z.number().int().min(1).max(730).optional().describe("bought before, but not in this many days"),
  boughtWithinDays: z.number().int().min(1).max(730).optional(),
  notMessagedForDays: z.number().int().min(1).max(365).optional().describe("got no marketing message from us in this many days"),
  birthdayOn: z.string().refine((x) => x === "today" || isMonthDay(x), '"today", or a day as MM-DD').optional().describe('"today": customers whose birthday is on the day it runs'),
}).strict();
export type SegmentRulesT = z.infer<typeof SegmentRules>;

/** The rules in words, for the person who approves. */
export function rulesText(r: SegmentRulesT): string {
  const l = [r.birthdayOn && `have their birthday ${r.birthdayOn === "today" ? "on that day" : `on ${monthDayText(r.birthdayOn)}`}`, r.lifecycle?.length && `are saved as ${r.lifecycle.join(" or ").replace(/_/g, " ")}`, r.tagsAny?.length && `are tagged ${r.tagsAny.join(" or ")}`, r.minScore !== undefined && `have a score of at least ${r.minScore}`, r.notBoughtForDays && `bought before, but not in the last ${r.notBoughtForDays} days`, r.boughtWithinDays && `bought in the last ${r.boughtWithinDays} days`,
    r.inactiveForDays && `had no contact for ${r.inactiveForDays} days`, r.activeWithinDays && `were in contact in the last ${r.activeWithinDays} days`, r.notMessagedForDays && `got no offer from you in the last ${r.notMessagedForDays} days`].filter(Boolean);
  return l.length ? `customers who ${l.join(", and ")}` : "everyone who agreed to get messages";
}
/** Paid orders, paid invoices and orders of a connected store. Practice and refunded ones never count. */
const BOUGHT = `(SELECT max(at) FROM (SELECT o.paid_at at FROM open_orders o WHERE o.contact_id=c.id AND NOT o.test AND o.status<>'cancelled' UNION ALL SELECT i.paid_at FROM invoices i WHERE i.contact_id=c.id AND i.kind='invoice' AND NOT i.test AND i.status='paid' UNION ALL SELECT s.occurred_at FROM commerce_orders s WHERE s.contact_id=c.id AND s.status='paid') b)`;
export async function segmentContacts(workspaceId: string, raw: unknown, limit = 5000, c?: Queryable, /** Looks at this one person only. */ only?: string) {
  const r = SegmentRules.parse(raw), one = only ? ` AND c.id='${z.string().uuid().parse(only)}'` : "";
  const days = (n: number) => `now() - make_interval(days => ${Math.trunc(n)})`; // checked numbers from the schema above
  // Who was born on 29 February is greeted on the 28th in other years.
  const here = `(SELECT now() AT TIME ZONE w.timezone FROM workspaces w WHERE w.id=c.workspace_id)`, day = r.birthdayOn === "today" ? `to_char(${here},'MM-DD')` : `'${r.birthdayOn}'`;
  const bought = [r.birthdayOn && `(c.birthday=${day} OR (c.birthday='02-29' AND ${day}='02-28' AND to_char(make_date(extract(year FROM ${here})::int,2,28)+1,'MM-DD')='03-01'))`, r.notBoughtForDays && `${BOUGHT} < ${days(r.notBoughtForDays)}`, r.boughtWithinDays && `${BOUGHT} >= ${days(r.boughtWithinDays)}`, r.notMessagedForDays && `NOT EXISTS (SELECT 1 FROM outbound_messages m WHERE m.contact_id=c.id AND m.purpose='marketing' AND m.status IN ('sent','delivered','read') AND m.sent_at > ${days(r.notMessagedForDays)})`].filter(Boolean).map((x) => ` AND ${x}`).join("");
  const consentJoin = r.consent ? `AND EXISTS (SELECT 1 FROM (SELECT DISTINCT ON (channel, purpose) status FROM consents k WHERE k.contact_id=c.id AND k.channel=$7 AND k.purpose=$8 ORDER BY channel, purpose, recorded_at DESC) s WHERE s.status='granted')
     AND NOT EXISTS (SELECT 1 FROM suppressions x WHERE x.workspace_id=c.workspace_id AND x.channel=$7 AND x.address = CASE WHEN $7='email' THEN c.email ELSE c.phone END)` : "";
  return q<ContactRow>(`SELECT c.* FROM contacts c WHERE c.workspace_id=$1 AND ($2::text[] IS NULL OR c.lifecycle = ANY($2)) AND ($3::text[] IS NULL OR c.tags && $3) AND c.score >= $4
      AND ($5::int IS NULL OR c.last_activity_at > now() - make_interval(days => $5)) AND ($6::int IS NULL OR COALESCE(c.last_activity_at, c.created_at) < now() - make_interval(days => $6))${bought} ${consentJoin}${one}
      ORDER BY c.score DESC LIMIT ${Math.min(limit, 20000)}`,
    [workspaceId, r.lifecycle ?? null, r.tagsAny ?? null, r.minScore ?? -1000, r.activeWithinDays ?? null, r.inactiveForDays ?? null, ...(r.consent ? [r.consent.channel, r.consent.purpose] : [])], c as never);
}

export async function saveSegment(workspaceId: string, actor: string, name: string, raw: unknown) {
  const rules = SegmentRules.parse(raw);
  const r = await q1<{ id: string }>(`INSERT INTO segments(workspace_id, name, rules, created_by) VALUES ($1,$2,$3,$4) ON CONFLICT (workspace_id, name) DO UPDATE SET rules=EXCLUDED.rules RETURNING id`, [workspaceId, name.trim().slice(0, 80), JSON.stringify(rules), actor]);
  await audit({ workspaceId, actor, action: "segment.save", entityType: "segment", entityId: r!.id });
  return { id: r!.id };
}
export const listSegments = (workspaceId: string) => q<{ id: string; name: string; rules: SegmentRulesT; created_at: Date }>(`SELECT id, name, rules, created_at FROM segments WHERE workspace_id=$1 ORDER BY name`, [workspaceId]);

// ---- imports, export and erasure -------------------------------------------------------------------
/** Imports consented waiting-list sign-ups as subscribers with email marketing consent (evidence = the consent text they ticked). */
export type Signup = { id: string; email: string; name: string | null; consent_text: string; created_at: Date; launch: string };
/** One person from a waiting list, with the words they agreed to. Doing it again adds nothing. A "send me nothing" from before stays in force. */
export async function bringSignup(c: PoolClient, workspaceId: string, actor: string, s: Signup) {
  const { contact, created } = await upsertContact(workspaceId, actor, { email: s.email, name: s.name }, "signup", c);
  if (await q1(`SELECT 1 FROM interactions WHERE contact_id=$1 AND kind='signup' AND ref_id=$2`, [contact.id, s.id], c)) return { contactId: contact.id, created };
  await q(`INSERT INTO consents(workspace_id, contact_id, channel, purpose, status, source, evidence, recorded_by, recorded_at) VALUES ($1,$2,'email','marketing','granted',$3,$4,$5,$6)`,
    [workspaceId, contact.id, launchSource(s.launch), `Ticked: "${s.consent_text}"`.slice(0, 1000), actor, s.created_at], c);
  await logInteraction(workspaceId, contact.id, "signup", `Joined the "${s.launch}" waiting list`, { refType: "launch_signup", refId: s.id, at: s.created_at }, c);
  return { contactId: contact.id, created };
}
const launchSource = (launch: string) => `launch page: ${launch}`.slice(0, 80);
/** Someone took their address off a waiting list. If that list is why they get offers, the offers stop too. */
export async function leftList(c: PoolClient, workspaceId: string, email: string, launch: string) {
  const r = await q1<{ id: string; status: string; source: string }>(`SELECT c.id, s.status, s.source FROM contacts c JOIN LATERAL (SELECT status, source FROM consents WHERE contact_id=c.id AND channel='email' AND purpose='marketing' ORDER BY recorded_at DESC LIMIT 1) s ON true WHERE c.workspace_id=$1 AND lower(c.email)=lower($2)`, [workspaceId, email], c);
  if (r?.status === "granted" && r.source === launchSource(launch)) await q(`INSERT INTO consents(workspace_id, contact_id, channel, purpose, status, source, evidence, recorded_by) VALUES ($1,$2,'email','marketing','withdrawn',$3,'Left the waiting list with their own link','system')`, [workspaceId, r.id, r.source], c);
}
export async function importLaunchSignups(workspaceId: string, actor: string) {
  const rows = await q<Signup>(
    `SELECT s.id, s.email, s.name, s.consent_text, s.created_at, l.name launch FROM launch_signups s JOIN launches l ON l.id=s.launch_id WHERE s.workspace_id=$1`, [workspaceId]);
  let created = 0;
  for (const s of rows) if ((await tx((c) => bringSignup(c, workspaceId, actor, s))).created) created++;
  await audit({ workspaceId, actor, action: "contacts.import_signups", entityType: "workspace", entityId: workspaceId, metadata: { rows: rows.length, created } });
  return { scanned: rows.length, created };
}

export async function exportContact(workspaceId: string, id: string) {
  const c = await getContact(workspaceId, id);
  return { contact: c, consents: await q(`SELECT channel, purpose, status, source, evidence, recorded_by, recorded_at FROM consents WHERE contact_id=$1 ORDER BY recorded_at`, [id]),
    interactions: await timeline(workspaceId, id, 1000), measurements: await q(`SELECT unit, sizes, note, updated_at FROM customer_measurements WHERE contact_id=$1`, [id]), deals: await q(`SELECT title, value, currency, stage, created_at, closed_at FROM deals WHERE contact_id=$1`, [id]),
    chats: await q(`SELECT t.channel, m.direction, m.at, m.body, m.media_kind, m.transcript FROM inbox_messages m JOIN inbox_threads t ON t.id=m.thread_id WHERE t.contact_id=$1 ORDER BY m.at`, [id]),
    sent: await q(`SELECT channel, purpose, address, subject, body, status, queued_at, sent_at FROM outbound_messages WHERE contact_id=$1 ORDER BY queued_at`, [id]),
    orders: await q(`SELECT o.number, o.status, o.currency, o.subtotal::text, o.discount::text, o.address, o.created_at, (SELECT json_agg(json_build_object('name', i.name, 'quantity', i.quantity)) FROM open_order_items i WHERE i.order_id=o.id) items FROM open_orders o WHERE o.contact_id=$1 AND NOT o.test ORDER BY o.created_at`, [id]),
    invoices: await q(`SELECT i.kind, i.number, i.status, i.currency, i.total::text, i.received::text, i.refunded::text, i.sent_at, i.paid_at, v.content->'items' items FROM invoices i LEFT JOIN invoice_versions v ON v.invoice_id=i.id AND v.version=i.sent_version WHERE i.contact_id=$1 AND NOT i.test AND i.sent_at IS NOT NULL ORDER BY i.created_at`, [id]),
    bookings: await q(`SELECT starts_at, ends_at, status FROM bookings WHERE contact_id=$1 ORDER BY starts_at`, [id]), forms: await q(`SELECT answers, created_at FROM site_submissions WHERE contact_id=$1 ORDER BY created_at`, [id]) };
}

/** Erasure: deletes the person and their history. Unsubscribes/STOPs stay on the suppression list (needed to honour them). */
export async function eraseContact(workspaceId: string, actor: string, id: string) {
  const c = await getContact(workspaceId, id);
  await (await import("@/messaging/meta")).eraseMedia(workspaceId, id);
  await q(`UPDATE open_orders SET address=NULL, work_note=NULL WHERE workspace_id=$1 AND contact_id=$2`, [workspaceId, id]);
  if (c.email) {
    await q(`UPDATE partner_messages SET sent_to=NULL WHERE workspace_id=$1 AND sent_to=$2`, [workspaceId, c.email]);
    await q(`UPDATE partner_events SET summary=replace(summary, $2, 'an erased address') WHERE workspace_id=$1 AND position($2 in summary) > 0`, [workspaceId, c.email]);
    await q(`UPDATE partners SET status_basis=replace(status_basis, $2, 'an erased address') WHERE workspace_id=$1 AND position($2 in status_basis) > 0`, [workspaceId, c.email]);
  }
  await q(`UPDATE partners SET contact_name=NULL, contact_email=NULL, contact_from=NULL WHERE workspace_id=$1 AND (contact_id=$2 OR contact_email=$3)`, [workspaceId, id, c.email]);
  await (await import("./forget")).forgetTraces(workspaceId, c);
  await q(`DELETE FROM contacts WHERE workspace_id=$1 AND id=$2`, [workspaceId, id]);
  const agents = await (await import("@/agents/own-memory")).forgetPerson(workspaceId, c);
  await audit({ workspaceId, actor, action: "contact.erase", entityType: "contact", entityId: id, metadata: { agents, hadEmail: Boolean(c.email), hadPhone: Boolean(c.phone) } });
}

/** Set or taken out by a person on the customer's page. */
export async function setBirthday(workspaceId: string, actor: string, id: string, birthday: string | null) {
  if (!(await q1(`UPDATE contacts SET birthday=$3, updated_at=now() WHERE workspace_id=$1 AND id=$2 RETURNING id`, [workspaceId, id, birthday]))) throw notFound("Contact");
  await audit({ workspaceId, actor, action: birthday ? "contact.birthday_set" : "contact.birthday_removed", entityType: "contact", entityId: id });
}
