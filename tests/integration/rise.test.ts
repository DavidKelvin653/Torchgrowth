import { createECDH, randomBytes } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import { q, q1 } from "@/lib/db";
import { needed } from "@/lib/roles";
import { createLaunch, signup, updateLaunch } from "@/domain/launches";
import { switchStudios } from "@/domain/studios";
import { changeMember } from "@/domain/team";
import { choose, saveAnswers, view, change } from "@/path/path";
import { brief, focusNow } from "@/rise/brief";
import { addReminder, answer, answerWithKey, forgetRoutine, keepFocus, nextOnly, pauseRoutine, phoneIn, rangHere, riseTick, riseView, saveRoutine, testRing, useDevice as chooseDevice } from "@/rise/routine";
import { entries, evening, momentOf, say } from "@/rise/say";
import { trackProduct } from "@/orders/stock";
import type { Workspace } from "@/lib/workspace";
import type { Role } from "@/lib/roles";
import { NextRequest } from "next/server";
import { POST as lockedPhone } from "@/app/api/public/rise/route";
import { forgetTraces } from "@/domain/forget";
import { exportTables } from "@/domain/export-all";
import { resetDb, seedOwner, seedWorkspace } from "../helpers";

let owner: string, ws: Workspace & { role: Role }, other: Workspace & { role: Role };
const at = (s: string) => new Date(s), base = { days: [1, 2, 3, 4, 5, 6, 7], wakeAt: "06:30", eveningAt: null, timezone: "Africa/Lagos", travel: "stay", speak: false, voice: null, lang: "en-NG", rate: 1, volume: 60, snooze: 10, quietFrom: "22:00", quietTo: "05:00", topics: ["customers", "list", "sales", "decisions", "mission", "step", "posts", "market"] } as const;
type Push = { title: string; body: string; url: string } & Record<string, unknown>; let sent: { to: string; m: Push; ttl?: number }[], result: "ok" | "gone" | "failed";
const send = (async (d: { endpoint: string }, m: Push, _c: unknown, ttl?: number) => { sent.push({ to: d.endpoint, m, ttl }); return result; }) as never;
const device = (n: number) => { const e = createECDH("prime256v1"); e.generateKeys(); return { endpoint: `https://fcm.googleapis.com/fcm/send/${n}`, p256dh: e.getPublicKey().toString("base64url"), auth: randomBytes(16).toString("base64url") }; };
const tick = (now: string) => riseTick({ now: at(now), send }), rings = () => q<{ kind: string; status: string; delivery: string | null; due: string }>(`SELECT kind, status, delivery, to_char(due_at AT TIME ZONE 'UTC','MM-DD HH24:MI') due FROM rise_occurrences WHERE user_id=$1 ORDER BY due_at`, [owner]);
const person = async (email: string, role: string) => { const u = (await q1<{ id: string }>(`INSERT INTO users(email, password_hash, role) VALUES ($1,'x','member') RETURNING id`, [email]))!.id; await q(`INSERT INTO workspace_members(workspace_id, user_id, role) VALUES ($1,$2,$3)`, [ws.id, u, role]); return u; };
const start = async () => { const w = { ws: ws.id, user: owner, tz: ws.timezone }; await saveAnswers(w, { niche: "service", enjoy: "graphic design", asked: "flyers", device: "phone", minutes: 30, money: "none", camera: "no", people: "alone", aim: "extra" } as never); return w; };
beforeEach(async () => {
  await resetDb(); owner = await seedOwner(); const one = async (name: string) => ({ ...(await q1<Workspace>(`SELECT * FROM workspaces WHERE id=$1`, [await seedWorkspace(owner, name, "Africa/Lagos")]))!, role: "owner" as Role });
  ws = await one("Ada Fashion"); other = await one("Bola Foods"); await switchStudios(true); sent = []; result = "ok";
});

describe("T21: when it rings (simulated clock and push service)", () => {
  it("rings one phone once, whatever number of workers, and plans the next day", async () => {
    await saveRoutine(ws, owner, base, at("2027-01-04T04:00:00Z")); await chooseDevice(owner, device(1), "Android · Chrome"); await chooseDevice(owner, device(2), "Second <b>phone</b>"); expect((await riseView(owner)).device).toMatchObject({ label: "Second bphoneb", endpoint: device(2).endpoint });
    await tick("2027-01-04T05:29:00Z"); expect(sent).toEqual([]); await Promise.all([tick("2027-01-04T05:30:10Z"), tick("2027-01-04T05:30:10Z"), tick("2027-01-04T05:30:11Z")]); await tick("2027-01-04T05:31:00Z");
    expect(sent).toHaveLength(1); expect(sent[0]).toMatchObject({ to: device(2).endpoint, ttl: 1200, m: { silent: false, alarm: true } }); expect(await rings()).toEqual([{ kind: "morning", status: "sent", delivery: "phone", due: "01-04 05:30" }, { kind: "morning", status: "planned", delivery: null, due: "01-05 05:30" }]);
  });
  it("plans one next morning however many workers plan at the same moment", async () => {
    await saveRoutine(ws, owner, base, at("2027-01-04T04:00:00Z")); for (let d = 4; d < 28; d++) { await Promise.all(Array.from({ length: 6 }, () => tick(`2027-01-${String(d).padStart(2, "0")}T05:30:10Z`))); expect((await rings()).filter((r) => r.status === "planned"), `after 1/${d}`).toHaveLength(1); }
  });
  it("snoozes three times at most, from the page or a locked phone, and ends when told", async () => {
    await saveRoutine(ws, owner, base, at("2027-01-04T04:00:00Z")); await chooseDevice(owner, device(1), "A"); await tick("2027-01-04T05:30:00Z"); const key = sent[0]!.m.answer as string, id = key && (await riseView(owner, at("2027-01-04T05:31:00Z"))).recent[0]!.id;
    expect(await answerWithKey(key, "snooze", at("2027-01-04T05:31:20Z"))).toEqual({ at: "2027-01-04T05:41:00.000Z" }); expect(await answer(owner, id, "snooze", at("2027-01-04T05:31:30Z"))).toEqual({ at: "2027-01-04T05:41:00.000Z" }); // a second press changes nothing
    await tick("2027-01-04T05:41:05Z"); expect(sent).toHaveLength(2); for (const m of ["42", "53"]) { await answer(owner, id, "snooze", at(`2027-01-04T05:${m}:00Z`)); await tick(`2027-01-04T06:0${m === "42" ? "0" : "4"}:00Z`); } expect(sent).toHaveLength(4); await expect(answer(owner, id, "snooze", at("2027-01-04T06:05:00Z"))).rejects.toThrow("3 times");
    await answerWithKey(key, "dismiss", at("2027-01-04T06:06:00Z")); await tick("2027-01-04T07:00:00Z"); expect(sent).toHaveLength(4); await expect(answerWithKey(key, "snooze", at("2027-01-04T07:30:00Z"))).rejects.toThrow("over"); await expect(answerWithKey("x".repeat(60), "snooze")).rejects.toMatchObject({ status: 404 });
    await expect(answer(await person("z@x.test", "viewer"), id, "snooze")).rejects.toMatchObject({ status: 404 });
  });
  it("after a stop it gives a quiet note instead of a late sound, and after a long one nothing", async () => {
    await saveRoutine(ws, owner, base, at("2027-01-04T04:00:00Z")); await chooseDevice(owner, device(1), "A"); await tick("2027-01-04T07:00:00Z"); expect(sent).toMatchObject([{ m: { silent: true, alarm: false } }]); expect((await rings())[0]).toMatchObject({ status: "missed" });
    await tick("2027-01-06T20:00:00Z"); expect(sent).toHaveLength(1); expect((await rings()).map((r) => `${r.due} ${r.status}`)).toEqual(["01-04 05:30 missed", "01-05 05:30 missed", "01-07 05:30 planned"]);
  });
  it("keeps the home time or follows the phone", async () => {
    const now = at("2027-01-04T04:00:00Z"), due = async () => (await rings()).filter((r) => r.status === "planned").map((r) => r.due); await saveRoutine(ws, owner, base, now); expect(await phoneIn(owner, "Europe/Paris", now)).toEqual({ moved: false }); expect(await due()).toEqual(["01-04 05:30"]);
    await saveRoutine(ws, owner, { ...base, travel: "follow" }, now); expect(await phoneIn(owner, "America/New_York", now)).toEqual({ moved: true }); expect(await due()).toEqual(["01-04 11:30"]); await expect(phoneIn(owner, "Mars/Base", now)).rejects.toThrow();
  });
  it("an open page and the worker share one ring, and only one page sounds", async () => {
    await saveRoutine(ws, owner, base, at("2027-01-04T04:00:00Z")); await chooseDevice(owner, device(1), "A"); const id = (await riseView(owner, at("2027-01-04T05:00:00Z"))).next[0]!.id; expect(await rangHere(owner, id, at("2027-01-04T05:20:00Z"))).toEqual({ ring: false });
    expect((await Promise.all([1, 2, 3].map(() => rangHere(owner, id, at("2027-01-04T05:30:00Z"))))).filter((r) => r.ring)).toHaveLength(1); await tick("2027-01-04T05:30:30Z"); expect(sent).toEqual([]);
    const two = (await riseView(owner, at("2027-01-04T06:00:00Z"))).next[0]!.id; await tick("2027-01-05T05:30:00Z"); expect(await rangHere(owner, two, at("2027-01-05T05:30:20Z"))).toEqual({ ring: true }); expect(await rangHere(owner, two, at("2027-01-05T05:30:21Z"))).toEqual({ ring: false });
  });
  it("one can be skipped or moved without touching the others", async () => {
    const now = at("2027-01-04T04:00:00Z"); await saveRoutine(ws, owner, base, now); const id = (await riseView(owner, now)).next[0]!.id; await nextOnly(owner, id, 30, now); expect((await riseView(owner, now)).next[0]!.at).toBe("2027-01-04T06:00:00.000Z"); await nextOnly(owner, id, null, now); await tick("2027-01-04T05:30:00Z"); await tick("2027-01-04T06:00:00Z");
    expect((await riseView(owner, now)).next.map((o) => o.at)).toEqual(["2027-01-05T05:30:00.000Z"]); await expect(nextOnly(owner, id, 30, now)).rejects.toMatchObject({ status: 409 });
  });
});

describe("T22: what cannot be promised", () => {
  it("says that no phone was reached, and forgets a phone that is gone", async () => {
    await saveRoutine(ws, owner, base, at("2027-01-04T04:00:00Z")); await tick("2027-01-04T05:30:00Z"); expect((await rings())[0]!.delivery).toBe("none"); await expect(testRing(owner, send)).rejects.toThrow("No phone"); await chooseDevice(owner, device(1), "A"); result = "gone";
    await tick("2027-01-05T05:30:00Z"); expect((await riseView(owner)).device).toBeNull(); expect((await rings())[1]!.delivery).toBe("none"); await expect(chooseDevice(owner, { ...device(1), endpoint: "https://evil.test/x" }, "A")).rejects.toThrow();
    await chooseDevice(owner, device(1), "A"); result = "failed"; await expect(testRing(owner, send)).rejects.toThrow("did not answer"); expect((await riseView(owner)).device).not.toBeNull();
  });
});

describe("T23: a locked phone", () => {
  it("shows no figure, name or words of the person", async () => {
    await saveRoutine(ws, owner, { ...base, eveningAt: "19:00" }, at("2027-01-04T04:00:00Z")); await chooseDevice(owner, device(1), "A"); await addReminder(ws, owner, "Pay Bola ₦50,000", at("2027-01-04T09:00:00Z"), at("2027-01-04T04:00:00Z")); for (const t of ["05:30", "09:00", "18:00"]) await tick(`2027-01-04T${t}:00Z`);
    expect(sent.map((s) => s.m.body)).toEqual(["Good morning. Your coach is ready to talk.", "You asked for a reminder. Open to read it.", "Ready for a short check-in?"]); expect(JSON.stringify(sent)).not.toMatch(/Bola|50,000|Ada/);
  });
  it("is quiet in the quiet hours, except for the wake time the person chose", async () => {
    await saveRoutine(ws, owner, { ...base, wakeAt: "04:30" }, at("2027-01-04T02:00:00Z")); await chooseDevice(owner, device(1), "A"); await addReminder(ws, owner, "x", at("2027-01-04T03:00:00Z"), at("2027-01-04T02:00:00Z")); await tick("2027-01-04T03:00:00Z"); await tick("2027-01-04T03:30:00Z"); expect(sent.map((s) => s.m.silent)).toEqual([true, false]);
  });
});

describe("T24: what is said", () => {
  const now = at("2027-01-04T05:35:00Z"), s = (text: string, o: object = {}) => say(ws, owner, { text, ...o }, now), left = () => q<{ text: string; at: string }>(`SELECT text, to_char(ring_at AT TIME ZONE 'Africa/Lagos','MM-DD HH24:MI') at FROM rise_occurrences WHERE kind='reminder' ORDER BY created_at`);
  it("asks when a time is unclear, and says it is set only after it is", async () => {
    const a = await s("Remind me after breakfast to call Bola"); expect(a).toMatchObject({ say: "What time should that be?", pending: { do: "remind", what: "call Bola" } }); expect(await left()).toEqual([]); const b = await s("at 9 am", { pending: a.pending }); expect(b.say).toBe("Your reminder is set for 9 am today: call Bola."); expect(await left()).toEqual([{ text: "call Bola", at: "01-04 09:00" }]);
    expect((await s("Move it to 9:30 am")).say).toContain("is now at 9:30 am today"); expect(await left()).toEqual([{ text: "call Bola", at: "01-04 09:30" }]); expect((await s("remind me at 6 am today to run", {})).say).toContain("has passed"); expect((await s("something", { pending: a.pending })).say).toContain("did not catch a time"); expect((await s("no", { pending: a.pending })).say).toContain("nothing was set"); expect(await left()).toHaveLength(1);
    const z = at("2027-01-04T09:00:00Z"); expect(momentOf({ h: 9, m: 0, day: null, bare: true }, "Africa/Lagos", z)).toEqual({ either: ["9 pm today", "9 am tomorrow"] }); expect(momentOf({ h: 2, m: 0, day: null, bare: true }, "Africa/Lagos", z)).toEqual({ at: at("2027-01-04T13:00:00Z") });
    expect((await s("remind me to rest at 11 pm", {})).say).not.toContain("quiet"); await saveRoutine(ws, owner, base, now); expect((await s("remind me to rest at 11 pm", {})).say).toContain("quiet hours");
  });
  it("a spoken publication becomes a private draft, and money, messages and approvals stay where they are", async () => {
    const posts = () => q(`SELECT 1 FROM posts UNION ALL SELECT 1 FROM outbound_messages`); expect(await s("Publish this now: New gowns are here")).toMatchObject({ say: expect.stringContaining("Nothing was published"), kept: { href: "#notes" } }); const d = await s("Write a post"); expect(d.pending).toEqual({ do: "draft" }); await s("Come and see us", { pending: d.pending });
    for (const t of ["Pay the supplier", "Send Bola a message", "Approve everything"]) expect((await s(t)).kept, t).toBeUndefined(); expect((await entries(ws, owner)).map((e) => e.text)).toEqual(["Come and see us", "New gowns are here"]); expect(await entries(other, owner)).toEqual([]); expect(await posts()).toEqual([]);
    expect((await s("Draft three questions")).say).toContain("Nobody has been contacted"); expect((await entries(ws, owner))[0]!.text.split("\n")).toHaveLength(3); expect(await q(`SELECT 1 FROM ai_usage`)).toEqual([]);
  });
});

describe("T25: what it knows", () => {
  it("speaks of the list with where, when and how sure, and never as a cause", async () => {
    const p = (await trackProduct(ws.id, "t", { name: "Gown", price: 2_000_000, currency: "NGN", options: [{ name: "", quantity: 1 }] })).id; await q(`UPDATE products SET approved_description='A gown.' WHERE id=$1`, [p]); const l = (await createLaunch(ws.id, "t", { productId: p, name: "Gowns", slug: "gowns", launchAt: new Date(Date.now() + 30 * 86400_000).toISOString() })).id; await updateLaunch(ws.id, "t", l, { privacyUrl: "https://example.com/p", published: true });
    for (let i = 0; i < 12; i++) await signup("gowns", { email: `p${i}@x.test`, consent: true, source: i < 9 ? "demo-video" : "" }); await q(`UPDATE launch_signups SET created_at=now() - interval '30 hours' WHERE email IN ('p10@x.test','p11@x.test')`);
    const b = await brief(ws, owner), x = b.points[0]!; expect(x.say).toBe("10 people joined the list for “Gowns” since this time yesterday. 9 came through “demo video”."); expect(x.because).toContain("The day before it was 2."); expect(x.because).toContain("could have been shared elsewhere"); expect(x).toMatchObject({ source: "The sign-ups of your launch page", old: false }); expect(x.asOf).toMatch(/^20/); expect(b.note).toBeNull();
    expect((await say(ws, owner, { text: "How do you know it was the video?", topic: "list" })).say).toContain("Source: The sign-ups of your launch page"); expect((await say(ws, owner, { text: "Draft three questions", topic: "list" })).say).toContain("Gowns"); expect((await brief(other, owner)).points).toEqual([]); expect(JSON.stringify(b)).not.toContain("@x.test");
    expect((await brief(ws, owner, ["sales"])).points).toEqual([]); // a topic that was not chosen is not spoken of
  });
  it("with nothing recorded it says so and offers a task, and old figures carry their date", async () => {
    expect(await brief(ws, owner)).toMatchObject({ points: [], note: expect.stringContaining("nothing recorded") }); const w = await start(), v = await view(w); expect(v.asking).toBeTruthy(); const { offer } = await import("@/path/routes").then((m) => ({ offer: m.ROUTES.find((r) => r.kind === "service")! }));
    await choose(w, { route: offer.id, also: null, audience: "Shops near me", problem: "They have no flyers", stage: "idea", answers: { niche: "service" } }); const b = await brief(ws, owner); expect(b.points.map((p) => p.topic)).toEqual(["step"]); expect(b.note).toContain("nothing new in your figures"); const short = await say(ws, owner, { text: "I only have ten minutes", topic: "step" }); expect(short).toMatchObject({ minutes: 10 }); expect(short.say).toContain(b.points[0]!.small);
    expect((await say(ws, owner, { text: "what else?", topic: "step", seen: ["step"] })).say).toContain("everything Torch knows");
  });
});

describe("T26: the evening", () => {
  const begin = async () => { const w = await start(), { ROUTES } = await import("@/path/routes"); await choose(w, { route: ROUTES.find((r) => r.kind === "service")!.id, also: null, audience: "Shops near me", problem: "They have no flyers", stage: "idea", answers: { niche: "service" } }); return w; };
  it("writes to the step the person saw, only there, and proposes tomorrow", async () => {
    const w = await begin(), f = (await focusNow(ws, owner))!, p = (await view(w)).path!; expect(f).toMatchObject({ kind: "step", path: p.id, n: p.today!.n }); const r = await evening(ws, owner, { how: "done", text: "I made one flyer", focus: f }); expect(r.say).toContain("Well done"); expect(r.tomorrow).toBeTruthy();
    const after = (await view(w)).path!; expect(after.steps[p.today!.n - 1]!.state).toBe("complete"); expect(after.steps[p.today!.n - 1]!.proof[0]).toMatchObject({ text: "I made one flyer", by: "person" }); expect((await entries(ws, owner))[0]).toMatchObject({ kind: "evening", about: p.today!.name });
    await expect(evening(ws, owner, { how: "done", text: "again", focus: f })).rejects.toMatchObject({ status: 409 }); await expect(evening(other, owner, { how: "stuck", text: "x", focus: f })).rejects.toMatchObject({ status: 409 }); await expect(evening({ ...ws, role: "viewer" }, owner, { how: "done", text: "abc", focus: f })).rejects.toMatchObject({ status: 403 });
    await expect(evening(ws, owner, { how: "done", text: "", focus: (await focusNow(ws, owner))! })).rejects.toThrow("one line"); await evening(ws, owner, { how: "stuck", text: "No phone data", focus: (await focusNow(ws, owner))! }); expect((await view(w)).path!.today).toBeTruthy(); expect((await view(w)).path!.steps.find((s) => s.state === "blocked")!.blocker).toBe("No phone data");
  });
  it("asks about what the morning was about", async () => { const w = await begin(), f = (await focusNow(ws, owner))!; await saveRoutine(ws, owner, base, new Date(Date.now() - 86400_000)); const id = (await riseView(owner)).next[0]!.id; await q(`UPDATE rise_occurrences SET due_at=now() - interval '5 hours' WHERE id=$1`, [id]); await keepFocus(owner, id, f); expect(await focusNow(ws, owner)).toEqual(f); await change(w, { op: "skip", path: (f as { path: string }).path, n: (f as { n: number }).n }); expect(await focusNow(ws, owner)).not.toEqual(f); });
  it("a pause takes back every planned ring and touches nothing else", async () => {
    await begin(); await saveRoutine(ws, owner, { ...base, eveningAt: "19:00" }, at("2027-01-04T04:00:00Z")); await chooseDevice(owner, device(1), "A"); await addReminder(ws, owner, "x", at("2027-01-04T12:00:00Z"), at("2027-01-04T04:00:00Z")); const others = () => Promise.all(["paths", "path_steps", "missions", "workflows", "briefing_settings", "campaigns"].map((t) => q(`SELECT * FROM ${t}`))), was = JSON.stringify(await others());
    await pauseRoutine(owner, false); for (const t of ["04T05:30", "04T12:00", "04T18:00", "05T05:30"]) await tick(`2027-01-${t}:00Z`); expect(sent).toHaveLength(1); expect(sent[0]!.m.body).toContain("reminder"); expect(JSON.stringify(await others())).toBe(was); await pauseRoutine(owner, true, at("2027-01-05T06:00:00Z")); expect((await rings()).filter((r) => r.status === "planned").map((r) => r.due)).toEqual(["01-05 18:00", "01-06 05:30"]);
  });
});

describe("whose it is", () => {
  it("everyone has their own, and it ends with their access", async () => {
    for (const op of ["save", "say", "evening"]) expect(needed("/api/rise", "POST", op)).toBe("viewer"); const kemi = await person("kemi@x.test", "editor"); for (const u of [owner, kemi]) await saveRoutine(ws, u, base, at("2027-01-04T04:00:00Z")); await chooseDevice(kemi, device(3), "K"); await chooseDevice(owner, device(1), "A");
    await changeMember(ws.id, owner, kemi, "staff"); await tick("2027-01-04T05:30:00Z"); await tick("2027-01-05T05:30:00Z"); expect(sent.map((s) => s.to)).toEqual([device(1).endpoint, device(1).endpoint]); await switchStudios(false); await tick("2027-01-06T05:30:00Z"); expect(sent).toHaveLength(2);
    await chooseDevice(owner, device(3), "Shared"); expect((await riseView(kemi)).device).toBeNull(); // one phone rings for one person
    await forgetRoutine(owner); expect(await riseView(owner)).toEqual({ routine: null, next: [], recent: [], device: null }); expect((await riseView(kemi)).routine).not.toBeNull();
  });
  it("the locked-phone button signs nobody in, and only ends or delays that alarm", async () => {
    await saveRoutine(ws, owner, base, new Date(Date.now() - 86400_000)); await chooseDevice(owner, device(1), "A"); await q(`UPDATE rise_occurrences SET ring_at=now() - interval '1 second'`); await riseTick({ send }); const post = (b: object, origin?: string) => lockedPhone(new NextRequest("http://localhost:3000/api/public/rise", { method: "POST", body: JSON.stringify(b), headers: origin ? { origin } : {} })), key = sent[0]!.m.answer;
    expect((await post({ key, do: "snooze" }, "https://evil.test")).status).toBe(403); expect((await post({ key, do: "done" })).status).toBe(404); expect((await post({ key: "x".repeat(40), do: "snooze" })).status).toBe(404); const r = await post({ key, do: "snooze" }); expect(r.status).toBe(200); expect(r.headers.get("set-cookie")).toBeNull(); expect(await r.json()).toEqual({ ok: true }); expect(await q(`SELECT 1 FROM rise_occurrences WHERE status='snoozed'`)).toHaveLength(1);
  });
  it("private notes are not in the owner's download of the business, and an erased customer leaves them too", async () => {
    expect((await exportTables()).map((t) => t.name).filter((t) => t.startsWith("rise_"))).toEqual([]); await say(ws, owner, { text: "Draft a post about Bola Ahmed 08035550011" }); await forgetTraces(ws.id, { id: owner, name: "Bola Ahmed", email: null, phone: "+2348035550011" }); expect((await entries(ws, owner))[0]!.text).toBe("[erased] [erased]");
  });
  it("an evening can be planned while the morning is snoozed", async () => { await saveRoutine(ws, owner, base, at("2027-01-04T04:00:00Z")); await tick("2027-01-04T05:30:00Z"); const id = (await riseView(owner, at("2027-01-04T05:31:00Z"))).recent[0]!.id; await answer(owner, id, "snooze", at("2027-01-04T05:31:00Z")); await q(`UPDATE rise_routines SET evening_at='19:00'`); await tick("2027-01-04T05:32:00Z"); expect((await rings()).filter((r) => r.kind === "evening")).toHaveLength(1); });
});
