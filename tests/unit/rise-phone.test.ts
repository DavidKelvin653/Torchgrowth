import fs from "node:fs";
import vm from "node:vm";
import { expect, it, vi } from "vitest";

type N = [string, { body: string; silent?: boolean; renotify?: boolean; tag?: string; actions?: { action: string }[]; data?: { url?: string; answer?: string } }];
/** The real public/sw.js with pretended browser parts. It shows what Torch asks of a phone, not what a phone then does. */
function phone(ok = true) {
  const on: Record<string, (e: unknown) => void> = {}, shown: N[] = [], opened: string[] = [], fetched = vi.fn(async (_u: string, _o: { body: string }) => { if (!ok) throw new Error("offline"); return { ok: true }; });
  vm.runInNewContext(fs.readFileSync("public/sw.js", "utf8"), { self: { addEventListener: (k: string, f: (e: unknown) => void) => { on[k] = f; }, location: { origin: "https://t.test" }, registration: { showNotification: (...a: N) => { shown.push(a); return Promise.resolve(); } }, clients: { openWindow: (u: string) => { opened.push(u); return Promise.resolve(); } } }, caches: {}, fetch: fetched, URL, Date, JSON, String, Boolean, Promise });
  const fire = async (k: string, e: object) => { let p: unknown; on[k]!({ ...e, waitUntil: (x: unknown) => { p = x; } }); await p; };
  return { shown, opened, fetched, push: (m: object) => fire("push", { data: { json: () => m } }), click: (action: string, data: object) => fire("notificationclick", { action, notification: { data, close() {} } }) };
}
const M = { title: "TorchRise", body: "Good morning. Your coach is ready to talk.", url: "/rise?o=1", tag: "rise-1", alarm: true, answer: "KEY" };
it("an alarm sounds with two buttons, and one that arrives late stays silent", async () => {
  const p = phone(); await p.push({ ...M, until: Date.now() + 1000 }); await p.push({ ...M, until: Date.now() - 1000 }); await p.push({ ...M, alarm: false });
  expect(p.shown.map(([, o]) => [o.silent, o.tag, o.actions?.map((a) => a.action)])).toEqual([[false, "rise-1", ["snooze", "dismiss"]], [true, "rise-1", undefined], [true, "rise-1", undefined]]);
  await p.push({ title: "Alert", body: "A backup failed", url: "/settings/health" }); expect(p.shown[3]![1]).not.toHaveProperty("silent"); // the owner's alerts are as before
});
it("the buttons answer without opening Torch, and a snooze that did not arrive is not hidden", async () => {
  const p = phone(); await p.click("snooze", { url: "/rise", answer: "KEY" }); expect(p.fetched.mock.calls[0]).toMatchObject(["/api/public/rise", { body: '{"key":"KEY","do":"snooze"}' }]); expect(p.opened).toEqual([]); await p.click("", { url: "/rise?o=1", answer: "KEY" }); await p.click("", { url: "https://evil.test" }); expect(p.opened).toEqual(["/rise?o=1", "/"]);
  const q = phone(false); await q.click("snooze", { answer: "KEY" }); expect(q.shown[0]![1].body).toContain("Snooze did not work"); await q.click("dismiss", { answer: "KEY" }); expect(q.shown).toHaveLength(1);
});
