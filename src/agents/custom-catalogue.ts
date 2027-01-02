import { TOOLS } from "./tools";
import "./tools-ops";
import { activeTools } from "./custom-tools";

/**
 * Tools a custom agent may be given. Never publish or spend tools; never tools that manage other agents, autonomy or
 * external agents. Sensitive tools stay sensitive (they create approval requests).
 */
const EXCLUDED = new Set(["autopublish_status", "pause_autonomous_publishing", "schedule_post", "bot_configure", "pause_campaign", "ads_pause", /* comes with the memory of the agent */ "agent_note"]);
export function allowedCustomTools(): string[] {
  return Object.values(TOOLS).filter((t) => t.permission !== "publish" && t.permission !== "spend" && !EXCLUDED.has(t.id)).map((t) => t.id).sort();
}
export function catalogue() {
  return allowedCustomTools().map((id) => { const t = TOOLS[id]!; return { id, title: t.title, description: t.description, permission: t.permission, sensitive: Boolean(t.sensitive) }; });
}
/** The same, plus the tools this brand added itself. */
export async function allowedFor(workspaceId: string) { return [...allowedCustomTools(), ...(await activeTools(workspaceId)).map((t) => t.id)]; }
export async function catalogueFor(workspaceId: string) {
  return [...catalogue(), ...(await activeTools(workspaceId)).map((t) => ({ id: t.id, title: t.title, description: t.description, permission: t.permission, sensitive: Boolean(t.sensitive) }))];
}
