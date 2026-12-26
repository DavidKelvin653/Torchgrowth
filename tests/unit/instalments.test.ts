import { describe, expect, it } from "vitest";
import { addTo, nextDue, planNow, planProblem, schedule, splitParts, stepsOf } from "@/lib/instalments";

it("keeps the end of the month, also over a leap year", () => {
  expect([0, 1, 2, 3].map((n) => addTo("2027-12-31", "month", n))).toEqual(["2027-12-31", "2028-01-31", "2028-02-29", "2028-03-31"]); expect(addTo("2026-12-28", "week", 1)).toBe("2027-01-04"); expect(addTo("2026-12-28", "twoWeeks", 2)).toBe("2027-01-25");
});
it("always adds up, in whole amounts where it can", () => {
  expect(splitParts(100_000_000, 3, "2027-01-05", "month").map((p) => p.amount)).toEqual([33_333_300, 33_333_300, 33_333_400]);
  for (const [rest, n] of [[1, 1], [7, 3], [250_010, 24], [99_999_999_999, 60], [6_000, 60]] as const) { const l = splitParts(rest, n, "2027-01-31", "week"); expect(l.reduce((s, p) => s + p.amount, 0)).toBe(rest); expect(l.every((p) => p.amount > 0)).toBe(true); }
});
describe("a deposit of 100 and three parts of 50", () => {
  const c = { deposit: 100, dueOn: "2027-01-01", plan: ["2027-02-01", "2027-03-01", "2027-04-01"].map((on) => ({ on, amount: 50 })) }, s = stepsOf(c);
  it("asks for the next part, and for all that is late", () => {
    expect([[0, "2026-12-30"], [40, "2027-01-02"], [100, "2027-01-02"], [100, "2027-03-01"], [130, "2027-03-15"], [175, "2027-02-02"], [250, "2027-05-01"]].map(([r, d]) => planNow(s, r as number, d as string))).toEqual([100, 60, 50, 100, 70, 25, 0]);
    expect([0, 100, 149, 150, 250].map((r) => nextDue(s, r))).toEqual(["2027-01-01", "2027-02-01", "2027-02-01", "2027-03-01", "2027-04-01"]);
    expect(schedule(s, 100, 130, "2027-02-10").map((l) => [l.label, l.left, l.state])).toEqual([["Deposit", 0, "paid"], ["Part 1", 20, "late"], ["Part 2", 50, "open"], ["Part 3", 50, "open"]]);
  });
  it("refuses parts that cannot be right", () => {
    expect(planProblem(c, 250)).toBeNull(); expect(planProblem(c, 251)).toMatch(/add up/); expect(planProblem({ ...c, dueOn: null }, 250)).toMatch(/deposit is due/); expect(planProblem({ ...c, dueOn: "2027-02-02" }, 250)).toMatch(/before the first/); expect(planProblem({ ...c, plan: [...c.plan].reverse() }, 250)).toMatch(/later date/); expect(planProblem({ ...c, plan: [] }, 9)).toBeNull();
  });
});
