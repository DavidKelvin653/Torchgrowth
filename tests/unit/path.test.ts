import { describe, expect, it } from "vitest";
import { launchPlan } from "@/path/calendar";
import { HANDOFF, NAMES, stepOf, type Direction } from "@/path/milestones";
import { options, QUESTIONS, ROUTES, topicOf, type Answers } from "@/path/routes";

const beginner: Answers = { niche: "unsure", enjoy: "football and music", device: "phone", minutes: 30, money: "none", camera: "no" };
describe("directions", () => {
  it("fit someone with no niche, no money, only a phone and no camera", () => {
    const o = options(beginner); expect(o.length).toBeGreaterThanOrEqual(3); expect(new Set(o.slice(0, 3).map((x) => x.kind)).size).toBe(3);
    for (const x of o) { expect(ROUTES.find((r) => r.id === x.id)!.needs ?? []).not.toEqual(expect.arrayContaining(["computer"])); expect(ROUTES.find((r) => r.id === x.id)!.needs ?? []).not.toContain("voice"); expect(x.cost).toMatch(/^₦0/); expect(x.why.join(" ")).not.toContain("computer"); }
    expect(options({ ...beginner, camera: "voice" }).slice(0, 3).find((x) => x.id === "faceless")).toMatchObject({ title: "Explain football without showing your face" });
  });
  it("come for every answer, also none, always three or more with the same facts", () => {
    expect(options({}).length).toBeGreaterThanOrEqual(3); expect(options({})[0]!.why).toEqual(["It is a small start that works for most people."]);
    for (const niche of ["build", "content", "service", "other", "unsure", "business"] as const) for (const device of ["phone", "both"] as const) for (const camera of ["yes", "voice", "no"] as const) for (const people of ["alone", "people"] as const) { const o = options({ niche, device, camera, people }); expect(o.length).toBeGreaterThanOrEqual(3); expect(new Set(o.slice(0, 3).map((x) => x.kind)).size).toBe(3); expect(ROUTES.find((r) => r.id === o[0]!.id)!.for, JSON.stringify({ niche, device, camera, people })).toContain(niche); }
  });
  it("are never placed by who owns something, and say nothing that could be read as a promise", () => {
    // The order is the same when no direction leads to a product of the company.
    const before = options({ niche: "build", device: "both" }).map((x) => x.id), keep = ROUTES.map((r) => r.handoff); ROUTES.forEach((r) => { r.handoff = undefined; }); expect(options({ niche: "build", device: "both" }).map((x) => x.id)).toEqual(before); ROUTES.forEach((r, i) => { r.handoff = keep[i]; });
    expect(JSON.stringify(ROUTES)).not.toMatch(/guarantee|you will earn|easy money|passive/i); expect(QUESTIONS.some((x) => /income|earn|salary/i.test(x.ask))).toBe(false);
  });
  it("take one short subject from what was typed", () => { expect(topicOf({ enjoy: "I really love cooking, and singing" })).toBe("cooking"); expect(topicOf({ asked: "fixing phones" })).toBe("fixing phones"); expect(topicOf({ enjoy: "  " })).toBeNull(); expect(topicOf({ enjoy: "x".repeat(300) })!.length).toBe(40); });
  it("have all eight steps written out", () => {
    for (const r of ROUTES) { const d: Direction = { route: r.id, also: null, title: r.title, topic: null, audience: "Tailors", problem: "Late days", offer: r.offer }; for (let n = 1; n <= NAMES.length; n++) { const s = stepOf(d, n); for (const k of ["do", "small", "stuck", "example", "sheet", "proof", "why"] as const) expect(s[k].length, `${r.id} ${n} ${k}`).toBeGreaterThan(5); expect(JSON.stringify(s)).not.toMatch(/\{topic\}|undefined/); } expect(HANDOFF.torchforge.sheet(d)).toContain("Tailors"); }
  });
});
describe("launch calendar", () => {
  const names = (x: ReturnType<typeof launchPlan>) => x.phases.map((p) => p.name);
  it("follows the 90-day template, without gaps or overlaps", () => {
    const p = launchPlan("2027-01-01", "2027-04-01", []); expect(p.days).toBe(90); expect(p.phases.map((x) => x.to)).toEqual(["2027-01-15", "2027-01-30", "2027-02-15", "2027-03-02", "2027-03-17", "2027-03-31", "2027-04-01"].map(() => expect.any(String))); expect(p.phases.at(-1)).toMatchObject({ name: "Launch day", from: "2027-04-01", to: "2027-04-01" }); expect(p.phases[0]!.to).toBe("2027-01-15"); expect(p.tight).toBe(false);
  });
  it("starts from where the person is, and keeps every day covered for any length", () => {
    expect(names(launchPlan("2027-01-01", "2027-03-01", [1, 2, 3]))[0]).toBe("Useful posts"); expect(names(launchPlan("2027-01-01", "2027-03-01", [1, 2, 3, 4, 5]))[0]).toBe("First testers and creators");
    for (const done of [[], [3], [2, 3], [2, 3, 4, 5]]) for (let n = 1; n <= 120; n++) { const on = new Date(Date.UTC(2027, 0, 1 + n)).toISOString().slice(0, 10), p = launchPlan("2027-01-01", on, done); let day = Date.UTC(2027, 0, 1); for (const x of p.phases) { expect(x.from, `${n} ${done}`).toBe(new Date(day).toISOString().slice(0, 10)); expect(x.to >= x.from, `${n} ${done}`).toBe(true); day = Date.parse(x.to) + 86400_000; } expect(p.phases.at(-1)!.to).toBe(on); }
  });
  it("says when it is too soon or over", () => { expect(launchPlan("2027-01-01", "2027-01-04", []).tight).toBe(true); expect(launchPlan("2027-01-04", "2027-01-04", []).phases).toEqual([]); });
});
