import { TOOLS } from "./tools";
import "./tools-ops";

/**
 * Tools a custom agent may be given. Never publish or spend tools; never tools that manage other agents, autonomy or
 * external agents. Sensitive tools stay sensitive (they create approval requests).
 */
const EXCLUDED = new Set(["autopublish_status", "pause_autonomous_publishing", "schedule_post", "bot_configure", "pause_campaign"]);
export function allowedCustomTools(): string[] {
  return Object.values(TOOLS).filter((t) => t.permission !== "publish" && t.permission !== "spend" && !EXCLUDED.has(t.id)).map((t) => t.id).sort();
}
export function catalogue() {
  return allowedCustomTools().map((id) => { const t = TOOLS[id]!; return { id, title: t.title, description: t.description, permission: t.permission, sensitive: Boolean(t.sensitive) }; });
}
