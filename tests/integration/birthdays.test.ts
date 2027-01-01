import { DateTime } from "luxon";
import { beforeEach, describe, expect, it } from "vitest";
import { q, q1 } from "@/lib/db";
import { decideApproval, executeTool, listApprovals } from "@/agents/guardian";
import { eraseContact, exportContact, recordConsent, segmentContacts, setBirthday, upsertContact } from "@/domain/customers";
import { importPeople } from "@/domain/setup";
import { channelAction, setupChannel } from "@/messaging/core";
import { greetingOf, MOST, setBirthdaySwitch, standingYes } from "@/domain/birthday-switch";
import { gapsOf } from "@/workflows/honest";
import type { DefinitionT, TriggerT } from "@/workflows/definition";
import { advance } from "@/workflows/run";
import { nextTime, saveWorkflow, setWorkflowStatus, tryOut, workflowTick } from "@/workflows/service";
import { STARTERS } from "@/workflows/starters";
import "@/agents/tools-ops";
import { resetDb, seedOwner, seedWorkspace } from "../helpers";

// Made-up customers. The mail channel is the simulated one: nothing leaves.
const TZ = "Africa/Lagos", today = DateTime.now().setZone(TZ).toFormat("MM-dd"), other = today === "06-15" ? "06-16" : "06-15";
let owner: string, ws: string;
const person = async (name: string, birthday: string | null, agreed = true) => { const { contact } = await upsertContact(ws, "t", { name, email: `${name.toLowerCase()}@x.test`, birthday }, "owner"); if (agreed) await recordConsent(ws, `user:${owner}`, contact.id, { channel: "email", purpose: "marketing", status: "granted", source: "form", evidence: "Ticked the box in the shop" }); return contact.id; };
const names = async (r: object) => (await segmentContacts(ws, r)).map((c) => c.name).sort();
beforeEach(async () => {
  await resetDb(); owner = await seedOwner(); ws = await seedWorkspace(owner); await q(`UPDATE workspaces SET timezone=$2 WHERE id=$1`, [ws, TZ]);
  await setupChannel(ws, owner, { channel: "email", displayName: "Ada", fromEmail: "hi@ada.example", postalAddress: "12 Marina Road, Lagos" }); await channelAction(ws, owner, "email", "verify"); await channelAction(ws, owner, "email", "ready");
});

describe("a birthday", () => {
  it("is a day and a month, can be changed and taken out, and goes with the person", async () => {
    await expect(upsertContact(ws, "t", { email: "a@x.test", birthday: "1990-05-03" }, "owner")).rejects.toThrow(); await expect(upsertContact(ws, "t", { email: "a@x.test", birthday: "02-30" }, "owner")).rejects.toThrow();
    const id = await person("Ada", "05-03"); await setBirthday(ws, "t", id, "06-04"); expect((await exportContact(ws, id)).contact.birthday).toBe("06-04"); await setBirthday(ws, "t", id, null); expect((await exportContact(ws, id)).contact.birthday).toBeNull();
    await expect(setBirthday(await seedWorkspace(owner, "Rival"), "t", id, "01-01")).rejects.toThrow(); await setBirthday(ws, "t", id, "07-05"); await eraseContact(ws, `user:${owner}`, id); expect(JSON.stringify(await q(`SELECT * FROM audit_events`))).not.toContain("07-05");
  });
  it("is filled in by a list only where it is missing", async () => {
    await person("Ada", "05-03"); await person("Bisi", null);
    expect(await importPeople(ws, "t", { people: [{ name: "Other", phone: null, email: "ada@x.test", birthday: "01-01" }, { name: "Other", phone: null, email: "bisi@x.test", birthday: "02-02" }, { name: "Chi", phone: null, email: "chi@x.test", birthday: "03-03" }] })).toEqual({ added: 1, already: 2, birthdays: 1 });
    expect(await q(`SELECT name, birthday FROM contacts ORDER BY name`)).toEqual([{ name: "Ada", birthday: "05-03" }, { name: "Bisi", birthday: "02-02" }, { name: "Chi", birthday: "03-03" }]);
  });
  it("picks the people of the day on the brand's own clock, and 29 February on the 28th only in other years", async () => {
    await person("Ada", today); await person("Bisi", other); await person("Leap", "02-29"); await person("None", null); expect(await names({ birthdayOn: other })).toEqual(["Bisi"]); expect(await names({ birthdayOn: "02-29" })).toEqual(["Leap"]);
    expect(await names({ birthdayOn: "02-28" })).toEqual(DateTime.now().setZone(TZ).isInLeapYear ? [] : ["Leap"]); if (!/^02-2[89]$/.test(today)) expect(await names({ birthdayOn: "today" })).toEqual(["Ada"]);
    await expect(segmentContacts(ws, { birthdayOn: "01-01' OR true --" })).rejects.toThrow();
  });
});

describe("birthday greetings", () => {
  const starter = STARTERS.find((s) => s.id === "birthday")!, on = async () => { const w = await saveWorkflow(ws, owner, { name: starter.name, definition: starter.definition }), t = await tryOut(ws, owner, w.id, "t"); await advance(t.runId); await setWorkflowStatus(ws, owner, TZ, w.id, "active"); return w.id; };
  const morning = async () => { await q(`UPDATE workflows SET next_run_at=now() - interval '1 minute'`); await workflowTick(); const r = (await q1<{ id: string }>(`SELECT id FROM workflow_runs WHERE NOT dry ORDER BY created_at DESC LIMIT 1`))!.id; await advance(r); return (await q1<{ status: string }>(`SELECT status FROM workflow_runs WHERE id=$1`, [r]))!.status; };
  it("ask nobody on a day without birthdays, or when the person never agreed", async () => {
    await person("Bisi", other); await person("Quiet", today, false); await on(); expect(await morning()).toBe("done"); expect(await listApprovals(ws)).toEqual([]); expect(await q(`SELECT 1 FROM message_campaigns`)).toEqual([]); expect(await q(`SELECT 1 FROM ai_usage`)).toEqual([]);
  });
  it("wait for one yes that names the day, and reach the same people when the yes comes the next day", async () => {
    await person("Ada", today); await person("Bisi", other); await on(); expect(await morning()).toBe("waiting"); const a = (await listApprovals(ws))[0]!; expect((a.input as { rules: unknown }).rules).toEqual({ birthdayOn: today }); expect(await q(`SELECT 1 FROM message_campaigns`)).toEqual([]);
    const left = (await q1<{ h: number }>(`SELECT extract(epoch FROM expires_at - now())::int / 3600 h FROM agent_approvals`))!.h; expect(left).toBeGreaterThan(30); expect(left).toBeLessThanOrEqual(36);
    await decideApproval(ws, owner, a.id, "approve", TZ); expect(await q(`SELECT s.rules FROM message_campaigns c JOIN segments s ON s.id=c.segment_id`)).toEqual([{ rules: { birthdayOn: today } }]);
  });
  it("never go out by an agent alone", async () => { await person("Ada", today); expect((await executeTool({ workspaceId: ws, tz: TZ, userId: null, agent: "mail" }, "mail_send_group", (starter.definition.steps[0] as { input: unknown }).input)).status).toBe("needs_approval"); });
  it("are planned honestly", () => {
    const asked = "Send birthday greetings to my customers every morning"; expect(gapsOf(starter.definition, asked)).toEqual([]);
    const bad = { ...starter.definition, trigger: { kind: "schedule", time: "09:00", days: [1] }, steps: [{ ...starter.definition.steps[0]!, input: { name: "x", rules: {}, subject: "x", body: "x" } }] } as unknown as DefinitionT; expect(gapsOf(bad, asked).join()).toMatch(/birthdayOn.*every day/s);
    expect(gapsOf({ ...starter.definition, trigger: { kind: "date", time: "09:00", on: "03-20" } }, "Send a message at Eid").join()).toMatch(/another day every year/);
  });
});

describe("the switch for greetings without asking", () => {
  const starter = STARTERS.find((s) => s.id === "birthday")!, g = greetingOf(starter.definition) as { hash: string; body: string }, input = (starter.definition.steps[0] as { input: Record<string, unknown> }).input;
  // A time zone where it is about noon now, so the hours of the switch do not depend on when the tests run.
  const off = 12 - new Date().getUTCHours(), noon = off === 0 ? "Etc/GMT" : `Etc/GMT${off > 0 ? "-" : "+"}${Math.abs(off)}`, day = DateTime.now().setZone(noon).toFormat("MM-dd"), bossOf = () => ({ id: ws, role: "owner" });
  let w: string; const sent = () => q(`SELECT 1 FROM message_campaigns`);
  const start = async () => { await q(`UPDATE workflows SET next_run_at=now() - interval '1 minute'`); await workflowTick(); const r = (await q1<{ id: string }>(`SELECT id FROM workflow_runs WHERE NOT dry ORDER BY created_at DESC LIMIT 1`))!.id; await advance(r); return (await q1<{ status: string }>(`SELECT status FROM workflow_runs WHERE id=$1`, [r]))!.status; };
  const ctx = (more = {}) => ({ workspaceId: ws, tz: noon, userId: null, agent: "mail", workflowId: w, ...more }), yes = (more = {}, i: unknown = input, at = new Date()) => standingYes(ctx(more), "mail_send_group", i, at);
  beforeEach(async () => { await q(`UPDATE workspaces SET timezone=$2 WHERE id=$1`, [ws, noon]); await person("Ada", day); w = (await saveWorkflow(ws, owner, { name: "Greet", definition: starter.definition })).id; const t = await tryOut(ws, owner, w, "t"); await advance(t.runId); await setWorkflowStatus(ws, owner, noon, w, "active"); });
  it("is off at first, then sends once a day in the same words, and never uses AI", async () => {
    expect(await yes()).toBeNull(); await setBirthdaySwitch(bossOf(), owner, w, true, g.hash); expect(await start()).toBe("done"); expect(await sent()).toHaveLength(1); expect(await listApprovals(ws)).toEqual([]);
    expect(await q(`SELECT t.body, s.rules, c.channel FROM message_campaigns c JOIN message_templates t ON t.id=c.template_id JOIN segments s ON s.id=c.segment_id`)).toEqual([{ body: g.body, rules: { birthdayOn: day }, channel: "email" }]);
    expect(await q(`SELECT 1 FROM audit_events WHERE action='birthday_switch.sent'`)).toHaveLength(1); expect(await q(`SELECT 1 FROM ai_usage`)).toEqual([]);
    // Started again on the same day, and after off and on: a person is asked.
    expect(await start()).toBe("waiting"); await setBirthdaySwitch(bossOf(), owner, w, false, ""); await setBirthdaySwitch(bossOf(), owner, w, true, g.hash); await start(); expect(await sent()).toHaveLength(1);
  });
  it("is for the owner alone, for the words on the screen, and for this business", async () => {
    await expect(setBirthdaySwitch({ id: ws, role: "manager" }, owner, w, true, g.hash)).rejects.toThrow(/Only the owner/); await expect(setBirthdaySwitch(bossOf(), owner, w, true, "other")).rejects.toThrow(/changed in the meantime/); await expect(setBirthdaySwitch({ id: await seedWorkspace(owner, "Rival"), role: "owner" }, owner, w, true, g.hash)).rejects.toThrow(); expect(await q(`SELECT 1 FROM birthday_switch`)).toEqual([]);
  });
  it("asks again for anything else", async () => {
    await setBirthdaySwitch(bossOf(), owner, w, true, g.hash); const at = (h: number) => DateTime.now().setZone(noon).set({ hour: h, minute: 30 }).toJSDate();
    expect(await yes({ workflowId: undefined })).toBeNull(); expect(await yes({ agent: "sales" })).toBeNull(); expect(await yes({}, { ...input, body: "Buy now" })).toBeNull(); expect(await yes({}, { ...input, rules: {} })).toBeNull(); expect(await yes({}, { ...input, rules: { birthdayOn: "today", tagsAny: ["vip"] } })).toBeNull(); expect(await yes({}, { ...input, rules: { birthdayOn: day } })).toBeNull();
    expect(await standingYes(ctx(), "wa_send_group", input)).toBeNull(); expect(await yes({}, input, at(8))).toBeNull(); expect(await yes({}, input, at(19))).toBeNull();
    await q(`UPDATE workspace_members SET role='manager' WHERE workspace_id=$1 AND user_id=$2`, [ws, owner]); expect(await yes()).toBeNull(); await q(`UPDATE workspace_members SET role='owner' WHERE workspace_id=$1 AND user_id=$2`, [ws, owner]);
    await setWorkflowStatus(ws, owner, noon, w, "off"); expect(await yes()).toBeNull(); await setWorkflowStatus(ws, owner, noon, w, "active"); expect(await yes()).toBe(owner); expect(await yes()).toBeNull();
  });
  it("leaves a crowded day, and a day with a greeting that waits, to a person", async () => {
    expect(await start()).toBe("waiting"); await setBirthdaySwitch(bossOf(), owner, w, true, g.hash); expect(await yes()).toBeNull(); await q(`UPDATE agent_approvals SET status='rejected', decided_at=now()`);
    for (let n = 0; n < MOST; n++) await person(`P${n}`, day); expect(await yes()).toBeNull(); await q(`UPDATE contacts SET birthday=NULL WHERE name='P0'`); expect(await yes()).toBe(owner);
  });
  it("goes off when the workflow is changed, and stops with the emergency stop", async () => {
    await setBirthdaySwitch(bossOf(), owner, w, true, g.hash); await q(`INSERT INTO system_settings(key, value) VALUES ('global_stop','{"stopped":true}') ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value`); expect((await executeTool(ctx(), "mail_send_group", input)).status).toBe("denied"); expect(await sent()).toEqual([]); await q(`UPDATE system_settings SET value='{"stopped":false}' WHERE key='global_stop'`);
    await saveWorkflow(ws, owner, { id: w, name: "Greet", definition: starter.definition }); expect(await q(`SELECT 1 FROM birthday_switch`)).toEqual([]);
  });
  it("is offered only for a greeting that fits", () => {
    const d = starter.definition, s = d.steps[0] as object, of = (more: object, step: object = {}) => greetingOf({ ...d, ...more, steps: [{ ...s, ...step }] } as unknown as DefinitionT);
    expect(of({})).toHaveProperty("hash"); expect(greetingOf(STARTERS[0]!.definition)).toBeNull(); expect(of({}, { input: { ...input, rules: {} } })).toBeNull(); expect(of({}, { input: { ...input, rules: { birthdayOn: "today", tagsAny: ["vip"] } } })).toHaveProperty("why"); expect(of({}, { input: { ...input, body: "{{steps.a.text}}" } })).toHaveProperty("why");
    expect(of({ trigger: { kind: "schedule", time: "07:00", days: [1] } })).toHaveProperty("why"); expect(of({ trigger: { kind: "manual" } })).toHaveProperty("why"); expect(greetingOf({ ...d, steps: [d.steps[0]!, { ...d.steps[0]!, id: "b" }] } as DefinitionT)).toHaveProperty("why");
  });
});

describe("a workflow on a date", () => {
  const next = (on: string, from: string) => nextTime({ kind: "date", time: "09:00", on } as TriggerT, TZ, new Date(from))?.toISOString() ?? null;
  it("finds its next day, in short months and leap years too", () => {
    expect(next("01-01", "2026-12-30T10:00:00Z")).toBe("2027-01-01T08:00:00.000Z"); expect(next("01-01", "2027-01-01T08:00:00Z")).toBe("2028-01-01T08:00:00.000Z"); expect(next("02-29", "2027-01-10T00:00:00Z")).toBe("2027-02-28T08:00:00.000Z"); expect(next("02-29", "2028-01-10T00:00:00Z")).toBe("2028-02-29T08:00:00.000Z");
    expect(next("31", "2027-01-31T08:00:00Z")).toBe("2027-02-28T08:00:00.000Z"); expect(next("31", "2027-02-28T08:00:00Z")).toBe("2027-03-31T08:00:00.000Z"); expect(next("01", "2026-12-31T23:30:00Z")).toBe("2027-01-01T08:00:00.000Z"); expect(next("2027-05-03", "2027-05-01T00:00:00Z")).toBe("2027-05-03T08:00:00.000Z"); expect(next("2027-05-03", "2027-05-03T08:00:00Z")).toBeNull();
  });
  it("runs once on a single day, and is not switched on for a day that is over", async () => {
    const make = async (on: string) => { const w = await saveWorkflow(ws, owner, { name: "Day", definition: { ...STARTERS[0]!.definition, trigger: { kind: "date", time: "09:00", on }, steps: [{ id: "a", title: "Ask", kind: "ask", question: "Ready?", hours: 1, onNo: "go" }] } }), t = await tryOut(ws, owner, w.id, `t${on}`); await advance(t.runId); return w.id; };
    await expect(setWorkflowStatus(ws, owner, TZ, await make("2020-01-01"), "active")).rejects.toThrow(/day is over/); await expect(make("2027-02-30")).rejects.toThrow();
    const day = DateTime.now().setZone(TZ).plus({ days: 2 }), w = await make(day.toISODate()!); await setWorkflowStatus(ws, owner, TZ, w, "active"); const at = day.plus({ days: 1 }).toJSDate(); expect((await workflowTick(new Date())).started).toBe(0); expect((await workflowTick(at)).started).toBe(1); expect((await workflowTick(at)).started).toBe(0);
    expect(await q1(`SELECT next_run_at FROM workflows WHERE id=$1`, [w])).toEqual({ next_run_at: null });
  });
});
