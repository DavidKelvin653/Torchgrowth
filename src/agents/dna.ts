import { z } from "zod";
import { q, q1 } from "@/lib/db";
import { audit } from "@/lib/audit";
import { AppError, notFound } from "@/lib/errors";
import { memoryHash } from "./memory";

/**
 * Business DNA: the shared profile of the business. Two layers:
 *  - records:   facts read live from Torch data (products, prices, audiences, orders, experiments). Never copied, so never stale.
 *  - statements: things only people know. Each carries a certainty. Agents may add `inferred` or `assumption`
 *    statements; only the owner can make one `verified` (also a database constraint).
 */
export const DNA_CATEGORIES = ["objective", "offer", "pricing", "audience", "behaviour", "brand", "voice", "competitor", "positioning", "finance", "budget", "constraint", "worked", "failed", "feedback", "risk", "location", "hours", "payment"] as const;
export type DnaCategory = (typeof DNA_CATEGORIES)[number];
export const DNA_LABEL: Record<DnaCategory, string> = { objective: "Objectives", offer: "Products and services", pricing: "Pricing", audience: "Target audience", behaviour: "Customer behaviour", brand: "Brand identity", voice: "Communication style", competitor: "Competitors", positioning: "Market positioning", finance: "Financial goals", budget: "Budgets", constraint: "Constraints", worked: "What worked", failed: "What failed", feedback: "Customer feedback", risk: "Risks", location: "Where to find you", hours: "Opening hours", payment: "How to pay" };
/** The questions a new owner is asked first; they fill the categories agents rely on most. */
export const DNA_ESSENTIALS: { category: DnaCategory; ask: string }[] = [
  { category: "objective", ask: "What is the most important result for the next 90 days?" },
  { category: "audience", ask: "Who is your best customer?" },
  { category: "positioning", ask: "Why do customers choose you instead of an alternative?" },
  { category: "finance", ask: "What monthly revenue are you aiming for?" },
  { category: "budget", ask: "How much can you spend on growth each month?" },
  { category: "constraint", ask: "What must your agents never do or promise?" },
];
export type DnaRow = { id: string; category: DnaCategory; statement: string; certainty: "verified" | "inferred" | "assumption"; source: string; evidence: string | null; created_at: Date; updated_at: Date };
const Statement = z.object({ category: z.enum(DNA_CATEGORIES), statement: z.string().trim().min(3).max(600) }).strict();

export async function saveStatement(workspaceId: string, userId: string, raw: unknown) {
  const b = Statement.parse(raw);
  const r = await q1<{ id: string }>(
    `INSERT INTO business_dna(workspace_id, category, statement, certainty, source, statement_hash, confirmed_by, confirmed_at) VALUES ($1,$2,$3,'verified','owner',$4,$5,now())
     ON CONFLICT (workspace_id, category, statement_hash) DO UPDATE SET certainty='verified', confirmed_by=$5, confirmed_at=now(), rejected_at=NULL, updated_at=now() RETURNING id`,
    [workspaceId, b.category, b.statement, memoryHash(b.statement), userId]);
  await audit({ workspaceId, actor: `user:${userId}`, action: "dna.verified", entityType: "business_dna", entityId: r!.id, metadata: { category: b.category } });
  return { id: r!.id };
}

/** An agent's suggestion. A statement the owner already rejected is not suggested again. */
export async function suggestStatement(workspaceId: string, agent: string, i: { category: DnaCategory; statement: string; certainty: "inferred" | "assumption"; evidence?: string }) {
  if (i.certainty === "inferred" && !i.evidence?.trim()) throw new AppError("EVIDENCE_REQUIRED", "An inferred statement needs evidence; otherwise mark it as an assumption", 422);
  const r = await q1<{ id: string }>(`INSERT INTO business_dna(workspace_id, category, statement, certainty, source, evidence, statement_hash) VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT (workspace_id, category, statement_hash) DO NOTHING RETURNING id`,
    [workspaceId, i.category, i.statement.trim().slice(0, 600), i.certainty, `agent:${agent}`, i.evidence?.trim().slice(0, 600) ?? null, memoryHash(i.statement)]);
  return { id: r?.id ?? null, duplicate: !r };
}

export async function decideStatement(workspaceId: string, userId: string, id: string, decision: "verify" | "reject" | "delete", edited?: string) {
  const row = await q1<{ statement: string }>(`SELECT statement FROM business_dna WHERE workspace_id=$1 AND id=$2`, [workspaceId, id]);
  if (!row) throw notFound("Statement");
  if (decision === "delete") await q(`DELETE FROM business_dna WHERE workspace_id=$1 AND id=$2`, [workspaceId, id]);
  else if (decision === "reject") await q(`UPDATE business_dna SET rejected_at=now(), certainty=CASE WHEN certainty='verified' THEN 'assumption' ELSE certainty END, updated_at=now() WHERE workspace_id=$1 AND id=$2`, [workspaceId, id]);
  else {
    const text = z.string().trim().min(3).max(600).parse(edited ?? row.statement);
    const clash = await q1(`SELECT 1 FROM business_dna a JOIN business_dna b ON b.workspace_id=a.workspace_id AND b.category=a.category AND b.id<>a.id AND b.statement_hash=$3 WHERE a.workspace_id=$1 AND a.id=$2`, [workspaceId, id, memoryHash(text)]);
    if (clash) throw new AppError("DUPLICATE", "That statement is already in your Business DNA", 409);
    await q(`UPDATE business_dna SET statement=$3, statement_hash=$4, certainty='verified', confirmed_by=$5, confirmed_at=now(), rejected_at=NULL, updated_at=now() WHERE workspace_id=$1 AND id=$2`, [workspaceId, id, text, memoryHash(text), userId]);
  }
  await audit({ workspaceId, actor: `user:${userId}`, action: `dna.${decision}`, entityType: "business_dna", entityId: id });
}

export const listStatements = (workspaceId: string) => q<DnaRow>(`SELECT id, category, statement, certainty, source, evidence, created_at, updated_at FROM business_dna WHERE workspace_id=$1 AND rejected_at IS NULL ORDER BY category, (certainty='verified') DESC, updated_at DESC`, [workspaceId]);

export type DnaRecord = { category: DnaCategory; statement: string; source: string };
/** Facts read from the brand's own records, with where each came from. */
export async function recordFacts(workspaceId: string): Promise<DnaRecord[]> {
  const out: DnaRecord[] = [];
  for (const p of await q<{ name: string; price: string | null; currency: string | null }>(`SELECT name, price::text, currency FROM products WHERE workspace_id=$1 AND status='ACTIVE' ORDER BY name LIMIT 12`, [workspaceId])) {
    out.push({ category: "offer", statement: p.name, source: "Products" });
    if (p.price && p.currency) out.push({ category: "pricing", statement: `${p.name}: ${p.currency} ${Number(p.price).toLocaleString("en-GB")}`, source: "Products" });
  }
  for (const a of await q<{ name: string; is_primary: boolean; locations: string[] }>(`SELECT name, is_primary, locations FROM brand_audiences WHERE workspace_id=$1 ORDER BY is_primary DESC LIMIT 5`, [workspaceId]))
    out.push({ category: "audience", statement: `${a.name}${a.is_primary ? " (primary)" : ""}${a.locations.length ? `, ${a.locations.join(", ")}` : ""}`, source: "Brand audiences" });
  for (const c of await q<{ name: string }>(`SELECT label AS name FROM competitors WHERE workspace_id=$1 ORDER BY created_at LIMIT 8`, [workspaceId])) out.push({ category: "competitor", statement: c.name, source: "Competitor tracking" });
  const web = await q<{ name: string; visits: number; answers: number }>(`SELECT s.name, COALESCE((SELECT sum(t.views) FROM page_traffic t JOIN site_pages p ON p.id=t.page_id WHERE p.site_id=s.id AND t.day > current_date - 30),0)::int visits, (SELECT count(*)::int FROM site_submissions x JOIN site_pages p ON p.id=x.page_id WHERE p.site_id=s.id AND x.created_at > now() - interval '30 days') answers FROM sites s WHERE s.workspace_id=$1 AND s.live_release IS NOT NULL ORDER BY visits DESC LIMIT 3`, [workspaceId]);
  for (const s of web) out.push({ category: "behaviour", statement: `Website ${s.name}: ${s.visits} visits and ${s.answers} answers in 30 days`, source: "Website results" });
  for (const o of await q<{ currency: string; n: number; total: string }>(`SELECT currency, count(*)::int n, sum(total)::text total FROM commerce_orders WHERE workspace_id=$1 AND status='paid' AND occurred_at > now() - interval '90 days' GROUP BY currency ORDER BY n DESC LIMIT 2`, [workspaceId]))
    out.push({ category: "behaviour", statement: `${o.n} paid orders in 90 days, ${o.currency} ${Number(o.total).toLocaleString("en-GB", { maximumFractionDigits: 0 })}`, source: "Orders" });
  for (const e of await q<{ name: string; result: { confidence?: string; winner?: string | null; verdict?: string } }>(`SELECT name, result FROM growth_experiments WHERE workspace_id=$1 AND status='concluded' AND result->>'confidence'='significant' ORDER BY concluded_at DESC LIMIT 5`, [workspaceId]))
    out.push({ category: "worked", statement: `${e.name}: ${e.result.verdict ?? `variant ${e.result.winner} won`}`, source: "Experiments" });
  return out;
}

export async function dnaProfile(workspaceId: string) {
  const [statements, records] = await Promise.all([listStatements(workspaceId), recordFacts(workspaceId)]);
  const known = new Set<string>([...statements.filter((s) => s.certainty === "verified").map((s) => s.category), ...records.map((r) => r.category)]);
  const missing = DNA_ESSENTIALS.filter((e) => !known.has(e.category));
  return { statements, records, known: [...known] as DnaCategory[], missing, completeness: Math.round((known.size / DNA_CATEGORIES.length) * 100) };
}

/** What agents see. Verified and unverified statements are separated and labelled, and the block is size-capped. */
export async function dnaContext(workspaceId: string, cap = 1800) {
  const { statements } = await dnaProfile(workspaceId);
  const line = (s: DnaRow) => `- ${DNA_LABEL[s.category]}: ${s.statement}`;
  const ver = statements.filter((s) => s.certainty === "verified"), un = statements.filter((s) => s.certainty !== "verified");
  const parts = [ver.length ? `Business DNA, verified by the owner:\n${ver.map(line).join("\n")}` : "", un.length ? `Business DNA, NOT verified (say so if you rely on it):\n${un.slice(0, 8).map((s) => `${line(s)} [${s.certainty}]`).join("\n")}` : ""].filter(Boolean).join("\n");
  return parts.length > cap ? `${parts.slice(0, cap)}\n…` : parts;
}
