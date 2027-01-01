import { DateTime } from "luxon";
import { beforeEach, describe, expect, it } from "vitest";
import { q, q1 } from "@/lib/db";
import { decideApproval, executeTool, listApprovals } from "@/agents/guardian";
import { eraseContact, exportContact, recordConsent, segmentContacts, setBirthday, upsertContact } from "@/domain/customers";
import { importPeople } from "@/domain/setup";
import { channelAction, setupChannel } from "@/messaging/core";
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
