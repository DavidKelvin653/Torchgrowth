import { z } from "zod";
import { q, q1 } from "@/lib/db";
import { AppError } from "@/lib/errors";
import { catalogue } from "@/ai/gateway";
import { BOTS } from "@/domain/bots/registry";
import { BOT_KEYS } from "@/domain/bots/types";
import { TEMPLATES as COMMERCIAL_TEMPLATES } from "@/domain/commercial";
import { AGENTS, AGENT_KEYS, type AgentKey } from "./registry";

/**
 * @Mention Engine. Mentions are structured references ({ type, id }) chosen from an autocomplete, never parsed out of
 * free text. Every mention is re-resolved on the server inside the current brand when the message is sent; anything
 * missing, switched off, disconnected or belonging to another brand is refused, never silently activated.
 */
export const MENTION_TYPES = ["agent", "model", "bot", "brand", "platform", "campaign", "mission", "launch", "tool", "commercial", "product", "media"] as const;
export type MentionType = (typeof MENTION_TYPES)[number];
export const Mention = z.object({ type: z.enum(MENTION_TYPES), id: z.string().min(1).max(200) }).strict();
export type MentionRef = z.infer<typeof Mention>;
export type MentionItem = MentionRef & { label: string; sub: string; available: boolean; reason: string | null };
export const MENTION_LIMIT = 12;

const STUDIO_TOOLS: { id: string; label: string; sub: string; agent: AgentKey }[] = [
  ...Object.entries(COMMERCIAL_TEMPLATES).map(([id, label]) => ({ id: `commercial:${id}`, label: `Commercial: ${label}`, sub: "Commercial Studio template (Creative)", agent: "creative" as AgentKey })),
  { id: "commercial:render", label: "Commercial: render a video", sub: "Commercial Studio renderer (Creative)", agent: "creative" },
  { id: "graphic:render", label: "Branded graphic", sub: "Graphic renderer (Creative)", agent: "creative" },
  { id: "video:template", label: "Template video", sub: "15-second branded video (Creative)", agent: "creative" },
];

type Ctx = { workspaceId: string; userId: string };
const like = (s: string) => `%${s.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

/** "@Business.Finance" finds the agent that does that work in that studio. Only the name changes: which agent answers, and what it may do, is decided as always. */
const STUDIO_NAMES: [name: string, agent: AgentKey][] = [["Business.Commander", "commander"], ["Business.Finance", "commerce"], ["Business.Sales", "sales"], ["Business.Customers", "crm"], ["Business.Support", "support"], ["Business.Partnership", "affiliate"],
  ["Growth.Commander", "commander"], ["Growth.Scout", "scout"], ["Growth.Creative", "creative"], ["Growth.Tracker", "tracker"], ["Growth.Publisher", "publisher"], ["Growth.Partnership", "affiliate"]];

async function candidates(ctx: Ctx, query: string): Promise<MentionItem[]> {
  if (/^(growth|business)\./i.test(query.trim())) {
    const off = new Set((await q<{ agent: string }>(`SELECT agent FROM agent_settings WHERE workspace_id=$1 AND NOT enabled`, [ctx.workspaceId])).map((r) => r.agent));
    return STUDIO_NAMES.filter(([n]) => n.toLowerCase().startsWith(query.trim().toLowerCase())).map(([label, k]) => ({ type: "agent", id: k, label, sub: AGENTS[k].role, available: !off.has(k), reason: off.has(k) ? "Switched off in AI Engine" : null }));
  }
  const t = query.trim().toLowerCase();
  const m = (s: string) => !t || s.toLowerCase().includes(t);
  const L = like(t);
  const disabled = new Set((await q<{ agent: string }>(`SELECT agent FROM agent_settings WHERE workspace_id=$1 AND NOT enabled`, [ctx.workspaceId])).map((r) => r.agent));
  const out: MentionItem[] = AGENT_KEYS.filter((k) => m(AGENTS[k].name) || m(k)).map((k) => ({ type: "agent", id: k, label: AGENTS[k].name.replace(/^Torch /, ""), sub: AGENTS[k].role, available: !disabled.has(k), reason: disabled.has(k) ? "Switched off in AI Engine" : null }));
  const ext = await q<{ id: string; name: string; handle: string; description: string; status: string; ok: boolean }>(
    `SELECT id, name, handle, description, status, (approved_manifest_hash = manifest_hash) ok FROM external_agents WHERE workspace_id=$1 AND status <> 'rejected' AND (name ILIKE $2 OR handle ILIKE $2) ORDER BY name LIMIT 10`, [ctx.workspaceId, L]);
  out.push(...ext.map((x) => { const on = x.status === "active" && x.ok; return { type: "agent" as const, id: `ext:${x.id}`, label: x.name, sub: `External agent · ${x.description || x.handle}`, available: on,
    reason: on ? null : x.status === "pending_approval" ? "Waiting for your approval in Agent Connect" : x.status === "needs_review" ? "Changed since approval: review it in Agent Connect" : `External agent ${x.status.replace("_", " ")}` }; }));
  const custom = await q<{ id: string; name: string; handle: string; status: string; role: string; mentions: boolean }>(
    `SELECT a.id, a.name, a.handle, a.status, v.config->>'role' AS role, COALESCE((v.config->'collaboration'->>'mentions')::boolean, true) mentions FROM custom_agents a JOIN custom_agent_versions v ON v.agent_id=a.id AND v.version=a.current_version
     WHERE a.workspace_id=$1 AND a.status <> 'archived' AND (a.name ILIKE $2 OR a.handle ILIKE $2) ORDER BY a.name LIMIT 10`, [ctx.workspaceId, L]);
  out.push(...custom.map((x) => { const on = x.status === "active" && x.mentions; return { type: "agent" as const, id: `custom:${x.id}`, label: x.name, sub: `Custom agent @${x.handle} · ${x.role}`, available: on,
    reason: on ? null : x.status === "draft" ? "Draft: activate it in Agent Builder" : "Mentions are off for this agent (Agent Builder)" }; }));
  const models = await catalogue(ctx.workspaceId).catch(() => []);
  out.push(...models.filter((c) => m(c.label) || m(c.model)).map((c) => ({ type: "model" as const, id: c.ref, label: c.model, sub: `${c.provider.label} · ${c.tier}${c.builtin ? " · built-in" : ""}${c.vision ? " · images" : ""}`, available: c.available, reason: c.available ? null : "Failed its last availability check" })));
  const bots = await q<{ bot: string; enabled: boolean; last_status: string | null }>(`SELECT bot, enabled, last_status FROM bots WHERE workspace_id=$1`, [ctx.workspaceId]);
  out.push(...BOT_KEYS.filter((k) => m(BOTS[k].name) || m(k)).map((k) => { const b = bots.find((x) => x.bot === k); return { type: "bot" as const, id: k, label: BOTS[k].name, sub: `Tracking bot${b?.last_status ? ` · last run ${b.last_status}` : ""}`, available: Boolean(b?.enabled), reason: b?.enabled ? null : "Bot is off (Tracking Bots)" }; }));
  const brands = await q<{ id: string; name: string }>(`SELECT w.id, w.name FROM workspaces w JOIN workspace_members m ON m.workspace_id=w.id WHERE m.user_id=$1 AND m.role<>'staff' AND w.status='ACTIVE' AND w.name ILIKE $2 ORDER BY w.name LIMIT 8`, [ctx.userId, L]);
  out.push(...brands.map((b) => ({ type: "brand" as const, id: b.id, label: b.name, sub: b.id === ctx.workspaceId ? "Current brand" : "Another brand: switch to it to work on it", available: b.id === ctx.workspaceId, reason: b.id === ctx.workspaceId ? null : "Agents work inside the current brand only" })));
  const conns = await q<{ id: string; provider: string; display_name: string | null; status: string }>(`SELECT id, provider, display_name, status FROM social_connections WHERE workspace_id=$1 AND (provider ILIKE $2 OR COALESCE(display_name,'') ILIKE $2) LIMIT 8`, [ctx.workspaceId, L]);
  out.push(...conns.map((c) => ({ type: "platform" as const, id: c.id, label: `${c.display_name ?? c.provider}`, sub: `${c.provider} account · ${c.status.toLowerCase()}`, available: c.status === "ACTIVE", reason: c.status === "ACTIVE" ? null : `Account ${c.status.toLowerCase().replace(/_/g, " ")}` })));
  const camps = await q<{ id: string; name: string; status: string }>(`SELECT id, name, status FROM campaigns WHERE workspace_id=$1 AND name ILIKE $2 ORDER BY created_at DESC LIMIT 6`, [ctx.workspaceId, L]);
  out.push(...camps.map((c) => ({ type: "campaign" as const, id: c.id, label: c.name, sub: `Campaign · ${c.status.toLowerCase()}`, available: c.status !== "STOPPED", reason: c.status === "STOPPED" ? "Campaign stopped" : null })));
  const missions = await q<{ id: string; title: string; status: string }>(`SELECT id, title, status FROM missions WHERE workspace_id=$1 AND title ILIKE $2 ORDER BY updated_at DESC LIMIT 6`, [ctx.workspaceId, L]);
  out.push(...missions.map((x) => ({ type: "mission" as const, id: x.id, label: x.title, sub: `Mission · ${x.status}`, available: true, reason: null })));
  const launches = await q<{ id: string; name: string; status: string }>(`SELECT id, name, status FROM launches WHERE workspace_id=$1 AND name ILIKE $2 ORDER BY launch_at DESC LIMIT 6`, [ctx.workspaceId, L]);
  out.push(...launches.map((x) => ({ type: "launch" as const, id: x.id, label: x.name, sub: `Launch · ${x.status}`, available: x.status !== "archived", reason: x.status === "archived" ? "Launch archived" : null })));
  out.push(...STUDIO_TOOLS.filter((x) => m(x.label)).map((x) => ({ type: "tool" as const, id: x.id, label: x.label, sub: x.sub, available: !disabled.has(x.agent), reason: disabled.has(x.agent) ? "Creative is switched off" : null })));
  const projects = await q<{ id: string; name: string }>(`SELECT id, name FROM commercial_projects WHERE workspace_id=$1 AND name ILIKE $2 ORDER BY updated_at DESC LIMIT 6`, [ctx.workspaceId, L]);
  out.push(...projects.map((x) => ({ type: "commercial" as const, id: x.id, label: x.name, sub: "Commercial Studio project", available: true, reason: null })));
  const products = await q<{ id: string; name: string; status: string }>(`SELECT id, name, status FROM products WHERE workspace_id=$1 AND name ILIKE $2 ORDER BY name LIMIT 6`, [ctx.workspaceId, L]);
  out.push(...products.map((x) => ({ type: "product" as const, id: x.id, label: x.name, sub: "Product (approved facts)", available: x.status === "ACTIVE", reason: x.status === "ACTIVE" ? null : "Product archived" })));
  const media = await q<{ id: string; name: string; kind: string; ok: boolean }>(
    `SELECT id, COALESCE(original_name, kind) AS name, kind, (validation_status='VALID' AND rights_confirmed) ok FROM assets WHERE workspace_id=$1 AND deleted_at IS NULL AND COALESCE(original_name, kind) ILIKE $2 ORDER BY created_at DESC LIMIT 6`, [ctx.workspaceId, L]);
  out.push(...media.map((x) => ({ type: "media" as const, id: x.id, label: x.name, sub: `Media · ${x.kind.replace("_", " ")}`, available: x.ok, reason: x.ok ? null : "Not validated or rights not confirmed" })));
  return out;
}

/** Autocomplete: available items first, intelligent order (agents, models, then the rest), capped. */
export async function searchMentions(ctx: Ctx, query: string, limit = 24) {
  const items = await candidates(ctx, query.slice(0, 60));
  const rank = (i: MentionItem) => (i.available ? 0 : 100) + MENTION_TYPES.indexOf(i.type) + (query && i.label.toLowerCase().startsWith(query.toLowerCase()) ? -50 : 0);
  return items.sort((a, b) => rank(a) - rank(b)).slice(0, limit);
}

export type ResolvedMentions = { items: MentionItem[]; agents: AgentKey[]; externals: string[]; customs: string[]; modelRef: string | null; references: string };

/** Server-side resolution when a message is sent. Throws MENTION_UNAVAILABLE listing every refused mention. */
export async function resolveMentions(ctx: Ctx, refs: MentionRef[]): Promise<ResolvedMentions> {
  if (refs.length > MENTION_LIMIT) throw new AppError("TOO_MANY_MENTIONS", `Use at most ${MENTION_LIMIT} mentions in one message`, 422);
  const unique = [...new Map(refs.map((r) => [`${r.type}:${r.id}`, r])).values()];
  const all = await candidates(ctx, "");
  // Searches are capped per type, so look up anything not in the first page directly.
  const items: MentionItem[] = [];
  const problems: string[] = [];
  for (const r of unique) {
    let it = all.find((x) => x.type === r.type && x.id === r.id);
    if (!it && r.type === "agent" && r.id.startsWith("ext:") && /^ext:[0-9a-f-]{36}$/.test(r.id)) {
      const x = await q1<{ name: string; status: string; ok: boolean }>(`SELECT name, status, (approved_manifest_hash = manifest_hash) ok FROM external_agents WHERE workspace_id=$1 AND id=$2`, [ctx.workspaceId, r.id.slice(4)]);
      if (x) it = { ...r, label: x.name, sub: "External agent", available: x.status === "active" && x.ok, reason: x.status === "active" && x.ok ? null : "External agent not active" };
    }
    if (!it && r.type === "agent" && /^custom:[0-9a-f-]{36}$/.test(r.id)) {
      const x = await q1<{ name: string; status: string }>(`SELECT name, status FROM custom_agents WHERE workspace_id=$1 AND id=$2`, [ctx.workspaceId, r.id.slice(7)]);
      if (x) it = { ...r, label: x.name, sub: "Custom agent", available: x.status === "active", reason: x.status === "active" ? null : "Custom agent not active" };
    }
    if (!it && ["campaign", "mission", "launch", "commercial", "product", "media", "platform", "brand"].includes(r.type)) it = (await direct(ctx, r)) ?? undefined;
    if (!it) { problems.push(`@${r.type} not found in this brand`); continue; }
    if (!it.available) { problems.push(`@${it.label}: ${it.reason ?? "unavailable"}`); continue; }
    items.push(it);
  }
  if (problems.length) throw new AppError("MENTION_UNAVAILABLE", `Not available: ${problems.join("; ")}`, 422);
  const models = items.filter((i) => i.type === "model");
  if (models.length > 1) throw new AppError("ONE_MODEL", "Mention at most one model per message", 422);
  const agents = [...new Set(items.filter((i) => i.type === "agent" && !i.id.startsWith("ext:") && !i.id.startsWith("custom:")).map((i) => i.id as AgentKey))];
  const externals = [...new Set(items.filter((i) => i.type === "agent" && i.id.startsWith("ext:")).map((i) => i.id.slice(4)))];
  const customs = [...new Set(items.filter((i) => i.type === "agent" && i.id.startsWith("custom:")).map((i) => i.id.slice(7)))];
  const lines = items.filter((i) => !["agent", "model"].includes(i.type)).map((i) => `- ${i.type} "${i.label}" (id ${i.id}): ${i.sub}`);
  return { items, agents, externals, customs, modelRef: models[0]?.id ?? null,
    references: lines.length ? `Referenced by the owner with @mentions (exact items in this brand; use these ids with your tools, do not guess others):\n${lines.join("\n")}` : "" };
}

async function direct(ctx: Ctx, r: MentionRef): Promise<MentionItem | null> {
  if (!/^[0-9a-f-]{36}$/.test(r.id)) return null;
  const one = async (sql: string, f: (x: Record<string, unknown>) => MentionItem) => { const x = await q1<Record<string, unknown>>(sql, [ctx.workspaceId, r.id]); return x ? f(x) : null; };
  switch (r.type) {
    case "campaign": return one(`SELECT name, status FROM campaigns WHERE workspace_id=$1 AND id=$2`, (x) => ({ ...r, label: String(x.name), sub: `Campaign · ${String(x.status).toLowerCase()}`, available: x.status !== "STOPPED", reason: x.status === "STOPPED" ? "Campaign stopped" : null }));
    case "mission": return one(`SELECT title, status FROM missions WHERE workspace_id=$1 AND id=$2`, (x) => ({ ...r, label: String(x.title), sub: `Mission · ${x.status}`, available: true, reason: null }));
    case "launch": return one(`SELECT name, status FROM launches WHERE workspace_id=$1 AND id=$2`, (x) => ({ ...r, label: String(x.name), sub: `Launch · ${x.status}`, available: x.status !== "archived", reason: x.status === "archived" ? "Launch archived" : null }));
    case "commercial": return one(`SELECT name FROM commercial_projects WHERE workspace_id=$1 AND id=$2`, (x) => ({ ...r, label: String(x.name), sub: "Commercial Studio project", available: true, reason: null }));
    case "product": return one(`SELECT name, status FROM products WHERE workspace_id=$1 AND id=$2`, (x) => ({ ...r, label: String(x.name), sub: "Product (approved facts)", available: x.status === "ACTIVE", reason: x.status === "ACTIVE" ? null : "Product archived" }));
    case "media": return one(`SELECT COALESCE(original_name, kind) AS name, kind, (validation_status='VALID' AND rights_confirmed AND deleted_at IS NULL) ok FROM assets WHERE workspace_id=$1 AND id=$2`, (x) => ({ ...r, label: String(x.name), sub: `Media · ${x.kind}`, available: Boolean(x.ok), reason: x.ok ? null : "Not validated or rights not confirmed" }));
    case "platform": return one(`SELECT provider, display_name, status FROM social_connections WHERE workspace_id=$1 AND id=$2`, (x) => ({ ...r, label: String(x.display_name ?? x.provider), sub: `${x.provider} account`, available: x.status === "ACTIVE", reason: x.status === "ACTIVE" ? null : "Account not active" }));
    default: return null;
  }
}
