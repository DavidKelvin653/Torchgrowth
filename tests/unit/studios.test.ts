import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { AGENT_KEYS } from "@/agents/registry";
import { ALL_PAGES, AREAS } from "@/lib/nav-map";
import { STUDIOS, STUDIO_IDS, areaIn, areasFor, homeStudio } from "@/lib/studios";

const hrefs = (s: (typeof STUDIO_IDS)[number]) => STUDIOS[s].areas.flatMap((a) => a.pages.map((p) => p.href));
describe("the two studios", () => {
  it("each have five destinations with the Arena first, and a real page behind every link, once", () => {
    for (const s of STUDIO_IDS) {
      const x = STUDIOS[s]; expect(x.areas).toHaveLength(5); expect(x.areas[0]).toMatchObject({ label: "Arena", home: "/" }); expect(new Set(hrefs(s)).size).toBe(hrefs(s).length);
      for (const h of hrefs(s)) expect(fs.existsSync(h === "/" ? "src/app/(app)/page.tsx" : `src/app/(app)${h}/page.tsx`), h).toBe(true);
      for (const a of x.areas) { expect(a.pages.some((p) => p.href === a.home)).toBe(true); expect(areaIn(s, a.home)?.id).toBe(a.id); }
      const labels = [...x.areas.slice(1).map((a) => a.label), ...x.areas.flatMap((a) => a.pages.filter((p) => p.href !== a.home).map((p) => p.label))]; expect(labels.filter((l, i) => labels.indexOf(l) !== i), s).toEqual([]);
      for (const k of [...x.agents, ...x.starters]) expect(AGENT_KEYS).toContain(k);
    }
    expect(STUDIOS.growth.areas.map((a) => a.label)).toEqual(["Arena", "Discover", "Create", "Launchpad", "More"]); expect(STUDIOS.business.areas.map((a) => a.label)).toEqual(["Arena", "Growth Board", "Sales", "Operations", "More"]);
  });
  it("leave no page without a studio, and keep business tools out of the creator's menus", () => {
    const all = new Set([...hrefs("growth"), ...hrefs("business")]), account = ALL_PAGES.filter((p) => p.area === "Account").map((p) => p.href);
    expect(ALL_PAGES.map((p) => p.href).filter((h) => !all.has(h) && !account.includes(h))).toEqual([]);
    for (const h of ["/money", "/orders", "/stock", "/sales", "/import", "/departments", "/simulator", "/doctor"]) { expect(hrefs("growth")).not.toContain(h); expect(homeStudio("growth", h)).toBe("business"); }
    expect(homeStudio("business", "/studio")).toBe("growth"); expect(homeStudio("growth", "/settings")).toBeNull(); expect(homeStudio("growth", "/missions")).toBeNull();
  });
  it("change nothing until someone chooses", () => { expect(areasFor(null)).toBe(AREAS); });
});
