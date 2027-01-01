import fs from "node:fs";
import vm from "node:vm";
import { beforeEach, expect, it, vi } from "vitest";
import { checkLook, forgetAll, saveDraft, saveLook, type Look } from "@/lib/phone";

/** Pretended browser parts around the real files. They show what Torch does, not what a phone does. */
const box = new Map<string, string>(), storage = { getItem: (k: string) => box.get(k) ?? null, setItem: (k: string, v: string) => void box.set(k, v), removeItem: (k: string) => void box.delete(k) };
const local = new Proxy(storage, { ownKeys: () => [...box.keys()], getOwnPropertyDescriptor: (_t, k) => (box.has(String(k)) ? { enumerable: true, configurable: true, value: box.get(String(k)) } : undefined) });
const look = (at = new Date()): Look => ({ user: "u1", at: at.toISOString(), tiles: [{ name: "Live business", scope: "Ada Fashion", workspaceId: "w1", lines: ["<img src=x onerror=alert(1)>"] }] });
beforeEach(() => { box.clear(); vi.stubGlobal("window", { localStorage: local }); });
const kept = () => box.has("tg-glance");

it("T36: signing out, another person and a business that is gone each take the last look away", () => {
  saveLook(look()); checkLook("u1", ["w1", "w2"]); expect(kept()).toBe(true); checkLook("u1", ["w2"]); expect(kept()).toBe(false);
  saveLook(look()); checkLook("u2", ["w1"]); expect(kept()).toBe(false); saveLook(look()); checkLook(null, []); expect(kept()).toBe(false);
  saveLook(look()); saveDraft("x", 1); forgetAll(); expect([...box.keys()]).toEqual([]);
});
it("T36: the page without a connection shows its age, shows text only, and drops what is older than three days", () => {
  type E = { tag: string; textContent: string; kids: E[]; appendChild: (e: E) => void }; const el = (tag: string): E => { const e: E = { tag, textContent: "", kids: [], appendChild: (c) => void e.kids.push(c) }; return e; };
  const html = fs.readFileSync("public/offline.html", "utf8"), code = /<script>([\s\S]*)<\/script>/.exec(html)![1]!, open = () => { const g = el("div"); vm.runInNewContext(code, { localStorage: local, document: { getElementById: () => g, createElement: el }, JSON, Date, Math }); const all = (e: E): string[] => [e.textContent, ...e.kids.flatMap(all)]; return all(g).filter(Boolean); };
  expect(open()).toEqual([]); saveLook(look(new Date(Date.now() - 5 * 3600_000))); expect(open()).toEqual(["Your last look", "From 5 h ago. It may have changed since.", "Live business", "Ada Fashion", "<img src=x onerror=alert(1)>"]); expect(code).not.toMatch(/innerHTML/);
  box.set("tg-glance", JSON.stringify({ v: look(), until: Date.now() - 1 })); expect(open()).toEqual([]); expect(kept()).toBe(false);
});
it("T38: something shared stays on the phone, is given to the page once, and is forgotten after five minutes", async () => {
  const on: Record<string, (e: unknown) => void> = {}, net = vi.fn(); let clock = 1000;
  vm.runInNewContext(fs.readFileSync("public/sw.js", "utf8"), { self: { addEventListener: (k: string, f: (e: unknown) => void) => { on[k] = f; }, location: { origin: "https://t.test" } }, caches: {}, fetch: net, URL, String, Date: { now: () => clock }, Response: { redirect: (to: string, s: number) => `${s} ${to}` } });
  const share = async (f: Record<string, unknown>) => { let r: unknown; on.fetch!({ request: { method: "POST", url: "https://t.test/share-in", formData: async () => ({ get: (k: string) => f[k] ?? null }) }, respondWith: (p: unknown) => { r = p; } }); return r; }, ask = () => { const out: unknown[] = []; on.message!({ data: "torch:shared", ports: [{ postMessage: (x: unknown) => out.push(x) }] }); return out[0]; };
  expect(await share({ title: "Idea", text: "See https://x.test", url: "https://x.test" })).toBe("303 /share?in=1"); expect(ask()).toEqual({ text: "Idea\n\nSee https://x.test", image: null }); expect(ask()).toBeNull();
  await share({ text: "old" }); clock += 300_001; expect(ask()).toBeNull(); expect(net).not.toHaveBeenCalled();
  const other = vi.fn(); on.fetch!({ request: { method: "POST", url: "https://t.test/api/posts" }, respondWith: other }); on.fetch!({ request: { method: "POST", url: "https://evil.test/share-in" }, respondWith: other }); expect(other).not.toHaveBeenCalled();
});
