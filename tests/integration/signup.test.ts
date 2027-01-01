import { beforeEach, describe, expect, it } from "vitest";
import { q, q1 } from "@/lib/db";
import { createProvider, updateProvider } from "@/ai/config";
import { createSession, sessionFromToken, verifyPassword } from "@/lib/auth";
import { INSTALLATION, needed } from "@/lib/roles";
import { isGuestBrand } from "@/lib/tenancy";
import { listStatements } from "@/agents/dna";
import { canMessage } from "@/domain/customers";
import { firstInvoice, importItems, importPeople, saveFacts, savePay, setupOf, steps } from "@/domain/setup";
import { createAccount, landing, listNewBusinesses, makePasswordLink, makeSignupLink, passwordLinkOwner, setPassword, signupOpen, stopSignupLink } from "@/domain/signup";
import { listVariants } from "@/orders/stock";
import { getPack } from "@/orders/packs";
import { getDoc, publicDoc } from "@/payments/invoices";
import { getSettings } from "@/payments/records";
import { resetDb, seedOwner, seedWorkspace } from "../helpers";

let owner: string, home: string;
beforeEach(async () => { await resetDb(); owner = await seedOwner(); home = await seedWorkspace(owner, "Torch home", "Africa/Lagos"); });
const link = async (accounts = 5) => (await makeSignupLink(owner, { accounts, days: 14, note: "Pilot" })).url.split("/").pop()!;
const join = async (token: string, over: object = {}) => createAccount({ token, business: "Kemi Styles", kind: "fashion", email: "Kemi@Shop.test", password: "blue lace garden", timezone: "Africa/Lagos", ...over });

describe("creating an account", () => {
  it("prepares the business, sends nothing, and never makes a second installation owner", async () => {
    const r = await join(await link());
    expect(await q1(`SELECT email, role FROM users WHERE id=$1`, [r.userId])).toEqual({ email: "kemi@shop.test", role: "member" });
    expect(await q1(`SELECT role FROM workspace_members WHERE workspace_id=$1 AND user_id=$2`, [r.workspaceId, r.userId])).toEqual({ role: "owner" });
    expect(await getPack(r.workspaceId)).toMatchObject({ depositPercent: 50 }); expect(await setupOf(r.workspaceId)).toMatchObject({ business: "fashion", currency: "NGN", signedUp: true, items: 0, customers: 0, reminders: false });
    expect(await q(`SELECT 1 FROM outbound_messages`)).toHaveLength(0); expect(await landing(r.userId)).toBe("/start"); expect(await landing(owner)).toBe("/");
    expect(JSON.stringify([await q(`SELECT * FROM signup_links`), await q(`SELECT * FROM audit_events`)])).not.toMatch(/blue lace garden|kemi@shop/i);
  });
  it("lets in no more than the link allows, even at the same moment", async () => {
    const t = await link(2), r = await Promise.allSettled([1, 2, 3, 4].map((n) => join(t, { email: `v${n}@shop.test`, kind: "shop" })));
    expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(2); expect(await q1(`SELECT used FROM signup_links`)).toEqual({ used: 2 }); expect(await q(`SELECT 1 FROM users WHERE role='member'`)).toHaveLength(2); expect(await signupOpen(t)).toBe(false);
  });
  it("a refused try uses no place and leaves nothing half made", async () => {
    const t = await link(2); await join(t);
    await expect(join(t)).rejects.toThrow(/already has an account/); await expect(join(t, { email: "x@y.test", password: "short" })).rejects.toThrow(/12 characters/); await expect(join(t, { email: "x@y.test", role: "owner" })).rejects.toThrow();
    expect(await q1(`SELECT used, (SELECT count(*)::int FROM workspaces) w FROM signup_links`)).toEqual({ used: 1, w: 2 });
    await stopSignupLink(owner, (await q1<{ id: string }>(`SELECT id FROM signup_links`))!.id); await expect(join(t, { email: "x@y.test" })).rejects.toThrow(/no longer works/);
    const old = await link(); await q(`UPDATE signup_links SET expires_at=now() - interval '1 second'`); await expect(join(old, { email: "x@y.test" })).rejects.toThrow(/no longer works/); await expect(join("a".repeat(32), { email: "x@y.test" })).rejects.toThrow(/no longer works/);
  });
  it("keeps the owner's server, AI budget and links out of reach", async () => {
    const r = await join(await link());
    for (const p of ["/api/signup", "/api/ai/builtin", "/api/workspaces", "/api/hosting", "/api/system/stop"]) expect(INSTALLATION.some((x) => x.test(p)), p).toBe(true);
    const own = { kind: "openai", label: "Mine", lightModel: "a", strongModel: "b", isPaid: true, apiKey: "sk-test-key-123456" };
    for (const bad of [{ ...own, baseUrl: "http://169.254.169.254/latest" }, { ...own, kind: "ollama" }, { ...own, kind: "openai_compatible", baseUrl: "https://example.com/v1" }]) await expect(createProvider(r.workspaceId, r.userId, bad)).rejects.toThrow(/without another address/);
    const p = await createProvider(r.workspaceId, r.userId, own) as { id: string }; await expect(updateProvider(r.workspaceId, r.userId, p.id, { baseUrl: "http://10.0.0.1" })).rejects.toThrow(/without another address/); await updateProvider(r.workspaceId, r.userId, p.id, { label: "Still mine" });
    await createProvider(home, owner, { kind: "ollama", label: "Local", lightModel: "a", strongModel: "b", isPaid: false }); // the owner keeps every choice
    expect([await isGuestBrand(r.workspaceId), await isGuestBrand(home)]).toEqual([true, false]);
  });
});

describe("password links", () => {
  it("work once, end every open session, and replace each other", async () => {
    const r = await join(await link()), s = await createSession(r.userId), first = (await makePasswordLink(owner, r.userId)).url.split("/").pop()!, t = (await makePasswordLink(owner, r.userId)).url.split("/").pop()!;
    expect(await passwordLinkOwner(first)).toBeNull(); expect(await passwordLinkOwner(t)).toEqual({ email: "kemi@shop.test" });
    await expect(setPassword(t, "short")).rejects.toThrow(/12 characters/); await setPassword(t, "a new long password"); await expect(setPassword(t, "another long password")).rejects.toThrow(/no longer works/);
    expect(await sessionFromToken(s.token)).toBeNull(); expect(await verifyPassword((await q1<{ h: string }>(`SELECT password_hash h FROM users WHERE id=$1`, [r.userId]))!.h, "a new long password")).toBe(true);
    const late = (await makePasswordLink(owner, r.userId)).url.split("/").pop()!; await q(`UPDATE password_links SET expires_at=now()`); await expect(setPassword(late, "another long password")).rejects.toThrow(/no longer works/);
  });
});

describe("bringing in lists", () => {
  const items = [{ name: "Ankara gown", option: "Red, M", price: 4_500_000, quantity: 3 }, { name: "ankara gown", option: "Blue, L", price: 5_000_000, quantity: 0 }, { name: "Custom suit", price: 9_000_000 }];
  it("adds options with stock, and made-to-order items without, once", async () => {
    expect(await importItems(home, "user:x", { currency: "NGN", items })).toMatchObject({ added: 2, already: 0 });
    expect((await listVariants(home)).map((v) => [v.name, v.on_hand, v.price])).toEqual([["Blue, L", 0, "5000000"], ["Red, M", 3, null]].map((x) => expect.arrayContaining([x[0], x[1]])));
    expect(await q1(`SELECT price::text, currency FROM products WHERE name='Custom suit'`)).toEqual({ price: "90000.00", currency: "NGN" });
    expect(await importItems(home, "user:x", { currency: "NGN", items })).toMatchObject({ added: 0, already: 2 }); expect(await q(`SELECT 1 FROM products`)).toHaveLength(2);
    expect((await importItems(home, "user:x", { currency: "NGN", items: [{ name: "Cap", price: 100 }, { name: "Cap", price: 200 }] })).skipped[0]).toMatch(/more than once/);
  });
  it("adds customers without permission for marketing, and leaves existing ones alone", async () => {
    const people = [{ name: "Ada", phone: "+2348030000001", email: null }, { name: "Bola", phone: "+2348030000002", email: null }];
    expect(await importPeople(home, "user:x", { people })).toEqual({ added: 2, already: 0, birthdays: 0 }); expect(await importPeople(home, "user:x", { people: [{ ...people[0]!, name: "Other name" }] })).toEqual({ added: 0, already: 1, birthdays: 0 });
    const c = (await q1<{ id: string; name: string }>(`SELECT id, name FROM contacts WHERE phone='+2348030000001'`))!; expect(c.name).toBe("Ada"); expect(await canMessage(home, c.id, "whatsapp", "marketing")).toMatchObject({ ok: false });
    await expect(importPeople(home, "user:x", { people: [{ name: "Bad", phone: "0803", email: null }] })).rejects.toThrow(); expect(await q(`SELECT 1 FROM contacts`)).toHaveLength(2);
  });
  it("needs a manager", () => { for (const op of ["items", "people", "pay", "facts", "invoice"]) expect(needed("/api/setup", "POST", op)).toBe("manager"); });
});

describe("the three steps", () => {
  it("lead from an empty account to one invoice the customer can pay", async () => {
    const r = await join(await link(), { kind: "shop" }), w = r.workspaceId; expect(steps(await setupOf(w)).map((x) => x.done)).toEqual([false, false, false]);
    await importItems(w, `user:${r.userId}`, { currency: "NGN", items: [{ name: "Ankara gown", price: 4_500_000 }] });
    await expect(savePay(w, r.userId, { bank: "GTBank", number: "12", name: "Kemi", remind: true })).rejects.toThrow(/account number/);
    await savePay(w, r.userId, { bank: "GTBank", number: "0123 456 789", name: "Kemi Styles", remind: false }); expect(await getSettings(w)).toMatchObject({ reminders_on: false, receipts_on: false, pay_details: "GTBank\nAccount number: 0123456789\nAccount name: Kemi Styles" });
    await savePay(w, r.userId, { bank: "GTBank", number: "0123456789", name: "Kemi Styles", remind: true }); expect(await getSettings(w)).toMatchObject({ reminders_on: true, receipts_on: true });
    const p = (await q1<{ id: string }>(`SELECT id FROM products WHERE workspace_id=$1`, [w]))!.id, b = { name: "Ada Obi", phone: "+2348030000001", item: "Ankara gown", productId: p, quantity: 2, price: 4_500_000 };
    const made = await Promise.all([firstInvoice(w, r.userId, b), firstInvoice(w, r.userId, b)]); expect(made[0].id).toBe(made[1].id); expect(await q(`SELECT 1 FROM invoices WHERE workspace_id=$1`, [w])).toHaveLength(1);
    expect(made[0]).toMatchObject({ number: "INV-0001", whatsapp: expect.stringMatching(/^https:\/\/wa\.me\/2348030000001\?text=/) }); expect(made[0].text).toContain("₦90,000");
    expect(await publicDoc((await getDoc(w, made[0].id)).invoice.public_token)).toMatchObject({ total: "9000000", status: "sent" });
    expect(steps(await setupOf(w)).every((x) => x.done)).toBe(true); expect(await landing(r.userId)).toBe("/today"); expect(await q(`SELECT 1 FROM outbound_messages`)).toHaveLength(0);
    const seen = await listNewBusinesses(); expect(seen).toMatchObject([{ name: "Kemi Styles", minutes: 0 }]); expect(JSON.stringify(seen.map((s) => ({ ...s, id: "" })))).not.toMatch(/Ada Obi|GTBank|90,?000/); // a random id may hold any digits
    await expect(firstInvoice(home, owner, b)).rejects.toThrow(/not found/i); expect(await q(`SELECT 1 FROM invoices WHERE workspace_id=$1`, [home])).toHaveLength(0);
  });
  it("saves the address and hours as facts the owner confirmed", async () => {
    await saveFacts(home, owner, { location: "12 Bode Thomas, Lagos", hours: "" }); expect(await listStatements(home)).toMatchObject([{ category: "location", certainty: "verified" }]); expect((await setupOf(home)).facts).toEqual(["location"]);
    await expect(saveFacts(home, owner, { location: "", hours: "" })).rejects.toThrow();
  });
});
