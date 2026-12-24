import { beforeEach, describe, expect, it } from "vitest";
import { q, q1 } from "@/lib/db";
import { dnaContext, dnaProfile, decideStatement, saveStatement, suggestStatement } from "@/agents/dna";
import { gate, getPolicy, setPolicy, withinHours } from "@/agents/autonomy";
import { executeTool, decideApproval } from "@/agents/guardian";
import { academy } from "@/agents/academy";
import { AGENTS } from "@/agents/registry";
import { TOOLS } from "@/agents/tools";
import { autoStart, decideProposal, listProposals, measureImpact, propose, rankOf } from "@/domain/proposals";
import { detect, scan } from "@/domain/radar";
import { diagnose, prescribe } from "@/domain/doctor";
import { impactReport } from "@/domain/impact";
import { briefingTick } from "@/domain/briefing";
import { createPage, getPage, PageContent, PAGE_TEMPLATES, publicPage, publishPage, publishProblems, savePage, restoreVersion, submitForm } from "@/domain/pages";
import { recordCart, recordOrder } from "@/domain/commerce";
import { recordConsent, upsertContact } from "@/domain/customers";
import { globalSearch } from "@/domain/search";
import { resetDb, seedOwner, seedWorkspace } from "../helpers";

let owner: string, ws: string, other: string;
beforeEach(async () => { await resetDb(); owner = await seedOwner(); ws = await seedWorkspace(owner, "Brand A"); other = await seedWorkspace(owner, "Brand B"); });
const DAY = 86400_000;
const ago = (d: number) => new Date(Date.now() - d * DAY).toISOString();
const ctx = (agent: string, workspaceId = ws) => ({ workspaceId, tz: "UTC", userId: owner, agent });
let ref = 0;
const order = (over: Record<string, unknown> = {}) => recordOrder(ws, "webhook", { externalRef: `o${++ref}`, total: 100, currency: "USD", occurredAt: ago(3), ...over }, "webhook");
const scores = { impact: 4, evidence: 4, cost: 5, difficulty: 4, risk: 5, speed: 4, alignment: 4 };
const proposal = (over: Record<string, unknown> = {}) => ({ origin: "radar" as const, agent: "scout", kind: "test", title: "Win back customers", discovered: "Ten quiet customers", prepared: "A mission", why: "They bought before", impact: "Repeat sales", resources: "AI tokens", risks: "Unsubscribes", evidence: [], riskClass: "low" as const, scores, dedupeKey: "key1",
  action: { type: "mission" as const, title: "Win back", objective: "Prepare a win-back sequence as drafts", successMetrics: [], agents: ["crm"], maxTokens: 20000 }, ...over });

describe("Business DNA", () => {
  it("keeps verified facts apart from agent suggestions, and only the owner can verify", async () => {
    await saveStatement(ws, owner, { category: "audience", statement: "Freelancers in Lagos" });
    await expect(suggestStatement(ws, "scout", { category: "behaviour", statement: "Customers buy on Fridays", certainty: "inferred" })).rejects.toMatchObject({ code: "EVIDENCE_REQUIRED" });
    const s = await suggestStatement(ws, "scout", { category: "behaviour", statement: "Customers buy on Fridays", certainty: "inferred", evidence: "12 of 20 orders" });
    const text = await dnaContext(ws);
    expect(text.indexOf("Freelancers")).toBeLessThan(text.indexOf("NOT verified"));
    expect(text).toContain("Customers buy on Fridays [inferred]");
    await expect(q(`UPDATE business_dna SET certainty='verified' WHERE id=$1`, [s.id])).rejects.toThrow(); // database rule
    await decideStatement(ws, owner, s.id!, "reject");
    expect(await dnaContext(ws)).not.toContain("Fridays");
    expect((await suggestStatement(ws, "scout", { category: "behaviour", statement: "customers buy on fridays!", certainty: "assumption" })).duplicate).toBe(true); // not raised again
    expect((await dnaProfile(other)).statements).toEqual([]);
    await expect(decideStatement(other, owner, s.id!, "verify")).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
});

describe("autonomy levels", () => {
  it("Advisor cannot change anything, Assistant asks for controls, Operator is the default", async () => {
    const draft = { id: "suggest_dna", permission: "draft" as const }, control = { id: "bot_run", permission: "control" as const }, sensitive = { id: "bot_configure", permission: "control" as const, sensitive: true };
    expect((await getPolicy(ws)).level).toBe("operator");
    expect((await gate(ws, "UTC", control)).decision).toBe("allow");
    expect((await gate(ws, "UTC", sensitive)).decision).toBe("approve");
    await setPolicy(ws, owner, { level: "advisor" });
    expect((await gate(ws, "UTC", draft)).decision).toBe("deny");
    expect((await executeTool(ctx("scout"), "suggest_dna", { category: "risk", statement: "Seasonal demand", certainty: "assumption" })).status).toBe("denied");
    expect((await executeTool(ctx("scout"), "business_dna", {})).status).toBe("ok");
    await setPolicy(ws, owner, { level: "assistant" });
    expect((await gate(ws, "UTC", draft)).decision).toBe("allow");
    const asked = await executeTool(ctx("tracker"), "bot_run", { bot: "performance" });
    expect(asked.status).toBe("needs_approval");
    expect((await decideApproval(ws, owner, (asked as { approvalId: string }).approvalId, "approve", "UTC")).status).not.toBe("needs_approval");
    expect((await getPolicy(other)).level).toBe("operator"); // per brand
  });

  it("Autopilot needs confirmation, an expiry, allowed tools, hours and a daily limit", async () => {
    await expect(setPolicy(ws, owner, { level: "autopilot", grantedTools: ["bot_configure"] })).rejects.toMatchObject({ code: "CONFIRM_REQUIRED" });
    for (const t of ["mail_request_send", "wa_request_send", "schedule_post", "commerce_activate_promotion", "affiliate_decide", "support_reply"]) await expect(setPolicy(ws, owner, { level: "executive", confirm: true, grantedTools: [t] })).rejects.toMatchObject({ code: "NOT_GRANTABLE" });
    await setPolicy(ws, owner, { level: "autopilot", confirm: true, grantedTools: ["bot_configure"], maxAutoPerDay: 1 });
    const tool = { id: "bot_configure", permission: "control" as const, sensitive: true };
    expect((await gate(ws, "UTC", tool)).decision).toBe("auto");
    expect((await gate(ws, "UTC", { ...tool, id: "sales_close_deal" })).decision).toBe("approve"); // not granted
    const r = await executeTool(ctx("tracker"), "bot_configure", { bot: "performance", enabled: true });
    expect(r.status).toBe("ok");
    expect((await gate(ws, "UTC", tool)).decision).toBe("approve"); // limit of 1 used
    await q(`UPDATE autonomy_policies SET expires_at = now() - interval '1 minute' WHERE workspace_id=$1`, [ws]);
    expect(await getPolicy(ws)).toMatchObject({ level: "operator", expired: true });
    const noon = new Date("2026-01-05T12:00:00Z");
    expect(withinHours({ active_from: "09:00", active_to: "11:00" }, "UTC", noon)).toBe(false);
    expect(withinHours({ active_from: "22:00", active_to: "06:00" }, "UTC", new Date("2026-01-05T23:00:00Z"))).toBe(true);
  });
});

describe("proposals", () => {
  it("ranks, de-duplicates, runs an approved action exactly once, and remembers rejections", async () => {
    expect(rankOf(scores)).toBeGreaterThan(rankOf({ ...scores, evidence: 1 }));
    const a = await propose(ws, proposal());
    expect(await propose(ws, proposal())).toMatchObject({ id: a.id, created: false });
    await expect(decideProposal(other, owner, { id: a.id, decision: "approve" })).rejects.toMatchObject({ code: "NOT_PENDING" });
    await expect(decideProposal(ws, owner, { id: a.id, decision: "revise" })).rejects.toMatchObject({ code: "NOTE_REQUIRED" });
    const both = await Promise.allSettled([decideProposal(ws, owner, { id: a.id, decision: "approve", maxTokens: 9000 }), decideProposal(ws, owner, { id: a.id, decision: "approve" })]);
    expect(both.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    expect((await q(`SELECT 1 FROM missions WHERE workspace_id=$1`, [ws])).length).toBe(1);
    const b = await propose(ws, proposal({ dedupeKey: "key2" }));
    await decideProposal(ws, owner, { id: b.id, decision: "reject", note: "Not now" });
    expect(await propose(ws, proposal({ dedupeKey: "key2" }))).toEqual({ id: null, created: false });
    await q(`INSERT INTO system_settings(key, value) VALUES ('global_stop','{"stopped":true}') ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value`);
    const c = await propose(ws, proposal({ dedupeKey: "key3" }));
    await expect(decideProposal(ws, owner, { id: c.id, decision: "approve" })).rejects.toMatchObject({ code: "EMERGENCY_STOP" });
    expect((await listProposals(ws)).map((p) => p.id)).toEqual([c.id]); // still waiting
  });

  it("starts missions alone only at Executive level, only when low risk, one at a time", async () => {
    await propose(ws, proposal({ dedupeKey: "keyA" })); await propose(ws, proposal({ dedupeKey: "keyB" })); await propose(ws, proposal({ dedupeKey: "keyC", riskClass: "medium", scores: { ...scores, impact: 5 } }));
    expect(await autoStart(ws, "UTC")).toBeNull();
    await setPolicy(ws, owner, { level: "autopilot", confirm: true });
    expect(await autoStart(ws, "UTC")).toBeNull();
    await setPolicy(ws, owner, { level: "executive", confirm: true, missionTokenCap: 7000 });
    expect(await autoStart(ws, "UTC")).toMatchObject({ status: "executed" });
    expect(await autoStart(ws, "UTC")).toBeNull();
    expect(await q1(`SELECT max_tokens_per_run cap FROM missions WHERE workspace_id=$1`, [ws])).toEqual({ cap: 7000 });
    expect((await listProposals(ws)).map((p) => p.risk_class)).toContain("medium");
    // An agent cannot label its own work low risk to get past the owner.
    const r = await executeTool(ctx("scout"), "submit_proposal", { title: "Agent idea for growth", discovered: "Something was found here", prepared: "A full plan is prepared", why: "Because it helps", expectedImpact: "More sales", resources: "None", risks: "Might not work", riskClass: "low", evidence: [], scores: { ...scores, evidence: 1 }, objective: "Do the work described in this plan", successMetric: "Sales" });
    expect(r.status).toBe("ok");
    expect(await q1(`SELECT risk_class FROM proposals WHERE origin='agent'`)).toEqual({ risk_class: "medium" });
    expect((await executeTool(ctx("scout"), "submit_proposal", { title: "Unsupported claim", discovered: "Something was found here", prepared: "A full plan is prepared", why: "Because it helps", expectedImpact: "More sales", resources: "None", risks: "Might not work", riskClass: "low", evidence: [], scores, objective: "Do the work described in this plan", successMetric: "Sales" })).status).toBe("error");
  });
});

describe("radar, doctor, impact and briefing", () => {
  it("reports nothing without data", async () => {
    expect(await detect(ws)).toEqual([]);
    expect((await diagnose(ws)).checks.every((c) => c.status === "no_data" && c.fix === null)).toBe(true);
    expect((await impactReport(ws, "UTC")).cur.revenue).toBe(0);
  });

  it("finds consent-based recovery, carts and bundles from real records", async () => {
    for (let i = 0; i < 12; i++) {
      const { contact } = await upsertContact(ws, "t", { email: `c${i}@example.com`, lifecycle: "customer" }, "owner");
      if (i < 10) await recordConsent(ws, "t", contact.id, { channel: "email", purpose: "marketing", status: "granted", source: "form", evidence: "Ticked the box" });
      await q(`UPDATE contacts SET last_activity_at = now() - interval '90 days', created_at = now() - interval '200 days' WHERE id=$1`, [contact.id]);
    }
    for (let i = 0; i < 5; i++) { await recordCart(ws, "webhook", { externalRef: `cart${i}`, event: "abandoned", value: 40, currency: "USD", at: ago(2) }); await order({ items: [{ name: "Planner", quantity: 1, unitPrice: 50 }, { name: "Pen", quantity: 1, unitPrice: 50 }] }); }
    const found = await detect(ws);
    expect(found.map((f) => f.kind).sort()).toEqual(["cart_recovery", "customer_recovery", "product_idea"]);
    expect(found.find((f) => f.kind === "customer_recovery")!.discovered).toContain("10 of them agreed");
    expect(await scan(ws)).toEqual({ found: 3, created: 3 });
    expect(await scan(ws)).toEqual({ found: 3, created: 0 });
    expect(await detect(other)).toEqual([]);
  });

  it("diagnoses a revenue fall, nets refunds, prescribes a mission and measures it later", async () => {
    for (let i = 0; i < 10; i++) await order({ occurredAt: ago(40 + i) });
    for (let i = 0; i < 4; i++) await order({ occurredAt: ago(2 + i) });
    await order({ externalRef: "refunded", total: 900, occurredAt: ago(1) });
    await order({ externalRef: "refunded", total: 900, status: "refunded", occurredAt: ago(1) });
    const d = await diagnose(ws), rev = d.checks.find((c) => c.id === "demand")!;
    expect(rev).toMatchObject({ status: "problem", lossEstimate: 600 });
    const r = await impactReport(ws, "UTC");
    expect(r.cur).toMatchObject({ revenue: 400, attributedRevenue: 0 });
    expect(r.series.reduce((n, x) => n + x.revenue, 0)).toBe(400);
    const p = await prescribe(ws, "demand");
    await decideProposal(ws, owner, { id: p!.id, decision: "approve" });
    expect(Number((await q1<{ baseline: string }>(`SELECT baseline FROM proposals WHERE id=$1`, [p!.id]))!.baseline)).toBe(400);
    expect(await measureImpact()).toBe(0);
    expect(await measureImpact(new Date(Date.now() + 15 * DAY))).toBe(1);
    expect(await prescribe(ws, "refunds")).toBeNull();
  });

  it("creates each briefing once, at the brand's hour, from recorded data", async () => {
    await order({ occurredAt: "2026-03-01T12:00:00Z" });
    expect(await briefingTick(new Date("2026-03-02T03:00:00Z"))).toBe(0); // 04:00 in Lagos
    expect(await briefingTick(new Date("2026-03-02T06:05:00Z"))).toBe(4); // Monday: daily and weekly for two brands
    expect(await briefingTick(new Date("2026-03-02T09:05:00Z"))).toBe(0);
    const b = await q1<{ data: { headline: string; revenue: { now: number } } }>(`SELECT data FROM briefings WHERE workspace_id=$1 AND period='daily'`, [ws]);
    expect(b!.data).toMatchObject({ headline: "Yesterday: 1 sale.", revenue: { now: 100 } });
  });

  it("scores agents only after enough actions", async () => {
    for (let i = 0; i < 9; i++) await q(`INSERT INTO agent_tool_calls(workspace_id, agent, tool, input, status, duration_ms) VALUES ($1,'scout','x','{}','ok',1)`, [ws]);
    expect((await academy(ws))[0]!.score).toBeNull();
    for (let i = 0; i < 9; i++) await q(`INSERT INTO agent_tool_calls(workspace_id, agent, tool, input, status, duration_ms) VALUES ($1,'scout','x','{}','error',1)`, [ws]);
    expect((await academy(ws))[0]).toMatchObject({ score: 50, lesson: expect.stringMatching(/fail/) });
  });
});

describe("pages", () => {
  const good = () => PageContent.parse({ privacyUrl: "https://example.com/privacy", blocks: [{ type: "hero", headline: "Plan your cash flow" }, { type: "form", heading: "Join", button: "Join", thanks: "Thanks", marketing: true, fields: [{ key: "name", label: "Name", type: "text" }, { key: "email", label: "Email", type: "email", required: true }] }] });
  it("blocks placeholders and missing privacy links, keeps versions, and publishes only the approved version", async () => {
    for (const t of Object.values(PAGE_TEMPLATES)) expect(publishProblems(PageContent.parse(t.content))).toContain("Replace the text in [brackets]");
    expect(publishProblems(good())).toEqual([]);
    const p = await createPage(ws, "user:x", { title: "Cash flow", slug: "cash-flow", template: "leads" });
    await expect(publishPage(ws, owner, p.id, 1)).rejects.toMatchObject({ code: "NOT_READY" });
    await savePage(ws, "user:x", p.id, { base: 1, content: good() });
    await expect(savePage(ws, "user:y", p.id, { base: 1, content: good() })).rejects.toMatchObject({ code: "VERSION_CONFLICT" });
    expect(await publicPage("cash-flow")).toBeNull();
    await publishPage(ws, owner, p.id, 2);
    await savePage(ws, "agent:creative", p.id, { base: 2, content: { ...good(), blocks: [{ type: "hero", headline: "Changed later", text: null, button: null }] } });
    expect((await publicPage("cash-flow"))!.version).toBe(2); // later drafts stay private
    expect(await restoreVersion(ws, "user:x", p.id, 2)).toEqual({ version: 4 });
    await expect(getPage(other, p.id)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(createPage(other, "user:x", { title: "Same", slug: "cash-flow", template: "leads" })).rejects.toMatchObject({ code: "SLUG_TAKEN" });
    expect(() => PageContent.parse({ blocks: [{ type: "hero", headline: "x", button: { label: "Go", href: "javascript:alert(1)" } }] })).toThrow();
  });

  it("records consent only when ticked, and strangers cannot edit customers or undo an unsubscribe", async () => {
    const p = await createPage(ws, "user:x", { title: "Join us", slug: "join-us", template: "leads", content: good() });
    await publishPage(ws, owner, p.id, 1);
    await expect(submitForm("join-us", { answers: { name: "A" } })).rejects.toMatchObject({ code: "REQUIRED" });
    await expect(submitForm("join-us", { answers: { email: "a@example.com" }, website: "spam" })).rejects.toThrow();
    await submitForm("join-us", { answers: { email: "new@example.com", injected: "x" }, marketing: false });
    expect(await q(`SELECT 1 FROM consents WHERE workspace_id=$1`, [ws])).toHaveLength(0);
    await submitForm("join-us", { answers: { email: "NEW@example.com" }, marketing: true });
    expect(await q1(`SELECT status, source FROM consents WHERE workspace_id=$1`, [ws])).toEqual({ status: "granted", source: "page form" });
    const { contact } = await upsertContact(ws, "t", { email: "vip@example.com", name: "Real Name" }, "owner");
    await recordConsent(ws, "t", contact.id, { channel: "email", purpose: "marketing", status: "withdrawn", source: "reply", evidence: "Asked to stop" });
    await submitForm("join-us", { answers: { email: "vip@example.com", name: "Attacker" }, marketing: true });
    expect(await q1(`SELECT name FROM contacts WHERE id=$1`, [contact.id])).toEqual({ name: "Real Name" });
    expect(await q(`SELECT 1 FROM consents WHERE contact_id=$1 AND status='granted'`, [contact.id])).toHaveLength(0);
    expect((await q1<{ answers: object }>(`SELECT answers FROM site_submissions ORDER BY created_at LIMIT 1`))!.answers).toEqual({ email: "new@example.com" });
  });

  it("lets agents draft and request publishing, never publish", async () => {
    const r = await executeTool(ctx("creative"), "draft_page", { title: "Spring offer", template: "leads", content: good(), why: "Visitors ask for it" });
    expect(r.status).toBe("ok");
    const page = await q1<{ id: string; slug: string; live_version: number | null }>(`SELECT id, slug, live_version FROM site_pages`);
    expect(page!.live_version).toBeNull();
    const [p] = await listProposals(ws);
    expect(p!.action).toMatchObject({ type: "publish_page", version: 1 });
    expect(await decideProposal(ws, owner, { id: p!.id, decision: "approve" })).toMatchObject({ href: `/p/${page!.slug}` });
    expect(await publicPage(page!.slug)).not.toBeNull();
    expect((await globalSearch(ws, "spring")).map((h) => h.kind).sort()).toEqual(["Page", "Proposal"]);
    expect(await globalSearch(other, "spring")).toEqual([]);
  });
});

it("every agent tool exists, and no agent gains a spending tool", () => {
  for (const a of Object.values(AGENTS)) for (const t of a.tools) { expect(TOOLS[t], `${a.key}: ${t}`).toBeDefined(); expect(TOOLS[t]!.permission).not.toBe("spend"); }
});
