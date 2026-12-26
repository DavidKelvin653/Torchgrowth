import { z } from "zod";
import { q, q1, tx } from "@/lib/db";
import { audit, notify } from "@/lib/audit";
import { AppError, notFound } from "@/lib/errors";
import { agentKey, getCustom, setStatus, updateCustom, type AgentConfigT } from "@/agents/custom";
import { allowedFor, catalogueFor } from "@/agents/custom-catalogue";
import { listTools } from "@/agents/custom-tools";
import { createPlanned, getPlan, needsFor, type Plan } from "@/agents/planner";
import { AGENTS, AGENT_KEYS, type AgentKey } from "@/agents/registry";
import { listTests, saveTest, startTests, type TestInputT } from "@/agents/tests";
import type { DefinitionT } from "@/workflows/definition";
import { check, getWorkflow, listWorkflows, NEW_AGENT, saveWorkflow, setWorkflowStatus, tryOut } from "@/workflows/service";
import { cleanAll, cleaner, fingerprint, FORMAT, lookTwice, ownRecord, readPackage, shareable, type PackageT, type Private, type Removed } from "./package";

/**
 * Sharing agents and workflows between businesses. A shared template is a copy without private data; the owner of this installation looks at
 * every version before others see it. Whoever adds one sees what it may do, agrees to exactly that content, and gets a draft that is off.
 * Nothing is sold: `access` exists for later, and a premium template cannot be added.
 */
export const CATEGORIES = { sales: "Sales", support: "Customer care", marketing: "Marketing", orders: "Orders and stock", money: "Money", research: "Research", partners: "Partners", other: "Other" } as const;
export type Category = keyof typeof CATEGORIES;
export const REASONS = { unsafe: "It does something unsafe", private_data: "It shows private information", misleading: "It does not do what it says", copied: "It was copied from someone", other: "Something else" } as const;
const CATEGORY = z.enum(Object.keys(CATEGORIES) as [Category, ...Category[]]);
export const Source = z.string().regex(/^(agent|workflow):[0-9a-f-]{36}$/);

// ---- sharing --------------------------------------------------------------------------------------------
async function privateOf(ws: string, text: string): Promise<Private> {
  const tokens = [...new Set((text.match(/\p{Lu}[\p{L}'-]{2,}/gu) ?? []).map((t) => t.toLowerCase()))].slice(0, 2000);
  const [brand, people, partners, sites, team, known] = await Promise.all([
    q1<{ name: string }>(`SELECT name FROM workspaces WHERE id=$1`, [ws]),
    // Only people whose name could stand in this text are looked up, so a long customer list costs nothing.
    q<{ name: string; company: string | null }>(`SELECT name, company FROM contacts WHERE workspace_id=$1 AND (string_to_array(lower(COALESCE(name,'')),' ') && $2::text[] OR lower(split_part(COALESCE(company,''),' ',1)) = ANY($2::text[])) LIMIT 2000`, [ws, tokens]),
    q<{ name: string; host: string | null; contact_name: string | null }>(`SELECT name, host, contact_name FROM partners WHERE workspace_id=$1`, [ws]),
    q<{ hostname: string }>(`SELECT hostname FROM site_domains WHERE workspace_id=$1`, [ws]),
    q<{ email: string }>(`SELECT u.email FROM users u JOIN workspace_members m ON m.user_id=u.id WHERE m.workspace_id=$1`, [ws]),
    q1<{ t: string | null }>(`SELECT concat_ws(E'\\n', (SELECT string_agg(statement, E'\\n') FROM business_dna WHERE workspace_id=$1), (SELECT string_agg(content, E'\\n') FROM agent_memories WHERE workspace_id=$1), (SELECT string_agg(content, E'\\n') FROM agent_notes WHERE workspace_id=$1), (SELECT string_agg(c.content, E'\\n') FROM knowledge_chunks c JOIN knowledge_docs d ON d.id=c.doc_id JOIN custom_agents a ON a.id=d.agent_id WHERE a.workspace_id=$1)) t`, [ws]),
  ]);
  const names = [...people.flatMap((p) => [p.name, p.company]), ...partners.flatMap((p) => [p.name, p.contact_name])].filter((n): n is string => Boolean(n && n.trim().length > 2)).map((n) => n.trim());
  // Also a first or last name alone, when the text writes it like a name.
  const parts = names.filter((n) => /^\p{L}+(\s\p{L}+){1,2}$/u.test(n)).flatMap((n) => n.split(/\s+/)).filter((w) => w.length > 3 && new RegExp(`(?<=[\\p{Ll},]\\s)${w}(?![\\p{L}])`, "u").test(text) && w[0] === w[0]!.toUpperCase());
  const longest = (l: string[]) => [...new Set(l)].sort((a, b) => b.length - a.length);
  return { business: brand && brand.name.trim().length > 2 ? [brand.name.trim()] : [], people: longest([...names, ...parts]), hosts: longest([...sites.map((s) => s.hostname), ...partners.flatMap((p) => (p.host ? [p.host] : [])), ...team.map((t) => t.email)]), known: known?.t ?? "" };
}
const slug = (s: string) => { const x = s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^[^a-z]+|-+$/g, "").slice(0, 28).replace(/-+$/, ""); return x.length > 1 && !(AGENT_KEYS as readonly string[]).includes(x) ? x : `agent-${x || "new"}`.slice(0, 28); };

export type Prepared = { pkg: PackageT; removed: Removed[]; leftOut: { name: string; why: string }[]; look: string[]; fingerprint: string; name: string };
/** The copy that others would get. Made again at every step, so nobody shares anything other than what they read. */
export async function prepare(ws: string, rawSource: unknown): Promise<Prepared> {
  const [kind, id] = Source.parse(rawSource).split(":") as ["agent" | "workflow", string], leftOut: Prepared["leftOut"] = [];
  const a = kind === "agent" ? await getCustom(ws, id) : null, all = await listWorkflows(ws), key = a ? agentKey(a.id) : null;
  let flows: { name: string; definition: DefinitionT }[] = a ? all.filter((w) => w.definition.agent === key) : [];
  let worker: AgentKey | null = null;
  if (kind === "workflow") {
    const w = await getWorkflow(ws, id), who = w.definition.agent;
    if (!(AGENT_KEYS as readonly string[]).includes(who)) throw new AppError("SHARE_THE_AGENT", "This workflow belongs to an agent of yours. Share the agent, then its workflows go with it", 409);
    worker = who as AgentKey; flows = [{ name: w.name, definition: w.definition }];
  }
  if (flows.length > 5) for (const w of flows.splice(5)) leftOut.push({ name: w.name, why: "A template holds five workflows at most" });
  const tests = a ? await listTests(ws, a.id) : [], own = (await listTools(ws)).filter((x) => a?.config.tools.includes(x.handle)).map((x) => ({ title: x.config.title, description: x.config.description }));
  const c = cleaner(await privateOf(ws, JSON.stringify([a?.name, a?.config, flows, tests, own]))), t = c.text;
  const agent = a && (() => { const name = (t(a.name) || "Agent").slice(0, 60); return { handle: slug(name), name: name.padEnd(2, "."), icon: a.icon, color: a.color, config: cleanAll(shareable(a.config), t) }; })();
  if (agent) {
    if (agent.config.instructions.length < 20 || agent.config.role.length < 5) throw new AppError("NOTHING_LEFT", "Without your private information, almost nothing is left of this agent's instructions. Write what it does in general words first", 422);
    for (const k of ["objectives", "measures"] as const) agent.config[k] = agent.config[k].filter((x) => x.length > 2);
    agent.config.keywords = agent.config.keywords.filter((k) => k.length > 1 && !k.includes("["));
  }
  const workflows: PackageT["workflows"] = [];
  for (const w of flows) {
    const def = JSON.parse(key ? JSON.stringify(w.definition).replaceAll(JSON.stringify(key), JSON.stringify(NEW_AGENT)) : JSON.stringify(w.definition)) as DefinitionT;
    if (ownRecord(def)) { c.removed.push({ kind: "record", was: w.name }); leftOut.push({ name: w.name, why: "It uses one of your own records or another agent of yours" }); continue; }
    const shared = { name: t(w.name).slice(0, 80).padEnd(2, "."), definition: cleanAll(def, t) };
    try { shared.definition = await check(ws, shared.definition, agent ? { name: agent.name, tools: agent.config.tools } : undefined); workflows.push(shared); }
    catch (e) { if (!(e instanceof AppError || e instanceof z.ZodError)) throw e; leftOut.push({ name: w.name, why: own.length ? "It needs a tool that you connected yourself" : "It does not work without your private information" }); }
  }
  const pkg = readPackage({ format: FORMAT, agent, worker, workflows, tests: tests.filter((x) => !x.checks.tool.startsWith("api_")).map((x): TestInputT => cleanAll({ name: x.name, message: x.message, checks: x.checks }, t)).filter((x) => x.name.length > 1 && x.message),
    services: own.map((x) => ({ title: t(x.title).padEnd(2, "."), about: t(x.description) })) });
  return { pkg, removed: c.removed, leftOut, look: lookTwice(pkg), fingerprint: fingerprint(pkg), name: agent?.name ?? workflows[0]!.name };
}

const Share = z.object({ source: Source, fingerprint: z.string().length(64), title: z.string().trim().min(3).max(80), summary: z.string().trim().min(10, "Say in a sentence what it does").max(400), author: z.string().trim().min(2).max(60), category: CATEGORY, changes: z.string().trim().max(400).default(""), confirmed: z.literal(true, "Confirm that you read it") }).strict();
type Who = { id: string; role: string };
export async function share(ws: string, user: Who, raw: unknown) {
  const b = Share.parse(raw), p = await prepare(ws, b.source), boss = user.role === "owner";
  if (p.fingerprint !== b.fingerprint) throw new AppError("CHANGED_SINCE", "It changed after you opened this page. Look at it again", 409);
  // The author's public name may be the business name. Title, summary and what changed may not tell more than that.
  const c = cleaner(await privateOf(ws, [b.title, b.summary, b.changes].join(" \n "))); for (const s of [b.title, b.summary, b.changes, b.author]) if (s !== b.author) c.text(s); else if (/@|https?:/i.test(s)) c.removed.push({ kind: "email", was: s });
  const bad = c.removed.filter((r) => r.kind !== "business"); if (bad.length) throw new AppError("PRIVATE_DATA", `Take this out first: ${[...new Set(bad.map((r) => r.was))].slice(0, 5).join(", ")}`, 422);
  if (!boss && /\btorch\b/i.test(b.author)) throw new AppError("NAME_TAKEN", "Only Torch may use that name. Use the name of your business", 422);
  const r = await tx(async (cl) => {
    await q1(`SELECT 1 FROM workspaces WHERE id=$1 FOR UPDATE`, [ws], cl);
    const had = await q1<{ id: string; status: string }>(`SELECT id, status FROM templates WHERE workspace_id=$1 AND source=$2`, [ws, b.source], cl);
    if (had?.status === "blocked") throw new AppError("BLOCKED", "This template was blocked. Ask the owner of this Torch", 409);
    if (!had && (await q1<{ n: number }>(`SELECT count(*)::int n FROM templates WHERE workspace_id=$1`, [ws], cl))!.n >= 30) throw new AppError("TOO_MANY", "At most 30 templates", 409);
    const id = had?.id ?? (await q1<{ id: string }>(`INSERT INTO templates(workspace_id, source, author, category) VALUES ($1,$2,$3,$4) RETURNING id`, [ws, b.source, b.author, b.category], cl))!.id;
    await q(`UPDATE templates SET author=$2, category=$3, updated_at=now() WHERE id=$1`, [id, b.author, b.category], cl);
    const same = await q1<{ version: number }>(`SELECT version FROM template_versions v JOIN templates t ON t.id=v.template_id WHERE t.id=$1 AND t.status='live' AND v.version=t.current_version AND v.fingerprint=$2 AND v.title=$3 AND v.summary=$4`, [id, p.fingerprint, b.title, b.summary], cl);
    if (same) throw new AppError("NOTHING_NEW", "This is the version that others already have", 409);
    await q(`UPDATE template_versions SET status='replaced' WHERE template_id=$1 AND status='waiting'`, [id], cl);
    const v = (await q1<{ id: string; version: number }>(`INSERT INTO template_versions(template_id, workspace_id, version, title, summary, changes, package, fingerprint) SELECT $1,$2,COALESCE(max(version),0)+1,$3,$4,$5,$6,$7 FROM template_versions WHERE template_id=$1 RETURNING id, version`, [id, ws, b.title, b.summary, b.changes, JSON.stringify(p.pkg), p.fingerprint], cl))!;
    await audit({ workspaceId: ws, actor: `user:${user.id}`, action: "template.shared", entityType: "template", entityId: id, metadata: { version: v.version, removed: p.removed.length } }, cl);
    return { id, versionId: v.id };
  });
  // The person who reviews has just read exactly this.
  if (boss) { await review(user, { versionId: r.versionId, fingerprint: p.fingerprint, ok: true, reason: "" }); return { id: r.id, live: true }; }
  return { id: r.id, live: false };
}
export async function withdraw(ws: string, userId: string, id: string) {
  const r = await q1(`UPDATE templates SET status='withdrawn', updated_at=now() WHERE id=$1 AND workspace_id=$2 AND status IN ('new','live') RETURNING id`, [id, ws]); if (!r) throw notFound("Template");
  await q(`UPDATE template_versions SET status='replaced' WHERE template_id=$1 AND status='waiting'`, [id]); await audit({ workspaceId: ws, actor: `user:${userId}`, action: "template.withdrawn", entityType: "template", entityId: id }); return { ok: true };
}

// ---- review, only for the owner of this installation -------------------------------------------------------
const boss = (u: Who) => { if (u.role !== "owner") throw new AppError("FORBIDDEN_ROLE", "Only the owner of this installation can do this", 403); };
export async function review(user: Who, raw: unknown) {
  boss(user); const b = z.object({ versionId: z.string().uuid(), fingerprint: z.string().length(64), ok: z.boolean(), reason: z.string().trim().max(500).default("") }).strict().parse(raw);
  if (!b.ok && b.reason.length < 5) throw new AppError("REASON", "Say why, so the author can change it", 422);
  return tx(async (c) => {
    const v = await q1<{ template_id: string; workspace_id: string; version: number; title: string; package: unknown; status: string }>(`SELECT v.template_id, v.workspace_id, v.version, v.title, v.package, t.status FROM template_versions v JOIN templates t ON t.id=v.template_id WHERE v.id=$1 AND v.status='waiting' AND v.fingerprint=$2 FOR UPDATE OF v, t`, [b.versionId, b.fingerprint], c);
    if (!v) throw new AppError("NOT_WAITING", "This version is not waiting any more. Open the list again", 409); if (v.status === "blocked") throw new AppError("BLOCKED", "This template is blocked", 409);
    if (fingerprint(v.package) !== b.fingerprint) throw new AppError("CHANGED_SINCE", "The stored template is not the one you read", 409);
    await q(`UPDATE template_versions SET status=$2, reason=$3, decided_by=$4, decided_at=now() WHERE id=$1`, [b.versionId, b.ok ? "approved" : "refused", b.reason || null, user.id], c);
    if (b.ok) await q(`UPDATE templates SET status='live', current_version=$2, updated_at=now() WHERE id=$1`, [v.template_id, v.version], c);
    await notify({ workspaceId: v.workspace_id, severity: b.ok ? "success" : "warning", kind: "template_review", message: b.ok ? `Other businesses can now add your template "${v.title}".` : `Your template "${v.title}" was not accepted: ${b.reason}`, entityType: "template", entityId: v.template_id }, c);
    if (b.ok) for (const i of await q<{ workspace_id: string; title: string }>(`SELECT DISTINCT workspace_id, title FROM template_installs WHERE template_id=$1 AND version < $2`, [v.template_id, v.version], c)) await notify({ workspaceId: i.workspace_id, severity: "info", kind: "template_update", message: `There is a new version of "${i.title}". Nothing changes until you look at it.`, entityType: "template", entityId: v.template_id }, c);
    await audit({ workspaceId: v.workspace_id, actor: `user:${user.id}`, action: b.ok ? "template.approved" : "template.refused", entityType: "template", entityId: v.template_id, metadata: { version: v.version } }, c); return { ok: true };
  });
}
/** Takes a template away from everybody. With `stopCopies`, what others made from it is switched off too, for something dangerous. */
export async function block(user: Who, raw: unknown) {
  boss(user); const b = z.object({ id: z.string().uuid(), reason: z.string().trim().min(5, "Say why").max(500), stopCopies: z.boolean().default(false) }).strict().parse(raw);
  const t = await q1<{ workspace_id: string }>(`UPDATE templates SET status='blocked', blocked_why=$2, updated_at=now() WHERE id=$1 AND status <> 'blocked' RETURNING workspace_id`, [b.id, b.reason]); if (!t) throw notFound("Template");
  await q(`UPDATE template_versions SET status='replaced' WHERE template_id=$1 AND status='waiting'`, [b.id]); await q(`UPDATE template_reports SET status='closed' WHERE template_id=$1`, [b.id]);
  await audit({ workspaceId: t.workspace_id, actor: `user:${user.id}`, action: "template.blocked", entityType: "template", entityId: b.id, metadata: { stopCopies: b.stopCopies } });
  await notify({ workspaceId: t.workspace_id, severity: "danger", kind: "template_blocked", message: `Your template was blocked: ${b.reason}`, entityType: "template", entityId: b.id });
  let stopped = 0;
  for (const i of await q<{ workspace_id: string; title: string; agent_id: string | null; workflows: Record<string, string> }>(`SELECT workspace_id, title, agent_id, workflows FROM template_installs WHERE template_id=$1`, [b.id])) {
    if (b.stopCopies) {
      if (i.agent_id && (await getCustom(i.workspace_id, i.agent_id).catch(() => null))?.status === "active") { await setStatus(i.workspace_id, user.id, i.agent_id, "draft"); stopped++; }
      for (const w of Object.values(i.workflows)) if ((await getWorkflow(i.workspace_id, w).catch(() => null))?.status === "active") { await setWorkflowStatus(i.workspace_id, user.id, "UTC", w, "off"); stopped++; }
    }
    await notify({ workspaceId: i.workspace_id, severity: "danger", kind: "template_blocked", message: `The template "${i.title}" that you added was blocked: ${b.reason}. ${b.stopCopies ? "What you made from it was switched off." : "Look at what you made from it."}`, entityType: "template", entityId: b.id });
  }
  return { ok: true, stopped };
}
export async function closeReports(user: Who, id: string) { boss(user); const n = (await q(`UPDATE template_reports SET status='closed' WHERE template_id=$1 AND status='open' RETURNING id`, [id])).length; await audit({ actor: `user:${user.id}`, action: "template.reports_closed", entityType: "template", entityId: id, metadata: { n } }); return { ok: true }; }
export type Waiting = { id: string; template_id: string; version: number; title: string; summary: string; changes: string; author: string; brand: string; category: Category; package: unknown; fingerprint: string; created_at: Date };
export async function reviewList(user: Who) {
  boss(user);
  const waiting = await q<Waiting>(`SELECT v.id, v.template_id, v.version, v.title, v.summary, v.changes, t.author, w.name brand, t.category, v.package, v.fingerprint, v.created_at FROM template_versions v JOIN templates t ON t.id=v.template_id JOIN workspaces w ON w.id=t.workspace_id WHERE v.status='waiting' ORDER BY v.created_at LIMIT 50`);
  const reports = await q<{ id: string; title: string; author: string; status: string; reports: { reason: keyof typeof REASONS; details: string; version: number }[] }>(`SELECT t.id, v.title, t.author, t.status, json_agg(json_build_object('reason', r.reason, 'details', r.details, 'version', r.version) ORDER BY r.created_at) reports FROM template_reports r JOIN templates t ON t.id=r.template_id JOIN template_versions v ON v.template_id=t.id AND v.version=t.current_version WHERE r.status='open' GROUP BY t.id, v.title, t.author, t.status ORDER BY min(r.created_at) LIMIT 50`);
  return { waiting, reports };
}

// ---- finding and adding ---------------------------------------------------------------------------------
export type Listed = { id: string; title: string; summary: string; author: string; category: Category; version: number; added: number; mine: boolean };
const LIVE = `FROM templates t JOIN template_versions v ON v.template_id=t.id AND v.version=t.current_version WHERE t.status='live'`;
export const listTemplates = (ws: string, find = "") => q<Listed>(`SELECT t.id, v.title, v.summary, t.author, t.category, v.version, (SELECT count(DISTINCT workspace_id)::int FROM template_installs i WHERE i.template_id=t.id) added, t.workspace_id=$1 mine ${LIVE} AND ($2='' OR v.title||' '||v.summary||' '||t.author ILIKE '%'||replace(replace(replace($2,'\\','\\\\'),'%','\\%'),'_','\\_')||'%') ORDER BY added DESC, v.title LIMIT 100`, [ws, find.trim().slice(0, 80)]);
export const myTemplates = (ws: string) => q<{ id: string; source: string; status: string; blocked_why: string | null; author: string; category: Category; title: string; summary: string; version: number; state: string; reason: string | null; added: number }>(`SELECT t.id, t.source, t.status, t.blocked_why, t.author, t.category, v.title, v.summary, v.version, v.status state, v.reason, (SELECT count(DISTINCT workspace_id)::int FROM template_installs i WHERE i.template_id=t.id) added FROM templates t JOIN LATERAL (SELECT * FROM template_versions x WHERE x.template_id=t.id ORDER BY version DESC LIMIT 1) v ON true WHERE t.workspace_id=$1 ORDER BY t.updated_at DESC`, [ws]);

export type Permissions = { reads: string[]; prepares: string[]; asks: string[]; missing: string[] };
/** What it may do here, from this Torch's own list of tools and never from what the author wrote. */
export async function permissionsOf(ws: string, tools: string[]): Promise<Permissions> {
  const cat = await catalogueFor(ws), have = tools.map((id) => cat.find((t) => t.id === id && !id.startsWith("api_"))), names = (f: (t: (typeof cat)[number]) => boolean) => have.filter((t) => t !== undefined).filter(f).map((t) => t.title).sort();
  return { reads: names((t) => t.permission === "read"), prepares: names((t) => t.permission === "draft" && !t.sensitive), asks: names((t) => t.permission !== "read" && (t.permission !== "draft" || t.sensitive)), missing: tools.filter((_t, i) => !have[i]) };
}
export type Fitted = { plan: Plan; permissions: Permissions; leftOut: { name: string; why: string }[]; look: string[] };
/** How a package would look in this business. Tools that are not here are dropped, never guessed. */
export async function fit(ws: string, pkg: PackageT, title: string, summary: string): Promise<Fitted> {
  const allowed = (await allowedFor(ws)).filter((t) => !t.startsWith("api_")), leftOut: Fitted["leftOut"] = [], agent = pkg.agent && { ...pkg.agent, config: { ...shareable(pkg.agent.config), tools: pkg.agent.config.tools.filter((t) => allowed.includes(t)) } };
  const workflows: Plan["workflows"] = [];
  for (const w of pkg.workflows) try { workflows.push({ name: w.name, definition: await check(ws, w.definition, agent ? { name: agent.name, tools: agent.config.tools } : undefined) }); } catch (e) { if (!(e instanceof AppError || e instanceof z.ZodError)) throw e; leftOut.push({ name: w.name, why: "It needs something that is not in this Torch" }); }
  const used = agent?.config.tools ?? [...new Set(pkg.workflows.flatMap((w) => JSON.stringify(w.definition).match(/"tool":"([a-z_0-9]+)"/g)?.map((m) => m.slice(8, -1)) ?? []))];
  const readable = new Set((await catalogueFor(ws)).filter((t) => t.permission === "read").map((t) => t.id)), tests = agent ? pkg.tests.filter((t) => !t.checks.tool || (agent.config.tools.includes(t.checks.tool) && readable.has(t.checks.tool))) : [];
  const needs = [...(await needsFor(ws, used)), ...pkg.services.map((s) => ({ what: s.title, why: `The author used a service of their own: ${s.about.replace(/\.$/, "")}`, href: "/builder?v=tools" }))];
  return { plan: { summary, source: "ready", agent, useAgent: pkg.worker, useName: pkg.worker ? AGENTS[pkg.worker].name : null, workflows, tests, needs, notes: [] }, permissions: await permissionsOf(ws, used), leftOut, look: lookTwice([title, summary, pkg]) };
}
export async function openTemplate(ws: string, id: string) {
  const t = await q1<Listed & { package: unknown; fingerprint: string; access: string; changes: string }>(`SELECT t.id, v.title, v.summary, v.changes, t.author, t.category, t.access, v.version, v.package, v.fingerprint, 0 added, t.workspace_id=$1 mine ${LIVE} AND t.id=$2`, [ws, id]); if (!t) throw notFound("Template");
  const pkg = readPackage(t.package); return { ...t, package: pkg, ...(await fit(ws, pkg, t.title, t.summary)), have: await q1<{ id: string }>(`SELECT id FROM template_installs WHERE workspace_id=$1 AND template_id=$2 AND (agent_id IS NOT NULL OR (package->'agent'='null'::jsonb AND workflows <> '{}'))`, [ws, id]) };
}

async function put(ws: string, userId: string, pkg: PackageT, title: string, summary: string, from: { templateId: string | null; version: number }) {
  const f = await fit(ws, pkg, title, summary); if (!f.plan.agent && !f.plan.workflows.length) throw new AppError("NOTHING_LEFT", "Nothing in this template works in this Torch", 409);
  const { planId, installId } = await tx(async (c) => {
    await q1(`SELECT 1 FROM workspaces WHERE id=$1 FOR UPDATE`, [ws], c);
    if (from.templateId && (await q1(`SELECT 1 FROM template_installs WHERE workspace_id=$1 AND template_id=$2 AND (agent_id IS NOT NULL OR workflows <> '{}' OR created_at > now() - interval '2 minutes')`, [ws, from.templateId], c))) throw new AppError("EXISTS", "You already added this template", 409);
    const p = (await q1<{ id: string }>(`INSERT INTO builder_plans(workspace_id, request, status, plan, asked_by, user_id) VALUES ($1,$2,'ready',$3,$4,$5) RETURNING id`, [ws, `Template: ${title}`, JSON.stringify(f.plan), `user:${userId}`, userId], c))!;
    const i = (await q1<{ id: string }>(`INSERT INTO template_installs(workspace_id, template_id, version, title, package, agreed, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`, [ws, from.templateId, from.version, title, JSON.stringify(pkg), JSON.stringify({ fingerprint: fingerprint(pkg), permissions: f.permissions, by: userId }), userId], c))!;
    await audit({ workspaceId: ws, actor: `user:${userId}`, action: "template.added", entityType: "template", entityId: from.templateId ?? i.id, metadata: { version: from.version, asks: f.permissions.asks } }, c); return { planId: p.id, installId: i.id };
  });
  try { await createPlanned(ws, userId, planId); }
  catch (e) { await q(`DELETE FROM template_installs WHERE id=$1`, [installId]); await q(`UPDATE builder_plans SET status='discarded' WHERE id=$1 AND agent_id IS NULL`, [planId]); throw e; }
  const p = await getPlan(ws, planId), made = Object.fromEntries(Object.entries(p.made).map(([n, id]) => [f.plan.workflows[Number(n)]!.name, id]));
  await q(`UPDATE template_installs SET agent_id=$2, workflows=$3 WHERE id=$1`, [installId, p.agent_id, JSON.stringify(made)]); return { planId, leftOut: f.leftOut };
}
export async function add(ws: string, userId: string, raw: unknown) {
  const b = z.object({ id: z.string().uuid(), fingerprint: z.string().length(64), agreed: z.literal(true, "Agree to what it may do") }).strict().parse(raw), t = await openTemplate(ws, b.id);
  if (t.access !== "free") throw new AppError("NOT_SOLD", "Paid templates are not available", 409);
  if (t.fingerprint !== b.fingerprint || fingerprint(t.package) !== b.fingerprint) throw new AppError("CHANGED_SINCE", "This template has a new version. Look at it again", 409);
  return put(ws, userId, t.package, t.title, t.summary, { templateId: t.id, version: t.version });
}
/** The same package as a file, for another Torch. */
export const addFile = (ws: string, userId: string, raw: unknown) => { const pkg = readPackage(raw); return put(ws, userId, pkg, pkg.agent?.name ?? pkg.workflows[0]!.name, pkg.agent?.config.role ?? "A workflow from a file", { templateId: null, version: 1 }); };

export async function report(ws: string, userId: string, raw: unknown) {
  const b = z.object({ id: z.string().uuid(), reason: z.enum(Object.keys(REASONS) as [keyof typeof REASONS, ...(keyof typeof REASONS)[]]), details: z.string().trim().max(1000).default("") }).strict().parse(raw);
  const t = await q1<{ current_version: number }>(`SELECT current_version FROM templates WHERE id=$1 AND current_version IS NOT NULL AND workspace_id <> $2`, [b.id, ws]); if (!t) throw notFound("Template");
  const r = await q1(`INSERT INTO template_reports(workspace_id, template_id, version, reason, details) VALUES ($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING RETURNING id`, [ws, b.id, t.current_version, b.reason, b.details]); if (!r) throw new AppError("ALREADY", "You already reported this. The owner of this Torch will look at it", 409);
  await audit({ workspaceId: ws, actor: `user:${userId}`, action: "template.reported", entityType: "template", entityId: b.id, metadata: { reason: b.reason } }); return { ok: true };
}

// ---- new versions of what was added -----------------------------------------------------------------------
type Install = { id: string; template_id: string | null; version: number; title: string; package: PackageT; agent_id: string | null; workflows: Record<string, string> };
export const listInstalls = (ws: string) => q<{ id: string; title: string; version: number; agent_id: string | null; agent: string | null; on: string | null; newest: number | null; state: string | null; first: string | null }>(`SELECT i.id, i.title, i.version, i.agent_id, a.name agent, a.status "on", t.current_version newest, t.status state, (SELECT value FROM jsonb_each_text(i.workflows) LIMIT 1) "first" FROM template_installs i LEFT JOIN templates t ON t.id=i.template_id LEFT JOIN custom_agents a ON a.id=i.agent_id WHERE i.workspace_id=$1 AND (i.agent_id IS NOT NULL OR i.workflows <> '{}') ORDER BY i.created_at DESC LIMIT 100`, [ws]);
export type Update = { id: string; title: string; from: number; to: number; fingerprint: string; changes: string; text: { what: string; before: string; after: string }[]; newTools: { id: string; title: string; group: "reads" | "prepares" | "asks" }[]; gone: string[]; tests: string[]; flows: { name: string; how: "new" | "changed" }[]; leftOut: Fitted["leftOut"]; look: string[]; ownEdits: boolean };
const same = (a: unknown, b: unknown) => fingerprint(a ?? null) === fingerprint(b ?? null);
const TEXTS = [["role", "What it does"], ["instructions", "Instructions"], ["objectives", "Goals"], ["measures", "How success is measured"]] as const;
const show = (v: string | string[]) => (Array.isArray(v) ? v.join("; ") : v);
async function compare(ws: string, id: string) {
  const i = await q1<Install>(`SELECT * FROM template_installs WHERE workspace_id=$1 AND id=$2`, [ws, id]); if (!i?.template_id) throw notFound("Template");
  const n = await openTemplate(ws, i.template_id), was = i.package, now = n.plan, a = i.agent_id ? await getCustom(ws, i.agent_id) : null; if (n.version <= i.version) throw new AppError("NOTHING_NEW", "You have the newest version", 409);
  const cat = await catalogueFor(ws), cfg = now.agent?.config, old = was.agent?.config, mine = a?.config;
  const added = (cfg?.tools ?? []).filter((t) => !mine?.tools.includes(t)), view: Update = {
    id, title: n.title, from: i.version, to: n.version, fingerprint: n.fingerprint, changes: n.changes,
    text: cfg && mine ? TEXTS.filter(([k]) => !same(cfg[k], mine[k])).map(([k, what]) => ({ what, before: show(mine[k]), after: show(cfg[k]) })) : [],
    newTools: added.map((t) => { const x = cat.find((y) => y.id === t)!; return { id: t, title: x.title, group: x.permission === "read" ? "reads" as const : x.permission === "draft" && !x.sensitive ? "prepares" as const : "asks" as const }; }),
    // Only a tool that came with the template goes. What the owner added stays.
    gone: (old?.tools ?? []).filter((t) => !cfg?.tools.includes(t) && mine?.tools.includes(t)), tests: now.tests.map((t) => t.name),
    flows: now.workflows.filter((w) => !same(w.definition, was.workflows.find((x) => x.name === w.name)?.definition)).map((w) => ({ name: w.name, how: i.workflows[w.name] ? "changed" as const : "new" as const })),
    leftOut: n.leftOut, look: n.look, ownEdits: Boolean(old && mine && TEXTS.some(([k]) => !same(old[k], mine[k]))),
  };
  if (a) { const have = new Set((await listTests(ws, a.id)).map((t) => t.name)); view.tests = view.tests.filter((t) => !have.has(t)); }
  return { i, n, a, view };
}
export const updateOf = async (ws: string, id: string): Promise<Update> => { const { view, i } = await compare(ws, id), cat = await catalogueFor(ws); void i; return { ...view, gone: view.gone.map((t) => cat.find((x) => x.id === t)?.title ?? t) }; };
/** A new version is a new version of the owner's own agent, with a way back. New tools only when each one was ticked. It is off until the owner switches it on again. */
export async function update(ws: string, userId: string, raw: unknown) {
  const b = z.object({ id: z.string().uuid(), fingerprint: z.string().length(64), grant: z.array(z.string().max(80)).max(25).default([]) }).strict().parse(raw), { i, n, a, view } = await compare(ws, b.id);
  if (view.fingerprint !== b.fingerprint) throw new AppError("CHANGED_SINCE", "There is a newer version now. Look at it again", 409);
  if (b.grant.some((g) => !view.newTools.some((t) => t.id === g))) throw new AppError("NOT_OFFERED", "That tool is not part of this version", 422);
  const claim = await q1(`UPDATE template_installs SET version=$3, updated_at=now() WHERE id=$1 AND version=$2 RETURNING id`, [i.id, i.version, n.version]); if (!claim) throw new AppError("NOTHING_NEW", "This version is already being added", 409);
  const skipped: string[] = [], flows = { ...i.workflows };
  try {
    if (a && n.plan.agent) {
      const c = n.plan.agent.config, config: AgentConfigT = { ...a.config, role: c.role, personality: c.personality, instructions: c.instructions, objectives: c.objectives, measures: c.measures, keywords: c.keywords, tools: [...a.config.tools.filter((t) => !view.gone.includes(t)), ...b.grant].slice(0, 25) };
      if (a.status === "active") await setStatus(ws, userId, a.id, "draft");
      await updateCustom(ws, userId, a.id, { config, note: `Template version ${n.version}` });
      for (const t of n.plan.tests.filter((x) => view.tests.includes(x.name) && (!x.checks.tool || config.tools.includes(x.checks.tool)))) await saveTest(ws, userId, a.id, t).catch((e) => { if (!(e instanceof AppError)) throw e; skipped.push(t.name); });
    }
    const key = a ? agentKey(a.id) : null;
    for (const w of n.plan.workflows.filter((x) => view.flows.some((f) => f.name === x.name))) try {
      const definition = key ? JSON.parse(JSON.stringify(w.definition).replaceAll(JSON.stringify(NEW_AGENT), JSON.stringify(key))) : w.definition, had = flows[w.name] && (await getWorkflow(ws, flows[w.name]!).catch(() => null)) ? { id: flows[w.name] } : {};
      const r = await saveWorkflow(ws, userId, { ...had, name: w.name, definition }); flows[w.name] = r.id; await tryOut(ws, userId, r.id, `template:${i.id}:${n.version}:${r.id}`).catch(() => null);
    } catch (e) { if (!(e instanceof AppError || e instanceof z.ZodError)) throw e; skipped.push(w.name); }
    await q(`UPDATE template_installs SET package=$2, title=$3, workflows=$4, agreed=$5 WHERE id=$1`, [i.id, JSON.stringify(n.package), n.title, JSON.stringify(flows), JSON.stringify({ fingerprint: n.fingerprint, permissions: n.permissions, granted: b.grant, by: userId })]);
  } catch (e) { await q(`UPDATE template_installs SET version=$2 WHERE id=$1`, [i.id, i.version]); throw e; }
  await audit({ workspaceId: ws, actor: `user:${userId}`, action: "template.updated", entityType: "template", entityId: i.template_id!, metadata: { from: i.version, to: n.version, granted: b.grant } });
  if (a) await startTests(ws, userId, a.id).catch(() => null);
  return { agentId: a?.id ?? null, workflowId: Object.values(flows)[0] ?? null, skipped };
}
