import { beforeEach, describe, expect, it } from "vitest";
import { q, q1 } from "@/lib/db";
import { accept, changeMember, findInvite, invite, listTeam, revokeInvite } from "@/domain/team";
import { listWorkspaces } from "@/lib/workspace";
import { createPage, PageContent, publicPage, publishPage, savePage, submitForm } from "@/domain/pages";
import { assign, evaluateTests, judgeTest, listTests, startTest } from "@/domain/page-tests";
import { customerValue, riskOf } from "@/domain/value";
import { detect } from "@/domain/radar";
import { recordOrder } from "@/domain/commerce";
import { recordConsent } from "@/domain/customers";
import { createCampaign, judgeSubjects } from "@/messaging/core";
import { PACKS, packConfig } from "@/agents/packs";
import { createCustom, overlapReport, setStatus } from "@/agents/custom";
import { resetDb, seedOwner, seedWorkspace } from "../helpers";

let owner: string, ws: string;
beforeEach(async () => { await resetDb(); owner = await seedOwner(); ws = await seedWorkspace(owner, "Brand A"); });
const token = (url: string) => url.split("/").pop()!;
const DAY = 86400_000;

describe("team", () => {
  it("invites once, stores no usable link, and gives access to that brand only", async () => {
    const other = await seedWorkspace(owner, "Brand B");
    const t = token((await invite(ws, owner, { email: "Ed@example.com", role: "editor" })).url);
    expect(JSON.stringify(await q(`SELECT * FROM workspace_invites`))).not.toContain(t);
    expect(await findInvite(t)).toMatchObject({ email: "ed@example.com", role: "editor", has_account: false });
    await expect(accept(t, { password: "short" })).rejects.toThrow();
    const both = await Promise.allSettled([accept(t, { password: "a-long-password-1" }), accept(t, { password: "a-long-password-1" })]);
    expect(both.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    const ed = (await listTeam(ws)).find((m) => m.email === "ed@example.com")!;
    expect(ed.role).toBe("editor");
    expect((await listWorkspaces(ed.id)).map((w) => [w.id, w.role])).toEqual([[ws, "editor"]]);
    expect(await q1(`SELECT role FROM users WHERE id=$1`, [ed.id])).toEqual({ role: "member" });
    await expect(invite(ws, owner, { email: "ed@example.com", role: "viewer" })).rejects.toMatchObject({ code: "ALREADY_MEMBER" });
    await expect(invite(ws, owner, { email: "x@example.com", role: "owner" })).rejects.toThrow();
    // An existing person must be signed in with the invited address.
    const t2 = token((await invite(other, owner, { email: "ed@example.com", role: "viewer" })).url);
    await expect(accept(t2, { password: "a-long-password-2" })).rejects.toMatchObject({ code: "ACCOUNT_EXISTS" });
    await expect(accept(t2, { userId: owner, email: "owner@example.test" })).rejects.toMatchObject({ code: "WRONG_ACCOUNT" });
    await accept(t2, { userId: ed.id, email: "ed@example.com" }); // failed attempts did not use it up
    await changeMember(ws, owner, ed.id, "remove");
    expect((await listWorkspaces(ed.id)).map((w) => w.id)).toEqual([other]);
  });
  it("refuses expired, revoked and replaced links, and protects the owner", async () => {
    const a = token((await invite(ws, owner, { email: "a@example.com", role: "viewer" })).url);
    const b = token((await invite(ws, owner, { email: "a@example.com", role: "manager" })).url);
    expect(await findInvite(a)).toBeNull();
    await revokeInvite(ws, owner, (await findInvite(b))!.id);
    await expect(accept(b, { password: "a-long-password-1" })).rejects.toMatchObject({ code: "INVITE_INVALID" });
    const c = token((await invite(ws, owner, { email: "a@example.com", role: "viewer" })).url);
    await q(`UPDATE workspace_invites SET expires_at=now() - interval '1 minute' WHERE revoked_at IS NULL`);
    await expect(accept(c, { password: "a-long-password-1" })).rejects.toMatchObject({ code: "INVITE_INVALID" });
    await expect(changeMember(ws, owner, owner, "viewer")).rejects.toMatchObject({ code: "LAST_OWNER" });
    expect(await q(`SELECT 1 FROM users`)).toHaveLength(1);
  });
});

describe("page A/B tests", () => {
  const page = (headline: string, extra = false) => PageContent.parse({ privacyUrl: "https://example.com/p", blocks: [{ type: "hero", headline }, { type: "form", heading: "Join", button: "Join", thanks: "Thanks", fields: [{ key: "email", label: "Email", type: "email", required: true }, ...(extra ? [{ key: "goal", label: "Goal", type: "text", required: true }] : [])] }] });
  it("splits visitors, remembers their version, validates the form they saw, and recommends without publishing", async () => {
    const p = await createPage(ws, "user:x", { title: "Test", slug: "ab-page", template: "leads", content: page("Version A") });
    await savePage(ws, "user:x", p.id, { base: 1, content: page("Version B", true) });
    const input = { versionB: 2, hypothesis: "B is better because", minVisitors: 100 };
    await expect(startTest(ws, owner, p.id, input)).rejects.toMatchObject({ code: "NOT_LIVE" });
    await publishPage(ws, owner, p.id, 1);
    await expect(startTest(ws, owner, p.id, { ...input, versionB: 1 })).rejects.toMatchObject({ code: "BAD_VERSION" });
    const { id } = await startTest(ws, owner, p.id, input);
    await expect(startTest(ws, owner, p.id, input)).rejects.toMatchObject({ code: "TEST_RUNNING" });
    expect(await assign(p.id, () => undefined, true)).toBeNull(); // bots are not counted
    expect((await assign(p.id, () => undefined, false, () => 0.1))!.arm).toBe("A");
    const b = (await assign(p.id, () => undefined, false, () => 0.9))!;
    expect(b.content.blocks[0]).toMatchObject({ headline: "Version B" });
    expect((await assign(p.id, () => "B", false, () => 0.1))!.arm).toBe("B"); // returning visitor, not counted again
    await expect(submitForm("ab-page", { answers: { email: "a@example.com" }, test: { id, arm: "B" } })).rejects.toMatchObject({ code: "REQUIRED" });
    await submitForm("ab-page", { answers: { email: "a@example.com", goal: "x" }, test: { id, arm: "B" } });
    expect((await listTests(ws, p.id))[0]).toMatchObject({ visitors_a: 1, visitors_b: 1, sent_a: 0, sent_b: 1, status: "running" });
    await q(`UPDATE page_experiments SET visitors_a=1000, visitors_b=1000`);
    await q(`INSERT INTO site_submissions(workspace_id, page_id, answers, experiment_id, arm) SELECT $1, $2, '{}', $3, CASE WHEN g <= 50 THEN 'A' ELSE 'B' END FROM generate_series(1,150) g`, [ws, p.id, id]);
    expect(await evaluateTests()).toBe(0); // large lead, but not 7 days yet
    expect(await evaluateTests(new Date(Date.now() + 8 * DAY))).toBe(1);
    expect((await listTests(ws, p.id))[0]).toMatchObject({ status: "concluded", winner: "B" });
    expect((await publicPage("ab-page"))!.version).toBe(1); // only a person publishes
  });
  it("calls no winner on weak evidence", () => {
    const e = { min_visitors: 200, visitors_a: 250, visitors_b: 250, sent_a: 20, sent_b: 25, started_at: new Date(Date.now() - 8 * DAY) };
    expect(judgeTest(e)).toMatchObject({ done: true, winner: null });
    expect(judgeTest({ ...e, visitors_b: 100 })).toEqual({ done: false });
    expect(judgeTest({ ...e, visitors_b: 100, started_at: new Date(Date.now() - 61 * DAY) })).toMatchObject({ done: true, winner: null });
  });
  it("judges subjects on clicks, with a minimum, and never from simulated delivery", async () => {
    const arms = (d: number, a: number, b: number) => [{ variant: "A" as const, delivered: d, clicked: a }, { variant: "B" as const, delivered: d, clicked: b }];
    expect(judgeSubjects("a", "b", arms(500, 10, 60), true).verdict).toMatch(/Simulated/);
    expect(judgeSubjects("a", "b", arms(50, 1, 20), false).verdict).toMatch(/Needs 200/);
    expect(judgeSubjects("a", "b", arms(500, 10, 60), false).verdict).toMatch(/Subject B/);
    expect(judgeSubjects("a", "b", arms(500, 20, 22), false).verdict).toBe("No clear difference.");
    await expect(createCampaign(ws, "user:x", { channel: "whatsapp", name: "x", templateId: owner, subjectB: "Hi" })).rejects.toMatchObject({ code: "EMAIL_ONLY" });
  });
});

describe("customer value", () => {
  it("says nothing without enough history, then flags regular customers who are late against their own rhythm", async () => {
    expect(riskOf(10, 10)).toBe("on_time"); expect(riskOf(20, 10)).toBe("late"); expect(riskOf(31, 10)).toBe("likely_lost");
    let n = 0;
    const buy = (email: string, days: number, over = {}) => recordOrder(ws, "webhook", { externalRef: `v${++n}`, email, total: 50, currency: "USD", occurredAt: new Date(Date.now() - days * DAY).toISOString(), ...over }, "webhook");
    await buy("early@example.com", 5);
    expect(await customerValue(ws)).toMatchObject({ typicalGap: null, firstYearValue: null, customers: [] });
    for (let i = 0; i < 10; i++) for (const d of [10, 40, 70]) await buy(`ok${i}@example.com`, d);
    for (let i = 0; i < 3; i++) for (const d of [60, 90, 120]) await buy(`late${i}@example.com`, d);
    await buy("refund@example.com", 1); await buy("refund@example.com", 1, { externalRef: `v${n}`, status: "refunded" });
    const v = await customerValue(ws);
    expect(Math.round(v.typicalGap!)).toBe(30);
    const late = v.customers.filter((c) => c.risk === "late");
    expect(late.map((c) => c.email).sort()).toEqual(["late0@example.com", "late1@example.com", "late2@example.com"]);
    expect(late[0]).toMatchObject({ value: 150, orders: 3, gap: 30, own: true });
    expect(v.top.some((c) => c.email === "refund@example.com")).toBe(false);
    expect((await detect(ws)).some((f) => f.kind === "customer_retention")).toBe(false); // no consent, no outreach idea
    for (const c of late) await recordConsent(ws, "t", c.id, { channel: "email", purpose: "marketing", status: "granted", source: "form", evidence: "Ticked the box" });
    expect((await detect(ws)).find((f) => f.kind === "customer_retention")!.title).toContain("3 good customers");
  });
});

it("every industry starter is a valid, distinct agent that can be activated", async () => {
  expect(PACKS).toHaveLength(10);
  for (const p of PACKS) {
    expect(overlapReport(packConfig(p)).filter((r) => r.verdict === "redundant"), p.id).toEqual([]);
    const a = await createCustom(ws, owner, { handle: p.handle, name: p.name, icon: p.icon, color: p.color, config: packConfig(p) });
    expect(a.status).toBe("draft");
    expect((await setStatus(ws, owner, a.id, "active")).status).toBe("active");
  }
});
