import { createHmac } from "node:crypto";
import { q1 } from "@/lib/db";
import { AppError } from "@/lib/errors";
import { decryptSecret, safeEqual } from "@/lib/crypto";
import { providerStatus, type ChannelRow } from "./core";
import { receiveInbound } from "./inbox";
import { repriced } from "./service";

/**
 * Provider callbacks, verified before anything is read:
 * - WhatsApp Cloud API: GET hub.challenge verification; POST signed with X-Hub-Signature-256 (HMAC-SHA256 of the raw body with the app secret).
 * - Postmark: HTTP Basic credentials in the webhook URL (channel id : webhook secret).
 * - Resend: Svix headers (svix-id, svix-timestamp, svix-signature = v1,<base64 HMAC of "id.timestamp.body">).
 * Built from the providers' public documentation; not yet exercised against the live services.
 */
async function channel(id: string) {
  if (!/^[0-9a-f-]{36}$/.test(id)) throw new AppError("NOT_FOUND", "Unknown channel", 404);
  const ch = await q1<ChannelRow>(`SELECT * FROM messaging_channels WHERE id=$1`, [id]);
  if (!ch) throw new AppError("NOT_FOUND", "Unknown channel", 404);
  return ch;
}
const secretOf = (ch: ChannelRow) => { if (!ch.webhook_secret_ciphertext) throw new AppError("UNAUTHORIZED", "No webhook secret configured", 401); return decryptSecret(ch.webhook_secret_ciphertext, `messaging_webhook:${ch.id}`); };

export async function whatsappVerify(channelId: string, mode: string | null, token: string | null, challenge: string | null) {
  const ch = await channel(channelId);
  if (mode !== "subscribe" || !token || !ch.webhook_verify_token || !safeEqual(token, ch.webhook_verify_token) || !challenge) throw new AppError("FORBIDDEN", "Verification failed", 403);
  return challenge;
}

type Media = { id?: string; caption?: string };
type WaMessage = { id?: string; from: string; timestamp?: string; type: string; text?: { body?: string }; image?: Media; audio?: Media; button?: { text?: string }; interactive?: { button_reply?: { title?: string }; list_reply?: { title?: string } }; location?: { latitude?: number; longitude?: number; name?: string; address?: string }; reaction?: { emoji?: string } };
/** What the customer sent, in words. Kinds Torch cannot show are still stored, so nothing is lost. */
function textOf(m: WaMessage): string {
  if (m.type === "text") return m.text?.body ?? "";
  if (m.type === "image") return m.image?.caption?.trim() || "[Picture]";
  if (m.type === "audio") return "[Voice note]";
  if (m.type === "button") return m.button?.text ?? "[Button]";
  if (m.type === "interactive") return m.interactive?.button_reply?.title ?? m.interactive?.list_reply?.title ?? "[Choice]";
  if (m.type === "location") return `[Location] ${[m.location?.name, m.location?.address, m.location?.latitude !== undefined ? `${m.location.latitude}, ${m.location.longitude}` : null].filter(Boolean).join(", ")}`;
  if (m.type === "reaction") return m.reaction?.emoji ? `[Reaction ${m.reaction.emoji}]` : "[Reaction removed]";
  return `[${m.type} message: open WhatsApp to see it]`;
}
type WaPayload = { entry?: { changes?: { value?: { metadata?: { phone_number_id?: string }; statuses?: { id: string; status: string; errors?: { title?: string }[]; pricing?: { billable?: boolean; category?: string } }[]; messages?: WaMessage[]; contacts?: { profile?: { name?: string }; wa_id?: string }[] } }[] }[] };
export async function whatsappEvent(channelId: string, raw: string, signature: string | null) {
  const ch = await channel(channelId);
  const expected = `sha256=${createHmac("sha256", secretOf(ch)).update(raw).digest("hex")}`;
  if (!signature || !safeEqual(signature, expected)) throw new AppError("UNAUTHORIZED", "Bad signature", 401);
  const p = JSON.parse(raw) as WaPayload;
  let statuses = 0, inbound = 0;
  for (const e of p.entry ?? []) for (const chg of e.changes ?? []) {
    const v = chg.value ?? {};
    // One Meta app can serve several numbers. Another number's messages are not this brand's.
    if (v.metadata?.phone_number_id && ch.phone_number_id && v.metadata.phone_number_id !== ch.phone_number_id) continue;
    for (const s of v.statuses ?? []) {
      if (s.pricing) await repriced(s.id, s.pricing);
      const map: Record<string, "delivered" | "read" | "failed"> = { delivered: "delivered", read: "read", failed: "failed" };
      if (map[s.status] && (await providerStatus(s.id, map[s.status]!, s.errors?.[0]?.title))) statuses++;
    }
    for (const m of v.messages ?? []) {
      const name = v.contacts?.find((x) => x.wa_id === m.from)?.profile?.name ?? null;
      const sec = Number(m.timestamp), at = Number.isFinite(sec) && sec > 1e9 ? new Date(Math.min(sec * 1000, Date.now())) : undefined;
      const file = m.type === "image" ? m.image : m.type === "audio" ? m.audio : null;
      const r = await receiveInbound(ch.workspace_id, "whatsapp", `+${m.from.replace(/^\+/, "")}`, textOf(m).trim() || "[Empty message]", { simulated: false, name, at, externalId: m.id?.slice(0, 300), media: file?.id ? { kind: m.type as "image", id: file.id } : null, needsReply: m.type !== "reaction" });
      if (!r.duplicate) inbound++;
    }
  }
  return { statuses, inbound };
}

export async function emailEvent(channelId: string, raw: string, headers: { authorization: string | null; svixId: string | null; svixTs: string | null; svixSig: string | null }) {
  const ch = await channel(channelId);
  const secret = secretOf(ch);
  if (ch.provider === "postmark") {
    const expected = `Basic ${Buffer.from(`${ch.id}:${secret}`).toString("base64")}`;
    if (!headers.authorization || !safeEqual(headers.authorization, expected)) throw new AppError("UNAUTHORIZED", "Bad credentials", 401);
    const p = JSON.parse(raw) as { RecordType?: string; MessageID?: string; Description?: string };
    const map: Record<string, "delivered" | "bounced" | "complained"> = { Delivery: "delivered", Bounce: "bounced", SpamComplaint: "complained" };
    return { applied: Boolean(p.MessageID && p.RecordType && map[p.RecordType] && (await providerStatus(p.MessageID, map[p.RecordType]!, p.Description))) };
  }
  if (ch.provider === "resend") {
    if (!headers.svixId || !headers.svixTs || !headers.svixSig) throw new AppError("UNAUTHORIZED", "Missing signature", 401);
    if (Math.abs(Date.now() / 1000 - Number(headers.svixTs)) > 300) throw new AppError("UNAUTHORIZED", "Stale timestamp", 401);
    const key = Buffer.from(secret.replace(/^whsec_/, ""), "base64");
    const sig = createHmac("sha256", key).update(`${headers.svixId}.${headers.svixTs}.${raw}`).digest("base64");
    if (!headers.svixSig.split(" ").some((s) => s.startsWith("v1,") && safeEqual(s.slice(3), sig))) throw new AppError("UNAUTHORIZED", "Bad signature", 401);
    const p = JSON.parse(raw) as { type?: string; data?: { email_id?: string; bounce?: { message?: string } } };
    const map: Record<string, "delivered" | "bounced" | "complained"> = { "email.delivered": "delivered", "email.bounced": "bounced", "email.complained": "complained" };
    return { applied: Boolean(p.data?.email_id && p.type && map[p.type] && (await providerStatus(p.data.email_id, map[p.type]!, p.data.bounce?.message))) };
  }
  throw new AppError("NOT_SUPPORTED", "This channel does not receive provider webhooks", 400);
}
