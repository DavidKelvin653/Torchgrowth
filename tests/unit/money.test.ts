import { DateTime } from "luxon";
import { describe, expect, it } from "vitest";
import { toMinor, plain } from "@/lib/minor";
import { promiseDate } from "@/lib/promise-date";
import { needed } from "@/lib/roles";

describe("amounts", () => {
  it.each([["25,000", 2_500_000], ["₦1,250.5", 125_050], ["0.29", 29], ["1,00", null], ["-5", null], ["1e3", null], ["12.345", null], ["", null]])("%s", (t, n) => expect(toMinor(t)).toBe(n));
  it("prints without floating point errors", () => { expect(plain(29)).toBe("0.29"); expect(plain("123456789012")).toBe("1234567890.12"); });
});
describe("promises to pay (Wednesday 23 December 2026)", () => {
  const now = DateTime.fromISO("2026-12-23T15:00", { zone: "Africa/Lagos" });
  it.each([["I'll pay on Friday", "2026-12-25"], ["I will send it tomorrow.", "2026-12-24"], ["Let me balance you by 5th", "2027-01-05"], ["I will pay on 2 January", "2027-01-02"], ["we'll transfer in two weeks", "2027-01-06"], ["I go pay month end", "2026-12-31"], ["I'll pay next week Monday", "2026-12-28"],
    ["Can I pay on Friday?", null], ["I can't pay on Friday", null], ["I already paid on Monday", null], ["See you on Friday", null], ["I will pay", null]])("%s", (t, d) => expect(promiseDate(t, now)).toBe(d));
});
it("editors prepare invoices; only managers handle money; only the owner connects an account", () => {
  expect(needed("/api/payments", "POST", "doc.create")).toBe("editor");
  for (const op of ["doc.send", "payment.record", "payment.refund", "payment.void", "payment.review", "settings", "something.new"]) expect(needed("/api/payments", "POST", op)).toBe("manager");
  expect(needed("/api/payments/account", "POST")).toBe("owner"); expect(needed("/api/payments/account", "DELETE")).toBe("owner");
});
