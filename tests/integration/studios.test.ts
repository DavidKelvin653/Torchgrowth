import fs from "node:fs";
import path from "node:path";
import { beforeEach, expect, it, vi } from "vitest";
import { searchMentions } from "@/agents/mentions";
import "@/agents/tools-ops";
import { q, q1 } from "@/lib/db";
import { INSTALLATION } from "@/lib/roles";
import { currentStudio, keepStudio, switchStudios } from "@/domain/studios";
import { resetDb, seedOwner, seedWorkspace } from "../helpers";

const jar = new Map<string, string>();
vi.mock("next/headers", () => ({ cookies: async () => ({ get: (k: string) => (jar.has(k) ? { value: jar.get(k) } : undefined), set: (k: string, v: string) => void jar.set(k, v) }), headers: async () => new Headers() }));
let owner: string, ws: string;
beforeEach(async () => { await resetDb(); await q(`DELETE FROM system_settings WHERE key='studios'`); jar.clear(); owner = await seedOwner(); ws = await seedWorkspace(owner, "Ada Fashion"); });

it("is off at first, asks once it is on, keeps a choice for this visit and another for next time", async () => {
  expect(await currentStudio(owner)).toEqual({ on: false, studio: null }); await keepStudio("growth"); expect(await currentStudio(owner)).toEqual({ on: false, studio: null });
  await switchStudios(true); expect(await currentStudio(owner)).toEqual({ on: true, studio: "growth" });
  jar.clear(); expect(await currentStudio(owner)).toEqual({ on: true, studio: null }); jar.set("tg_studio", "admin"); expect((await currentStudio(owner)).studio).toBeNull();
  await q(`INSERT INTO user_prefs(user_id, studio) VALUES ($1,'business')`, [owner]); expect((await currentStudio(owner)).studio).toBe("business"); await expect(q(`UPDATE user_prefs SET studio='admin'`)).rejects.toThrow();
  await switchStudios(false); expect(await currentStudio(owner)).toEqual({ on: false, studio: null }); // and the choice is still there when it comes back
  expect((await q1<{ studio: string }>(`SELECT studio FROM user_prefs WHERE user_id=$1`, [owner]))!.studio).toBe("business");
});
it("never decides who may do what: rights and mentions do not know the studio", async () => {
  // Only menus, the pages that exist only in a studio, the first screen and the two settings may read it.
  const uses: string[] = [], walk = (d: string) => { for (const f of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, f.name); if (f.isDirectory()) walk(p); else if (/\.tsx?$/.test(f.name) && /(lib|domain)\/studios"|tg_studio/.test(fs.readFileSync(p, "utf8"))) uses.push(p); } };
  walk("src"); expect([...uses].sort()).toEqual(["src/app/(app)/_arena/arena.tsx", "src/app/(app)/layout.tsx", "src/app/(app)/countdown/page.tsx", "src/app/(app)/joint/page.tsx", "src/app/(app)/more/page.tsx", "src/app/(app)/page.tsx", "src/app/(app)/path/page.tsx", "src/app/api/joint/route.ts", "src/app/api/path/route.ts", "src/app/(app)/briefing/page.tsx", "src/app/(app)/rise/page.tsx", "src/app/api/rise/route.ts", "src/app/api/rise/calendar/route.ts", "src/app/(app)/career/page.tsx", "src/app/api/career/route.ts", "src/app/api/career/business/route.ts", "src/rise/routine.ts", "src/app/(app)/network/page.tsx", "src/app/api/network/route.ts", "src/app/api/network/meeting/route.ts", "src/app/(app)/glance/page.tsx", "src/app/api/glance/route.ts", "src/glance/glance.ts", "src/app/(app)/settings/page.tsx", "src/app/api/auth/logout/route.ts", "src/app/api/prefs/route.ts", "src/app/api/system/studios/route.ts", "src/components/client.tsx", "src/components/nav.tsx", "src/components/studio.tsx", "src/domain/studios.ts"].sort());
  expect(INSTALLATION.some((r) => r.test("/api/system/studios"))).toBe(true); // the owner of the installation only
  await switchStudios(true); const ask = async (s: "growth" | "business") => { await keepStudio(s); return (await searchMentions({ workspaceId: ws, userId: owner }, "sales")).map((m) => `${m.type}:${m.id}:${m.available}`); };
  const a = await ask("growth"); expect(a.length).toBeGreaterThan(0); expect(await ask("business")).toEqual(a);
});
