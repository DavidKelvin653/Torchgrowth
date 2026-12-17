#!/usr/bin/env node
// Generates PWA/Android icons from public/icon.svg (run: pnpm icons). Output is committed.
import sharp from "sharp";
import fs from "node:fs";

const svg = fs.readFileSync("public/icon.svg");
fs.mkdirSync("public/icons", { recursive: true });
for (const size of [192, 512]) await sharp(svg, { density: 512 }).resize(size, size).png().toFile(`public/icons/icon-${size}.png`);
// Maskable: Android crops to a circle/squircle, so keep the logo inside the central 80% safe zone.
for (const size of [192, 512]) {
  const inner = Math.round(size * 0.66);
  const logo = await sharp(svg, { density: 512 }).resize(inner, inner).png().toBuffer();
  await sharp({ create: { width: size, height: size, channels: 4, background: "#14171C" } })
    .composite([{ input: logo, gravity: "center" }]).png().toFile(`public/icons/maskable-${size}.png`);
}
await sharp(svg, { density: 512 }).resize(180, 180).flatten({ background: "#14171C" }).png().toFile("public/icons/apple-touch-icon.png");
console.log("icons written to public/icons");
