import { DateTime } from "luxon";
import { beforeEach, describe, expect, it } from "vitest";
import { q, q1 } from "@/lib/db";
import { needed } from "@/lib/roles";
import { worksAfterPlan } from "@/domain/plans";
import { eraseContact, upsertContact } from "@/domain/customers";
import { approveWork, dismissWork, followSales, prepareChats, preparedWork, saveWorkSettings, type Reader } from "@/domain/prepared";
import { receiveInbound, reply } from "@/messaging/inbox";
import { answerFor } from "@/messaging/auto-reply";
import { listOrders } from "@/orders/orders";
import { executeTool } from "@/agents/guardian";
import "@/agents/tools-ops";
import { book, freeTimes, settleBooking } from "@/sales/bookings";
import { addItem, closeWant, listItems, listWants, saveItem } from "@/sales/match";
import { salesNumbers } from "@/sales/overview";
import { preset, type Settings } from "@/sales/presets";
import { getSetup, planSetup, saveSetup, startSales } from "@/sales/setup";
import { resetDb, seedOwner, seedWorkspace } from "../helpers";

let owner: string, ws: string, lekki: string;
const TZ = "Africa/Lagos", PHONE = "+2348030000001", never: Reader = async () => { throw new Error("AI must not be asked"); };
const write = (text: string, over = {}, phone = PHONE) => receiveInbound(ws, "whatsapp", phone, text, { simulated: false, name: "Ada Obi", at: new Date(Date.now() - 60_000), ...over });
const prepare = () => prepareChats({ workspaceId: ws, reader: never });
const home = (x: Partial<Settings> = {}): Settings => ({ ...preset("real_estate")!.settings, hours: [1, 2, 3, 4, 5, 6, 7].map((day) => ({ day, from: "09:00", to: "17:00" })), ...x });
const add = async (name: string, price: number | null, details: object, w = ws) => (await addItem(w, owner, { name, price, currency: "NGN", details })).id;
/** Each message of a chat is a minute apart, as in real life. */
const step = async (text: string) => { await q(`UPDATE inbox_messages SET at=at - interval '10 minutes'`); await q(`UPDATE outbound_messages SET queued_at=queued_at - interval '10 minutes', status='sent'`); await q(`UPDATE prepared_work SET decided_at=decided_at - interval '10 minutes'`); await write(text); await prepare(); return (await preparedWork(ws))[0]; };
const sent = async () => (await q<{ body: string }>(`SELECT body FROM outbound_messages ORDER BY queued_at DESC, id`)).map((m) => m.body);
beforeEach(async () => {
  await resetDb(); owner = await seedOwner(); ws = await seedWorkspace(owner, "Good Homes", TZ);
  await q(`INSERT INTO messaging_channels(workspace_id, channel, provider, status, display_name) VALUES ($1,'whatsapp','simulated','ready','WhatsApp')`, [ws]);
  await saveSetup(ws, owner, "real_estate", home());
  lekki = await add("Admiralty flat", 450_000_000, { bedrooms: "3", area: "Lekki Phase 1", deal: "For rent", type: "Flat" });
  await add("Yaba flat", 250_000_000, { bedrooms: 3, area: "Yaba", type: "Flat" }); await add("Lekki duplex", 900_000_000, { bedrooms: 3, area: "Lekki", type: "Duplex" });
});

describe("from a chat to a booked viewing", () => {
  it("offers what fits at saved prices, then free times, then books, each after one yes", async () => {
    const a = await step("Hello, I need a 3 bedroom flat in Lekki under 5m"); expect(a).toMatchObject({ kind: "reply", byAi: false, unread: [] });
    expect(a!.text).toContain("1. Admiralty flat, ₦4,500,000 (Rent or sale: For rent, Type: Flat, Bedrooms: 3, Area: Lekki Phase 1)"); expect(a!.text).not.toMatch(/Yaba|duplex|verified/i);
    expect(await sent()).toEqual([]); expect(await listWants(ws)).toMatchObject([{ customer: "Ada Obi", practice: false, wish: { max: 500_000_000 } }]);
    await approveWork(ws, owner, a!.id); expect(await sent()).toHaveLength(1); expect((await listWants(ws))[0]!.offered).toEqual([lekki]);

    const t = await step("I like the first one, can I see it"); expect(t!.kind).toBe("reply"); expect(t!.text).toMatch(/free for a viewing of Admiralty flat:\n1\. .*\n2\. .*\n3\. /); await approveWork(ws, owner, t!.id);
    const b = await step("The second one works for me"); expect(b).toMatchObject({ kind: "book", item: "Admiralty flat" }); expect(await q(`SELECT 1 FROM bookings`)).toHaveLength(0);
    const both = await Promise.allSettled([approveWork(ws, owner, b!.id), approveWork(ws, owner, b!.id)]); expect(both.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    expect(await q(`SELECT status, product_id, practice, tell FROM bookings`)).toEqual([{ status: "booked", product_id: lekki, practice: false, tell: null }]); expect((await sent())[0]).toBe(b!.text); expect(b!.text).toContain("your viewing of Admiralty flat is booked for");
    // A booking is a real chance, so the open deal appears by itself, at the saved price.
    expect(await q(`SELECT title, stage, value::float8 value FROM deals`)).toEqual([{ title: "Admiralty flat", stage: "qualified", value: 4_500_000 }]); expect(await listOrders(ws)).toHaveLength(0);
    expect(await salesNumbers(ws)).toEqual({ wrote: 1, wishes: 1, booked: 1, came: 0, won: 0, orders: 0 });
    // Another day: the same booking moves, nothing is doubled.
    const m = await step("Sorry, can we change the time?"); expect(m!.text).toContain("free for a viewing of Admiralty flat"); await approveWork(ws, owner, m!.id); const m2 = await step("1"); expect(m2!.text).toContain("is moved to"); await approveWork(ws, owner, m2!.id); expect(await q(`SELECT 1 FROM bookings`)).toHaveLength(1); expect(await q(`SELECT 1 FROM deals`)).toHaveLength(1);
  });
  it("says plainly when nothing fits, names what differs, and adds a later message to the wish", async () => {
    const a = await step("I am looking for a 3 bedroom flat in Lekki, budget 3m"); expect(a!.text).toMatch(/nothing that fits Flat, Bedrooms: 3, Lekki, up to 3,000,000 right now\. The nearest we have:/); expect(a!.text).toContain("Yaba flat, ₦2,500,000 (Type: Flat, Bedrooms: 3, Area: Yaba). Different: area"); await approveWork(ws, owner, a!.id);
    const b = await step("ok my budget is 5m"); expect(b!.text).toContain("Admiralty flat"); expect(await listWants(ws)).toHaveLength(1);
    const c = await step("Do you have 5 bedroom in Ikoyi"); expect(c!.text).toMatch(/nothing that fits .*Ikoyi.*I have noted it/); expect(c!.text).not.toMatch(/₦4,500,000/);
  });
  it("asks one or two questions when someone only names the kind of thing, and warns about words it did not understand", async () => {
    expect((await step("Good morning, I am looking for a property"))!.text).toBe("Hello Ada, thank you for your message. Do you want to rent or to buy? How many bedrooms do you need?");
    expect(await listWants(ws)).toEqual([]); expect(await step("I need a 3 bedroom flat with a swimming pool in Lekki")).toMatchObject({ kind: "reply", unread: ["swimming", "pool"], text: expect.stringContaining("this is what we have") });
  });
  it("leaves complaints, discounts, cancellations and what is not wanted to a person, and stays quiet without a set-up", async () => {
    for (const t of ["I want a refund for the viewing", "Can you reduce the 3 bedroom flat in Lekki", "Please cancel my viewing", "3 bedroom but not in Lekki"]) expect([t, await step(t)]).toEqual([t, undefined]);
    await q(`DELETE FROM sales_setup`); expect(await step("I need a 3 bedroom flat in Lekki")).toBeUndefined();
  });
  it("reads everything again at the yes: a new price or a lost time is prepared again, not sent", async () => {
    const a = await step("3 bedroom flat in Lekki under 5m"); await q(`UPDATE products SET price=4900000 WHERE id=$1`, [lekki]); await expect(approveWork(ws, owner, a!.id)).rejects.toMatchObject({ code: "AGAIN" }); expect(await sent()).toEqual([]);
    await prepare(); const b = (await preparedWork(ws))[0]!; expect(b.text).toContain("₦4,900,000"); await saveItem(ws, owner, lekki, { availability: "sold" }); await expect(approveWork(ws, owner, b.id)).rejects.toMatchObject({ code: "AGAIN" }); await prepare(); expect((await preparedWork(ws))[0]!.text).not.toContain("Admiralty");
    const t = await step("When can I come and see?"); await q(`UPDATE sales_setup SET settings=settings || '{"hours":[]}'`); await expect(approveWork(ws, owner, t!.id)).rejects.toMatchObject({ code: "AGAIN" }); expect(await sent()).toEqual([]);
  });
  it("does not read a number from an old list once a person wrote something else", async () => {
    const a = await step("3 bedroom flat in Lekki under 5m"); await approveWork(ws, owner, a!.id, "Hello Ada, we have two new houses: 1. A 2. B"); expect(await step("the first one")).toBeUndefined();
    const b = await step("3 bedroom flat in Lekki under 5m"); await approveWork(ws, owner, b!.id); await q(`UPDATE outbound_messages SET queued_at=queued_at - interval '9 minutes', status='sent'`); await q(`UPDATE prepared_work SET decided_at=decided_at - interval '9 minutes'`); await reply(ws, "user:x", (await q1<{ id: string }>(`SELECT id FROM inbox_threads`))!.id, "Or this: 1. C"); expect(await step("the first one")).toBeUndefined();
  });
  it("keeps practice apart from real customers", async () => {
    await write("3 bedroom flat in Lekki", { simulated: true }); await prepare(); const [p] = await preparedWork(ws); expect(p!.practice).toBe(true); const c = (await listWants(ws))[0]!; expect(c.practice).toBe(true);
    const [t] = await freeTimes(ws, TZ, { practice: true }); await book(ws, "t", { contactId: c.contact_id, startsAt: t!.toISOString(), practice: true });
    expect((await freeTimes(ws, TZ)).map(Number)).toContain(+t!); expect((await freeTimes(ws, TZ, { practice: true })).map(Number)).not.toContain(+t!); expect(await salesNumbers(ws)).toEqual({ wrote: 0, wishes: 0, booked: 0, came: 0, won: 0, orders: 0 });
  });
  it("orders from the chat only where customers buy that way", async () => {
    expect((await step("I want the Admiralty flat"))?.kind).not.toBe("order"); await saveSetup(ws, owner, "retail", { ...preset("retail")!.settings }); expect((await step("I want the Admiralty flat"))?.kind).toBe("order");
    await saveItem(ws, owner, lekki, { availability: "sold" }); const v = await answerFor(ws, "Is the Admiralty flat available?", true); expect(v.send && v.text).toMatch(/sold out/i);
  });
});

describe("booked times", () => {
  const person = async (n: number) => (await upsertContact(ws, "test", { phone: `+23480300000${n}`, name: `P${n}` }, "owner")).contact.id;
  it("gives the last free place to one of two people, and respects hours, notice and closed days", async () => {
    const [a, b] = [await person(11), await person(12)], t = (await freeTimes(ws, TZ))[0]!.toISOString(), r = await Promise.allSettled([a, b].map((contactId) => book(ws, "t", { contactId, startsAt: t })));
    expect(r.map((x) => x.status).sort()).toEqual(["fulfilled", "rejected"]); expect((r.find((x) => x.status === "rejected") as PromiseRejectedResult).reason).toMatchObject({ code: "TAKEN" });
    const day = DateTime.now().setZone(TZ).plus({ days: 3 }).toISODate()!, on = async () => (await freeTimes(ws, TZ, { date: day })).map((d) => DateTime.fromJSDate(d, { zone: TZ }).toFormat("HH:mm")); expect(await on()).toEqual(["09:00", "10:00", "11:00", "12:00", "13:00", "14:00", "15:00", "16:00"]);
    await saveSetup(ws, owner, "real_estate", home({ closedOn: [day] })); expect(await on()).toEqual([]); await expect(book(ws, "t", { contactId: a, startsAt: "2020-01-01T10:00:00Z" })).rejects.toMatchObject({ code: "PAST" });
    expect((await freeTimes(ws, TZ, { setup: { ...home({ noticeHours: 72 }), industry: "real_estate" } }))[0]!.getTime()).toBeGreaterThan(Date.now() + 71 * 3600_000);
  });
  it("prepares the reminder and the message after the visit, and moves the deal, without sending by itself", async () => {
    await saveWorkSettings(ws, owner, { readAi: false, followUp: true }); await q(`UPDATE work_settings SET updated_at=now() - interval '1 day'`);
    await write("hello"); await q(`UPDATE inbox_threads SET waiting_since=NULL`); const c = (await q1<{ id: string }>(`SELECT id FROM contacts`))!.id, at = new Date(Date.now() + 20 * 3600_000), { id } = await book(ws, "t", { contactId: c, productId: lekki, startsAt: at.toISOString() }); await q(`UPDATE bookings SET status_at=now() - interval '7 hours'`);
    const noon = DateTime.now().setZone(TZ).set({ hour: 12 }).toJSDate(); void noon; await followSales({ workspaceId: ws }); let [w] = await preparedWork(ws); expect(w).toMatchObject({ kind: "visit", text: expect.stringContaining("a reminder of your viewing of Admiralty flat") }); await q(`UPDATE prepared_work SET created_at=now() - interval '1 hour'`); await followSales({ workspaceId: ws }); expect(await sent()).toEqual([]);
    const both = await Promise.allSettled([approveWork(ws, owner, w!.id), approveWork(ws, owner, w!.id)]); expect(both.filter((x) => x.status === "fulfilled")).toHaveLength(1); await followSales({ workspaceId: ws }); expect(await sent()).toHaveLength(1); expect(await preparedWork(ws)).toEqual([]);
    await expect(settleBooking(ws, owner, id, "came")).rejects.toMatchObject({ code: "TOO_EARLY" }); await q(`UPDATE bookings SET starts_at=now() - interval '2 hours', ends_at=now() - interval '1 hour'`); await q(`INSERT INTO deals(workspace_id, contact_id, title, stage, created_by) VALUES ($1,$2,'Flat','qualified','t')`, [ws, c]);
    await settleBooking(ws, owner, id, "came"); expect(await q(`SELECT stage FROM deals`)).toEqual([{ stage: "proposal" }]); await followSales({ workspaceId: ws }); [w] = await preparedWork(ws); expect(w!.text).toContain("thank you for coming"); await expect(settleBooking(ws, owner, id, "missed")).rejects.toMatchObject({ code: "ALREADY_DECIDED" });
    // Someone who waits for an answer gets the answer first.
    await q(`UPDATE inbox_threads SET waiting_since=now()`); await followSales({ workspaceId: ws }); expect((await preparedWork(ws)).filter((x) => x.kind === "visit")).toEqual([]);
  });
  it("tells the customer about a move or a cancellation made by staff, and offers the text when there is no chat", async () => {
    const c = await person(15), l = await freeTimes(ws, TZ), { id } = await book(ws, "t", { contactId: c, startsAt: l[0]!.toISOString(), tell: true }); await followSales({ workspaceId: ws }); expect((await preparedWork(ws))[0]!.text).toContain("is booked for");
    await book(ws, "t", { contactId: c, startsAt: l[3]!.toISOString(), move: id, tell: true }); await followSales({ workspaceId: ws }); const w = await preparedWork(ws); expect(w).toHaveLength(1); expect(w[0]!.text).toContain("is moved to");
    expect(await approveWork(ws, owner, w[0]!.id)).toMatchObject({ sent: false, reason: "This customer has no chat in Torch", share: w[0]!.text }); await settleBooking(ws, owner, id, "cancelled"); await followSales({ workspaceId: ws }); expect((await preparedWork(ws))[0]!.text).toContain("is cancelled"); expect((await freeTimes(ws, TZ)).map(Number)).toContain(+l[3]!);
  });
});

describe("new items for people who asked", () => {
  const ask = async () => { const a = await step("I need a 4 bedroom in Lekki"); await approveWork(ws, owner, a!.id); await q(`UPDATE sales_wants SET updated_at=now() - interval '2 days', told_at=now() - interval '4 days'`); };
  it("prepares one message per customer, never twice for the same item, and stops when they stop looking", async () => {
    await ask(); await followSales({ workspaceId: ws }); expect(await preparedWork(ws)).toEqual([]);
    await add("New villa", 700_000_000, { bedrooms: 4, area: "Lekki" }); await add("Unknown rooms", 700_000_000, { area: "Lekki" }); await followSales({ workspaceId: ws }); await followSales({ workspaceId: ws }); const w = await preparedWork(ws); expect(w).toHaveLength(1); expect(w[0]).toMatchObject({ kind: "match", text: expect.stringMatching(/you asked us for Bedrooms: 4, Lekki\. We now have:\n1\. New villa, ₦7,000,000/) }); expect(w[0]!.text).not.toContain("Unknown rooms");
    await approveWork(ws, owner, w[0]!.id); expect((await sent())[0]).toContain("New villa"); await q(`UPDATE sales_wants SET told_at=now() - interval '4 days'`); await followSales({ workspaceId: ws }); expect(await preparedWork(ws)).toEqual([]);
    await add("Another villa", 700_000_000, { bedrooms: 4, area: "Lekki" }); await followSales({ workspaceId: ws }); const [n] = await preparedWork(ws); expect(n!.text).toContain("Another villa"); await closeWant(ws, owner, (await listWants(ws))[0]!.id); await expect(approveWork(ws, owner, n!.id)).rejects.toMatchObject({ code: "CHANGED" });
  });
  it("never writes to someone who asked to be left alone, or whose wish is old", async () => {
    await ask(); await add("New villa", 700_000_000, { bedrooms: 4, area: "Lekki" }); await q(`INSERT INTO suppressions(workspace_id, channel, address, reason) VALUES ($1,'whatsapp',$2,'stop')`, [ws, PHONE]); await followSales({ workspaceId: ws }); expect(await preparedWork(ws)).toEqual([]);
    await q(`DELETE FROM suppressions`); await q(`UPDATE sales_wants SET updated_at=now() - interval '91 days'`); await followSales({ workspaceId: ws }); expect(await preparedWork(ws)).toEqual([]);
  });
});

describe("set-up, limits and agents", () => {
  it("starts from one sentence: a draft agent and only the departments that were ticked", async () => {
    const o = await seedWorkspace(owner, "Fast Cars", TZ); expect(planSetup("I run a car dealership in Abuja")).toEqual({ industry: "cars", known: true }); expect(await getSetup(o)).toBeNull();
    expect(await startSales(o, owner, { industry: "real_estate", settings: home(), agent: true, departments: [] })).toEqual({ made: ["Property Desk"], missed: [] }); expect(await q(`SELECT status FROM custom_agents WHERE workspace_id=$1`, [o])).toEqual([{ status: "draft" }]); expect(await q(`SELECT 1 FROM departments WHERE workspace_id=$1`, [o])).toHaveLength(0);
    await startSales(o, owner, { industry: "cars", settings: preset("cars")!.settings, agent: true, departments: ["sales", "operations"] }); expect((await q<{ name: string }>(`SELECT name FROM departments WHERE workspace_id=$1 ORDER BY name`, [o])).map((d) => d.name)).toEqual(["Operations", "Sales"]); expect((await getSetup(o))!.industry).toBe("cars");
    await saveSetup(o, owner, "health", { ...preset("health")!.settings, matching: true }); expect((await getSetup(o))!.matching).toBe(false);
  });
  it("checks details, keeps those of an earlier set-up, and refuses another brand's records", async () => {
    await expect(saveItem(ws, owner, lekki, { details: { secret: "x" } })).rejects.toMatchObject({ code: "UNKNOWN_DETAIL" }); await expect(saveItem(ws, owner, lekki, { details: { bedrooms: "many" } })).rejects.toMatchObject({ code: "BAD_NUMBER" }); await expect(saveItem(ws, owner, lekki, { details: { type: "Castle" } })).rejects.toMatchObject({ code: "BAD_CHOICE" });
    await saveSetup(ws, owner, "retail", preset("retail")!.settings); await saveItem(ws, owner, lekki, { details: { colour: "Blue" } }); expect((await listItems(ws)).find((i) => i.id === lekki)!.details).toMatchObject({ colour: "Blue", bedrooms: 3 });
    const o = await seedWorkspace(owner, "Other", TZ); await saveSetup(o, owner, "real_estate", home()); await expect(saveItem(o, owner, lekki, { availability: "sold" })).rejects.toMatchObject({ code: "NOT_FOUND" }); expect(await listItems(o)).toEqual([]);
    const c = (await upsertContact(ws, "t", { phone: PHONE }, "owner")).contact.id, t = (await freeTimes(o, TZ))[0]!.toISOString(); await expect(book(o, "t", { contactId: c, startsAt: t })).rejects.toMatchObject({ code: "NOT_FOUND" }); await saveSetup(ws, owner, "real_estate", home()); const mine = (await upsertContact(o, "t", { phone: PHONE }, "owner")).contact.id; await expect(book(o, "t", { contactId: mine, productId: lekki, startsAt: t })).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
  it("lets agents find and prepare, while a person books", async () => {
    const run = (agent: string, tool: string, input: unknown) => executeTool({ workspaceId: ws, tz: TZ, userId: owner, agent }, tool, input);
    const c = (await upsertContact(ws, "t", { phone: PHONE, name: "Ada Obi" }, "owner")).contact.id, m = await run("sales", "catalogue_match", { maxPrice: 5_000_000, details: { bedrooms: 3, area: "lekki" } }); expect(m).toMatchObject({ result: { data: { fits: [{ itemId: lekki, price: "₦4,500,000" }] } } });
    const at = (await freeTimes(ws, TZ))[0]!.toISOString(); expect(await run("sales", "booking_prepare", { contactId: c, startsAt: at, itemId: lekki })).toMatchObject({ result: { data: { waiting: true } } }); expect(await q(`SELECT 1 FROM bookings`)).toHaveLength(0); const [w] = await preparedWork(ws); expect(w).toMatchObject({ kind: "book", item: "Admiralty flat", byAi: true }); await approveWork(ws, owner, w!.id); expect(await q(`SELECT 1 FROM bookings`)).toHaveLength(1);
    expect(JSON.stringify(await run("sales", "booking_prepare", { contactId: c, startsAt: at }))).toContain("This time is not free"); await run("crm", "customer_want_save", { contactId: c, details: { bedrooms: 4 } }); expect(await listWants(ws)).toMatchObject([{ created_by: "agent:crm" }]);
  });
  it("needs the right role, works after the plan for promises only, stops with the emergency stop, and forgets an erased customer", async () => {
    expect(["plan", "start", "settings", "item.add"].map((o) => needed("/api/sales", "POST", o))).toEqual(Array(4).fill("manager")); expect(["item.save", "want.close", "book", "booking.status"].map((o) => needed("/api/sales", "POST", o))).toEqual(Array(4).fill("editor")); expect(needed("/api/work", "POST", "approve")).toBe("manager");
    expect([worksAfterPlan("/api/sales", "POST", "booking.status"), worksAfterPlan("/api/sales", "POST", "item.add")]).toEqual([true, false]);
    const a = await step("3 bedroom flat in Lekki"); await q(`INSERT INTO system_settings(key, value) VALUES ('global_stop','{"stopped":true}') ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value`); await expect(approveWork(ws, owner, a!.id)).rejects.toMatchObject({ code: "EMERGENCY_STOP" }); await q(`UPDATE system_settings SET value='{"stopped":false}' WHERE key='global_stop'`); await dismissWork(ws, owner, a!.id);
    const c = (await q1<{ id: string }>(`SELECT id FROM contacts`))!.id; await book(ws, "t", { contactId: c, startsAt: (await freeTimes(ws, TZ))[0]!.toISOString() }); await eraseContact(ws, "t", c); expect(await q(`SELECT 1 FROM sales_wants UNION ALL SELECT 1 FROM bookings UNION ALL SELECT 1 FROM prepared_work WHERE contact_id IS NOT NULL`)).toEqual([]);
  });
});
