import { DateTime } from "luxon";
import type { PoolClient } from "pg";
import { z } from "zod";
import { audit, notify } from "@/lib/audit";
import { q, q1, tx, type Queryable } from "@/lib/db";
import { AppError, notFound } from "@/lib/errors";
import { log } from "@/lib/log";
import { CURRENCIES, show } from "@/lib/minor";
import { bringSignup, type Signup } from "@/domain/customers";
import { createTicket } from "@/messaging/inbox";
import { addPartner } from "@/partners/service";
import type { Status } from "@/partners/terms";
import { landingUrl } from "@/domain/launches";
import { blockOf, goodsOf, lowest, roomFor, sameTerms, type Offer, type Pause } from "./offer";
import { netOf, resultsOf, salesOf, type Sale } from "./results";

/**
 * Shared missions. Business says what may be sold and on which terms, Growth brings people, and both see what came of it.
 * A mission stands on a launch that already exists and adds rules to it; a launch without one works as before.
 * Nothing here sends, publishes or spends: it can only hold things back. Every view starts from the rights as they are now and is never stored.
 */
export type Mission = { id: string; workspace_id: string; launch_id: string; owner_id: string | null; title: string; currency: string; timezone: string; target: number; baseline: number | null; max_spend: number; starts_on: string; ends_on: string; window_days: number; status: "draft" | "active" | "paused" | "ended"; pause_reason: Pause | null;
  launch: string; slug: string; published: boolean; launch_status: string; product_id: string; product: string; owner: string | null };
const COLS = `m.id, m.workspace_id, m.launch_id, m.owner_id, m.title, m.currency, m.timezone, m.target::float8 target, m.baseline::float8 baseline, m.max_spend::float8 max_spend, to_char(m.starts_on,'YYYY-MM-DD') starts_on, to_char(m.ends_on,'YYYY-MM-DD') ends_on, m.window_days, m.status, m.pause_reason, l.name launch, l.slug, l.published, l.status launch_status, l.product_id, p.name product, (SELECT u.email FROM users u WHERE u.id=m.owner_id) "owner"`;
const FROM = `joint_missions m JOIN launches l ON l.id=m.launch_id JOIN products p ON p.id=l.product_id`;
const Uuid = z.string().uuid(), Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/), Money = z.number().int().min(0).max(1e13);
const today = (tz: string) => DateTime.now().setZone(tz).toISODate()!;
const by = (userId: string) => `user:${userId}`;

export const PAUSED: Record<Pause, string> = {
  person: "Someone paused it.", launch: "The launch was archived.", offer_missing: "The offer has no approval.", offer_changed: "A price, a cost or the product itself changed after the offer was approved.",
  stock: "Stock fell below the amount you set.", budget: "The campaign costs reached the limit.",
};

export async function mission(workspaceId: string, id: string, c?: Queryable): Promise<Mission> {
  const m = Uuid.safeParse(id).success ? await q1<Mission>(`SELECT ${COLS} FROM ${FROM} WHERE m.workspace_id=$1 AND m.id=$2`, [workspaceId, id], c) : null;
  if (!m) throw notFound("Mission"); return m;
}
export const listJoint = (workspaceId: string) => q<Mission>(`SELECT ${COLS} FROM ${FROM} WHERE m.workspace_id=$1 ORDER BY (m.status='ended'), m.created_at DESC LIMIT 100`, [workspaceId]);
/** Launches that can still get a mission, and the currency their product is priced in. */
export const freeLaunches = (workspaceId: string) => q<{ id: string; name: string; currency: string | null }>(`SELECT l.id, l.name, p.currency FROM launches l JOIN products p ON p.id=l.product_id WHERE l.workspace_id=$1 AND l.status<>'archived' AND NOT EXISTS (SELECT 1 FROM joint_missions m WHERE m.launch_id=l.id AND m.status<>'ended') ORDER BY l.launch_at DESC`, [workspaceId]);

const offerOf = (missionId: string, c?: Queryable) => q1<Offer>(`SELECT o.id, o.terms, o.max_discount, o.min_stock, o.approved_at, u.email "by" FROM joint_offers o LEFT JOIN users u ON u.id=o.approved_by WHERE o.mission_id=$1 AND o.withdrawn_at IS NULL`, [missionId], c);
const costsOf = async (m: Mission, c?: Queryable) => (await q<{ currency: string; amount: string }>(`SELECT currency, round(sum(amount)*100)::text amount FROM campaign_costs WHERE workspace_id=$1 AND launch_id=$2 GROUP BY 1`, [m.workspace_id, m.launch_id], c)).map((x) => ({ currency: x.currency, amount: Number(x.amount) }));
async function state(m: Mission, c?: PoolClient) {
  const [offer, goods, direct] = [await offerOf(m.id, c), await goodsOf(m.workspace_id, m.product_id, c), await costsOf(m, c)], spent = direct.find((d) => d.currency === m.currency)?.amount ?? 0;
  return { offer, goods, direct, spent, block: blockOf({ launchOpen: m.launch_status !== "archived", offer, goods, spent, maxSpend: m.max_spend }) };
}

export const CreateInput = z.object({ launchId: Uuid, title: z.string().trim().max(120).default(""), currency: z.enum(CURRENCIES), target: Money.min(1, "Write the sales you hope for"), maxSpend: Money.default(0), endsOn: Day.nullable().default(null) });
export async function createJoint(ws: { id: string; timezone: string }, userId: string, raw: unknown) {
  const i = CreateInput.parse(raw), from = today(ws.timezone), to = i.endsOn ?? DateTime.fromISO(from).plus({ days: 60 }).toISODate()!;
  checkDays(from, to);
  return tx(async (c) => {
    const l = await q1<{ name: string; status: string; currency: string | null }>(`SELECT l.name, l.status, p.currency FROM launches l JOIN products p ON p.id=l.product_id WHERE l.workspace_id=$1 AND l.id=$2 FOR UPDATE OF l`, [ws.id, i.launchId], c);
    if (!l || l.status === "archived") throw notFound("Launch");
    if (l.currency && l.currency !== i.currency) throw new AppError("MIXED_CURRENCY", `This product is priced in ${l.currency}`, 422);
    // Pressed twice: the same mission.
    const had = await q1<{ id: string }>(`SELECT id FROM joint_missions WHERE launch_id=$1 AND status<>'ended'`, [i.launchId], c); if (had) return had;
    const r = (await q1<{ id: string }>(`INSERT INTO joint_missions(workspace_id, launch_id, owner_id, title, currency, timezone, target, max_spend, starts_on, ends_on) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`, [ws.id, i.launchId, userId, i.title || l.name, i.currency, ws.timezone, i.target, i.maxSpend, from, to], c))!;
    await audit({ workspaceId: ws.id, actor: by(userId), action: "joint.create", entityType: "joint_mission", entityId: r.id, metadata: { target: i.target, maxSpend: i.maxSpend, currency: i.currency } }, c); return r;
  });
}
function checkDays(from: string, to: string) { const n = DateTime.fromISO(to).diff(DateTime.fromISO(from), "days").days; if (!(n >= 1 && n <= 180)) throw new AppError("BAD_DATE", "Choose a last day within the next 180 days", 422); }

/** One change at a time to one mission. */
async function locked<T>(workspaceId: string, id: string, fn: (c: PoolClient, m: Mission) => Promise<T>) {
  return tx(async (c) => { await q(`SELECT 1 FROM joint_missions WHERE workspace_id=$1 AND id=$2 FOR UPDATE`, [workspaceId, Uuid.parse(id)], c); return fn(c, await mission(workspaceId, id, c)); });
}
const open = (m: Mission) => { if (m.status === "ended") throw new AppError("ENDED", "This mission has ended", 409); };
const note = (m: Mission, actor: string, action: string, metadata: Record<string, unknown>, c: PoolClient) => audit({ workspaceId: m.workspace_id, actor, action: `joint.${action}`, entityType: "joint_mission", entityId: m.id, metadata }, c);
const pause = (c: PoolClient, m: Mission, why: Pause) => q(`UPDATE joint_missions SET status='paused', pause_reason=$2, updated_at=now() WHERE id=$1 AND status='active'`, [m.id, why], c);

export const ChangeInput = z.object({ target: Money.min(1), maxSpend: Money, endsOn: Day });
export const changeJoint = (workspaceId: string, userId: string, id: string, raw: unknown) => { const i = ChangeInput.parse(raw); return locked(workspaceId, id, async (c, m) => {
  open(m); checkDays(m.starts_on, i.endsOn); if (i.endsOn < today(m.timezone)) throw new AppError("BAD_DATE", "That day is over", 422);
  await q(`UPDATE joint_missions SET target=$2, max_spend=$3, ends_on=$4, updated_at=now() WHERE id=$1`, [m.id, i.target, i.maxSpend, i.endsOn], c); await note(m, by(userId), "change", { from: { target: m.target, maxSpend: m.max_spend, endsOn: m.ends_on }, to: i }, c);
}); };

/** `seen` is what the page showed. If a price or a cost changed since, the person is shown the new ones first. */
export const OfferInput = z.object({ seen: z.array(z.object({ id: Uuid.nullable(), name: z.string(), price: z.number().nullable(), cost: z.number().nullable() })).max(500), maxDiscount: z.number().int().min(0).max(90), minStock: z.number().int().min(0).max(1e6) });
export const approveOffer = (workspaceId: string, userId: string, id: string, raw: unknown) => { const i = OfferInput.parse(raw); return locked(workspaceId, id, async (c, m) => {
  open(m); const g = await goodsOf(workspaceId, m.product_id, c), room = roomFor(g.terms);
  if (!sameTerms(i.seen, g.terms)) throw new AppError("OFFER_CHANGED", "A price or a cost changed while you were looking. Check the new ones, then approve.", 409);
  if (!g.active) throw new AppError("NOT_FOR_SALE", "This product is not for sale now", 422);
  if (g.terms.some((t) => !t.price)) throw new AppError("NO_PRICE", "Give this product a price first", 422);
  if (g.currency && g.currency !== m.currency) throw new AppError("MIXED_CURRENCY", `This product is now priced in ${g.currency}`, 422);
  if (g.terms.some((t) => t.cost !== null && t.cost > t.price!)) throw new AppError("BELOW_COST", "An option sells for less than it costs you. Correct that first.", 422);
  if (room !== null && i.maxDiscount > room) throw new AppError("BELOW_COST", `More than ${room}% off sells below what it costs you`, 422);
  if (g.free !== null && g.free < i.minStock) throw new AppError("LOW_STOCK", `Only ${g.free} can be sold now, fewer than the ${i.minStock} you want to keep`, 422);
  await q(`UPDATE joint_offers SET withdrawn_at=now() WHERE mission_id=$1 AND withdrawn_at IS NULL`, [m.id], c);
  await q(`INSERT INTO joint_offers(workspace_id, mission_id, terms, max_discount, min_stock, approved_by) VALUES ($1,$2,$3,$4,$5,$6)`, [workspaceId, m.id, JSON.stringify(g.terms), i.maxDiscount, i.minStock, userId], c);
  await note(m, by(userId), "offer_approved", { maxDiscount: i.maxDiscount, minStock: i.minStock, options: g.terms.length }, c);
}); };
export const withdrawOffer = (workspaceId: string, userId: string, id: string) => locked(workspaceId, id, async (c, m) => {
  open(m); await q(`UPDATE joint_offers SET withdrawn_at=now() WHERE mission_id=$1 AND withdrawn_at IS NULL`, [m.id], c); await pause(c, m, "offer_missing"); await note(m, by(userId), "offer_withdrawn", {}, c);
});
/** The first start, and every start after a pause. Nothing is posted by this. */
export const startJoint = async (workspaceId: string, userId: string, id: string) => {
  await locked(workspaceId, id, async (c, m) => {
    open(m); if (m.status === "active") return; const s = await state(m, c); if (s.block) throw new AppError("NOT_READY", `${PAUSED[s.block]} Put that right first.`, 409); if (m.ends_on < today(m.timezone)) throw new AppError("BAD_DATE", "The last day is over. Choose a later one first.", 409);
    await q(`UPDATE joint_missions SET status='active', pause_reason=NULL, baseline=CASE WHEN status='draft' THEN $2 ELSE baseline END, updated_at=now() WHERE id=$1`, [m.id, m.status === "draft" ? await baselineOf(m) : null], c); await note(m, by(userId), m.status === "draft" ? "start" : "resume", {}, c);
  });
  await bring(await mission(workspaceId, id));
};
export const stopJoint = (workspaceId: string, userId: string, id: string, op: "pause" | "end") => locked(workspaceId, id, async (c, m) => {
  open(m); if (op === "pause") { if (m.status !== "active") throw new AppError("NOT_RUNNING", "It is not running", 409); await pause(c, m, "person"); } else await q(`UPDATE joint_missions SET status='ended', pause_reason=NULL, updated_at=now() WHERE id=$1`, [m.id], c);
  await note(m, by(userId), op, {}, c);
});

/** What this product sold in as many days before. Null when the business has no sales on record from before that time, because then zero would be a guess. */
async function baselineOf(m: Mission) {
  const from = start(m), to = DateTime.fromISO(m.ends_on, { zone: m.timezone }).plus({ days: 1 }), before = from.minus({ days: Math.round(to.diff(from, "days").days) });
  if (!(await q1(`SELECT 1 FROM commerce_orders WHERE workspace_id=$1 AND occurred_at < $2 LIMIT 1`, [m.workspace_id, before.toJSDate()]))) return null;
  return netOf(await salesOf(m.workspace_id, { id: m.product_id, name: m.product }, before.toJSDate(), from.toJSDate()), m.currency);
}
const start = (m: Mission) => DateTime.fromISO(m.starts_on, { zone: m.timezone });

// ---- people who asked to hear about it -------------------------------------------------------------
/** Brings everyone on the launch's list into Customers, once each, with the words they agreed to. Sends them nothing. */
export async function bring(m: Mission) {
  if (m.status !== "active") return 0;
  const rows = await q<Signup>(`SELECT s.id, s.email, s.name, s.consent_text, s.created_at, $3::text launch FROM launch_signups s WHERE s.workspace_id=$1 AND s.launch_id=$2 AND NOT EXISTS (SELECT 1 FROM joint_leads d WHERE d.mission_id=$4 AND d.signup_id=s.id) ORDER BY s.created_at LIMIT 500`, [m.workspace_id, m.launch_id, m.launch, m.id]);
  let n = 0;
  for (const s of rows) n += await tx(async (c) => {
    // Two at once: the second waits here, then finds the row. A person who left the list a moment ago is not brought in.
    if (!(await q1(`INSERT INTO joint_leads(mission_id, signup_id, workspace_id, state, joined_at) VALUES ($1,$2,$3,'known',$4) ON CONFLICT DO NOTHING RETURNING 1`, [m.id, s.id, m.workspace_id, s.created_at], c))) return 0;
    if (!(await q1(`SELECT 1 FROM launch_signups WHERE id=$1 FOR SHARE`, [s.id], c))) { await q(`DELETE FROM joint_leads WHERE mission_id=$1 AND signup_id=$2`, [m.id, s.id], c); return 0; }
    const r = await bringSignup(c, m.workspace_id, "system", s), stop = await q1(`SELECT 1 FROM suppressions WHERE workspace_id=$1 AND channel='email' AND address=$2`, [m.workspace_id, s.email], c);
    await q(`UPDATE joint_leads SET contact_id=$3, state=$4 WHERE mission_id=$1 AND signup_id=$2`, [m.id, s.id, r.contactId, stop ? "blocked" : r.created ? "added" : "known"], c); return 1;
  });
  return n;
}

/** Every ten minutes: ends what is over, holds what no longer fits the approval, and brings in the people who joined. No model is asked. */
export async function jointTick() {
  for (const { id, workspace_id } of await q<{ id: string; workspace_id: string }>(`SELECT m.id, m.workspace_id FROM joint_missions m JOIN workspaces w ON w.id=m.workspace_id WHERE m.status IN ('active','paused') AND w.status='ACTIVE' ORDER BY m.id`)) {
    try {
      const go = await locked(workspace_id, id, async (c, m) => {
        if (m.status !== "active" && m.status !== "paused") return null;
        if (m.ends_on < today(m.timezone)) { await q(`UPDATE joint_missions SET status='ended', pause_reason=NULL, updated_at=now() WHERE id=$1`, [id], c); await note(m, "system", "end", { why: "last day" }, c); await notify({ workspaceId: workspace_id, severity: "info", kind: "joint", message: `"${m.title}" is over. See what came of it in Shared missions.`, entityType: "joint_mission", entityId: id }, c); return null; }
        if (m.status === "paused") return null;
        const { block } = await state(m, c); if (!block) return m;
        await pause(c, m, block); await note(m, "system", "pause", { why: block }, c); await notify({ workspaceId: workspace_id, severity: "warning", kind: "joint", message: `"${m.title}" is paused. ${PAUSED[block]} Its posts wait until you start it again.`, entityType: "joint_mission", entityId: id }, c); return null;
      });
      if (go) await bring(go);
    } catch (e) { log("error", "shared mission", { id, error: String(e) }); }
  }
}

/** Asked just before a post goes out. Why it has to wait, or null. Posts that are not part of a shared mission are never held. */
export async function holdPost(c: PoolClient, workspaceId: string, postId: string) {
  const r = await q1<{ id: string }>(`SELECT m.id FROM launch_milestones s JOIN joint_missions m ON m.launch_id=s.launch_id AND m.status<>'ended' WHERE s.workspace_id=$1 AND $2::uuid = ANY(s.post_ids) LIMIT 1`, [workspaceId, postId], c); if (!r) return null;
  const m = await mission(workspaceId, r.id, c); if (m.status === "draft") return "SHARED_MISSION_NOT_STARTED: start the shared mission of this launch first";
  const why = m.pause_reason ?? (await state(m, c)).block; return why ? `SHARED_MISSION_PAUSED: ${PAUSED[why]}` : null;
}

// ---- results ---------------------------------------------------------------------------------------
/** The sales of one mission: through a link of its launch, or by someone on its list within the days agreed, but never one that belongs to a later list or another link. */
async function salesIn(m: Mission): Promise<{ all: Sale[]; mine: (Sale & { by: "link" | "list" })[] }> {
  const from = start(m), end = DateTime.fromISO(m.ends_on, { zone: m.timezone }).plus({ days: 1 });
  const [all, links, leads] = await Promise.all([salesOf(m.workspace_id, { id: m.product_id, name: m.product }, from.toJSDate(), end.toJSDate()),
    q<{ id: string }>(`SELECT link_id id FROM launch_milestones WHERE launch_id=$1 AND link_id IS NOT NULL`, [m.launch_id]),
    q<{ contact_id: string; joined_at: Date; mission_id: string; days: number }>(`SELECT d.contact_id, d.joined_at, d.mission_id, x.window_days days FROM joint_leads d JOIN joint_missions x ON x.id=d.mission_id JOIN launches l ON l.id=x.launch_id WHERE d.workspace_id=$1 AND l.product_id=$2 AND d.contact_id IS NOT NULL ORDER BY d.joined_at DESC, d.mission_id`, [m.workspace_id, m.product_id])]);
  const ours = new Set(links.map((l) => l.id));
  return { all, mine: all.flatMap((s): (Sale & { by: "link" | "list" })[] => {
    if (s.link && ours.has(s.link)) return [{ ...s, by: "link" }]; if (s.coded || !s.contact) return [];
    const last = leads.find((d) => d.contact_id === s.contact && d.joined_at <= s.at && +s.at - +d.joined_at <= d.days * 86400_000); return last?.mission_id === m.id ? [{ ...s, by: "list" }] : [];
  }) };
}
const counts = async (m: Mission) => (await q1<{ signups: number; leads: number; added: number; known: number; blocked: number }>(`SELECT (SELECT count(*) FROM launch_signups WHERE launch_id=$2)::int signups, count(d.*)::int leads, count(*) FILTER (WHERE d.state='added')::int added, count(*) FILTER (WHERE d.state='known')::int known, count(*) FILTER (WHERE d.state='blocked')::int blocked FROM joint_leads d WHERE d.mission_id=$1`, [m.id, m.launch_id]))!;

export type Step = { studio: "Growth" | "Business"; label: string; done: boolean; href: string };
/** For people who may see the brand's money (every role but "Own customers"). */
export async function fullView(workspaceId: string, id: string) {
  const m = await mission(workspaceId, id), [s, n, { all, mine }, posts, people, ideas] = await Promise.all([state(m), counts(m), salesIn(m),
    q1<{ planned: number; drafted: number; out: number }>(`SELECT (SELECT count(*) FROM launch_milestones WHERE launch_id=$1)::int planned, count(p.*)::int drafted, count(*) FILTER (WHERE EXISTS (SELECT 1 FROM publications b WHERE b.post_id=p.id AND NOT b.is_mock))::int "out" FROM launch_milestones s JOIN posts p ON p.id=ANY(s.post_ids) WHERE s.launch_id=$1`, [m.launch_id]),
    q<{ id: string; email: string; on: boolean }>(`SELECT u.id, u.email, a.user_id IS NOT NULL "on" FROM workspace_members w JOIN users u ON u.id=w.user_id LEFT JOIN joint_access a ON a.mission_id=$2 AND a.user_id=u.id AND a.revoked_at IS NULL WHERE w.workspace_id=$1 AND w.role='staff' ORDER BY u.email`, [workspaceId, id]),
    q<{ id: string; body: string; created_at: Date; done: boolean; by: string | null }>(`SELECT i.id, i.body, i.created_at, i.done_at IS NOT NULL done, u.email "by" FROM joint_ideas i LEFT JOIN users u ON u.id=i.user_id WHERE i.mission_id=$1 ORDER BY i.created_at DESC LIMIT 50`, [id])]);
  const results = resultsOf(m.currency, mine, s.direct), steps: Step[] = [
    { studio: "Business", label: "Approve the offer", done: Boolean(s.offer) && s.block !== "offer_changed", href: "#offer" },
    { studio: "Growth", label: "Put the waiting-list page online", done: m.published, href: `/launches?l=${m.launch_id}` },
    { studio: "Growth", label: "Prepare the posts", done: posts!.drafted > 0, href: `/launches?l=${m.launch_id}` },
    { studio: "Growth", label: "First post published", done: posts!.out > 0, href: "/approvals" },
    { studio: "Business", label: "First person from the list in Customers", done: n.leads > 0, href: "/crm" },
    { studio: "Business", label: "First paid order", done: results.orders > 0, href: "/orders" }];
  const [buyers, cases, team] = await Promise.all([peopleOf(m, mine), casesOf(m), q<{ id: string; email: string }>(`SELECT u.id, u.email FROM workspace_members w JOIN users u ON u.id=w.user_id WHERE w.workspace_id=$1 AND w.role IN ('owner','manager','editor') ORDER BY u.email`, [workspaceId])]);
  return { ...m, buyers, cases, team, url: m.published ? landingUrl(m.slug) : null, offer: s.offer, goods: s.goods, room: roomFor(s.goods.terms), block: s.block, spent: s.spent, people, ideas, steps, counts: n, results, /** Every sale of the product in the time, linked or not, next to the baseline. */ allSales: netOf(all, m.currency), next: nextTest(m, s.block, n.signups, n.leads, results) };
}
/** Fixed rules, so the same facts always give the same advice. */
function nextTest(m: Mission, block: Pause | null, signups: number, leads: number, r: { orders: number; refunded: number }) {
  if (m.status === "draft") return block ? "Approve the offer, then start the mission." : "Everything is ready. Start the mission.";
  if (m.status === "paused") return "Put right what stopped it, then start it again.";
  if (!m.published) return "Put the waiting-list page online. Until then nobody can join.";
  if (!signups) return "Nobody has joined yet. Try the page with ten people you know before you spend anything.";
  if (r.refunded > 0 && r.refunded * 4 >= r.orders) return "One in four buyers or more got money back. Ask them why before you bring more people.";
  if (!r.orders) return leads < 10 ? "A few people joined. Ask each of them what would make them buy." : "People join but nobody has bought. Test a clearer offer on the page, one change at a time.";
  return "People buy. Repeat the post that brought most of them, and change one thing to compare.";
}

// ---- one person with the "Own customers" role ------------------------------------------------------
const MAY = `joint_access a JOIN workspace_members w ON w.workspace_id=a.workspace_id AND w.user_id=a.user_id`;
/** What Growth and a restricted person get: whether it may be promoted and at which price. No cost, margin, sum, limit or name of a customer. */
export async function safeView(m: Mission) {
  const [s, n, facts, { mine }] = await Promise.all([state(m), counts(m), q1<{ d: string; f: string[] }>(`SELECT approved_description d, approved_facts f FROM products WHERE id=$1`, [m.product_id]), salesIn(m)]), ok = m.status === "active" && !s.block, p = s.offer && lowest(s.offer.terms);
  return { id: m.id, title: m.title, product: m.product, description: facts!.d, facts: facts!.f, from: m.starts_on, to: m.ends_on, over: m.status === "ended", mayPromote: ok, price: ok && p ? `${s.offer!.terms.length > 1 ? "from " : ""}${show(p, m.currency)}` : null, page: ok && m.published ? landingUrl(m.slug) : null, joined: n.signups, orders: mine.length };
}
export type Safe = Awaited<ReturnType<typeof safeView>>;
/** The same answer for "not yours", "no longer yours" and "does not exist". */
async function mineOne(workspaceId: string, userId: string, id: string) {
  if (!Uuid.safeParse(id).success || !(await q1(`SELECT 1 FROM ${MAY} WHERE a.workspace_id=$1 AND a.user_id=$2 AND a.mission_id=$3 AND a.revoked_at IS NULL AND w.role='staff'`, [workspaceId, userId, id]))) throw notFound("Mission");
  return mission(workspaceId, id);
}
export const myMissions = (workspaceId: string, userId: string) => q<{ id: string; title: string; product: string }>(`SELECT m.id, m.title, p.name product FROM ${FROM} JOIN joint_access a ON a.mission_id=m.id JOIN workspace_members w ON w.workspace_id=a.workspace_id AND w.user_id=a.user_id WHERE m.workspace_id=$1 AND a.user_id=$2 AND a.revoked_at IS NULL AND w.role='staff' AND m.status<>'draft' ORDER BY (m.status='ended'), m.created_at DESC`, [workspaceId, userId]);
export async function myMission(workspaceId: string, userId: string, id: string) {
  const m = await mineOne(workspaceId, userId, id); if (m.status === "draft") throw notFound("Mission");
  return { ...(await safeView(m)), ideas: await q<{ id: string; body: string; done: boolean; created_at: Date }>(`SELECT id, body, done_at IS NOT NULL done, created_at FROM joint_ideas WHERE mission_id=$1 AND user_id=$2 ORDER BY created_at DESC LIMIT 50`, [id, userId]) };
}
export async function addIdea(workspaceId: string, userId: string, id: string, raw: unknown) {
  const body = z.string().trim().min(3, "Write your idea first").max(1500).parse(raw), m = await mineOne(workspaceId, userId, id); if (m.status === "ended" || m.status === "draft") throw new AppError("ENDED", "This campaign is not running", 409);
  await q(`INSERT INTO joint_ideas(workspace_id, mission_id, user_id, body) VALUES ($1,$2,$3,$4)`, [workspaceId, id, userId, body]); await notify({ workspaceId, severity: "info", kind: "joint", message: `A new post idea for "${m.title}" waits in Shared missions.`, entityType: "joint_mission", entityId: id });
}
// ---- what belongs to somebody else ------------------------------------------------------------------
/** People of this mission whom a complaint can be about: on its list, or buyers of it. */
async function peopleOf(m: Mission, mine: Sale[]) { return q<{ id: string; name: string }>(`SELECT id, COALESCE(NULLIF(name,''), email, phone, 'Without a name') "name" FROM contacts WHERE workspace_id=$1 AND (id = ANY($2) OR id IN (SELECT contact_id FROM joint_leads WHERE mission_id=$3)) ORDER BY 2 LIMIT 500`, [m.workspace_id, mine.map((s) => s.contact).filter(Boolean), m.id]); }
const casesOf = (m: Mission) => q<{ id: string; at: Date; ticket: { subject: string; status: string; priority: string } | null; partner: { id: string; name: string; status: Status } | null; note: string }>(`SELECT c.id, c.note, c.created_at "at", CASE WHEN t.id IS NULL THEN NULL ELSE jsonb_build_object('subject', t.subject, 'status', t.status, 'priority', t.priority) END ticket, CASE WHEN p.id IS NULL THEN NULL ELSE jsonb_build_object('id', p.id, 'name', p.name, 'status', p.status) END partner FROM joint_cases c LEFT JOIN support_tickets t ON t.id=c.ticket_id LEFT JOIN partners p ON p.id=c.partner_id WHERE c.workspace_id=$1 AND c.mission_id=$2 ORDER BY c.created_at DESC LIMIT 50`, [m.workspace_id, m.id]);
/** A complaint becomes a ticket for support. Nothing is answered or promised here. */
export async function complain(workspaceId: string, userId: string, id: string, raw: unknown) {
  const i = z.object({ contactId: Uuid, what: z.string().trim().min(3, "Write what went wrong").max(2000), urgent: z.boolean().default(false) }).strict().parse(raw), m = await mission(workspaceId, id), { mine } = await salesIn(m); if (!(await peopleOf(m, mine)).some((p) => p.id === i.contactId)) throw notFound("Customer");
  // The same words twice are one complaint.
  const had = await q1<{ id: string }>(`SELECT c.ticket_id id FROM joint_cases c JOIN support_tickets t ON t.id=c.ticket_id JOIN support_ticket_events e ON e.ticket_id=t.id AND e.kind='opened' WHERE c.mission_id=$1 AND t.contact_id=$2 AND e.body=$3 AND t.status IN ('open','pending')`, [m.id, i.contactId, i.what]); if (had) return had;
  const t = await createTicket(workspaceId, by(userId), { contactId: i.contactId, subject: `${m.title}: ${i.what}`.replace(/\s+/g, " ").slice(0, 160), priority: i.urgent ? "urgent" : "normal", note: i.what });
  await q(`INSERT INTO joint_cases(workspace_id, mission_id, ticket_id, created_by) VALUES ($1,$2,$3,$4)`, [workspaceId, m.id, t.id, userId]); return t;
}
/** Somebody offers to work together: it goes to Partnerships, where a person looks at it before anything is written. */
export async function proposePartner(workspaceId: string, userId: string, id: string, raw: unknown) {
  const i = z.object({ name: z.string().trim().min(2, "Who is it?").max(120), website: z.string().trim().max(300).default(""), what: z.string().trim().min(3, "Write what they offer").max(700) }).strict().parse(raw), m = await mission(workspaceId, id); open(m);
  const p = await addPartner(workspaceId, by(userId), { name: i.name, kind: "other", website: i.website || null, reason: `From the shared mission “${m.title}”. ${i.what}` });
  await q(`INSERT INTO joint_cases(workspace_id, mission_id, partner_id, note, created_by) VALUES ($1,$2,$3,$4,$5) ON CONFLICT (mission_id, partner_id) DO UPDATE SET note=$4`, [workspaceId, m.id, p.id, i.what, userId]); return { id: p.id, known: !p.created };
}
/** Who answers for it: somebody who can see the whole mission and act on it. */
export const giveTo = (workspaceId: string, userId: string, id: string, who: string) => locked(workspaceId, id, async (c, m) => {
  open(m); if (!(await q1(`SELECT 1 FROM workspace_members WHERE workspace_id=$1 AND user_id=$2 AND role IN ('owner','manager','editor')`, [workspaceId, who], c))) throw notFound("Person");
  if (m.owner_id === who) return; await q(`UPDATE joint_missions SET owner_id=$2, updated_at=now() WHERE id=$1`, [m.id, who], c); await note(m, by(userId), "answers_for_it", { user: who }, c);
});
export async function ideaDone(workspaceId: string, id: string, ideaId: string) { if (!(await q1(`UPDATE joint_ideas SET done_at=COALESCE(done_at, now()) WHERE workspace_id=$1 AND mission_id=$2 AND id=$3 RETURNING 1`, [workspaceId, Uuid.parse(id), Uuid.parse(ideaId)]))) throw notFound("Idea"); }
/** Only for people with the "Own customers" role; everybody else sees the whole mission already. */
export const share = (workspaceId: string, userId: string, id: string, who: string, on: boolean) => locked(workspaceId, id, async (c, m) => {
  if (on && !(await q1(`SELECT 1 FROM workspace_members WHERE workspace_id=$1 AND user_id=$2 AND role='staff'`, [workspaceId, Uuid.parse(who)], c))) throw notFound("Person");
  if (on) await q(`INSERT INTO joint_access(mission_id, user_id, workspace_id, given_by) VALUES ($1,$2,$3,$4) ON CONFLICT (mission_id, user_id) DO UPDATE SET revoked_at=NULL, given_by=$4, given_at=now() WHERE joint_access.revoked_at IS NOT NULL`, [id, who, workspaceId, userId], c);
  else await q(`UPDATE joint_access SET revoked_at=now() WHERE mission_id=$1 AND user_id=$2 AND revoked_at IS NULL`, [id, Uuid.parse(who)], c);
  await note(m, by(userId), on ? "access_given" : "access_taken", { user: who }, c);
});
/** For agents. A person who left the brand, or may only see their own customers, gets nothing through an agent either. */
export async function forAgents(workspaceId: string, userId: string | null) {
  if (userId && !(await q1(`SELECT 1 FROM workspace_members WHERE workspace_id=$1 AND user_id=$2 AND role<>'staff'`, [workspaceId, userId]))) return [];
  return Promise.all((await listJoint(workspaceId)).filter((m) => m.status !== "ended").slice(0, 5).map(async (m) => ({ ...(await safeView(m)), state: m.status })));
}
