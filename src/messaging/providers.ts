import { randomUUID } from "node:crypto";
import { env } from "@/lib/env";
import { AppError } from "@/lib/errors";
import { facebookVersion } from "@/providers/oauth";

/**
 * Messaging provider adapters. `simulated` is the default and never contacts any service. The live adapters build
 * requests in each provider's documented public API format (Resend, Postmark, WhatsApp Cloud API) but are LOCKED:
 * they run only when MESSAGING_LIVE_ENABLED is set on the server AND the owner has authorized live sending for that
 * channel. They have not been verified against the live services from this environment.
 */
export type EmailMessage = { to: string; fromName: string; fromEmail: string; replyTo?: string | null; subject: string; text: string; html: string; headers: Record<string, string>; tag: string };
export type WhatsAppMessage = { to: string; phoneNumberId: string; template?: { name: string; language: string; params: string[] }; text?: string; /** A photo on this server. It is made smaller and given to WhatsApp first; `image` is what WhatsApp then knows it by. */ photo?: { file: string; caption: string }; image?: { id: string; caption: string } };
export type ProviderKind = "simulated" | "resend" | "postmark" | "meta_cloud";
export type ChannelLike = { provider: ProviderKind; live_authorized_at: Date | null };
export type HttpRequest = { url: string; headers: Record<string, string>; body: string };

const base = (real: string) => env().MESSAGING_API_BASE_OVERRIDE || real;

export function assertLive(ch: ChannelLike) {
  if (ch.provider === "simulated") return;
  if (!env().MESSAGING_LIVE_ENABLED) throw new AppError("LIVE_SENDING_DISABLED", "Live sending is disabled on this server (simulation only)", 409);
  if (!ch.live_authorized_at) throw new AppError("LIVE_NOT_AUTHORIZED", "The owner has not authorized live sending for this channel", 409);
}

export function resendRequest(m: EmailMessage, apiKey: string): HttpRequest {
  return { url: `${base("https://api.resend.com")}/emails`, headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
    body: JSON.stringify({ from: `${m.fromName} <${m.fromEmail}>`, to: [m.to], subject: m.subject, html: m.html, text: m.text, headers: m.headers, ...(m.replyTo ? { reply_to: m.replyTo } : {}), tags: [{ name: "torch", value: m.tag.replace(/[^A-Za-z0-9_-]/g, "_") }] }) };
}
export function postmarkRequest(m: EmailMessage, token: string, stream: "broadcast" | "outbound"): HttpRequest {
  return { url: `${base("https://api.postmarkapp.com")}/email`, headers: { "x-postmark-server-token": token, accept: "application/json", "content-type": "application/json" },
    body: JSON.stringify({ From: `${m.fromName} <${m.fromEmail}>`, To: m.to, Subject: m.subject, HtmlBody: m.html, TextBody: m.text, MessageStream: stream, ...(m.replyTo ? { ReplyTo: m.replyTo } : {}), Tag: m.tag.slice(0, 1000), Headers: Object.entries(m.headers).map(([Name, Value]) => ({ Name, Value })) }) };
}
export function whatsappRequest(m: WhatsAppMessage, token: string): HttpRequest {
  const payload = m.template
    ? { messaging_product: "whatsapp", recipient_type: "individual", to: m.to.replace(/^\+/, ""), type: "template", template: { name: m.template.name, language: { code: m.template.language }, components: m.template.params.length ? [{ type: "body", parameters: m.template.params.map((text) => ({ type: "text", text })) }] : [] } }
    : m.image ? { messaging_product: "whatsapp", recipient_type: "individual", to: m.to.replace(/^\+/, ""), type: "image", image: { id: m.image.id, caption: m.image.caption.slice(0, 1024) } }
    : { messaging_product: "whatsapp", recipient_type: "individual", to: m.to.replace(/^\+/, ""), type: "text", text: { preview_url: false, body: m.text } };
  return { url: `${base("https://graph.facebook.com")}/${facebookVersion()}/${m.phoneNumberId}/messages`, headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify(payload) };
}

async function post(r: HttpRequest) {
  const res = await fetch(r.url, { method: "POST", headers: r.headers, body: r.body, redirect: "error", signal: AbortSignal.timeout(20000) }).catch((e: Error) => { throw new AppError("PROVIDER_UNREACHABLE", e.message, 502); });
  const text = await res.text();
  let json: Record<string, unknown> = {};
  try { json = JSON.parse(text) as Record<string, unknown>; } catch { /* keep empty */ }
  // A server error can come after the message was accepted, so it is not a refusal.
  if (res.status >= 500) throw new AppError("PROVIDER_UNCLEAR", `Provider answered HTTP ${res.status}`, 502);
  if (!res.ok) throw new AppError(res.status === 401 || res.status === 403 ? "PROVIDER_AUTH" : "PROVIDER_REJECTED", `Provider answered HTTP ${res.status}: ${String((json.message ?? (json.error as { message?: string })?.message ?? text)).slice(0, 200)}`, 502);
  return json;
}

export async function sendEmail(ch: ChannelLike, m: EmailMessage, secret: string | null, purpose: "marketing" | "service"): Promise<{ providerMessageId: string; simulated: boolean }> {
  if (ch.provider === "simulated") return { providerMessageId: `sim-${randomUUID()}`, simulated: true };
  assertLive(ch);
  if (!secret) throw new AppError("PROVIDER_CREDENTIALS", "Missing API key for the email provider", 409);
  if (ch.provider === "resend") { const j = await post(resendRequest(m, secret)); return { providerMessageId: String(j.id), simulated: false }; }
  if (ch.provider === "postmark") { const j = await post(postmarkRequest(m, secret, purpose === "marketing" ? "broadcast" : "outbound")); return { providerMessageId: String(j.MessageID), simulated: false }; }
  throw new AppError("BAD_PROVIDER", "Not an email provider", 409);
}

/** Nothing reaches the customer in this step, so any failure here is a plain "not sent", never "may have arrived". */
async function uploadPhoto(phoneNumberId: string, file: string, token: string) {
  const refuse = (why: string) => new AppError("PROVIDER_REJECTED", `The photo was not sent: ${why}`, 502);
  try {
    const data = await (await import("sharp")).default(file).rotate().resize(1600, 1600, { fit: "inside", withoutEnlargement: true }).flatten({ background: "#ffffff" }).jpeg({ quality: 80 }).toBuffer();
    const form = new FormData(); form.set("messaging_product", "whatsapp"); form.set("type", "image/jpeg"); form.set("file", new Blob([new Uint8Array(data)], { type: "image/jpeg" }), "photo.jpg");
    const res = await fetch(`${base("https://graph.facebook.com")}/${facebookVersion()}/${phoneNumberId}/media`, { method: "POST", headers: { authorization: `Bearer ${token}` }, body: form, redirect: "error", signal: AbortSignal.timeout(30000) });
    const j = (await res.json().catch(() => ({}))) as { id?: string; error?: { message?: string } };
    if (!res.ok || !j.id) throw refuse(j.error?.message?.slice(0, 200) ?? `WhatsApp answered HTTP ${res.status}`);
    return j.id;
  } catch (e) { throw e instanceof AppError ? e : refuse("it could not be read or WhatsApp did not answer"); }
}
export async function sendWhatsApp(ch: ChannelLike, m: WhatsAppMessage, secret: string | null): Promise<{ providerMessageId: string; simulated: boolean }> {
  if (ch.provider === "simulated") return { providerMessageId: `sim-wamid.${randomUUID()}`, simulated: true };
  assertLive(ch);
  if (ch.provider !== "meta_cloud") throw new AppError("BAD_PROVIDER", "Not a WhatsApp provider", 409);
  if (!secret) throw new AppError("PROVIDER_CREDENTIALS", "Missing WhatsApp access token", 409);
  const j = await post(whatsappRequest(m.photo ? { ...m, image: { id: await uploadPhoto(m.phoneNumberId, m.photo.file, secret), caption: m.photo.caption } } : m, secret));
  const id = (j.messages as { id: string }[] | undefined)?.[0]?.id;
  if (!id) throw new AppError("PROVIDER_UNCLEAR", "WhatsApp returned no message id", 502);
  return { providerMessageId: id, simulated: false };
}

/** Simulated delivery outcome, decided only by the test address (so it is reproducible and clearly artificial). */
export function simulatedOutcome(channel: "email" | "whatsapp", address: string): { status: "delivered" | "bounced" | "complained" | "failed"; reason?: string } {
  if (channel === "email") {
    const local = address.split("@")[0] ?? "";
    if (local.includes("bounce")) return { status: "bounced", reason: "Simulated hard bounce (address contains 'bounce')" };
    if (local.includes("complaint")) return { status: "complained", reason: "Simulated spam complaint (address contains 'complaint')" };
    return { status: "delivered" };
  }
  if (address.endsWith("0000")) return { status: "failed", reason: "Simulated: number not on WhatsApp (ends in 0000)" };
  return { status: "delivered" };
}
