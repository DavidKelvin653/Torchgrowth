import { assetPath } from "@/media/storage";
import { DateTime } from "luxon";
import { z } from "zod";
import type { PoolClient } from "pg";
import { q, q1, tx } from "@/lib/db";
import { env } from "@/lib/env";
import { AppError, notFound } from "@/lib/errors";
import { audit, notify } from "@/lib/audit";
import { decryptSecret, encryptSecret, randomToken, sha256Hex } from "@/lib/crypto";
import { twoProportionP } from "@/domain/growth";
import { canMessage, consentState, logInteraction, recordConsent, segmentContacts, suppress, type SegmentRulesT } from "@/domain/customers";
import { assertLive, sendEmail, sendWhatsApp, simulatedOutcome, type ProviderKind } from "./providers";
import { priceFor, type Category } from "./service";
import { INVOICE_VARIABLES, renderEmail, renderWhatsApp, templateVariables, values } from "./render";

/**
 * Mail and WhatsApp (specialist agents S2). Every outbound message passes the same gates at send time: channel ready,
 * global emergency stop off, consent for the purpose on record, not suppressed, weekly marketing cap, quiet hours,
 * daily channel limit, and (for live providers) server switch + owner authorization. Simulation is the default.
 */
export type Ch = "email" | "whatsapp";
export type ChannelRow = { id: string; workspace_id: string; channel: Ch; provider: ProviderKind; display_name: string; from_email: string | null; reply_to: string | null; sending_domain: string | null; domain_verified_at: Date | null;
  postal_address: string | null; phone_display: string | null; phone_number_id: string | null; waba_id: string | null; credentials_ciphertext: string | null; webhook_secret_ciphertext: string | null; webhook_verify_token: string | null;
  daily_limit: number; weekly_marketing_cap: number; quiet_start: string; quiet_end: string; live_authorized_at: Date | null; status: string };
const appBase = () => env().APP_BASE_URL.replace(/\/$/, "");

// ---- channels & onboarding ------------------------------------------------------------------------
export const ChannelInput = z.object({
  channel: z.enum(["email", "whatsapp"]),
  provider: z.enum(["simulated", "resend", "postmark", "meta_cloud"]).default("simulated"),
  displayName: z.string().trim().min(1).max(80),
  fromEmail: z.string().trim().toLowerCase().email().optional(),
  replyTo: z.string().trim().toLowerCase().email().nullable().optional(),
  postalAddress: z.string().trim().min(8).max(300).optional(),
  phoneDisplay: z.string().trim().regex(/^\+[1-9][0-9]{6,14}$/).optional(),
  phoneNumberId: z.string().trim().regex(/^\d{5,30}$/).optional(),
  wabaId: z.string().trim().regex(/^\d{5,30}$/).optional(),
  apiKey: z.string().trim().min(8).max(500).optional(),
  webhookSecret: z.string().trim().min(8).max(500).optional(),
  dailyLimit: z.number().int().min(1).max(100000).default(500),
  weeklyMarketingCap: z.number().int().min(1).max(14).default(3),
}).strict();

export async function setupChannel(workspaceId: string, userId: string, raw: unknown) {
  const i = ChannelInput.parse(raw);
  if (i.channel === "email") {
    if (!["simulated", "resend", "postmark"].includes(i.provider)) throw new AppError("BAD_PROVIDER", "Email uses the simulator, Resend or Postmark", 422);
    if (!i.fromEmail) throw new AppError("FROM_REQUIRED", "Enter the sender address", 422);
    if (!i.postalAddress) throw new AppError("ADDRESS_REQUIRED", "Marketing email must show your postal address (anti-spam laws)", 422);
  } else {
    if (!["simulated", "meta_cloud"].includes(i.provider)) throw new AppError("BAD_PROVIDER", "WhatsApp uses the simulator or the WhatsApp Cloud API", 422);
    if (!i.phoneDisplay) throw new AppError("PHONE_REQUIRED", "Enter the business phone number", 422);
    if (i.provider === "meta_cloud" && (!i.phoneNumberId || !i.wabaId)) throw new AppError("IDS_REQUIRED", "Enter the phone number ID and WhatsApp Business Account ID from Meta", 422);
  }
  if (i.provider !== "simulated" && !i.apiKey) throw new AppError("KEY_REQUIRED", "Live providers need an API key or access token (stored encrypted)", 422);
  const r = await q1<{ id: string }>(`INSERT INTO messaging_channels(workspace_id, channel, provider, display_name, from_email, reply_to, sending_domain, postal_address, phone_display, phone_number_id, waba_id, daily_limit, weekly_marketing_cap, webhook_verify_token, status)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,'setup')
      ON CONFLICT (workspace_id, channel) DO UPDATE SET provider=EXCLUDED.provider, display_name=EXCLUDED.display_name, from_email=EXCLUDED.from_email, reply_to=EXCLUDED.reply_to,
        sending_domain=EXCLUDED.sending_domain, domain_verified_at=CASE WHEN messaging_channels.sending_domain=EXCLUDED.sending_domain AND messaging_channels.provider=EXCLUDED.provider THEN messaging_channels.domain_verified_at END,
        postal_address=EXCLUDED.postal_address, phone_display=EXCLUDED.phone_display, phone_number_id=EXCLUDED.phone_number_id, waba_id=EXCLUDED.waba_id, daily_limit=EXCLUDED.daily_limit,
        weekly_marketing_cap=EXCLUDED.weekly_marketing_cap, live_authorized_at=NULL, live_authorized_by=NULL, status=CASE WHEN messaging_channels.status='paused' THEN 'paused' ELSE 'setup' END, updated_at=now()
      RETURNING id`,
    [workspaceId, i.channel, i.provider, i.displayName, i.fromEmail ?? null, i.replyTo ?? null, i.fromEmail ? i.fromEmail.split("@")[1] : null, i.postalAddress ?? null, i.phoneDisplay ?? null, i.phoneNumberId ?? null, i.wabaId ?? null, i.dailyLimit, i.weeklyMarketingCap, randomToken(16)]);
  const id = r!.id;
  if (i.apiKey) { const e = encryptSecret(i.apiKey, `messaging_channel:${id}`); await q(`UPDATE messaging_channels SET credentials_ciphertext=$2, credentials_key_version=$3 WHERE id=$1`, [id, e.ciphertext, e.keyVersion]); }
  if (i.webhookSecret) { const e = encryptSecret(i.webhookSecret, `messaging_webhook:${id}`); await q(`UPDATE messaging_channels SET webhook_secret_ciphertext=$2 WHERE id=$1`, [id, e.ciphertext]); }
  await audit({ workspaceId, actor: `user:${userId}`, action: "messaging.channel_setup", entityType: "messaging_channel", entityId: id, metadata: { channel: i.channel, provider: i.provider } });
  return { id };
}

/** DNS records the owner adds for email authentication (SPF/DKIM/DMARC). Verification is simulated in simulation mode. */
export function dnsRecords(ch: Pick<ChannelRow, "provider" | "sending_domain">) {
  const d = ch.sending_domain ?? "example.com";
  const spf = ch.provider === "postmark" ? "include:spf.mtasv.net" : ch.provider === "resend" ? "include:amazonses.com" : "include:_spf.simulated.invalid";
  return [
    { type: "TXT", host: d, value: `v=spf1 ${spf} ~all`, purpose: "SPF: authorizes the provider to send for your domain" },
    { type: "TXT/CNAME", host: `<selector>._domainkey.${d}`, value: "Shown in your provider's dashboard after you add the domain there", purpose: "DKIM: signs your messages" },
    { type: "TXT", host: `_dmarc.${d}`, value: `v=DMARC1; p=none; rua=mailto:dmarc@${d}`, purpose: "DMARC: tells inboxes what to do with unauthenticated mail" },
  ];
}

export async function getChannel(workspaceId: string, channel: Ch) {
  return q1<ChannelRow>(`SELECT * FROM messaging_channels WHERE workspace_id=$1 AND channel=$2`, [workspaceId, channel]);
}

export async function channelAction(workspaceId: string, userId: string, channel: Ch, action: "verify" | "ready" | "pause" | "authorize_live") {
  const ch = await getChannel(workspaceId, channel);
  if (!ch) throw notFound("Channel");
  if (action === "verify") {
    if (ch.channel !== "email") throw new AppError("NOT_EMAIL", "Domain verification applies to email", 422);
    if (ch.provider !== "simulated") throw new AppError("VERIFY_AT_PROVIDER", "Verify the domain in your email provider's dashboard; live verification is not checked from here yet", 409);
    await q(`UPDATE messaging_channels SET domain_verified_at=now() WHERE id=$1`, [ch.id]);
  } else if (action === "ready") {
    if (ch.channel === "email" && !ch.domain_verified_at) throw new AppError("DOMAIN_UNVERIFIED", "Verify the sending domain first", 409);
    await q(`UPDATE messaging_channels SET status='ready', updated_at=now() WHERE id=$1`, [ch.id]);
  } else if (action === "pause") {
    await q(`UPDATE messaging_channels SET status='paused', updated_at=now() WHERE id=$1`, [ch.id]);
  } else {
    if (ch.provider === "simulated") throw new AppError("SIMULATED", "The simulator never sends; choose a live provider first", 409);
    if (!env().MESSAGING_LIVE_ENABLED) throw new AppError("LIVE_SENDING_DISABLED", "Live sending is disabled on this server", 409);
    await q(`UPDATE messaging_channels SET live_authorized_at=now(), live_authorized_by=$2 WHERE id=$1`, [ch.id, userId]);
  }
  await audit({ workspaceId, actor: `user:${userId}`, action: `messaging.channel_${action}`, entityType: "messaging_channel", entityId: ch.id });
}

// ---- templates ------------------------------------------------------------------------------------
export const TemplateInput = z.object({
  channel: z.enum(["email", "whatsapp"]), name: z.string().trim().toLowerCase().regex(/^[a-z0-9_]{2,60}$/, "Use lowercase letters, digits and underscores"),
  category: z.enum(["marketing", "utility"]), language: z.string().regex(/^[a-z]{2}(_[A-Z]{2})?$/).default("en"),
  subject: z.string().trim().max(150).optional(), body: z.string().trim().min(1).max(10000),
}).strict();

export async function saveTemplate(workspaceId: string, actor: string, raw: unknown) {
  const i = TemplateInput.parse(raw);
  if (i.channel === "email" && !i.subject) throw new AppError("SUBJECT_REQUIRED", "Email templates need a subject", 422);
  if (i.channel === "whatsapp" && i.body.length > 1024) throw new AppError("TOO_LONG", "WhatsApp template bodies are limited to 1024 characters", 422);
  const vars = templateVariables(i.body, i.subject ?? "");
  const r = await q1<{ id: string }>(`INSERT INTO message_templates(workspace_id, channel, name, category, language, subject, body, variables, status, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'draft',$9)
      ON CONFLICT (workspace_id, channel, name, language) DO UPDATE SET category=EXCLUDED.category, subject=EXCLUDED.subject, body=EXCLUDED.body, variables=EXCLUDED.variables, status='draft', review_note=NULL, updated_at=now() RETURNING id`,
    [workspaceId, i.channel, i.name, i.category, i.language, i.subject ?? null, i.body, vars, actor]);
  await audit({ workspaceId, actor, action: "messaging.template_save", entityType: "message_template", entityId: r!.id });
  return { id: r!.id, variables: vars };
}

/** Email: the owner approves. WhatsApp: submitted for review (simulated review in simulation mode; Meta reviews live templates). */
export async function reviewTemplate(workspaceId: string, userId: string, id: string) {
  const t = await q1<{ channel: Ch; category: string; body: string; variables: string[]; name: string; language: string }>(`SELECT channel, category, body, variables, name, language FROM message_templates WHERE workspace_id=$1 AND id=$2`, [workspaceId, id]);
  if (!t) throw notFound("Template");
  const ch = await getChannel(workspaceId, t.channel);
  if (t.channel === "whatsapp" && ch && ch.provider !== "simulated") return (await import("./meta")).submitTemplate(workspaceId, userId, id);
  const problems: string[] = [];
  if (t.channel === "whatsapp" && /(\d{1,3}%\s*off|act now|last chance)/i.test(t.body) && t.category === "utility") problems.push("Promotional wording in a utility template (WhatsApp would recategorise it as marketing)");
  if (/\{\{[^}]*\}\}\s*$/.test(t.body.trim()) && t.channel === "whatsapp") problems.push("WhatsApp templates may not end with a variable");
  const status = problems.length ? "rejected" : "approved";
  await q(`UPDATE message_templates SET status=$3, review_note=$4, review_simulated=$5, updated_at=now() WHERE workspace_id=$1 AND id=$2`,
    [workspaceId, id, status, problems.join("; ") || (t.channel === "whatsapp" ? "Simulated review passed (not reviewed by Meta)" : "Approved by the owner"), t.channel === "whatsapp"]);
  await audit({ workspaceId, actor: `user:${userId}`, action: `messaging.template_${status}`, entityType: "message_template", entityId: id });
  return { status, problems };
}

// ---- campaigns ------------------------------------------------------------------------------------
export async function createCampaign(workspaceId: string, actor: string, raw: unknown) {
  const i = z.object({ channel: z.enum(["email", "whatsapp"]), name: z.string().trim().min(1).max(120), templateId: z.string().uuid(), segmentId: z.string().uuid().nullable().default(null), subjectB: z.string().trim().min(1).max(150).nullable().default(null) }).strict().parse(raw);
  if (i.subjectB && i.channel !== "email") throw new AppError("EMAIL_ONLY", "Subject tests are for email only", 422);
  const t = await q1<{ channel: string; variables: string[] }>(`SELECT channel, variables FROM message_templates WHERE workspace_id=$1 AND id=$2`, [workspaceId, i.templateId]);
  if (!t || t.channel !== i.channel) throw notFound("Template for this channel");
  if (t.variables.some((v) => INVOICE_VARIABLES.includes(v))) throw new AppError("INVOICE_TEMPLATE", "This template is for invoices, so it cannot go to an audience", 422);
  if (i.segmentId && !(await q1(`SELECT 1 FROM segments WHERE workspace_id=$1 AND id=$2`, [workspaceId, i.segmentId]))) throw notFound("Segment");
  const r = await q1<{ id: string }>(`INSERT INTO message_campaigns(workspace_id, channel, name, template_id, segment_id, created_by, subject_b) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`, [workspaceId, i.channel, i.name, i.templateId, i.segmentId, actor, i.subjectB]);
  await audit({ workspaceId, actor, action: "messaging.campaign_create", entityType: "message_campaign", entityId: r!.id });
  return { id: r!.id };
}

async function audienceRules(workspaceId: string, channel: Ch, purpose: "marketing" | "service", segmentId: string | null): Promise<SegmentRulesT> {
  const seg = segmentId ? (await q1<{ rules: SegmentRulesT }>(`SELECT rules FROM segments WHERE workspace_id=$1 AND id=$2`, [workspaceId, segmentId]))?.rules ?? {} : {};
  return { ...seg, consent: { channel, purpose } }; // consent + suppression are always enforced, whatever the segment says
}
const purposeOf = (category: string) => (category === "marketing" ? "marketing" : "service") as "marketing" | "service";

export async function previewAudience(workspaceId: string, campaignId: string) {
  const c = await campaign(workspaceId, campaignId);
  const t = (await q1<{ category: string }>(`SELECT category FROM message_templates WHERE id=$1`, [c.template_id]))!;
  const eligible = await segmentContacts(workspaceId, await audienceRules(workspaceId, c.channel, purposeOf(t.category), c.segment_id));
  const total = c.segment_id ? (await segmentContacts(workspaceId, (await q1<{ rules: SegmentRulesT }>(`SELECT rules FROM segments WHERE id=$1`, [c.segment_id]))!.rules)).length : (await q1<{ n: number }>(`SELECT count(*)::int n FROM contacts WHERE workspace_id=$1`, [workspaceId]))!.n;
  return { eligible: eligible.length, excludedNoConsentOrSuppressed: Math.max(0, total - eligible.length) };
}

type CampaignRow = { id: string; workspace_id: string; channel: Ch; name: string; template_id: string; segment_id: string | null; status: string; scheduled_at: Date | null; approved_at: Date | null; subject_b: string | null };
async function campaign(workspaceId: string, id: string) {
  const c = await q1<CampaignRow>(`SELECT * FROM message_campaigns WHERE workspace_id=$1 AND id=$2`, [workspaceId, id]);
  if (!c) throw notFound("Campaign");
  return c;
}

/** Owner-only: approve and schedule. Requires a ready channel and an approved template. */
export async function approveCampaign(workspaceId: string, userId: string, id: string, at: Date) {
  const c = await campaign(workspaceId, id);
  await (await import("@/domain/plan-limits")).assertFeature(workspaceId, "bulk");
  if (!["draft", "paused"].includes(c.status)) throw new AppError("INVALID_STATE", `Campaign is ${c.status}`, 409);
  const ch = await getChannel(workspaceId, c.channel);
  if (!ch || ch.status !== "ready") throw new AppError("CHANNEL_NOT_READY", `Finish ${c.channel} setup first`, 409);
  const t = await q1<{ status: string }>(`SELECT status FROM message_templates WHERE id=$1`, [c.template_id]);
  if (t?.status !== "approved") throw new AppError("TEMPLATE_NOT_APPROVED", "The template is not approved", 409);
  await q(`UPDATE message_campaigns SET status='scheduled', scheduled_at=$3, approved_by=$4, approved_at=now() WHERE workspace_id=$1 AND id=$2`, [workspaceId, id, at, userId]);
  await audit({ workspaceId, actor: `user:${userId}`, action: "messaging.campaign_approve", entityType: "message_campaign", entityId: id, metadata: { at, provider: ch.provider } });
}
export async function campaignControl(workspaceId: string, userId: string, id: string, action: "pause" | "cancel") {
  const c = await campaign(workspaceId, id);
  if (["sent", "cancelled"].includes(c.status)) throw new AppError("INVALID_STATE", `Campaign is ${c.status}`, 409);
  await tx(async (k) => {
    await q(`UPDATE message_campaigns SET status=$3 WHERE id=$1 AND workspace_id=$2`, [id, workspaceId, action === "pause" ? "paused" : "cancelled"], k);
    await q(`UPDATE outbound_messages SET status='skipped', reason=$2 WHERE campaign_id=$1 AND status='queued'`, [id, action === "pause" ? "Campaign paused" : "Campaign cancelled"], k);
    await audit({ workspaceId, actor: `user:${userId}`, action: `messaging.campaign_${action}`, entityType: "message_campaign", entityId: id }, k);
  });
}

// ---- building and sending messages ----------------------------------------------------------------
function quietDelay(ch: ChannelRow, tz: string, at: Date): Date {
  const local = DateTime.fromJSDate(at, { zone: tz });
  const hm = local.toFormat("HH:mm"), qs = ch.quiet_start.slice(0, 5), qe = ch.quiet_end.slice(0, 5);
  const inQuiet = qs > qe ? hm >= qs || hm < qe : hm >= qs && hm < qe;
  if (!inQuiet) return at;
  const [h, m] = qe.split(":").map(Number) as [number, number];
  let next = local.set({ hour: h, minute: m, second: 0, millisecond: 0 });
  if (next <= local) next = next.plus({ days: 1 });
  return next.toJSDate();
}

/** Creates one queued message for a contact from a template (rendered now; checked again at send time). */
export async function queueMessage(c: PoolClient, ws: { id: string; name: string; timezone: string }, ch: ChannelRow, contact: { id: string; name: string | null; company: string | null; email: string | null; phone: string | null }, t: { id: string; category: string; subject: string | null; body: string; variables: string[] }, ref: { campaignId?: string; sequenceId?: string; threadId?: string; variant?: "A" | "B" }) {
  const purpose = purposeOf(t.category);
  const address = ch.channel === "email" ? contact.email : contact.phone;
  if (!address) return null;
  const token = randomToken(18).replace(/[^A-Za-z0-9_-]/g, "");
  const consent = (await consentState(contact.id, c)).find((x) => x.channel === ch.channel && x.purpose === purpose);
  const v = values(contact, ws.name);
  let subject: string | null = null, body: string, links: string[] = [];
  if (ch.channel === "email") {
    const r = renderEmail({ body: t.body, subject: t.subject ?? "", values: v, base: appBase(), token, marketing: purpose === "marketing", brand: ws.name, postalAddress: ch.postal_address, consentSource: consent?.source ?? null });
    subject = r.subject; body = r.text; links = r.links;
  } else body = renderWhatsApp(t.body, t.variables, v).text;
  const notBefore = quietDelay(ch, ws.timezone, new Date());
  const r = await q1<{ id: string }>(`INSERT INTO outbound_messages(workspace_id, channel, contact_id, campaign_id, sequence_id, template_id, thread_id, purpose, address, subject, body, status, provider, simulated, token, links, not_before, variant)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'queued',$12,$13,$14,$15,$16,$17) ON CONFLICT DO NOTHING RETURNING id`,
    [ws.id, ch.channel, contact.id, ref.campaignId ?? null, ref.sequenceId ?? null, t.id, ref.threadId ?? null, purpose, address, subject, body, ch.provider, ch.provider === "simulated", token, links, notBefore, ref.variant ?? null], c);
  return r?.id ?? null;
}

/** One service message with ready text, for invoices, orders and bookings. With a template, `params` fills it when it is sent. */
export async function queueDirect(c: PoolClient, ws: { id: string; timezone: string }, ch: ChannelRow, m: { contactId: string; address: string; subject: string | null; body: string; threadId: string | null; templateId: string | null; invoiceId: string | null; invoiceKind: "invoice" | "reminder" | "receipt" | "order_fitting" | "order_ready" | "order_out" | "order_waiting" | null; bookingId?: string; params: Record<string, string> }) {
  // The customer is waiting for an invoice or receipt; a reminder waits for the morning.
  const notBefore = m.invoiceKind === "reminder" ? quietDelay(ch, ws.timezone, new Date()) : new Date();
  return (await q1<{ id: string }>(`INSERT INTO outbound_messages(workspace_id, channel, contact_id, template_id, thread_id, purpose, address, subject, body, status, provider, simulated, token, not_before, invoice_id, invoice_kind, params, booking_id) VALUES ($1,$2,$3,$4,$5,'service',$6,$7,$8,'queued',$9,$10,$11,$12,$13,$14,$15,$16) RETURNING id`,
    [ws.id, ch.channel, m.contactId, m.templateId, m.threadId, m.address, m.subject, m.body, ch.provider, ch.provider === "simulated", randomToken(18).replace(/[^A-Za-z0-9_-]/g, ""), notBefore, m.invoiceId, m.invoiceKind, JSON.stringify(m.params), m.bookingId ?? null], c))!.id;
}

/** Worker: starts due campaigns (expands the consented audience into queued messages). */
export async function startDueCampaigns(at?: Date) {
  const now = at ?? (await q1<{ now: Date }>(`SELECT now() AS now`))!.now;
  const due = await q<CampaignRow>(`SELECT * FROM message_campaigns WHERE status='scheduled' AND scheduled_at <= $1 AND approved_at IS NOT NULL ORDER BY scheduled_at LIMIT 10`, [now]);
  let queued = 0;
  for (const camp of due) {
    await tx(async (c) => {
      const claimed = await q1(`UPDATE message_campaigns SET status='sending', started_at=now() WHERE id=$1 AND status='scheduled' RETURNING id`, [camp.id], c);
      if (!claimed) return;
      const ws = (await q1<{ id: string; name: string; timezone: string }>(`SELECT id, name, timezone FROM workspaces WHERE id=$1`, [camp.workspace_id], c))!;
      const ch = (await q1<ChannelRow>(`SELECT * FROM messaging_channels WHERE workspace_id=$1 AND channel=$2`, [camp.workspace_id, camp.channel], c))!;
      const t = (await q1<{ id: string; category: string; subject: string | null; body: string; variables: string[] }>(`SELECT id, category, subject, body, variables FROM message_templates WHERE id=$1`, [camp.template_id], c))!;
      const audience = await segmentContacts(camp.workspace_id, await audienceRules(camp.workspace_id, camp.channel, purposeOf(t.category), camp.segment_id), 20000, c);
      for (const contact of audience) {
        // The audience is sorted by score, so the split uses a hash of the contact, not its position.
        const variant = camp.subject_b ? (parseInt(sha256Hex(`${camp.id}:${contact.id}`).slice(0, 8), 16) % 2 ? "B" as const : "A" as const) : undefined;
        if (await queueMessage(c, ws, ch, contact, variant === "B" ? { ...t, subject: camp.subject_b } : t, { campaignId: camp.id, variant })) queued++;
      }
    });
  }
  return { started: due.length, queued };
}

async function secretOf(ch: ChannelRow) { return ch.credentials_ciphertext ? decryptSecret(ch.credentials_ciphertext, `messaging_channel:${ch.id}`) : null; }

type Due = { id: string; workspace_id: string; channel: Ch; contact_id: string | null; campaign_id: string | null; sequence_id: string | null; template_id: string | null; thread_id: string | null; purpose: "marketing" | "service"; address: string; subject: string | null; body: string; auto: boolean; token: string; invoice_id: string | null; invoice_kind: string | null; params: Record<string, string> | null; partner_message_id: string | null; seller_id: string | null; staff_id: string | null; booking_id: string | null; photo_asset_id: string | null; photo_for: string | null };
/** A reply that did not go out means the customer is still waiting. */
const stillWaiting = (c: PoolClient, m: Pick<Due, "thread_id" | "invoice_kind" | "booking_id" | "photo_for">) => (m.thread_id && !m.invoice_kind && !m.booking_id && !m.photo_for ? q(`UPDATE inbox_threads SET waiting_since=COALESCE(waiting_since, last_inbound_at), status='open', updated_at=now() WHERE id=$1`, [m.thread_id], c) : Promise.resolve([]));

type Claim = "skip" | "blocked" | "deferred" | { m: Due; go: () => Promise<{ providerMessageId: string; simulated: boolean }> };
async function claimMessage(c: PoolClient, id: string, now: Date): Promise<Claim> {
  const m = await q1<Due>(`SELECT * FROM outbound_messages WHERE id=$1 AND status='queued' FOR UPDATE SKIP LOCKED`, [id], c);
  if (!m) return "skip";
  const block = async (reason: string) => { await q(`UPDATE outbound_messages SET status='blocked', reason=$2 WHERE id=$1`, [id, reason], c); await q(`INSERT INTO message_events(message_id, type, simulated, data) VALUES ($1,'blocked',false,$2)`, [id, JSON.stringify({ reason })], c); await stillWaiting(c, m); return "blocked" as const; };
  const ch = await q1<ChannelRow>(`SELECT * FROM messaging_channels WHERE workspace_id=$1 AND channel=$2`, [m.workspace_id, m.channel], c);
  if (!ch || ch.status !== "ready") return block("Channel not ready or paused");
  if (m.campaign_id) { const camp = await q1<{ status: string }>(`SELECT status FROM message_campaigns WHERE id=$1`, [m.campaign_id], c); if (camp?.status !== "sending") return block(`Campaign ${camp?.status ?? "missing"}`); }
  if (!m.contact_id && !m.seller_id && !m.staff_id) return block("Contact erased");
  if (m.invoice_kind) { const { mayStillSend } = await import("@/payments/reminders"); const no = m.invoice_id ? await mayStillSend(c, { ...m, invoice_id: m.invoice_id }) : "The invoice was deleted"; if (no) return block(no); }
  if (m.booking_id) { const no = await (await import("@/sales/reminders")).mayStillRemind(c, m, now); if (no) return block(no); }
  let photo: { storage_key: string } | null = null;
  if (m.photo_for) {
    const before = (await q1<{ status: string }>(`SELECT status FROM outbound_messages WHERE id=$1`, [m.photo_for], c))?.status ?? "";
    if (["queued", "sending"].includes(before)) return "skip";
    if (!["sent", "delivered", "read"].includes(before)) return block("The message this photo belongs to did not go out");
    photo = await q1<{ storage_key: string }>(`SELECT storage_key FROM assets WHERE workspace_id=$1 AND id=$2 AND deleted_at IS NULL`, [m.workspace_id, m.photo_asset_id], c); if (!photo) return block("The photo was deleted");
  }
  if (m.auto) { const no = await (await import("./auto-reply")).mayStillAnswer(c, m, now); if (no) return block(no); }
  // A message to a business partner: a person approved exactly this text for this address, and it is checked again here.
  if (m.partner_message_id) { const no = await (await import("@/partners/service")).mayStillSendPartner(c, m.workspace_id, m.partner_message_id, m.address); if (no) return block(no); }
  // A message to a seller or staff member about their own money: a person asked for it with their decision, and it is checked again here.
  if (m.seller_id || m.staff_id) { const no = await (await import("@/payments/private-messages")).mayStillTell(c, m); if (no) return block(no); }
  // Replies inside an open conversation are service messages answering the person; everything else needs consent.
  const isReply = Boolean(m.thread_id) && m.purpose === "service";
  const gate = isReply || m.partner_message_id || m.seller_id || m.staff_id ? null : await canMessage(m.workspace_id, m.contact_id!, m.channel, m.purpose, c);
  if (gate && !gate.ok) return block(gate.reason);
  if (isReply && m.channel === "whatsapp") {
    const th = await q1<{ last_inbound_at: Date | null }>(`SELECT last_inbound_at FROM inbox_threads WHERE id=$1`, [m.thread_id], c);
    if (!th?.last_inbound_at || now.getTime() - th.last_inbound_at.getTime() > 24 * 3600_000) return block("Outside WhatsApp's 24-hour service window: use an approved template");
  }
  if (m.purpose === "marketing") {
    const wk = await q1<{ n: number }>(`SELECT count(*)::int n FROM outbound_messages WHERE contact_id=$1 AND channel=$2 AND purpose='marketing' AND status IN ('sent','delivered','read') AND sent_at > $3::timestamptz - interval '7 days'`, [m.contact_id, m.channel, now], c);
    if ((wk?.n ?? 0) >= ch.weekly_marketing_cap) return block(`Weekly marketing limit (${ch.weekly_marketing_cap}) reached for this contact`);
  }
  const today = await q1<{ n: number }>(`SELECT count(*)::int n FROM outbound_messages WHERE workspace_id=$1 AND channel=$2 AND sent_at > $3::timestamptz - interval '1 day'`, [m.workspace_id, m.channel, now], c);
  if ((today?.n ?? 0) >= ch.daily_limit) { await q(`UPDATE outbound_messages SET not_before=$2::timestamptz + interval '1 hour' WHERE id=$1`, [id, now], c); return "deferred" as const; }
  const ws = (await q1<{ id: string; name: string; timezone: string }>(`SELECT id, name, timezone FROM workspaces WHERE id=$1`, [m.workspace_id], c))!;
  const contact = (await q1<{ name: string | null; company: string | null }>(`SELECT name, company FROM contacts WHERE id=$1`, [m.contact_id], c)) ?? { name: null, company: null };
  const t = m.template_id ? await q1<{ name: string; language: string; category: string; subject: string | null; body: string; variables: string[] }>(`SELECT name, language, category, subject, body, variables FROM message_templates WHERE id=$1`, [m.template_id], c) : null;
  const live = ch.provider !== "simulated";
  if (live) try { assertLive(ch); } catch (e) { return block((e as Error).message); }
  let cost: number | null = null, category: Category | null = null, go: () => Promise<{ providerMessageId: string; simulated: boolean }>;
  const secret = await secretOf(ch);
  if (m.channel === "email") {
    const consent = (m.contact_id ? await consentState(m.contact_id, c) : []).find((x) => x.channel === "email" && x.purpose === m.purpose);
    const rendered = t ? renderEmail({ body: t.body, subject: t.subject ?? "", values: values(contact, ws.name), base: appBase(), token: m.token, marketing: m.purpose === "marketing", brand: ws.name, postalAddress: ch.postal_address, consentSource: consent?.source ?? null })
      : { subject: m.subject ?? "", text: m.body, html: `<p>${m.body.replace(/[&<>]/g, (x) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[x]!)}</p>`, headers: {} };
    go = () => sendEmail(ch, { to: m.address, fromName: ch.display_name, fromEmail: ch.from_email!, replyTo: ch.reply_to, subject: rendered.subject, text: rendered.text, html: rendered.html, headers: rendered.headers, tag: m.campaign_id ?? m.sequence_id ?? "reply" }, secret, m.purpose);
  } else {
    if (live) {
      category = t ? (t.category as Category) : "service";
      const p = await priceFor(c, ws, category, now);
      if ("block" in p) return block(p.block);
      cost = p.cost;
    }
    go = () => sendWhatsApp(ch, t ? { to: m.address, phoneNumberId: ch.phone_number_id ?? "simulated", template: { name: t.name, language: t.language, params: renderWhatsApp(t.body, t.variables, { ...values(contact, ws.name), ...m.params }).params } } : { to: m.address, phoneNumberId: ch.phone_number_id ?? "simulated", ...(photo ? { photo: { file: assetPath(photo.storage_key), caption: m.body } } : { text: m.body }) }, secret);
  }
  await q(`UPDATE outbound_messages SET status='sending', claimed_at=now(), sent_at=$2, simulated=$3, cost=$4, cost_category=$5 WHERE id=$1`, [id, now, !live, cost, category], c);
  return { m, go };
}
const unclear = (m: { workspace_id: string; address: string }) => notify({ workspaceId: m.workspace_id, severity: "warning", kind: "message_unclear", message: `A message to ${m.address} may or may not have arrived. Check with the customer before sending it again.`, entityType: "inbox" });

/**
 * Worker: sends due queued messages, re-checking every gate at send time. Three steps, so a message is never sent twice:
 * claim it (saved before anything leaves), send it, save the result. When the result is not known, the message is marked
 * "unclear" and a person decides. It is never sent again by itself.
 */
export async function dispatchQueue(at?: Date, batch = 50) {
  const now = at ?? (await q1<{ now: Date }>(`SELECT now() AS now`))!.now;
  for (const m of await q<{ workspace_id: string; address: string }>(`UPDATE outbound_messages SET status='unclear', reason='Torch stopped while sending. It may or may not have arrived.' WHERE status='sending' AND claimed_at < now() - interval '10 minutes' RETURNING workspace_id, address`)) await unclear(m);
  const stop = await q1<{ value: { stopped: boolean } }>(`SELECT value FROM system_settings WHERE key='global_stop'`);
  if (stop?.value.stopped) return { sent: 0, blocked: 0, held: "emergency stop" };
  let sent = 0, blocked = 0;
  const rows = await q<{ id: string }>(`SELECT id FROM outbound_messages WHERE status='queued' AND not_before <= $1 ORDER BY not_before LIMIT $2`, [now, batch]);
  for (const { id } of rows) {
    const claim = await tx((c) => claimMessage(c, id, now));
    if (typeof claim === "string") { if (claim === "blocked") blocked++; continue; }
    const { m, go } = claim;
    let r: { providerMessageId: string; simulated: boolean };
    try { r = await go(); } catch (e) {
      const code = e instanceof AppError ? e.code : "", why = String((e as Error).message).slice(0, 300);
      const never = ["LIVE_SENDING_DISABLED", "LIVE_NOT_AUTHORIZED", "PROVIDER_CREDENTIALS"].includes(code), refused = never || ["PROVIDER_REJECTED", "PROVIDER_AUTH", "BAD_PROVIDER"].includes(code);
      await tx(async (c) => {
        await q(`UPDATE outbound_messages SET status=$2, reason=$3, sent_at=CASE WHEN $4 THEN NULL ELSE sent_at END, cost=CASE WHEN $4 THEN NULL ELSE cost END WHERE id=$1`, [id, never ? "blocked" : refused ? "failed" : "unclear", refused ? why : `${why}. It may or may not have arrived.`, refused], c);
        if (never) await q(`INSERT INTO message_events(message_id, type, simulated, data) VALUES ($1,'blocked',false,$2)`, [id, JSON.stringify({ reason: why })], c);
        if (refused) await stillWaiting(c, m);
      });
      if (!refused) await unclear(m);
      if (never) blocked++;
      continue;
    }
    await tx(async (c) => {
      await q(`UPDATE outbound_messages SET status='sent', provider_message_id=$2, simulated=$3 WHERE id=$1`, [id, r.providerMessageId, r.simulated], c);
      await q(`INSERT INTO message_events(message_id, type, simulated) VALUES ($1,'sent',$2)`, [id, r.simulated], c);
      if (m.contact_id) await logInteraction(m.workspace_id, m.contact_id, m.channel === "email" ? "email_sent" : "wa_sent", `${r.simulated ? "[SIMULATED] " : ""}${m.channel === "email" ? `Email "${m.subject ?? ""}"` : "WhatsApp message"} sent`, { refType: "outbound_message", refId: id }, c);
      if (m.thread_id) await q(`INSERT INTO inbox_messages(thread_id, direction, body, author, outbound_id, simulated) VALUES ($1,'out',$2,'system',$3,$4)`, [m.thread_id, m.body.slice(0, 5000), id, r.simulated], c);
    });
    sent++;
  }
  await (await import("@/partners/service")).settleMessages();
  await q(`UPDATE message_campaigns SET status='sent', finished_at=now() WHERE status='sending' AND NOT EXISTS (SELECT 1 FROM outbound_messages o WHERE o.campaign_id=message_campaigns.id AND o.status='queued')`);
  return { sent, blocked };
}

/** Worker: simulated delivery outcomes for simulated sends older than 30 s (delivered / bounced / complaint / failed). */
export async function simulateOutcomes(now = new Date()) {
  const rows = await q<{ id: string; workspace_id: string; channel: Ch; address: string; contact_id: string | null }>(`SELECT id, workspace_id, channel, address, contact_id FROM outbound_messages WHERE simulated AND status='sent' AND sent_at < $1::timestamptz - interval '30 seconds' LIMIT 500`, [now]);
  for (const m of rows) {
    const o = simulatedOutcome(m.channel, m.address);
    await tx(async (c) => {
      await q(`UPDATE outbound_messages SET status=$2, reason=$3, delivered_at=CASE WHEN $2='delivered' THEN $4::timestamptz END WHERE id=$1`, [m.id, o.status, o.reason ?? null, now], c);
      await q(`INSERT INTO message_events(message_id, type, simulated, data) VALUES ($1,$2,true,$3)`, [m.id, o.status, JSON.stringify({ reason: o.reason ?? null })], c);
      await applyOutcome(c, m, o.status, true);
    });
  }
  return rows.length;
}

async function applyOutcome(c: PoolClient, m: { workspace_id: string; channel: Ch; address: string; contact_id: string | null }, status: string, simulated: boolean) {
  if (status === "bounced") await suppress(m.workspace_id, m.channel, m.address, "bounced", c);
  if (status === "complained") await suppress(m.workspace_id, m.channel, m.address, "complaint", c);
  if (m.contact_id && ["bounced", "complained"].includes(status)) await logInteraction(m.workspace_id, m.contact_id, status === "bounced" ? "email_bounce" : "complaint", `${simulated ? "[SIMULATED] " : ""}${status}`, {}, c);
  if (m.contact_id && status === "read") await logInteraction(m.workspace_id, m.contact_id, "wa_read", `${simulated ? "[SIMULATED] " : ""}WhatsApp message read`, {}, c);
}

/** Provider status webhooks (live) map onto the same states. */
export async function providerStatus(providerMessageId: string, status: "delivered" | "read" | "bounced" | "complained" | "failed", reason?: string) {
  return tx(async (c) => {
    const m = await q1<{ id: string; workspace_id: string; channel: Ch; address: string; contact_id: string | null; status: string }>(`SELECT id, workspace_id, channel, address, contact_id, status FROM outbound_messages WHERE provider_message_id=$1 FOR UPDATE`, [providerMessageId], c);
    if (!m) return false;
    const order = ["queued", "sent", "delivered", "read"];
    if (order.includes(status) && order.indexOf(status) <= order.indexOf(m.status)) return true; // never move backwards
    await q(`UPDATE outbound_messages SET status=$2, reason=COALESCE($3, reason), delivered_at=CASE WHEN $2='delivered' THEN now() ELSE delivered_at END, read_at=CASE WHEN $2='read' THEN now() ELSE read_at END WHERE id=$1`, [m.id, status, reason ?? null], c);
    await q(`INSERT INTO message_events(message_id, type, simulated, data) VALUES ($1,$2,false,$3)`, [m.id, status, JSON.stringify({ reason: reason ?? null })], c);
    await applyOutcome(c, m, status, false);
    return true;
  });
}

// ---- click tracking & unsubscribe ------------------------------------------------------------------
export async function recordClick(token: string, index: number): Promise<string | null> {
  const m = await q1<{ id: string; workspace_id: string; contact_id: string | null; links: string[]; simulated: boolean; first_click_at: Date | null }>(`SELECT id, workspace_id, contact_id, links, simulated, first_click_at FROM outbound_messages WHERE token=$1`, [token]);
  const url = m?.links[index];
  if (!m || !url) return null;
  await tx(async (c) => {
    await q(`UPDATE outbound_messages SET clicks=clicks+1, first_click_at=COALESCE(first_click_at, now()) WHERE id=$1`, [m.id], c);
    await q(`INSERT INTO message_events(message_id, type, simulated, data) VALUES ($1,'click',false,$2)`, [m.id, JSON.stringify({ index })], c);
    if (m.contact_id && !m.first_click_at) await logInteraction(m.workspace_id, m.contact_id, "email_click", "Clicked a link in an email", { refType: "outbound_message", refId: m.id }, c);
  });
  return url;
}

export async function unsubscribe(token: string) {
  return tx(async (c) => {
    const m = await q1<{ id: string; workspace_id: string; channel: Ch; contact_id: string | null; address: string; subject: string | null; unsubscribed_at: Date | null }>(`SELECT id, workspace_id, channel, contact_id, address, subject, unsubscribed_at FROM outbound_messages WHERE token=$1 FOR UPDATE`, [token], c);
    if (!m) return { ok: false as const };
    await suppress(m.workspace_id, m.channel, m.address, "unsubscribed", c);
    if (!m.unsubscribed_at) {
      await q(`UPDATE outbound_messages SET unsubscribed_at=now() WHERE id=$1`, [m.id], c);
      await q(`INSERT INTO message_events(message_id, type, simulated) VALUES ($1,'unsubscribe',false)`, [m.id], c);
      if (m.contact_id) {
        await recordConsent(m.workspace_id, "contact:self", m.contact_id, { channel: m.channel, purpose: "marketing", status: "withdrawn", source: "unsubscribe link", evidence: `Used the unsubscribe link in "${(m.subject ?? "a message").slice(0, 120)}"` }, c);
        await logInteraction(m.workspace_id, m.contact_id, "unsubscribed", "Unsubscribed", {}, c);
        await q(`UPDATE message_enrollments e SET status='stopped', stop_reason='unsubscribed' FROM message_sequences s WHERE s.id=e.sequence_id AND s.channel=$2 AND e.contact_id=$1 AND e.status='active'`, [m.contact_id, m.channel], c);
      }
      await q(`UPDATE outbound_messages SET status='skipped', reason='Recipient unsubscribed' WHERE contact_id=$1 AND channel=$2 AND purpose='marketing' AND status='queued'`, [m.contact_id, m.channel], c);
    }
    return { ok: true as const, brand: (await q1<{ name: string }>(`SELECT name FROM workspaces WHERE id=$1`, [m.workspace_id], c))!.name };
  });
}

// ---- analytics ------------------------------------------------------------------------------------
/** Subject tests are judged on clicks, not opens: mail apps load images by themselves, so open counts mislead. */
export const SUBJECT_MIN = 200;
export function judgeSubjects(a: string, b: string, arms: { variant: "A" | "B"; delivered: number; clicked: number }[], simulated: boolean) {
  const of = (v: "A" | "B") => arms.find((x) => x.variant === v) ?? { variant: v, delivered: 0, clicked: 0 };
  const A = of("A"), B = of("B"), p = twoProportionP(A.clicked, A.delivered, B.clicked, B.delivered);
  const verdict = simulated ? "Simulated delivery, so this says nothing about real readers." : Math.min(A.delivered, B.delivered) < SUBJECT_MIN ? `Needs ${SUBJECT_MIN} delivered per subject before judging.` : p !== null && p < 0.05 ? `Subject ${A.clicked / A.delivered > B.clicked / B.delivered ? "A" : "B"} got more clicks, and chance is an unlikely explanation.` : "No clear difference.";
  return { arms: [{ ...A, subject: a }, { ...B, subject: b }], verdict };
}

export async function campaignReport(workspaceId: string, id: string) {
  const c = await campaign(workspaceId, id);
  const s = await q1<{ total: number; queued: number; sent: number; delivered: number; read: number; bounced: number; complained: number; failed: number; blocked: number; clicked: number; unsubscribed: number; simulated: number }>(`SELECT count(*)::int total, count(*) FILTER (WHERE status='queued')::int queued, count(*) FILTER (WHERE status IN ('sent','delivered','read','bounced','complained'))::int sent,
      count(*) FILTER (WHERE status IN ('delivered','read'))::int delivered, count(*) FILTER (WHERE status='read')::int read, count(*) FILTER (WHERE status='bounced')::int bounced,
      count(*) FILTER (WHERE status='complained')::int complained, count(*) FILTER (WHERE status='failed')::int failed, count(*) FILTER (WHERE status IN ('blocked','skipped'))::int blocked,
      count(*) FILTER (WHERE clicks > 0)::int clicked, count(*) FILTER (WHERE unsubscribed_at IS NOT NULL)::int unsubscribed, count(*) FILTER (WHERE simulated)::int simulated FROM outbound_messages WHERE campaign_id=$1`, [id]);
  const reasons = await q<{ reason: string; n: number }>(`SELECT reason, count(*)::int n FROM outbound_messages WHERE campaign_id=$1 AND status IN ('blocked','skipped','failed') GROUP BY reason ORDER BY 2 DESC LIMIT 8`, [id]);
  const rate = (a: number, b: number) => (b ? Math.round((a / b) * 1000) / 10 : null);
  const arms = c.subject_b ? await q<{ variant: "A" | "B"; delivered: number; clicked: number }>(`SELECT variant, count(*) FILTER (WHERE status IN ('delivered','read'))::int delivered, count(*) FILTER (WHERE clicks > 0)::int clicked FROM outbound_messages WHERE campaign_id=$1 AND variant IS NOT NULL GROUP BY variant ORDER BY variant`, [id]) : [];
  return { subjectTest: c.subject_b ? judgeSubjects((await q1<{ subject: string | null }>(`SELECT subject FROM message_templates WHERE id=$1`, [c.template_id]))?.subject ?? "", c.subject_b, arms, s!.simulated > 0) : null, campaign: { id: c.id, name: c.name, channel: c.channel, status: c.status, scheduledAt: c.scheduled_at }, ...s!, deliveryRate: rate(s!.delivered, s!.sent), clickRate: rate(s!.clicked, s!.delivered), unsubscribeRate: rate(s!.unsubscribed, s!.delivered), blockedReasons: reasons,
    simulated: s!.simulated > 0, note: s!.simulated > 0 ? "SIMULATED: no message left this server. Delivery outcomes come from the simulator; clicks and unsubscribes are real actions taken in the simulated inbox." : "Live provider results." };
}

// ---- sequences ------------------------------------------------------------------------------------
export const SequenceInput = z.object({
  channel: z.enum(["email", "whatsapp"]), name: z.string().trim().min(1).max(120),
  trigger: z.enum(["signup", "tag_added", "became_customer", "inactive", "cart_abandoned"]), triggerValue: z.string().trim().max(40).nullable().default(null),
  steps: z.array(z.object({ delayHours: z.number().int().min(0).max(2160), templateId: z.string().uuid() }).strict()).min(1).max(10),
}).strict();

export async function saveSequence(workspaceId: string, actor: string, raw: unknown) {
  const i = SequenceInput.parse(raw);
  if (i.trigger === "tag_added" && !i.triggerValue) throw new AppError("TAG_REQUIRED", "Choose the tag that starts the sequence", 422);
  if (i.trigger === "inactive" && !/^\d{1,3}$/.test(i.triggerValue ?? "")) throw new AppError("DAYS_REQUIRED", "Give the number of inactive days", 422);
  const ts = await q<{ id: string; channel: string; variables: string[] }>(`SELECT id, channel, variables FROM message_templates WHERE workspace_id=$1 AND id = ANY($2::uuid[])`, [workspaceId, i.steps.map((s) => s.templateId)]);
  if (ts.length !== new Set(i.steps.map((s) => s.templateId)).size || ts.some((t) => t.channel !== i.channel)) throw notFound("Template for this channel");
  if (ts.some((t) => t.variables.some((v) => INVOICE_VARIABLES.includes(v)))) throw new AppError("INVOICE_TEMPLATE", "Templates for invoices cannot be used in a sequence", 422);
  return tx(async (c) => {
    const r = await q1<{ id: string }>(`INSERT INTO message_sequences(workspace_id, channel, name, trigger, trigger_value, created_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`, [workspaceId, i.channel, i.name, i.trigger, i.triggerValue, actor], c);
    for (const [k, s] of i.steps.entries()) await q(`INSERT INTO message_sequence_steps(sequence_id, position, delay_hours, template_id) VALUES ($1,$2,$3,$4)`, [r!.id, k + 1, s.delayHours, s.templateId], c);
    await audit({ workspaceId, actor, action: "messaging.sequence_save", entityType: "message_sequence", entityId: r!.id }, c);
    return { id: r!.id };
  });
}

/** Owner-only activation: all step templates must be approved and the channel ready. */
export async function setSequenceStatus(workspaceId: string, userId: string, id: string, status: "active" | "paused") {
  const s = await q1<{ channel: Ch }>(`SELECT channel FROM message_sequences WHERE workspace_id=$1 AND id=$2`, [workspaceId, id]);
  if (!s) throw notFound("Sequence");
  if (status === "active") {
    await (await import("@/domain/plan-limits")).assertFeature(workspaceId, "bulk");
    const ch = await getChannel(workspaceId, s.channel);
    if (!ch || ch.status !== "ready") throw new AppError("CHANNEL_NOT_READY", `Finish ${s.channel} setup first`, 409);
    if (await q1(`SELECT 1 FROM message_sequence_steps st JOIN message_templates t ON t.id=st.template_id WHERE st.sequence_id=$1 AND t.status <> 'approved'`, [id])) throw new AppError("TEMPLATE_NOT_APPROVED", "Every step's template must be approved", 409);
  }
  await q(`UPDATE message_sequences SET status=$3, approved_by=CASE WHEN $3='active' THEN $4::uuid ELSE approved_by END, approved_at=CASE WHEN $3='active' THEN now() ELSE approved_at END WHERE workspace_id=$1 AND id=$2`, [workspaceId, id, status, userId]);
  await audit({ workspaceId, actor: `user:${userId}`, action: `messaging.sequence_${status}`, entityType: "message_sequence", entityId: id });
}

/** Called from CRM events: enrols the contact in matching active sequences (once per sequence). */
export async function enrollFor(workspaceId: string, contactId: string, trigger: "signup" | "tag_added" | "became_customer" | "inactive" | "cart_abandoned", value?: string, c?: PoolClient) {
  const seqs = await q<{ id: string; delay: number }>(`SELECT s.id, st.delay_hours delay FROM message_sequences s JOIN message_sequence_steps st ON st.sequence_id=s.id AND st.position=1
      WHERE s.workspace_id=$1 AND s.status='active' AND s.trigger=$2 AND ($3::text IS NULL OR s.trigger_value=$3)`, [workspaceId, trigger, trigger === "tag_added" ? value ?? null : null], c);
  for (const s of seqs) await q(`INSERT INTO message_enrollments(sequence_id, contact_id, next_at) VALUES ($1,$2, now() + make_interval(hours => $3)) ON CONFLICT DO NOTHING`, [s.id, contactId, s.delay], c);
  return seqs.length;
}

/** Worker: due sequence steps become queued messages; enrolments stop when the person can no longer be messaged. */
export async function dispatchSequences(at?: Date) {
  // Database clock unless a time is given, so app/database clock skew never delays a due step.
  const now = at ?? (await q1<{ now: Date }>(`SELECT now() AS now`))!.now;
  const due = await q<{ sequence_id: string; contact_id: string; next_position: number }>(`SELECT e.sequence_id, e.contact_id, e.next_position FROM message_enrollments e JOIN message_sequences s ON s.id=e.sequence_id WHERE e.status='active' AND s.status='active' AND e.next_at <= $1 LIMIT 200`, [now]);
  let queued = 0;
  for (const e of due) {
    await tx(async (c) => {
      const s = (await q1<{ workspace_id: string; channel: Ch }>(`SELECT workspace_id, channel FROM message_sequences WHERE id=$1`, [e.sequence_id], c))!;
      const step = await q1<{ template_id: string }>(`SELECT template_id FROM message_sequence_steps WHERE sequence_id=$1 AND position=$2`, [e.sequence_id, e.next_position], c);
      if (!step) { await q(`UPDATE message_enrollments SET status='completed' WHERE sequence_id=$1 AND contact_id=$2`, [e.sequence_id, e.contact_id], c); return; }
      const t = (await q1<{ id: string; category: string; subject: string | null; body: string; variables: string[] }>(`SELECT id, category, subject, body, variables FROM message_templates WHERE id=$1`, [step.template_id], c))!;
      const gate = await canMessage(s.workspace_id, e.contact_id, s.channel, purposeOf(t.category), c);
      if (!gate.ok) { await q(`UPDATE message_enrollments SET status='stopped', stop_reason=$3 WHERE sequence_id=$1 AND contact_id=$2`, [e.sequence_id, e.contact_id, gate.reason], c); return; }
      const ws = (await q1<{ id: string; name: string; timezone: string }>(`SELECT id, name, timezone FROM workspaces WHERE id=$1`, [s.workspace_id], c))!;
      const ch = (await q1<ChannelRow>(`SELECT * FROM messaging_channels WHERE workspace_id=$1 AND channel=$2`, [s.workspace_id, s.channel], c))!;
      const contact = (await q1<{ id: string; name: string | null; company: string | null; email: string | null; phone: string | null }>(`SELECT id, name, company, email, phone FROM contacts WHERE id=$1`, [e.contact_id], c))!;
      if (await queueMessage(c, ws, ch, contact, t, { sequenceId: e.sequence_id })) queued++;
      const next = await q1<{ delay_hours: number }>(`SELECT delay_hours FROM message_sequence_steps WHERE sequence_id=$1 AND position=$2`, [e.sequence_id, e.next_position + 1], c);
      await q(`UPDATE message_enrollments SET next_position=next_position+1, next_at=$3::timestamptz + make_interval(hours => $4), status=CASE WHEN $5 THEN 'active' ELSE 'completed' END WHERE sequence_id=$1 AND contact_id=$2`,
        [e.sequence_id, e.contact_id, now, next?.delay_hours ?? 0, Boolean(next)], c);
    });
  }
  return { due: due.length, queued };
}

/** Daily: enrol contacts that became inactive for an active "inactive for N days" sequence. */
export async function enrollInactive() {
  const seqs = await q<{ id: string; workspace_id: string; days: number }>(`SELECT id, workspace_id, trigger_value::int days FROM message_sequences WHERE status='active' AND trigger='inactive'`);
  let n = 0;
  for (const s of seqs) {
    const r = await q(`INSERT INTO message_enrollments(sequence_id, contact_id, next_at) SELECT $1, c.id, now() FROM contacts c WHERE c.workspace_id=$2 AND COALESCE(c.last_activity_at, c.created_at) < now() - make_interval(days => $3) ON CONFLICT DO NOTHING RETURNING contact_id`, [s.id, s.workspace_id, s.days]);
    n += r.length;
  }
  return n;
}

export async function notifyHandover(workspaceId: string, message: string, c?: PoolClient) {
  await notify({ workspaceId, severity: "warning", kind: "support_handover", message, entityType: "inbox" }, c);
}
