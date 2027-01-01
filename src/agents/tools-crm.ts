import { z } from "zod";
import { q } from "@/lib/db";
import { actor, def, Empty, guarded, ok, uuid } from "./tools-kit";
import { tagsAdded, consentState, createDeal, getContact, LIFECYCLES, logInteraction, masked, moveDeal, pipeline, rescore, saveSegment, searchContacts, SegmentRules, segmentContacts, timeline } from "@/domain/customers";

// ---- CRM: customer records (agents see masked contact details only) ------------------------
def({
  id: "crm_find_contacts", title: "Find contacts", permission: "read", gives: ["[]", "id", "name", "company", "email", "phone", "lifecycle", "score", "tags", "lastActivityAt"],
  input: z.object({ query: z.string().trim().max(80).optional(), lifecycle: z.enum(LIFECYCLES).optional(), tag: z.string().max(30).optional(), minScore: z.number().int().optional(), limit: z.number().int().min(1).max(50).default(20) }).strict(),
  description: "Searches the brand's contacts. Returns masked email/phone, lifecycle, lead score and tags. Full contact details are never shown to agents.",
  async run(ctx, i) { const r = await searchContacts(ctx.workspaceId, i); return ok(r.map(masked), `${r.length} contact(s)`); },
});
def({
  id: "crm_contact", title: "Contact profile", permission: "read", input: z.object({ contactId: uuid }).strict(),
  description: "One contact's masked profile: lifecycle, score with its explanation, consent state per channel/purpose, recent interactions and deals.",
  run: (ctx, i) => guarded(async () => {
    const c = await getContact(ctx.workspaceId, i.contactId);
    const why = await rescore(c.id);
    const consents = (await consentState(c.id)).map((x) => ({ channel: x.channel, purpose: x.purpose, status: x.status, since: x.recorded_at }));
    const deals = await q(`SELECT id, title, stage, value::text, currency FROM deals WHERE contact_id=$1 ORDER BY created_at DESC LIMIT 10`, [c.id]);
    return ok({ ...masked(c), birthday: c.birthday, scoreExplanation: why.parts, consents, recent: (await timeline(ctx.workspaceId, c.id, 15)).map((t) => ({ kind: t.kind, summary: t.summary, at: t.occurred_at })), deals }, `Profile of ${c.name ?? "contact"}`);
  }),
});
def({
  id: "crm_add_note", title: "Add a note to a contact", permission: "draft", input: z.object({ contactId: uuid, note: z.string().trim().min(3).max(500) }).strict(),
  description: "Adds a factual note to the contact's timeline (e.g. a summary of a conversation). Never record sensitive personal data such as health, religion or finances.",
  run: (ctx, i) => guarded(async () => { await getContact(ctx.workspaceId, i.contactId); await logInteraction(ctx.workspaceId, i.contactId, "note", `${actor(ctx)}: ${i.note}`); return ok({ contactId: i.contactId }, "Note added"); }),
});
def({
  id: "crm_tag_contacts", title: "Tag contacts", permission: "draft",
  input: z.object({ contactIds: z.array(uuid).min(1).max(100), add: z.array(z.string().trim().toLowerCase().regex(/^[a-z0-9][a-z0-9 _-]{0,29}$/)).max(5).default([]), remove: z.array(z.string().max(30)).max(5).default([]) }).strict(),
  description: "Adds or removes organisational tags on contacts in this brand (e.g. 'webinar-2027', 'vip').",
  async run(ctx, i) {
    const before = await q<{ id: string; tags: string[] }>(`SELECT id, tags FROM contacts WHERE workspace_id=$1 AND id = ANY($2::uuid[])`, [ctx.workspaceId, i.contactIds]);
    const r = await q<{ id: string }>(`UPDATE contacts SET tags=ARRAY(SELECT DISTINCT t FROM unnest(tags || $3::text[]) t WHERE NOT t = ANY($4::text[])), updated_at=now() WHERE workspace_id=$1 AND id = ANY($2::uuid[]) RETURNING id`, [ctx.workspaceId, i.contactIds, i.add, i.remove]);
    for (const b of before) await tagsAdded(ctx.workspaceId, b.id, i.add.filter((t) => !b.tags.includes(t)));
    return ok({ updated: r.length }, `${r.length} contact(s) updated`);
  },
});
def({
  id: "crm_segment_preview", title: "Preview a segment", permission: "read", gives: ["count", "sample"], input: z.object({ rules: SegmentRules }).strict(),
  description: "Counts contacts matching rules (lifecycle, tags, minimum score, consent for a channel/purpose, active or inactive for N days, not bought for N days, birthday today) and returns a masked sample. Rules with `consent` already exclude suppressed addresses.",
  run: (ctx, i) => guarded(async () => { const r = await segmentContacts(ctx.workspaceId, i.rules); return ok({ count: r.length, sample: r.slice(0, 10).map(masked) }, `${r.length} matching contact(s)`); }),
});
def({
  id: "crm_save_segment", title: "Save a segment", permission: "draft", gives: ["id"], input: z.object({ name: z.string().trim().min(1).max(80), rules: SegmentRules }).strict(),
  description: "Saves a reusable segment for Mail, WhatsApp and reports.",
  run: (ctx, i) => guarded(async () => ok(await saveSegment(ctx.workspaceId, actor(ctx), i.name, i.rules), `Segment "${i.name}" saved`)),
});

// ---- Sales: pipeline and lead priorities ---------------------------------------------------
def({
  id: "sales_pipeline", title: "Sales pipeline", permission: "read", input: Empty,
  description: "Open and closed deals by stage with counts, values per currency and win rate. Contact details are masked.",
  async run(ctx) {
    const p = await pipeline(ctx.workspaceId);
    return ok({ stages: p.stages, winRate: p.winRate, deals: p.deals.slice(0, 40).map((d) => ({ id: d.id, title: d.title, stage: d.stage, value: d.value, currency: d.currency, contact: d.contact_name ?? "contact", expectedClose: d.expected_close })) }, `${p.deals.length} deal(s)`);
  },
});
def({
  id: "sales_lead_priorities", title: "Lead priorities", permission: "read", input: z.object({ limit: z.number().int().min(1).max(25).default(10) }).strict(),
  description: "Highest-scoring leads without an open deal, with the reasons behind each score (signups, opens, clicks, replies, orders).",
  async run(ctx, i) {
    const leads = await q<{ id: string }>(`SELECT c.id FROM contacts c WHERE c.workspace_id=$1 AND c.lifecycle IN ('lead','subscriber') AND NOT EXISTS (SELECT 1 FROM deals d WHERE d.contact_id=c.id AND d.stage NOT IN ('won','lost')) ORDER BY c.score DESC LIMIT $2`, [ctx.workspaceId, i.limit]);
    const out = [];
    for (const l of leads) { const c = await getContact(ctx.workspaceId, l.id); out.push({ ...masked(c), why: (await rescore(c.id)).parts }); }
    return ok(out, `${out.length} lead(s) to prioritise`);
  },
});
def({
  id: "sales_create_deal", title: "Open a deal", permission: "draft",
  input: z.object({ contactId: uuid, title: z.string().trim().min(1).max(160), value: z.number().min(0).max(1e10).nullable().default(null), currency: z.string().regex(/^[A-Z]{3}$/).nullable().default(null), expectedClose: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().default(null) }).strict(),
  description: "Opens a deal for a contact in stage 'new'. Use only values the owner or the contact stated.",
  run: (ctx, i) => guarded(async () => ok(await createDeal(ctx.workspaceId, actor(ctx), i), `Deal "${i.title}" opened`)),
});
def({
  id: "sales_advance_deal", title: "Move a deal forward", permission: "draft", input: z.object({ dealId: uuid, stage: z.enum(["qualified", "proposal", "negotiation"]) }).strict(),
  description: "Moves an open deal to qualified, proposal or negotiation, based on evidence in the conversation or timeline.",
  run: (ctx, i) => guarded(async () => { await moveDeal(ctx.workspaceId, actor(ctx), i.dealId, i.stage); return ok({ dealId: i.dealId, stage: i.stage }, `Deal moved to ${i.stage}`); }),
});
def({
  id: "sales_close_deal", title: "Close a deal (won/lost)", permission: "control", sensitive: true,
  input: z.object({ dealId: uuid, outcome: z.enum(["won", "lost"]), reason: z.string().trim().max(300).optional() }).strict(),
  description: "Marks a deal won (the contact becomes a customer) or lost. Requires the owner's approval.",
  run: (ctx, i) => guarded(async () => { await moveDeal(ctx.workspaceId, actor(ctx), i.dealId, i.outcome, i.reason); return ok({ dealId: i.dealId, outcome: i.outcome }, `Deal marked ${i.outcome}`); }),
});
