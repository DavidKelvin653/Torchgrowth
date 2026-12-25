import { ZodError } from "zod";
import { q, q1 } from "./db";
import { AppError } from "./errors";
import { log } from "./log";

/** Runs an action once for each key. A repeat gets the first answer; one that cannot be judged is never repeated blindly. */
export async function once(userId: string, workspaceId: string, key: string, path: string, fn: () => Promise<unknown>): Promise<unknown> {
  const at = [userId, workspaceId, key];
  if (!(await q1(`INSERT INTO action_keys(user_id, workspace_id, id, path) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING RETURNING id`, [...at, path]))) {
    const was = await q1<{ path: string; state: string; answer: unknown; young: boolean }>(`SELECT path, state, answer, created_at > now() - interval '2 minutes' young FROM action_keys WHERE user_id=$1 AND workspace_id=$2 AND id=$3`, at);
    if (was?.path === path && was.state === "done") return was.answer ?? { ok: true };
    if (!was || (was.state === "running" && was.young)) throw new AppError("STILL_RUNNING", "Torch is still working on this. Wait a moment, then try again.", 409);
    throw new AppError("UNCLEAR", "Torch cannot tell whether this was done. Look at the record first, and repeat it only if it is missing.", 409);
  }
  let out: unknown;
  try { out = await fn(); } catch (e) {
    // A refusal did nothing, so it can be tried again. After any other failure the work may be half done.
    const refused = e instanceof AppError || e instanceof ZodError;
    await q(refused ? `DELETE FROM action_keys WHERE user_id=$1 AND workspace_id=$2 AND id=$3` : `UPDATE action_keys SET state='unclear' WHERE user_id=$1 AND workspace_id=$2 AND id=$3`, at).catch(() => undefined);
    throw e;
  }
  // The work is done, whatever happens to this note about it.
  await q(`UPDATE action_keys SET state='done', answer=$4 WHERE user_id=$1 AND workspace_id=$2 AND id=$3`, [...at, JSON.stringify(out ?? null)]).catch((e: Error) => log("error", "action key not closed", { path, err: e.message }));
  return out;
}
