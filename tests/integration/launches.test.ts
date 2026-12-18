import { beforeEach, describe, expect, it } from "vitest";
import { q, q1 } from "@/lib/db";
import { createLaunch, draftMilestone, exportSignups, launchReport, listMilestones, planLaunch, planMilestones, publicLaunch, removeSignup, signup, updateLaunch } from "@/domain/launches";
import { executeTool } from "@/agents/guardian";
import { POST as signupRoute } from "@/app/api/public/launch/[slug]/signup/route";
import { resetDb, seedConnection, seedOwner, seedProduct, seedWorkspace } from "../helpers";

let owner: string, ws: string, product: string;
beforeEach(async () => {
  await resetDb();
  owner = await seedOwner();
  ws = await seedWorkspace(owner);
  product = await seedProduct(ws);
});
const inDays = (d: number) => new Date(Date.now() + d * 86400_000).toISOString();
const make = (over: Record<string, unknown> = {}) => createLaunch(ws, "user:x", { productId: product, name: "Book launch", slug: "money-book", launchAt: inDays(30), betaEnabled: true, ...over });
const publish = (id: string) => updateLaunch(ws, "user:x", id, { privacyUrl: "https://example.com/privacy", published: true });

describe("launch setup", () => {
  it("needs approved facts, a future date and a unique address; the page stays offline until a privacy link is added", async () => {
    const bare = (await q1<{ id: string }>(`INSERT INTO products(workspace_id, name, kind) VALUES ($1,'Bare','book') RETURNING id`, [ws]))!.id;
    await expect(make({ productId: bare })).rejects.toMatchObject({ code: "NO_FACTS" });
    await expect(make({ launchAt: inDays(-1) })).rejects.toMatchObject({ code: "LAUNCH_IN_PAST" });
    const { id } = await make();
    await expect(make()).rejects.toMatchObject({ code: "SLUG_TAKEN" });
    expect(await publicLaunch("money-book")).toBeNull();
    await expect(updateLaunch(ws, "user:x", id, { published: true })).rejects.toMatchObject({ code: "PRIVACY_REQUIRED" });
    await expect(updateLaunch(ws, "user:x", id, { privacyUrl: "http://example.com/p" })).rejects.toMatchObject({ code: "BAD_URL" });
    await publish(id);
    expect((await publicLaunch("money-book"))!.headline).toBe("Money Mechanics");
    await updateLaunch(ws, "user:x", id, { status: "archived" });
    expect(await publicLaunch("money-book")).toBeNull();
  });

  it("plans fact-only milestones in the future, each with a tracked link; drafts need approval and text-capable accounts", async () => {
    const plan = planMilestones({ launch_at: new Date(inDays(11)), beta_enabled: true, objective: "waitlist" }, { name: "Money Mechanics", approved_description: "A guide.", approved_facts: ["Fact one.", "Fact two."] }, "Torch", "UTC");
    expect(plan.map((m) => m.kind)).toEqual(["feature_demo", "feature_demo", "countdown", "countdown", "launch_day", "post_launch"]); // teaser/announcement/beta dates already passed
    expect(plan.every((m) => m.dueAt > new Date())).toBe(true);
    const { id } = await make();
    expect((await planLaunch(ws, "user:x", id, "UTC")).milestones).toBe(10); // teaser, announcement, beta, 3 demos, 2 countdowns, launch, follow-up
    const ms = await listMilestones(ws, id);
    expect(ms.every((m) => m.code)).toBe(true);
    expect(ms.find((m) => m.kind === "feature_demo")!.caption).toContain("Explains cash flow with worked examples");
    const yt = await seedConnection(ws, { provider: "youtube" });
    await expect(draftMilestone(ws, "user:x", owner, ms[0]!.id, [yt])).rejects.toMatchObject({ code: "NEEDS_MEDIA" });
    const li = await seedConnection(ws, { provider: "linkedin" });
    const d = await draftMilestone(ws, "user:x", owner, ms[0]!.id, [li]);
    const p = await q1<{ status: string; caption: string }>(`SELECT p.status, r.caption FROM posts p JOIN post_revisions r ON r.id=p.latest_revision_id WHERE p.id=$1`, [d.postIds[0]]);
    expect(p!.status).toBe("AWAITING_APPROVAL");
    expect(p!.caption).toContain(`/r/${ms[0]!.code}`);
    // Re-planning keeps drafted milestones and does not duplicate them.
    await planLaunch(ws, "user:x", id, "UTC");
    expect((await listMilestones(ws, id)).length).toBe(10);
  });
});

describe("public sign-up", () => {
  it("requires consent, ignores honeypot bots, never discloses existing addresses, tracks referrals and allows self-removal", async () => {
    const { id } = await make();
    await expect(signup("money-book", { email: "a@example.com", consent: true })).rejects.toMatchObject({ code: "NOT_FOUND" }); // offline
    await publish(id);
    await expect(signup("money-book", { email: "a@example.com", consent: false })).rejects.toThrow();
    await expect(signup("money-book", { email: "a@example.com", consent: true, website: "spam" })).rejects.toThrow();
    const a = await signup("money-book", { email: "A@Example.com", consent: true, wantsBeta: true, betaNote: "Small shop", source: "teaser" });
    expect(a.referralUrl).toMatch(/\/l\/money-book\?ref=/);
    const again = await signup("money-book", { email: "a@example.com", consent: true });
    expect(again).toEqual({ ok: true, referralUrl: null, removalUrl: null });
    const ref = new URL(a.referralUrl!).searchParams.get("ref")!;
    await signup("money-book", { email: "b@example.com", consent: true, ref });
    const row = await q1<{ email: string; wants_beta: boolean; consent_text: string; source: string }>(`SELECT email, wants_beta, consent_text, source FROM launch_signups WHERE email='a@example.com'`);
    expect(row).toMatchObject({ email: "a@example.com", wants_beta: true, source: "teaser" });
    expect(row!.consent_text).toMatch(/I agree that/);
    const r = await launchReport(ws, id, "UTC");
    expect(r).toMatchObject({ signups: 2, betaTesters: 1, referredSignups: 1 });
    expect(r.topReferrers).toEqual([{ who: "a***@example.com", n: 1 }]);
    expect(JSON.stringify(r)).not.toContain("b@example.com");
    const csv = await exportSignups(ws, "user:x", id);
    expect(csv.split("\n")).toHaveLength(3);
    expect(await q1(`SELECT 1 FROM audit_events WHERE action='launch.signups_exported'`)).toBeTruthy();
    const token = new URL(a.removalUrl!).searchParams.get("t")!;
    expect(await removeSignup("other-slug", token)).toBe(false);
    expect(await removeSignup("money-book", token)).toBe(true);
    expect(await removeSignup("money-book", token)).toBe(false);
    expect((await launchReport(ws, id, "UTC")).signups).toBe(1);
  });

  it("route rate-limits per client and never stores the address", async () => {
    const { id } = await make();
    await publish(id);
    const call = (email: string) => signupRoute(new Request("http://x/api", { method: "POST", headers: { "x-forwarded-for": "203.0.113.9" }, body: JSON.stringify({ email, consent: true }) }) as never, { params: Promise.resolve({ slug: "money-book" }) });
    for (let k = 0; k < 5; k++) expect((await call(`u${k}@example.com`)).status).toBe(200);
    expect((await call("u6@example.com")).status).toBe(429);
    expect((await call("bad")).status).toBe(429);
    const cols = await q<{ column_name: string }>(`SELECT column_name FROM information_schema.columns WHERE table_name='launch_signups'`);
    expect(cols.map((c) => c.column_name)).not.toContain("ip");
    expect(await q1(`SELECT 1 FROM rate_limits WHERE key LIKE '%203.0.113.9%'`)).toBeNull();
  });
});

describe("Commander tools", () => {
  it("creates and plans a launch with an offline page; reports never include e-mail addresses; Scout cannot create", async () => {
    const ctx = { workspaceId: ws, tz: "UTC", userId: owner, agent: "commander" };
    const c = await executeTool(ctx, "create_launch", { productId: product, name: "Launch", slug: "agent-launch", launchAt: inDays(20) });
    if (c.status !== "ok") throw new Error(JSON.stringify(c));
    const launchId = (c.result as { data: { launchId: string } }).data.launchId;
    expect((await executeTool(ctx, "plan_launch", { launchId })).status).toBe("ok");
    expect(await publicLaunch("agent-launch")).toBeNull();
    expect((await executeTool(ctx, "launch_report", { launchId })).status).toBe("ok");
    expect((await executeTool({ ...ctx, agent: "scout" }, "create_launch", { productId: product, name: "x", slug: "scout-launch", launchAt: inDays(20) })).status).toBe("denied");
  });
});
