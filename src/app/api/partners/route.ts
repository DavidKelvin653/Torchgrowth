import { z } from "zod";
import { authed, limit, wsOf } from "@/lib/api";
import { AppError } from "@/lib/errors";
import { planPartnerAgent, startPartnerWork } from "@/partners/agent";
import { checkOffer, connectInfarate, disconnectInfarate, offerPartner } from "@/partners/infarate";
import { acceptWording, addPartner, answerSuggestion, draftMessage, dropDraft, nextStep, pasteReply, readSite, recordTerm, removeFact, removePartner, saveAgreement, saveFact, saveResult, sendMessage, sentByHand, setStatus, settleUnclear, updatePartner } from "@/partners/service";

const id = z.string().uuid(), version = z.number().int();
export const POST = authed(async ({ req, user }) => {
  const ws = await wsOf(req, user); await limit(user, "partner op", 200, 3600);
  const { op, ...b } = ((await req.json().catch(() => null)) ?? {}) as Record<string, unknown>, me = `user:${user.id}`;
  switch (op) {
    case "add": { const r = await addPartner(ws.id, me, b.partner); if (r.created && (b.partner as { website?: string }).website) await readSite(ws.id, me, r.id).catch((e) => { if (!(e instanceof AppError)) throw e; }); return r; }
    case "read": { const r = await readSite(ws.id, me, id.parse(b.id), z.string().max(200).parse(b.path ?? "/")); if (!r.good) throw new AppError("NO_PAGE", `The website answered with ${r.status}${r.status === 200 ? ", but shows no text" : ""}`, 502); return { ok: true }; }
    case "update": return updatePartner(ws.id, user.id, id.parse(b.id), b.partner);
    case "remove": return removePartner(ws.id, user.id, id.parse(b.id));
    case "status": return setStatus(ws.id, user.id, id.parse(b.id), { status: b.status, basis: b.basis });
    case "suggestion": return answerSuggestion(ws.id, user.id, id.parse(b.id), z.boolean().parse(b.yes));
    case "next": return nextStep(ws.id, me, id.parse(b.id), String(b.step ?? ""), b.on ? String(b.on) : null);
    case "term": return recordTerm(ws.id, me, id.parse(b.id), b.term);
    case "agreement": return saveAgreement(ws.id, user.id, id.parse(b.id), b.agreement);
    case "draft": return draftMessage(ws.id, me, id.parse(b.id), b.message, b.messageId ? id.parse(b.messageId) : undefined);
    case "wording": return acceptWording(ws.id, user.id, id.parse(b.messageId), version.parse(b.version));
    case "send": return sendMessage(ws.id, user.id, b.message);
    case "by_hand": return sentByHand(ws.id, user.id, id.parse(b.messageId), version.parse(b.version));
    case "drop": return dropDraft(ws.id, user.id, id.parse(b.messageId));
    case "settle": return settleUnclear(ws.id, user.id, id.parse(b.messageId), z.boolean().parse(b.arrived));
    case "reply": return pasteReply(ws.id, user.id, id.parse(b.id), String(b.text ?? ""));
    case "result": return saveResult(ws.id, id.parse(b.id), b.result, "owner");
    case "fact": return saveFact(ws.id, user.id, b.fact, b.id ? id.parse(b.id) : undefined);
    case "fact.remove": return removeFact(ws.id, user.id, id.parse(b.id));
    case "agent": return planPartnerAgent(ws.id, user.id);
    case "agent.work": return startPartnerWork(ws.id, user.id, z.string().trim().min(10, "Say it in a sentence").max(1500).parse(b.wanted));
    case "infarate.connect": return connectInfarate(ws.id, user.id, b.connection);
    case "infarate.remove": return disconnectInfarate(ws.id, user.id);
    case "infarate.offer": return offerPartner(ws.id, user.id, b.offer);
    case "infarate.check": return checkOffer(ws.id, id.parse(b.id));
    default: throw new AppError("UNKNOWN_OP", "Unknown operation", 400);
  }
});
