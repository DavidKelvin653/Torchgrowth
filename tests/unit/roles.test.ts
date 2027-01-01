import fs from "node:fs";
import path from "node:path";
import { expect, it } from "vitest";
import { atLeast, INSTALLATION, needed, PERSONAL, RULES } from "@/lib/roles";

const ID = "11111111-1111-4111-8111-111111111111";
/** Every state-changing endpoint in the app, read from disk so new ones are covered automatically. */
function endpoints() {
  const out: { path: string; method: string; file: string }[] = [];
  const walk = (dir: string) => { for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const f = path.join(dir, e.name); if (e.isDirectory()) walk(f); else if (e.name === "route.ts") { const src = fs.readFileSync(f, "utf8"); if (!/authed|oauthStart/.test(src)) continue; for (const m of src.matchAll(/export const (POST|PUT|PATCH|DELETE)\b/g)) out.push({ path: "/" + path.relative("src/app", dir).replace(/\[[^\]]+\]/g, ID), method: m[1]!, file: f }); } } };
  walk("src/app/api");
  return out;
}
it("denies by default and keeps consequential actions away from editors and viewers", () => {
  expect(needed("/api/something/new", "POST")).toBe("manager");
  for (const [p, m, op] of [["posts/ID/approve", "POST"], ["posts/ID/publish-now", "POST"], ["posts/ID/schedule", "POST"], ["agents/approvals/ID", "POST"], ["proposals", "POST"], ["campaigns/ID/authorize", "POST"], ["campaigns/ID/autopublish", "POST"], ["connections/facebook/start", "POST"], ["connections/select", "POST"], ["connections/ID/disconnect", "POST"], ["crm/contacts/ID", "DELETE"], ["assets/ID", "DELETE"], ["agent-connect", "POST"], ["dna", "POST"], ["page-tests", "POST"],
    ["pages", "POST", "publish"], ["pages", "POST", "unpublish"], ["pages", "POST", undefined], ["messaging", "POST", "campaign.approve"], ["messaging", "POST", "inbox.reply"], ["messaging", "POST", "channel.setup"], ["messaging", "POST", "template.review"], ["messaging", "POST", "sequence.status"], ["commerce", "POST", "promotion.status"], ["commerce", "POST", "affiliate.decide"], ["builder", "POST", "create"], ["seo", "POST", "site.add"]] as [string, string, string?][])
    expect(needed(`/api/${p.replace("ID", ID)}`, m, op), `${p} ${op ?? ""}`).toBe("manager");
  for (const [p, m] of [["team", "POST"], [`team/${ID}`, "POST"], ["autonomy", "POST"], ["ai/budget", "PUT"], ["ai/providers", "POST"], [`ai/providers/${ID}`, "DELETE"], ["ai/limits", "POST"], ["ai/builtin", "PUT"], [`workspaces/${ID}`, "DELETE"]]) expect(needed(`/api/${p}`, m!), p).toBe("owner");
  expect(needed("/api/pages", "POST", "save")).toBe("editor");
  expect(atLeast("viewer", needed("/api/posts", "POST"))).toBe(false);
});
it("gives viewers no way to change brand data, and every rule matches a real endpoint", () => {
  const all = endpoints();
  expect(all.length).toBeGreaterThan(90);
  const open = all.filter((e) => ![...PERSONAL, ...INSTALLATION].some((r) => r.test(e.path)));
  expect(open.filter((e) => needed(e.path, e.method) === "viewer").map((e) => e.path)).toEqual(["/api/notifications/read", "/api/rise" /* their own alarm and notes; rise.test.ts holds that a mission needs an Editor */]);
  for (const r of [...RULES.map((x) => x.path), ...PERSONAL, ...INSTALLATION]) expect(all.some((e) => r.test(e.path)), String(r)).toBe(true);
});
