import { q, q1 } from "@/lib/db";
import { listSegments, segmentContacts } from "@/domain/customers";

/** Where a person stands between the first message and the sale, read from what is recorded. */
export const STAGE = { new: ["New", "pill-violet"], qualified: ["Qualified", "pill-blue"], nurturing: ["Nurturing", "pill-warn"], lead: ["Lead", "pill-muted"], customer: ["Customer", "pill-ok"], subscriber: ["Subscriber", "pill-muted"], churned: ["Inactive", "pill-muted"] } as const;
export type StageKey = keyof typeof STAGE;
export const isStage = (x: unknown): x is StageKey => typeof x === "string" && x in STAGE;
/** Qualified: somebody moved the deal there. Nurturing: an offer is open. New: a lead of the last seven days. */
const AT = `CASE WHEN c.lifecycle IN ('customer','churned','subscriber') THEN c.lifecycle WHEN d.stage IN ('proposal','negotiation') THEN 'nurturing' WHEN d.stage='qualified' THEN 'qualified' WHEN c.created_at > now()-interval '7 days' THEN 'new' ELSE 'lead' END`;
const DEAL = `LEFT JOIN LATERAL (SELECT stage FROM deals WHERE contact_id=c.id AND stage NOT IN ('won','lost') ORDER BY array_position(ARRAY['negotiation','proposal','qualified','new'], stage) LIMIT 1) d ON true`;
/** Where the person came from: what their sign-up named, else how the record was made. */
const FROM = `LEFT JOIN LATERAL (SELECT s.source platform FROM interactions i JOIN launch_signups s ON s.id::text=i.ref_id AND s.workspace_id=c.workspace_id WHERE i.contact_id=c.id AND i.ref_type='launch_signup' AND s.source IS NOT NULL ORDER BY i.occurred_at LIMIT 1) f ON true`;
export const SOURCE: Record<string, string> = { owner: "Added by you", import: "From a list", signup: "Sign-up", webhook: "Website", whatsapp: "WhatsApp", order: "An order" };
const PLATFORM: Record<string, string> = { facebook: "Facebook", instagram: "Instagram", tiktok: "TikTok", youtube: "YouTube", linkedin: "LinkedIn", google: "Google Ads", whatsapp: "WhatsApp", x: "X" };
export const sourceName = (platform: string | null, source: string) => (platform ? PLATFORM[platform.toLowerCase()] ?? platform : SOURCE[source] ?? source);
export type Person = { id: string; name: string | null; email: string | null; phone: string | null; company: string | null; source: string; platform: string | null; tags: string[]; stage: StageKey; last: Date | null; created: Date };
export async function people(ws: string, o: { find?: string; stage?: StageKey; page?: number; size?: number }): Promise<{ rows: Person[]; total: number }> {
  const like = o.find ? `%${o.find.replace(/[\\%_]/g, (x) => `\\${x}`)}%` : null, size = o.size ?? 25, all = `SELECT c.id, c.name, c.email, c.phone, c.company, c.source, c.tags, c.last_activity_at last, c.created_at created, c.workspace_id, ${AT} stage FROM contacts c ${DEAL} WHERE c.workspace_id=$1 AND ($2::text IS NULL OR c.email ILIKE $2 OR c.phone ILIKE $2 OR c.name ILIKE $2 OR c.company ILIKE $2)`;
  const rows = await q<Person & { total: number }>(`WITH c AS (SELECT x.*, count(*) OVER ()::int total FROM (${all}) x WHERE $3::text IS NULL OR x.stage=$3 ORDER BY COALESCE(x.last, x.created) DESC, x.id LIMIT $4 OFFSET $5) SELECT c.*, f.platform FROM c ${FROM} ORDER BY COALESCE(c.last, c.created) DESC, c.id`, [ws, like, o.stage ?? null, size, (o.page ?? 0) * size]);
  return { rows, total: rows[0]?.total ?? 0 };
}
export const person = (ws: string, id: string) => q1<Person>(`WITH c AS (SELECT c.id, c.name, c.email, c.phone, c.company, c.source, c.tags, c.last_activity_at last, c.created_at created, c.workspace_id, ${AT} stage FROM contacts c ${DEAL} WHERE c.workspace_id=$1 AND c.id=$2) SELECT c.*, f.platform FROM c ${FROM}`, [ws, id]);
/** Names of the saved segments that this person is in. */
export async function segmentsOf(ws: string, id: string): Promise<string[]> { const s = (await listSegments(ws)).slice(0, 8), hit = await Promise.all(s.map((x) => segmentContacts(ws, x.rules, 1, undefined, id).then((r) => r.length > 0))); return s.filter((_, i) => hit[i]).map((x) => x.name); }

export type LeadNumbers = { leads: number; before: number; fresh: number; freshBefore: number; qualified: number; qualifiedBefore: number; customers: number; all: number };
/** A lead is everyone who is or was one, customers too. People who only follow your news are counted apart. */
export async function leadNumbers(ws: string): Promise<LeadNumbers> {
  return (await q1<LeadNumbers>(`WITH c AS (SELECT * FROM contacts WHERE workspace_id=$1), l AS (SELECT * FROM c WHERE lifecycle IN ('lead','customer')), k AS (SELECT contact_id, min(occurred_at) at FROM interactions WHERE workspace_id=$1 AND kind='deal_qualified' GROUP BY 1)
    SELECT (SELECT count(*) FROM c)::int "all", count(*)::int leads, count(*) FILTER (WHERE l.created_at <= now()-interval '30 days')::int before, count(*) FILTER (WHERE l.created_at > now()-interval '7 days' AND l.source<>'import')::int fresh, count(*) FILTER (WHERE l.created_at <= now()-interval '7 days' AND l.created_at > now()-interval '14 days' AND l.source<>'import')::int "freshBefore", count(k.contact_id)::int qualified, count(*) FILTER (WHERE k.at <= now()-interval '30 days')::int "qualifiedBefore", count(*) FILTER (WHERE l.lifecycle='customer')::int customers FROM l LEFT JOIN k ON k.contact_id=l.id`, [ws]))!;
}
