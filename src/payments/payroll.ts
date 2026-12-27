import type { PoolClient } from "pg";
import { z } from "zod";
import { audit, notify } from "@/lib/audit";
import { sha256Hex } from "@/lib/crypto";
import { q, q1, tx } from "@/lib/db";
import { AppError, notFound } from "@/lib/errors";
import { phoneOf } from "@/lib/intake";
import { CURRENCIES, show } from "@/lib/minor";
import { nextPeriod, paydayIn, payPeriod, workPay, type Every, type Line, type Period, type Worked } from "@/lib/payroll";
import { listTeam } from "@/domain/team";
import { tellPrivately } from "./private-messages";

/**
 * Payroll. Rules:
 *  - Torch prepares each pay by itself. An owner approves it, pays outside Torch and writes it down. No code here can move money.
 *  - Torch does not work out tax or pensions. The owner enters what an adviser tells them, as a deduction.
 *  - A yes is bound to exactly the lines on the screen, and an approved payslip never changes: it is cancelled and made again.
 *  - Only owners see or change pay; anyone else sees their own payslips. No agent, notice or audit line holds a name with an amount.
 */
export type Staff = { id: string; user_id: string | null; name: string; job: string | null; phone: string | null; email: string | null; may_message: boolean; salary: string; currency: string; every: Every; starts_on: string; ends_on: string | null; since: string };
type Ws = { id: string; name: string };
const Uuid = z.string().uuid(), Amount = z.number().int().min(1).max(1e13), Day = z.string().date(), by = (u: string) => `user:${u}`;
const TODAY = `(now() AT TIME ZONE (SELECT timezone FROM workspaces WHERE id=$1))::date`;
const todayIn = async (ws: string, c?: PoolClient) => (await q1<{ d: string }>(`SELECT to_char(${TODAY},'YYYY-MM-DD') d`, [ws], c))!.d;
const STAFF = `SELECT id, user_id, name, job, phone, email, may_message, salary, currency, every, to_char(starts_on,'YYYY-MM-DD') starts_on, to_char(ends_on,'YYYY-MM-DD') ends_on, to_char((created_at AT TIME ZONE (SELECT timezone FROM workspaces WHERE id=$1))::date,'YYYY-MM-DD') since FROM staff WHERE workspace_id=$1`;
export const listStaff = (ws: string, c?: PoolClient) => q<Staff>(`${STAFF} ORDER BY ends_on IS NOT NULL, created_at`, [ws], c);
export const staffOf = (ws: string, userId: string) => q1<Staff>(`${STAFF} AND user_id=$2`, [ws, userId]);
export const getPayday = async (ws: string) => (await q1<{ payday: number }>(`SELECT payday FROM payment_settings WHERE workspace_id=$1`, [ws]))?.payday ?? 28;
export async function savePayday(ws: string, userId: string, raw: unknown) {
  const day = z.number().int().min(1).max(31).parse(raw); await q(`INSERT INTO payment_settings(workspace_id, payday) VALUES ($1,$2) ON CONFLICT (workspace_id) DO UPDATE SET payday=$2, updated_at=now()`, [ws, day]);
  await audit({ workspaceId: ws, actor: by(userId), action: "payroll.payday", entityType: "workspace", entityId: ws, metadata: { day } }); return { ok: true };
}

// ---- people, allowances, deductions, advances ----------------------------------------------------------
export const StaffInput = z.object({ id: Uuid.nullable().default(null), userId: Uuid.nullable().default(null), name: z.string().trim().min(1, "Write a name").max(120), job: z.string().trim().max(120).nullable().default(null), phone: z.string().trim().max(30).nullable().default(null), email: z.string().trim().toLowerCase().max(200).email("Check the email address").nullable().default(null), mayMessage: z.boolean().default(false), salary: z.number().int().min(0).max(1e13), currency: z.enum(CURRENCIES), every: z.enum(["month", "week"]), startsOn: Day, endsOn: Day.nullable().default(null) }).strict();
export async function saveStaff(ws: string, userId: string, raw: unknown) {
  const b = StaffInput.parse(raw), phone = b.phone ? phoneOf(b.phone, b.currency) : null, set = [b.name, b.job || null, phone, b.email, b.mayMessage, b.salary, b.currency, b.every, b.startsOn, b.endsOn];
  if (b.phone && !phone) throw new AppError("PHONE", "Check the phone number", 422);
  if (b.mayMessage && !phone && !b.email) throw new AppError("NO_ADDRESS", "Add a phone number or an email address first", 422);
  if (b.endsOn && b.endsOn < b.startsOn) throw new AppError("DATES", "The last day is before the first day", 422);
  if (!b.id && b.userId && !(await listTeam(ws)).some((m) => m.id === b.userId)) throw notFound("Team member");
  return tx(async (c) => {
    if (b.id) {
      const old = await q1<{ currency: string; every: string }>(`SELECT currency, every FROM staff WHERE workspace_id=$1 AND id=$2 FOR UPDATE`, [ws, b.id], c); if (!old) throw notFound("Person");
      // A different rhythm or currency would overlap with pay and advances that are already written down.
      if ((old.currency !== b.currency || old.every !== b.every) && (await q1(`SELECT 1 FROM payslips WHERE staff_id=$1 AND voided_at IS NULL UNION ALL SELECT 1 FROM staff_advances WHERE staff_id=$1 AND voided_at IS NULL LIMIT 1`, [b.id], c))) throw new AppError("STARTED", "This person was already paid this way. Give them a last day and add them again.", 409);
    }
    const id = b.id ? (await q1<{ id: string }>(`UPDATE staff SET name=$3, job=$4, phone=$5, email=$6, may_message=$7, salary=$8, currency=$9, every=$10, starts_on=$11, ends_on=$12 WHERE workspace_id=$1 AND id=$2 RETURNING id`, [ws, b.id, ...set], c))?.id
      : (await q1<{ id: string }>(`INSERT INTO staff(workspace_id, user_id, name, job, phone, email, may_message, salary, currency, every, starts_on, ends_on) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) ON CONFLICT DO NOTHING RETURNING id`, [ws, b.userId, ...set], c))?.id;
    if (!id) throw new AppError("ALREADY", "This person is already on the list", 409);
    await audit({ workspaceId: ws, actor: by(userId), action: b.id ? "payroll.person_changed" : "payroll.person_added", entityType: "staff", entityId: id }, c); return { id };
  });
}

export type Item = { id: string; staff_id: string | null; name: string; kind: "add" | "deduct"; amount: string | null; currency: string | null; rate_bp: number | null; kept_back: boolean; only_on: string | null };
export const listItems = (ws: string, c?: PoolClient) => q<Item>(`SELECT id, staff_id, name, kind, amount, currency, rate_bp, kept_back, to_char(only_on,'YYYY-MM-DD') only_on FROM pay_items WHERE workspace_id=$1 AND ended_at IS NULL ORDER BY created_at, id`, [ws], c);
export const ItemInput = z.object({ staffId: Uuid.nullable(), name: z.string().trim().min(1, "Write what it is for").max(80), kind: z.enum(["add", "deduct"]), amount: Amount.nullable().default(null), currency: z.enum(CURRENCIES).nullable().default(null), rateBp: z.number().int().min(1).max(10_000).nullable().default(null), passOn: z.boolean().default(false), /** The first day of the one period it is for. */ onlyOn: Day.nullable().default(null) }).strict();
export async function addItem(ws: string, userId: string, raw: unknown) {
  const b = ItemInput.parse(raw); if ((b.amount === null) === (b.rateBp === null) || (b.amount === null) !== (b.currency === null)) throw new AppError("ONE_ONLY", "Write an amount or a percentage", 422);
  if (b.passOn && b.kind !== "deduct") throw new AppError("NOT_POSSIBLE", "Only a deduction can be kept back for someone else", 422); if (b.onlyOn && !b.staffId) throw new AppError("ONE_PERSON", "Choose the person it is for", 422);
  if (b.staffId && !(await q1(`SELECT 1 FROM staff WHERE workspace_id=$1 AND id=$2`, [ws, b.staffId]))) throw notFound("Person");
  const r = (await q1<{ id: string }>(`INSERT INTO pay_items(workspace_id, staff_id, name, kind, amount, currency, rate_bp, kept_back, only_on) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`, [ws, b.staffId, b.name, b.kind, b.amount, b.currency, b.rateBp, b.passOn, b.onlyOn]))!;
  await audit({ workspaceId: ws, actor: by(userId), action: "payroll.item_added", entityType: "pay_item", entityId: r.id, metadata: { kind: b.kind } }); return r;
}
export async function stopItem(ws: string, userId: string, id: string) {
  if (!(await q1(`UPDATE pay_items SET ended_at=now() WHERE workspace_id=$1 AND id=$2 AND ended_at IS NULL RETURNING id`, [ws, id]))) throw notFound("Allowance or deduction");
  await audit({ workspaceId: ws, actor: by(userId), action: "payroll.item_stopped", entityType: "pay_item", entityId: id }); return { ok: true };
}

export type Advance = { id: string; staff_id: string; amount: string; back: string; left: string; currency: string; given_on: string };
export const listAdvances = (ws: string, c?: PoolClient) => q<Advance>(`SELECT a.id, a.staff_id, a.amount, a.back, a.currency, to_char(a.given_on,'YYYY-MM-DD') given_on, (a.amount - COALESCE((SELECT sum(x.amount) FROM payslip_advances x JOIN payslips s ON s.id=x.payslip_id WHERE x.advance_id=a.id AND s.voided_at IS NULL),0))::text AS left FROM staff_advances a WHERE a.workspace_id=$1 AND a.voided_at IS NULL ORDER BY a.given_on, a.created_at`, [ws], c);
const expense = async (c: PoolClient, ws: string, userId: string, day: string, amount: number, currency: string, category: string) => (await q1<{ id: string }>(`INSERT INTO expenses(workspace_id, spent_on, amount, currency, category, created_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`, [ws, day, amount, currency, category, userId], c))!.id;
export const AdvanceInput = z.object({ id: Uuid, staffId: Uuid, amount: Amount, back: Amount, givenOn: Day }).strict();
/** Money already handed over. It is an expense on that day, and each pay is smaller until it is paid back. */
export async function giveAdvance(ws: string, userId: string, raw: unknown) {
  const b = AdvanceInput.parse(raw);
  return tx(async (c) => {
    const s = await q1<{ currency: string }>(`SELECT currency FROM staff WHERE workspace_id=$1 AND id=$2 FOR UPDATE`, [ws, b.staffId], c); if (!s) throw notFound("Person");
    if (await q1(`SELECT 1 FROM staff_advances WHERE workspace_id=$1 AND id=$2 AND staff_id=$3 AND amount=$4`, [ws, b.id, b.staffId, b.amount], c)) return { id: b.id, created: false };
    if (b.givenOn > (await todayIn(ws, c))) throw new AppError("FUTURE", "The date is in the future", 422);
    await q(`INSERT INTO staff_advances(id, workspace_id, staff_id, amount, back, currency, given_on, expense_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`, [b.id, ws, b.staffId, b.amount, Math.min(b.back, b.amount), s.currency, b.givenOn, await expense(c, ws, userId, b.givenOn, b.amount, s.currency, "Salary advance")], c);
    await audit({ workspaceId: ws, actor: by(userId), action: "payroll.advance", entityType: "staff_advance", entityId: b.id }, c); return { id: b.id, created: true };
  });
}
export async function voidAdvance(ws: string, userId: string, id: string) {
  return tx(async (c) => {
    const a = await q1<{ expense_id: string | null }>(`SELECT a.expense_id FROM staff_advances a JOIN staff s ON s.id=a.staff_id WHERE a.workspace_id=$1 AND a.id=$2 AND a.voided_at IS NULL FOR UPDATE OF s, a`, [ws, id], c); if (!a) throw notFound("Advance");
    if (await q1(`SELECT 1 FROM payslip_advances x JOIN payslips p ON p.id=x.payslip_id WHERE x.advance_id=$1 AND p.voided_at IS NULL`, [id], c)) throw new AppError("USED", "Part of this advance was already taken from a pay", 409);
    await q(`UPDATE staff_advances SET voided_at=now() WHERE id=$1`, [id], c); await q(`UPDATE expenses SET removed_at=now() WHERE id=$1 AND removed_at IS NULL`, [a.expense_id], c);
    await audit({ workspaceId: ws, actor: by(userId), action: "payroll.advance_removed", entityType: "staff_advance", entityId: id }, c); return { ok: true };
  });
}

// ---- preparing -----------------------------------------------------------------------------------------
export type Draft = Worked & Period & { staff_id: string; name: string; currency: string; /** What a yes is bound to. */ seen: string };
/** Every pay that nobody decided yet, up to this month or week, oldest first. Always worked out fresh; nothing is stored until a yes. */
export async function drafts(ws: string, c?: PoolClient): Promise<Draft[]> {
  const today = await todayIn(ws, c), people = await listStaff(ws, c), items = await listItems(ws, c), advances = await listAdvances(ws, c), left = new Map(advances.map((a) => [a.id, Number(a.left)])), out: Draft[] = [];
  const done = new Set((await q<{ k: string }>(`SELECT staff_id||to_char(starts_on,'YYYY-MM-DD') k FROM payslips WHERE workspace_id=$1 AND voided_at IS NULL`, [ws], c)).map((x) => x.k));
  for (const s of people) {
    // Pay from before the person was added to Torch is not ours to ask about.
    const now = payPeriod(today, s.every).from, begin = s.starts_on > s.since ? s.starts_on : s.since, all: Period[] = [];
    for (let p = payPeriod(begin, s.every); p.from <= now; p = nextPeriod(p, s.every)) all.push(p);
    for (const p of all.slice(-12)) {
      if (done.has(s.id + p.from) || (s.ends_on && s.ends_on < p.from)) continue;
      const mine = items.filter((i) => (!i.staff_id || i.staff_id === s.id) && (!i.only_on || i.only_on === p.from) && (!i.currency || i.currency === s.currency)).map((i) => ({ name: i.name, kind: i.kind, amount: i.amount === null ? null : Number(i.amount), rateBp: i.rate_bp, passOn: i.kept_back }));
      const w = workPay(p, { salary: Number(s.salary), startsOn: s.starts_on, endsOn: s.ends_on }, mine, advances.filter((a) => a.staff_id === s.id).map((a) => ({ id: a.id, back: Number(a.back), left: left.get(a.id)! })));
      for (const l of w.lines) if (l.advanceId) left.set(l.advanceId, left.get(l.advanceId)! - l.amount);
      out.push({ ...w, ...p, staff_id: s.id, name: s.name, currency: s.currency, seen: sha256Hex(JSON.stringify([s.id, p, s.currency, w.lines, w.net])) });
    }
  }
  return out.sort((a, b) => a.from.localeCompare(b.from));
}

// ---- deciding and paying -------------------------------------------------------------------------------
export const ApproveInput = z.object({ decision: z.enum(["approve", "skip"]), items: z.array(z.object({ staffId: Uuid, from: Day, seen: z.string().length(64) }).strict()).min(1).max(500) }).strict();
/** All of it or nothing. If a salary, an advance or anything else changed since the owner saw it, nothing is decided. */
export async function approvePay(ws: string, userId: string, raw: unknown) {
  const b = ApproveInput.parse(raw), skip = b.decision === "skip";
  return tx(async (c) => {
    await q(`SELECT 1 FROM staff WHERE workspace_id=$1 AND id=ANY($2::uuid[]) ORDER BY id FOR UPDATE`, [ws, b.items.map((i) => i.staffId)], c); const now = await drafts(ws, c);
    for (const i of b.items) {
      const d = now.find((x) => x.staff_id === i.staffId && x.from === i.from); if (!d || d.seen !== i.seen) throw new AppError("CHANGED", "This pay changed since you opened the page. Look again.", 409);
      if (d.short && !skip) throw new AppError("TOO_MUCH", `The deductions of ${d.name} are more than the pay`, 422);
      const r = await q1<{ id: string }>(`INSERT INTO payslips(workspace_id, staff_id, starts_on, ends_on, currency, gross, net, lines, skipped, approved_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT DO NOTHING RETURNING id`, [ws, d.staff_id, d.from, d.to, d.currency, skip ? 0 : d.gross, skip ? 0 : d.net, JSON.stringify(skip ? [] : d.lines), skip, by(userId)], c); if (!r) throw new AppError("CHANGED", "This pay was already decided. Look again.", 409);
      if (!skip) for (const l of d.lines) if (l.advanceId) await q(`INSERT INTO payslip_advances(payslip_id, workspace_id, advance_id, amount) VALUES ($1,$2,$3,$4)`, [r.id, ws, l.advanceId, l.amount], c);
      await audit({ workspaceId: ws, actor: by(userId), action: skip ? "payroll.skipped" : "payroll.approved", entityType: "payslip", entityId: r.id, metadata: { period: d.from } }, c);
    }
    return { ok: true };
  });
}
/** Takes back an approval or a skipped pay. Torch prepares the pay again. Money that was paid must be taken out first. */
export async function cancelSlip(ws: string, userId: string, id: string) {
  return tx(async (c) => {
    const s = await q1<{ payment_id: string | null }>(`SELECT p.payment_id FROM payslips p JOIN staff s ON s.id=p.staff_id WHERE p.workspace_id=$1 AND p.id=$2 AND p.voided_at IS NULL FOR UPDATE OF s, p`, [ws, id], c); if (!s) throw notFound("Payslip");
    if (s.payment_id) throw new AppError("PAID", "This pay was already paid. Take out the payment first.", 409);
    await q(`UPDATE payslips SET voided_at=now() WHERE id=$1`, [id], c); await audit({ workspaceId: ws, actor: by(userId), action: "payroll.cancelled", entityType: "payslip", entityId: id }, c); return { ok: true };
  });
}
export const PAYROLL_TEMPLATES = { paid: { name: "salary_paid", body: "Hello {{first_name|there}}, {{brand}} wrote down your pay of {{amount}} for {{period}}. If you did not receive it, please tell them." } } as const;
const say = (day: string) => new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${day}T12:00:00Z`));
export const periodText = (p: Period) => (p.from.endsWith("-01") && p.to.slice(8) >= "28" && p.from.slice(0, 7) === p.to.slice(0, 7) ? say(p.from).replace(/^\d+ /, "") : `${say(p.from)} to ${say(p.to)}`);
export const PayInput = z.object({ id: Uuid, slips: z.array(Uuid).min(1).max(500), currency: z.enum(CURRENCIES), amount: Amount, paidOn: Day, method: z.enum(["transfer", "cash", "other"]), reference: z.string().trim().max(120).nullable().default(null), tell: z.boolean().default(false) }).strict();
/** Writes down pay that a person already sent outside Torch, as one expense. Each payslip can be paid once only. */
export async function recordPay(ws: Ws, userId: string, raw: unknown) {
  const b = PayInput.parse(raw), ids = [...new Set(b.slips)];
  return tx(async (c) => {
    await q(`SELECT 1 FROM payslips WHERE workspace_id=$1 AND id=ANY($2::uuid[]) ORDER BY id FOR UPDATE`, [ws.id, ids], c);
    if (await q1(`SELECT 1 FROM payroll_payments WHERE workspace_id=$1 AND id=$2 AND amount=$3`, [ws.id, b.id, b.amount], c)) return { id: b.id, created: false, told: [] as string[] };
    const l = await q<{ id: string; staff_id: string; net: string; from: string; to: string }>(`SELECT id, staff_id, net, to_char(starts_on,'YYYY-MM-DD') "from", to_char(ends_on,'YYYY-MM-DD') "to" FROM payslips WHERE workspace_id=$1 AND id=ANY($2::uuid[]) AND currency=$3 AND payment_id IS NULL AND voided_at IS NULL AND NOT skipped ORDER BY starts_on`, [ws.id, ids, b.currency], c);
    if (l.length !== ids.length || l.reduce((n, x) => n + Number(x.net), 0) !== b.amount) throw new AppError("CHANGED", "What is to be paid changed since you opened this page. Look again.", 409);
    if (b.paidOn > (await todayIn(ws.id, c))) throw new AppError("FUTURE", "The date is in the future", 422);
    await q(`INSERT INTO payroll_payments(id, workspace_id, currency, amount, paid_on, method, reference, expense_id, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`, [b.id, ws.id, b.currency, b.amount, b.paidOn, b.method, b.reference || null, await expense(c, ws.id, userId, b.paidOn, b.amount, b.currency, "Salaries"), userId], c);
    await q(`UPDATE payslips SET payment_id=$2 WHERE id=ANY($1::uuid[])`, [ids, b.id], c); await audit({ workspaceId: ws.id, actor: by(userId), action: "payroll.paid", entityType: "payroll_payment", entityId: b.id, metadata: { people: new Set(l.map((x) => x.staff_id)).size } }, c);
    const told: string[] = [];
    if (b.tell) for (const s of await listStaff(ws.id, c)) { const mine = l.filter((x) => x.staff_id === s.id && Number(x.net) > 0); if (mine.length && s.may_message) told.push(await tellPrivately(c, ws, "staff", s.id, { template: PAYROLL_TEMPLATES.paid, subject: `Your pay from ${ws.name}`, about: `salary:${b.id}`, params: { amount: show(mine.reduce((n, x) => n + Number(x.net), 0), b.currency), period: mine.map(periodText).join(", ") } })); }
    return { id: b.id, created: true, told };
  });
}
/** For a payment written down by mistake. Its payslips wait to be paid again, and its expense goes too. */
export async function voidPay(ws: string, userId: string, id: string) {
  return tx(async (c) => {
    await q(`SELECT 1 FROM payslips WHERE workspace_id=$1 AND payment_id=$2 ORDER BY id FOR UPDATE`, [ws, id], c);
    const p = await q1<{ expense_id: string | null }>(`UPDATE payroll_payments SET voided_at=now() WHERE workspace_id=$1 AND id=$2 AND voided_at IS NULL RETURNING expense_id`, [ws, id], c); if (!p) throw notFound("Payment");
    await q(`UPDATE payslips SET payment_id=NULL WHERE payment_id=$1`, [id], c); await q(`UPDATE expenses SET removed_at=now() WHERE id=$1 AND removed_at IS NULL`, [p.expense_id], c);
    await audit({ workspaceId: ws, actor: by(userId), action: "payroll.payment_removed", entityType: "payroll_payment", entityId: id }, c); return { ok: true };
  });
}

// ---- reading -------------------------------------------------------------------------------------------
export type Slip = Period & { id: string; staff_id: string; name: string; job: string | null; currency: string; gross: string; net: string; lines: Line[]; skipped: boolean; payment_id: string | null; paid_on: string | null; method: string | null; reference: string | null };
export const listSlips = (ws: string, o: { staffId?: string; id?: string; limit?: number } = {}) => q<Slip>(`SELECT p.id, p.staff_id, s.name, s.job, to_char(p.starts_on,'YYYY-MM-DD') "from", to_char(p.ends_on,'YYYY-MM-DD') "to", p.currency, p.gross, p.net, p.lines, p.skipped, p.payment_id, to_char(y.paid_on,'YYYY-MM-DD') paid_on, y.method, y.reference FROM payslips p JOIN staff s ON s.id=p.staff_id LEFT JOIN payroll_payments y ON y.id=p.payment_id
  WHERE p.workspace_id=$1 AND p.voided_at IS NULL AND ($2::uuid IS NULL OR p.staff_id=$2) AND ($3::uuid IS NULL OR p.id=$3) ORDER BY (p.payment_id IS NOT NULL OR p.skipped), p.starts_on DESC, s.name LIMIT $4`, [ws, o.staffId ?? null, o.id ?? null, o.limit ?? 200]);
/** What was kept back for somebody else, such as a pension, for each month. The owner pays it on. */
export const keptBack = (ws: string) => q<{ month: string; name: string; currency: string; amount: string }>(`SELECT to_char(p.starts_on,'YYYY-MM') "month", l->>'name' name, p.currency, sum((l->>'amount')::bigint)::text amount FROM payslips p, jsonb_array_elements(p.lines) l WHERE p.workspace_id=$1 AND p.voided_at IS NULL AND (l->>'passOn')::boolean AND p.starts_on >= ${TODAY} - 190 GROUP BY 1,2,3 ORDER BY 1 DESC, 2`, [ws]);

/** On pay day (Friday for weekly pay) the owner is told once that pay is ready. No names or amounts: everyone in the brand reads notices. */
export async function payrollTick(at = new Date()) {
  let n = 0;
  for (const w of await q<{ id: string; timezone: string; payday: number; noticed: string | null }>(`SELECT w.id, w.timezone, COALESCE(p.payday,28) payday, p.payroll_noticed noticed FROM workspaces w LEFT JOIN payment_settings p ON p.workspace_id=w.id WHERE EXISTS (SELECT 1 FROM staff s WHERE s.workspace_id=w.id)`)) {
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: w.timezone }).format(at), month = payPeriod(today, "month"), week = payPeriod(today, "week"), [m = "", k = ""] = (w.noticed ?? "").split(" ");
    const people = await listStaff(w.id), has = (every: Every, p: Period) => people.some((s) => s.every === every && (!s.ends_on || s.ends_on >= p.from)), friday = new Date(+new Date(`${week.from}T00:00:00Z`) + 4 * 86_400_000).toISOString().slice(0, 10);
    const dueMonth = today >= paydayIn(month, w.payday) && m !== month.from && has("month", month), dueWeek = today >= friday && k !== week.from && has("week", week); if (!dueMonth && !dueWeek) continue;
    const open = (await drafts(w.id)).length > 0 || (await listSlips(w.id, { limit: 500 })).some((s) => !s.skipped && !s.payment_id && Number(s.net) > 0);
    await tx(async (c) => {
      await q(`INSERT INTO payment_settings(workspace_id, payroll_noticed) VALUES ($1,$2) ON CONFLICT (workspace_id) DO UPDATE SET payroll_noticed=$2`, [w.id, `${dueMonth ? month.from : m || "-"} ${dueWeek ? week.from : k || "-"}`], c);
      if (open) await notify({ workspaceId: w.id, severity: "info", kind: "payroll", message: "It is pay day and the pay is prepared. Open Money, Payroll.", entityType: "payroll" }, c);
    });
    if (open) n++;
  }
  return n;
}
