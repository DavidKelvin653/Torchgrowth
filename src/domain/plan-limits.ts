import { q1 } from "@/lib/db";
import { AppError } from "@/lib/errors";
import { FEATURES, planOf, type Feature, type Limit } from "./plans";

/**
 * Limits of a plan. They stop only new things that people add; nothing that exists is taken away, and reading and exporting are never limited.
 * Brands without a plan, and every brand while billing is off, have no limits here. Agents keep every ability they have.
 */
const COUNT: Partial<Record<Limit, string>> = {
  people: `SELECT (SELECT count(*) FROM workspace_members WHERE workspace_id=$1) + (SELECT count(*) FROM workspace_invites WHERE workspace_id=$1 AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at > now()) n`,
  items: `SELECT count(*) n FROM products WHERE workspace_id=$1 AND status='ACTIVE'`,
  invoices: `SELECT count(*) n FROM invoices i JOIN workspaces w ON w.id=i.workspace_id WHERE i.workspace_id=$1 AND i.kind='invoice' AND NOT i.test AND i.status<>'cancelled' AND i.created_at >= date_trunc('month', now() AT TIME ZONE w.timezone) AT TIME ZONE w.timezone`,
};
const SAY: Partial<Record<Limit, (n: number, plan: string) => string>> = {
  people: (n, p) => `The ${p} plan has room for ${n} ${n === 1 ? "person" : "people"}. Choose a bigger plan under Plan to add more.`,
  items: (n, p) => `The ${p} plan has room for ${n} things to sell. Choose a bigger plan under Plan to add more.`,
  invoices: (n, p) => `The ${p} plan has ${n} invoices a month, and you have used them. Orders you already took are not affected. Choose a bigger plan under Plan to make more.`,
};
export const planLimit = async (workspaceId: string, key: Limit) => (await planOf(workspaceId))?.now.limits[key] ?? null;
export async function used(workspaceId: string, key: Limit) { return Number((await q1<{ n: string }>(COUNT[key]!, [workspaceId]))!.n); }
export async function assertRoom(workspaceId: string, key: "people" | "items" | "invoices", adding = 1) {
  const p = await planOf(workspaceId), most = p?.now.limits[key];
  if (p && most !== undefined && (await used(workspaceId, key)) + adding > most) throw new AppError("PLAN_LIMIT", SAY[key]!(most, p.now.name), 402);
}
export async function assertFeature(workspaceId: string, key: Feature) {
  const p = await planOf(workspaceId);
  if (p && !p.now.features.includes(key)) throw new AppError("PLAN_FEATURE", `"${FEATURES[key]}" is not part of the ${p.now.name} plan. Choose another plan under Plan.`, 402);
}
