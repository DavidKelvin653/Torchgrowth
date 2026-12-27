import { describe, expect, it } from "vitest";
import { biggestChange, billDate, kindOf, shareOf, workOut } from "@/lib/profit";

const base = { currency: "NGN", sold: 100, collected: 80, owed: 20, late: 0, paidOut: 0, owe: { bills: 0, pay: 0, commission: 0 }, tax: 7, goods: 30, uncosted: 0, tracksCost: true, spent: [] as { name: string; amount: number }[] };
describe("profit sums", () => {
  it("counts bill dates from the first one, so the 31st comes back after a short month", () => {
    expect([0, 1, 2, 3].map((n) => billDate("2027-01-31", "month", n))).toEqual(["2027-01-31", "2027-02-28", "2027-03-31", "2027-04-30"]);
    expect([billDate("2027-01-01", "week", 2), billDate("2027-11-30", "quarter", 1), billDate("2028-02-29", "year", 1)]).toEqual(["2027-01-15", "2028-02-29", "2029-02-28"]);
  });
  it("shares a bill over its months without losing a kobo, and not outside them", () => {
    const all = Array.from({ length: 12 }, (_, i) => shareOf(100_000_01, "2026-11-20", 12, i < 2 ? `2026-${11 + i}` : `2027-${String(i - 1).padStart(2, "0")}`));
    expect(all.reduce((a, b) => a + b)).toBe(100_000_01); expect(Math.max(...all) - Math.min(...all)).toBeLessThanOrEqual(1);
    expect([shareOf(500, "2026-11-20", 12, "2026-10"), shareOf(500, "2026-11-20", 12, "2027-11"), shareOf(500, "2026-11-20", 1, "2026-11")]).toEqual([0, 0, 500]);
  });
  it("never counts goods twice, and never the owner's own money", () => {
    const spent = [{ name: "Stock", amount: 50 }, { name: "Rent", amount: 10 }, { name: "rent ", amount: 5 }, { name: "Owner took out", amount: 40 }];
    expect(workOut({ ...base, spent })).toMatchObject({ earned: 100 - 7 - 30 - 15, costs: [{ name: "Rent", amount: 15 }], stockBought: 50, ownerTook: 40 });
    expect(workOut({ ...base, goods: 0, spent, tracksCost: false })).toMatchObject({ earned: 100 - 7 - 65, stockBought: 0 });
    expect(["Stockings", "Restock", "Goods for shop", "Ownership papers", "Drawings"].map(kindOf)).toEqual(["cost", "stock", "stock", "cost", "owner"]);
  });
  it("names what moved the result most, in the direction it moved", () => {
    const a = workOut({ ...base, spent: [{ name: "Fuel", amount: 10 }] }), b = workOut({ ...base, sold: 110, spent: [{ name: "Fuel", amount: 45 }] });
    expect(biggestChange(b, a)).toEqual({ diff: -25, name: "Fuel", by: 35 }); expect(biggestChange(a, b)).toEqual({ diff: 25, name: "Fuel", by: -35 }); expect(biggestChange(a, a)).toBeNull();
  });
});
