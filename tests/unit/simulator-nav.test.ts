import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { simulate, problems, TEMPLATES, type Range } from "@/domain/simulator";
import { ACCOUNT_PAGES, ALL_PAGES, AREAS, areaOf } from "@/lib/nav-map";

const start = (id: string) => Object.fromEntries(TEMPLATES.find((t) => t.id === id)!.fields.map((f) => [f.key, f.start])) as Record<string, Range>;
describe("simulator", () => {
  it("is repeatable and ordered for every template", () => {
    for (const t of TEMPLATES) {
      const a = simulate(t.id, start(t.id)), [lo, mid, hi] = a.scenarios.map((s) => s.profit);
      expect(simulate(t.id, start(t.id))).toEqual(a);
      expect(lo!).toBeLessThanOrEqual(mid!); expect(mid!).toBeLessThanOrEqual(hi!);
      expect(a.histogram.reduce((n, b) => n + b.share, 0)).toBeGreaterThan(0.95);
    }
  });
  it("matches hand arithmetic when nothing is uncertain", () => {
    const fixed = (o: Record<string, number>) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, [v, v, v] as Range]));
    expect(simulate("advertising", fixed({ budget: 500, cpc: 0.5, conversion: 2, price: 50, margin: 60 })).likely.profit).toBeCloseTo(100); // 1000 clicks, 20 sales, 600 margin
    expect(simulate("pricing", fixed({ price: 40, newPrice: 44, sales: 100, elasticity: 1, unitCost: 20 })).likely.profit).toBeCloseTo(160); // 90×24 − 100×20
    expect(simulate("discount", fixed({ price: 40, discount: 25, sales: 100, uplift: 50, unitCost: 20 })).likely.profit).toBeCloseTo(-500); // 150×10 − 100×20
    expect(simulate("subscription", fixed({ newPerMonth: 10, price: 10, churn: 0, margin: 100, acquisition: 5, months: 2 })).likely.profit).toBeCloseTo(200); // 100+200 − 100
  });
  it("rejects impossible ranges", () => {
    const t = TEMPLATES[0]!;
    expect(problems(t, { ...start(t.id), cpc: [2, 1, 3] })).toHaveLength(1);
    expect(problems(t, { ...start(t.id), margin: [10, 50, 120] })).toHaveLength(1);
    expect(problems(t, { ...start(t.id), cpc: [NaN, 1, 2] })).toHaveLength(1);
  });
});
describe("navigation map", () => {
  it("has five destinations, no duplicates, and a real page behind every link", () => {
    expect(AREAS).toHaveLength(5);
    expect(new Set(ALL_PAGES.map((p) => p.href)).size).toBe(ALL_PAGES.length);
    for (const p of ALL_PAGES) expect(fs.existsSync(p.href === "/" ? "src/app/(app)/page.tsx" : `src/app/(app)${p.href}/page.tsx`), p.href).toBe(true);
    for (const a of AREAS) expect(areaOf(a.home)?.id).toBe(a.id);
    expect(areaOf("/pages")?.id).toBe("workspace");
    expect(ACCOUNT_PAGES.length).toBeGreaterThan(0);
  });
  it("leaves no app page unreachable", () => {
    const dirs = fs.readdirSync("src/app/(app)", { withFileTypes: true }).filter((d) => d.isDirectory() && fs.existsSync(`src/app/(app)/${d.name}/page.tsx`)).map((d) => `/${d.name}`);
    expect(dirs.filter((d) => d !== "/search" && !["/more", "/path", "/countdown", "/joint", "/rise", "/career", "/glance", "/network", "/listen", /* opened by the phone when something is shared */ "/share"].includes(d) /* only in a studio, see studios.test.ts */ && d !== "/mine" /* only for the Own customers role, which has no menus */ && !ALL_PAGES.some((p) => p.href === d))).toEqual([]);
  });
});
