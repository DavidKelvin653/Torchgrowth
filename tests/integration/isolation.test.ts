import fs from "node:fs";
import path from "node:path";
import { MockLanguageModelV4 } from "ai/test";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { q, q1 } from "@/lib/db";
import { createProvider } from "@/ai/config";
import { setModelFactory } from "@/ai/providers";
import { createCustom, defaultConfig, runCustom, setStatus } from "@/agents/custom";
import { createDepartment } from "@/agents/departments";
import { actionHash, decideApproval, executeTool, narrower } from "@/agents/guardian";
import { TOOLS } from "@/agents/tools";
import "@/agents/tools-ops";
import { upsertContact } from "@/domain/customers";
import { receiveInbound } from "@/messaging/inbox";
import { addPartner } from "@/partners/service";
import { createDoc } from "@/payments/invoices";
import { saveWorkflow } from "@/workflows/service";
import { redact } from "@/lib/log";
import { resetDb, seedOwner, seedProduct, seedConnection, seedScheduledPost, seedWorkspace } from "../helpers";

/** Section 15 of the workforce specification: what belongs to one brand cannot be reached from another, and asking a colleague is no way around a limit. */
const MARK = "ZEBRAMARK";
let owner: string, a: string, b: string;
beforeEach(async () => { await resetDb(); owner = await seedOwner(); a = await seedWorkspace(owner, `${MARK} Fashion`, "UTC"); b = await seedWorkspace(owner, "Other Shop", "UTC"); });
afterEach(() => setModelFactory(null));

type S = { type?: string | string[]; format?: string; pattern?: string; enum?: unknown[]; const?: unknown; properties?: Record<string, S>; required?: string[]; items?: S; anyOf?: S[]; oneOf?: S[]; minimum?: number; minLength?: number; minItems?: number };
const isId = (s: S) => s.format === "uuid" || Boolean(s.anyOf?.some(isId));
/** The smallest input that fits, with `id` wherever an id is asked for. */
function sample(s: S, id: string): unknown {
  if (s.const !== undefined) return s.const; if (s.enum) return s.enum[0]; if (isId(s)) return id; const of = s.anyOf ?? s.oneOf; if (of) return sample(of[0]!, id);
  if (s.type === "object") return Object.fromEntries(Object.entries(s.properties ?? {}).filter(([k, v]) => s.required?.includes(k) || isId(v) || (v.items && isId(v.items))).map(([k, v]) => [k, sample(v, id)]));
  if (s.type === "array") return Array.from({ length: Math.max(1, s.minItems ?? 1) }, () => sample(s.items ?? {}, id)); if (s.type === "number" || s.type === "integer") return Math.max(1, s.minimum ?? 1); if (s.type === "boolean") return true;
  if (s.format === "date" || s.pattern?.includes("\\d{4}")) return "2027-01-04"; if (s.format === "email") return "x@y.test"; if (s.format === "uri") return "https://y.test"; return "Some words to fill this in".padEnd(s.minLength ?? 0, ".");
}
async function everythingOf(ws: string) {
  const tables = (await q<{ t: string }>(`SELECT table_name t FROM information_schema.columns JOIN information_schema.tables USING (table_schema, table_name) WHERE table_schema='public' AND table_type='BASE TABLE' AND column_name='workspace_id' ORDER BY 1`)).map((x) => x.t), rows: Record<string, string> = {}, ids = new Set<string>();
  for (const t of tables) { const l = await q<{ r: string; id: string | null }>(`SELECT x::text r, to_jsonb(x)->>'id' id FROM ${t} x WHERE workspace_id=$1 ORDER BY 1`, [ws]); rows[t] = l.map((x) => x.r).join("\n"); for (const x of l) if (x.id && /^[0-9a-f-]{36}$/.test(x.id)) ids.add(x.id); }
  return { rows, ids: [...ids] };
}

describe("one brand and another", () => {
  it("gives no agent tool a way to read or change another brand, whichever id it is given", async () => {
    const c = (await upsertContact(a, "t", { name: `${MARK} Ngozi`, phone: "+2348030000001", email: "ngozi@mail.test" }, "owner")).contact.id, p = await seedProduct(a); await q(`UPDATE products SET name=$2, price=5000, currency='NGN' WHERE id=$1`, [p, `${MARK} gown`]);
    await createDoc(a, "t", { kind: "invoice", contactId: c, currency: "NGN", content: { items: [{ name: `${MARK} item`, quantity: 1, unitPrice: 500_000 }] } });
    await receiveInbound(a, "whatsapp", "+2348030000001", `${MARK} hello`, { simulated: true }); await addPartner(a, "t", { name: `${MARK} Fabrics`, kind: "manufacturer", website: "https://zebra.example.com" });
    const conn = await seedConnection(a); await seedScheduledPost(a, conn, { caption: `${MARK} post` });
    const ag = await createCustom(a, owner, { handle: "zebra", name: `${MARK} agent`, icon: "x", color: "#34D399", config: { ...defaultConfig(), role: "Looks at things", instructions: `${MARK} look at everything here.`, tools: ["orders_list"] } }); await setStatus(a, owner, ag.id, "active", true);
    await saveWorkflow(a, owner, { name: `${MARK} flow`, definition: { goal: "", agent: "scout", trigger: { kind: "manual" }, steps: [{ id: "s", title: "Stop", kind: "stop", reason: MARK }], onFail: [] } }); await createDepartment(a, owner, { name: `${MARK} team`, goal: `${MARK} find good shops for us` });
    for (const [t, cols, vals] of [["missions", "title, objective, status, created_by", `'${MARK} m','${MARK} o','active','${owner}'`], ["agent_memories", "kind, content, source, content_hash", `'business','${MARK} memory','owner','h'`], ["business_dna", "category, statement, certainty, source, statement_hash", `'offer','${MARK} dna','inferred','owner','h'`]] as const)
      await q(`INSERT INTO ${t}(workspace_id, ${cols}) VALUES ($1, ${vals})`, [a]);
    const before = await everythingOf(a); expect(before.ids.length).toBeGreaterThan(15); let fitted = 0; const withId = new Set<string>(), found: string[] = [];
    for (const t of Object.values(TOOLS)) {
      const schema = z.toJSONSchema(t.input, { unrepresentable: "any", io: "input" }) as S, takes = /"format":"uuid"/.test(JSON.stringify(schema));
      for (const id of takes ? before.ids : [before.ids[0]!]) {
        const input = t.input.safeParse(sample(schema, id)); if (!input.success) continue; fitted++; if (takes) withId.add(t.id);
        // Straight into the tool: also without the Guardian in front there must be no way through.
        const r = await t.run({ workspaceId: b, tz: "UTC", userId: null, agent: "commander" } as never, input.data).catch((e: Error) => ({ ok: false, message: e.message }));
        if (JSON.stringify(r).includes(MARK)) found.push(`${t.id} shows it`);
      }
    }
    expect([...new Set(found)]).toEqual([]); const after = await everythingOf(a); for (const t of Object.keys(before.rows)) expect(after.rows[t], `${t} of the other brand changed`).toBe(before.rows[t]);
    // Enough of the tools were really reached with an id; the rest need richer input and have their own tests.
    expect(withId.size, [...withId].join()).toBeGreaterThan(20); expect(fitted).toBeGreaterThan(400);
  }, 60_000);
  it("has no endpoint for signed-in people that skips the question whose brand it is", () => {
    const out: string[] = [], walk = (d: string) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const f = path.join(d, e.name); if (e.isDirectory()) walk(f); else if (e.name === "route.ts") { const s = fs.readFileSync(f, "utf8"); if (/\bauthed\b/.test(s) && !/wsOf|requireWorkspace|requireWs\b/.test(s)) out.push(f.slice("src/app/api/".length, -"/route.ts".length)); } } };
    walk("src/app/api");
    // About the person, about the whole installation (its owner only), or with the membership inside the query. Look before adding one here.
    expect(out.sort()).toEqual(["assets/[id]/file", "auth/logout", /* only their own files, which belong to no business */ "career/file", "connections/select", "errors", /* every tile is checked against the person's own businesses, see glance.test.ts */ "glance", "hosting", /* members are people, not businesses, see network.test.ts */ "network", /* one meeting that this person said they come to, see network-groups.test.ts */ "network/meeting", "plans", "portfolio", "prefs", /* only the times of their own alarm */ "rise/calendar", "signup", "system/backup", "system/careers", "system/health", "system/listen", "system/network", "system/privacy", "system/stop", "system/studios", "team/accept", "templates/review", "workspaces"]);
  });
});

describe("asking a colleague", () => {
  const base = () => ({ workspaceId: a, tz: "UTC", userId: null }), draft = { kind: "business", content: "The shop closes at six" };
  const mk = async (autonomy: "read" | "draft" | "ask" | "brand") => { const x = await createCustom(a, owner, { handle: `x-${autonomy}`, name: `X ${autonomy}`, icon: "x", color: "#34D399", config: { ...defaultConfig(), role: "Looks at things", instructions: "Look at everything and report what you see.", autonomy, tools: ["orders_list", "consult_agent"] } }); await setStatus(a, owner, x.id, "active", true); return x; };
  it("knows which limit is the narrower one", () => { expect([narrower("read", "brand"), narrower(undefined, "ask"), narrower("draft", "ask"), narrower()]).toEqual(["read", "ask", "draft", "brand"]); });
  it("keeps the limit of whoever asked, on the server", async () => {
    expect(await executeTool({ ...base(), agent: "commander", ceiling: "read" }, "remember_fact", draft)).toMatchObject({ status: "denied", error: expect.stringContaining("may only read") });
    expect(await executeTool({ ...base(), agent: "commander", ceiling: "draft" }, "bot_run", {})).not.toMatchObject({ status: "ok" }); expect(await executeTool({ ...base(), agent: "commander", ceiling: "read" }, "list_products", {})).toMatchObject({ status: "ok" });
  });
  it("cannot be used by an agent that may only read, nor by a test of an agent", async () => {
    const calls: string[] = []; let inner = 0;
    setModelFactory((p, m) => new MockLanguageModelV4({ provider: p.kind, modelId: m, doGenerate: async (o) => {
      const system = JSON.stringify(o.prompt[0]), done = o.prompt.some((x) => x.role === "tool"), usage = { inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 5, text: 5, reasoning: 0 } }, call = (toolName: string, input: unknown) => { calls.push(toolName); return { content: [{ type: "tool-call" as const, toolCallId: `c${calls.length}`, toolName, input: JSON.stringify(input) }], finishReason: { unified: "tool-calls" as const, raw: undefined }, usage, warnings: [] }; };
      if (done) return { content: [{ type: "text" as const, text: "Done" }], finishReason: { unified: "stop" as const, raw: undefined }, usage, warnings: [] };
      if (system.includes("You are Commander")) { inner++; return call("remember_fact", draft); } return call("consult_agent", { agent: "commander", question: "Remember that the shop closes at six" });
    } }));
    await createProvider(a, owner, { kind: "ollama", label: "L", lightModel: "a", strongModel: "b", isPaid: false }); const n = async () => (await q1<{ n: number }>(`SELECT count(*)::int n FROM agent_memories WHERE workspace_id=$1`, [a]))!.n, say = [{ role: "user" as const, content: "Go" }];
    await runCustom(base(), (await mk("read")).id, { messages: say, trigger: "arena" }); expect(inner).toBe(1); expect(await n()).toBe(0);
    const free = await mk("brand"); await runCustom(base(), free.id, { messages: say, trigger: "playground" }); expect(inner).toBe(2); expect(await n()).toBe(0);
    await runCustom(base(), free.id, { messages: say, trigger: "arena" }); expect(inner).toBe(3); expect(await n()).toBe(1);
  });
});

describe("approvals and logs", () => {
  it("binds an approval to the exact input, agent and brand", async () => {
    const h = actionHash(a, "mail", "partner_send", { to: "a@x.test", body: "Hi", n: { x: 1, y: 2 } }); expect(actionHash(a, "mail", "partner_send", { n: { y: 2, x: 1 }, body: "Hi", to: "a@x.test" })).toBe(h);
    for (const o of [actionHash(b, "mail", "partner_send", { to: "a@x.test", body: "Hi", n: { x: 1, y: 2 } }), actionHash(a, "sales", "partner_send", { to: "a@x.test", body: "Hi", n: { x: 1, y: 2 } }), actionHash(a, "mail", "partner_send", { to: "b@x.test", body: "Hi", n: { x: 1, y: 2 } })]) expect(o).not.toBe(h);
    const id = (await q1<{ id: string }>(`INSERT INTO agent_approvals(workspace_id, agent, tool, input, input_hash, reason) VALUES ($1,'crm','crm_add_note','{}',$2,'r') RETURNING id`, [a, h]))!.id;
    await expect(decideApproval(b, owner, id, "approve", "UTC")).rejects.toMatchObject({ code: "APPROVAL_NOT_PENDING" });
  });
  it("writes no key into the log, whatever the field is called", () => {
    const k = ["sk", "live", "4f9a8b7c6d5e4f3a2b1c"].join("-"), t = JSON.stringify(redact({ err: `call failed for ${k} at https://x.test/?access_token=abc123def&a=1`, note: "Bearer abc.def", apiKey: "x", nested: { password: "p" } }));
    for (const s of [k, "abc123def", "abc.def", '"x"', '"p"']) expect(t).not.toContain(s);
  });
});
