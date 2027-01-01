import { beforeEach, describe, expect, it } from "vitest";
import { q, q1 } from "@/lib/db";
import { change, choices, glance, reveal, type Tile } from "@/glance/glance";
import { change as career } from "@/career/store";
import { resetDb, seedOwner, seedWorkspace } from "../helpers";

const TZ = "Africa/Lagos", now = new Date(); let owner: string, a: string, b: string, mate: string;
const user = async (email: string, role: string, ws: string) => { const id = (await q1<{ id: string }>(`INSERT INTO users(email, password_hash, role) VALUES ($1,'x','member') RETURNING id`, [email]))!.id; await q(`INSERT INTO workspace_members(workspace_id, user_id, role) VALUES ($1,$2,$3)`, [ws, id, role]); return id; };
const paid = (ws: string, amount: number, o: { mode?: string; status?: string; refunded?: number; at?: Date } = {}) => q(`INSERT INTO payments(workspace_id, source, mode, reference, expected, amount, refunded, currency, status, receipt_token, paid_at) VALUES ($1,'cash',$2,gen_random_uuid()::text,$3,$3,$4,'NGN',$5,gen_random_uuid()::text,$6)`, [ws, o.mode ?? "manual", amount, o.refunded ?? 0, o.status ?? "confirmed", o.at ?? now]);
const add = async (o: object, who = owner) => (await change(who, "add", o as Record<string, unknown>)).tiles.at(-1)!, lines = async (t: Tile, who = owner) => (await reveal(who, t.id)).lines.join(" ");
beforeEach(async () => { await resetDb(); owner = await seedOwner(); a = await seedWorkspace(owner, "Ada Fashion", TZ); b = await seedWorkspace(owner, "Bola Foods", TZ); mate = await user("mate@x.test", "editor", a); });

describe("T36: the right page and record", () => {
  it("each of the six opens its own page, in the business and studio it was pinned to", async () => {
    await career(owner, TZ, "start", { goal: "work", role: "Tester" }, { now, get: async () => { throw new Error("no network"); } });
    for (const o of [{ kind: "morning" }, { kind: "business" }, { kind: "growth", source: "path" }, { kind: "radar", source: "market" }, { kind: "voice" }, { kind: "activity" }]) await change(owner, "add", { ...o, workspaceId: b, studio: "business" });
    await change(owner, "add", { kind: "growth", source: "career" }); await change(owner, "add", { kind: "radar", source: "career" }); const { tiles } = await glance(owner);
    expect(tiles.map((t) => t.href)).toEqual(["/rise", "/money?view=report", "/path", "/opportunities", "/rise?talk=1", "/approvals", "/career", "/career?view=jobs"]);
    expect(tiles.slice(0, 6).every((t) => t.workspaceId === b && t.scope === "Bola Foods, Business Studio")).toBe(true); expect(tiles[6]).toMatchObject({ workspaceId: null, scope: "Only you, Growth Studio" }); for (const t of tiles) expect((await reveal(owner, t.id)).lines.length, t.name).toBeGreaterThan(0);
  });
  it("counts confirmed money only, after refunds, per business", async () => {
    await paid(a, 500_000, { refunded: 100_000 }); await paid(a, 900_000, { mode: "test" }); await paid(a, 700_000, { status: "pending" }); await paid(a, 800_000, { at: new Date(now.getTime() - 8 * 864e5) }); await paid(b, 50_000);
    const x = await add({ kind: "business", workspaceId: a }), y = await add({ kind: "business", workspaceId: b }); expect(await lines(x)).toMatch(/₦4,000 from 1 confirmed payment in the last 7 days/); expect(await lines(y)).toMatch(/₦500 from 1/);
  });
  it("changes one tile without touching another, and keeps an order", async () => {
    await change(owner, "usual", { workspaceId: a, studio: "growth" }); await change(owner, "usual", { workspaceId: b }); let t = (await glance(owner)).tiles; expect(t.map((x) => x.kind)).toEqual(["morning", "activity", "growth", "voice"]); expect(t.every((x) => x.workspaceId === a)).toBe(true);
    await change(owner, "set", { id: t[1]!.id, size: "large", privacy: "shown" }); t = (await change(owner, "up", { id: t[1]!.id })).tiles; expect(t.map((x) => [x.kind, x.size, x.privacy])).toEqual([["activity", "large", "shown"], ["morning", "medium", "private"], ["growth", "medium", "private"], ["voice", "medium", "private"]]);
    await change(owner, "remove", { id: t[0]!.id }); expect((await glance(owner)).tiles).toHaveLength(3); for (let i = 0; i < 9; i++) await add({ kind: "voice", workspaceId: a }); await expect(add({ kind: "voice", workspaceId: a })).rejects.toThrow(/Twelve/);
  });
});
describe("T37 and T39: what it gives away", () => {
  it("sends no name or figure along until somebody taps, and never when hidden", async () => {
    await paid(a, 777_000); const t = await add({ kind: "business", workspaceId: a }); expect(t.detail).toBeNull(); expect(JSON.stringify(await glance(owner))).not.toMatch(/7,770/); await change(owner, "set", { id: t.id, privacy: "shown" }); expect(JSON.stringify(await glance(owner))).toMatch(/7,770/);
    await change(owner, "set", { id: t.id, privacy: "hidden" }); expect(JSON.stringify(await glance(owner))).not.toMatch(/7,770/); await expect(reveal(owner, t.id)).rejects.toThrow(/hidden/);
  });
  it("is one person's own, and ends with their place in the business", async () => {
    const t = await add({ kind: "activity", workspaceId: a }, mate); await expect(reveal(owner, t.id)).rejects.toThrow(/not found/i); await expect(change(owner, "set", { id: t.id, size: "small" })).rejects.toThrow(/not found/i); await expect(change(owner, "remove", { id: t.id })).rejects.toThrow(/not found/i); expect((await glance(owner)).tiles).toEqual([]);
    await expect(add({ kind: "business", workspaceId: b }, mate)).rejects.toThrow(/not found/i); expect((await choices(mate)).workspaces.map((w) => w.name)).toEqual(["Ada Fashion"]); await q(`UPDATE workspace_members SET role='staff' WHERE user_id=$1`, [mate]); expect((await glance(mate)).tiles).toEqual([]); await expect(reveal(mate, t.id)).rejects.toThrow(/not found/i);
    await q(`UPDATE workspace_members SET role='viewer' WHERE user_id=$1`, [mate]); expect((await glance(mate)).tiles).toHaveLength(1); await q(`DELETE FROM workspace_members WHERE user_id=$1`, [mate]); expect((await glance(mate)).tiles).toEqual([]);
  });
  it("a mission of another business cannot be pinned, and no operation approves, pays or publishes", async () => {
    await expect(add({ kind: "business", workspaceId: a, missionId: "00000000-0000-4000-8000-000000000000" })).rejects.toThrow(/not found/i); await expect(add({ kind: "voice", workspaceId: a, source: "career", missionId: null, extra: 1 })).rejects.toThrow(); for (const o of ["approve", "pay", "publish", "send"]) await expect(change(owner, o, {})).rejects.toThrow(/Unknown/);
    const n = `SELECT (SELECT count(*) FROM agent_approvals)+(SELECT count(*) FROM posts)+(SELECT count(*) FROM outbound_messages)+(SELECT count(*) FROM ai_usage) n`, before = await q1(n); await change(owner, "usual", { workspaceId: a }); await Promise.all((await glance(owner)).tiles.map((t) => reveal(owner, t.id))); expect(await q1(n)).toEqual(before);
  });
});
