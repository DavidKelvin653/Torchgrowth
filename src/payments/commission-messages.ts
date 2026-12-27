import type { PoolClient } from "pg";
import { randomToken } from "@/lib/crypto";
import { q, q1 } from "@/lib/db";
import { isSuppressed } from "@/domain/customers";
import type { ChannelRow } from "@/messaging/core";

/**
 * Messages to sellers about their commission. Fixed words, one per event, only when a manager ticked it with their decision, and only to
 * someone the owner says agreed. They never go into the shared inbox, because everyone reads that.
 */
export const COMMISSION_TEMPLATES = {
  approved: { name: "commission_approved", body: "Hello {{first_name|there}}, {{brand}} approved commission of {{amount}} for you." },
  paid: { name: "commission_paid", body: "Hello {{first_name|there}}, {{brand}} wrote down a commission payment of {{amount}} to you. If you did not receive it, please tell them." },
} as const;
export type Told = keyof typeof COMMISSION_TEMPLATES;
type To = { id: string; name: string; phone: string | null; email: string | null; may_message: boolean };
const recent = (c: PoolClient, ws: string, phone: string) => q1(`SELECT 1 FROM inbox_threads t JOIN contacts k ON k.id=t.contact_id WHERE t.workspace_id=$1 AND t.channel='whatsapp' AND k.phone=$2 AND t.last_inbound_at > now() - interval '24 hours'`, [ws, phone], c);

/** Queues it, or says in plain words why not. A message that cannot go never stops the decision. */
export async function tellSeller(c: PoolClient, ws: { id: string; name: string }, sellerId: string, kind: Told, amount: string, about: string): Promise<string> {
  const s = (await q1<To>(`SELECT id, name, phone, email, may_message FROM sellers WHERE workspace_id=$1 AND id=$2`, [ws.id, sellerId], c))!, no = (why: string) => `${s.name} was not told. ${why}`;
  if (!s.may_message) return no("They have not agreed to messages.");
  const params = { first_name: s.name.trim().split(/\s+/)[0]!, brand: ws.name, amount, about, kind }, body = COMMISSION_TEMPLATES[kind].body.replace(/\{\{([a-z_]+)(?:\|[^}]*)?\}\}/g, (_m, k: string) => String(params[k as "amount"] ?? ""));
  const channels = await q<ChannelRow>(`SELECT * FROM messaging_channels WHERE workspace_id=$1 AND status='ready'`, [ws.id], c), wa = channels.find((x) => x.channel === "whatsapp"), mail = channels.find((x) => x.channel === "email");
  const put = async (ch: ChannelRow, address: string, templateId: string | null) => {
    const r = await q1(`INSERT INTO outbound_messages(workspace_id, channel, seller_id, template_id, purpose, address, subject, body, status, provider, simulated, token, params) VALUES ($1,$2,$3,$4,'service',$5,$6,$7,'queued',$8,$9,$10,$11) ON CONFLICT DO NOTHING RETURNING id`, [ws.id, ch.channel, s.id, templateId, address, ch.channel === "email" ? `Commission from ${ws.name}` : null, body, ch.provider, ch.provider === "simulated", randomToken(18).replace(/[^A-Za-z0-9_-]/g, ""), JSON.stringify(params)], c);
    return r ? `${s.name} is told by ${ch.channel === "email" ? "email" : "WhatsApp"}${ch.provider === "simulated" ? " (simulated, nobody receives it)" : ""}.` : no("They were already told.");
  };
  if (wa && s.phone && !(await isSuppressed(ws.id, "whatsapp", s.phone, c))) {
    if (await recent(c, ws.id, s.phone)) return put(wa, s.phone, null);
    const t = await q1<{ id: string }>(`SELECT id FROM message_templates WHERE workspace_id=$1 AND channel='whatsapp' AND name=$2 AND category='utility' AND status='approved' ORDER BY updated_at DESC LIMIT 1`, [ws.id, COMMISSION_TEMPLATES[kind].name], c);
    if (t) return put(wa, s.phone, t.id);
  }
  if (mail && s.email && !(await isSuppressed(ws.id, "email", s.email, c))) return put(mail, s.email, null);
  return no(!wa && !mail ? "WhatsApp and email are not set up." : `${wa && s.phone ? `WhatsApp needs the approved template "${COMMISSION_TEMPLATES[kind].name}", or a message from them in the last 24 hours` : "There is no address for a channel that is set up"}.`);
}
/** Checked again at the moment it leaves. */
export async function mayStillTell(c: PoolClient, m: { workspace_id: string; seller_id: string | null; channel: "whatsapp" | "email"; address: string; template_id: string | null; params: Record<string, string> | null }): Promise<string | null> {
  const s = await q1<To>(`SELECT id, name, phone, email, may_message FROM sellers WHERE workspace_id=$1 AND id=$2`, [m.workspace_id, m.seller_id], c);
  if (!s?.may_message || (m.channel === "email" ? s.email : s.phone) !== m.address) return "The person no longer gets these messages at this address";
  if (await isSuppressed(m.workspace_id, m.channel, m.address, c)) return "They asked not to be contacted";
  const [what, id] = (m.params?.about ?? "").split(":");
  if (what === "paid" && !(await q1(`SELECT 1 FROM commission_payouts WHERE workspace_id=$1 AND id::text=$2 AND voided_at IS NULL`, [m.workspace_id, id], c))) return "The payment was taken out again";
  if (what === "approved" && !(await q1(`SELECT 1 FROM commission_entries WHERE workspace_id=$1 AND id::text=$2 AND status='approved'`, [m.workspace_id, id], c))) return "It is no longer approved";
  if (m.channel === "whatsapp" && !m.template_id && !(await recent(c, m.workspace_id, m.address))) return "Outside WhatsApp's 24-hour service window: use an approved template";
  return null;
}
