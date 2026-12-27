import { z } from "zod";
import { q, q1, tx } from "@/lib/db";
import { audit, notify } from "@/lib/audit";
import { AppError, notFound } from "@/lib/errors";
import { phoneOf } from "@/lib/intake";
import { ALL_PAGES, isActive } from "@/lib/nav-map";
import { answerBy, type SupportHours } from "@/lib/support-time";

/** The support contact of this installation, and questions sent to it from inside Torch. The owner of the installation writes both. */
export type Support = SupportHours & { whatsapp: string | null };
const Time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Write a time such as 09:00");
export const SupportInput = z.object({ whatsapp: z.string().trim().max(30), days: z.array(z.number().int().min(1).max(7)).min(1, "Choose at least one day").max(7), opens: Time, closes: Time, replyHours: z.number().int().min(1).max(72) }).strict().refine((s) => s.opens < s.closes, "Closing time must be after opening time");
/** Nothing is promised until it was saved. */
export const getSupport = async () => (await q1<{ value: Support }>(`SELECT value FROM system_settings WHERE key='support'`))?.value ?? null;
export async function saveSupport(userId: string, timezone: string, raw: unknown) {
  const b = SupportInput.parse(raw), whatsapp = b.whatsapp ? phoneOf(b.whatsapp, "NGN") : null;
  if (b.whatsapp && !whatsapp) throw new AppError("PHONE", "Check the WhatsApp number, for example 0803 000 0000", 422);
  const value: Support = { whatsapp, days: [...new Set(b.days)].sort((x, y) => x - y), opens: b.opens, closes: b.closes, replyHours: b.replyHours, timezone };
  await q(`INSERT INTO system_settings(key, value) VALUES ('support', $1) ON CONFLICT (key) DO UPDATE SET value=$1, updated_at=now()`, [JSON.stringify(value)]);
  await audit({ workspaceId: null, actor: `user:${userId}`, action: "support.settings", metadata: { replyHours: value.replyHours, whatsapp: Boolean(whatsapp) } });
}
/** Opens the person's own WhatsApp with a start. They read and send it. */
export const whatsappLink = (s: Support | null, business?: string, page?: string | null) => (s?.whatsapp ? `https://wa.me/${s.whatsapp.slice(1)}?text=${encodeURIComponent(`Hello, I need help with Torch Growth.${business ? `\nBusiness: ${business}` : ""}${page ? `\nPage: ${page}` : ""}\n`)}` : null);
/** Only the name of a page of the menu. The rest of an address can hold a customer's number. */
export const pageName = (path: string | null | undefined) => { const p = (path ?? "").split(/[?#]/)[0]!; return p === "/" ? "Boardroom" : ALL_PAGES.filter((x) => x.href !== "/" && isActive(p, x.href)).sort((a, b) => b.href.length - a.href.length)[0]?.label ?? (isActive(p, "/mine") ? "My customers" : null); };

const Body = z.string().trim().min(5, "Write a little more, so we can help").max(2000);
export type Question = { id: string; page: string | null; status: "open" | "answered" | "closed"; due_at: Date | null; created_at: Date; messages: { id: string; from_support: boolean; body: string; at: Date }[] };
const MSGS = `(SELECT COALESCE(json_agg(json_build_object('id', m.id, 'from_support', m.from_support, 'body', m.body, 'at', m.at) ORDER BY m.at, m.id), '[]') FROM support_messages m WHERE m.question_id=s.id) messages`;
/** Someone's own questions only: they may write what the rest of the business should not read. */
export const myQuestions = (ws: string, userId: string) => q<Question>(`SELECT s.id, s.page, s.status, s.due_at, s.created_at, ${MSGS} FROM support_questions s WHERE s.workspace_id=$1 AND s.user_id=$2 ORDER BY s.status='closed', s.created_at DESC LIMIT 20`, [ws, userId]);

const due = async () => { const s = await getSupport(); return s ? answerBy(new Date(), s) : null; };
/** The brand in which the owner of this installation reads notices. It names no business, because their team reads it too. */
const tellOwner = async (message: string) => { const w = await q1<{ id: string }>(`SELECT w.id FROM workspaces w JOIN users u ON u.id=w.owner_id WHERE u.role='owner' AND w.status='ACTIVE' ORDER BY w.created_at LIMIT 1`); if (w) await notify({ workspaceId: w.id, severity: "info", kind: "support", message, entityType: "support" }); };

export async function ask(ws: string, userId: string, raw: unknown) {
  const b = z.object({ id: z.string().uuid(), body: Body, page: z.string().max(200).nullable().default(null) }).strict().parse(raw), by = await due();
  const made = await tx(async (c) => {
    if (!(await q1(`INSERT INTO support_questions(id, workspace_id, user_id, page, due_at) VALUES ($1,$2,$3,$4,$5) ON CONFLICT (id) DO NOTHING RETURNING id`, [b.id, ws, userId, pageName(b.page), by], c))) return false;
    await q(`INSERT INTO support_messages(id, workspace_id, question_id, from_support, body) VALUES (gen_random_uuid(),$1,$2,false,$3)`, [ws, b.id, b.body], c); return true;
  });
  if (made) await tellOwner("A business asked for help. Open Help, Questions.");
}
export async function writeMore(ws: string, userId: string, raw: unknown) {
  const b = z.object({ key: z.string().uuid(), id: z.string().uuid(), body: Body }).strict().parse(raw), by = await due();
  const made = await tx(async (c) => {
    const s = await q1<{ status: string }>(`SELECT status FROM support_questions WHERE workspace_id=$1 AND user_id=$2 AND id=$3 FOR UPDATE`, [ws, userId, b.id], c); if (!s) throw notFound("Question");
    if (!(await q1(`INSERT INTO support_messages(id, workspace_id, question_id, from_support, body) VALUES ($1,$2,$3,false,$4) ON CONFLICT (id) DO NOTHING RETURNING id`, [b.key, ws, b.id, b.body], c))) return false;
    // Still waiting: the first promise stays. Writing again never moves it.
    if (s.status !== "open") await q(`UPDATE support_questions SET status='open', waiting_since=now(), due_at=$2, told_at=NULL WHERE id=$1`, [b.id, by], c); return s.status !== "open";
  });
  if (made) await tellOwner("A business wrote again about a question. Open Help, Questions.");
}
export async function solved(ws: string, userId: string, id: string) {
  if (!(await q1(`UPDATE support_questions SET status='closed' WHERE workspace_id=$1 AND user_id=$2 AND id=$3 RETURNING id`, [ws, userId, id]))) throw notFound("Question");
}

// ---- the desk: only for the owner of this installation --------------------------------------------------
export type DeskRow = Question & { business: string; email: string | null; waiting_since: Date; late: boolean };
export const desk = () => q<DeskRow>(`SELECT s.id, s.page, s.status, s.due_at, s.created_at, s.waiting_since, w.name business, u.email, s.status='open' AND COALESCE(s.due_at < now(), false) late, ${MSGS} FROM support_questions s JOIN workspaces w ON w.id=s.workspace_id LEFT JOIN users u ON u.id=s.user_id
    WHERE s.status='open' OR s.waiting_since > now() - interval '30 days' ORDER BY s.status<>'open', CASE WHEN s.status='open' THEN COALESCE(s.due_at, s.waiting_since) END, s.waiting_since DESC LIMIT 100`);
export const deskNumbers = async () => (await q1<{ promised: number; kept: number }>(`SELECT count(*) FILTER (WHERE in_time IS NOT NULL OR (first_answer_at IS NULL AND status='open' AND due_at < now()))::int promised, count(*) FILTER (WHERE in_time)::int kept FROM support_questions WHERE created_at > now() - interval '30 days'`))!;
export async function answer(userId: string, raw: unknown) {
  const b = z.object({ key: z.string().uuid(), id: z.string().uuid(), body: z.string().trim().min(1).max(2000) }).strict().parse(raw);
  await tx(async (c) => {
    const s = await q1<{ workspace_id: string }>(`SELECT workspace_id FROM support_questions WHERE id=$1 FOR UPDATE`, [b.id], c); if (!s) throw notFound("Question");
    if (!(await q1(`INSERT INTO support_messages(id, workspace_id, question_id, from_support, body) VALUES ($1,$2,$3,true,$4) ON CONFLICT (id) DO NOTHING RETURNING id`, [b.key, s.workspace_id, b.id, b.body], c))) return;
    await q(`UPDATE support_questions SET status='answered', in_time=CASE WHEN first_answer_at IS NULL AND due_at IS NOT NULL THEN now() <= due_at ELSE in_time END, first_answer_at=COALESCE(first_answer_at, now()) WHERE id=$1`, [b.id], c);
    await audit({ workspaceId: null, actor: `user:${userId}`, action: "support.answer", entityType: "support", entityId: b.id }, c);
    // The whole business reads notices, so this one does not say what was asked.
    await notify({ workspaceId: s.workspace_id, severity: "info", kind: "support", message: "Support answered a question. The person who asked finds it under Help.", entityType: "support" }, c);
  });
}
export async function closeQuestion(userId: string, id: string) {
  if (!(await q1(`UPDATE support_questions SET status='closed' WHERE id=$1 RETURNING id`, [id]))) throw notFound("Question");
  await audit({ workspaceId: null, actor: `user:${userId}`, action: "support.close", entityType: "support", entityId: id });
}
/** Tells once about each question whose promised time ends within the hour. */
export async function supportTick() {
  const l = await q(`UPDATE support_questions SET told_at=now() WHERE status='open' AND told_at IS NULL AND due_at < now() + interval '1 hour' RETURNING id`);
  if (l.length) await tellOwner(`${l.length === 1 ? "1 question needs" : `${l.length} questions need`} an answer within the hour. Open Help, Questions.`);
  return l.length;
}
