import { z } from "zod";
import { audit } from "@/lib/audit";
import { q, q1 } from "@/lib/db";
import { env } from "@/lib/env";
import { AppError, notFound } from "@/lib/errors";
import { businessDraft, sections, torchDraft, type Facts } from "@/lib/privacy-text";
import { rulesOf } from "./retention";

/** A notice is shown to the public only after a person read it and published it. Agents cannot. */
export type Notice = { id: string; body: string; contact: string; read_by: string | null; published_at: Date };
const COLS = "id, body, contact, read_by, published_at";
export const noticeUrl = (ws: string) => `${env().APP_BASE_URL.replace(/\/+$/, "")}/privacy/${ws}`;
/** null: the notice of Torch itself. */
export const current = (ws: string | null) => q1<Notice>(`SELECT ${COLS} FROM (SELECT * FROM privacy_notices WHERE workspace_id IS NOT DISTINCT FROM $1 ORDER BY published_at DESC LIMIT 1) n WHERE withdrawn_at IS NULL`, [ws]);
export async function publicNotice(ws: string) {
  if (!z.string().uuid().safeParse(ws).success) return null;
  const w = await q1<{ name: string }>(`SELECT name FROM workspaces WHERE id=$1 AND status='ACTIVE'`, [ws]), n = w && (await current(ws)); return n ? { ...n, name: w.name } : null;
}
/** A model on the business's own computer (ollama) is no outside service. */
const AI: Record<string, string> = { openai: "OpenAI", anthropic: "Anthropic", google: "Google Gemini", deepseek: "DeepSeek", qwen: "Qwen (Alibaba Cloud)" };
export async function factsOf(ws: string): Promise<Facts> {
  const r = (await q1<{ whatsapp: boolean; email: boolean; paystack: boolean; website: boolean; ai: string[] }>(`SELECT EXISTS(SELECT 1 FROM messaging_channels WHERE workspace_id=$1 AND channel='whatsapp') whatsapp, EXISTS(SELECT 1 FROM messaging_channels WHERE workspace_id=$1 AND channel='email') email,
    EXISTS(SELECT 1 FROM payment_accounts WHERE workspace_id=$1) paystack, EXISTS(SELECT 1 FROM site_pages WHERE workspace_id=$1) website, ARRAY(SELECT DISTINCT kind FROM ai_providers WHERE workspace_id=$1 AND enabled AND kind<>'ollama' ORDER BY 1) ai`, [ws]))!;
  return { ...r, ai: r.ai.map((k) => AI[k] ?? "an AI service"), rules: await rulesOf(ws) };
}
const Contact = z.string().trim().min(5, "Write a phone number or email where people reach you").max(200), Body = z.string().trim().min(200, "The text is too short").max(20_000);
export async function draftFor(ws: string, contact: string) { const w = (await q1<{ name: string }>(`SELECT name FROM workspaces WHERE id=$1`, [ws]))!; return businessDraft(w.name, contact || "[your phone number or email]", await factsOf(ws)); }
export const draftTorch = (raw: unknown) => torchDraft(z.object({ company: z.string().trim().min(2, "Write who runs Torch").max(160), contact: Contact, hosting: z.string().trim().min(2, "Write whose servers Torch runs on, and in which country").max(200) }).strict().parse(raw));

function check(body: string) {
  if (/\[[^\]]+\]/.test(body)) throw new AppError("NOT_FILLED", "Fill in the parts in [brackets] first", 422);
  if (sections(body).length < 3) throw new AppError("NO_SECTIONS", "Keep the headings. A heading starts with # and a space", 422);
  return body;
}
export async function publish(ws: string | null, userId: string, raw: unknown) {
  const b = z.object({ contact: Contact, body: Body, readBy: z.string().trim().min(3, "Write the name of the adviser").max(160).nullable().default(null), sure: z.literal(true, { error: "Confirm that you read it and that it is true" }) }).strict().parse(raw);
  if (!ws && !b.readBy) throw new AppError("ADVISER", "Torch's own notice needs a qualified adviser first. Write their name.", 422);
  const r = (await q1<{ id: string }>(`INSERT INTO privacy_notices(workspace_id, contact, body, read_by, published_by) VALUES ($1,$2,$3,$4,$5) RETURNING id`, [ws, b.contact, check(b.body), b.readBy, userId]))!;
  await audit({ workspaceId: ws, actor: `user:${userId}`, action: "privacy.published", entityType: "privacy_notice", entityId: r.id }); return { id: r.id };
}
export async function withdraw(ws: string | null, userId: string) {
  const r = await q(`UPDATE privacy_notices SET withdrawn_at=now() WHERE workspace_id IS NOT DISTINCT FROM $1 AND withdrawn_at IS NULL RETURNING id`, [ws]); if (!r.length) throw notFound("Notice");
  await audit({ workspaceId: ws, actor: `user:${userId}`, action: "privacy.withdrawn" });
}
/** The published text promises times that the clean-up no longer keeps, or names other services than are in use now. */
export async function outdated(ws: string): Promise<boolean> {
  const n = await current(ws); if (!n) return false; const f = await factsOf(ws), part = (body: string, t: string) => sections(body).find((s) => s.title === t)?.lines.map((l) => l.text).join("\n") ?? "", w = (await q1<{ name: string }>(`SELECT name FROM workspaces WHERE id=$1`, [ws]))!, fresh = businessDraft(w.name, n.contact, f);
  // Only sentences Torch itself writes about facts; what a person or adviser added is their own.
  const has = (t: string) => part(fresh, t).split("\n").every((l) => n.body.includes(l)); return !has("How long") || !has("Who else sees it");
}
