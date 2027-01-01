import { createHash } from "node:crypto";
import { DateTime } from "luxon";
import { audit } from "@/lib/audit";
import { q, q1 } from "@/lib/db";
import { AppError, notFound } from "@/lib/errors";
import { allSteps, type DefinitionT } from "@/workflows/definition";
import { segmentContacts } from "./customers";

/**
 * The owner's switch "Send birthday greetings without asking me". It is a standing yes for one workflow and the exact words the owner
 * saw. Anything else, also other words, other people, another hour, a second time on one day or an unusual number, waits for a yes.
 */
const TOOL = "mail_send_group", FROM = 9, UNTIL = 19;
/** Many lists hold 1 January for people whose birthday nobody knows. More than this on one day is looked at by a person. */
export const MOST = 100;
type Greeting = { name: string; subject: string; body: string; rules: { birthdayOn?: string } };

const hashOf = (agent: string, i: Greeting) => createHash("sha256").update(JSON.stringify([agent, i.name, i.subject, i.body])).digest("hex");
const onlyToday = (i: unknown): i is Greeting => { const g = i as Greeting | null; return Boolean(g?.rules && Object.keys(g.rules).length === 1 && g.rules.birthdayOn === "today" && typeof g.subject === "string" && typeof g.body === "string"); };
/** The greeting of a workflow, or why the switch does not fit it. null: the workflow has nothing to do with birthdays. */
export function greetingOf(d: DefinitionT): { subject: string; body: string; hash: string } | { why: string } | null {
  const sends = allSteps([...d.steps, ...d.onFail]).flatMap((s) => (s.kind === "tool" && s.tool === TOOL && (s.input as unknown as Greeting).rules?.birthdayOn === "today" ? [s] : [])); if (!sends.length) return null;
  const s = sends[0]!, i = s.input as unknown as Greeting;
  if (sends.length > 1 || !d.steps.includes(s)) return { why: "The switch needs one greeting that is a step of its own." };
  if (!onlyToday(i)) return { why: "The switch is for everyone with a birthday. This greeting picks its people in another way too." };
  if ([...`${i.name}${i.subject}${i.body}`.matchAll(/\{\{\s*([^}|]*?)\s*(\||\}\})/g)].some((m) => !["first_name", "name", "company", "brand"].includes(m[1]!))) return { why: "The words change each time, so each greeting needs your yes." };
  const h = d.trigger.kind === "schedule" ? Number(d.trigger.time.slice(0, 2)) : -1;
  if (h < FROM || h >= UNTIL) return { why: "The switch works for a greeting that starts by itself between 9:00 and 19:00." };
  return { subject: i.subject, body: i.body, hash: hashOf(s.agent ?? d.agent, i) };
}

export const birthdaySwitch = async (ws: string) => q1<{ workflow_id: string; words_hash: string }>(`SELECT workflow_id, words_hash FROM birthday_switch WHERE workspace_id=$1`, [ws]);

/** `hash` is what the owner had on the screen: other words in the meantime, and nothing is switched on. */
export async function setBirthdaySwitch(ws: { id: string; role: string }, userId: string, workflowId: string, on: boolean, hash: string) {
  if (ws.role !== "owner") throw new AppError("OWNER_ONLY", "Only the owner can change this switch", 403);
  const w = await q1<{ definition: DefinitionT }>(`SELECT v.definition FROM workflows w JOIN workflow_versions v ON v.workflow_id=w.id AND v.version=w.current_version WHERE w.workspace_id=$1 AND w.id=$2`, [ws.id, workflowId]); if (!w) throw notFound("Workflow");
  if (on) {
    const g = greetingOf(w.definition); if (!g || "why" in g) throw new AppError("NO_GREETING", g?.why ?? "This workflow sends no birthday greeting", 422);
    if (g.hash !== hash) throw new AppError("CHANGED", "The words were changed in the meantime. Read them again first", 409);
    await q(`INSERT INTO birthday_switch(workspace_id, workflow_id, words_hash, owner_id) VALUES ($1,$2,$3,$4) ON CONFLICT (workspace_id) DO UPDATE SET workflow_id=$2, words_hash=$3, owner_id=$4, created_at=now()`, [ws.id, workflowId, hash, userId]);
  } else await q(`DELETE FROM birthday_switch WHERE workspace_id=$1 AND workflow_id=$2`, [ws.id, workflowId]);
  await audit({ workspaceId: ws.id, actor: `user:${userId}`, action: on ? "birthday_switch.on" : "birthday_switch.off", entityType: "workflow", entityId: workflowId, metadata: on ? { hash } : {} });
  return { on };
}

/** Asked by the Guardian just before it would ask the owner. Returns the owner who said yes beforehand, or null: then the owner is asked. */
export async function standingYes(c: { workspaceId: string; workflowId?: string; agent: string; tz: string }, tool: string, asked: unknown, now = new Date()): Promise<string | null> {
  if (!c.workflowId || tool !== TOOL || !onlyToday(asked)) return null;
  const s = await q1<{ owner_id: string }>(`SELECT b.owner_id FROM birthday_switch b JOIN workflows w ON w.id=b.workflow_id AND w.workspace_id=b.workspace_id AND w.status='active' JOIN workspace_members m ON m.workspace_id=b.workspace_id AND m.user_id=b.owner_id AND m.role='owner'
    WHERE b.workspace_id=$1 AND b.workflow_id=$2 AND b.words_hash=$3`, [c.workspaceId, c.workflowId, hashOf(c.agent, asked)]); if (!s) return null;
  const local = DateTime.fromJSDate(now, { zone: c.tz }); if (local.hour < FROM || local.hour >= UNTIL) return null;
  if ((await segmentContacts(c.workspaceId, { birthdayOn: local.toFormat("MM-dd"), consent: { channel: "email", purpose: "marketing" } }, MOST + 1)).length > MOST) return null;
  // A greeting that a person approved today, or still has to, counts too.
  if (await q1(`SELECT 1 FROM agent_approvals WHERE workspace_id=$1 AND tool=$2 AND input->'rules'->>'birthdayOn'=$3 AND ((status='pending' AND expires_at > $4) OR (status IN ('approved','executed','failed') AND decided_at > $4::timestamptz - interval '36 hours'))`, [c.workspaceId, TOOL, local.toFormat("MM-dd"), now])) return null;
  return (await q1(`INSERT INTO birthday_switch_days(workspace_id, day) VALUES ($1,$2) ON CONFLICT DO NOTHING RETURNING day`, [c.workspaceId, local.toISODate()])) ? s.owner_id : null;
}
