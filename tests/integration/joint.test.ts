import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import { executeTool } from "@/agents/guardian";
import { searchMentions } from "@/agents/mentions";
import "@/agents/tools-ops";
import { q, q1 } from "@/lib/db";
import { needed } from "@/lib/roles";
import { addCost } from "@/domain/attribution";
import { recordOrder } from "@/domain/commerce";
import { canMessage, consentState, recordConsent, suppress, upsertContact } from "@/domain/customers";
import { createLaunch, draftMilestone, listMilestones, planLaunch, removeSignup, signup, updateLaunch } from "@/domain/launches";
import { approvePost, schedulePost } from "@/domain/posts";
import { publishPost } from "@/domain/publish";
import { changeMember } from "@/domain/team";
import { tx } from "@/lib/db";
import { addIdea, approveOffer, bring, changeJoint, complain, createJoint, forAgents, fullView, giveTo, jointTick, mission, myMission, myMissions, proposePartner, share, startJoint, stopJoint, withdrawOffer } from "@/joint/joint";
import { listVariants, trackProduct } from "@/orders/stock";
import { confirmOrder, createOrder } from "@/orders/orders";
import { recordManual, recordManualRefund } from "@/payments/payments";
import { installMock, postStatus, resetDb, seedConnection, seedOwner, seedWorkspace, takeJob } from "../helpers";

let owner: string, ws: { id: string; timezone: string }, kemi: string, launch: string, id: string, product: string, red: string;
const day = 86400_000, inDays = (d: number) => new Date(Date.now() + d * day).toISOString(), mail = (n: number) => `p${n}@x.test`;
const member = async (email: string, role: string) => { const u = (await q1<{ id: string }>(`INSERT INTO users(email, password_hash, role) VALUES ($1,'x','member') RETURNING id`, [email]))!.id; await q(`INSERT INTO workspace_members(workspace_id, user_id, role) VALUES ($1,$2,$3)`, [ws.id, u, role]); return u; };
const view = () => fullView(ws.id, id), yes = async (o: object = {}) => approveOffer(ws.id, owner, id, { seen: (await view()).goods.terms, maxDiscount: 10, minStock: 2, ...o });
const join = (n: number, slug = "gown") => signup(slug, { email: mail(n), consent: true }), sale = (ref: string, o: object) => recordOrder(ws.id, "t", { externalRef: ref, status: "paid", total: 20_000, currency: "NGN", items: [{ name: "Gown (Red)", quantity: 1, unitPrice: 20_000 }], occurredAt: new Date().toISOString(), ...o }, "webhook");
const page = async (slug: string) => { const l = (await createLaunch(ws.id, "t", { productId: product, name: `Launch ${slug}`, slug, launchAt: inDays(30) })).id; await updateLaunch(ws.id, "t", l, { privacyUrl: "https://example.com/p", published: true }); return l; };
beforeEach(async () => {
  await resetDb(); owner = await seedOwner(); ws = { id: await seedWorkspace(owner, "Ada Fashion", "Africa/Lagos"), timezone: "Africa/Lagos" }; kemi = await member("kemi@x.test", "staff");
  product = (await trackProduct(ws.id, "t", { name: "Gown", price: 2_000_000, currency: "NGN", options: [{ name: "Red", quantity: 10, cost: 1_200_000 }, { name: "Blue", quantity: 5, price: 2_500_000, cost: 1_300_000 }] })).id; red = (await listVariants(ws.id)).find((v) => v.name === "Red")!.id;
  await q(`UPDATE products SET approved_description='A gown.', approved_facts='{"Sewn in Lagos"}' WHERE id=$1`, [product]); launch = await page("gown"); id = (await createJoint(ws, owner, { launchId: launch, currency: "NGN", target: 10_000_000, maxSpend: 500_000 })).id;
});

describe("T15: a restricted marketer", () => {
  it("learns whether it may be promoted, and no cost, margin, limit or sum; taking it away works at once everywhere", async () => {
    await expect(myMission(ws.id, kemi, id)).rejects.toMatchObject({ status: 404 }); await share(ws.id, owner, id, kemi, true); await share(ws.id, owner, id, kemi, true); expect(await myMissions(ws.id, kemi)).toEqual([]); // not before it starts
    await yes(); await startJoint(ws.id, owner, id); await addCost(ws.id, "t", { launchId: launch, kind: "ad_spend", amount: 1234.56, currency: "NGN", incurredOn: new Date().toISOString().slice(0, 10) }); await join(1); await jointTick(); await sale("A1", { email: mail(1) });
    const v = await myMission(ws.id, kemi, id); expect(v).toMatchObject({ mayPromote: true, price: "from ₦20,000", joined: 1, orders: 1, facts: ["Sewn in Lagos"] });
    expect(Object.keys(v).sort()).toEqual(["description", "facts", "from", "id", "ideas", "joined", "mayPromote", "orders", "over", "page", "price", "product", "title", "to"]);
    expect(JSON.stringify(v)).not.toMatch(/12,?000|13,?000|100,?000|1,?234|p1@|margin|cost/i);
    await addIdea(ws.id, kemi, id, "Show the red one in the sun"); expect((await view()).ideas).toMatchObject([{ by: "kemi@x.test", done: false }]);
    await share(ws.id, owner, id, kemi, false); for (const f of [() => myMission(ws.id, kemi, id), () => addIdea(ws.id, kemi, id, "One more")]) await expect(f()).rejects.toMatchObject({ status: 404 }); expect(await myMissions(ws.id, kemi)).toEqual([]);
    // Nothing that this person saw is kept as a copy that could still be read.
    expect(await q(`SELECT 1 FROM notifications WHERE workspace_id=$1 AND message ~ '20,000|1,234'`, [ws.id])).toEqual([]);
  });
  it("loses it with the role, and coming back does not bring it back; only the owner shares, and only with that role", async () => {
    await yes(); await startJoint(ws.id, owner, id); await share(ws.id, owner, id, kemi, true); await changeMember(ws.id, owner, kemi, "remove"); await expect(myMission(ws.id, kemi, id)).rejects.toMatchObject({ status: 404 });
    await q(`INSERT INTO workspace_members(workspace_id, user_id, role) VALUES ($1,$2,'staff')`, [ws.id, kemi]); await expect(myMission(ws.id, kemi, id)).rejects.toMatchObject({ status: 404 });
    await expect(share(ws.id, owner, id, await member("eddy@x.test", "editor"), true)).rejects.toMatchObject({ status: 404 });
    for (const [op, role] of [["create", "editor"], ["pause", "editor"], ["idea", "editor"], ["offer", "manager"], ["withdraw", "manager"], ["start", "manager"], ["end", "manager"], ["change", "manager"], ["x", "manager"], ["share", "owner"]]) expect(needed("/api/joint", "POST", op), op).toBe(role);
  });
  it("and an agent get the same answer, and nothing for someone without rights", async () => {
    await yes(); await startJoint(ws.id, owner, id); const ctx = { workspaceId: ws.id, tz: ws.timezone, userId: owner, agent: "scout" }, r = await executeTool(ctx as never, "shared_missions", {});
    expect(r).toMatchObject({ status: "ok", result: { data: [{ mayPromote: true, state: "active" }] } }); expect(JSON.stringify(r)).not.toMatch(/12,?000|1200000|500000|10000000|cost"|margin/); expect(await forAgents(ws.id, kemi)).toEqual([]);
    const other = { id: await seedWorkspace(owner, "Other"), timezone: "UTC" }; expect(await forAgents(other.id, owner)).toEqual([]); for (const f of [() => fullView(other.id, id), () => yes().then(() => approveOffer(other.id, owner, id, { seen: [], maxDiscount: 0, minStock: 0 })), () => stopJoint(other.id, owner, id, "end"), () => startJoint(other.id, owner, id)]) await expect(f()).rejects.toMatchObject({ status: 404 });
    expect((await searchMentions({ workspaceId: ws.id, userId: owner }, "Business.Fin")).map((m) => [m.label, m.id])).toEqual([["Business.Finance", "commerce"]]); expect((await searchMentions({ workspaceId: ws.id, userId: owner }, "growth.")).map((m) => m.id)).toContain("scout");
  });
});

describe("T16: people and money", () => {
  it("brings in each person once, also when two run together, keeps what they agreed to and an earlier no", async () => {
    await suppress(ws.id, "email", mail(3), "unsubscribed"); const known = (await upsertContact(ws.id, "t", { email: mail(2), name: "Known" }, "owner")).contact.id; for (const n of [1, 2, 3]) await join(n);
    await yes(); expect(await bring(await mission(ws.id, id))).toBe(0); await startJoint(ws.id, owner, id); const m = await mission(ws.id, id); await join(4); expect((await Promise.all([bring(m), bring(m), jointTick()])).slice(0, 2).every((n) => (n as number) <= 1)).toBe(true);
    expect((await view()).counts).toEqual({ signups: 4, leads: 4, added: 2, known: 1, blocked: 1 });
    expect(await q(`SELECT state, count(*)::int n FROM joint_leads GROUP BY 1 ORDER BY 1`)).toEqual([{ state: "added", n: 2 }, { state: "blocked", n: 1 }, { state: "known", n: 1 }]);
    expect(await q(`SELECT 1 FROM contacts WHERE workspace_id=$1`, [ws.id])).toHaveLength(4); expect(await q(`SELECT 1 FROM consents`)).toHaveLength(4); expect((await consentState(known))[0]).toMatchObject({ status: "granted", source: "launch page: Launch gown" });
    const three = (await q1<{ id: string }>(`SELECT id FROM contacts WHERE email=$1`, [mail(3)]))!.id; expect((await canMessage(ws.id, three, "email", "marketing")).ok).toBe(false); expect(await q(`SELECT 1 FROM outbound_messages`)).toEqual([]);
  });
  it("stops offers for someone who leaves the list, unless they agreed to them elsewhere", async () => {
    await yes(); await startJoint(ws.id, owner, id); const tokens = []; for (const n of [1, 2]) tokens.push(new URL((await join(n)).removalUrl!).searchParams.get("t")!); await jointTick(); const c = async (n: number) => (await q1<{ id: string }>(`SELECT id FROM contacts WHERE email=$1`, [mail(n)]))!.id;
    await recordConsent(ws.id, "t", await c(2), { channel: "email", purpose: "marketing", status: "granted", source: "shop form", evidence: "Ticked at the counter" }); for (const t of tokens) expect(await removeSignup("gown", t)).toBe(true);
    expect((await canMessage(ws.id, await c(1), "email", "marketing")).ok).toBe(false); expect((await canMessage(ws.id, await c(2), "email", "marketing")).ok).toBe(true);
  });
  it("counts an order once, follows refunds, and says which costs are missing", async () => {
    await yes(); await startJoint(ws.id, owner, id); await join(1); await jointTick(); const code = (await planLaunch(ws.id, "t", launch, "UTC"), (await listMilestones(ws.id, launch))[0]!.code!);
    await sale("A1", { email: mail(1), linkCode: code }); await sale("A2", { email: mail(1) }); await sale("A3", { email: mail(1), items: [{ name: "Gownette", quantity: 1, unitPrice: 20_000 }] }); await sale("A4", { email: "stranger@x.test" }); await sale("A5", { email: mail(1), linkCode: "elsewhere" }); await sale("A6", { email: mail(1), total: 30_000, items: [{ name: "Gown", quantity: 1, unitPrice: 20_000 }, { name: "Hat", quantity: 1, unitPrice: 10_000 }] });
    let r = (await view()).results; expect(r).toMatchObject({ orders: 3, byLink: 1, byList: 2, gross: 6_000_000, refunds: 0, goods: 0, direct: 0 }); expect(r.missing).toEqual([expect.stringMatching(/not known for 3 orders/), "No campaign costs were entered", expect.stringMatching(/fees/)]);
    await sale("A2", { email: mail(1), status: "refunded" }); await addCost(ws.id, "t", { launchId: launch, kind: "production", amount: 1000, currency: "NGN", incurredOn: new Date().toISOString().slice(0, 10) });
    r = (await view()).results; expect(r).toMatchObject({ orders: 3, refunded: 1, refunds: 2_000_000, net: 4_000_000, direct: 100_000, left: 3_900_000 }); expect(r.missing).toHaveLength(2); expect((await view()).allSales).toBe(8_000_000);
  });
  it("reads the real cost of an order made in Torch, part of the money given back, and never counts practice", async () => {
    await yes(); await startJoint(ws.id, owner, id); await join(1); await jointTick(); const contactId = (await q1<{ id: string }>(`SELECT id FROM contacts WHERE email=$1`, [mail(1)]))!.id;
    for (const test of [false, true]) { const o = await createOrder(ws.id, `user:${owner}`, { contactId, currency: "NGN", test, items: [{ variantId: red, quantity: 2, unitPrice: 2_000_000 }] }); await confirmOrder(ws.id, `user:${owner}`, o.id); const inv = (await q1<{ invoice_id: string }>(`SELECT invoice_id FROM open_orders WHERE id=$1`, [o.id]))!.invoice_id; await recordManual(ws.id, { id: owner, name: "Owner" }, { invoiceId: inv, source: "cash", amount: 4_000_000, paidAt: new Date().toISOString(), key: randomUUID() }); }
    expect((await view()).results).toMatchObject({ orders: 1, gross: 4_000_000, goods: 2_400_000, left: 1_600_000 });
    const pay = (await q1<{ id: string }>(`SELECT p.id FROM payments p JOIN invoices i ON i.id=p.invoice_id WHERE NOT i.test`))!.id; await recordManualRefund(ws.id, owner, pay, 500_000); expect((await view()).results).toMatchObject({ refunds: 500_000, left: 1_100_000 });
  });
  it("gives a sale to the latest list only, and compares with the time before only when there are records", async () => {
    await yes(); await startJoint(ws.id, owner, id); expect((await view()).baseline).toBeNull(); const second = (await createJoint(ws, owner, { launchId: await page("second"), currency: "NGN", target: 1_000_000 })).id;
    await approveOffer(ws.id, owner, second, { seen: (await fullView(ws.id, second)).goods.terms, maxDiscount: 0, minStock: 1 }); await sale("OLD", { occurredAt: inDays(-100), email: "z@x.test" }); await sale("OLD2", { occurredAt: inDays(-5), email: "z@x.test" }); await startJoint(ws.id, owner, second); expect((await fullView(ws.id, second)).baseline).toBe(2_000_000);
    await join(1); await jointTick(); await join(1, "second"); await jointTick(); await sale("B1", { email: mail(1) }); expect([(await view()).results.orders, (await fullView(ws.id, second)).results.orders]).toEqual([0, 1]);
  });
});

describe("what holds a campaign", () => {
  it("needs a yes to these exact terms, never below cost", async () => {
    await expect(startJoint(ws.id, owner, id)).rejects.toMatchObject({ code: "NOT_READY" }); const was = (await view()).goods.terms; expect((await view()).room).toBe(40); await expect(yes({ maxDiscount: 41 })).rejects.toMatchObject({ code: "BELOW_COST" }); await expect(yes({ minStock: 16 })).rejects.toMatchObject({ code: "LOW_STOCK" });
    await q(`UPDATE product_variants SET price=2100000 WHERE id=$1`, [red]); await expect(yes({ seen: was })).rejects.toMatchObject({ code: "OFFER_CHANGED" }); await yes(); await startJoint(ws.id, owner, id); expect((await createJoint(ws, owner, { launchId: launch, currency: "NGN", target: 1 })).id).toBe(id);
    await expect(changeJoint(ws.id, owner, id, { target: 1, maxSpend: 0, endsOn: inDays(400).slice(0, 10) })).rejects.toMatchObject({ code: "BAD_DATE" });
  });
  it("pauses on a new price, low stock, used-up budget or a yes taken back, tells the owner once, and waits for a person", async () => {
    await yes(); await startJoint(ws.id, owner, id); const paused = async (why: string | null) => { await jointTick(); await jointTick(); expect((await mission(ws.id, id)).pause_reason).toBe(why); }; await paused(null);
    await q(`UPDATE product_variants SET cost=1400000 WHERE id=$1`, [red]); await paused("offer_changed"); await join(1); await jointTick(); expect((await view()).counts.leads).toBe(0); await expect(startJoint(ws.id, owner, id)).rejects.toMatchObject({ code: "NOT_READY" }); await yes(); await paused("offer_changed"); await startJoint(ws.id, owner, id); expect((await view()).counts.leads).toBe(1);
    await q(`UPDATE product_variants SET on_hand=CASE WHEN id=$2 THEN 0 ELSE 1 END WHERE product_id=$1`, [product, red]); await paused("stock"); await q(`UPDATE product_variants SET on_hand=9 WHERE product_id=$1`, [product]); await startJoint(ws.id, owner, id);
    await addCost(ws.id, "t", { launchId: launch, kind: "ad_spend", amount: 5000, currency: "NGN", incurredOn: new Date().toISOString().slice(0, 10) }); await paused("budget"); await changeJoint(ws.id, owner, id, { target: 10_000_000, maxSpend: 900_000, endsOn: inDays(50).slice(0, 10) }); await startJoint(ws.id, owner, id); await withdrawOffer(ws.id, owner, id); expect((await mission(ws.id, id)).pause_reason).toBe("offer_missing");
    expect(await q(`SELECT 1 FROM notifications WHERE workspace_id=$1 AND kind='joint'`, [ws.id])).toHaveLength(3); await q(`UPDATE joint_missions SET starts_on=starts_on-90, ends_on=ends_on-90`); await jointTick(); expect((await mission(ws.id, id)).status).toBe("ended"); await expect(startJoint(ws.id, owner, id)).rejects.toMatchObject({ code: "ENDED" });
  });
  it("T20: an approved post waits while the mission is not running, and posts of other launches do not", async () => {
    installMock(); const conn = await seedConnection(ws.id), go = async (l: string) => { await planLaunch(ws.id, "t", l, "UTC"); const post = (await draftMilestone(ws.id, "t", owner, (await listMilestones(ws.id, l))[0]!.id, [conn])).postIds[0]!; await tx(async (c) => { await approvePost(c, ws.id, post, `user:${owner}`); await schedulePost(c, ws.id, post, new Date(), "t"); }); await takeJob(post); await publishPost({ postId: post, revisionId: (await q1<{ r: string }>(`SELECT approved_revision_id r FROM posts WHERE id=$1`, [post]))!.r }, { sleep: async () => {} } as never); return postStatus(post); };
    expect(await go(launch)).toMatchObject({ status: "BLOCKED", status_reason: expect.stringMatching(/SHARED_MISSION_NOT_STARTED/) }); expect((await go(await page("plain"))).status).not.toBe("BLOCKED");
    await yes(); await startJoint(ws.id, owner, id); await q(`UPDATE launch_milestones SET status='skipped' WHERE launch_id=$1 AND status='drafted'`, [launch]);
    // Nobody has looked since the price changed: the post itself finds out.
    await q(`UPDATE product_variants SET price=1900000 WHERE id=$1`, [red]); await q(`DELETE FROM launch_milestones WHERE launch_id=$1`, [launch]); expect((await go(launch)).status_reason).toMatch(/SHARED_MISSION_PAUSED: A price/);
    await yes(); await q(`DELETE FROM launch_milestones WHERE launch_id=$1`, [launch]); expect((await go(launch)).status).not.toBe("BLOCKED");
  });
});

describe("what belongs to somebody else", () => {
  it("a complaint of someone in this mission becomes one ticket, and nothing is sent or promised", async () => {
    await yes(); await startJoint(ws.id, owner, id); await join(1); await jointTick(); const stranger = await upsertContact(ws.id, "t", { email: "stranger@x.test" }, "owner"), v = await view(); expect(v.buyers).toHaveLength(1); const who = v.buyers[0]!.id, c = { contactId: who, what: "The red gown came torn.", urgent: true };
    const a = await complain(ws.id, owner, id, c), b = await complain(ws.id, owner, id, c); expect(b.id).toBe(a.id); expect(await q(`SELECT subject, priority, contact_id, status FROM support_tickets`)).toEqual([{ subject: "Launch gown: The red gown came torn.", priority: "urgent", contact_id: who, status: "open" }]); expect((await view()).cases).toMatchObject([{ ticket: { status: "open", priority: "urgent" }, partner: null }]);
    await expect(complain(ws.id, owner, id, { contactId: stranger.contact.id, what: "Not in this mission" })).rejects.toMatchObject({ status: 404 }); const other = await seedWorkspace(owner, "Other"); await expect(complain(other, owner, id, c)).rejects.toMatchObject({ status: 404 }); expect(await q(`SELECT 1 FROM outbound_messages`)).toEqual([]);
    await stopJoint(ws.id, owner, id, "end"); await complain(ws.id, owner, id, { ...c, what: "It came late too." }); // people also complain afterwards
  });
  it("a partner waits in Partnerships for a person, once, and is never given anything", async () => {
    const i = { name: "Lagos Bridal Fair", website: "https://fair.example.com", what: "A table at their fair in March" }, a = await proposePartner(ws.id, owner, id, i), b = await proposePartner(ws.id, owner, id, { ...i, what: "Two tables now" }); expect(b).toEqual({ id: a.id, known: true }); expect(await q(`SELECT status, name FROM partners`)).toEqual([{ status: "found", name: "Lagos Bridal Fair" }]); expect((await view()).cases).toMatchObject([{ note: "Two tables now", partner: { id: a.id } }]); expect(await q(`SELECT 1 FROM partner_messages`)).toEqual([]);
    await stopJoint(ws.id, owner, id, "end"); await expect(proposePartner(ws.id, owner, id, i)).rejects.toMatchObject({ code: "ENDED" });
  });
  it("somebody else can answer for it, if they see all of it; a restricted marketer can do none of this", async () => {
    const tola = await member("tola@x.test", "editor"), vera = await member("vera@x.test", "viewer"); await giveTo(ws.id, owner, id, tola); expect(await view()).toMatchObject({ owner: "tola@x.test" }); for (const u of [kemi, vera, randomUUID()]) await expect(giveTo(ws.id, owner, id, u)).rejects.toMatchObject({ status: 404 });
    expect([needed("/api/joint", "POST", "complaint"), needed("/api/joint", "POST", "partner"), needed("/api/joint", "POST", "give")]).toEqual(["editor", "editor", "manager"]); await share(ws.id, owner, id, kemi, true); await yes(); await startJoint(ws.id, owner, id); expect(JSON.stringify(await myMission(ws.id, kemi, id))).not.toMatch(/cases|buyers|tola/);
  });
});
