import { z } from "zod";
import { authed, limit, wsOf } from "@/lib/api";
import { AppError, notFound } from "@/lib/errors";
import { studiosOn } from "@/domain/studios";
import { brief } from "@/rise/brief";
import { addReminder, answer, forgetRoutine, nextOnly, pauseRoutine, phoneIn, rangHere, routineRow, saveRoutine, testRing, useDevice as chooseDevice } from "@/rise/routine";
import { coachOp, opening, talk } from "@/rise/coach";
import { editEntry, evening, mineAsText, say } from "@/rise/say";
import { pushKeys } from "@/ops/push";

const Id = z.uuid();
/** TorchRise. Each person reaches only their own routine, reminders and notes. Nothing here sends to a customer, publishes or pays. A model answers only "talk", only after the person switched it on. */
export const POST = authed(async ({ req, user }) => {
  const ws = await wsOf(req, user); await limit(user, "rise", 600, 3600); if (!(await studiosOn())) throw notFound("Page");
  const { op, ...b } = ((await req.json().catch(() => null)) ?? {}) as Record<string, unknown>;
  switch (op) {
    case "brief": { const r = await routineRow(user.id); return brief(ws, user.id, r?.workspace_id === ws.id ? r.topics : undefined); }
    case "say": return say(ws, user.id, b);
    case "open": return opening(ws, user.id, z.enum(["morning", "checkin", "evening", "reminder"]).nullable().parse(b.kind ?? null));
    case "talk": return talk(ws, user.id, b);
    case "task.add": case "task.state": case "task.later": case "task.remove": case "coach.save": case "turns.forget": return coachOp(ws, user.id, op, b);
    case "evening": return evening(ws, user.id, b);
    case "save": return saveRoutine(ws, user.id, b);
    case "pause": case "resume": return pauseRoutine(user.id, op === "resume");
    case "forget": return forgetRoutine(user.id);
    case "mine": return { text: await mineAsText(user.id) };
    case "remind": { const r = await addReminder(ws, user.id, z.string().trim().min(1, "Write what to remind you of").max(300).parse(b.text), new Date(z.iso.datetime().parse(b.at))); return { at: r.at }; }
    case "snooze": case "dismiss": case "done": return answer(user.id, Id.parse(b.id), op);
    case "rang": return rangHere(user.id, Id.parse(b.id));
    case "skip": return nextOnly(user.id, Id.parse(b.id), null);
    case "shift": return nextOnly(user.id, Id.parse(b.id), z.union([z.literal(-30), z.literal(30)]).parse(b.minutes));
    case "zone": return phoneIn(user.id, String(b.zone));
    case "phone.key": return { key: (await pushKeys()).public };
    case "phone.use": return chooseDevice(user.id, b.device, String(b.label ?? ""));
    case "phone.test": await limit(user, "rise test", 10, 600); return testRing(user.id);
    case "note.save": return editEntry(ws, user.id, Id.parse(b.id), String(b.text ?? ""));
    case "note.remove": return editEntry(ws, user.id, Id.parse(b.id), null);
    default: throw new AppError("UNKNOWN_OP", "Unknown operation", 400);
  }
});
