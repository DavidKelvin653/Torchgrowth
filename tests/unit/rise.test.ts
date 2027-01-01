import { describe, expect, it } from "vitest";
import { calendarFile, inQuiet, nextAt } from "@/rise/schedule";
import { timeIn, understand } from "@/rise/talk";

const iso = (d: Date) => d.toISOString();
describe("when it rings", () => {
  it("keeps the local time through a clock change, and never skips or doubles a day", () => {
    const all = [1, 2, 3, 4, 5, 6, 7], L = "Europe/London"; expect(iso(nextAt(all, "06:30", L, new Date("2027-03-27T12:00:00Z")))).toBe("2027-03-28T05:30:00.000Z"); expect(iso(nextAt(all, "06:30", L, new Date("2027-10-30T12:00:00Z")))).toBe("2027-10-31T06:30:00.000Z");
    // 01:30 does not exist on that night; it still rings once, and 01:30 that happens twice rings once.
    const gap = nextAt(all, "01:30", L, new Date("2027-03-27T12:00:00Z")); expect(iso(gap)).toBe("2027-03-28T01:30:00.000Z"); const twice = nextAt(all, "01:30", L, new Date("2027-10-30T12:00:00Z")); expect(nextAt(all, "01:30", L, twice).getTime() - twice.getTime()).toBeGreaterThan(20 * 3600_000);
  });
  it("only on the chosen days, and the next week when today's is over", () => { const mon = new Date("2027-01-04T05:30:00Z"); expect(iso(nextAt([1], "06:30", "Africa/Lagos", mon))).toBe("2027-01-11T05:30:00.000Z"); expect(iso(nextAt([1, 3], "06:30", "Africa/Lagos", mon))).toBe("2027-01-06T05:30:00.000Z"); });
  it("knows quiet hours over midnight", () => { const at = (h: string) => inQuiet(new Date(`2027-01-04T${h}:00Z`), "UTC", "22:00", "05:00"); expect([at("23:00"), at("04:59"), at("05:00"), at("12:00")]).toEqual([true, true, false, false]); });
  it("writes a calendar file that says nothing about the business", () => {
    const f = calendarFile({ id: "x", days: [1, 5], wake_at: "06:30:00", evening_at: null, timezone: "Africa/Lagos", travel: "stay" }, "https://t.test/rise", new Date("2027-01-04T12:00:00Z"));
    expect(f).toContain("DTSTART;TZID=Africa/Lagos:20270108T063000"); expect(f).toContain("BYDAY=MO,FR"); expect(f).toContain("TRIGGER:PT0M"); expect(f.split("\r\n").filter((l) => l.startsWith("SUMMARY"))).toEqual(["SUMMARY:TorchRise"]); expect(calendarFile({ id: "x", days: [1], wake_at: "06:30", evening_at: "20:00", timezone: "Africa/Lagos", travel: "follow" }, "u")).not.toContain("TZID");
  });
});
describe("what it understands", () => {
  it("times", () => {
    const t = (s: string) => timeIn(s)?.at ?? null; expect(t("at 9 am")).toEqual({ h: 9, m: 0, day: null, bare: false }); expect(t("at nine")).toEqual({ h: 9, m: 0, day: null, bare: true }); expect(t("move it to 9:15 pm")).toMatchObject({ h: 21, m: 15 }); expect(t("half past seven in the evening")).toMatchObject({ h: 19, m: 30, bare: false });
    expect(t("tomorrow at 14:30")).toEqual({ h: 14, m: 30, day: 1, bare: false }); expect(t("in 20 minutes")).toEqual({ inMinutes: 20 }); expect(t("in half an hour")).toEqual({ inMinutes: 30 }); expect(t("at 12 am")).toMatchObject({ h: 0 }); for (const s of ["after breakfast", "later", "soon", "call 3 people", "for 3 people", "at 45"]) expect(t(s), s).toBeNull();
  });
  it("T24: an unclear time is asked for, not guessed", () => { expect(understand("Remind me after breakfast to call Bola")).toEqual({ do: "remind", what: "call Bola", at: null }); expect(understand("Remind me at nine to post the photo")).toMatchObject({ do: "remind", what: "post the photo", at: { h: 9, bare: true } }); expect(understand("Move it to 9 am.")).toMatchObject({ do: "move", at: { h: 9 } }); });
  it("T24: words that reach people or move money are never carried out", () => {
    for (const s of ["Publish it now: New gowns are here", "post New gowns are here", "Please post on LinkedIn saying New gowns are here", "Draft a post about New gowns are here", "Share this: New gowns are here"]) expect(understand(s), s).toEqual({ do: "draft", text: "New gowns are here" });
    for (const [s, what] of [["Pay the supplier", "pay"], ["give everyone a discount", "pay"], ["Send Bola a message", "message"], ["approve all of them", "decide"], ["reply to the customer", "message"]]) expect(understand(s!), s).toEqual({ do: "refuse", what });
  });
  it("the rest of a short talk", () => { for (const [s, d] of [["Why?", "why"], ["How do you know it was the video?", "why"], ["What else could I try?", "more"], ["Draft three questions", "questions"], ["say that again", "again"], ["slower please", "slower"], ["stop", "stop"], ["ten more minutes", "snooze"], ["Yes please", "yes"], ["not today", "no"], ["my dog is blue", "unknown"], ["", "unknown"]]) expect(understand(s!).do, s).toBe(d); expect(understand("I only have ten minutes")).toEqual({ do: "short", minutes: 10 }); });
});
