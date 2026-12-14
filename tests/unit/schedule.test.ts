import { describe, expect, it } from "vitest";
import { computeOccurrences } from "@/domain/campaigns";
import { canTransition } from "@/domain/states";

const base = { weekdays: [1, 2, 3, 4, 5, 6, 7], local_time: "09:00", timezone: "Africa/Lagos", starts_on: "2026-12-01", ends_on: null };

describe("occurrence computation (T11)", () => {
  it("09:00 Africa/Lagos is 08:00 UTC", () => {
    const o = computeOccurrences(base, new Date("2026-12-15T00:00:00Z"), new Date("2026-12-17T00:00:00Z"));
    expect(o.map((x) => x.at.toISOString())).toEqual(["2026-12-15T08:00:00.000Z", "2026-12-16T08:00:00.000Z"]);
    expect(o[0]!.localDate).toBe("2026-12-15");
  });
  it("respects weekdays, start and end dates", () => {
    const o = computeOccurrences({ ...base, weekdays: [1, 3], starts_on: "2026-12-16", ends_on: "2026-12-23" }, new Date("2026-12-14T00:00:00Z"), new Date("2027-01-10T00:00:00Z"));
    expect(o.map((x) => x.localDate)).toEqual(["2026-12-16", "2026-12-21", "2026-12-23"]);
  });
  it("skips instants already in the past", () => {
    const o = computeOccurrences(base, new Date("2026-12-15T08:30:00Z"), new Date("2026-12-16T12:00:00Z"));
    expect(o.map((x) => x.localDate)).toEqual(["2026-12-16"]);
  });
  it("DST spring-forward gap yields exactly one shifted slot", () => {
    const o = computeOccurrences({ ...base, timezone: "America/New_York", local_time: "02:30", starts_on: "2027-03-13" }, new Date("2027-03-13T00:00:00Z"), new Date("2027-03-16T00:00:00Z"));
    const day = o.filter((x) => x.localDate === "2027-03-14");
    expect(day).toHaveLength(1);
    expect(day[0]!.at.toISOString()).toBe("2027-03-14T07:30:00.000Z"); // 03:30 EDT
  });
  it("DST fall-back ambiguity yields exactly one slot (earlier offset)", () => {
    const o = computeOccurrences({ ...base, timezone: "America/New_York", local_time: "01:30", starts_on: "2026-10-31" }, new Date("2026-10-31T00:00:00Z"), new Date("2026-11-03T00:00:00Z"));
    const day = o.filter((x) => x.localDate === "2026-11-01");
    expect(day).toHaveLength(1);
    expect(day[0]!.at.toISOString()).toBe("2026-11-01T05:30:00.000Z"); // 01:30 EDT (first occurrence)
  });
  it("rejects invalid timezones", () => {
    expect(() => computeOccurrences({ ...base, timezone: "Mars/Base" }, new Date(), new Date(Date.now() + 864e5))).toThrow();
  });
});

describe("state machine", () => {
  it("never allows leaving an accepted state except to VERIFIED", () => {
    expect(canTransition("PROVIDER_ACCEPTED", "SCHEDULED")).toBe(false);
    expect(canTransition("PROVIDER_ACCEPTED", "VERIFIED")).toBe(true);
    expect(canTransition("SENDING", "CANCELLED")).toBe(false);
    expect(canTransition("NEEDS_RECONCILIATION", "QUEUED")).toBe(false);
  });
});
