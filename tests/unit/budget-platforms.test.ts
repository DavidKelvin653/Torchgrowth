import { describe, expect, it } from "vitest";
import { computePlan } from "@/domain/budget";
import { checkForPlatform, PLATFORMS } from "@/providers/platforms";
import { sampleBeta } from "@/domain/optimizer";

const base = { total_budget: 30000, starts_on: "2027-01-01", ends_on: "2027-01-30", objective: "conversions" as const, benchmark_cpc: null, benchmark_cpm: null, benchmark_cvr: null, product_price: null, gross_margin_pct: null };

describe("budget intelligence (owner inputs only)", () => {
  it("computes daily budget and lists what is missing instead of guessing", () => {
    const r = computePlan(base, [], "2026-12-20");
    expect(r.days).toBe(30);
    expect(r.dailyBudget).toBe(1000);
    expect(r.cpc.value).toBeNull();
    expect(r.projected.clicks).toBeNull();
    expect(r.needs.join(" ")).toMatch(/cost per click/);
    expect(r.pacing).toBe("not started");
  });
  it("projects from benchmarks and computes break-even economics", () => {
    const r = computePlan({ ...base, benchmark_cpc: 100, benchmark_cvr: 2, product_price: 15000, gross_margin_pct: 60 }, [], "2026-12-20");
    expect(r.projected).toMatchObject({ clicks: 300, conversions: 6 });
    expect(r.cpa).toBe(5000);
    expect(r.breakEvenCpa).toBe(9000);
    expect(r.maxAffordableCpc).toBe(180);
    expect(r.advice[0]).toMatch(/headroom/);
  });
  it("prefers the owner's real results over benchmarks and flags overspending", () => {
    const r = computePlan({ ...base, benchmark_cpc: 100, benchmark_cvr: 2, product_price: 15000, gross_margin_pct: 60 },
      [{ spend: 8000, impressions: 40000, clicks: 40, conversions: 0 }], "2027-01-05");
    expect(r.cpc).toEqual({ value: 200, source: "your results" });
    expect(r.cvrPct).toEqual({ value: 0, source: "your results" });
    expect(r.pacing).toBe("overspending");
    expect(r.advice.join(" ")).toMatch(/ahead of plan/);
  });
  it("warns when each sale costs more than it earns", () => {
    const r = computePlan({ ...base, benchmark_cpc: 400, benchmark_cvr: 2, product_price: 15000, gross_margin_pct: 50 }, [], "2026-12-20");
    expect(r.cpa).toBe(20000);
    expect(r.advice[0]).toMatch(/must stay below 150\.00/);
  });
});

describe("platform registry", () => {
  it("LinkedIn, Facebook, Instagram, YouTube and TikTok are implemented; the rest are planned", () => {
    expect(PLATFORMS.filter((p) => p.implemented).map((p) => p.id)).toEqual(["linkedin", "facebook", "instagram", "youtube", "tiktok"]);
  });
  it("validates per-platform limits", () => {
    expect(checkForPlatform("x", "a".repeat(281), [], "text").ok).toBe(false);
    expect(checkForPlatform("instagram", "hi", [], "text").errors[0]).toMatch(/does not accept text/);
    expect(checkForPlatform("linkedin", "hi", ["a"], "document").ok).toBe(true);
  });
});

describe("Beta sampler", () => {
  it("has the right mean", () => {
    let seed = 42;
    const rng = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const xs = Array.from({ length: 4000 }, () => sampleBeta(8, 2, rng));
    const mean = xs.reduce((a, b) => a + b, 0) / xs.length;
    expect(mean).toBeGreaterThan(0.78);
    expect(mean).toBeLessThan(0.82);
  });
});
