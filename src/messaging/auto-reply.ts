import { DateTime } from "luxon";
import type { PoolClient } from "pg";
import { z } from "zod";
import { q, q1, tx } from "@/lib/db";
import { audit } from "@/lib/audit";
import { AppError } from "@/lib/errors";
import { log } from "@/lib/log";
import { show } from "@/lib/minor";
import { saveStatement } from "@/agents/dna";
import { label } from "@/orders/stock";
import { handover, reply } from "./inbox";
import { KINDS, match, read, type Kind, type Sellable } from "./questions";

/**
 * The one exception to "Torch asks before it sends". All of this must hold, and is checked again when the message leaves:
 * the customer wrote first on WhatsApp within 24 hours, the whole message is one of five plain questions, the owner switched that
 * question on, the answer is a fact the owner verified or a live record, the daily limit is not reached, and nothing is stopped.
 * No AI writes these answers.
 */
export const FOOTER = "This is an automatic answer. Write PERSON to talk to someone.";
const MAX_ITEMS = 6, PER_CHAT = 5, FACTS: Kind[] = ["location", "hours", "payment"];
type Rule = { kind: Kind; enabled: boolean; fact: string | null };

/** A statement counts only while it is verified by someone who is still an owner. */
export const autoRules = async (workspaceId: string) => {
  const rows = await q<Rule>(`SELECT r.kind, r.enabled, d.statement fact FROM auto_reply_rules r LEFT JOIN business_dna d ON d.id=r.dna_id AND d.workspace_id=r.workspace_id AND d.certainty='verified' AND d.rejected_at IS NULL AND EXISTS (SELECT 1 FROM workspace_members m WHERE m.workspace_id=r.workspace_id AND m.user_id=d.confirmed_by AND m.role='owner') WHERE r.workspace_id=$1`, [workspaceId]);
  return KINDS.map((kind) => rows.find((r) => r.kind === kind) ?? { kind, enabled: false, fact: null });
};
const RuleInput = z.object({ dailyLimit: z.number().int().min(1).max(500), rules: z.array(z.object({ kind: z.enum(KINDS), enabled: z.boolean(), answer: z.string().trim().max(600).nullable().default(null) }).strict()).length(KINDS.length) }).strict();
export async function saveAutoRules(workspaceId: string, userId: string, raw: unknown) {
  const b = RuleInput.parse(raw);
  if (new Set(b.rules.map((r) => r.kind)).size !== KINDS.length) throw new AppError("BAD_RULES", "Send each question once", 422);
  for (const r of b.rules) if (r.enabled && FACTS.includes(r.kind) && (r.answer?.length ?? 0) < 3) throw new AppError("ANSWER_NEEDED", "Write the answer before you switch this question on", 422);
  for (const r of b.rules) {
    // Saving is the owner's confirmation, so the answer becomes a verified fact that agents can use too.
    const id = FACTS.includes(r.kind) && (r.answer?.length ?? 0) >= 3 ? (await saveStatement(workspaceId, userId, { category: r.kind, statement: r.answer })).id : null;
    if (id) await q(`DELETE FROM business_dna WHERE workspace_id=$1 AND category=$2 AND id<>$3 AND id IN (SELECT dna_id FROM auto_reply_rules WHERE workspace_id=$1)`, [workspaceId, r.kind, id]);
    await q(`INSERT INTO auto_reply_rules(workspace_id, kind, enabled, dna_id, updated_by) VALUES ($1,$2,$3,$4,$5) ON CONFLICT (workspace_id, kind) DO UPDATE SET enabled=$3, dna_id=COALESCE($4, auto_reply_rules.dna_id), updated_by=$5, updated_at=now()`, [workspaceId, r.kind, r.enabled, id, userId]);
  }
  await q(`INSERT INTO inbox_settings(workspace_id, auto_daily_limit) VALUES ($1,$2) ON CONFLICT (workspace_id) DO UPDATE SET auto_daily_limit=$2`, [workspaceId, b.dailyLimit]);
  await audit({ workspaceId, actor: `user:${userId}`, action: "messaging.auto_replies", entityType: "workspace", entityId: workspaceId, metadata: { on: b.rules.filter((r) => r.enabled).map((r) => r.kind), dailyLimit: b.dailyLimit } });
}

/** Live records only: the price a person saved, and what can still be sold. */
export const sellables = (workspaceId: string) => q<Sellable>(`SELECT COALESCE(v.id, p.id) id, p.id "productId", p.name product, COALESCE(v.name,'') "option", COALESCE(v.price, round(p.price*100)::bigint)::float8 price, p.currency, CASE WHEN p.availability<>'available' THEN 0 WHEN v.id IS NULL THEN NULL ELSE v.on_hand-v.reserved END free
    FROM products p LEFT JOIN product_variants v ON v.product_id=p.id AND v.archived_at IS NULL WHERE p.workspace_id=$1 AND p.status='ACTIVE' ORDER BY p.name, v.name LIMIT 2000`, [workspaceId]);

export type Verdict = { send: true; kinds: Kind[]; text: string } | { send: false; to: "person" | "left" | "greeting"; kinds: Kind[]; reason: string };
/** What Torch would answer. Used for real messages and for the owner's own try-out, so both always agree. `anyway` also answers questions that are switched off, for a draft that a person approves. */
export async function answerFor(workspaceId: string, message: string, anyway = false): Promise<Verdict> {
  const r = read(message), left = (reason: string, kinds: Kind[] = []): Verdict => ({ send: false, to: "left", kinds, reason });
  if (r.is === "sensitive" || r.is === "person") return { send: false, to: "person", kinds: [], reason: r.reason! };
  if (r.is === "greeting") return { send: false, to: "greeting", kinds: [], reason: "Only a greeting" };
  if (r.is === "unknown") return left(r.reason!);
  if (r.is !== "question") return left("Not understood");
  const rules = new Map((await autoRules(workspaceId)).map((x) => [x.kind, x])), off = r.kinds.filter((k) => !rules.get(k)!.enabled);
  if (off.length && !anyway) return left(`Switched off: ${off.join(", ")}`, r.kinds);
  const parts: string[] = [], items = r.kinds.includes("price") || r.kinds.includes("availability");
  if (!items && r.words.length) return left(`Torch does not know the word "${r.words[0]!.slice(0, 40)}"`, r.kinds);
  if (items) {
    const found = match(r.words, await sellables(workspaceId));
    if (!found.length) return left(r.words.length ? "No item matches every word" : "Does not say which item", r.kinds);
    if (found.length > MAX_ITEMS) return left(`${found.length} items match`, r.kinds);
    if (r.kinds.includes("price") && found.some((f) => !f.price || !f.currency)) return left("An item has no saved price", r.kinds);
    if (r.kinds.includes("availability") && found.some((f) => f.free === null)) return left("An item is not counted in stock", r.kinds);
    parts.push(found.map((f) => {
      const what = label(f.product, f.option), out = f.free !== null && f.free <= 0;
      if (r.kinds.includes("price")) return `${what} is ${show(f.price!, f.currency!)}${out ? ". It is sold out right now" : r.kinds.includes("availability") ? " and it is available now" : ""}.`;
      return out ? `${what} is sold out right now.` : `${what} is available now.`;
    }).join("\n"));
  }
  for (const k of FACTS) if (r.kinds.includes(k)) { const f = rules.get(k)!.fact; if (!f) return left("The answer is no longer confirmed by the owner", r.kinds); parts.push(f); }
  return { send: true, kinds: r.kinds, text: parts.join("\n\n") };
}

export const stopped = async (c?: PoolClient) => (await q1<{ value: { stopped: boolean } }>(`SELECT value FROM system_settings WHERE key='global_stop'`, [], c))?.value.stopped === true;
const anyOn = (workspaceId: string, c?: PoolClient) => q1(`SELECT 1 FROM auto_reply_rules WHERE workspace_id=$1 AND enabled LIMIT 1`, [workspaceId], c);
/** Called in the transaction that stores the message. With everything switched off, nothing at all happens. */
export async function considerIn(c: PoolClient, workspaceId: string, messageId: string) {
  if (!(await anyOn(workspaceId, c))) return;
  const { enqueue } = await import("@/domain/queue");
  await enqueue(c, "auto_reply", { messageId }, { jobKey: `auto_reply:${messageId}`, maxAttempts: 1 });
}

/** Worker. The first line for a message claims it, so a restart can lose an automatic answer but never send it twice. */
export async function autoReply(messageId: string, now = new Date()) {
  const m = await q1<{ id: string; body: string; at: Date; media_kind: string | null; thread_id: string; workspace_id: string; timezone: string; channel: string; handover_reason: string | null; status: string; waiting_since: Date | null; last_inbound_at: Date; newest: boolean }>(`SELECT m.id, m.body, m.at, m.media_kind, m.thread_id, t.workspace_id, w.timezone, t.channel, t.handover_reason, t.status, t.waiting_since, t.last_inbound_at, NOT EXISTS (SELECT 1 FROM inbox_messages n WHERE n.thread_id=m.thread_id AND n.direction='in' AND n.at > m.at) newest
      FROM inbox_messages m JOIN inbox_threads t ON t.id=m.thread_id JOIN workspaces w ON w.id=t.workspace_id AND w.status='ACTIVE' WHERE m.id=$1 AND m.direction='in'`, [messageId]);
  if (!m || !(await anyOn(m.workspace_id))) return null;
  const v: Verdict = m.media_kind ? { send: false, to: "left", kinds: [], reason: "A voice note or picture always goes to a person" } : await answerFor(m.workspace_id, m.body);
  if (!v.send) {
    const first = await q1(`INSERT INTO auto_replies(message_id, workspace_id, thread_id, result, kinds, reason) VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING RETURNING message_id`, [m.id, m.workspace_id, m.thread_id, v.to === "person" ? "person" : "left", v.kinds, v.reason]);
    if (first && v.to === "person" && m.waiting_since) await handover(m.workspace_id, "system:auto_reply", m.thread_id, v.reason);
    return v;
  }
  const no = await tx(async (c) => {
    // One at a time for a brand, so two messages cannot both be the last one the daily limit allows.
    await q(`SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`, [`auto_reply:${m.workspace_id}`], c);
    const why = m.channel !== "whatsapp" ? "Only on WhatsApp" : m.status === "closed" || !m.waiting_since ? "Already answered" : !m.newest ? "The customer wrote again" : m.handover_reason ? "A person is handling this chat"
      : now.getTime() - m.last_inbound_at.getTime() > 23.5 * 3600_000 || now.getTime() - m.at.getTime() > 15 * 60_000 ? "The question is no longer fresh" : (await stopped(c)) ? "Emergency stop" : await limits(c, m, now);
    const r = await q1(`INSERT INTO auto_replies(message_id, workspace_id, thread_id, result, kinds, reason) VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING RETURNING message_id`, [m.id, m.workspace_id, m.thread_id, why ? "left" : "answering", v.kinds, why], c);
    return why ?? (r ? null : "Already looked at");
  });
  if (no) return { send: false as const, to: "left" as const, kinds: v.kinds, reason: no };
  try {
    const { outboundId } = await reply(m.workspace_id, "system:auto_reply", m.thread_id, `${v.text}\n\n${FOOTER}`);
    await q(`UPDATE auto_replies SET result='answered', outbound_id=$2 WHERE message_id=$1`, [m.id, outboundId]);
  } catch (e) {
    log("warn", "automatic answer not sent", { messageId: m.id, err: (e as Error).message });
    await q(`UPDATE auto_replies SET result='left', reason=$2 WHERE message_id=$1`, [m.id, (e as Error).message.slice(0, 200)]);
    return { send: false as const, to: "left" as const, kinds: v.kinds, reason: (e as Error).message };
  }
  return v;
}
async function limits(c: PoolClient, m: { workspace_id: string; thread_id: string; timezone: string; waiting_since: Date | null; id: string }, now: Date) {
  const day = DateTime.fromJSDate(now, { zone: m.timezone }).startOf("day").toJSDate(), max = (await q1<{ n: number }>(`SELECT auto_daily_limit n FROM inbox_settings WHERE workspace_id=$1`, [m.workspace_id], c))?.n ?? 30;
  const n = (await q1<{ today: number; in_chat: number }>(`SELECT count(*) FILTER (WHERE at >= $2)::int today, count(*) FILTER (WHERE thread_id=$3 AND at > $4::timestamptz - interval '1 day')::int in_chat FROM auto_replies WHERE workspace_id=$1 AND result IN ('answering','answered') AND at > $2::timestamptz - interval '1 day'`, [m.workspace_id, day, m.thread_id, now], c))!;
  if (n.today >= max) return "Daily limit reached";
  if (n.in_chat >= PER_CHAT) return "This chat already had several automatic answers today";
  // An earlier message that nobody answered must not disappear behind an answer to the last one.
  for (const x of await q<{ body: string; media_kind: string | null }>(`SELECT body, media_kind FROM inbox_messages WHERE thread_id=$1 AND direction='in' AND id<>$2 AND at >= $3 ORDER BY at DESC LIMIT 20`, [m.thread_id, m.id, m.waiting_since], c)) if (x.media_kind || read(x.body).is !== "greeting") return "An earlier message is still waiting for a person";
  if (await q1(`SELECT 1 FROM outbound_messages WHERE thread_id=$1 AND NOT auto AND purpose='service' AND queued_at > $2::timestamptz - interval '30 minutes'`, [m.thread_id, now], c)) return "A person is in this chat";
  return null;
}
/** Checked again at the moment of sending: a price can change and a rule can be switched off in between. */
export async function mayStillAnswer(c: PoolClient, m: { id: string; workspace_id: string; thread_id: string | null; body: string }, now: Date) {
  const a = await q1<{ body: string; at: Date; newest: boolean; handover_reason: string | null }>(`SELECT m.body, a.at, t.handover_reason, NOT EXISTS (SELECT 1 FROM inbox_messages n WHERE n.thread_id=m.thread_id AND n.direction='in' AND n.at > m.at) newest FROM auto_replies a JOIN inbox_messages m ON m.id=a.message_id JOIN inbox_threads t ON t.id=m.thread_id WHERE a.outbound_id=$1 OR (a.outbound_id IS NULL AND a.result='answering' AND a.thread_id=$2) ORDER BY a.outbound_id NULLS LAST, a.at DESC LIMIT 1`, [m.id, m.thread_id], c);
  if (!a) return "The question is gone";
  if (now.getTime() - a.at.getTime() > 15 * 60_000) return "The answer waited too long to still be right";
  if (a.handover_reason) return "A person is handling this chat";
  if (!a.newest) return "The customer wrote again";
  const v = await answerFor(m.workspace_id, a.body);
  return v.send && `${v.text}\n\n${FOOTER}` === m.body ? null : "The answer changed before it was sent";
}
export async function autoSummary(workspaceId: string, tz: string) {
  const from = DateTime.now().setZone(tz).startOf("day").toJSDate();
  const [n, missed] = await Promise.all([q1<{ answered: number; person: number }>(`SELECT count(*) FILTER (WHERE result='answered')::int answered, count(*) FILTER (WHERE result='person')::int person FROM auto_replies WHERE workspace_id=$1 AND at >= $2`, [workspaceId, from]),
    q<{ thread_id: string; body: string; reason: string | null }>(`SELECT a.thread_id, m.body, a.reason FROM auto_replies a JOIN inbox_messages m ON m.id=a.message_id WHERE a.workspace_id=$1 AND a.result='left' AND a.at > now() - interval '7 days' AND a.reason <> 'Only a greeting' ORDER BY a.at DESC LIMIT 8`, [workspaceId])]);
  return { ...n!, missed };
}
