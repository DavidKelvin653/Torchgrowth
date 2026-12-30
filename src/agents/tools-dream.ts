import { z } from "zod";
import { q1 } from "@/lib/db";
import { randomToken } from "@/lib/crypto";
import { actor, def, Empty, fail, guarded, ok } from "./tools-kit";
import { DNA_CATEGORIES, dnaProfile, suggestStatement } from "./dna";
import { diagnose } from "@/domain/doctor";
import { impactReport } from "@/domain/impact";
import { createPage, PageContent, publishProblems } from "@/domain/pages";
import { propose, ScoresSchema } from "@/domain/proposals";
import { problems, simulate, TEMPLATES, type Range } from "@/domain/simulator";

/** Dream Engine tools. Everything here reads, simulates or creates something that waits for the owner. */
def({ id: "business_dna", title: "Business DNA", permission: "read", input: Empty, description: "The business profile: verified facts, unverified suggestions (marked), and what is still unknown.",
  run: (ctx) => guarded(async () => { const p = await dnaProfile(ctx.workspaceId); return ok({ statements: p.statements.map((x) => ({ category: x.category, statement: x.statement, certainty: x.certainty, evidence: x.evidence })), records: p.records, unknown: p.missing.map((m) => m.ask) }, `${p.statements.length} statements, ${p.records.length} recorded facts`); }) });
def({ id: "suggest_dna", title: "Suggest a Business DNA entry", permission: "draft", description: "Suggest something learned about the business. Use certainty 'inferred' with evidence from a tool result, or 'assumption' without. The owner decides whether it becomes verified.",
  input: z.object({ category: z.enum(DNA_CATEGORIES), statement: z.string().min(3).max(600), certainty: z.enum(["inferred", "assumption"]), evidence: z.string().max(600).optional() }).strict(),
  run: (ctx, i) => guarded(async () => { const r = await suggestStatement(ctx.workspaceId, ctx.agent, i); return ok({ ...r, url: "/dna" }, r.duplicate ? "Already recorded" : "Suggested for the owner to verify"); }) });
def({ id: "revenue_diagnosis", title: "Revenue diagnosis", permission: "read", input: Empty, description: "Checks revenue, conversion, average sale, retention, checkout, sales, refunds and acquisition cost against the previous 30 days. Says when there is not enough data.",
  run: (ctx) => guarded(async () => { const d = await diagnose(ctx.workspaceId); return ok({ currency: d.currency, checks: d.checks.map(({ title, status, value, previous, sample, finding }) => ({ title, status, value, previous, sample, finding })), tickets: d.tickets.count }, `${d.checks.filter((c) => c.status === "problem").length} problems found`); }) });
def({ id: "business_impact", title: "Business impact", permission: "read", input: Empty, description: "30-day revenue, costs, attributed revenue, leads and agent cost.",
  run: (ctx) => guarded(async () => { const r = await impactReport(ctx.workspaceId, ctx.tz); return ok({ currency: r.currency, revenue: r.cur.revenue, previousRevenue: r.prev.revenue, attributedRevenue: r.cur.attributedRevenue, marketingSpend: r.spend, costPerAttributedSale: r.costPerSale, returnOnAdSpend: r.returnOnAds, leads: r.cur.leads, agentCostUsd: r.cur.aiCost, note: "Unattributed revenue has no known source. Do not credit it to a campaign." }, "Impact for 30 days"); }) });
/** Three numbers. Not z.tuple: Gemini refuses every request that has a tuple in a tool. */
const range = z.array(z.number()).length(3).transform((r) => r as [number, number, number]);
def({ id: "simulate_decision", title: "Simulate a decision", permission: "read", input: z.object({ template: z.enum(TEMPLATES.map((t) => t.id) as [string, ...string[]]), inputs: z.record(z.string().max(30), range) }).strict(),
  description: `Simulates profit from ranges [low, likely, high]. Say which inputs are your assumptions and never present the result as a forecast. Templates: ${TEMPLATES.map((t) => `${t.id}(${t.fields.map((f) => f.key).join(",")})`).join("; ")}. Percent inputs are 0-100.`,
  run: (_c, i) => guarded(async () => { const t = TEMPLATES.find((x) => x.id === i.template)!; const bad = problems(t, i.inputs as Record<string, Range>); if (bad.length) return fail("BAD_INPUTS", bad.join("; ")); const r = simulate(i.template, i.inputs as Record<string, Range>); return ok({ scenarios: r.scenarios, chanceOfProfit: r.chanceOfProfit, mostSensitiveTo: r.sensitivity.slice(0, 3).map((x) => x.label), warning: "Depends entirely on the assumed ranges. Not a forecast." }, `Simulated ${t.label}`); }) });
def({ id: "submit_proposal", title: "Submit a proposal", permission: "draft", description: "Puts prepared work in front of the owner as a structured proposal. Approving starts a mission with your objective. Every evidence item must come from a tool result; use evidence score 1 or 2 if it is weak. Scores 1-5, where 5 is best (5 for cost, difficulty or risk means cheap, easy or safe).",
  input: z.object({ title: z.string().min(3).max(120), discovered: z.string().min(10).max(1000), prepared: z.string().min(10).max(1000), why: z.string().min(5).max(600), expectedImpact: z.string().min(5).max(400), resources: z.string().min(2).max(300), risks: z.string().min(5).max(500), riskClass: z.enum(["low", "medium", "high"]),
    evidence: z.array(z.object({ label: z.string().max(120), value: z.string().max(200), source: z.string().max(80) }).strict()).max(6), scores: ScoresSchema.strict(), objective: z.string().min(20).max(2000), successMetric: z.string().min(3).max(200) }).strict(),
  run: (ctx, i) => guarded(async () => {
    if (!i.evidence.length && i.scores.evidence > 1) return fail("EVIDENCE_REQUIRED", "Without evidence, the evidence score must be 1");
    // Agent-written proposals are never "low" risk, so Executive autonomy cannot start one by itself.
    const r = await propose(ctx.workspaceId, { origin: "agent", agent: ctx.agent, kind: "agent_proposal", title: i.title, discovered: i.discovered, prepared: i.prepared, why: i.why, impact: i.expectedImpact, resources: i.resources, risks: i.risks, riskClass: i.riskClass === "low" ? "medium" : i.riskClass, evidence: i.evidence, scores: i.scores,
      dedupeKey: `agent:${i.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 120)}`, action: { type: "mission", title: i.title.slice(0, 120), objective: i.objective, successMetrics: [i.successMetric], agents: [], maxTokens: 60000 } });
    return r.id ? ok({ id: r.id, url: "/approvals" }, r.created ? "Proposal is waiting for the owner" : "Updated the open proposal") : fail("RECENTLY_DECIDED", "The owner already decided on this recently");
  }) });
def({ id: "draft_page", title: "Draft a page", permission: "draft", description: "Drafts a landing, product, event, survey or lead page from structured blocks and asks the owner to publish it. Use only approved product facts. Leave text in [brackets] for anything unknown; never invent testimonials, prices or numbers.",
  input: z.object({ title: z.string().min(2).max(120), template: z.enum(["landing", "product", "event", "survey", "leads"]), content: PageContent, why: z.string().min(5).max(400) }).strict(),
  run: (ctx, i) => guarded(async () => {
    const slug = `${i.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "page"}-${randomToken(4).toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 5) || "a1"}`;
    const p = await createPage(ctx.workspaceId, actor(ctx), { title: i.title, slug, template: i.template, content: i.content });
    const missing = publishProblems(i.content);
    if (!missing.length) await propose(ctx.workspaceId, { origin: "agent", agent: ctx.agent, kind: "page", title: `Publish page: ${i.title}`.slice(0, 160), discovered: i.why, prepared: `A complete ${i.template} page at /p/${slug}. Preview it in Pages first.`, why: i.why, impact: "Not estimated. Visits and submissions are counted after publishing.", resources: "None", risks: "The page becomes public. Check facts and prices.", riskClass: "medium", evidence: [], scores: { impact: 3, evidence: 1, cost: 5, difficulty: 5, risk: 3, speed: 5, alignment: 3 }, dedupeKey: `page:${p.id}`, action: { type: "publish_page", pageId: p.id, version: 1 } });
    return ok({ id: p.id, url: `/pages?p=${p.id}`, needs: missing }, missing.length ? `Draft saved. The owner must complete: ${missing.join("; ")}` : "Draft saved and waiting for approval to publish");
  }) });
def({ id: "draft_website", title: "Draft a website", permission: "draft", description: "Drafts a website of 2 to 12 pages and asks the owner to publish it. Exactly one page has path '' (home). Link pages with addresses such as /about. Use only approved product facts and leave text in [brackets] for anything unknown; never invent testimonials, clients, prices or numbers. Check find_existing_work first.",
  input: z.object({ name: z.string().min(2).max(80), pages: z.array(z.object({ path: z.string().regex(/^([a-z0-9][a-z0-9-]{0,40})?$/), title: z.string().min(2).max(120), content: PageContent }).strict()).min(2).max(12), why: z.string().min(5).max(400) }).strict(),
  run: (ctx, i) => guarded(async () => {
    const { createSite, fingerprint, getSite, siteProblems } = await import("@/domain/sites");
    const slug = `${i.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 28) || "site"}-${randomToken(6).toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 4) || "a1b2"}`;
    const r = await createSite(ctx.workspaceId, actor(ctx), { name: i.name, slug, template: "business", pages: i.pages });
    const l = await getSite(ctx.workspaceId, r.id), bad = await siteProblems(ctx.workspaceId, l);
    if (!bad.length) await propose(ctx.workspaceId, { origin: "agent", agent: ctx.agent, kind: "website", title: `Publish website: ${i.name}`.slice(0, 160), discovered: i.why, prepared: `${i.pages.length} pages: ${i.pages.map((p) => p.title).join(", ")}. Preview it first.`.slice(0, 1500), why: i.why, impact: "Not estimated. Visits and answers are counted after publishing.", resources: "None", risks: "The website becomes public. Check facts, prices and contact details.", riskClass: "medium", evidence: [], scores: { impact: 3, evidence: 1, cost: 5, difficulty: 4, risk: 3, speed: 5, alignment: 3 }, dedupeKey: `site:${r.id}`, action: { type: "publish_site", siteId: r.id, fingerprint: fingerprint(l) } });
    const needs = bad.map((b) => `${b.title}: ${b.problems.join(", ")}`);
    return ok({ id: r.id, url: `/pages?s=${r.id}`, needs }, needs.length ? `Draft saved. The owner must complete: ${needs.join("; ")}` : "Draft saved and waiting for approval to publish");
  }) });
def({ id: "find_existing_work", title: "Check for existing work", permission: "read", input: z.object({ topic: z.string().min(2).max(100) }).strict(), description: "Checks open missions, proposals and pages about a topic, so work is not duplicated.",
  run: (ctx, i) => guarded(async () => { const like = `%${i.topic.replace(/[\\%_]/g, (c) => `\\${c}`)}%`; const r = await q1<{ m: string[]; p: string[]; g: string[] }>(`SELECT ARRAY(SELECT title FROM missions WHERE workspace_id=$1 AND status IN ('planning','active','paused') AND (title ILIKE $2 OR objective ILIKE $2) LIMIT 5) m, ARRAY(SELECT title FROM proposals WHERE workspace_id=$1 AND status='pending' AND title ILIKE $2 LIMIT 5) p, ARRAY(SELECT title FROM site_pages WHERE workspace_id=$1 AND removed_at IS NULL AND title ILIKE $2 LIMIT 5) || ARRAY(SELECT 'Website: ' || name FROM sites WHERE workspace_id=$1 AND name ILIKE $2 LIMIT 5) g`, [ctx.workspaceId, like]); return ok({ missions: r!.m, proposals: r!.p, pages: r!.g }, "Checked existing work"); }) });
