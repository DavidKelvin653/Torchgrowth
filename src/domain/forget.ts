import { rm } from "node:fs/promises";
import path from "node:path";
import { q } from "@/lib/db";
import { env } from "@/lib/env";

/** Everything a customer left in places that are not theirs alone: sent messages, forms, notices, and what agents wrote about them. */
type Person = { id: string; name: string | null; email: string | null; phone: string | null };
/** Tables with free text, and the column that says which business it is. Money records are not here: they must stay as they were. */
const TEXT: [table: string, plain: string[], json: string[]][] = [
  ["messages", ["content"], ["tool_events", "contributions", "attachments"]], ["conversations", ["title", "summary"], []], ["notifications", ["message"], []],
  ["agent_tool_calls", ["error"], ["input", "result"]], ["agent_approvals", ["reason"], ["input", "result"]], ["missions", ["title", "objective", "outcome", "last_error"], []],
  ["mission_tasks", ["title", "instructions", "result", "error"], ["tool_events"]], ["mission_reports", ["outcome"], []], ["workflow_steps", ["title", "error"], ["input", "output"]],
  ["briefings", [], ["data"]], ["proposals", ["title", "discovered", "prepared", "why", "owner_note"], ["evidence", "action", "result"]], ["joint_ideas", ["body"], []], ["joint_cases", ["note"], []], ["listen_spent", ["note"], []], ["listen_tests", ["idea", "audience", "a", "b", "goal", "lesson"], []], ["path_events", ["detail"], []], ["ad_items", ["headline", "body"], []], ["ad_creatives", ["headline", "body"], ["look"]], ["listen_signals", ["title", "body"], []], ["listen_cards", ["title", "note", "person"], []], ["listen_drafts", ["body"], []], ["listen_decisions", ["why"], []], ["rise_tasks", ["text"], []], ["rise_turns", ["text"], []], ["rise_entries", ["text"], []], ["rise_occurrences", ["text"], []], ["path_steps", ["work", "blocker"], []], ["bot_findings", ["title", "detail"], ["data"]],
];
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** The ways one number is written: +234 803 555 0011, 0803-555-0011, 2348035550011. */
const phonePattern = (p: string) => { const d = p.replace(/\D/g, ""); return d.length < 8 ? null : `(\\+?${[...d.slice(0, -10)].join("[ .()-]*")}|0)?[ .()-]*${[...d.slice(-10)].join("[ .()-]*")}(?![0-9])`; };
/** Only a full name is looked for. "Ada" alone would also hit other people. */
export const patternsOf = (p: Omit<Person, "id">) => [p.email ? esc(p.email.trim()) : null, p.phone ? phonePattern(p.phone) : null, p.name && /\S{2,}\s+\S{2,}/.test(p.name.trim()) ? `(?<![[:alnum:]])${p.name.trim().split(/\s+/).map(esc).join("\\s+")}(?![[:alnum:]])` : null].filter((x): x is string => Boolean(x));

export async function forgetTraces(ws: string, p: Person) {
  // Their own rows. Counts and costs stay, the person and the words go.
  await q(`UPDATE outbound_messages SET address='', subject=NULL, body='', params=NULL, links='{}' WHERE workspace_id=$1 AND contact_id=$2`, [ws, p.id]);
  await q(`DELETE FROM site_submissions WHERE workspace_id=$1 AND contact_id=$2`, [ws, p.id]);
  if (p.email) await q(`DELETE FROM launch_signups WHERE workspace_id=$1 AND lower(email)=lower($2)`, [ws, p.email]);
  const all = patternsOf(p); if (!all.length) return 0;
  // Someone else of the same name is still a customer: then a name proves nothing, and only email and phone are looked for.
  const twin = p.name ? (await q(`SELECT 1 FROM contacts WHERE workspace_id=$1 AND id<>$2 AND lower(name)=lower($3) LIMIT 1`, [ws, p.id, p.name])).length > 0 : false, find = (twin ? patternsOf({ ...p, name: null }) : all).join("|"); if (!find) return 0;
  let n = 0;
  for (const [table, plain, json] of TEXT) {
    // In JSON a phone can stand as a bare number, so it becomes 0 there and stays valid. A failed conversion would roll back this one statement only.
    const set = [...plain.map((c) => `${c}=regexp_replace(${c}, $2, '[erased]', 'gi')`), ...json.map((c) => `${c}=regexp_replace(regexp_replace(${c}::text, '([:,\\[] ?)[0-9]*' || $3 || '(?=[,}\\]])', '\\10', 'g'), $2, '[erased]', 'gi')::jsonb`)];
    n += (await q(`UPDATE ${table} SET ${set.join(", ")} WHERE workspace_id=$1 AND (${[...plain, ...json.map((c) => `${c}::text`)].map((c) => `${c} ~* $2`).join(" OR ")})${json.length ? "" : " AND $3::text IS NOT NULL"} RETURNING 1`, [ws, find, p.phone ? p.phone.replace(/\D/g, "").slice(-10) : "x{9}"])).length;
  }
  return n;
}
/** All pictures and voice notes customers sent to a business that is being deleted. */
export const forgetInboxFiles = (ws: string) => (/^[0-9a-f-]{36}$/.test(ws) ? rm(path.join(path.resolve(env().ASSET_ROOT), "inbox", ws), { recursive: true, force: true }) : Promise.resolve());
