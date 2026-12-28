import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import { q, q1 } from "@/lib/db";
import { INSTALLATION, needed } from "@/lib/roles";
import { executeTool } from "@/agents/guardian";
import "@/agents/tools-ops";
import { answer, ask, closeQuestion, desk, deskNumbers, getSupport, myQuestions, pageName, saveSupport, solved, supportTick, whatsappLink, writeMore } from "@/domain/support";
import { worksAfterPlan } from "@/domain/plans";
import { resetDb, seedOwner, seedWorkspace } from "../helpers";

let owner: string, home: string, ws: string, kemi: string;
const person = async (email: string) => (await q1<{ id: string }>(`INSERT INTO users(email, password_hash, role) VALUES ($1,'x','member') RETURNING id`, [email]))!.id;
const hours = { whatsapp: "0803 111 2222", days: [1, 2, 3, 4, 5, 6, 7], opens: "00:00", closes: "23:59", replyHours: 4 };
const send = async (body = "How do I add my price list?", page: string | null = "/money/7f?customer=0803") => { const id = randomUUID(); await ask(ws, kemi, { id, body, page }); return id; };
const notices = async (w: string) => (await q<{ message: string }>(`SELECT message FROM notifications WHERE workspace_id=$1 AND kind='support' ORDER BY created_at`, [w])).map((n) => n.message);
beforeEach(async () => { await resetDb(); owner = await seedOwner(); home = await seedWorkspace(owner, "Torch home", "Africa/Lagos"); kemi = await person("kemi@x.test"); ws = await seedWorkspace(kemi, "Kemi Styles", "Africa/Lagos"); });

describe("the support contact", () => {
  it("promises nothing until it is saved, and is only for the owner of the installation", async () => {
    expect(await getSupport()).toBeNull(); expect(whatsappLink(null, "Kemi Styles")).toBeNull(); expect(INSTALLATION.some((r) => r.test("/api/help/desk"))).toBe(true); expect(needed("/api/help", "POST")).toBe("staff");
    await saveSupport(owner, "Africa/Lagos", hours); expect(await getSupport()).toMatchObject({ whatsapp: "+2348031112222", replyHours: 4 });
    expect(decodeURIComponent(whatsappLink(await getSupport(), "Kemi Styles", "Money")!)).toBe("https://wa.me/2348031112222?text=Hello, I need help with Torch Growth.\nBusiness: Kemi Styles\nPage: Money\n");
    for (const bad of [{ whatsapp: "12" }, { opens: "18:00", closes: "09:00" }, { days: [] }, { replyHours: 0 }, { opens: "25:00" }]) await expect(saveSupport(owner, "UTC", { ...hours, ...bad })).rejects.toThrow();
    await saveSupport(owner, "UTC", { ...hours, whatsapp: "" }); expect(whatsappLink(await getSupport())).toBeNull(); expect(JSON.stringify(await q(`SELECT metadata FROM audit_events`))).not.toContain("803111");
  });
});
describe("a question", () => {
  it("goes to support once, with the page name but never the rest of the address", async () => {
    const id = randomUUID(), b = { id, body: "My invoice does not open", page: "/money/7f?customer=0803" }; await Promise.all([ask(ws, kemi, b), ask(ws, kemi, b)]);
    const l = await desk(); expect(l).toHaveLength(1); expect(l[0]).toMatchObject({ business: "Kemi Styles", email: "kemi@x.test", page: "Money", status: "open", due_at: null, late: false }); expect(l[0]!.messages).toHaveLength(1); expect(JSON.stringify(l)).not.toContain("0803");
    expect(await notices(home)).toEqual(["A business asked for help. Open Help, Questions."]); expect(await notices(ws)).toEqual([]); expect([pageName("/crm/a/b"), pageName("/evil"), pageName("https://x/money"), pageName(null), pageName("/")]).toEqual(["Customers", null, null, null, "Boardroom"]);
  });
  it("is answered in Torch, and the notice does not say what it was about", async () => {
    await saveSupport(owner, "Africa/Lagos", hours); const id = await send(), key = randomUUID(), a = { key, id, body: "Open Bring in lists." }; await Promise.all([answer(owner, a), answer(owner, a)]);
    const [m] = await myQuestions(ws, kemi); expect(m).toMatchObject({ status: "answered" }); expect(m!.messages.map((x) => [x.from_support, x.body])).toEqual([[false, "How do I add my price list?"], [true, "Open Bring in lists."]]);
    expect(await notices(ws)).toEqual(["Support answered a question. The person who asked finds it under Help."]); expect(await deskNumbers()).toEqual({ promised: 1, kept: 1 });
    await writeMore(ws, kemi, { key: randomUUID(), id, body: "Thank you, and photos?" }); expect((await desk())[0]).toMatchObject({ status: "open" }); await answer(owner, { key: randomUUID(), id, body: "Also." }); await solved(ws, kemi, id); expect((await myQuestions(ws, kemi))[0]!.status).toBe("closed");
  });
  it("is seen by the person who asked and by support, nobody else", async () => {
    const id = await send(), tunde = await person("tunde@x.test"), other = await seedWorkspace(tunde, "Tunde", "UTC"); await q(`INSERT INTO workspace_members(workspace_id, user_id, role) VALUES ($1,$2,'manager')`, [ws, tunde]);
    expect(await myQuestions(ws, tunde)).toEqual([]); expect(await myQuestions(other, kemi)).toEqual([]);
    for (const [w, u] of [[ws, tunde], [other, kemi]] as const) { await expect(writeMore(w, u, { key: randomUUID(), id, body: "Let me see" })).rejects.toMatchObject({ status: 404 }); await expect(solved(w, u, id)).rejects.toMatchObject({ status: 404 }); }
  });
  it("keeps the first promise when someone writes again, and warns once before it is broken", async () => {
    await saveSupport(owner, "Africa/Lagos", hours); const id = await send(), due = (await desk())[0]!.due_at!; expect(+due).toBeGreaterThan(Date.now()); await writeMore(ws, kemi, { key: randomUUID(), id, body: "Are you there?" }); expect((await desk())[0]!.due_at).toEqual(due); expect(await supportTick()).toBe(0);
    await q(`UPDATE support_questions SET due_at=now() - interval '1 minute'`); expect((await Promise.all([supportTick(), supportTick()])).reduce((a, b) => a + b)).toBe(1); expect((await desk())[0]!.late).toBe(true); expect((await notices(home)).at(-1)).toBe("1 question needs an answer within the hour. Open Help, Questions.");
    await answer(owner, { key: randomUUID(), id, body: "Sorry, here it is." }); expect(await deskNumbers()).toEqual({ promised: 1, kept: 0 }); await closeQuestion(owner, id); expect((await desk())[0]!.status).toBe("closed");
  });
  it("still works after the plan ended, like everything that records money", () => {
    for (const [p, op] of [["/api/help", "ask"], ["/api/payments", "bill.pay"], ["/api/payroll", "paid"], ["/api/commission", "paid"]] as const) expect(worksAfterPlan(p, "POST", op), p).toBe(true); expect(worksAfterPlan("/api/payroll", "POST", "staff.save")).toBe(false); expect(worksAfterPlan("/api/payments", "POST", "bill.add")).toBe(false);
  });
  it("can be put to an agent, who gives the steps of the guide", async () => {
    const r = JSON.stringify(await executeTool({ workspaceId: ws, tz: "UTC", userId: kemi, agent: "commander" }, "help_guide", { question: "how do I send an invoice" })); expect(r).toContain("New invoice"); expect(r).toContain("/help?a=invoice"); expect(r).not.toContain("**");
  });
});
