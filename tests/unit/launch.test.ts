import { describe, expect, it } from "vitest";
import fs from "node:fs";
import sharp from "sharp";
import { apiVersionStatus, buildPostBody } from "@/providers/linkedin/adapter";

describe("LinkedIn API version sanity", () => {
  const now = new Date("2026-12-17T00:00:00Z");
  it.each([
    [undefined, "bad", /not set/], ["2026-11", "bad", /not a valid/], ["202613", "bad", /not a valid/], ["202701", "bad", /future/],
    ["202512", "bad", /retired/], ["202603", "warn", /9 months/], ["202611", "ok", /1 month old/],
  ] as const)("%s → %s", (v, level, msg) => {
    const r = apiVersionStatus(v, now);
    expect(r.level).toBe(level);
    expect(r.message).toMatch(msg);
  });
});

describe("post body builder (shared by send and preview)", () => {
  it("builds the documented REST Posts body", () => {
    expect(buildPostBody({ authorUrn: "urn:li:person:x", commentary: "Hi", media: { mediaUrn: "urn:li:document:d", title: "T" } })).toEqual({
      author: "urn:li:person:x", commentary: "Hi", visibility: "PUBLIC",
      distribution: { feedDistribution: "MAIN_FEED", targetEntities: [], thirdPartyDistributionChannels: [] },
      lifecycleState: "PUBLISHED", isReshareDisabledByAuthor: false, content: { media: { id: "urn:li:document:d", title: "T" } },
    });
  });
});

describe("Android install assets", () => {
  it("manifest has installable icons (192 + 512, maskable) with matching real sizes", async () => {
    const m = JSON.parse(fs.readFileSync("public/manifest.webmanifest", "utf8"));
    expect(m).toMatchObject({ display: "standalone", start_url: "/?source=pwa", scope: "/" });
    for (const icon of m.icons.filter((i: { type: string }) => i.type === "image/png")) {
      const meta = await sharp(`public${icon.src}`).metadata();
      expect(`${meta.width}x${meta.height}`).toBe(icon.sizes);
    }
    expect(m.icons.some((i: { purpose: string; sizes: string }) => i.purpose === "maskable" && i.sizes === "512x512")).toBe(true);
  });
  it("service worker never caches API responses or pages", () => {
    const sw = fs.readFileSync("public/sw.js", "utf8");
    expect(sw).toMatch(/pathname\.startsWith\("\/api\/"\)\) return;/);
    expect(sw).toMatch(/req\.mode === "navigate"[\s\S]*fetch\(req\)\.catch\(\(\) => caches\.match\("\/offline\.html"\)\)/);
    expect(sw).not.toMatch(/put\(req[^)]*\)[\s\S]{0,40}navigate/);
  });
});
