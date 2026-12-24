import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { sourceOf } from "@/domain/site-stats";
import { markUnknownNumbers } from "@/domain/site-ai";
import { zip } from "@/lib/zip";

describe("website extras", () => {
  it("groups visits by source without keeping the address", () => {
    expect([sourceOf(null, null, "a.com"), sourceOf("https://www.google.com/search?q=x", null, "a.com"), sourceOf("https://l.instagram.com/", null, "a.com"), sourceOf("https://a.com/x", null, "a.com:443"), sourceOf(null, "whatsapp", "a.com"), sourceOf("https://blog.example/", null, "a.com"), sourceOf("nonsense", null, "a.com"), sourceOf("https://t.co/abc", null, "a.com"), sourceOf("https://chat.co/", null, "a.com")])
      .toEqual(["direct", "search", "social", "site", "whatsapp", "other", "direct", "social", "other"]);
  });
  it("marks numbers that no source contains", () => {
    expect(markUnknownNumbers("From NGN 4,500 since 2015 for 300 people in 3 steps", "price 4500, opened 2015")).toBe("From NGN 4,500 since 2015 for [check this number] people in 3 steps");
  });
  it("writes a ZIP file other tools accept, and refuses unsafe names", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "zip-")), f = path.join(dir, "a.zip");
    fs.writeFileSync(f, zip([{ name: "index.html", data: "héllo" }, { name: "images/a.webp", data: Buffer.from([0, 1, 2]) }]));
    const out = execFileSync("python3", ["-I", "-c", "import zipfile,sys; z=zipfile.ZipFile(sys.argv[1]); print(z.testzip(), z.namelist(), z.read('index.html').decode())", f], { encoding: "utf8", env: { ...process.env, PYTHONIOENCODING: "utf-8" } });
    fs.rmSync(dir, { recursive: true });
    expect(out.trim()).toBe("None ['index.html', 'images/a.webp'] héllo");
    expect(() => zip([{ name: "../x", data: "" }])).toThrow();
  });
});
