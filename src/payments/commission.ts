import type { PoolClient } from "pg";
import { z } from "zod";
import { audit, notify } from "@/lib/audit";
import { q, q1, tx } from "@/lib/db";
import { AppError, notFound } from "@/lib/errors";
import { phoneOf } from "@/lib/intake";
import { divide, earned, percent, periodOf, type Rule, type Term, type Terms } from "@/lib/commission";
import { CURRENCIES, show } from "@/lib/minor";
import type { Role } from "@/lib/roles";
import { listTeam } from "@/domain/team";
import { tellSeller } from "./commission-messages";
import { lockInvoice, type ContentT, type Invoice } from "./invoices";

/**
 * Commission. Rules:
 *  - Rates are the owner's data (`commission_rules`), never in the code. A sale keeps a copy, so a new rate never changes an old sale.
 *  - What someone should have earned is always worked out again from the confirmed money (`syncSale`, `syncBonuses`), and only the difference
 *    is written. So a repeated event writes nothing, and a refund or a cancelled sale takes back exactly what it should.
 *  - A manager approves, a person pays outside Torch and writes it down. There is no code here that can move money.
 *  - Nobody but an owner decides about their own commission. No agent decides anything.
 */
export type Counts = "each" | "full";
export type Seller = { id: string; user_id: string | null; name: string; phone: string | null; email: string | null; may_message: boolean; active: boolean };
export type Who = { id: string; role: Role };
export type Status = "pending" | "approved" | "payable" | "paid" | "declined";
export type Settings = { counts: Counts; holdDays: number };
const Uuid = z.string().uuid(), Rate = z.number().int().min(0).max(10_000, "A percentage cannot be more than 100"), Amount = z.number().int().min(1).max(1e13), Name = z.string().trim().min(1, "Write a name").max(120);
const TODAY = `(now() AT TIME ZONE (SELECT timezone FROM workspaces WHERE id=$1))::date`;
const STATUS = `CASE WHEN e.payout_id IS NOT NULL THEN 'paid' WHEN e.status='approved' AND e.available_on <= ${TODAY} THEN 'payable' ELSE e.status END`;
const by = (userId: string) => `user:${userId}`;
const todayIn = async (ws: string, c?: PoolClient) => (await q1<{ d: string }>(`SELECT to_char(${TODAY},'YYYY-MM-DD') d`, [ws], c))!.d;

// ---- set-up: people, rates, teams, goals ---------------------------------------------------------------
export const listSellers = (ws: string) => q<Seller>(`SELECT id, user_id, name, phone, email, may_message, active FROM sellers WHERE workspace_id=$1 ORDER BY active DESC, created_at`, [ws]);
export const sellerOf = (ws: string, userId: string) => q1<Seller>(`SELECT id, user_id, name, phone, email, may_message, active FROM sellers WHERE workspace_id=$1 AND user_id=$2`, [ws, userId]);
export const getSettings = async (ws: string): Promise<Settings> => (await q1<Settings>(`SELECT commission_counts counts, commission_hold_days "holdDays" FROM payment_settings WHERE workspace_id=$1`, [ws])) ?? { counts: "each", holdDays: 0 };
export async function saveSettings(ws: string, userId: string, raw: unknown) {
  const b = z.object({ counts: z.enum(["each", "full"]), holdDays: z.number().int().min(0).max(90) }).strict().parse(raw);
  await q(`INSERT INTO payment_settings(workspace_id, commission_counts, commission_hold_days) VALUES ($1,$2,$3) ON CONFLICT (workspace_id) DO UPDATE SET commission_counts=$2, commission_hold_days=$3, updated_at=now()`, [ws, b.counts, b.holdDays]);
  await audit({ workspaceId: ws, actor: by(userId), action: "commission.settings", entityType: "workspace", entityId: ws, metadata: b });
}

export const TermInput = z.discriminatedUnion("type", [z.object({ type: z.literal("percent"), rate_bp: Rate }).strict(), z.object({ type: z.literal("fixed"), amount: z.number().int().min(0).max(1e13), currency: z.enum(CURRENCIES), per: z.enum(["item", "sale"]) }).strict()]);
export const SellerInput = z.object({ id: Uuid.nullable().default(null), userId: Uuid.nullable().default(null), name: Name, phone: z.string().trim().max(30).nullable().default(null), email: z.string().trim().toLowerCase().max(200).email("Check the email address").nullable().default(null), mayMessage: z.boolean().default(false), active: z.boolean().default(true), term: TermInput.nullable().optional() }).strict();
export async function saveSeller(ws: string, userId: string, raw: unknown) {
  const b = SellerInput.parse(raw), money = (await q1<{ currency: string }>(`SELECT currency FROM invoices WHERE workspace_id=$1 ORDER BY created_at DESC LIMIT 1`, [ws]))?.currency ?? "NGN", phone = b.phone ? phoneOf(b.phone, money) : null;
  if (b.phone && !phone) throw new AppError("PHONE", "Check the phone number", 422);
  if (b.mayMessage && !phone && !b.email) throw new AppError("NO_ADDRESS", "Add a phone number or an email address first", 422);
  if (!b.id && b.userId && !(await listTeam(ws)).some((m) => m.id === b.userId)) throw notFound("Team member");
  return tx(async (c) => {
    const id = b.id ? (await q1<{ id: string }>(`UPDATE sellers SET name=$3, phone=$4, email=$5, may_message=$6, active=$7 WHERE workspace_id=$1 AND id=$2 RETURNING id`, [ws, b.id, b.name, phone, b.email, b.mayMessage, b.active], c))?.id
      : (await q1<{ id: string }>(`INSERT INTO sellers(workspace_id, user_id, name, phone, email, may_message) VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING RETURNING id`, [ws, b.userId, b.name, phone, b.email, b.mayMessage], c))?.id;
    if (!id) throw b.id ? notFound("Seller") : new AppError("ALREADY", "This person is already on the list", 409);
    await audit({ workspaceId: ws, actor: by(userId), action: b.id ? "commission.person_changed" : "commission.person_added", entityType: "seller", entityId: id, metadata: { active: b.active, messages: b.mayMessage } }, c);
    if (b.term) await putRule(c, ws, userId, { sellerId: id, productId: null, productKind: null, term: b.term });
    return { id };
  });
}

export type RuleRow = { id: string; seller_id: string | null; seller: string | null; product_id: string | null; product: string | null; product_kind: string | null; type: "percent" | "fixed"; rate_bp: number | null; amount: string | null; currency: string | null; per: "item" | "sale" | null };
export const listRules = (ws: string) => q<RuleRow>(`SELECT r.id, r.seller_id, s.name seller, r.product_id, p.name product, r.product_kind, r.type, r.rate_bp, r.amount, r.currency, r.per FROM commission_rules r LEFT JOIN sellers s ON s.id=r.seller_id LEFT JOIN products p ON p.id=r.product_id WHERE r.workspace_id=$1 ORDER BY r.product_id NULLS FIRST, r.product_kind NULLS FIRST, r.seller_id NULLS FIRST`, [ws]);
export const termOf = (r: Pick<RuleRow, "type" | "rate_bp" | "amount" | "currency" | "per">): Term => (r.type === "percent" ? { type: "percent", rate_bp: r.rate_bp! } : { type: "fixed", amount: Number(r.amount), currency: r.currency!, per: r.per! });
export const termText = (t: Term) => (t.type === "percent" ? percent(t.rate_bp) : `${show(t.amount, t.currency)} for each ${t.per}`);
export const RuleInput = z.object({ sellerId: Uuid.nullable().default(null), productId: Uuid.nullable().default(null), productKind: z.enum(["book", "course", "service", "other"]).nullable().default(null), /** Empty takes the rate away. */ term: TermInput.nullable() }).strict();
async function putRule(c: PoolClient, ws: string, userId: string, b: z.infer<typeof RuleInput>) {
  const key = [ws, b.sellerId, b.productId, b.productKind], t = b.term, same = `workspace_id=$1 AND seller_id IS NOT DISTINCT FROM $2::uuid AND product_id IS NOT DISTINCT FROM $3::uuid AND product_kind IS NOT DISTINCT FROM $4::text`;
  const old = await q1<RuleRow>(`SELECT * FROM commission_rules WHERE ${same}`, key, c);
  if (!t) await q(`DELETE FROM commission_rules WHERE ${same}`, key, c);
  else await q(`INSERT INTO commission_rules(workspace_id, seller_id, product_id, product_kind, type, rate_bp, amount, currency, per) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT (workspace_id, seller_id, product_id, product_kind) DO UPDATE SET type=$5, rate_bp=$6, amount=$7, currency=$8, per=$9, updated_at=now()`, [...key, t.type, t.type === "percent" ? t.rate_bp : null, ...(t.type === "fixed" ? [t.amount, t.currency, t.per] : [null, null, null])], c);
  await audit({ workspaceId: ws, actor: by(userId), action: "commission.rate", entityType: b.sellerId ? "seller" : "workspace", entityId: b.sellerId ?? ws, metadata: { product: b.productId, kind: b.productKind, from: old ? termText(termOf(old)) : null, to: t ? termText(t) : null } }, c);
}
export async function saveRule(ws: string, userId: string, raw: unknown) {
  const b = RuleInput.parse(raw);
  if (b.productId && b.productKind) throw new AppError("ONE_ONLY", "Choose one item or one kind of item", 422);
  if (b.sellerId && !(await q1(`SELECT 1 FROM sellers WHERE workspace_id=$1 AND id=$2`, [ws, b.sellerId]))) throw notFound("Seller");
  if (b.productId && !(await q1(`SELECT 1 FROM products WHERE workspace_id=$1 AND id=$2`, [ws, b.productId]))) throw notFound("Item");
  await tx((c) => putRule(c, ws, userId, b)); return { ok: true };
}

const Shares = z.array(z.object({ sellerId: Uuid, shareBp: z.number().int().min(1).max(10_000) }).strict()).max(20);
async function checkShares(c: PoolClient, ws: string, s: { sellerId: string; shareBp: number }[]) {
  if (new Set(s.map((x) => x.sellerId)).size !== s.length) throw new AppError("TWICE", "Each person can be there only once", 422);
  if (s.length && s.reduce((n, x) => n + x.shareBp, 0) !== 10_000) throw new AppError("SHARES", "The shares must add up to 100%", 422);
  if ((await q1<{ n: number }>(`SELECT count(*)::int n FROM sellers WHERE workspace_id=$1 AND id=ANY($2::uuid[])`, [ws, s.map((x) => x.sellerId)], c))!.n !== s.length) throw notFound("Seller");
}
export type Team = { id: string; name: string; auto: boolean; active: boolean; members: { seller_id: string; name: string; share_bp: number }[] };
export const listTeams = (ws: string) => q<Team>(`SELECT t.id, t.name, t.auto, t.active, (SELECT json_agg(json_build_object('seller_id', m.seller_id, 'name', s.name, 'share_bp', m.share_bp) ORDER BY m.share_bp DESC, s.name) FROM commission_team_members m JOIN sellers s ON s.id=m.seller_id WHERE m.team_id=t.id) members FROM commission_teams t WHERE t.workspace_id=$1 AND t.active ORDER BY t.created_at`, [ws]);
/** A team is never edited, because old sales and goals point at it. A changed team is a new one. */
export async function addTeam(ws: string, userId: string, raw: unknown) {
  const b = z.object({ name: Name, auto: z.boolean(), members: Shares.min(2, "A team needs two people or more") }).strict().parse(raw);
  return tx(async (c) => {
    await checkShares(c, ws, b.members);
    if (b.auto && (await q1(`SELECT 1 FROM commission_team_members m JOIN commission_teams t ON t.id=m.team_id WHERE t.workspace_id=$1 AND t.active AND t.auto AND m.seller_id=ANY($2::uuid[])`, [ws, b.members.map((x) => x.sellerId)], c))) throw new AppError("TWO_TEAMS", "One of them already shares every sale with another team", 409);
    const t = (await q1<{ id: string }>(`INSERT INTO commission_teams(workspace_id, name, auto) VALUES ($1,$2,$3) RETURNING id`, [ws, b.name, b.auto], c))!;
    for (const m of b.members) await q(`INSERT INTO commission_team_members(team_id, workspace_id, seller_id, share_bp) VALUES ($1,$2,$3,$4)`, [t.id, ws, m.sellerId, m.shareBp], c);
    await audit({ workspaceId: ws, actor: by(userId), action: "commission.team_added", entityType: "commission_team", entityId: t.id, metadata: { name: b.name, auto: b.auto } }, c);
    return t;
  });
}
export async function stopTeam(ws: string, userId: string, id: string) {
  const t = await q1<{ name: string }>(`UPDATE commission_teams SET active=false WHERE workspace_id=$1 AND id=$2 AND active RETURNING name`, [ws, id]); if (!t) throw notFound("Team");
  await audit({ workspaceId: ws, actor: by(userId), action: "commission.team_stopped", entityType: "commission_team", entityId: id, metadata: { name: t.name } }); return { ok: true };
}

export type Target = { id: string; name: string; seller_id: string | null; team_id: string | null; period: "month" | "quarter"; metric: "collected" | "sales"; goal: string; currency: string; reward: "fixed" | "percent"; amount: string | null; rate_bp: number | null; starts_on: string; ended_on: string | null };
const TARGET = `SELECT id, name, seller_id, team_id, period, metric, goal, currency, reward, amount, rate_bp, to_char(starts_on,'YYYY-MM-DD') starts_on, to_char(ended_on,'YYYY-MM-DD') ended_on FROM commission_targets WHERE workspace_id=$1`;
export const TargetInput = z.object({ name: Name, sellerId: Uuid.nullable().default(null), teamId: Uuid.nullable().default(null), period: z.enum(["month", "quarter"]), metric: z.enum(["collected", "sales"]), goal: Amount, currency: z.enum(CURRENCIES), reward: z.discriminatedUnion("type", [z.object({ type: z.literal("fixed"), amount: Amount }).strict(), z.object({ type: z.literal("percent"), rateBp: Rate.min(1) }).strict()]) }).strict();
/** Counts from the first day of the period it is made in. */
export async function addTarget(ws: string, userId: string, raw: unknown) {
  const b = TargetInput.parse(raw), r = b.reward;
  if (b.sellerId && b.teamId) throw new AppError("ONE_ONLY", "Choose one person or one team", 422);
  if (b.sellerId && !(await q1(`SELECT 1 FROM sellers WHERE workspace_id=$1 AND id=$2`, [ws, b.sellerId]))) throw notFound("Seller");
  if (b.teamId && !(await q1(`SELECT 1 FROM commission_teams WHERE workspace_id=$1 AND id=$2 AND active`, [ws, b.teamId]))) throw notFound("Team");
  const t = (await q1<{ id: string }>(`INSERT INTO commission_targets(workspace_id, name, seller_id, team_id, period, metric, goal, currency, reward, amount, rate_bp, starts_on) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING id`, [ws, b.name, b.sellerId, b.teamId, b.period, b.metric, b.goal, b.currency, r.type, r.type === "fixed" ? r.amount : null, r.type === "percent" ? r.rateBp : null, periodOf(await todayIn(ws), b.period).from]))!;
  await audit({ workspaceId: ws, actor: by(userId), action: "commission.goal_added", entityType: "commission_target", entityId: t.id, metadata: { name: b.name } });
  await syncBonuses(ws); return t;
}
/** Runs until the end of its current period, so nobody loses a bonus they are close to. */
export async function stopTarget(ws: string, userId: string, id: string) {
  const t = await q1<Target>(`${TARGET} AND id=$2 AND ended_on IS NULL`, [ws, id]); if (!t) throw notFound("Goal");
  await q(`UPDATE commission_targets SET ended_on=$3::date - 1 WHERE workspace_id=$1 AND id=$2`, [ws, id, periodOf(await todayIn(ws), t.period).to]);
  await audit({ workspaceId: ws, actor: by(userId), action: "commission.goal_stopped", entityType: "commission_target", entityId: id, metadata: { name: t.name } }); return { ok: true };
}

// ---- who sold it ---------------------------------------------------------------------------------------
type Share = { seller_id: string; share_bp: number; terms: Terms };
async function snapshot(c: PoolClient | undefined, ws: string, sellerId: string, productIds: string[], own: Term | null = null): Promise<Terms> {
  const rules = await q<RuleRow>(`SELECT * FROM commission_rules WHERE workspace_id=$1 AND (seller_id=$2 OR seller_id IS NULL)`, [ws, sellerId], c), kinds = await q<{ id: string; kind: string }>(`SELECT id, kind FROM products WHERE workspace_id=$1 AND id=ANY($2::uuid[])`, [ws, productIds], c);
  return { own, rules: rules.map((r): Rule => ({ product_id: r.product_id, product_kind: r.product_kind, mine: r.seller_id !== null, term: termOf(r) })), kinds: Object.fromEntries(kinds.map((k) => [k.id, k.kind])) };
}
const contentOf = async (i: Pick<Invoice, "id" | "sent_version" | "current_version">, c?: PoolClient) => (await q1<{ content: ContentT }>(`SELECT content FROM invoice_versions WHERE invoice_id=$1 AND version=$2`, [i.id, i.sent_version ?? i.current_version], c))!.content;
const productsIn = (x: ContentT) => [...new Set(x.items.map((i) => i.productId).filter((p): p is string => Boolean(p)))];
const sharesOf = (invoiceId: string, c?: PoolClient) => q<Share>(`SELECT seller_id, share_bp, terms FROM commission_shares WHERE invoice_id=$1 ORDER BY share_bp DESC, seller_id`, [invoiceId], c);
/**
 * Without asking anybody: what a person said on the quote, then the first of these who earns commission: the seller on the order,
 * the person who has the customer's chat, whoever made the quote, whoever made the invoice. A team that shares every sale is applied.
 */
async function guess(i: Invoice, c?: PoolClient): Promise<Share[] | null> {
  const quote = i.source_type === "quote" ? i.source_id : null;
  if (quote && (await q1(`SELECT 1 FROM commission_sales WHERE invoice_id=$1`, [quote], c))) return sharesOf(quote, c);
  const s = await q1<{ id: string }>(`WITH who(n, person) AS (
      SELECT 1, 'user:'||sold_by FROM open_orders WHERE workspace_id=$1 AND (invoice_id=$2 OR quote_id=$3)
      UNION ALL (SELECT 2, t.assigned_to FROM inbox_threads t WHERE t.workspace_id=$1 AND t.contact_id=$4 AND t.assigned_to LIKE 'user:%' ORDER BY (t.id = COALESCE((SELECT o.thread_id FROM open_orders o WHERE o.workspace_id=$1 AND (o.invoice_id=$2 OR o.quote_id=$3) LIMIT 1), (SELECT x.source_id FROM invoices x WHERE x.id=COALESCE($3,$2) AND x.source_type='thread'))) DESC NULLS LAST, t.last_inbound_at DESC NULLS LAST LIMIT 1)
      UNION ALL SELECT 3, created_by FROM invoices WHERE workspace_id=$1 AND id=$3 UNION ALL SELECT 4, $5)
    SELECT s.id FROM who JOIN sellers s ON s.workspace_id=$1 AND s.active AND who.person='user:'||s.user_id ORDER BY who.n LIMIT 1`, [i.workspace_id, i.id, quote, i.contact_id, i.created_by], c);
  if (!s) return null;
  const team = await q<{ seller_id: string; share_bp: number }>(`SELECT m.seller_id, m.share_bp FROM commission_team_members m WHERE m.team_id=(SELECT t.id FROM commission_teams t JOIN commission_team_members x ON x.team_id=t.id WHERE t.workspace_id=$1 AND t.active AND t.auto AND x.seller_id=$2 ORDER BY t.created_at LIMIT 1)`, [i.workspace_id, s.id], c), ids = productsIn(await contentOf(i, c));
  return Promise.all((team.length ? team : [{ seller_id: s.id, share_bp: 10_000 }]).map(async (m) => ({ ...m, terms: await snapshot(c, i.workspace_id, m.seller_id, ids) })));
}
async function putSale(c: PoolClient, i: Pick<Invoice, "id" | "workspace_id">, shares: Share[], setBy: string) {
  await q(`INSERT INTO commission_sales(invoice_id, workspace_id, counts, set_by) SELECT $1,$2,COALESCE((SELECT commission_counts FROM payment_settings WHERE workspace_id=$2),'each'),$3 ON CONFLICT (invoice_id) DO UPDATE SET set_by=$3`, [i.id, i.workspace_id, setBy], c);
  await q(`DELETE FROM commission_shares WHERE invoice_id=$1`, [i.id], c);
  for (const s of shares) await q(`INSERT INTO commission_shares(invoice_id, workspace_id, seller_id, share_bp, terms) VALUES ($1,$2,$3,$4,$5)`, [i.id, i.workspace_id, s.seller_id, s.share_bp, JSON.stringify(s.terms)], c);
}
/** What is fixed for a sale, or what Torch would pick when the first money comes in. */
export async function saleOf(ws: string, i: Invoice) {
  const s = await q1<{ set_by: string }>(`SELECT set_by FROM commission_sales WHERE workspace_id=$1 AND invoice_id=$2`, [ws, i.id]);
  if (s) return { shares: await sharesOf(i.id), fixed: true, byPerson: s.set_by !== "system" };
  const g = Number(i.received) === 0 && ["draft", "sent", "accepted"].includes(i.status) ? await guess(i) : null; return g ? { shares: g, fixed: false, byPerson: false } : null;
}
/** Only an owner may decide about their own commission. */
async function notSelf(c: PoolClient, ws: string, who: Who, ids: string[]) {
  if (who.role !== "owner" && (await q1(`SELECT 1 FROM sellers WHERE workspace_id=$1 AND user_id=$2 AND id=ANY($3::uuid[])`, [ws, who.id, ids], c))) throw new AppError("OWN_COMMISSION", "Someone else must decide about your own commission", 403);
}
export const SaleInput = z.object({ invoiceId: Uuid, shares: Shares, /** A rate agreed for this sale only. */ own: TermInput.nullable().default(null) }).strict();
export async function setSale(ws: string, who: Who, raw: unknown) {
  const b = SaleInput.parse(raw);
  return tx(async (c) => {
    const i = await lockInvoice(c, ws, b.invoiceId);
    if (i.test) throw new AppError("TEST", "Test invoices earn no commission", 409);
    if (["cancelled", "declined"].includes(i.status)) throw new AppError("CLOSED", `This ${i.kind} is ${i.status}`, 409);
    if (b.own?.type === "fixed" && b.own.currency !== i.currency) throw new AppError("CURRENCY", `This sale is in ${i.currency}`, 422);
    const had = await sharesOf(i.id, c), ids = productsIn(await contentOf(i, c)); await checkShares(c, ws, b.shares); await notSelf(c, ws, who, [...b.shares.map((s) => s.sellerId), ...had.map((s) => s.seller_id)]);
    // Someone who stays on the sale keeps the rates copied before, unless this sale gets a rate of its own.
    const shares = await Promise.all(b.shares.map(async (s) => { const old = had.find((h) => h.seller_id === s.sellerId); return { seller_id: s.sellerId, share_bp: s.shareBp, terms: old ? { ...old.terms, own: b.own } : await snapshot(c, ws, s.sellerId, ids, b.own) }; }));
    await putSale(c, i, shares, by(who.id)); const say = (l: Share[]) => l.map((s) => ({ seller: s.seller_id, share: percent(s.share_bp), rate: s.terms.own ? termText(s.terms.own) : null }));
    await audit({ workspaceId: ws, actor: by(who.id), action: "commission.sale", entityType: "invoice", entityId: i.id, metadata: { from: say(had), to: say(shares) } }, c);
    await syncSale(c, i.id); return { ok: true };
  });
}

// ---- the ledger ----------------------------------------------------------------------------------------
type Source = { ws: string; source: string; invoiceId: string | null; targetId: string | null; currency: string };
/** Writes only the difference between what each person should have and what the ledger says. */
async function reconcile(c: PoolClient, s: Source, want: Map<string, number>) {
  const lines = await q<{ id: string; seller_id: string; amount: string; reverses: string | null; status: string; available_on: string; payout_id: string | null }>(`SELECT id, seller_id, amount, reverses, status, to_char(available_on,'YYYY-MM-DD') available_on, payout_id FROM commission_entries WHERE workspace_id=$1 AND source=$2 AND currency=$3 ORDER BY n FOR UPDATE`, [s.ws, s.source, s.currency], c);
  const add = (seller: string, amount: number, o: { reverses?: string; status?: string; on?: string } = {}) => q(`INSERT INTO commission_entries(workspace_id, seller_id, source, invoice_id, target_id, currency, amount, reverses, status, available_on, decided_by, decided_at)
      SELECT $1,$2,$3,$4,$5,$6,$7,$8,$9,COALESCE($10::date, ${TODAY} + COALESCE((SELECT commission_hold_days FROM payment_settings WHERE workspace_id=$1),0)), CASE WHEN $9<>'pending' THEN 'system' END, CASE WHEN $9<>'pending' THEN now() END`, [s.ws, seller, s.source, s.invoiceId, s.targetId, s.currency, amount, o.reverses ?? null, o.status ?? "pending", o.on ?? null], c);
  for (const seller of new Set([...want.keys(), ...lines.map((l) => l.seller_id)])) {
    const mine = lines.filter((l) => l.seller_id === seller), diff = (want.get(seller) ?? 0) - mine.reduce((n, l) => n + Number(l.amount), 0);
    if (diff > 0) await add(seller, diff);
    // Taken back first from what nobody approved yet, newest first. What was already paid comes off the next payment.
    let back = -diff; const order = (l: (typeof mine)[number]) => (l.payout_id ? 3 : l.status === "pending" ? 0 : l.status === "approved" ? 1 : 2);
    if (back > 0) for (const l of mine.filter((x) => Number(x.amount) > 0).reverse().sort((a, b) => order(a) - order(b))) {
      const left = Number(l.amount) + mine.filter((x) => x.reverses === l.id).reduce((n, x) => n + Number(x.amount), 0), take = Math.min(back, left); if (take <= 0) continue;
      await add(seller, -take, { reverses: l.id, status: l.status, on: l.available_on }); back -= take; if (!back) break;
    }
  }
}
/** Works out a sale again. Safe to call any number of times. The invoice must be locked. */
export async function syncSale(c: PoolClient, invoiceId: string) {
  const i = (await q1<Invoice>(`SELECT * FROM invoices WHERE id=$1`, [invoiceId], c))!, sale = await q1<{ counts: Counts }>(`SELECT counts FROM commission_sales WHERE invoice_id=$1`, [invoiceId], c);
  if (!sale || i.test || i.kind !== "invoice") return;
  const done = i.status === "paid" || i.status === "refunded", got = done || (i.status === "part_paid" && sale.counts === "each") ? Number(i.received) - Number(i.refunded) : 0, x = await contentOf(i, c), s = { items: x.items, discount: x.discount, currency: i.currency, total: Number(i.total) };
  await reconcile(c, { ws: i.workspace_id, source: `invoice:${i.id}`, invoiceId: i.id, targetId: null, currency: i.currency }, new Map((await sharesOf(i.id, c)).map((h) => [h.seller_id, earned(s, h.terms, h.share_bp, got)])));
}
/** Called where confirmed money is added up, with the invoice locked. The first money fixes who sold it and at what rates. */
export async function moneyChanged(c: PoolClient, before: Invoice, got: number) {
  if (before.test || before.kind !== "invoice") return;
  if (got > Number(before.received) && !(await q1(`SELECT 1 FROM commission_sales WHERE invoice_id=$1`, [before.id], c))) { const g = await guess(before, c); if (g) await putSale(c, before, g, "system"); }
  await syncSale(c, before.id);
}

/** What was collected and sold in a period, per person. Tax and delivery are left out; a shared sale counts by its shares. */
const PROGRESS = `WITH pay AS (SELECT p.invoice_id, sum(p.amount - p.refunded) got FROM payments p WHERE p.workspace_id=$1 AND p.status='confirmed' AND (p.paid_at AT TIME ZONE (SELECT timezone FROM workspaces WHERE id=$1))::date >= $3::date AND (p.paid_at AT TIME ZONE (SELECT timezone FROM workspaces WHERE id=$1))::date < $4::date GROUP BY 1)
  SELECT h.seller_id, i.id invoice_id, floor(least(pay.got, i.total)::numeric * (v.subtotal - COALESCE((v.content->>'discount')::bigint,0)) * h.share_bp / (i.total::numeric * 10000))::bigint collected, (i.status='paid' AND (i.paid_at AT TIME ZONE (SELECT timezone FROM workspaces WHERE id=$1))::date >= $3::date AND (i.paid_at AT TIME ZONE (SELECT timezone FROM workspaces WHERE id=$1))::date < $4::date) sold
  FROM pay JOIN invoices i ON i.id=pay.invoice_id JOIN commission_shares h ON h.invoice_id=i.id JOIN invoice_versions v ON v.invoice_id=i.id AND v.version=COALESCE(i.sent_version, i.current_version) WHERE i.kind='invoice' AND NOT i.test AND i.status<>'cancelled' AND i.total > 0 AND i.currency=$2`;
type Made = { seller_id: string; invoice_id: string; collected: string; sold: boolean };
const add = (l: Made[]) => ({ collected: l.reduce((n, x) => n + Number(x.collected), 0), sales: new Set(l.filter((x) => x.sold).map((x) => x.invoice_id)).size });
export type Progress = { target: Target; period: string; from: string; sellerId: string | null; done: number; goal: number; bonus: number };
/** How far everyone is, for one period. For a team there is one line, and `split` says what each member gets. */
async function progress(ws: string, t: Target, p: ReturnType<typeof periodOf>, c?: PoolClient) {
  const made = await q<Made>(PROGRESS, [ws, t.currency, p.from, p.to], c), reward = (x: ReturnType<typeof add>) => (x[t.metric] < Number(t.goal) ? 0 : t.reward === "fixed" ? Number(t.amount) : Number((BigInt(x.collected) * BigInt(t.rate_bp!)) / 10_000n)), line = (sellerId: string | null, l: Made[]): Progress => { const x = add(l); return { target: t, period: p.key, from: p.from, sellerId, done: x[t.metric], goal: Number(t.goal), bonus: reward(x) }; };
  if (t.team_id) {
    const m = await q<{ seller_id: string; share_bp: number }>(`SELECT seller_id, share_bp FROM commission_team_members WHERE team_id=$1 ORDER BY share_bp DESC, seller_id`, [t.team_id], c), one = line(null, made.filter((x) => m.some((y) => y.seller_id === x.seller_id))), parts = divide(one.bonus, m.map((x) => x.share_bp));
    return { lines: [one], split: new Map(m.map((x, n) => [x.seller_id, parts[n]!])) };
  }
  const people = t.seller_id ? [t.seller_id] : (await q<{ id: string }>(`SELECT id FROM sellers WHERE workspace_id=$1 AND (active OR id=ANY($2::uuid[])) ORDER BY created_at`, [ws, made.map((x) => x.seller_id)], c)).map((s) => s.id), lines = people.map((id) => line(id, made.filter((x) => x.seller_id === id)));
  return { lines, split: new Map(lines.map((l) => [l.sellerId!, l.bonus])) };
}
/** Works out bonuses again for this period and the three before it, so a late refund takes a bonus back as well. */
export async function syncBonuses(ws: string) {
  const targets = await q<Target>(TARGET, [ws]); if (!targets.length) return;
  const today = await todayIn(ws);
  await tx(async (c) => {
    await q(`SELECT pg_advisory_xact_lock(hashtextextended('commission:'||$1, 0))`, [ws], c);
    for (const t of targets) for (let day = today, n = 0; n < 4; n++) {
      const p = periodOf(day, t.period); day = p.before; if (p.to <= t.starts_on) break; if (t.ended_on && p.from > t.ended_on) continue;
      await reconcile(c, { ws, source: `target:${t.id}:${p.key}`, invoiceId: null, targetId: t.id, currency: t.currency }, (await progress(ws, t, p, c)).split);
    }
  });
}
export async function goals(ws: string, sellerId: string | null = null) {
  const today = await todayIn(ws), out: Progress[] = [];
  for (const t of await q<Target>(`${TARGET} AND (ended_on IS NULL OR ended_on >= ${TODAY}) ORDER BY created_at`, [ws])) {
    const r = await progress(ws, t, periodOf(today, t.period)); if (sellerId && t.team_id && !r.split.has(sellerId)) continue;
    out.push(...r.lines.filter((l) => !sellerId || l.sellerId === null || l.sellerId === sellerId));
  }
  return out;
}

// ---- deciding and paying -------------------------------------------------------------------------------
export type Group = { source: string; seller_id: string; seller: string; user_id: string | null; currency: string; status: Status; amount: string; label: string; invoice_id: string | null; customer: string | null; available_on: string; at: Date };
/** Lines added up per person and sale (or goal), in the state they are in now. */
export const groups = (ws: string, o: { sellerId?: string | null; status?: Status[]; limit?: number } = {}, c?: PoolClient) => q<Group>(`SELECT source, seller_id, seller, user_id, currency, state status, sum(amount)::text amount, label, invoice_id, customer, to_char(max(available_on),'YYYY-MM-DD') available_on, max(created_at) at FROM (
    SELECT e.*, s.name seller, s.user_id, ${STATUS} state, COALESCE(i.number, t.name||', '||split_part(e.source,':',3)) label, k.name customer FROM commission_entries e JOIN sellers s ON s.id=e.seller_id LEFT JOIN invoices i ON i.id=e.invoice_id LEFT JOIN contacts k ON k.id=i.contact_id LEFT JOIN commission_targets t ON t.id=e.target_id WHERE e.workspace_id=$1 AND ($2::uuid IS NULL OR e.seller_id=$2)) x
  WHERE $3::text[] IS NULL OR state=ANY($3) GROUP BY source, seller_id, seller, user_id, currency, state, label, invoice_id, customer HAVING sum(amount)<>0 ORDER BY max(n) DESC LIMIT $4`, [ws, o.sellerId ?? null, o.status ?? null, o.limit ?? 200], c);
export type Balance = { seller_id: string; currency: string } & Record<Status, string>;
/** Payable can be below zero: a refund after someone was paid comes off their next payment. */
export const balances = (ws: string, sellerId: string | null = null, c?: PoolClient) => q<Balance>(`SELECT seller_id, currency, ${(["pending", "approved", "payable", "paid", "declined"] as const).map((s) => `COALESCE(sum(amount) FILTER (WHERE state='${s}'),0)::text ${s}`).join(", ")} FROM (SELECT e.seller_id, e.currency, e.amount, ${STATUS} state FROM commission_entries e WHERE e.workspace_id=$1 AND ($2::uuid IS NULL OR e.seller_id=$2)) x GROUP BY 1,2 ORDER BY 2`, [ws, sellerId], c);

export const DecideInput = z.object({ decision: z.enum(["approve", "decline", "reopen"]), tell: z.boolean().default(false), items: z.array(z.object({ source: z.string().min(10).max(120), sellerId: Uuid, currency: z.enum(CURRENCIES), /** What the person saw. */ amount: z.number().int() }).strict()).min(1).max(200) }).strict();
/** All of it or nothing. If an amount changed since the person saw it, nothing is decided. */
export async function decide(ws: { id: string; name: string }, who: Who, raw: unknown) {
  const b = DecideInput.parse(raw), from = b.decision === "reopen" ? "declined" : "pending", to = { approve: "approved", decline: "declined", reopen: "pending" }[b.decision];
  return tx(async (c) => {
    await notSelf(c, ws.id, who, b.items.map((i) => i.sellerId)); const sums = new Map<string, { sellerId: string; currency: string; amount: number; first: string }>();
    for (const i of [...b.items].sort((x, y) => (x.source + x.sellerId).localeCompare(y.source + y.sellerId))) {
      const at = [ws.id, i.source, i.sellerId, i.currency, from], where = `workspace_id=$1 AND source=$2 AND seller_id=$3 AND currency=$4 AND status=$5 AND payout_id IS NULL`;
      await q(`SELECT 1 FROM commission_entries WHERE ${where} ORDER BY n FOR UPDATE`, at, c);
      const l = await q<{ id: string; amount: string }>(`SELECT id, amount FROM commission_entries WHERE ${where} ORDER BY n`, at, c);
      if (!l.length || l.reduce((n, x) => n + Number(x.amount), 0) !== i.amount) throw new AppError("CHANGED", "The amount changed since you opened this page. Look again.", 409);
      await q(`UPDATE commission_entries SET status=$2, decided_by=$3, decided_at=now() WHERE id=ANY($1::uuid[])`, [l.map((x) => x.id), to, by(who.id)], c);
      await audit({ workspaceId: ws.id, actor: by(who.id), action: `commission.${b.decision}`, entityType: "seller", entityId: i.sellerId, metadata: { source: i.source, amount: i.amount, currency: i.currency } }, c);
      const k = `${i.sellerId}:${i.currency}`, s = sums.get(k); if (s) s.amount += i.amount; else sums.set(k, { sellerId: i.sellerId, currency: i.currency, amount: i.amount, first: l.at(-1)!.id });
    }
    const told: string[] = []; if (b.tell && b.decision === "approve") for (const s of sums.values()) if (s.amount > 0) told.push(await tellSeller(c, ws, s.sellerId, "approved", show(s.amount, s.currency), `approved:${s.first}`));
    return { ok: true, told };
  });
}

export const PayoutInput = z.object({ id: Uuid, sellerId: Uuid, currency: z.enum(CURRENCIES), amount: Amount, paidOn: z.string().date(), method: z.enum(["transfer", "cash", "other"]), reference: z.string().trim().max(120).nullable().default(null), /** Sales left for another day. */ leave: z.array(z.string().max(120)).max(200).default([]), tell: z.boolean().default(false) }).strict();
/** Writes down money a person already paid outside Torch, and counts it as an expense. Every line can belong to one payment only. */
export async function recordPayout(ws: { id: string; name: string }, who: Who, raw: unknown) {
  const b = PayoutInput.parse(raw), reference = b.reference || null;
  return tx(async (c) => {
    const s = await q1<Seller>(`SELECT * FROM sellers WHERE workspace_id=$1 AND id=$2 FOR UPDATE`, [ws.id, b.sellerId], c); if (!s) throw notFound("Seller");
    await notSelf(c, ws.id, who, [s.id]);
    if (await q1(`SELECT 1 FROM commission_payouts WHERE workspace_id=$1 AND id=$2 AND seller_id=$3 AND amount=$4`, [ws.id, b.id, s.id, b.amount], c)) return { id: b.id, created: false, told: null };
    if (b.paidOn > (await todayIn(ws.id, c))) throw new AppError("FUTURE", "The date is in the future", 422);
    if (reference && (await q1(`SELECT 1 FROM commission_payouts WHERE workspace_id=$1 AND lower(reference)=lower($2) AND voided_at IS NULL`, [ws.id, reference], c))) throw new AppError("SAME_REFERENCE", "A payment with this reference is already written down", 409);
    const lines = (await q<{ id: string; source: string; amount: string }>(`SELECT id, source, amount FROM commission_entries WHERE workspace_id=$1 AND seller_id=$2 AND currency=$3 AND status='approved' AND payout_id IS NULL AND available_on <= ${TODAY} ORDER BY n FOR UPDATE`, [ws.id, s.id, b.currency], c)).filter((l) => !b.leave.includes(l.source));
    if (b.leave.length && (await groups(ws.id, { sellerId: s.id, status: ["payable"], limit: 5000 }, c)).some((g) => g.currency === b.currency && Number(g.amount) < 0 && b.leave.includes(g.source))) throw new AppError("DEDUCTION", "What was refunded always comes off", 422);
    if (!lines.length || lines.reduce((n, l) => n + Number(l.amount), 0) !== b.amount) throw new AppError("CHANGED", "What is payable changed since you opened this page. Look again.", 409);
    // Everyone who sees Money sees expenses, so the entry does not say whose commission it is.
    const e = (await q1<{ id: string }>(`INSERT INTO expenses(workspace_id, spent_on, amount, currency, category, created_by) VALUES ($1,$2,$3,$4,'Commission',$5) RETURNING id`, [ws.id, b.paidOn, b.amount, b.currency, who.id], c))!;
    await q(`INSERT INTO commission_payouts(id, workspace_id, seller_id, currency, amount, paid_on, method, reference, expense_id, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`, [b.id, ws.id, s.id, b.currency, b.amount, b.paidOn, b.method, reference, e.id, who.id], c);
    await q(`UPDATE commission_entries SET payout_id=$2 WHERE id=ANY($1::uuid[])`, [lines.map((l) => l.id), b.id], c);
    await audit({ workspaceId: ws.id, actor: by(who.id), action: "commission.paid", entityType: "seller", entityId: s.id, metadata: { amount: b.amount, currency: b.currency, method: b.method, reference, sales: lines.length } }, c);
    return { id: b.id, created: true, told: b.tell ? await tellSeller(c, ws, s.id, "paid", show(b.amount, b.currency), `paid:${b.id}`) : null };
  });
}
/** For a payment written down by mistake. Its lines can be paid again, and its expense goes too. */
export async function voidPayout(ws: string, who: Who, id: string) {
  return tx(async (c) => {
    const p = await q1<{ seller_id: string; expense_id: string | null; amount: string; currency: string }>(`SELECT p.* FROM commission_payouts p JOIN sellers s ON s.id=p.seller_id WHERE p.workspace_id=$1 AND p.id=$2 AND p.voided_at IS NULL FOR UPDATE OF s, p`, [ws, id], c); if (!p) throw notFound("Payment");
    await notSelf(c, ws, who, [p.seller_id]);
    await q(`UPDATE commission_payouts SET voided_at=now() WHERE id=$1`, [id], c); await q(`UPDATE commission_entries SET payout_id=NULL WHERE payout_id=$1`, [id], c); await q(`UPDATE expenses SET removed_at=now() WHERE id=$1 AND removed_at IS NULL`, [p.expense_id], c);
    await audit({ workspaceId: ws, actor: by(who.id), action: "commission.payment_removed", entityType: "seller", entityId: p.seller_id, metadata: { amount: Number(p.amount), currency: p.currency } }, c);
    return { ok: true };
  });
}

// ---- reading -------------------------------------------------------------------------------------------
export const payouts = (ws: string, sellerId: string) => q<{ id: string; amount: string; currency: string; paid_on: string; method: string; reference: string | null }>(`SELECT id, amount, currency, to_char(paid_on,'YYYY-MM-DD') paid_on, method, reference FROM commission_payouts WHERE workspace_id=$1 AND seller_id=$2 AND voided_at IS NULL ORDER BY paid_on DESC, created_at DESC LIMIT 50`, [ws, sellerId]);
/** More to earn when customers pay the rest of open invoices. */
export async function coming(ws: string, sellerId: string | null = null) {
  const out = new Map<string, number>();
  for (const r of await q<{ seller_id: string; currency: string; total: string; content: ContentT; terms: Terms; share_bp: number; has: string }>(`SELECT h.seller_id, h.terms, h.share_bp, i.currency, i.total, v.content, COALESCE((SELECT sum(amount) FROM commission_entries e WHERE e.source='invoice:'||i.id AND e.seller_id=h.seller_id),0) has FROM commission_shares h JOIN invoices i ON i.id=h.invoice_id JOIN invoice_versions v ON v.invoice_id=i.id AND v.version=i.sent_version
      WHERE h.workspace_id=$1 AND ($2::uuid IS NULL OR h.seller_id=$2) AND i.kind='invoice' AND NOT i.test AND i.status IN ('sent','part_paid')`, [ws, sellerId])) { const k = `${r.seller_id}:${r.currency}`; out.set(k, (out.get(k) ?? 0) + Math.max(0, earned({ items: r.content.items, discount: r.content.discount, currency: r.currency, total: Number(r.total) }, r.terms, r.share_bp, Number(r.total)) - Number(r.has))); }
  return out;
}
/** Paid sales since the first person was added that earn nobody anything, so a missed one is easy to find. */
export const withoutSeller = (ws: string) => q<{ id: string; number: string; customer: string | null; total: string; currency: string }>(`SELECT i.id, i.number, c.name customer, i.total, i.currency FROM invoices i LEFT JOIN contacts c ON c.id=i.contact_id WHERE i.workspace_id=$1 AND i.kind='invoice' AND NOT i.test AND i.status IN ('paid','part_paid') AND i.updated_at >= (SELECT min(created_at) FROM sellers WHERE workspace_id=$1) AND COALESCE(i.paid_at, i.updated_at) >= (SELECT min(created_at) FROM sellers WHERE workspace_id=$1)
  AND NOT EXISTS (SELECT 1 FROM commission_sales s WHERE s.invoice_id=i.id) ORDER BY i.updated_at DESC LIMIT 50`, [ws]);

export type StatementT = { month: string; rows: { currency: string; opening: number; earned: number; paid: number; closing: number }[]; lines: { label: string; customer: string | null; currency: string; amount: string; status: Status; day: string }[]; paid: { paid_on: string; amount: string; currency: string; method: string; reference: string | null }[] };
/** One month of one person. Declined commission is left out; what waits for approval is marked. */
export async function statement(ws: string, sellerId: string, month: string): Promise<StatementT> {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new AppError("MONTH", "Choose a month", 422);
  const p = periodOf(`${month}-01`, "month"), at = [ws, sellerId, p.from, p.to], day = `(e.created_at AT TIME ZONE (SELECT timezone FROM workspaces WHERE id=$1))::date`;
  const [lines, paid, sums] = await Promise.all([
    q<StatementT["lines"][number]>(`SELECT COALESCE(i.number, t.name||', '||split_part(e.source,':',3)) label, k.name customer, e.currency, sum(e.amount)::text amount, ${STATUS} status, to_char(${day},'YYYY-MM-DD') "day" FROM commission_entries e LEFT JOIN invoices i ON i.id=e.invoice_id LEFT JOIN contacts k ON k.id=i.contact_id LEFT JOIN commission_targets t ON t.id=e.target_id
      WHERE e.workspace_id=$1 AND e.seller_id=$2 AND e.status<>'declined' AND ${day} >= $3::date AND ${day} < $4::date GROUP BY 1,2,3,5,6 HAVING sum(e.amount)<>0 ORDER BY 6, 1`, at),
    q<StatementT["paid"][number]>(`SELECT to_char(paid_on,'YYYY-MM-DD') paid_on, amount, currency, method, reference FROM commission_payouts WHERE workspace_id=$1 AND seller_id=$2 AND voided_at IS NULL AND paid_on >= $3::date AND paid_on < $4::date ORDER BY paid_on`, at),
    q<{ currency: string; before: string; earned: string; paid_before: string; paid: string }>(`SELECT currency, sum(b)::text before, sum(m)::text earned, sum(pb)::text paid_before, sum(pm)::text paid FROM (SELECT e.currency, CASE WHEN ${day} < $3::date THEN e.amount ELSE 0 END b, CASE WHEN ${day} >= $3::date THEN e.amount ELSE 0 END m, 0::bigint pb, 0::bigint pm FROM commission_entries e WHERE e.workspace_id=$1 AND e.seller_id=$2 AND e.status<>'declined' AND ${day} < $4::date
      UNION ALL SELECT currency, 0, 0, CASE WHEN paid_on < $3::date THEN amount ELSE 0 END, CASE WHEN paid_on >= $3::date THEN amount ELSE 0 END FROM commission_payouts WHERE workspace_id=$1 AND seller_id=$2 AND voided_at IS NULL AND paid_on < $4::date) x GROUP BY currency ORDER BY currency`, at)]);
  return { month, lines, paid, rows: sums.map((s) => { const opening = Number(s.before) - Number(s.paid_before), e = Number(s.earned), out = Number(s.paid); return { currency: s.currency, opening, earned: e, paid: out, closing: opening + e - out }; }) };
}
/** Plain text the owner can send from their own phone. */
export const statementText = (brand: string, name: string, s: StatementT) => [`Commission for ${name}, ${brand}, ${s.month}`, ...(s.lines.length ? ["", ...s.lines.slice(0, 30).map((l) => `- ${l.label}${l.customer ? `, ${l.customer}` : ""}: ${show(l.amount, l.currency)}${l.status === "pending" ? " (waiting for approval)" : ""}`)] : []), "", ...s.rows.map((r) => `Before ${show(r.opening, r.currency)}, earned ${show(r.earned, r.currency)}, paid ${show(r.paid, r.currency)}, still to pay ${show(r.closing, r.currency)}`)].join("\n");

export type Past = { at: Date; who: string | null; action: string; about: string | null; metadata: Record<string, unknown> };
/** Every decision about commission, newest first. For managers. */
export const history = (ws: string) => q<Past>(`SELECT a.created_at at, CASE WHEN a.actor LIKE 'user:%' THEN (SELECT email FROM users WHERE id::text=substr(a.actor,6)) ELSE 'Torch' END who, a.action, COALESCE(s.name, i.number) about, a.metadata FROM audit_events a LEFT JOIN sellers s ON a.entity_type='seller' AND s.id::text=a.entity_id::text LEFT JOIN invoices i ON a.entity_type='invoice' AND i.id::text=a.entity_id::text WHERE a.workspace_id=$1 AND a.action LIKE 'commission.%' AND a.entity_type<>'commission' ORDER BY a.created_at DESC LIMIT 100`, [ws]);

/** Bonuses, and once a month a word that commission is ready. No names or amounts, because everyone in the brand reads notices. */
export async function commissionTick() {
  let n = 0;
  for (const w of await q<{ id: string }>(`SELECT DISTINCT workspace_id id FROM commission_targets WHERE ended_on IS NULL OR ended_on > now() - interval '1 year'`)) await syncBonuses(w.id);
  for (const w of await q<{ id: string; month: string }>(`SELECT w.id, to_char(now() AT TIME ZONE w.timezone,'YYYY-MM') "month" FROM workspaces w LEFT JOIN payment_settings p ON p.workspace_id=w.id WHERE EXISTS (SELECT 1 FROM sellers s WHERE s.workspace_id=w.id) AND p.commission_noticed IS DISTINCT FROM to_char(now() AT TIME ZONE w.timezone,'YYYY-MM')`)) {
    const ready = (await balances(w.id)).some((b) => Number(b.payable) > 0 || Number(b.pending) > 0);
    await tx(async (c) => {
      await q(`INSERT INTO payment_settings(workspace_id, commission_noticed) VALUES ($1,$2) ON CONFLICT (workspace_id) DO UPDATE SET commission_noticed=$2`, [w.id, w.month], c);
      if (ready) await notify({ workspaceId: w.id, severity: "info", kind: "commission", message: "Commission is worked out and ready to check. Open Money, Commission.", entityType: "commission" }, c);
    });
    if (ready) n++;
  }
  return n;
}
