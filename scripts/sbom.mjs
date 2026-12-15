#!/usr/bin/env node
// Generates docs/sbom.cdx.json (CycloneDX 1.5) for production dependencies from pnpm's resolved licence data.
import { execFileSync } from "node:child_process";
import fs from "node:fs";

const raw = JSON.parse(execFileSync("pnpm", ["licenses", "list", "--prod", "--json"], { encoding: "utf8", maxBuffer: 32 * 1024 * 1024 }));
const pkg = JSON.parse(fs.readFileSync("package.json", "utf8"));
const components = [];
for (const [license, list] of Object.entries(raw))
  for (const p of list)
    for (const version of p.versions)
      components.push({ type: "library", name: p.name, version, purl: `pkg:npm/${p.name.replace("@", "%40")}@${version}`, licenses: [{ license: /^[A-Za-z0-9.+-]+$/.test(license) ? { id: license } : { name: license } }] });
components.sort((a, b) => a.name.localeCompare(b.name));
const bom = {
  bomFormat: "CycloneDX", specVersion: "1.5", version: 1,
  metadata: { timestamp: new Date().toISOString(), component: { type: "application", name: pkg.name, version: pkg.version } },
  components,
};
fs.writeFileSync("docs/sbom.cdx.json", JSON.stringify(bom, null, 2) + "\n");
const byLicense = Object.fromEntries(Object.entries(raw).map(([l, v]) => [l, v.length]));
console.log(`docs/sbom.cdx.json: ${components.length} components`, byLicense);
