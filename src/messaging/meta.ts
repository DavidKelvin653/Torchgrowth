import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { q, q1 } from "@/lib/db";
import { audit, notify } from "@/lib/audit";
import { env } from "@/lib/env";
import { AppError, notFound } from "@/lib/errors";
import { log } from "@/lib/log";
import { decryptSecret } from "@/lib/crypto";
import { facebookVersion } from "@/providers/oauth";
import { assetPath } from "@/media/storage";
import { getChannel, type ChannelRow } from "./core";
import { assertLive } from "./providers";
import { toPositional } from "./render";

/** WhatsApp Cloud API beyond sending: pictures and voice notes customers send, and template review. Tested only against a SIMULATED server. */
const graph = () => env().MESSAGING_API_BASE_OVERRIDE || "https://graph.facebook.com";
const tokenOf = (ch: ChannelRow) => { if (!ch.credentials_ciphertext) throw new AppError("PROVIDER_CREDENTIALS", "Missing WhatsApp access token", 409); return decryptSecret(ch.credentials_ciphertext, `messaging_channel:${ch.id}`); };
async function call(ch: ChannelRow, p: string, body?: unknown) {
  const res = await fetch(`${graph()}/${facebookVersion()}/${p}`, { method: body ? "POST" : "GET", headers: { authorization: `Bearer ${tokenOf(ch)}`, ...(body ? { "content-type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined, redirect: "error", signal: AbortSignal.timeout(20000) }).catch(() => { throw new AppError("PROVIDER_UNREACHABLE", "Meta did not answer", 502); });
  const j = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) throw new AppError("PROVIDER_REJECTED", `Meta: ${String((j.error as { message?: string } | undefined)?.message ?? res.status).slice(0, 200)}`, 502);
  return j;
}

// ---- pictures and voice notes -----------------------------------------------------------------------
const MAX = 16 * 1024 * 1024, TYPES = /^(image\/(jpeg|png|webp)|audio\/(ogg|mpeg|mp4|aac|amr))$/;
export const mediaPath = (workspaceId: string, id: string) => path.join(path.resolve(env().ASSET_ROOT), "inbox", workspaceId, id);
/** Only Meta's own file servers get the access token. */
const allowed = (url: string) => { const o = env().MESSAGING_API_BASE_OVERRIDE; if (o && url.startsWith(`${o}/`)) return true; try { const u = new URL(url); return u.protocol === "https:" && /(^|\.)(fbsbx\.com|fbcdn\.net|facebook\.com|whatsapp\.net)$/.test(u.hostname); } catch { return false; } };
async function download(res: Response) {
  const parts: Uint8Array[] = []; let n = 0;
  for await (const x of res.body as unknown as AsyncIterable<Uint8Array>) { n += x.length; if (n > MAX) throw new AppError("TOO_LARGE", "The file is too large", 413); parts.push(x); }
  return Buffer.concat(parts);
}
export async function fetchMedia() {
  let done = 0;
  for (const m of await q<{ id: string; media_id: string; media_tries: number; workspace_id: string }>(`SELECT m.id, m.media_id, m.media_tries, t.workspace_id FROM inbox_messages m JOIN inbox_threads t ON t.id=m.thread_id WHERE m.media_state='waiting' ORDER BY m.at LIMIT 20`)) {
    try {
      const ch = await getChannel(m.workspace_id, "whatsapp");
      if (!ch || ch.provider !== "meta_cloud") throw new AppError("NO_CHANNEL", "WhatsApp is not connected", 409);
      const info = await call(ch, encodeURIComponent(m.media_id)), url = String(info.url ?? "");
      if (!allowed(url)) throw new AppError("BAD_URL", "Unexpected file address", 502);
      const res = await fetch(url, { headers: { authorization: `Bearer ${tokenOf(ch)}` }, redirect: "error", signal: AbortSignal.timeout(30000) });
      if (!res.ok || !res.body) throw new AppError("PROVIDER_REJECTED", `File answered ${res.status}`, 502);
      const type = String(info.mime_type ?? "").split(";")[0]!.trim().toLowerCase();
      if (!TYPES.test(type)) { await q(`UPDATE inbox_messages SET media_state='failed', media_type=$2 WHERE id=$1`, [m.id, type.slice(0, 80)]); continue; }
      const data = await download(res), f = mediaPath(m.workspace_id, m.id);
      await mkdir(path.dirname(f), { recursive: true }); await writeFile(f, data);
      await q(`UPDATE inbox_messages SET media_state='ready', media_type=$2 WHERE id=$1`, [m.id, type]); done++;
    } catch (e) {
      log("warn", "customer file not fetched", { messageId: m.id, err: (e as Error).message });
      await q(`UPDATE inbox_messages SET media_tries=media_tries+1, media_state=CASE WHEN media_tries >= 9 THEN 'failed' ELSE media_state END WHERE id=$1`, [m.id]);
    }
  }
  return done;
}
export async function readMedia(workspaceId: string, messageId: string) {
  const m = await q1<{ id: string; media_type: string }>(`SELECT m.id, m.media_type FROM inbox_messages m JOIN inbox_threads t ON t.id=m.thread_id WHERE t.workspace_id=$1 AND m.id=$2 AND m.media_state='ready'`, [workspaceId, messageId]);
  if (!m) {
    // A photo the business sent.
    const a = await q1<{ storage_key: string; mime: string }>(`SELECT a.storage_key, a.mime FROM outbound_messages o JOIN assets a ON a.id=o.photo_asset_id AND a.workspace_id=o.workspace_id AND a.deleted_at IS NULL WHERE o.workspace_id=$1 AND (o.id=$2 OR o.id=(SELECT outbound_id FROM inbox_messages WHERE id=$2))`, [workspaceId, messageId]);
    if (!a) throw notFound("File");
    return { type: a.mime, data: await readFile(assetPath(a.storage_key)).catch(() => { throw notFound("File"); }) };
  }
  return { type: m.media_type, data: await readFile(mediaPath(workspaceId, m.id)).catch(() => { throw notFound("File"); }) };
}
/** Files belong to the customer: erasing the customer erases them. */
export async function eraseMedia(workspaceId: string, contactId: string) {
  for (const m of await q<{ id: string }>(`SELECT m.id FROM inbox_messages m JOIN inbox_threads t ON t.id=m.thread_id WHERE t.workspace_id=$1 AND t.contact_id=$2 AND m.media_state='ready'`, [workspaceId, contactId])) await rm(mediaPath(workspaceId, m.id), { force: true });
}

// ---- templates --------------------------------------------------------------------------------------
const EXAMPLE: Record<string, string> = { first_name: "Ada", name: "Ada Obi", company: "Ada Stores", brand: "Our shop", invoice: "INV-0001", amount: "₦25,000", due: "tomorrow", order: "ORD-0001", link: "https://example.com/i/abc" };
export async function submitTemplate(workspaceId: string, userId: string, id: string) {
  const t = await q1<{ name: string; category: string; language: string; body: string; variables: string[]; status: string }>(`SELECT name, category, language, body, variables, status FROM message_templates WHERE workspace_id=$1 AND id=$2 AND channel='whatsapp'`, [workspaceId, id]), ch = await getChannel(workspaceId, "whatsapp");
  if (!t) throw notFound("Template");
  if (!ch || !ch.waba_id) throw new AppError("NO_WABA", "Add your WhatsApp Business Account ID under Channels first", 409);
  assertLive(ch);
  if (t.status === "pending") throw new AppError("ALREADY_SENT", "Meta is still reviewing this template", 409);
  const j = await call(ch, `${ch.waba_id}/message_templates`, { name: t.name, language: t.language, category: t.category.toUpperCase(), components: [{ type: "BODY", text: toPositional(t.body, t.variables), ...(t.variables.length ? { example: { body_text: [t.variables.map((v) => EXAMPLE[v] ?? "Example")] } } : {}) }] });
  const status = stateOf(j.status) ?? "pending";
  await q(`UPDATE message_templates SET status=$3, provider_template_id=$4, review_simulated=false, review_note=NULL, updated_at=now() WHERE workspace_id=$1 AND id=$2`, [workspaceId, id, status, String(j.id ?? "")]);
  await audit({ workspaceId, actor: `user:${userId}`, action: "messaging.template_submitted", entityType: "message_template", entityId: id });
  return { status, problems: [] as string[] };
}
const stateOf = (s: unknown) => (s === "APPROVED" ? "approved" : s === "PENDING" || s === "IN_APPEAL" ? "pending" : ["REJECTED", "PAUSED", "DISABLED", "PENDING_DELETION", "LIMIT_EXCEEDED"].includes(String(s)) ? "rejected" : null);
/** Meta decides, and can also pause or move an approved template later, so every submitted one is read again. */
export async function syncTemplates(workspaceId: string) {
  const ch = await getChannel(workspaceId, "whatsapp");
  if (!ch || ch.provider !== "meta_cloud" || !ch.waba_id) return 0;
  let n = 0;
  for (const t of await q<{ id: string; name: string; language: string; status: string; category: string }>(`SELECT id, name, language, status, category FROM message_templates WHERE workspace_id=$1 AND channel='whatsapp' AND NOT review_simulated AND provider_template_id IS NOT NULL AND status<>'draft'`, [workspaceId])) {
    const j = await call(ch, `${ch.waba_id}/message_templates?name=${encodeURIComponent(t.name)}&fields=name,language,status,category,rejected_reason&limit=50`);
    const m = (j.data as { name: string; language: string; status: string; category?: string; rejected_reason?: string }[] | undefined)?.find((x) => x.name === t.name && x.language === t.language);
    const status = m ? stateOf(m.status) : "rejected", category = m?.category === "MARKETING" ? "marketing" : m?.category === "UTILITY" ? "utility" : t.category;
    if (!status || (status === t.status && category === t.category)) continue;
    const why = !m ? "Meta no longer has this template" : status === "rejected" ? `Meta: ${m.rejected_reason && m.rejected_reason !== "NONE" ? m.rejected_reason : m.status}` : category !== t.category ? `Meta moved this template to ${category}` : null;
    await q(`UPDATE message_templates SET status=$2, category=$3, review_note=$4, updated_at=now() WHERE id=$1`, [t.id, status, category, why?.slice(0, 300) ?? null]); n++;
    await notify({ workspaceId, severity: status === "approved" ? "success" : "warning", kind: "message_template", message: status === "approved" && !why ? `Meta approved the template "${t.name}".` : `Template "${t.name}": ${why ?? status}.`, entityType: "message_template", entityId: t.id });
  }
  return n;
}
export async function syncAllTemplates() {
  for (const w of await q<{ workspace_id: string }>(`SELECT DISTINCT t.workspace_id FROM message_templates t JOIN messaging_channels c ON c.workspace_id=t.workspace_id AND c.channel='whatsapp' AND c.provider='meta_cloud' WHERE NOT t.review_simulated AND t.provider_template_id IS NOT NULL`)) await syncTemplates(w.workspace_id).catch((e: Error) => log("warn", "template sync failed", { workspaceId: w.workspace_id, err: e.message }));
}
