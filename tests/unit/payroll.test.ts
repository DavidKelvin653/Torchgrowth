import { expect, it } from "vitest";
import { nextPeriod, paydayIn, payPeriod, workPay, type PayItem } from "@/lib/payroll";

const feb = payPeriod("2027-02-10", "month"), who = { salary: 280_000, startsOn: "2020-01-01", endsOn: null }, item = (kind: "add" | "deduct", o: Partial<PayItem>): PayItem => ({ name: "x", kind, amount: null, rateBp: null, passOn: false, ...o });
it("knows months, weeks and pay days", () => {
  expect(feb).toEqual({ from: "2027-02-01", to: "2027-02-28" }); expect(payPeriod("2028-02-10", "month").to).toBe("2028-02-29"); expect(payPeriod("2027-01-03", "week")).toEqual({ from: "2026-12-28", to: "2027-01-03" }); expect(payPeriod("2027-01-04", "week").from).toBe("2027-01-04");
  expect(nextPeriod(payPeriod("2026-12-31", "month"), "month")).toEqual({ from: "2027-01-01", to: "2027-01-31" }); expect([paydayIn(feb, 31), paydayIn(feb, 5)]).toEqual(["2027-02-28", "2027-02-05"]);
});
it("adds, takes off and pays by the day for part of a period", () => {
  expect(workPay(feb, who, [item("add", { amount: 20_000 }), item("deduct", { rateBp: 800 })], [])).toMatchObject({ gross: 300_000, net: 277_600, short: 0 });
  const part = workPay(feb, { ...who, startsOn: "2027-02-15" }, [item("deduct", { rateBp: 1000 })], []); expect(part.lines[0]).toEqual({ kind: "salary", name: "Salary for 14 of 28 days", amount: 140_000 }); expect(part.net).toBe(126_000);
  expect(workPay(feb, { ...who, endsOn: "2027-02-07" }, [], []).net).toBe(70_000); expect(workPay(feb, { ...who, endsOn: "2027-01-07" }, [], []).net).toBe(0);
});
it("takes an advance back only as far as there is pay left, and says when deductions are too much", () => {
  const adv = (back: number, left: number) => ({ id: `a${back}`, back, left }); expect(workPay(feb, who, [], [adv(50_000, 30_000)]).net).toBe(250_000); expect(workPay(feb, who, [item("deduct", { amount: 270_000 })], [adv(50_000, 90_000), adv(1, 5)])).toMatchObject({ net: 0, short: 0 });
  expect(workPay(feb, who, [item("deduct", { amount: 300_000 })], [adv(1, 1)])).toMatchObject({ net: 0, short: 20_000 });
});
