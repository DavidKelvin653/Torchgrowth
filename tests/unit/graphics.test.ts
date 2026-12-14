import { describe, expect, it } from "vitest";
import sharp from "sharp";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { renderGraphic, TextOverflowError } from "@/media/graphics";

async function cover(w: number, h: number) {
  const p = path.join(os.tmpdir(), `cover-${w}x${h}-${process.pid}.png`);
  await sharp({ create: { width: w, height: h, channels: 3, background: "#ff0000" } }).png().toFile(p);
  return p;
}

/** Measures the bounding box of pure-red pixels (the cover) in the render. */
async function redBox(png: Buffer) {
  const { data, info } = await sharp(png).raw().toBuffer({ resolveWithObject: true });
  let minX = Infinity, minY = Infinity, maxX = -1, maxY = -1;
  for (let y = 0; y < info.height; y++) for (let x = 0; x < info.width; x++) {
    const i = (y * info.width + x) * info.channels;
    if (data[i]! > 240 && data[i + 1]! < 15 && data[i + 2]! < 15) { minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y); }
  }
  return { w: maxX - minX + 1, h: maxY - minY + 1 };
}

describe("template graphics (T15)", () => {
  it("renders all templates at the declared size", async () => {
    const c = await cover(600, 900);
    for (const templateId of ["book-spotlight", "educational-tip", "product-offer"] as const) {
      const r = await renderGraphic({ templateId, brandName: "MM", headline: "Understand how money moves", subheadline: "Short support line", benefits: ["One", "Two"], cta: "Learn more", coverPath: c, footerUrl: "https://example.com/x" });
      const m = await sharp(r.png).metadata();
      expect([m.width, m.height]).toEqual([1080, 1080]);
    }
  });
  it("never distorts covers of very different aspect ratios", async () => {
    for (const [w, h] of [[600, 900], [1600, 900], [500, 1500]] as const) {
      const r = await renderGraphic({ templateId: "book-spotlight", brandName: "MM", headline: "Title", coverPath: await cover(w, h) });
      const box = await redBox(r.png);
      expect(Math.abs(box.w / box.h - w / h)).toBeLessThan(0.02);
    }
  });
  it("rejects copy that cannot fit instead of clipping it", async () => {
    await expect(renderGraphic({ templateId: "educational-tip", brandName: "MM", headline: "word ".repeat(120) })).rejects.toBeInstanceOf(TextOverflowError);
  });
  it("removes undrawable characters with a warning", async () => {
    const r = await renderGraphic({ templateId: "educational-tip", brandName: "MM", headline: "Grow 🔥 wisely" });
    expect(r.warnings.join(" ")).toMatch(/headline/);
  });
  it("treats inserted text as text, not markup", async () => {
    const r = await renderGraphic({ templateId: "educational-tip", brandName: "MM", headline: `</svg><image href="file:///etc/passwd"/>` });
    expect(r.png.length).toBeGreaterThan(1000);
  });
  afterAll(() => {
    for (const f of fs.readdirSync(os.tmpdir()).filter((f) => f.startsWith("cover-"))) fs.rmSync(path.join(os.tmpdir(), f), { force: true });
  });
});
import { afterAll } from "vitest";
