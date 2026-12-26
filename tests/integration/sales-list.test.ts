import { beforeEach, expect, it } from "vitest";
import { q, q1 } from "@/lib/db";
import { needed } from "@/lib/roles";
import { followSales, preparedWork } from "@/domain/prepared";
import { listVariants } from "@/orders/stock";
import { importList } from "@/sales/list-save";
import { addItem, listItems, saveWant } from "@/sales/match";
import { preset } from "@/sales/presets";
import { saveSetup } from "@/sales/setup";
import { resetDb, seedOwner, seedWorkspace } from "../helpers";

let owner: string, ws: string;
const flat = (name: string, area: string, over = {}) => ({ name, price: 450_000_000, details: { bedrooms: "3", area }, ...over }), bring = (items: object[], w = ws) => importList(w, owner, { currency: "NGN", items });
beforeEach(async () => { await resetDb(); owner = await seedOwner(); ws = await seedWorkspace(owner, "Good Homes"); await saveSetup(ws, owner, "real_estate", preset("real_estate")!.settings); });

it("adds items with their details once, also when the same list comes twice or at the same moment", async () => {
  const list = [flat("3 bedroom flat", "Lekki"), flat("3 bedroom flat", "Yaba"), flat("Duplex", "Ikoyi", { availability: "sold" })];
  const both = await Promise.all([bring(list), bring(list)]); expect(both.map((r) => r.added).sort()).toEqual([0, 3]); expect(await bring(list)).toMatchObject({ added: 0, updated: 0, notes: [] });
  expect((await listItems(ws)).map((i) => [i.name, i.details, i.availability]).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)))).toEqual([["3 bedroom flat", { bedrooms: 3, area: "Lekki" }, "available"], ["3 bedroom flat", { bedrooms: 3, area: "Yaba" }, "available"], ["Duplex", { bedrooms: 3, area: "Ikoyi" }, "sold"]]);
});
it("fills in an item without details, follows what was sold, and never changes a price", async () => {
  await addItem(ws, owner, { name: "Duplex", price: 100_000_000, currency: "NGN", details: {} }); const r = await bring([flat("duplex", "Ikoyi")]); expect(r).toMatchObject({ added: 0, updated: 1 }); expect(r.notes[0]).toContain("keeps the saved price of ₦1,000,000");
  expect(await bring([flat("Duplex", "Ikoyi", { availability: "sold", price: 100_000_000 })])).toMatchObject({ added: 0, updated: 1, notes: [] }); expect(await q(`SELECT price::text price, availability, details->>'area' area FROM products`)).toEqual([{ price: "1000000.00", availability: "sold", area: "Ikoyi" }]);
  expect((await bring([flat("Duplex", "Epe")])).notes[0]).toContain("already in Torch with other details"); expect(await listItems(ws)).toHaveLength(1);
});
it("takes a doubled row once, and none when its prices differ", async () => {
  expect(await bring([flat("A", "Epe"), flat("a", "epe"), flat("B", "Epe"), flat("B", "Epe", { price: 5 })])).toMatchObject({ added: 1, notes: [expect.stringContaining("took it once"), expect.stringContaining("different prices")] }); expect(await bring([flat("A", "Epe"), flat("a", "epe")])).toMatchObject({ added: 0 });
});
it("counts stock where there is a quantity", async () => {
  await saveSetup(ws, owner, "fashion", preset("fashion")!.settings); const l = [{ name: "Gown", option: "Red", price: 4_500_000, quantity: 3, details: { material: "Lace" } }, { name: "Gown", option: "Blue", price: 4_500_000, quantity: 1, details: { material: "Lace" } }, { name: "Cap", price: 500_000, details: { colour: "Black" } }];
  expect(await bring(l)).toMatchObject({ added: 2, updated: 0 }); expect((await listVariants(ws)).map((v) => v.on_hand).sort()).toEqual([1, 3]); expect((await listItems(ws)).find((i) => i.name === "Gown")).toMatchObject({ details: { material: "Lace" }, free: 4 }); expect(await bring(l)).toMatchObject({ added: 0, updated: 0 }); expect(await q(`SELECT 1 FROM products`)).toHaveLength(2);
});
it("saves nothing from a list with a detail that is not valid, needs a manager, and stays in its own brand", async () => {
  await expect(bring([flat("A", "Epe"), flat("B", "Epe", { details: { bedrooms: "many" } })])).rejects.toMatchObject({ code: "BAD_NUMBER" }); await expect(bring([flat("A", "Epe", { details: { secret: "x" } })])).rejects.toMatchObject({ code: "UNKNOWN_DETAIL" }); expect(await listItems(ws)).toHaveLength(0);
  expect(await needed("/api/sales", "POST", async () => "items.import")).toBe("manager"); const other = await seedWorkspace(owner, "Other"); await expect(bring([flat("A", "Epe")], other)).rejects.toMatchObject({ code: "NOT_SET_UP" });
  await saveSetup(other, owner, "real_estate", preset("real_estate")!.settings); await bring([flat("A", "Epe")], other); expect(await listItems(ws)).toHaveLength(0);
});
it("tells the owner by itself which waiting customer a new item fits", async () => {
  const c = (await q1<{ id: string }>(`INSERT INTO contacts(workspace_id, name, phone, source) VALUES ($1,'Ada','+2348030000001','whatsapp') RETURNING id`, [ws]))!.id; await saveWant(ws, "t", { contactId: c, threadId: null, practice: false, wish: { max: null, currency: null, want: { bedrooms: [3], area: ["epe"] } } }); await q(`UPDATE sales_wants SET updated_at=now() - interval '2 hours'`);
  await bring([flat("New flat", "Epe")]); await followSales({ workspaceId: ws }); expect((await preparedWork(ws)).map((w) => [w.kind, w.customer])).toEqual([["match", "Ada"]]);
});
