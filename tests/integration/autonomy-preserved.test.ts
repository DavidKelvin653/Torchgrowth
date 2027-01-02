import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it } from "vitest";
import baseline from "../fixtures/autonomy-baseline.json";
import { AGENTS, type AgentKey } from "@/agents/registry";
import { TOOLS } from "@/agents/tools";
import { decideApproval, executeTool } from "@/agents/guardian";
import { GRANTABLE, LEVELS, setPolicy } from "@/agents/autonomy";
import { allowedCustomTools } from "@/agents/custom-catalogue";
import { detect, scan } from "@/domain/radar";
import { buildBriefing } from "@/domain/briefing";
import { autoStart } from "@/domain/proposals";
import { upsertContact } from "@/domain/customers";
import { receiveInbound } from "@/messaging/inbox";
import { createDoc, setDisputed } from "@/payments/invoices";
import { sendDoc } from "@/payments/reminders";
import { q, q1 } from "@/lib/db";
import { resetDb, seedOwner, seedWorkspace } from "../helpers";

/**
 * Owner's rule: business features are extra tools. They never remove or weaken what the agents already do.
 * The baseline is the released Dream Engine. Add to it when autonomy grows; never delete from it to make a test pass.
 */
describe("existing autonomy is preserved", () => {
  it("keeps every agent and every tool each one had", () => {
    for (const [agent, tools] of Object.entries(baseline.agents)) expect(AGENTS[agent as AgentKey]?.tools, agent).toEqual(expect.arrayContaining(tools));
  });
  it("keeps every tool with the same permission, so none became harder or easier to use", () => {
    for (const [id, p] of Object.entries(baseline.tools)) expect(TOOLS[id] && `${TOOLS[id].permission}${TOOLS[id].sensitive ? " sensitive" : ""}`, id).toBe(p);
  });
  it("keeps every autonomy level, every pre-authorisation and every background job", () => {
    expect([...LEVELS]).toEqual(baseline.levels);
    expect(Object.keys(GRANTABLE).sort()).toEqual(baseline.grantable);
    const jobs = [...readFileSync("src/worker/tasks.ts", "utf8").matchAll(/^ {2}"([^" ]+ \S+ \S+ \S+ \S+) (\w+) /gm)].map((m) => `${m[2]} ${m[1]}`);
    expect(jobs).toEqual(expect.arrayContaining(baseline.jobs));
  });
});

let owner: string, ws: string, other: string, customer: string, product: string;
const ctx = (agent: string, workspaceId = ws) => ({ workspaceId, tz: "UTC", userId: owner, agent });
const run = async (agent: string, tool: string, input: unknown = {}, w = ws) => { const r = await executeTool(ctx(agent, w), tool, input); if (r.status !== "ok") throw new Error(JSON.stringify(r)); return r.result.data as Record<string, never> & unknown; };
const day = (n: number) => new Date(Date.now() + n * 86400_000).toISOString().slice(0, 10);
async function invoice(over: Record<string, unknown> = {}, dueOn: string | null = null, sent = true) {
  const { id } = await createDoc(ws, `user:${owner}`, { kind: "invoice", contactId: customer, currency: "NGN", content: { items: [{ name: "Ankara gown", quantity: 1, unitPrice: 2_500_000 }], dueOn }, ...over });
  if (sent) await sendDoc(ws, owner, id, false);
  return id;
}
const ready = () => q(`INSERT INTO messaging_channels(workspace_id, channel, provider, status, display_name) VALUES ($1,'whatsapp','simulated','ready','WhatsApp')`, [ws]);

describe("money and customers as agent tools", () => {
  beforeEach(async () => {
    await resetDb(); owner = await seedOwner(); ws = await seedWorkspace(owner, "Brand A", "UTC"); other = await seedWorkspace(owner, "Brand B");
    customer = (await upsertContact(ws, "test", { phone: "+2348012345678", name: "Ada Obi" }, "owner")).contact.id;
    product = (await q1<{ id: string }>(`INSERT INTO products(workspace_id, name, kind, price, currency) VALUES ($1,'Ankara gown','other',25000.50,'NGN') RETURNING id`, [ws]))!.id;
  });

  it("offers no tool that confirms a payment, changes a price, discounts, refunds or touches payment settings", () => {
    const money = Object.keys(TOOLS).filter((t) => !(t in baseline.tools) && t !== "agent_note").sort();
    expect(money).toEqual(["ads_overview", "ads_pause", "ads_prepare", "agent_improve", "bills_overview", "booking_prepare", "booking_times", "catalogue_match", "commission_overview", "customer_want_save", "customers_waiting", "departments_overview", "guided_path", "help_guide", "infarate_offer", "infarate_providers", "invoice_details", "invoice_draft", "invoice_list", "invoice_remind", "invoice_send", "listening", "mail_send_group", "money_finder", "money_overview", "order_draft", "orders_list", "partner_add", "partner_compare", "partner_details", "partner_draft", "partner_due", "partner_fact_suggest", "partner_list", "partner_next_step", "partner_profile", "partner_read_page", "partner_send", "partner_suggest_status", "partner_term", "payroll_overview", "plan_work", "prepared_work", "sales_by_item", "sales_overview", "shared_missions", "stock_levels", "stock_to_reorder", "tell_owner", "template_search", "wa_send_group", "workflow_start", "workflows_list"]);
    for (const t of ["mail_send_group", "wa_send_group", "invoice_send", "invoice_remind", "partner_send", "infarate_offer"]) { expect(TOOLS[t]!.sensitive).toBe(true); expect(t in GRANTABLE).toBe(false); }
    for (const extra of [{ price: 1 }, { discount: 500 }]) expect(TOOLS.invoice_draft!.input.safeParse({ kind: "invoice", contactId: customer, items: [{ productId: product, quantity: 1 }], ...extra }).success).toBe(false);
    expect(TOOLS.invoice_draft!.input.safeParse({ kind: "invoice", contactId: customer, items: [{ productId: product, quantity: 1, unitPrice: 1 }] }).success).toBe(false);
    // Stopping ads stays with Boost, like pausing a campaign.
    expect(allowedCustomTools()).toEqual(expect.arrayContaining(money.filter((t) => t !== "ads_pause"))); expect(allowedCustomTools()).not.toContain("ads_pause");
  });

  it("drafts from saved prices only, by itself, and sends only after approval of exactly that invoice", async () => {
    const d = await run("sales", "invoice_draft", { kind: "invoice", contactId: customer, items: [{ productId: product, quantity: 2 }] }) as unknown as { invoiceId: string; number: string; customer: string; total: string };
    expect(d.total).toBe("₦50,001");
    expect(await q1(`SELECT status, created_by FROM invoices WHERE id=$1`, [d.invoiceId])).toMatchObject({ status: "draft", created_by: "agent:sales" });
    await q(`UPDATE products SET price=NULL WHERE id=$1`, [product]);
    // The id of one size, as stock_levels gives it, works too and brings its own saved price.
    const { variantId } = (await q1<{ variantId: string }>(`WITH p AS (INSERT INTO products(workspace_id, name, kind, price, currency) VALUES ($1,'Shirt','other',100,'NGN') RETURNING id) INSERT INTO product_variants(workspace_id, product_id, name, price, on_hand) SELECT $1, id, 'Red, L', 1250000, 4 FROM p RETURNING id "variantId"`, [ws]))!;
    expect(await run("sales", "invoice_draft", { kind: "quote", contactId: customer, items: [{ productId: variantId, quantity: 2 }] })).toMatchObject({ total: "₦25,000" });
    expect(await executeTool(ctx("sales"), "invoice_draft", { kind: "quote", contactId: customer, items: [{ productId: product, quantity: 1 }] })).toMatchObject({ status: "error", error: expect.stringContaining("no saved price") });

    await ready();
    await receiveInbound(ws, "whatsapp", "+2348012345678", "Please send the invoice", { simulated: true });
    const ask = { invoiceId: d.invoiceId, number: d.number, customer: d.customer, total: d.total };
    const wrong = await executeTool(ctx("sales"), "invoice_send", { ...ask, total: "₦1" });
    if (wrong.status !== "needs_approval") throw new Error("must ask");
    expect(await decideApproval(ws, owner, wrong.approvalId, "approve", "UTC")).toMatchObject({ status: "error" });
    const a = await executeTool(ctx("sales"), "invoice_send", ask);
    if (a.status !== "needs_approval") throw new Error("must ask");
    expect((await q1<{ n: number }>(`SELECT count(*)::int n FROM outbound_messages WHERE invoice_id=$1`, [d.invoiceId]))!.n).toBe(0);
    expect(await decideApproval(ws, owner, a.approvalId, "approve", "UTC")).toMatchObject({ status: "ok" });
    expect((await q1<{ n: number }>(`SELECT count(*)::int n FROM outbound_messages WHERE invoice_id=$1`, [d.invoiceId]))!.n).toBe(1);
  });

  it("asks before a reminder even on Executive, stops in an emergency, and never reminds about a dispute", async () => {
    await ready(); await receiveInbound(ws, "whatsapp", "+2348012345678", "Hello", { simulated: true });
    const id = await invoice({}, day(-5)), det = await run("sales", "invoice_details", { invoiceId: id }) as unknown as { number: string; customer: string; owed: string };
    const ask = { invoiceId: id, number: det.number, customer: det.customer, owed: det.owed };
    await setPolicy(ws, owner, { level: "executive", confirm: true });
    const a = await executeTool(ctx("sales"), "invoice_remind", ask);
    if (a.status !== "needs_approval") throw new Error("must ask");
    await setDisputed(ws, `user:${owner}`, id, true);
    expect(await decideApproval(ws, owner, a.approvalId, "approve", "UTC")).toMatchObject({ status: "error", error: "The invoice is disputed" });
    await q(`INSERT INTO system_settings(key, value) VALUES ('global_stop','{"stopped":true}') ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value`);
    expect((await executeTool(ctx("sales"), "invoice_remind", ask)).status).toBe("denied");
    expect((await executeTool(ctx("sales"), "money_overview", {})).status).toBe("ok");
    await setPolicy(ws, owner, { level: "advisor" });
    expect((await executeTool(ctx("sales"), "invoice_draft", { kind: "quote", contactId: customer, items: [{ productId: product, quantity: 1 }] })).status).toBe("denied");
  });

  it("keeps brands apart and respects each agent's own tools", async () => {
    const id = await invoice({}, day(-5));
    expect((await executeTool(ctx("sales", other), "invoice_details", { invoiceId: id })).status).toBe("error");
    expect(await run("sales", "invoice_list", { view: "all" }, other)).toEqual([]);
    expect((await executeTool(ctx("sales", other), "invoice_draft", { kind: "quote", contactId: customer, items: [{ productId: product, quantity: 1 }] })).status).toBe("error");
    expect((await executeTool(ctx("scout"), "invoice_send", { invoiceId: id, number: "INV-0001", customer: "Ada Obi", total: "₦25,000" })).status).toBe("denied");
  });

  it("finds overdue money and waiting customers by itself, starts the mission on Executive, and ignores test and simulated records", async () => {
    await invoice({ test: true }, day(-9));
    for (let i = 0; i < 3; i++) await receiveInbound(ws, "whatsapp", `+23480111111${i}0`, "How much is the gown?", { simulated: true });
    await q(`UPDATE inbox_threads SET waiting_since = now() - interval '5 hours'`);
    expect(await detect(ws)).toEqual([]);
    expect((await buildBriefing(ws, "UTC", "daily", day(0))).money).toEqual({ confirmed: [], owed: [], late: [], review: 0, waiting: 0, afterFollowUp: [] });

    await q(`UPDATE inbox_messages SET simulated=false`);
    await invoice({}, day(-9)); await setDisputed(ws, `user:${owner}`, await invoice({}, day(-2)), true);
    await invoice({ kind: "quote" }); await q(`UPDATE invoices SET sent_at = now() - interval '4 days' WHERE kind='quote'`);
    const found = await detect(ws);
    expect(found.map((f) => f.key).sort()).toEqual(["late_invoices", "open_quotes", "waiting_customers"]);
    expect(found.find((f) => f.key === "late_invoices")).toMatchObject({ title: "Collect ₦25,000 that is overdue", discovered: "1 invoice is past the due date. The oldest is 9 days late." });
    expect((await buildBriefing(ws, "UTC", "daily", day(0))).money).toMatchObject({ owed: ["₦50,000"], late: ["₦50,000"], waiting: 3 });
    expect(await detect(other)).toEqual([]);

    expect((await scan(ws)).created).toBe(3);
    await setPolicy(ws, owner, { level: "executive", confirm: true });
    expect(await autoStart(ws, "UTC")).toMatchObject({ status: "executed" });
    expect((await q1<{ n: number }>(`SELECT count(*)::int n FROM missions WHERE workspace_id=$1`, [ws]))!.n).toBe(1);
  });
});
