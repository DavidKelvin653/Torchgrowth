import { z } from "zod";
import { authed, limit, wsOf } from "@/lib/api";
import { AppError } from "@/lib/errors";
import { approveCampaign, campaignControl, campaignReport, channelAction, createCampaign, getChannel, previewAudience, reviewTemplate, saveSequence, saveTemplate, setSequenceStatus, setupChannel } from "@/messaging/core";
import { PAYROLL_TEMPLATES } from "@/payments/payroll";
import { COMMISSION_TEMPLATES } from "@/payments/commission-messages";
import { BOOKING_TEMPLATES } from "@/sales/reminders";
import { addInvoiceTemplates, ORDER_TEMPLATES, TEMPLATES } from "@/payments/reminders";
import { syncTemplates } from "@/messaging/meta";
import { saveInboxSettings } from "@/messaging/service";
import { createTicket, handover, receiveInbound, reply, setThreadStatus, updateTicket } from "@/messaging/inbox";

/** Owner operations for Mail, WhatsApp, the inbox and tickets. Every op is validated and audited in its domain function. */
export const POST = authed(async ({ req, user }) => {
  const ws = await wsOf(req, user);
  await limit(user, "messaging op", 600, 3600);
  const raw = ((await req.json().catch(() => null)) ?? {}) as Record<string, unknown>;
  const { op, ...b } = raw;
  const actor = `user:${user.id}`;
  const id = () => z.string().uuid().parse(b.id);
  switch (op) {
    case "channel.setup": return setupChannel(ws.id, user.id, b.channel_input);
    case "channel.action": await channelAction(ws.id, user.id, z.enum(["email", "whatsapp"]).parse(b.channel), z.enum(["verify", "ready", "pause", "authorize_live"]).parse(b.action)); return { ok: true };
    case "template.save": return saveTemplate(ws.id, actor, b.template);
    case "template.review": return reviewTemplate(ws.id, user.id, id());
    case "campaign.create": return createCampaign(ws.id, actor, b.campaign);
    case "campaign.preview": return previewAudience(ws.id, id());
    case "campaign.report": return campaignReport(ws.id, id());
    case "campaign.approve": await approveCampaign(ws.id, user.id, id(), b.at ? new Date(z.string().datetime({ offset: true }).parse(b.at)) : new Date()); return { ok: true };
    case "campaign.pause": case "campaign.cancel": await campaignControl(ws.id, user.id, id(), op === "campaign.pause" ? "pause" : "cancel"); return { ok: true };
    case "sequence.save": return saveSequence(ws.id, actor, b.sequence);
    case "sequence.status": await setSequenceStatus(ws.id, user.id, id(), z.enum(["active", "paused"]).parse(b.status)); return { ok: true };
    case "inbox.reply": return reply(ws.id, actor, id(), z.string().parse(b.body));
    case "inbox.handover": await handover(ws.id, actor, id(), z.string().trim().min(3).max(300).parse(b.reason)); return { ok: true };
    case "inbox.status": await setThreadStatus(ws.id, id(), z.enum(["open", "pending", "closed"]).parse(b.status), b.assignee ? z.string().regex(/^(owner|agent:support|user:[0-9a-f-]{36})$/).parse(b.assignee) : undefined); return { ok: true };
    case "inbox.settings": await saveInboxSettings(ws.id, user.id, b.settings); return { ok: true };
    case "template.invoices": return { added: await addInvoiceTemplates(ws.id, actor, { ...TEMPLATES, ...ORDER_TEMPLATES, ...BOOKING_TEMPLATES, ...COMMISSION_TEMPLATES, ...{ salary: PAYROLL_TEMPLATES.paid } }) };
    case "template.sync": return { changed: await syncTemplates(ws.id) };
    case "ticket.create": return createTicket(ws.id, actor, b.ticket);
    case "ticket.update": await updateTicket(ws.id, actor, id(), b.update); return { ok: true };
    case "simulate.inbound": {
      // Simulation only: stands in for a customer writing in. Refused once a live provider is configured.
      const channel = z.enum(["email", "whatsapp"]).parse(b.channel);
      const ch = await getChannel(ws.id, channel);
      if (!ch || ch.provider !== "simulated") throw new AppError("SIMULATION_ONLY", "Simulated messages are only for channels in simulation mode", 409);
      return receiveInbound(ws.id, channel, z.string().trim().min(3).max(254).parse(b.address), z.string().max(5000).parse(b.body), { simulated: true, name: typeof b.name === "string" ? b.name.slice(0, 120) : null });
    }
    default: throw new AppError("UNKNOWN_OP", "Unknown operation", 400);
  }
});
