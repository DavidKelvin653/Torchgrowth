import { createHmac } from "node:crypto";
import { q1 } from "@/lib/db";
import { AppError } from "@/lib/errors";
import { decryptSecret, safeEqual } from "@/lib/crypto";
import { providerStatus, type ChannelRow } from "./core";
import { receiveInbound } from "./inbox";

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

type WaPayload = { entry?: { changes?: { value?: { statuses?: { id: string; status: string; errors?: { title?: string }[] }[]; messages?: { from: string; type: string; text?: { body?: string } }[]; contacts?: { profile?: { name?: string }; wa_id?: string }[] } }[] }[] };
export async function whatsappEvent(channelId: string, raw: string, signature: string | null) {
  const ch = await channel(channelId);
  const expected = `sha256=${createHmac("sha256", secretOf(ch)).update(raw).digest("hex")}`;
  if (!signature || !safeEqual(signature, expected)) throw new AppError("UNAUTHORIZED", "Bad signature", 401);
  const p = JSON.parse(raw) as WaPayload;
  let statuses = 0, inbound = 0;
  for (const e of p.entry ?? []) for (const chg of e.changes ?? []) {
    const v = chg.value ?? {};
    for (const s of v.statuses ?? []) {
      const map: Record<string, "delivered" | "read" | "failed"> = { delivered: "delivered", read: "read", failed: "failed" };
      if (map[s.status] && (await providerStatus(s.id, map[s.status]!, s.errors?.[0]?.title))) statuses++;
    }
    for (const m of v.messages ?? []) {
      const name = v.contacts?.find((x) => x.wa_id === m.from)?.profile?.name ?? null;
      const body = m.type === "text" ? m.text?.body ?? "" : `[${m.type} message]`;
      await receiveInbound(ch.workspace_id, "whatsapp", `+${m.from.replace(/^\+/, "")}`, body, { simulated: false, name });
      inbound++;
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
