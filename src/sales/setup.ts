import { z } from "zod";
import { q, q1 } from "@/lib/db";
import { audit } from "@/lib/audit";
import { AppError } from "@/lib/errors";
import { mins } from "./read";
import { preset, readBusiness, type Field, type Settings } from "./presets";

/** How one business sells: its words, the details of its items, its hours. Saving this sends nothing and switches nothing on. */
const T = (n: number) => z.string().trim().min(1).max(n), Time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const FieldInput = z.object({
  key: z.string().regex(/^[a-z][a-z0-9_]{0,29}$/), label: T(40), type: z.enum(["number", "year", "choice", "text"]), words: z.array(T(30)).max(12), options: z.array(z.object({ v: T(60), words: z.array(T(30)).max(10) }).strict()).max(40),
  rule: z.enum(["same", "least", "most"]), place: z.boolean(), ask: z.string().trim().max(160).nullable(),
}).strict();
export const SettingsInput = z.object({
  item: T(30), items: T(30), booking: T(30), bookings: z.boolean(), matching: z.boolean(), orders: z.boolean(),
  fields: z.array(FieldInput).max(12).refine((l) => new Set(l.map((x) => x.key)).size === l.length && new Set(l.map((x) => x.label.toLowerCase())).size === l.length, "Two details have the same name"),
  hours: z.array(z.object({ day: z.number().int().min(1).max(7), from: Time, to: Time }).strict()).max(7).refine((l) => new Set(l.map((x) => x.day)).size === l.length, "A day is listed twice").refine((l) => l.every((x) => mins(x.from) < mins(x.to)), "Closing time must be after opening time"),
  minutes: z.number().int().min(10).max(480), atOnce: z.number().int().min(1).max(50), noticeHours: z.number().int().min(0).max(168), place: z.string().trim().max(200), closedOn: z.array(z.string().regex(/^\d{4}-\d{2}-\d{2}$/)).max(60),
}).strict();
export type Setup = Settings & { industry: string };

export async function getSetup(workspaceId: string): Promise<Setup | null> {
  const r = await q1<{ industry: string; settings: Settings }>(`SELECT industry, settings FROM sales_setup WHERE workspace_id=$1`, [workspaceId]);
  return r && { ...r.settings, industry: r.industry };
}
export async function needSetup(workspaceId: string) { const s = await getSetup(workspaceId); if (!s) throw new AppError("NOT_SET_UP", "Tell Torch what your business does first, on the Sales page", 409); return s; }

/** What Torch understood from one sentence. Nothing is saved. */
export function planSetup(raw: unknown) { const text = z.string().trim().min(3, "Say in a few words what your business does").max(300).parse(raw), p = readBusiness(text); return { industry: p.id, known: p.id !== "other" }; }

export async function saveSetup(workspaceId: string, userId: string, industry: string, raw: unknown) {
  const p = preset(industry); if (!p) throw new AppError("UNKNOWN_BUSINESS", "This kind of business is not in the list", 422);
  const s = SettingsInput.parse(raw);
  // Where health or money advice is involved, Torch arranges times and compares nothing, whatever is asked for.
  if (!p.settings.matching) s.matching = false;
  await q(`INSERT INTO sales_setup(workspace_id, industry, settings, updated_by) VALUES ($1,$2,$3,$4) ON CONFLICT (workspace_id) DO UPDATE SET industry=$2, settings=$3, updated_by=$4, updated_at=now()`, [workspaceId, industry, JSON.stringify(s), userId]);
  await audit({ workspaceId, actor: `user:${userId}`, action: "sales.setup", entityType: "workspace", entityId: workspaceId, metadata: { industry, details: s.fields.length } });
  return { ok: true };
}
const StartInput = z.object({ industry: z.string().max(30), settings: z.unknown(), agent: z.boolean(), departments: z.array(z.string().max(30)).max(6) }).strict();
/** The one confirmation. The agent stays a draft; departments start only when the owner ticked them, each with its own monthly limit. */
export async function startSales(workspaceId: string, userId: string, raw: unknown) {
  const b = StartInput.parse(raw), p = preset(b.industry); if (!p) throw new AppError("UNKNOWN_BUSINESS", "This kind of business is not in the list", 422);
  await saveSetup(workspaceId, userId, b.industry, b.settings);
  const made: string[] = [], missed: string[] = [];
  const attempt = async (name: string, fn: () => Promise<unknown>) => { try { await fn(); made.push(name); } catch (e) { if (!(e instanceof AppError || e instanceof z.ZodError)) throw e; missed.push(`${name}: ${e instanceof AppError ? e.message : "not possible"}`); } };
  if (b.agent && p.pack) {
    const { PACKS, packConfig } = await import("@/agents/packs"), { createCustom } = await import("@/agents/custom"), a = PACKS.find((x) => x.id === p.pack)!;
    if (!(await q1(`SELECT 1 FROM custom_agents WHERE workspace_id=$1 AND handle=$2`, [workspaceId, a.handle]))) await attempt(a.name, () => createCustom(workspaceId, userId, { handle: a.handle, name: a.name, icon: a.icon, color: a.color, config: packConfig(a), note: "Added with the sales set-up" }));
  }
  if (b.departments.length) {
    const { createDepartment, TEMPLATES } = await import("@/agents/departments");
    for (const id of new Set(b.departments)) { const t = TEMPLATES.find((x) => x.id === id); if (t && !(await q1(`SELECT 1 FROM departments WHERE workspace_id=$1 AND lower(name)=lower($2) AND status<>'archived'`, [workspaceId, t.name]))) await attempt(t.name, () => createDepartment(workspaceId, userId, { name: t.name, icon: t.icon, goal: t.goal, measures: t.measures, members: t.members })); }
  }
  return { made, missed };
}

/** The details of one item, checked against what this business records. Unknown keys are refused; an empty value removes the detail. */
export function checkDetails(fields: Field[], raw: unknown): Record<string, string | number> {
  const given = z.record(z.string().max(30), z.union([z.string().max(200), z.number(), z.null()])).parse(raw), out: Record<string, string | number> = {};
  for (const [k, v] of Object.entries(given)) {
    const f = fields.find((x) => x.key === k); if (!f) throw new AppError("UNKNOWN_DETAIL", `“${k}” is not one of your details`, 422);
    const t = String(v ?? "").trim(); if (!t) continue;
    if (f.type === "number" || f.type === "year") { const n = Number(t.replace(/,(?=\d{3})/g, "")); if (!Number.isFinite(n) || n < 0 || n > 1e9 || (f.type === "year" && (!Number.isInteger(n) || n < 1900 || n > 2100))) throw new AppError("BAD_NUMBER", `${f.label} must be a number`, 422); out[k] = n; }
    else if (f.type === "choice") { const o = f.options.find((x) => x.v.toLowerCase() === t.toLowerCase()); if (!o) throw new AppError("BAD_CHOICE", `${f.label} must be one of: ${f.options.map((x) => x.v).join(", ")}`, 422); out[k] = o.v; }
    else out[k] = t;
  }
  return out;
}
