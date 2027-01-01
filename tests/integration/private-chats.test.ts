import fs from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { q, q1 } from "@/lib/db";
import { needed } from "@/lib/roles";
import { requireWorkspace } from "@/lib/workspace";
import { portfolio } from "@/domain/brands";
import { assertMyMedia, giveBack, myChat, myReply, myStatus, myThreads } from "@/domain/mine";
import { setThreadStatus, receiveInbound } from "@/messaging/inbox";
import { createDoc } from "@/payments/invoices";
import { sendDoc } from "@/payments/reminders";
import { resetDb, seedOwner, seedWorkspace } from "../helpers";

let owner: string, ws: string, kemi: string, tunde: string, a: { threadId: string; contactId: string }, b: { threadId: string; contactId: string };
const member = async (email: string, role: string, w = ws) => { const u = (await q1<{ id: string }>(`INSERT INTO users(email, password_hash, role) VALUES ($1,'x','member') RETURNING id`, [email]))!.id; await q(`INSERT INTO workspace_members(workspace_id, user_id, role) VALUES ($1,$2,$3)`, [w, u, role]); return u; };
beforeEach(async () => {
  await resetDb(); owner = await seedOwner(); ws = await seedWorkspace(owner, "Ada Fashion", "Africa/Lagos");
  kemi = await member("kemi@x.test", "staff"); tunde = await member("tunde@x.test", "staff");
  a = await receiveInbound(ws, "whatsapp", "+2348030000001", "Is my gown ready?", { simulated: true, name: "Bola" }); b = await receiveInbound(ws, "whatsapp", "+2348030000002", "Secret question", { simulated: true, name: "Chi" });
  await setThreadStatus(ws, a.threadId, "open", `user:${kemi}`); await setThreadStatus(ws, b.threadId, "open", `user:${tunde}`);
});

describe("the Own customers role", () => {
  it("is refused by the one function every page and route gets its brand from", async () => {
    await expect(requireWorkspace(kemi, ws)).rejects.toMatchObject({ status: 403 }); expect((await requireWorkspace(kemi, ws, undefined, true)).role).toBe("staff"); expect((await requireWorkspace(owner, ws)).role).toBe("owner");
    for (const p of ["/api/messaging", "/api/crm/contacts", "/api/orders", "/api/payments", "/api/arena/conversations", "/api/notifications/read", "/api/anything-new"]) expect(needed(p, "POST"), p).not.toBe("staff");
    expect((await portfolio(kemi)).brands).toHaveLength(0);
  });
  it("only routes on this list open the door to it", () => {
    const open: string[] = [], walk = (d: string) => { for (const f of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, f.name); if (f.isDirectory()) walk(p); else if (/\.tsx?$/.test(f.name) && /undefined, true\)|staff: true/.test(fs.readFileSync(p, "utf8"))) open.push(p); } }; walk("src/app");
    expect(open.sort()).toEqual(["src/app/(app)/help/page.tsx", "src/app/(app)/layout.tsx", "src/app/(app)/mine/page.tsx", "src/app/api/help/route.ts", "src/app/api/messaging/media/[id]/route.ts", "src/app/api/mine/route.ts", "src/app/api/workspaces/select/route.ts"]);
    // Membership read in any other way would go around the door. Each of these leaves the role out, only counts people, or only asks whether someone is still the owner.
    const direct: string[] = [], scan = (d: string) => { for (const f of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, f.name); if (f.isDirectory()) scan(p); else if (/\.tsx?$/.test(f.name) && /(FROM|JOIN) workspace_members/.test(fs.readFileSync(p, "utf8"))) direct.push(p); } }; scan("src");
    for (const p of direct) expect(["src/agents/mentions.ts", "src/ai/config.ts", "src/app/(app)/ai/page.tsx", "src/app/(app)/messaging/page.tsx", "src/app/api/assets/[id]/file/route.ts", "src/joint/joint.ts", "src/domain/birthday-switch.ts", "src/domain/brands.ts", "src/domain/connections.ts", "src/domain/export-all.ts", "src/domain/plan-limits.ts", "src/domain/team.ts", "src/lib/api.ts", "src/lib/workspace.ts", "src/market/service.ts", "src/messaging/auto-reply.ts", "src/messaging/inbox.ts", "src/rise/routine.ts"], p).toContain(p);
  });
  it("shows only chats given to this person, and gives the same answer for others' and for made-up ones", async () => {
    expect((await myThreads(ws, kemi)).map((t) => t.name)).toEqual(["Bola"]); expect((await myChat(ws, kemi, a.threadId)).messages[0]!.body).toBe("Is my gown ready?");
    for (const id of [b.threadId, "00000000-0000-4000-8000-000000000000"]) for (const go of [() => myChat(ws, kemi, id), () => myReply(ws, kemi, id, "hi"), () => myStatus(ws, kemi, id, "closed"), () => giveBack(ws, kemi, id, "please")]) await expect(go()).rejects.toMatchObject({ status: 404, message: "Conversation not found" });
    expect(await q(`SELECT 1 FROM outbound_messages`)).toHaveLength(0);
    const other = await seedWorkspace(owner, "Other brand"); await expect(myChat(other, kemi, a.threadId)).rejects.toMatchObject({ status: 404 });
  });
  it("shows sent invoices of that customer only, without drafts", async () => {
    const make = async (contactId: string, send: boolean) => { const { id } = await createDoc(ws, "t", { kind: "invoice", contactId, currency: "NGN", content: { items: [{ name: "Gown", quantity: 1, unitPrice: 100_00 }] } }); if (send) await sendDoc(ws, owner, id, false); };
    await make(a.contactId, true); await make(a.contactId, false); await make(b.contactId, true); expect((await myChat(ws, kemi, a.threadId)).invoices.map((i) => i.number)).toEqual(["INV-0001"]);
  });
  it("loses the chat, and its files, the moment it is taken away or given back", async () => {
    const m = (await q1<{ id: string }>(`SELECT id FROM inbox_messages WHERE thread_id=$1`, [a.threadId]))!.id; await assertMyMedia(ws, kemi, m); await expect(assertMyMedia(ws, tunde, m)).rejects.toThrow(/not found/);
    await giveBack(ws, kemi, a.threadId, "She wants a discount"); await expect(myChat(ws, kemi, a.threadId)).rejects.toThrow(/not found/); await expect(assertMyMedia(ws, kemi, m)).rejects.toThrow(/not found/);
    await setThreadStatus(ws, b.threadId, "open", "owner"); expect(await myThreads(ws, tunde)).toEqual([]);
  });
});
