import { beforeEach, describe, expect, it } from "vitest";
import { q1 } from "@/lib/db";
import { canMessage, consentState, createDeal, eraseContact, importLaunchSignups, logInteraction, moveDeal, pipeline, recordConsent, rescore, segmentContacts, suppress, upsertContact } from "@/domain/customers";
import { createLaunch, signup, updateLaunch } from "@/domain/launches";
import { executeTool } from "@/agents/guardian";
import { AGENTS, routeMessage } from "@/agents/registry";
import { resetDb, seedOwner, seedProduct, seedWorkspace } from "../helpers";

let owner: string, ws: string, other: string;
beforeEach(async () => {
  await resetDb();
  owner = await seedOwner();
  ws = await seedWorkspace(owner, "Brand A");
  other = await seedWorkspace(owner, "Brand B");
});
const ev = { source: "workshop", evidence: "Signed the newsletter sheet at the 3 Dec workshop" };

describe("contacts and consent", () => {
  it("merges by email/phone, keeps an append-only consent history and gates messaging on consent and suppression", async () => {
    const { contact: a, created } = await upsertContact(ws, "user:x", { email: "Ada@Example.com", name: "Ada" }, "owner");
    expect(created).toBe(true);
    const again = await upsertContact(ws, "user:x", { email: "ada@example.com", phone: "+2348012345678", company: "Acme" }, "owner");
    expect(again).toMatchObject({ created: false, contact: { id: a.id, phone: "+2348012345678", company: "Acme", name: "Ada" } });
    expect(await canMessage(ws, a.id, "email", "marketing")).toMatchObject({ ok: false, reason: /No email marketing consent/ });
    await recordConsent(ws, "user:x", a.id, { channel: "email", purpose: "marketing", status: "granted", ...ev });
    expect(await canMessage(ws, a.id, "email", "marketing")).toMatchObject({ ok: true, address: "ada@example.com" });
    expect((await canMessage(ws, a.id, "email", "service")).ok).toBe(false); // purposes are separate
    await suppress(ws, "email", "ada@example.com", "unsubscribed");
    expect(await canMessage(ws, a.id, "email", "marketing")).toMatchObject({ ok: false, reason: /suppression/ });
    // A new explicit opt-in lifts an unsubscribe, never a bounce.
    await recordConsent(ws, "user:x", a.id, { channel: "email", purpose: "marketing", status: "granted", source: "re-subscribe form", evidence: "Re-subscribed via the website form" });
    expect((await canMessage(ws, a.id, "email", "marketing")).ok).toBe(true);
    await suppress(ws, "email", "ada@example.com", "bounced");
    await recordConsent(ws, "user:x", a.id, { channel: "email", purpose: "marketing", status: "granted", ...ev });
    expect((await canMessage(ws, a.id, "email", "marketing")).ok).toBe(false);
    expect((await q1<{ n: number }>(`SELECT count(*)::int n FROM consents WHERE contact_id=$1`, [a.id]))!.n).toBe(3);
    await expect(recordConsent(ws, "user:x", a.id, { channel: "email", purpose: "marketing", status: "granted", source: "x", evidence: "no" })).rejects.toThrow();
    await expect(upsertContact(ws, "user:x", { name: "Nobody" }, "owner")).rejects.toThrow(/email address or a phone/);
    await expect(upsertContact(ws, "user:x", { phone: "08012345678" }, "owner")).rejects.toThrow(/international format/);
  });

  it("erasure removes the person but keeps their unsubscribe; brands are isolated", async () => {
    const { contact } = await upsertContact(ws, "user:x", { email: "bo@example.com" }, "owner");
    await suppress(ws, "email", "bo@example.com", "unsubscribed");
    await eraseContact(ws, "user:x", contact.id);
    expect(await q1(`SELECT 1 FROM contacts WHERE id=$1`, [contact.id])).toBeNull();
    expect(await q1(`SELECT 1 FROM suppressions WHERE workspace_id=$1 AND address='bo@example.com'`, [ws])).toBeTruthy();
    const { contact: c2 } = await upsertContact(ws, "user:x", { email: "bo@example.com" }, "owner");
    expect((await canMessage(ws, c2.id, "email", "marketing")).ok).toBe(false);
    await expect(eraseContact(other, "user:x", c2.id)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(recordConsent(other, "user:x", c2.id, { channel: "email", purpose: "marketing", status: "granted", ...ev })).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("imports consented launch sign-ups once, with the ticked wording as evidence", async () => {
    const product = await seedProduct(ws);
    const l = await createLaunch(ws, "user:x", { productId: product, name: "L", slug: "brand-a-l", launchAt: new Date(Date.now() + 9 * 864e5).toISOString() });
    await updateLaunch(ws, "user:x", l.id, { privacyUrl: "https://example.com/p", published: true });
    await signup("brand-a-l", { email: "fan@example.com", consent: true });
    expect(await importLaunchSignups(ws, "user:x")).toEqual({ scanned: 1, created: 1 });
    expect(await importLaunchSignups(ws, "user:x")).toEqual({ scanned: 1, created: 0 });
    const c = (await q1<{ id: string; lifecycle: string; score: number }>(`SELECT id, lifecycle, score FROM contacts WHERE email='fan@example.com'`))!;
    expect(c).toMatchObject({ lifecycle: "subscriber", score: 10 });
    const k = await consentState(c.id);
    expect(k[0]).toMatchObject({ channel: "email", purpose: "marketing", status: "granted" });
    expect(k[0]!.evidence).toMatch(/^Ticked: "I agree that/);
    expect((await q1<{ n: number }>(`SELECT count(*)::int n FROM interactions WHERE contact_id=$1 AND kind='signup'`, [c.id]))!.n).toBe(1);
  });
});

describe("scoring, pipeline and segments", () => {
  it("scores deterministically with caps, runs the pipeline and builds consent-aware segments", async () => {
    const { contact: a } = await upsertContact(ws, "user:x", { email: "a@example.com" }, "owner");
    const { contact: b } = await upsertContact(ws, "user:x", { email: "b@example.com", tags: ["vip"] }, "owner");
    for (let k = 0; k < 8; k++) await logInteraction(ws, a.id, "email_open", "Opened");
    await logInteraction(ws, a.id, "email_click", "Clicked");
    const s = await rescore(a.id);
    expect(s.score).toBe(15 + 8); // opens capped at 15
    await logInteraction(ws, b.id, "email_bounce", "Bounced");
    expect((await rescore(b.id)).score).toBe(-20);

    const d = await createDeal(ws, "user:x", { contactId: a.id, title: "Annual plan", value: 1200, currency: "USD" });
    await moveDeal(ws, "user:x", d.id, "qualified");
    expect((await rescore(a.id)).score).toBe(15 + 8 + 20);
    await moveDeal(ws, "user:x", d.id, "won");
    expect((await q1<{ lifecycle: string }>(`SELECT lifecycle FROM contacts WHERE id=$1`, [a.id]))!.lifecycle).toBe("customer");
    await expect(moveDeal(ws, "user:x", d.id, "lost")).rejects.toMatchObject({ code: "DEAL_CLOSED" });
    const p = await pipeline(ws);
    expect(p.winRate).toBe(1);
    expect(p.stages.find((x) => x.stage === "won")!.value).toEqual({ USD: 1200 });

    await recordConsent(ws, "user:x", b.id, { channel: "email", purpose: "marketing", status: "granted", ...ev });
    expect((await segmentContacts(ws, { tagsAny: ["vip"] })).map((c) => c.id)).toEqual([b.id]);
    expect((await segmentContacts(ws, { consent: { channel: "email", purpose: "marketing" } })).map((c) => c.id)).toEqual([b.id]);
    await suppress(ws, "email", "b@example.com", "unsubscribed");
    expect(await segmentContacts(ws, { consent: { channel: "email", purpose: "marketing" } })).toHaveLength(0);
    expect((await segmentContacts(ws, { lifecycle: ["customer"] })).map((c) => c.id)).toEqual([a.id]);
    expect(await segmentContacts(other, {})).toHaveLength(0);
  });
});

describe("CRM and Sales agents", () => {
  it("see masked details only, stay in their lane, and need approval to close deals", async () => {
    const { contact } = await upsertContact(ws, "user:x", { email: "secret.person@example.com", phone: "+2348012345678", name: "Chi" }, "owner");
    const ctx = { workspaceId: ws, tz: "UTC", userId: owner, agent: "crm" };
    const found = await executeTool(ctx, "crm_find_contacts", {});
    expect(found.status).toBe("ok");
    const json = JSON.stringify(found);
    expect(json).not.toContain("secret.person@example.com");
    expect(json).not.toContain("+2348012345678");
    expect(json).toContain("s***@example.com");
    expect((await executeTool(ctx, "crm_contact", { contactId: contact.id })).status).toBe("ok");
    // Lanes: CRM cannot open deals; Sales cannot tag contacts; neither can publish or message.
    expect((await executeTool(ctx, "sales_create_deal", { contactId: contact.id, title: "x" })).status).toBe("denied");
    const sales = { ...ctx, agent: "sales" };
    expect((await executeTool(sales, "crm_tag_contacts", { contactIds: [contact.id], add: ["x"] })).status).toBe("denied");
    const deal = await executeTool(sales, "sales_create_deal", { contactId: contact.id, title: "Workshop package" });
    expect(deal.status).toBe("ok");
    const id = (deal as { result: { data: { id: string } } }).result.data.id;
    expect((await executeTool(sales, "sales_close_deal", { dealId: id, outcome: "won" })).status).toBe("needs_approval");
    expect((await q1<{ stage: string }>(`SELECT stage FROM deals WHERE id=$1`, [id]))!.stage).toBe("new");
    // Other brand's contact is invisible.
    expect(JSON.stringify(await executeTool({ ...ctx, workspaceId: other }, "crm_contact", { contactId: contact.id }))).toContain("Contact not found");
    // Routing and roles.
    expect(routeMessage("Show my sales pipeline and open deals").agent).toBe("sales");
    expect(routeMessage("Which contacts are in the vip segment?").agent).toBe("crm");
    for (const t of ["publish_post", "schedule_post", "create_post_draft"]) { expect(AGENTS.crm.tools).not.toContain(t); expect(AGENTS.sales.tools).not.toContain(t); }
  });
});
