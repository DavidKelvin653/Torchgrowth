import { beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { q, q1 } from "@/lib/db";
import { AppError } from "@/lib/errors";
import { once } from "@/lib/once";
import { isOnce } from "@/lib/once-paths";
import { cleanup } from "@/domain/ops";
import { upsertContact } from "@/domain/customers";
import { receiveInbound } from "@/messaging/inbox";
import { today } from "@/orders/today";
import { createOrder } from "@/orders/orders";
import { createDoc, markSent } from "@/payments/invoices";
import { tx } from "@/lib/db";
import { resetDb, seedOwner, seedWorkspace } from "../helpers";

const K = "11111111-1111-4111-8111-111111111111", P = "/api/orders";
let owner: string, ws: string, contact: string;
beforeEach(async () => { await resetDb(); owner = await seedOwner(); ws = await seedWorkspace(owner); contact = (await receiveInbound(ws, "whatsapp", "+2348030000001", "Hello", { simulated: false, name: "Ada" })).contactId; });
const items = [{ name: "Gown", quantity: 1, unitPrice: 500_000, variantId: null }];

describe("pressing again after a lost answer", () => {
  it("creates one order and gives the first answer back", async () => {
    const make = () => createOrder(ws, `user:${owner}`, { contactId: contact, currency: "NGN", items }), a = await once(owner, ws, K, P, make), b = await once(owner, ws, K, P, make);
    expect((b as { id: string }).id).toBe((a as { id: string }).id); expect((await q1<{ n: number }>(`SELECT count(*)::int n FROM open_orders`))!.n).toBe(1);
  });
  it("runs once when both presses arrive together", async () => {
    let n = 0; const slow = async () => { n++; await new Promise((r) => setTimeout(r, 150)); return { n }; };
    const r = await Promise.allSettled([once(owner, ws, K, P, slow), once(owner, ws, K, P, slow)]);
    expect(n).toBe(1); expect(r.map((x) => x.status).sort()).toEqual(["fulfilled", "rejected"]); expect((r.find((x) => x.status === "rejected") as PromiseRejectedResult).reason.code).toBe("STILL_RUNNING");
    expect(await once(owner, ws, K, P, slow)).toEqual({ n: 1 });
  });
  it("lets a refusal be corrected, but never repeats what may be half done", async () => {
    await expect(once(owner, ws, K, P, async () => { throw new AppError("NO", "No", 409); })).rejects.toThrow("No");
    await expect(once(owner, ws, K, P, async () => z.string().parse(1))).rejects.toThrow();
    await expect(once(owner, ws, K, P, async () => { throw new Error("database went away"); })).rejects.toThrow("went away");
    let ran = false; await expect(once(owner, ws, K, P, async () => { ran = true; })).rejects.toMatchObject({ code: "UNCLEAR" }); expect(ran).toBe(false);
  });
  it("does not repeat an action that was cut off when Torch stopped", async () => {
    await q(`INSERT INTO action_keys(user_id, workspace_id, id, path, created_at) VALUES ($1,$2,$3,$4, now() - interval '3 minutes')`, [owner, ws, K, P]);
    await expect(once(owner, ws, K, P, async () => 1)).rejects.toMatchObject({ code: "UNCLEAR" });
  });
  it("never shows one person's or brand's answer to another, nor one action's answer for another", async () => {
    await once(owner, ws, K, P, async () => ({ secret: "mine" })); const other = await seedOwner("b@x.test"), ws2 = await seedWorkspace(owner, "Two");
    expect(await once(other, ws, K, P, async () => 2)).toBe(2); expect(await once(owner, ws2, K, P, async () => 3)).toBe(3);
    await expect(once(owner, ws, K, "/api/stock", async () => 4)).rejects.toMatchObject({ code: "UNCLEAR" });
  });
  it("covers daily actions only, not routes that answer with keys, and forgets after a day", async () => {
    expect(["/api/orders", "/api/mine", "/api/messaging", "/api/payments", "/api/stock", "/api/crm/contacts"].every(isOnce)).toBe(true);
    expect(["/api/payments/account", "/api/team", "/api/agent-connect", "/api/ai/providers", "/api/auth/login"].some(isOnce)).toBe(false);
    await once(owner, ws, K, P, async () => 1); await cleanup(); expect(await q(`SELECT 1 FROM action_keys`)).toHaveLength(1);
    await cleanup(new Date(Date.now() + 25 * 3600_000)); expect(await q(`SELECT 1 FROM action_keys`)).toHaveLength(0);
  });
});

describe("today", () => {
  const invoice = async (over = {}, w = ws, c = contact) => { const d = await createDoc(w, "t", { kind: "invoice", contactId: c, currency: "NGN", content: { items: [{ name: "Gown", quantity: 1, unitPrice: 100_000, productId: null }] }, ...over }); await tx((x) => markSent(x, w, "t", d.id)); return d.id; };
  it("lists unpaid invoices, late first, once, and without practice or paid ones in the total", async () => {
    const plain = await invoice(), late = await invoice(), test = await invoice({ test: true }), paid = await invoice(), argued = await invoice();
    await q(`UPDATE invoices SET due_on=current_date-3 WHERE id=$1`, [late]); await q(`UPDATE invoices SET received=total, status='paid' WHERE id=$1`, [paid]); await q(`UPDATE invoices SET disputed_at=now() WHERE id=$1`, [argued]);
    await createDoc(ws, "t", { kind: "invoice", contactId: contact, currency: "NGN", content: { items: [{ name: "Draft", quantity: 1, unitPrice: 5, productId: null }] } });
    const t = await today(ws, "UTC"); expect(t.unpaid[0]!.id).toBe(late); expect(t.unpaid.map((i) => i.id).sort()).toEqual([plain, late, test].sort()); expect(t.owed).toEqual([{ currency: "NGN", amount: 200_000 }]);
    const w2 = await seedWorkspace(owner, "Two"), o = await today(w2, "UTC"); expect([o.unpaid, o.needs, o.owed]).toEqual([[], [], []]);
  });
  it("puts a decision, an unmatched payment and an unclear message under Needs you", async () => {
    expect((await today(ws, "UTC")).needs).toEqual([]);
    await q(`INSERT INTO agent_approvals(workspace_id, agent, tool, input, input_hash, reason, expires_at) VALUES ($1,'sales','invoice_send','{}','h','Send INV-0001 to Ada', now()+interval '1 day')`, [ws]);
    const c = (await upsertContact(ws, "t", { name: "Bola", phone: "+2348030000009" }, "owner")).contact;
    await q(`INSERT INTO outbound_messages(workspace_id, contact_id, channel, purpose, address, body, status, provider, simulated, token) VALUES ($1,$2,'whatsapp','service','+2348030000009','Hi','unclear','meta',false,'tok1')`, [ws, c.id]);
    expect((await today(ws, "UTC")).needs.map((n) => [n.title, n.href])).toEqual([["Check a message", "/messaging?tab=inbox"], ["Decide on a proposal", "/approvals"]]);
  });
});
