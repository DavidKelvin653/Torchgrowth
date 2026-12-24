import { DateTime } from "luxon";
import type { PoolClient } from "pg";
import { z } from "zod";
import { q, q1, tx } from "@/lib/db";
import { audit, notify } from "@/lib/audit";
import { log } from "@/lib/log";
import { isSuppressed } from "@/domain/customers";
import { reply } from "./inbox";

/** Answering real customers in time, and what the messages cost. */
export type InboxSettings = { workspace_id: string; wait_minutes: number; open_days: number[]; opens: string; closes: string; follow_up_on: boolean; follow_up_text: string; rate_marketing: string | null; rate_utility: string | null; rate_service: string | null; rate_currency: string; monthly_limit: string | null; warned_month: string | null; auto_daily_limit: number; voice_on: boolean; voice_provider_id: string | null; voice_model: string | null; voice_price_per_minute: string | null };
const NONE = { wait_minutes: 15, open_days: [1, 2, 3, 4, 5, 6], opens: "09:00:00", closes: "18:00:00", follow_up_on: false, follow_up_text: "Hello, just checking in. Do you still need help with this?", rate_marketing: null, rate_utility: null, rate_service: null, rate_currency: "NGN", monthly_limit: null, warned_month: null, auto_daily_limit: 30, voice_on: false, voice_provider_id: null, voice_model: null, voice_price_per_minute: null };
export const inboxSettings = async (workspaceId: string, c?: PoolClient): Promise<InboxSettings> => (await q1<InboxSettings>(`SELECT * FROM inbox_settings WHERE workspace_id=$1`, [workspaceId], c)) ?? { workspace_id: workspaceId, ...NONE };

const Hm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/), Rate = z.number().min(0).max(100000).nullable();
export const SettingsInput = z.object({ waitMinutes: z.number().int().min(5).max(1440), openDays: z.array(z.number().int().min(1).max(7)).min(1), opens: Hm, closes: Hm, followUpOn: z.boolean(), followUpText: z.string().trim().min(5).max(500), rateMarketing: Rate, rateUtility: Rate, rateService: Rate, monthlyLimit: z.number().min(1).max(1e10).nullable() }).strict()
  .refine((s) => s.opens < s.closes, "Closing time must be after opening time").refine((s) => s.monthlyLimit === null || (s.rateMarketing !== null && s.rateUtility !== null && s.rateService !== null), "Enter all three prices before setting a monthly limit");
export async function saveInboxSettings(workspaceId: string, userId: string, raw: unknown) {
  const s = SettingsInput.parse(raw);
  await q(`INSERT INTO inbox_settings(workspace_id, wait_minutes, open_days, opens, closes, follow_up_on, follow_up_text, rate_marketing, rate_utility, rate_service, monthly_limit) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
      ON CONFLICT (workspace_id) DO UPDATE SET wait_minutes=$2, open_days=$3, opens=$4, closes=$5, follow_up_on=$6, follow_up_text=$7, rate_marketing=$8, rate_utility=$9, rate_service=$10, monthly_limit=$11, warned_month=NULL, updated_at=now()`,
    [workspaceId, s.waitMinutes, [...new Set(s.openDays)].sort(), s.opens, s.closes, s.followUpOn, s.followUpText, s.rateMarketing, s.rateUtility, s.rateService, s.monthlyLimit]);
  await audit({ workspaceId, actor: `user:${userId}`, action: "messaging.inbox_settings", entityType: "workspace", entityId: workspaceId, metadata: { followUp: s.followUpOn, monthlyLimit: s.monthlyLimit } });
}

// ---- costs ------------------------------------------------------------------------------------------
export type Category = "marketing" | "utility" | "service";
export const rateOf = (s: InboxSettings, k: Category) => { const r = { marketing: s.rate_marketing, utility: s.rate_utility, service: s.rate_service }[k]; return r === null ? null : Number(r); };
const monthStart = (tz: string, now: Date) => DateTime.fromJSDate(now, { zone: tz }).startOf("month").toJSDate();
/** Counted before sending, so the limit holds. Returns the expected cost, or why the message must not go. */
export async function priceFor(c: PoolClient, ws: { id: string; timezone: string }, k: Category, now: Date): Promise<{ cost: number | null } | { block: string }> {
  const s = await inboxSettings(ws.id, c), cost = rateOf(s, k);
  if (s.monthly_limit === null || cost === null) return { cost };
  await q(`SELECT 1 FROM inbox_settings WHERE workspace_id=$1 FOR UPDATE`, [ws.id], c);
  const used = Number((await q1<{ n: string }>(`SELECT COALESCE(sum(cost),0) n FROM outbound_messages WHERE workspace_id=$1 AND sent_at >= $2 AND NOT simulated`, [ws.id, monthStart(ws.timezone, now)], c))!.n), max = Number(s.monthly_limit), month = DateTime.fromJSDate(now, { zone: ws.timezone }).toFormat("yyyy-MM");
  if (used + cost > max) return { block: "Your monthly WhatsApp limit is reached. Raise it under Messages, Replies and costs." };
  if (used + cost >= max * 0.8 && s.warned_month !== month) { await q(`UPDATE inbox_settings SET warned_month=$2 WHERE workspace_id=$1`, [ws.id, month], c); await notify({ workspaceId: ws.id, severity: "warning", kind: "message_costs", message: `WhatsApp messages have used 80% of this month's limit of ${s.rate_currency} ${max}. At 100% Torch stops sending.` }, c); }
  return { cost };
}
/** Meta says afterwards which price group applied, or that a message was free. */
export async function repriced(providerMessageId: string, p: { billable?: boolean; category?: string }) {
  const m = await q1<{ id: string; workspace_id: string }>(`SELECT id, workspace_id FROM outbound_messages WHERE provider_message_id=$1`, [providerMessageId]);
  if (!m) return;
  const k = p.category?.startsWith("marketing") ? "marketing" as const : p.category === "utility" || p.category === "service" ? p.category : null;
  if (p.billable === false) await q(`UPDATE outbound_messages SET cost=0, cost_category=COALESCE($2, cost_category) WHERE id=$1`, [m.id, k]);
  else if (k) await q(`UPDATE outbound_messages SET cost=$2, cost_category=$3 WHERE id=$1 AND cost_category IS DISTINCT FROM $3`, [m.id, rateOf(await inboxSettings(m.workspace_id), k), k]);
}
export async function costSummary(workspaceId: string, tz: string, now = new Date()) {
  const from = monthStart(tz, now), s = await inboxSettings(workspaceId);
  const r = (await q1<{ cost: string; messages: number; unpriced: number; chats: number }>(`SELECT COALESCE(sum(cost),0) cost, count(*)::int messages, count(*) FILTER (WHERE cost IS NULL)::int unpriced, count(DISTINCT contact_id)::int chats FROM outbound_messages WHERE workspace_id=$1 AND channel='whatsapp' AND NOT simulated AND sent_at >= $2 AND status IN ('sending','sent','delivered','read','unclear')`, [workspaceId, from]))!;
  const sales = (await q1<{ n: number }>(`SELECT count(*)::int n FROM commerce_orders o WHERE o.workspace_id=$1 AND o.status='paid' AND o.occurred_at >= $2 AND EXISTS (SELECT 1 FROM outbound_messages m WHERE m.contact_id=o.contact_id AND m.channel='whatsapp' AND NOT m.simulated AND m.sent_at BETWEEN o.occurred_at - interval '30 days' AND o.occurred_at)`, [workspaceId, from]))!.n;
  const cost = Number(r.cost);
  return { currency: s.rate_currency, cost, messages: r.messages, unpriced: r.unpriced, chats: r.chats, sales, perChat: r.chats ? cost / r.chats : null, perSale: sales ? cost / sales : null, limit: s.monthly_limit === null ? null : Number(s.monthly_limit) };
}

// ---- waiting customers ------------------------------------------------------------------------------
type Hours = Pick<InboxSettings, "open_days" | "opens" | "closes">;
/** Minutes a customer has waited while the business was open. */
export function openMinutes(from: Date, to: Date, tz: string, h: Hours) {
  let n = 0;
  const end = DateTime.fromJSDate(to, { zone: tz }), begin = DateTime.fromJSDate(from, { zone: tz }), at = (d: DateTime, t: string) => { const [hh, mm] = t.split(":").map(Number); return d.set({ hour: hh, minute: mm, second: 0, millisecond: 0 }); };
  for (let d = begin.startOf("day"), k = 0; d <= end && k < 15; d = d.plus({ days: 1 }), k++) {
    if (!h.open_days.includes(d.weekday)) continue;
    const a = DateTime.max(begin, at(d, h.opens)), b = DateTime.min(end, at(d, h.closes));
    if (b > a) n += b.diff(a, "minutes").minutes;
  }
  return Math.floor(n);
}
const isOpen = (now: Date, tz: string, h: Hours) => { const l = DateTime.fromJSDate(now, { zone: tz }), hm = l.toFormat("HH:mm:ss"); return h.open_days.includes(l.weekday) && hm >= h.opens && hm < h.closes; };
/** A true sentence that is safe to send with one tap when there is no time for a full answer. */
export const holdingReply = (name: string | null) => `Hello${name ? ` ${name.trim().split(/\s+/)[0]}` : ""}, thank you for your message. We have seen it and will reply as soon as we can.`;

export async function waitingTick(now = new Date()) {
  let alerts = 0;
  const rows = await q<{ id: string; workspace_id: string; timezone: string; name: string | null; phone: string | null; email: string | null; channel: string; assigned_to: string; person: string | null; waiting_since: Date; last_inbound_at: Date; alerted_at: Date | null; escalated_at: Date | null; closing_alert_at: Date | null; simulated: boolean }>(
    `SELECT t.id, t.workspace_id, w.timezone, c.name, c.phone, c.email, t.channel, t.assigned_to, u.email person, t.waiting_since, t.last_inbound_at, t.alerted_at, t.escalated_at, t.closing_alert_at, (SELECT m.simulated FROM inbox_messages m WHERE m.thread_id=t.id AND m.direction='in' ORDER BY m.at DESC LIMIT 1) simulated
       FROM inbox_threads t JOIN workspaces w ON w.id=t.workspace_id AND w.status='ACTIVE' JOIN contacts c ON c.id=t.contact_id LEFT JOIN users u ON 'user:' || u.id = t.assigned_to WHERE t.waiting_since IS NOT NULL AND t.status<>'closed' AND (t.escalated_at IS NULL OR t.closing_alert_at IS NULL) AND t.waiting_since > $1::timestamptz - interval '7 days' LIMIT 500`, [now]);
  const settings = new Map<string, InboxSettings>();
  for (const t of rows) {
    if (!settings.has(t.workspace_id)) settings.set(t.workspace_id, await inboxSettings(t.workspace_id));
    const s = settings.get(t.workspace_id)!, waited = openMinutes(t.waiting_since, now, t.timezone, s), who = `${t.simulated ? "[SIMULATED] " : ""}${t.name ?? t.phone ?? t.email ?? "A customer"}`;
    const say = async (col: "alerted_at" | "escalated_at" | "closing_alert_at", severity: "warning" | "danger", message: string) => { if (await q1(`UPDATE inbox_threads SET ${col}=$2 WHERE id=$1 AND ${col} IS NULL AND waiting_since IS NOT NULL RETURNING id`, [t.id, now])) { await notify({ workspaceId: t.workspace_id, severity, kind: "customer_waiting", message, entityType: "inbox", entityId: t.id }); alerts++; } };
    const assigned = t.assigned_to === "owner" ? null : t.assigned_to === "agent:support" ? "the Support agent" : t.person ?? "a former team member";
    if (!t.alerted_at && waited >= s.wait_minutes) await say("alerted_at", "warning", `${who} has waited ${waited} minutes for a reply.${assigned ? ` This chat belongs to ${assigned}.` : ""}`);
    else if (t.alerted_at && !t.escalated_at && waited >= 2 * s.wait_minutes) await say("escalated_at", "danger", `Owner: ${who} is still waiting after ${waited} minutes${assigned ? `, and ${assigned} has not replied` : ""}.`);
    const left = 24 * 60 - (now.getTime() - t.last_inbound_at.getTime()) / 60000;
    if (t.channel === "whatsapp" && !t.closing_alert_at && left > 0 && left <= 120) await say("closing_alert_at", "danger", `Only ${Math.floor(left)} minutes left to answer ${who} on WhatsApp. After that only an approved template can be sent.`);
  }
  return alerts;
}
/** One friendly check-in, once per customer, only if the owner switched it on. Anything more is written by a person. */
export async function followUpTick(now = new Date()) {
  const stop = await q1<{ value: { stopped: boolean } }>(`SELECT value FROM system_settings WHERE key='global_stop'`);
  if (stop?.value.stopped) return 0;
  let n = 0;
  const rows = await q<{ id: string; workspace_id: string; phone: string; timezone: string } & InboxSettings>(`SELECT s.*, t.id, c.phone, w.timezone FROM inbox_threads t JOIN inbox_settings s ON s.workspace_id=t.workspace_id AND s.follow_up_on JOIN workspaces w ON w.id=t.workspace_id AND w.status='ACTIVE' JOIN contacts c ON c.id=t.contact_id
      WHERE t.channel='whatsapp' AND t.waiting_since IS NULL AND t.followed_up_at IS NULL AND t.status='pending' AND c.phone IS NOT NULL AND c.lifecycle IN ('lead','subscriber') AND t.last_inbound_at BETWEEN $1::timestamptz - interval '23 hours' AND $1::timestamptz - interval '18 hours'
        AND (SELECT m.direction FROM inbox_messages m WHERE m.thread_id=t.id ORDER BY m.at DESC LIMIT 1)='out' AND NOT EXISTS (SELECT 1 FROM outbound_messages o WHERE o.thread_id=t.id AND o.status IN ('queued','sending','unclear'))
        AND NOT EXISTS (SELECT 1 FROM commerce_orders o WHERE o.contact_id=c.id) AND NOT EXISTS (SELECT 1 FROM invoices i WHERE i.contact_id=c.id AND i.status<>'draft') LIMIT 100`, [now]);
  for (const r of rows) {
    if (!isOpen(now, r.timezone, r)) continue;
    try {
      const claimed = await tx(async (c) => (await isSuppressed(r.workspace_id, "whatsapp", r.phone, c)) ? null : q1(`UPDATE inbox_threads SET followed_up_at=$2 WHERE id=$1 AND followed_up_at IS NULL RETURNING id`, [r.id, now], c));
      if (claimed) { await reply(r.workspace_id, "system:follow_up", r.id, r.follow_up_text); n++; }
    } catch (e) { log("warn", "follow-up not sent", { threadId: r.id, err: (e as Error).message }); }
  }
  return n;
}
