import { randomUUID } from "node:crypto";
import { DateTime } from "luxon";
import { beforeEach, expect, it } from "vitest";
import { q } from "@/lib/db";
import { briefingTick, buildBriefing } from "@/domain/briefing";
import { recordOrder } from "@/domain/commerce";
import { upsertContact } from "@/domain/customers";
import { createDoc } from "@/payments/invoices";
import { recordManual } from "@/payments/payments";
import { sendDoc } from "@/payments/reminders";
import { addItem, saveWant } from "@/sales/match";
import { preset } from "@/sales/presets";
import { saveSetup } from "@/sales/setup";
import { resetDb, seedOwner, seedWorkspace } from "../helpers";

let owner: string, ws: string, other: string, n = 0;
const tomorrow = () => DateTime.utc().plus({ days: 1 }).toISODate()!, week = async (w = ws) => buildBriefing(w, "UTC", "weekly", tomorrow());
const person = async (w = ws) => (await upsertContact(w, "test", { phone: `+23480300${String(10000 + n++)}`, name: `Secret Name ${n}` }, "owner")).contact.id;
const paid = async (name: string, quantity: number, over = {}, part = false) => { const { id } = await createDoc(ws, "test", { kind: "invoice", contactId: await person(), currency: "NGN", content: { items: [{ name, quantity, unitPrice: 100_000 }] }, ...over }); await sendDoc(ws, owner, id, false); await recordManual(ws, { id: owner, name: "o" }, { invoiceId: id, source: "cash", amount: part ? 50_000 : 100_000 * quantity, paidAt: new Date().toISOString(), key: randomUUID() }); return id; };
const want = async (want: Record<string, (string | number)[]>, max: number | null = null, practice = false) => saveWant(ws, "t", { contactId: await person(), threadId: null, practice, wish: { max, currency: max ? "NGN" : null, want } });
beforeEach(async () => { await resetDb(); owner = await seedOwner(); ws = await seedWorkspace(owner, "Good Homes", "UTC"); other = await seedWorkspace(owner, "Other", "UTC"); });

it("lists what was sold and fully paid once, and a week with only a part payment does not read as a week without money", async () => {
  expect((await week()).headline).toBe("Last week: no sales recorded."); await paid("Half", 1, {}, true); expect((await week()).headline).toBe("Last week: ₦500 received from customers.");
  await paid("Gown", 2); await paid("gown", 1); await paid("Cap", 1); await paid("Practice", 9, { test: true }).catch(() => null);
  await paid("Old", 5); await q(`UPDATE commerce_orders SET occurred_at=now() - interval '9 days' WHERE items::text LIKE '%Old%'`);
  await recordOrder(ws, "t", { externalRef: "S1", status: "paid", total: 5, currency: "NGN", items: [{ name: "Belt", quantity: 1, unitPrice: 5 }], occurredAt: new Date().toISOString() }, "webhook"); await recordOrder(ws, "t", { externalRef: "S2", status: "refunded", total: 5, currency: "NGN", items: [{ name: "Back", quantity: 1, unitPrice: 5 }], occurredAt: new Date().toISOString() }, "webhook");
  const b = await week(); expect(b.week!.sold).toEqual([{ name: "Gown", n: 3 }, { name: "Belt", n: 1 }, { name: "Cap", n: 1 }].map((x) => ({ ...x, name: expect.stringMatching(new RegExp(x.name, "i")) })));
  expect((await week(other)).week).toMatchObject({ sold: [], missing: [], visits: null, torch: { prepared: 0, approved: 0, alone: 0, reminders: 0 } });
  expect((await buildBriefing(ws, "UTC", "daily", tomorrow())).week).toBeUndefined();
});
it("says what customers asked for that is not there, and what is only too dear, without names or practice", async () => {
  await saveSetup(ws, owner, "real_estate", preset("real_estate")!.settings); await addItem(ws, owner, { name: "Lekki flat", price: 500_000_000, currency: "NGN", details: { bedrooms: 3, area: "Lekki" } });
  await want({ bedrooms: [2], area: ["yaba"] }); await want({ bedrooms: [2], area: ["yaba"] }, 100_000_000); await want({ area: ["lekki"] }, 100_000_000); await want({ area: ["lekki"] }); await want({ area: ["epe"] }, null, true);
  const b = await week(); expect(b.week!.missing).toEqual([{ text: "Bedrooms: 2, Yaba", n: 2, price: false }, { text: "Lekki", n: 1, price: true }]); expect(JSON.stringify(b)).not.toContain("Secret Name");
});
it("counts booked times and Torch's own work from real records only", async () => {
  await saveSetup(ws, owner, "real_estate", preset("real_estate")!.settings); const c = await person(), at = (d: number) => DateTime.utc().plus({ days: d }).toISO();
  for (const [status, d, practice] of [["came", -1, false], ["missed", -2, false], ["booked", 3, false], ["booked", 20, false], ["cancelled", 2, false], ["booked", 3, true]] as const) await q(`INSERT INTO bookings(workspace_id, contact_id, starts_at, ends_at, status, practice, created_by) VALUES ($1,$2,$3,$3::timestamptz + interval '1 hour',$4,$5,'t')`, [ws, c, at(d), status, practice]);
  for (const [status, by, practice] of [["done", `user:${owner}`, false], ["done", "system:follow_up", false], ["open", null, false], ["dismissed", `user:${owner}`, false], ["done", `user:${owner}`, true]] as const) await q(`INSERT INTO prepared_work(workspace_id, kind, key, status, decided_by, decided_at, practice) VALUES ($1,'tell',$2,$3,$4,now(),$5)`, [ws, randomUUID(), status, by, practice]);
  expect((await week()).week).toMatchObject({ visits: { word: "Viewing", booked: 4, came: 1, missed: 1, next: 1 }, torch: { prepared: 4, approved: 1, alone: 1, reminders: 0 } });
});
it("still arrives later in the week after downtime, once, and not for a brand that has just started", async () => {
  await q(`UPDATE workspaces SET created_at='2026-01-01' WHERE id=$1`, [ws]); await q(`UPDATE workspaces SET created_at='2026-03-03' WHERE id=$1`, [other]); await q(`INSERT INTO briefing_settings(workspace_id, daily, weekly, hour) VALUES ($1,false,true,7),($2,false,true,7)`, [ws, other]);
  expect(await briefingTick(new Date("2026-03-04T08:00:00Z"))).toBe(1); expect(await briefingTick(new Date("2026-03-05T08:00:00Z"))).toBe(0);
  expect(await q(`SELECT workspace_id, local_date::text d, data->>'to' "to" FROM briefings`)).toEqual([{ workspace_id: ws, d: "2026-03-02", to: "2026-03-01" }]);
});
