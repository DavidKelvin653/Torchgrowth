import { z } from "zod";
import { q, q1, tx } from "@/lib/db";
import { audit, notify } from "@/lib/audit";
import { AppError, notFound } from "@/lib/errors";
import { CURRENCIES, show } from "@/lib/minor";
import { billDate, REPEATS, type Repeat } from "@/lib/profit";

/** Bills the business has to pay. Torch keeps them, makes the next one and tells in time. It never pays: a person pays and writes it down. */
const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((d) => !Number.isNaN(Date.parse(`${d}T00:00:00Z`)) && new Date(`${d}T00:00:00Z`).toISOString().startsWith(d), "Choose a real date"), Amount = z.number().int().min(1).max(1e13);
export type Bill = { id: string; repeat_id: string | null; supplier: string; category: string; currency: string; amount: string; paid: string; due_on: string; days_late: number };
export type BillRepeat = { id: string; supplier: string; category: string; currency: string; amount: string; every: Repeat; starts_on: string; made: number };
const TODAY = `(now() AT TIME ZONE (SELECT timezone FROM workspaces WHERE id=$1))::date`, PAID = `COALESCE((SELECT sum(amount) FROM expenses e WHERE e.bill_id=b.id AND e.removed_at IS NULL),0)`;
const AHEAD = 7, WARN = 2, bad = (message: string) => new AppError("INVALID", message, 422);
const todayIn = async (ws: string) => (await q1<{ d: string }>(`SELECT to_char(${TODAY},'YYYY-MM-DD') d`, [ws]))!.d;

export const openBills = (ws: string) => q<Bill>(`SELECT * FROM (SELECT b.id, b.repeat_id, b.supplier, b.category, b.currency, b.amount, ${PAID}::text paid, to_char(b.due_on,'YYYY-MM-DD') due_on, ${TODAY} - b.due_on days_late FROM bills b WHERE b.workspace_id=$1 AND b.removed_at IS NULL) x WHERE amount > paid::bigint ORDER BY due_on, supplier LIMIT 300`, [ws]);
export const listRepeats = (ws: string) => q<BillRepeat>(`SELECT id, supplier, category, currency, amount, every, to_char(starts_on,'YYYY-MM-DD') starts_on, made FROM bill_repeats WHERE workspace_id=$1 AND stopped_at IS NULL ORDER BY lower(supplier), created_at`, [ws]);

export const BillInput = z.object({ id: z.string().uuid(), supplier: z.string().trim().min(1).max(80), category: z.string().trim().min(1).max(60), currency: z.enum(CURRENCIES), amount: Amount, dueOn: Day, every: z.enum(["week", "month", "quarter", "year"]).nullable().default(null) }).strict();
export async function addBill(ws: string, userId: string, raw: unknown) {
  const b = BillInput.parse(raw), today = await todayIn(ws), ago = (Date.parse(today) - Date.parse(b.dueOn)) / 86_400_000;
  if (ago > (b.every && b.every !== "year" ? 31 : 366)) throw bad(b.every && b.every !== "year" ? "Start with a date in the last month, or later" : "That date is more than a year ago");
  if (ago < -731) throw bad("That date is too far away");
  return tx(async (c) => {
    await q(`SELECT 1 FROM workspaces WHERE id=$1 FOR UPDATE`, [ws], c);
    if (await q1(`SELECT 1 FROM bills WHERE workspace_id=$1 AND id=$2 UNION ALL SELECT 1 FROM bill_repeats WHERE workspace_id=$1 AND id=$2`, [ws, b.id], c)) return { id: b.id };
    if (b.every) { await q(`INSERT INTO bill_repeats(id, workspace_id, supplier, category, currency, amount, every, starts_on) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`, [b.id, ws, b.supplier, b.category, b.currency, b.amount, b.every, b.dueOn], c); await makeDue(c, ws, today, b.id); }
    // A bill for later is a cost of the month it arrived in: the goods or the work are already there.
    else await q(`INSERT INTO bills(id, workspace_id, supplier, category, currency, amount, billed_on, due_on) VALUES ($1,$2,$3,$4,$5,$6,LEAST($7::date,$8::date),$7)`, [b.id, ws, b.supplier, b.category, b.currency, b.amount, b.dueOn, today], c);
    await audit({ workspaceId: ws, actor: `user:${userId}`, action: "bill.add", entityType: "bill", entityId: b.id, metadata: { amount: b.amount, currency: b.currency, every: b.every } }, c);
    return { id: b.id };
  });
}
type Conn = Parameters<Parameters<typeof tx>[0]>[0];
/** Makes every bill that is due within a week. Counting and a unique date keep each one single, also after downtime. */
async function makeDue(c: Conn, ws: string, today: string, only: string | null = null) {
  const until = billDate(today, "week", AHEAD / 7);
  for (const r of await q<BillRepeat>(`SELECT id, supplier, category, currency, amount, every, to_char(starts_on,'YYYY-MM-DD') starts_on, made FROM bill_repeats WHERE workspace_id=$1 AND stopped_at IS NULL AND ($2::uuid IS NULL OR id=$2) FOR UPDATE`, [ws, only], c)) {
    let n = r.made;
    for (let on = billDate(r.starts_on, r.every, n); on <= until; on = billDate(r.starts_on, r.every, ++n)) await q(`INSERT INTO bills(id, workspace_id, repeat_id, supplier, category, currency, amount, billed_on, due_on, months) VALUES (gen_random_uuid(),$1,$2,$3,$4,$5,$6,$7,$7,$8) ON CONFLICT (repeat_id, due_on) DO NOTHING`, [ws, r.id, r.supplier, r.category, r.currency, r.amount, on, REPEATS[r.every].months], c);
    if (n > r.made) await q(`UPDATE bill_repeats SET made=$2 WHERE id=$1`, [r.id, n], c);
  }
}

const lock = async (c: Conn, ws: string, id: string) => { const b = await q1<{ id: string; amount: string; currency: string; category: string; supplier: string; repeat_id: string | null }>(`SELECT * FROM bills WHERE workspace_id=$1 AND id=$2 AND removed_at IS NULL FOR UPDATE`, [ws, id], c); if (!b) throw notFound("Bill"); return { ...b, amount: Number(b.amount), paid: Number((await q1<{ n: string }>(`SELECT COALESCE(sum(amount),0)::text n FROM expenses WHERE bill_id=$1 AND removed_at IS NULL`, [id], c))!.n) }; };
export const BillPayment = z.object({ key: z.string().uuid(), id: z.string().uuid(), amount: Amount, paidOn: Day }).strict();
/** Writes down money a person already paid. It is an expense on that day, and can never be more than what is left. */
export async function payBill(ws: string, userId: string, raw: unknown) {
  const p = BillPayment.parse(raw); if (p.paidOn > (await todayIn(ws))) throw bad("Choose today or an earlier day");
  return tx(async (c) => {
    const b = await lock(c, ws, p.id), had = await q1<{ bill_id: string | null }>(`SELECT bill_id FROM expenses WHERE workspace_id=$1 AND request_key=$2`, [ws, p.key], c);
    if (had?.bill_id === p.id) return { left: b.amount - b.paid };
    if (p.amount > b.amount - b.paid) throw new AppError("TOO_MUCH", b.paid >= b.amount ? "This bill is already paid" : `Only ${show(b.amount - b.paid, b.currency)} is left on this bill`, 409);
    await q(`INSERT INTO expenses(workspace_id, spent_on, amount, currency, category, note, created_by, bill_id, request_key) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`, [ws, p.paidOn, p.amount, b.currency, b.category, b.supplier, userId, p.id, p.key], c);
    await audit({ workspaceId: ws, actor: `user:${userId}`, action: "bill.pay", entityType: "bill", entityId: p.id, metadata: { amount: p.amount, currency: b.currency } }, c);
    return { left: b.amount - b.paid - p.amount };
  });
}
/** Power and similar bills differ each time. The next one starts from the last amount. */
export async function changeBill(ws: string, userId: string, id: string, raw: unknown) {
  const amount = Amount.parse(raw);
  await tx(async (c) => {
    const b = await lock(c, ws, id); if (amount < b.paid) throw bad(`You already paid ${show(b.paid, b.currency)} of this bill`);
    await q(`UPDATE bills SET amount=$2 WHERE id=$1`, [id, amount], c); if (b.repeat_id) await q(`UPDATE bill_repeats SET amount=$2 WHERE id=$1`, [b.repeat_id, amount], c);
    await audit({ workspaceId: ws, actor: `user:${userId}`, action: "bill.change", entityType: "bill", entityId: id, metadata: { from: b.amount, to: amount, currency: b.currency } }, c);
  });
}
export async function removeBill(ws: string, userId: string, id: string) {
  await tx(async (c) => {
    if ((await lock(c, ws, id)).paid > 0) throw bad("Part of this bill is paid. Remove its payment in Expenses first.");
    await q(`UPDATE bills SET removed_at=now() WHERE id=$1`, [id], c); await audit({ workspaceId: ws, actor: `user:${userId}`, action: "bill.remove", entityType: "bill", entityId: id }, c);
  });
}
export async function stopRepeat(ws: string, userId: string, id: string) {
  if (!(await q1(`UPDATE bill_repeats SET stopped_at=now() WHERE workspace_id=$1 AND id=$2 AND stopped_at IS NULL RETURNING id`, [ws, id]))) throw notFound("Bill");
  await audit({ workspaceId: ws, actor: `user:${userId}`, action: "bill.stop", entityType: "bill", entityId: id });
}

/** Hourly: makes the next bills and tells once about each bill that is due in two days or late. */
export async function billsTick() {
  let told = 0;
  for (const w of await q<{ id: string }>(`SELECT id FROM workspaces w WHERE status='ACTIVE' AND (EXISTS (SELECT 1 FROM bill_repeats r WHERE r.workspace_id=w.id AND r.stopped_at IS NULL) OR EXISTS (SELECT 1 FROM bills b WHERE b.workspace_id=w.id AND b.noticed_at IS NULL AND b.removed_at IS NULL))`)) {
    const today = await todayIn(w.id);
    await tx(async (c) => {
      await makeDue(c, w.id, today);
      const due = (await q<{ supplier: string; currency: string; due_on: string; left: string }>(`UPDATE bills b SET noticed_at=now() WHERE workspace_id=$1 AND removed_at IS NULL AND noticed_at IS NULL AND due_on <= $2::date + ${WARN} RETURNING supplier, currency, to_char(due_on,'YYYY-MM-DD') due_on, (amount - ${PAID})::text AS left`, [w.id, today], c)).filter((b) => Number(b.left) > 0), one = due[0];
      if (!one) return;
      const when = one.due_on < today ? "is late" : one.due_on === today ? "is due today" : `is due on ${new Date(`${one.due_on}T12:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "long", timeZone: "UTC" })}`;
      await notify({ workspaceId: w.id, severity: "info", kind: "bills", message: due.length === 1 ? `${one.supplier}, ${show(one.left, one.currency)}, ${when}. Open Money, Expenses.` : `${due.length} bills need paying now. Open Money, Expenses.`, entityType: "bill" }, c); told++;
    });
  }
  return told;
}
