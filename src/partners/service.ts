import type { PoolClient } from "pg";
import { z } from "zod";
import { q, q1, tx } from "@/lib/db";
import { audit, notify } from "@/lib/audit";
import { AppError, notFound } from "@/lib/errors";
import { randomToken } from "@/lib/crypto";
import { isSuppressed, upsertContact } from "@/domain/customers";
import { hostOf, PATHS, readPage } from "./site";
import { KIND_KEYS, KINDS, PLATFORM, STATUSES, TERM_KEYS, TERMS, type Kind, type Status, type Term, type Topic } from "./terms";
import { problemsIn } from "./wording";

/**
 * The partnership pipeline. An agent finds partners, reads their public pages, records terms with the words they come from and
 * writes messages. It never says that something was submitted, approved or works: that comes from a message that really left,
 * or from a person. Nothing leaves without a person who saw the recipient and the exact text.
 */
export type Fact = { id: string; topic: Topic; label: string; value: string; source: string; share: "open" | "ask" | "never"; confirmed_at: Date | null; created_by: string };
export type Partner = { id: string; name: string; kind: Kind; host: string | null; status: Status; status_basis: string | null; status_by: string | null; status_at: Date; suggested: Status | null; suggested_why: string | null; site_checked_at: Date | null; site_ok: boolean | null; score: number | null; reason: string | null; contact_id: string | null; contact_name: string | null; contact_email: string | null; contact_from: "site" | "owner" | null; next_step: string | null; next_on: string | null; renews_on: string | null; agreement: string | null; agreement_title: string | null; created_by: string; created_at: Date };
export type Evidence = { id: string; url: string; http_status: number; title: string | null; page_text: string; links: string[]; read_at: Date };
export type TermRow = { term: Term; answer: "yes" | "limited" | "no" | "stated"; detail: string; quote: string | null; source: string; recorded_by: string };
export type Message = { id: string; partner_id: string; kind: "application" | "proposal" | "reply" | "follow_up" | "renewal"; way: "email" | "form"; subject: string; body: string; facts: { id: string; label: string; value: string }[]; problems: string[]; version: number; status: "draft" | "queued" | "sent" | "unclear" | "failed" | "cancelled"; sent_to: string | null; simulated: boolean; sent_at: Date | null; note: string | null; created_by: string; created_at: Date };
const P = `id, name, kind, host, status, status_basis, status_by, status_at, suggested, suggested_why, site_checked_at, site_ok, score, reason, contact_id, contact_name, contact_email, contact_from, next_step, next_on::text next_on, renews_on::text renews_on, agreement, agreement_title, created_by, created_at`;
const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((s) => { const d = new Date(`${s}T00:00:00Z`); return !Number.isNaN(+d) && d.toISOString().startsWith(s); }, "This day does not exist");
const person = (u: string) => `user:${u}`, isPerson = (by: string) => by.startsWith("user:");
const line = (max: number) => z.string().trim().max(max);

export async function event(ws: string, partnerId: string, kind: string, summary: string, actor: string, o: { simulated?: boolean } = {}, c?: PoolClient) {
  await q(`INSERT INTO partner_events(workspace_id, partner_id, kind, summary, actor, simulated) VALUES ($1,$2,$3,$4,$5,$6)`, [ws, partnerId, kind, summary.slice(0, 4000), actor, o.simulated ?? false], c);
}
export async function getPartner(ws: string, id: string, c?: PoolClient, lock = false) {
  const p = await q1<Partner>(`SELECT ${P} FROM partners WHERE workspace_id=$1 AND id=$2${lock ? " FOR UPDATE" : ""}`, [ws, id], c); if (!p) throw notFound("Partner"); return p;
}

// ---- the reusable profile ---------------------------------------------------------------------------
export const FactInput = z.object({ topic: z.enum(["company", "website", "model", "market", "audience", "document"]), label: line(80).min(2), value: line(1000).min(1), source: line(300).min(2, "Say where this comes from"), share: z.enum(["open", "ask", "never"]).default("ask") }).strict();
export const listFacts = (ws: string) => q<Fact>(`SELECT id, topic, label, value, source, share, confirmed_at, created_by FROM partner_facts WHERE workspace_id=$1 ORDER BY topic, created_at`, [ws]);
export async function saveFact(ws: string, userId: string, raw: unknown, id?: string) {
  const f = FactInput.parse(raw);
  if (f.topic === "document" || f.topic === "website") { let ok = false; try { ok = new URL(f.value).protocol === "https:"; } catch { /* below */ } if (!ok) throw new AppError("NEEDS_LINK", "Enter the full https:// address", 422); }
  if (!id && (await listFacts(ws)).length >= 100) throw new AppError("TOO_MANY", "At most 100 facts", 409);
  const vals = [ws, f.topic, f.label, f.value, f.source, f.share, userId];
  const r = id ? await q1<{ id: string }>(`UPDATE partner_facts SET topic=$2, label=$3, value=$4, source=$5, share=$6, confirmed_by=$7, confirmed_at=now(), updated_at=now() WHERE workspace_id=$1 AND id=$8 RETURNING id`, [...vals, id])
    : await q1<{ id: string }>(`INSERT INTO partner_facts(workspace_id, topic, label, value, source, share, confirmed_by, confirmed_at, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,now(),$8) ON CONFLICT (workspace_id, topic, lower(label)) DO UPDATE SET value=$4, source=$5, share=$6, confirmed_by=$7, confirmed_at=now(), updated_at=now() RETURNING id`, [...vals, person(userId)]);
  if (!r) throw notFound("Fact"); await audit({ workspaceId: ws, actor: person(userId), action: "partner_fact.confirm", entityType: "partner_fact", entityId: r.id }); return r;
}
/** An agent's suggestion. A fact that exists is never changed by it. */
export async function suggestFact(ws: string, by: string, raw: unknown) {
  const f = FactInput.omit({ share: true }).parse(raw);
  if ((await q1<{ n: number }>(`SELECT count(*)::int n FROM partner_facts WHERE workspace_id=$1 AND confirmed_at IS NULL`, [ws]))!.n >= 20) throw new AppError("TOO_MANY", "The owner still has 20 facts to look at", 409);
  const r = await q1<{ id: string }>(`INSERT INTO partner_facts(workspace_id, topic, label, value, source, created_by) VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (workspace_id, topic, lower(label)) DO NOTHING RETURNING id`, [ws, f.topic, f.label, f.value, f.source, by]);
  if (!r) throw new AppError("EXISTS", "A fact with this name exists. Only the owner can change it", 409); return r;
}
export async function removeFact(ws: string, userId: string, id: string) {
  if (!(await q1(`DELETE FROM partner_facts WHERE workspace_id=$1 AND id=$2 RETURNING id`, [ws, id]))) throw notFound("Fact");
  await audit({ workspaceId: ws, actor: person(userId), action: "partner_fact.remove", entityType: "partner_fact", entityId: id }); return { ok: true };
}

// ---- finding and checking ---------------------------------------------------------------------------
export const PartnerInput = z.object({ name: line(120).min(2), kind: z.enum(KIND_KEYS), website: line(300).nullable().default(null), reason: line(1000).nullable().default(null), score: z.number().int().min(0).max(100).nullable().default(null) }).strict();
export async function addPartner(ws: string, by: string, raw: unknown): Promise<{ id: string; created: boolean }> {
  const i = PartnerInput.parse(raw), host = i.website ? hostOf(i.website) : null;
  if (!host && !isPerson(by)) throw new AppError("NEEDS_WEBSITE", "Give the partner's website, so that it can be checked", 422);
  return tx(async (c) => {
    await q(`SELECT 1 FROM workspaces WHERE id=$1 FOR UPDATE`, [ws], c);
    const was = await q1<{ id: string }>(`SELECT id FROM partners WHERE workspace_id=$1 AND (host=$2 OR ($2::text IS NULL AND lower(name)=lower($3)))`, [ws, host, i.name], c); if (was) return { id: was.id, created: false };
    const n = (await q1<{ all: number; day: number }>(`SELECT count(*)::int "all", count(*) FILTER (WHERE created_at > now() - interval '1 day' AND created_by NOT LIKE 'user:%')::int "day" FROM partners WHERE workspace_id=$1`, [ws], c))!;
    if (n.all >= 2000) throw new AppError("TOO_MANY", "At most 2,000 partners", 409); if (!isPerson(by) && n.day >= 40) throw new AppError("LIMIT", "Agents may add 40 partners a day", 429);
    const r = (await q1<{ id: string }>(`INSERT INTO partners(workspace_id, name, kind, host, reason, score, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`, [ws, i.name, i.kind, host, i.reason, i.score, by], c))!;
    await event(ws, r.id, "found", `Added${i.reason ? `: ${i.reason}` : ""}`, by, {}, c); await audit({ workspaceId: ws, actor: by, action: "partner.add", entityType: "partner", entityId: r.id }, c); return { id: r.id, created: true };
  });
}
/** Reads one page of the partner's own website. An agent can open only usual addresses and links it saw there, so a link can never carry data out. */
export async function readSite(ws: string, by: string, id: string, path = "/") {
  const p = await getPartner(ws, id); if (!p.host) throw new AppError("NEEDS_WEBSITE", "Add the partner's website first", 422);
  const seen = await q<{ links: string[] }>(`SELECT links FROM partner_evidence WHERE partner_id=$1`, [id]), want = path.trim() || "/";
  if (!PATHS.includes(want) && !seen.some((e) => e.links.includes(want))) throw new AppError("UNKNOWN_PAGE", "Open the first page, then one of the links it shows", 422);
  if ((await q1<{ n: number }>(`SELECT count(*)::int n FROM partner_events WHERE workspace_id=$1 AND kind='read' AND at > now() - interval '1 day'`, [ws]))!.n >= 300) throw new AppError("LIMIT", "That is enough pages for today", 429);
  let r: Awaited<ReturnType<typeof readPage>>;
  try { r = await readPage(p.host, want); } catch (e) {
    const why = e instanceof AppError ? e.message : "It did not answer";
    if (want === "/" && !(e instanceof AppError && e.code === "NOT_ALLOWED")) await q(`UPDATE partners SET site_checked_at=now(), site_ok=false, updated_at=now() WHERE id=$1`, [id]);
    await event(ws, id, "read", `Could not read ${p.host}${want}: ${why}`, by); throw e;
  }
  const good = r.status === 200 && r.text.length > 40;
  await tx(async (c) => {
    if (want === "/" || good) await q(`UPDATE partners SET site_checked_at=now(), site_ok=$2, updated_at=now() WHERE id=$1`, [id, good], c);
    if (good) {
      await q(`INSERT INTO partner_evidence(workspace_id, partner_id, url, http_status, title, page_text, links) VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT (partner_id, url) DO UPDATE SET http_status=$4, title=$5, page_text=$6, links=$7, read_at=now()`, [ws, id, r.url, r.status, r.title || null, r.text, r.links], c);
      // The address they publish for partners is taken as it stands on their page. An address that a person entered stays.
      const mail = [...r.emails].sort((a, b) => rank(b) - rank(a))[0];
      if (mail) await q(`UPDATE partners SET contact_email=$2, contact_from='site' WHERE id=$1 AND (contact_email IS NULL OR (contact_from='site' AND contact_id IS NULL AND $3))`, [id, mail, rank(mail) >= 2], c);
    }
    await event(ws, id, "read", good ? `Read ${r.url}` : `${r.url} answered with ${r.status}${r.status === 200 ? " and no text" : ""}`, by, {}, c);
  });
  return { ...r, good, contact: (await getPartner(ws, id)).contact_email };
}
const rank = (e: string) => (/partner|affiliat|wholesale|supplier|business|reseller/.test(e.split("@")[0]!) ? 2 : /info|contact|hello|sales/.test(e.split("@")[0]!) ? 1 : 0);
export async function updatePartner(ws: string, userId: string, id: string, raw: unknown) {
  const i = z.object({ name: line(120).min(2), kind: z.enum(KIND_KEYS), website: line(300), contactName: line(120), contactEmail: z.union([z.literal(""), z.string().trim().toLowerCase().email("Enter a full email address").max(254)]), nextStep: line(300), nextOn: Day.nullable(), renewsOn: Day.nullable() }).partial().strict().parse(raw);
  return tx(async (c) => {
    const p = await getPartner(ws, id, c, true), host = i.website === undefined ? p.host : i.website ? hostOf(i.website) : null, mail = i.contactEmail === undefined ? p.contact_email : i.contactEmail || null;
    if (host && host !== p.host && (await q1(`SELECT 1 FROM partners WHERE workspace_id=$1 AND host=$2`, [ws, host], c))) throw new AppError("EXISTS", "You already have a partner with this website", 409);
    await q(`UPDATE partners SET name=$2, kind=$3, host=$4, contact_name=$5, contact_email=$6, contact_from=$7, contact_id=CASE WHEN $6 IS DISTINCT FROM contact_email THEN NULL ELSE contact_id END, next_step=$8, next_on=$9, renews_on=$10, site_ok=CASE WHEN $4 IS DISTINCT FROM host THEN NULL ELSE site_ok END, updated_at=now() WHERE id=$1`,
      [id, i.name ?? p.name, i.kind ?? p.kind, host, i.contactName === undefined ? p.contact_name : i.contactName || null, mail, mail === p.contact_email ? p.contact_from : mail ? "owner" : null, i.nextStep === undefined ? p.next_step : i.nextStep || null, i.nextOn === undefined ? p.next_on : i.nextOn, i.renewsOn === undefined ? p.renews_on : i.renewsOn], c);
    // Pages of another website prove nothing about this one.
    if (host !== p.host) { await q(`DELETE FROM partner_evidence WHERE partner_id=$1`, [id], c); await q(`DELETE FROM partner_terms WHERE partner_id=$1 AND source LIKE 'http%'`, [id], c); }
    await audit({ workspaceId: ws, actor: person(userId), action: "partner.update", entityType: "partner", entityId: id }, c); return { ok: true };
  });
}
export async function nextStep(ws: string, by: string, id: string, step: string, on: string | null) {
  const s = line(300).min(3).parse(step), d = on === null ? null : Day.parse(on); await getPartner(ws, id);
  await q(`UPDATE partners SET next_step=$3, next_on=$4, updated_at=now() WHERE workspace_id=$1 AND id=$2`, [ws, id, s, d]); await event(ws, id, "next", `Next: ${s}${d ? ` (${d})` : ""}`, by); return { ok: true };
}
export async function removePartner(ws: string, userId: string, id: string) {
  const p = await getPartner(ws, id); await q(`DELETE FROM partners WHERE id=$1 AND workspace_id=$2`, [id, ws]);
  await audit({ workspaceId: ws, actor: person(userId), action: "partner.remove", entityType: "partner", entityId: id, metadata: { status: p.status } }); return { ok: true };
}

// ---- status: only from something that happened, or from a person ---------------------------------------
export async function setStatus(ws: string, userId: string, id: string, raw: unknown) {
  const i = z.object({ status: z.enum(["submitted", "approved", "operational", "rejected", "ended"]), basis: line(500).min(5, "Say what this rests on, for example their email of today") }).strict().parse(raw);
  return tx(async (c) => {
    const p = await getPartner(ws, id, c, true); if (p.status === i.status) return { ok: true };
    await q(`UPDATE partners SET status=$2, status_basis=$3, status_by=$4, status_at=now(), suggested=NULL, suggested_why=NULL, next_step=$5, next_on=NULL, updated_at=now() WHERE id=$1`, [id, i.status, i.basis, person(userId), i.status === "approved" ? "Finish what is missing before you start" : null], c);
    if (["rejected", "ended"].includes(i.status)) await dropDrafts(c, id, "The partnership was closed");
    await event(ws, id, "status", `${STATUSES[i.status]}: ${i.basis}`, person(userId), {}, c); await audit({ workspaceId: ws, actor: person(userId), action: "partner.status", entityType: "partner", entityId: id, metadata: { from: p.status, to: i.status } }, c); return { ok: true };
  });
}
/** An agent read an answer and says what it seems to mean. The status changes only when a person agrees. */
export async function suggestStatus(ws: string, by: string, id: string, status: "approved" | "rejected" | "operational" | "ended", why: string) {
  const w = line(500).min(5).parse(why), p = await getPartner(ws, id); if (p.status === status) throw new AppError("SAME", "It already has this status", 409);
  await q(`UPDATE partners SET suggested=$2, suggested_why=$3, updated_at=now() WHERE id=$1`, [id, status, w]); await event(ws, id, "suggested", `Seems to be "${STATUSES[status]}": ${w}`, by); return { ok: true };
}
export async function answerSuggestion(ws: string, userId: string, id: string, yes: boolean) {
  const p = await getPartner(ws, id); if (!p.suggested) return { ok: true };
  if (yes) return setStatus(ws, userId, id, { status: p.suggested, basis: p.suggested_why! });
  await q(`UPDATE partners SET suggested=NULL, suggested_why=NULL WHERE id=$1`, [id]); await event(ws, id, "suggested", "You said this is not so", person(userId)); return { ok: true };
}

// ---- terms and agreements ----------------------------------------------------------------------------
const flat = (s: string) => s.normalize("NFKC").toLowerCase().replace(/[’‘]/g, "'").replace(/[“”]/g, '"').replace(/\s+/g, " ").trim();
export const TermInput = z.object({ term: z.enum(TERM_KEYS), answer: z.enum(["yes", "limited", "no", "stated"]), detail: line(500).min(1), quote: line(1000).default(""), source: line(500).default("") }).strict();
export async function recordTerm(ws: string, by: string, id: string, raw: unknown) {
  const t = TermInput.parse(raw), p = await getPartner(ws, id);
  let source = "You entered this";
  if (!isPerson(by)) {
    // An agent's answer stands only with words that really are in the page or the agreement.
    if (flat(t.quote).length < 8) throw new AppError("NEEDS_QUOTE", "Give the exact words this comes from", 422);
    const text = t.source === "agreement" ? p.agreement : (await q1<{ page_text: string }>(`SELECT page_text FROM partner_evidence WHERE partner_id=$1 AND url=$2`, [id, t.source]))?.page_text;
    if (!text) throw new AppError("UNKNOWN_SOURCE", 'The source is "agreement" or the address of a page that was read', 422);
    if (!flat(text).includes(flat(t.quote))) throw new AppError("QUOTE_NOT_FOUND", "These words are not in the source. If it does not say it, leave the question open", 422);
    const mine = await q1<{ recorded_by: string }>(`SELECT recorded_by FROM partner_terms WHERE partner_id=$1 AND term=$2`, [id, t.term]); if (mine && isPerson(mine.recorded_by)) throw new AppError("OWNER_SAID", "The owner answered this. Tell the owner if you read something else", 409);
    source = t.source;
  }
  await q(`INSERT INTO partner_terms(workspace_id, partner_id, term, answer, detail, quote, source, recorded_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT (partner_id, term) DO UPDATE SET answer=$4, detail=$5, quote=$6, source=$7, recorded_by=$8, updated_at=now()`, [ws, id, t.term, t.answer, t.detail, t.quote || null, source, by]);
  await event(ws, id, "terms", `${TERMS[t.term].title} ${t.detail}`, by); return { ok: true };
}
/** The text of an agreement, pasted by a person. Torch reads it and explains it; it never accepts or signs one. */
export async function saveAgreement(ws: string, userId: string, id: string, raw: unknown) {
  const i = z.object({ title: line(160).min(2), text: line(60_000).min(50, "Paste the text of the agreement") }).strict().parse(raw); await getPartner(ws, id);
  await tx(async (c) => { await q(`UPDATE partners SET agreement=$3, agreement_title=$4, updated_at=now() WHERE workspace_id=$1 AND id=$2`, [ws, id, i.text, i.title], c); await q(`DELETE FROM partner_terms WHERE partner_id=$1 AND source='agreement'`, [id], c); await event(ws, id, "agreement", `You added the agreement "${i.title}"`, person(userId), {}, c); }); return { ok: true };
}

// ---- messages ----------------------------------------------------------------------------------------
export const OPT_OUT = 'If this is not for you, answer "no" and we will not write again.';
export const DraftInput = z.object({ kind: z.enum(["application", "proposal", "reply", "follow_up", "renewal"]), way: z.enum(["email", "form"]).default("email"), subject: line(200).min(2), body: line(5800).min(20), factIds: z.array(z.string().uuid()).max(20).default([]) }).strict();
async function chosen(ws: string, ids: string[], c?: PoolClient) {
  const list = ids.length ? await q<Fact>(`SELECT id, topic, label, value, source, share, confirmed_at, created_by FROM partner_facts WHERE workspace_id=$1 AND id=ANY($2::uuid[]) ORDER BY topic, label`, [ws, ids], c) : [];
  if (list.length !== new Set(ids).size) throw notFound("Fact");
  for (const f of list) { if (!f.confirmed_at) throw new AppError("NOT_CONFIRMED", `The owner has not confirmed "${f.label}"`, 409); if (f.share === "never") throw new AppError("PRIVATE_FACT", `"${f.label}" must not leave your business`, 409); }
  return list;
}
const OPEN_FOR: Record<Message["kind"], Status[]> = { application: ["found", "proposed"], proposal: ["found", "proposed", "submitted", "approved"], reply: ["submitted", "approved", "operational"], follow_up: ["submitted"], renewal: ["approved", "operational"] };
export async function draftMessage(ws: string, by: string, partnerId: string, raw: unknown, messageId?: string): Promise<{ id: string; version: number; subject: string; body: string; problems: string[]; shares: string[] }> {
  const i = DraftInput.parse(raw);
  return tx(async (c) => {
    const p = await getPartner(ws, partnerId, c, true), facts = await chosen(ws, i.factIds, c), brand = (await q1<{ name: string }>(`SELECT name FROM workspaces WHERE id=$1`, [ws], c))!.name;
    const never = await partnerBlock(ws, p, c); if (never) throw new AppError("NOT_ALLOWED_NOW", never, 409);
    if (!OPEN_FOR[i.kind].includes(p.status)) throw new AppError("WRONG_TIME", `This does not fit a partner with the status "${STATUSES[p.status]}"`, 409);
    const body = i.way === "email" && ["application", "proposal"].includes(i.kind) && !i.body.includes(OPT_OUT) ? `${i.body}\n\n${OPT_OUT}` : i.body;
    // What they told us, and what a person entered, may be repeated to them.
    const theirs = await q<{ t: string }>(`SELECT COALESCE(quote, detail) t FROM partner_terms WHERE partner_id=$1`, [partnerId], c);
    const problems = problemsIn(`${i.subject}\n${body}`, [brand, p.name, p.host ?? "", p.contact_name ?? "", ...facts.flatMap((f) => [f.label, f.value]), ...theirs.map((x) => x.t)]), json = JSON.stringify(facts.map((f) => ({ id: f.id, label: f.label, value: f.value })));
    const was = messageId ? await q1<{ id: string }>(`SELECT id FROM partner_messages WHERE partner_id=$1 AND id=$2 AND status IN ('draft','failed') FOR UPDATE`, [partnerId, messageId], c) : await q1<{ id: string }>(`SELECT id FROM partner_messages WHERE partner_id=$1 AND kind=$2 AND status='draft' ORDER BY created_at DESC LIMIT 1 FOR UPDATE`, [partnerId, i.kind], c);
    if (was && !messageId && isPerson(by)) throw new AppError("DRAFT_WAITS", "A message of this kind is already waiting. Change that one, or drop it", 409);
    if (messageId && !was) throw new AppError("NOT_POSSIBLE", "This message cannot be changed any more", 409);
    const r = was ? (await q1<{ id: string; version: number }>(`UPDATE partner_messages SET kind=$2, way=$3, subject=$4, body=$5, facts=$6, problems=$7, version=version+1, status='draft', approved_by=NULL, approved_at=NULL, note=NULL, created_by=$8, updated_at=now() WHERE id=$1 RETURNING id, version`, [was.id, i.kind, i.way, i.subject, body, json, problems, by], c))!
      : (await q1<{ id: string; version: number }>(`INSERT INTO partner_messages(workspace_id, partner_id, kind, way, subject, body, facts, problems, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id, version`, [ws, partnerId, i.kind, i.way, i.subject, body, json, problems, by], c))!;
    if (p.status === "found") await q(`UPDATE partners SET status='proposed', status_at=now(), status_by=$2, updated_at=now() WHERE id=$1`, [partnerId, by], c);
    await event(ws, partnerId, "draft", `${was ? "Changed" : "Wrote"} "${i.subject}". Nothing was sent`, by, {}, c);
    return { ...r, subject: i.subject, body, problems, shares: facts.map((f) => f.label) };
  });
}
/** A person read the marked words and says that they are true. */
export async function acceptWording(ws: string, userId: string, id: string, version: number) {
  const m = await q1<{ partner_id: string; subject: string }>(`UPDATE partner_messages SET problems='{}', updated_at=now() WHERE workspace_id=$1 AND id=$2 AND version=$3 AND status='draft' RETURNING partner_id, subject`, [ws, id, version]); if (!m) throw new AppError("CHANGED", "The message changed. Read it again", 409);
  await event(ws, m.partner_id, "draft", `You said that the marked words in "${m.subject}" are true`, person(userId)); return { ok: true };
}
const dropDrafts = (c: PoolClient, partnerId: string, note: string, kind?: string) => q(`WITH m AS (UPDATE partner_messages SET status='cancelled', note=$2, updated_at=now() WHERE partner_id=$1 AND status IN ('draft','queued') AND ($3::text IS NULL OR kind=$3) RETURNING id) UPDATE outbound_messages SET status='skipped', reason=$2 WHERE partner_message_id IN (SELECT id FROM m) AND status='queued'`, [partnerId, note, kind ?? null], c);
export async function dropDraft(ws: string, userId: string, id: string) {
  return tx(async (c) => {
    const m = await q1<{ partner_id: string; subject: string }>(`UPDATE partner_messages SET status='cancelled', note='You dropped it', updated_at=now() WHERE workspace_id=$1 AND id=$2 AND status IN ('draft','queued','failed') RETURNING partner_id, subject`, [ws, id], c); if (!m) throw new AppError("NOT_POSSIBLE", "It is too late to drop this message", 409);
    // The sending job locks the row that it sends. If it was faster, the message is on its way and is not dropped.
    const o = await q1<{ status: string }>(`SELECT status FROM outbound_messages WHERE partner_message_id=$1 FOR UPDATE`, [id], c); if (o && !["queued", "blocked", "failed", "skipped", "bounced"].includes(o.status)) throw new AppError("NOT_POSSIBLE", "It is too late to drop this message", 409);
    await q(`UPDATE outbound_messages SET status='skipped', reason='Dropped before it was sent' WHERE partner_message_id=$1 AND status='queued'`, [id], c);
    await event(ws, m.partner_id, "draft", `Dropped "${m.subject}"`, person(userId), {}, c); return { ok: true };
  });
}

/** Somebody in this business said "never contact them", on a card of this partner or under the same name. */
export async function partnerBlock(ws: string, p: { id: string | null; name: string }, c?: PoolClient): Promise<string | null> {
  return (await q1(`SELECT 1 FROM listen_cards WHERE workspace_id=$1 AND no_contact AND (partner_id=$2 OR lower(person)=lower($3)) LIMIT 1`, [ws, p.id, p.name], c)) ? `${p.name} is marked as not to be contacted, in Listening` : null;
}
/** Everything that must still hold when a person approves, and again in the moment of sending. */
async function mayWrite(c: PoolClient, ws: string, p: Partner, m: Message): Promise<string | null> {
  if (["rejected", "ended"].includes(p.status)) return `This partner has the status "${STATUSES[p.status]}"`;
  const never = await partnerBlock(ws, p, c); if (never) return never;
  if (m.problems.length) return "Some words in the message are not covered by confirmed facts";
  if (m.way === "email") { if (!p.contact_email) return "There is no email address for this partner"; if (await isSuppressed(ws, "email", p.contact_email, c)) return "This address does not want messages from you, or messages to it come back"; }
  const now = await q<Fact>(`SELECT id, topic, label, value, source, share, confirmed_at, created_by FROM partner_facts WHERE workspace_id=$1 AND id=ANY($2::uuid[])`, [ws, m.facts.map((f) => f.id)], c);
  const gone = m.facts.find((f) => !now.some((x) => x.id === f.id && x.value === f.value && x.confirmed_at && x.share !== "never")); if (gone) return `"${gone.label}" changed since the message was written`;
  const past = (await q1<{ cold: number; follow: number; reached: boolean; answered: boolean }>(`SELECT count(*) FILTER (WHERE kind IN ('application','proposal') AND COALESCE(sent_at, approved_at) > now() - interval '14 days')::int cold, count(*) FILTER (WHERE kind='follow_up')::int follow, count(*) > 0 reached,
     EXISTS (SELECT 1 FROM partner_events e WHERE e.partner_id=$1 AND e.kind='reply' AND e.at > (SELECT max(COALESCE(sent_at, approved_at)) FROM partner_messages x WHERE x.partner_id=$1 AND x.id<>$2 AND x.status IN ('queued','sent','unclear'))) answered FROM partner_messages WHERE partner_id=$1 AND id<>$2 AND status IN ('queued','sent','unclear')`, [p.id, m.id], c))!;
  if (["application", "proposal"].includes(m.kind) && past.cold && !past.answered) return "You wrote to them in the last 14 days and they have not answered yet";
  if (m.kind === "follow_up" && past.answered) return "They answered. Write a reply instead";
  if (m.kind === "follow_up" && past.follow >= 2) return "You reminded them twice already";
  return null;
}
/** What a person approves: this recipient, this text and these facts. Anything else is refused. */
export const SendInput = z.object({ messageId: z.string().uuid(), version: z.number().int(), to: z.string().max(254), subject: z.string().max(200), body: z.string().max(6000), shares: z.array(z.string().max(80)).max(20) }).strict();
export async function sendMessage(ws: string, userId: string, raw: unknown) {
  const i = SendInput.parse(raw);
  return tx(async (c) => {
    const m0 = await q1<{ partner_id: string }>(`SELECT partner_id FROM partner_messages WHERE workspace_id=$1 AND id=$2`, [ws, i.messageId], c); if (!m0) throw notFound("Message");
    const p = await getPartner(ws, m0.partner_id, c, true), m = (await q1<Message>(`SELECT * FROM partner_messages WHERE id=$1 FOR UPDATE`, [i.messageId], c))!;
    if (m.status !== "draft") throw new AppError("ALREADY_DECIDED", "This message was already sent or dropped", 409);
    if (m.way !== "email") throw new AppError("BY_HAND", "This goes into the partner's own form. Fill it in yourself, then say that you sent it", 409);
    if (m.version !== i.version || m.subject !== i.subject || m.body !== i.body || p.contact_email !== i.to || JSON.stringify(m.facts.map((f) => f.label)) !== JSON.stringify(i.shares)) throw new AppError("CHANGED", "The message, its facts or the recipient changed. Read it again", 409);
    const no = await mayWrite(c, ws, p, m); if (no) throw new AppError("NOT_ALLOWED_NOW", no, 409);
    const ch = await q1<{ id: string; status: string; provider: string }>(`SELECT id, status, provider FROM messaging_channels WHERE workspace_id=$1 AND channel='email'`, [ws], c); if (!ch || ch.status !== "ready") throw new AppError("CHANNEL_NOT_READY", "Set up email in Messages first", 409);
    await q(`SELECT 1 FROM messaging_channels WHERE id=$1 FOR UPDATE`, [ch.id], c);
    if ((await q1<{ n: number }>(`SELECT count(*)::int n FROM partner_messages WHERE workspace_id=$1 AND way='email' AND approved_at > now() - interval '1 day' AND status IN ('queued','sent','unclear')`, [ws], c))!.n >= 20) throw new AppError("LIMIT", "At most 20 partner messages a day. This keeps your address in good standing", 429);
    const { contact } = await upsertContact(ws, person(userId), { email: p.contact_email!, name: p.contact_name, company: p.name }, "owner", c), simulated = ch.provider === "simulated";
    await q(`UPDATE partners SET contact_id=$2, next_step=NULL, next_on=NULL, updated_at=now() WHERE id=$1`, [p.id, contact.id], c);
    await q(`UPDATE partner_messages SET status='queued', sent_to=$2, simulated=$3, approved_by=$4, approved_at=now(), updated_at=now() WHERE id=$1`, [m.id, p.contact_email, simulated, userId], c);
    const thread = await q1<{ id: string }>(`SELECT id FROM inbox_threads WHERE workspace_id=$1 AND contact_id=$2 AND channel='email'`, [ws, contact.id], c);
    await q(`UPDATE outbound_messages SET partner_message_id=NULL WHERE partner_message_id=$1 AND status IN ('blocked','skipped','failed','bounced','complained')`, [m.id], c);
    await q(`INSERT INTO outbound_messages(workspace_id, channel, contact_id, thread_id, purpose, address, subject, body, status, provider, simulated, token, partner_message_id) VALUES ($1,'email',$2,$3,'service',$4,$5,$6,'queued',$7,$8,$9,$10)`, [ws, contact.id, thread?.id ?? null, p.contact_email, m.subject, m.body, ch.provider, simulated, randomToken(18).replace(/[^A-Za-z0-9_-]/g, ""), m.id], c);
    await event(ws, p.id, "approved_text", `You approved "${m.subject}" to ${p.contact_email}${m.facts.length ? `, with ${m.facts.map((f) => f.label).join(", ")}` : ""}`, person(userId), { simulated }, c);
    await audit({ workspaceId: ws, actor: person(userId), action: "partner.send_approved", entityType: "partner_message", entityId: m.id, metadata: { partnerId: p.id, version: m.version, facts: m.facts.map((f) => f.id), simulated } }, c);
    return { ok: true, simulated };
  });
}
/** Called by the sending job in the moment of sending. */
export async function mayStillSendPartner(c: PoolClient, ws: string, id: string, address: string): Promise<string | null> {
  const m = await q1<Message>(`SELECT * FROM partner_messages WHERE id=$1 AND workspace_id=$2`, [id, ws], c); if (!m) return "The message was removed"; if (m.status !== "queued") return "The message was dropped";
  const p = await getPartner(ws, m.partner_id, c); if (p.contact_email !== address) return "The partner's address changed after you approved"; return mayWrite(c, ws, p, m);
}
/** Brings the result of sending back to the partner. Safe to run again: it only acts on a difference. */
export async function settleMessages() {
  const rows = await q<{ id: string; ws: string }>(`SELECT m.id, m.workspace_id ws FROM partner_messages m JOIN outbound_messages o ON o.partner_message_id=m.id WHERE (m.status='queued' AND o.status NOT IN ('queued','sending')) OR (m.status='unclear' AND o.status <> 'unclear') OR (m.status='sent' AND o.status IN ('bounced','complained','failed')) LIMIT 200`);
  for (const { id, ws } of rows) await tx(async (c) => {
    const m = await q1<Message>(`SELECT * FROM partner_messages WHERE id=$1 AND status IN ('queued','unclear','sent') FOR UPDATE`, [id], c), o = await q1<{ status: string; reason: string | null; simulated: boolean; sent_at: Date | null; address: string }>(`SELECT status, reason, simulated, sent_at, address FROM outbound_messages WHERE partner_message_id=$1`, [id], c); if (!m || !o) return;
    const to: Message["status"] = ["sent", "delivered", "read"].includes(o.status) ? "sent" : o.status === "unclear" ? "unclear" : "failed"; if (to === m.status) return;
    await q(`UPDATE partner_messages SET status=$2, sent_at=CASE WHEN $2='failed' THEN NULL ELSE $3::timestamptz END, simulated=$4, note=$5, updated_at=now() WHERE id=$1`, [id, to, o.sent_at, o.simulated, to === "sent" ? null : o.reason], c);
    const p = await getPartner(ws, m.partner_id, c, true), cold = ["application", "proposal"].includes(m.kind);
    if (to === "sent") {
      await event(ws, p.id, "sent", o.simulated ? `Practice only: "${m.subject}" was not really sent, because your email is in practice mode` : `Sent "${m.subject}" to ${o.address}`, "system", { simulated: o.simulated }, c);
      if (!o.simulated && cold && ["found", "proposed"].includes(p.status)) await q(`UPDATE partners SET status='submitted', status_basis=$2, status_by='system', status_at=now(), next_step='Wait for their answer', next_on=(now() + interval '7 days')::date, updated_at=now() WHERE id=$1`, [p.id, `Your email "${m.subject}" was sent to ${o.address}`], c);
    } else {
      const say = to === "unclear" ? `It is not clear whether "${m.subject}" arrived. Torch will not send it again by itself` : `"${m.subject}" did not reach ${o.address}: ${o.reason ?? o.status}`;
      await event(ws, p.id, to, say, "system", { simulated: o.simulated }, c); await notify({ workspaceId: ws, severity: "warning", kind: "partner_message", message: `${p.name}: ${say}`, entityType: "partner", entityId: p.id }, c);
      // Nothing was submitted if their mailbox refused it.
      if (to === "failed" && m.status === "sent" && p.status === "submitted" && p.status_by === "system") await q(`UPDATE partners SET status='proposed', status_basis=NULL, status_by=NULL, status_at=now(), next_step='Find another address', next_on=NULL, updated_at=now() WHERE id=$1`, [p.id], c);
      else await q(`UPDATE partners SET next_step=$2, next_on=now()::date, updated_at=now() WHERE id=$1`, [p.id, to === "unclear" ? "Look in your sent mail whether it left" : "Look why the message did not arrive"], c);
    }
  });
  return rows.length;
}
/** A person looked and knows whether an unclear message left. */
export async function settleUnclear(ws: string, userId: string, id: string, arrived: boolean) {
  return tx(async (c) => {
    const m0 = await q1<{ partner_id: string }>(`SELECT partner_id FROM partner_messages WHERE workspace_id=$1 AND id=$2`, [ws, id], c); if (!m0) throw notFound("Message");
    const p = await getPartner(ws, m0.partner_id, c, true), m = await q1<Message>(`SELECT * FROM partner_messages WHERE id=$1 AND status='unclear' FOR UPDATE`, [id], c); if (!m) throw new AppError("NOT_POSSIBLE", "This is already settled", 409);
    await q(`UPDATE partner_messages SET status=$2, note=$3, updated_at=now() WHERE id=$1`, [id, arrived ? "sent" : "failed", arrived ? "You found it in your sent mail" : "You found that it did not leave"], c); await q(`UPDATE outbound_messages SET status=$2, reason='Settled by a person' WHERE partner_message_id=$1`, [id, arrived ? "sent" : "failed"], c);
    if (arrived && ["application", "proposal"].includes(m.kind) && ["found", "proposed"].includes(p.status)) await q(`UPDATE partners SET status='submitted', status_basis=$2, status_by=$3, status_at=now(), next_step='Wait for their answer', next_on=(now() + interval '7 days')::date WHERE id=$1`, [p.id, `You found "${m.subject}" in your sent mail`, person(userId)], c);
    else await q(`UPDATE partners SET next_step=$2, next_on=NULL WHERE id=$1`, [p.id, arrived ? "Wait for their answer" : "Send the message again"], c);
    await event(ws, p.id, "sent", arrived ? `You found that "${m.subject}" left` : `You found that "${m.subject}" did not leave`, person(userId), {}, c); return { ok: true };
  });
}
/** A person filled in the partner's own form. Torch never passes a CAPTCHA or signs in there. */
export async function sentByHand(ws: string, userId: string, id: string, version: number) {
  return tx(async (c) => {
    const m0 = await q1<{ partner_id: string }>(`SELECT partner_id FROM partner_messages WHERE workspace_id=$1 AND id=$2`, [ws, id], c); if (!m0) throw notFound("Message"); const p = await getPartner(ws, m0.partner_id, c, true);
    const never = await partnerBlock(ws, p, c); if (never) throw new AppError("NOT_ALLOWED_NOW", never, 409);
    const m = await q1<Message>(`UPDATE partner_messages SET status='sent', sent_at=now(), approved_by=$3, approved_at=now(), note='You sent this yourself', simulated=false, updated_at=now() WHERE id=$1 AND version=$2 AND status='draft' RETURNING *`, [id, version, userId], c); if (!m) throw new AppError("CHANGED", "The message changed or was already sent. Read it again", 409);
    if (["application", "proposal"].includes(m.kind) && ["found", "proposed"].includes(p.status)) await q(`UPDATE partners SET status='submitted', status_basis=$2, status_by=$3, status_at=now(), next_step='Wait for their answer', next_on=(now() + interval '7 days')::date, updated_at=now() WHERE id=$1`, [p.id, `You sent "${m.subject}" yourself`, person(userId)], c);
    await event(ws, p.id, "sent", `You sent "${m.subject}" yourself`, person(userId), {}, c); return { ok: true };
  });
}

// ---- answers -----------------------------------------------------------------------------------------
async function answered(c: PoolClient, ws: string, p: { id: string; name: string }, text: string, actor: string, simulated: boolean) {
  await dropDrafts(c, p.id, "They answered", "follow_up"); await event(ws, p.id, "reply", `They wrote: ${text}`, actor, { simulated }, c);
  await q(`UPDATE partners SET next_step='Read their answer', next_on=now()::date, updated_at=now() WHERE id=$1`, [p.id], c);
}
/** The inbox received a message. If the sender is a partner, the partner page shows it and reminders stop. */
export async function partnerWrote(c: PoolClient, ws: string, contactId: string, email: string | null, text: string, simulated: boolean) {
  const list = await q<{ id: string; name: string }>(`SELECT id, name FROM partners WHERE workspace_id=$1 AND (contact_id=$2 OR contact_email=$3) FOR UPDATE`, [ws, contactId, email], c);
  for (const p of list) { await answered(c, ws, p, text, "partner", simulated); await notify({ workspaceId: ws, severity: "info", kind: "partner_reply", message: `${simulated ? "[Practice] " : ""}${p.name} answered`, entityType: "partner", entityId: p.id }, c); }
}
export async function pasteReply(ws: string, userId: string, id: string, text: string) {
  const t = line(3900).min(2).parse(text); await tx(async (c) => answered(c, ws, await getPartner(ws, id, c, true), t, person(userId), false)); return { ok: true };
}

// ---- reading -----------------------------------------------------------------------------------------
export const listPartners = (ws: string, f: { status?: string; kind?: string } = {}) => q<Partner & { terms: number; open_draft: boolean }>(`SELECT ${P}, (SELECT count(*)::int FROM partner_terms t WHERE t.partner_id=p.id) terms, EXISTS (SELECT 1 FROM partner_messages m WHERE m.partner_id=p.id AND m.status='draft') open_draft FROM partners p WHERE workspace_id=$1 AND ($2::text IS NULL OR status=$2) AND ($3::text IS NULL OR kind=$3)
  ORDER BY (suggested IS NOT NULL) DESC, next_on NULLS LAST, score DESC NULLS LAST, updated_at DESC LIMIT 500`, [ws, f.status ?? null, f.kind ?? null]);
export async function partnerDetails(ws: string, id: string) {
  const partner = await getPartner(ws, id);
  const [evidence, terms, messages, events, results, offer] = await Promise.all([
    q<Evidence>(`SELECT id, url, http_status, title, page_text, links, read_at FROM partner_evidence WHERE partner_id=$1 ORDER BY read_at DESC LIMIT 20`, [id]), q<TermRow>(`SELECT term, answer, detail, quote, source, recorded_by FROM partner_terms WHERE partner_id=$1`, [id]),
    q<Message>(`SELECT * FROM partner_messages WHERE partner_id=$1 AND status <> 'cancelled' ORDER BY created_at DESC LIMIT 30`, [id]), q<{ kind: string; summary: string; actor: string; simulated: boolean; at: Date }>(`SELECT kind, summary, actor, simulated, at FROM partner_events WHERE partner_id=$1 ORDER BY at DESC, id DESC LIMIT 60`, [id]),
    q<{ month: string; currency: string; source: string; orders: number; sales: string; earned: string }>(`SELECT month::text, currency, source, orders, sales::text, earned::text FROM partner_results WHERE partner_id=$1 ORDER BY month DESC LIMIT 24`, [id]), q1<{ status: string; mode: string; provider_ref: string | null; note: string | null; updated_at: Date }>(`SELECT status, mode, provider_ref, note, updated_at FROM infarate_offers WHERE partner_id=$1`, [id]),
  ]);
  return { partner, evidence, terms, messages, events, results, offer, ready: readiness(partner, terms) };
}
/** What is still missing before real work can start. Worked out from what is recorded, so nobody keeps a list. */
export function readiness(p: Partner, terms: TermRow[]) {
  const has = (t: Term) => terms.find((x) => x.term === t), open = PLATFORM.filter((t) => !has(t)), no = PLATFORM.filter((t) => has(t)?.answer === "no");
  const steps = [{ what: "Their website, read and checked", done: p.site_ok === true }, { what: "An email address", done: Boolean(p.contact_email) }, { what: "What you earn", done: Boolean(has("commission")) }, { what: "How they pay you", done: Boolean(has("payout")) }, { what: "The agreement", done: Boolean(p.agreement) }, { what: "Their yes", done: ["approved", "operational"].includes(p.status) }];
  return { steps, platform: { open, no, verdict: no.length ? "blocked" as const : open.length ? "unknown" as const : "possible" as const } };
}
export async function compare(ws: string, ids: string[]) {
  const list = await Promise.all(ids.map((id) => getPartner(ws, id))), rows = await q<TermRow & { partner_id: string }>(`SELECT partner_id, term, answer, detail, quote, source, recorded_by FROM partner_terms WHERE workspace_id=$1 AND partner_id=ANY($2::uuid[])`, [ws, ids]);
  return { partners: list.map((p) => ({ id: p.id, name: p.name, kind: KINDS[p.kind], status: STATUSES[p.status], score: p.score })), rows: TERM_KEYS.map((term) => ({ term, title: TERMS[term].title, answers: list.map((p) => { const r = rows.find((x) => x.partner_id === p.id && x.term === term); return r ? { answer: r.answer, detail: r.detail } : null; }) })) };
}
export async function due(ws: string) {
  const today = await q1<{ d: string }>(`SELECT (now() AT TIME ZONE timezone)::date::text d FROM workspaces WHERE id=$1`, [ws]);
  return (await listPartners(ws)).filter((p) => p.suggested || (p.next_on && p.next_on <= today!.d) || (p.open_draft && !["rejected", "ended"].includes(p.status)) || (p.renews_on && p.status === "operational" && +new Date(p.renews_on) - +new Date(today!.d) <= 30 * 86400_000))
    .map((p) => ({ id: p.id, name: p.name, status: p.status, step: p.suggested ? `Say whether this is right: ${STATUSES[p.suggested]}` : p.next_on && p.next_on <= today!.d && p.next_step ? p.next_step : p.open_draft ? "Read the message and send it" : p.renews_on ? `Renews on ${p.renews_on}` : p.next_step ?? "Look at it", on: p.next_on }));
}
export const ResultInput = z.object({ month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/), currency: z.string().regex(/^[A-Z]{3}$/), orders: z.number().int().min(0).max(1e8), sales: z.number().int().min(0).max(1e14), earned: z.number().int().min(0).max(1e14) }).strict();
export async function saveResult(ws: string, partnerId: string, raw: unknown, source: "owner" | "infarate", c?: PoolClient) {
  const r = ResultInput.parse(raw); await getPartner(ws, partnerId, c); if (`${r.month}-01` > new Date().toISOString().slice(0, 10)) throw new AppError("FUTURE", "This month has not started", 422);
  await q(`INSERT INTO partner_results(workspace_id, partner_id, month, currency, source, orders, sales, earned) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT (partner_id, month, currency, source) DO UPDATE SET orders=$6, sales=$7, earned=$8, updated_at=now()`, [ws, partnerId, `${r.month}-01`, r.currency, source, r.orders, r.sales, r.earned], c); return { ok: true };
}

// ---- by itself, every hour ---------------------------------------------------------------------------
export async function partnerTick() {
  let reminders = 0, renewals = 0;
  // A partner who did not answer for a week: the reminder is written without AI and waits for one tap.
  const quiet = await q<{ id: string; ws: string; name: string; contact_name: string | null; brand: string; subject: string; follow: number }>(`SELECT p.id, p.workspace_id ws, p.name, p.contact_name, w.name brand, l.subject, (SELECT count(*)::int FROM partner_messages f WHERE f.partner_id=p.id AND f.kind='follow_up' AND f.status IN ('sent','unclear')) follow
    FROM partners p JOIN workspaces w ON w.id=p.workspace_id AND w.status='ACTIVE' JOIN LATERAL (SELECT subject, sent_at, way FROM partner_messages m WHERE m.partner_id=p.id AND m.status='sent' AND NOT m.simulated ORDER BY sent_at DESC LIMIT 1) l ON true
    WHERE p.status='submitted' AND l.sent_at < now() - interval '7 days' AND p.contact_email IS NOT NULL AND p.suggested IS NULL AND p.next_step IS DISTINCT FROM 'No answer after two reminders. Close it, or call them'
      AND NOT EXISTS (SELECT 1 FROM partner_messages d WHERE d.partner_id=p.id AND (d.status IN ('draft','queued','unclear') OR (d.kind='follow_up' AND d.status='cancelled' AND d.updated_at > l.sent_at)))
      AND NOT EXISTS (SELECT 1 FROM partner_events e WHERE e.partner_id=p.id AND e.kind='reply' AND e.at > l.sent_at) LIMIT 100`);
  for (const p of quiet) {
    if (p.follow >= 2) { await q(`UPDATE partners SET next_step='No answer after two reminders. Close it, or call them', next_on=now()::date WHERE id=$1`, [p.id]); continue; }
    const first = p.contact_name?.trim().split(/\s+/)[0], subject = `Re: ${p.subject.replace(/^(re: )+/i, "")}`.slice(0, 200);
    try { await draftMessage(p.ws, "system", p.id, { kind: "follow_up", subject, body: `Hello${first ? ` ${first}` : ""},\n\nI wrote to you a little while ago and wanted to ask whether you had time to look at it. If someone else decides about this, please tell me whom I can write to.\n\n${OPT_OUT}\n\n${p.brand}` }); } catch (e) { if (e instanceof AppError) continue; throw e; }
    await q(`UPDATE partner_messages SET problems='{}' WHERE partner_id=$1 AND kind='follow_up' AND status='draft' AND created_by='system'`, [p.id]);
    await q(`UPDATE partners SET next_step='Read the reminder and send it', next_on=now()::date WHERE id=$1`, [p.id]); await notify({ workspaceId: p.ws, severity: "info", kind: "partner_follow_up", message: `${p.name} has not answered. A short reminder is ready to send`, entityType: "partner", entityId: p.id }); reminders++;
  }
  const renew = await q<{ id: string; ws: string; name: string; on: string }>(`UPDATE partners p SET renewal_told=p.renews_on, next_step='Decide about the renewal', next_on=now()::date, updated_at=now() FROM workspaces w WHERE w.id=p.workspace_id AND w.status='ACTIVE' AND p.status IN ('approved','operational') AND p.renews_on BETWEEN now()::date AND now()::date + 30 AND p.renewal_told IS DISTINCT FROM p.renews_on RETURNING p.id, p.workspace_id ws, p.name, p.renews_on::text "on"`);
  for (const p of renew) { renewals++; await event(p.ws, p.id, "next", `The partnership renews or ends on ${p.on}`, "system"); await notify({ workspaceId: p.ws, severity: "warning", kind: "partner_renewal", message: `The partnership with ${p.name} renews or ends on ${p.on}`, entityType: "partner", entityId: p.id }); }
  const infarate = await (await import("./infarate")).infarateTick();
  return { reminders, renewals, infarate };
}
