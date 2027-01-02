import { authed, limit, wsOf } from "@/lib/api";
import { AppError, notFound } from "@/lib/errors";
import { studiosOn } from "@/domain/studios";
import { AnswersInput, askAgain, change, choose, ChooseInput, keepCurrent, returnTo, saveAnswers, StepInput } from "@/path/path";

/** The guided start. Each person changes only their own; nothing here sends, publishes or asks a model. */
export const POST = authed(async ({ req, user }) => {
  const ws = await wsOf(req, user); await limit(user, "path", 300, 3600); if (!(await studiosOn())) throw notFound("Page");
  const { op, ...b } = ((await req.json().catch(() => null)) ?? {}) as Record<string, unknown>, w = { ws: ws.id, user: user.id, tz: ws.timezone };
  switch (op) {
    case "answers": return saveAnswers(w, AnswersInput.parse(b.answers));
    case "choose": return choose(w, ChooseInput.parse(b));
    case "again": return askAgain(w);
    case "keep": return keepCurrent(w);
    case "return": return returnTo(w, String(b.id).match(/^[0-9a-f-]{36}$/)?.[0] ?? "00000000-0000-0000-0000-000000000000");
    case "work": case "done": case "stuck": case "move": case "skip": case "reopen": case "edit": case "pause": case "resume": case "launch": case "review": return change(w, StepInput.parse({ op, ...b }));
    default: throw new AppError("UNKNOWN_OP", "Unknown operation", 400);
  }
});
