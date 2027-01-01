import { beforeEach, describe, expect, it } from "vitest";
import { q, q1 } from "@/lib/db";
import { coach, creditsOf, setCap } from "@/career/credits";
import { change, checkJob, checkJobs, openShare, view } from "@/career/store";
import { soon } from "@/career/plan";
import { exportTables } from "@/domain/export-all";
import { worksAfterPlan } from "@/domain/plans";
import { choose, saveAnswers, view as pathView } from "@/path/path";
import { brief } from "@/rise/brief";
import type { Get } from "@/career/read";
import type { Workspace } from "@/lib/workspace";
import { resetDb, seedOwner, seedWorkspace } from "../helpers";

const TZ = "Africa/Lagos", now = new Date("2027-01-04T09:00:00Z"); let me: string, boss: string, ws: Workspace;
const page = (body: string, status = 200): Get => async () => ({ status, body }), never: Get = async () => { throw new Error("no network here"); };
const op = (name: string, b: Record<string, unknown> = {}, user = me, get: Get = never) => change(user, TZ, name, b, { now, get }), see = async (user = me) => (await view(user, TZ, now))!;
const work = (o: Record<string, unknown> = {}) => ({ kind: "project", title: "Stock alert", did: "I built a page that warns when bread is low.", proof: "I tested it with last month's list.", tools: ["React"], sure: true, cleared: true, ...o });
const job = (o: Record<string, unknown> = {}) => op("job.save", { title: "Junior developer", org: "Bola Foods", body: "React and SQL", closesOn: "2027-01-08", ...o }) as Promise<{ id: string; had?: boolean }>;
beforeEach(async () => {
  await resetDb(); await q(`DELETE FROM system_settings WHERE key='career_credits'`); boss = await seedOwner(); const id = await seedWorkspace(boss, "Employer Ltd", TZ); ws = (await q1<Workspace>(`SELECT * FROM workspaces WHERE id=$1`, [id]))!;
  me = (await q1<{ id: string }>(`INSERT INTO users(email, password_hash, role) VALUES ('grad@example.com','x','member') RETURNING id`))!.id; await q(`INSERT INTO workspace_members(workspace_id, user_id, role) VALUES ($1,$2,'editor')`, [id, me]); await op("start", { goal: "work", roleKey: "web" });
});

it("T27: a graduate with no business record and no connection gets a CV and a portfolio out of one project", async () => {
  const r = (await op("item.read", { text: "The shop kept running out of bread. I built a small alert in React. I tested it with last month's list." })) as { found: Record<string, unknown> }; expect(r.found).toMatchObject({ source: "pasted", did: "I built a small alert in React.", tools: ["React"] });
  const un = (await op("item.save", { ...work(r.found), sure: false })) as { id: string }; const first = (await op("cv.make")) as { id: string }; expect((await see()).cvs.find((c) => c.id === first.id)!.content.sections).toEqual([]);
  await op("item.save", { ...work(r.found), id: un.id }); await op("profile", { name: "Chidi Okafor", headline: "Junior web developer", about: "", email: "grad@example.com", phone: "", links: [] }); await op("cv.make"); const v = await see(); expect(v.cvs[0]!.content.sections[0]!.entries[0]).toMatchObject({ title: "Stock alert", lines: ["I built a small alert in React.", "I tested it with last month's list."] });
  expect(v.skills).toEqual([{ name: "React", level: "can", item_id: un.id }]); await op("start", { goal: "explore" }); expect((await see()).career.goal).toBe("work"); // opening it again never starts over
  await expect(op("item.save", work({ from: "2027-02", to: "2026-01" }))).rejects.toThrow(/end is before/); await expect(op("item.save", work({ link: "javascript:alert(1)" }))).rejects.toThrow();
});
it("T27: reads a public project, and asks the person for their own part", async () => {
  const gh = page(JSON.stringify({ name: "stock-alert", description: "Warns a shop, mail me at a@b.com", language: "TypeScript", created_at: "2026-09-01", pushed_at: "2026-11-02", fork: true })), r = (await op("item.read", { text: "https://github.com/chidi/stock-alert" }, me, gh)) as { found: Record<string, unknown> };
  expect(r.found).toMatchObject({ title: "stock alert", did: "", from: "2026-09", to: "2026-11", note: expect.stringMatching(/copy of someone else/) }); expect(String(r.found.problem)).not.toContain("a@b.com"); await expect(op("item.read", { text: "https://github.com/chidi/private" }, me, page("{}", 404))).rejects.toThrow(/private/);
});
describe("T29: saved roles", () => {
  it("matches on the first day, and a draft never counts as an application", async () => {
    await op("item.save", work()); const j = await job(), cv = (await op("cv.make", { jobId: j.id })) as { id: string }, l = (await op("letter", { id: j.id })) as { text: string }; expect(l.text).toContain("Stock alert"); let v = await see(); expect(v.cvs.find((c) => c.id === cv.id)!.job_id).toBe(j.id);
    expect(v.jobs[0]!.stage).toBe("preparing"); expect(v.plan.counts.applications).toBe(0); expect(v.task!.title).toBe("Finish your application for Junior developer"); await expect(op("job.stage", { id: j.id, stage: "applied" })).rejects.toThrow(/how you sent it/); await expect(op("job.stage", { id: j.id, stage: "applied", on: "2027-01-05", note: "site" })).rejects.toThrow(/have sent/);
    await op("job.stage", { id: j.id, stage: "applied", on: "", nextOn: "", note: "On their website" }); v = await see(); expect(v.plan.counts.applications).toBe(1); expect(v.jobs[0]).toMatchObject({ stage: "applied", next_on: "2027-01-11" }); expect(v.events.map((e) => e.stage)).toEqual(["saved", "applied"]); await expect(q(`INSERT INTO career_events(user_id, job_id, stage, on_date) VALUES ($1,$2,'applied','2027-01-04')`, [me, j.id])).rejects.toThrow();
  });
  it("stops reminding of a role that closed, by its date or by its page", async () => {
    const old = await job({ closesOn: "2027-01-03" }), gone = await job({ title: "Tester", link: "https://jobs.example.com/1" }), filled = await job({ title: "Writer", link: "https://jobs.example.com/2" }), odd = await job({ title: "Analyst", link: "https://jobs.example.com/3" });
    expect(await checkJob(me, gone.id, page("", 410))).toEqual({ state: "closed" }); expect(await checkJob(me, filled.id, page("<title>Writer</title><p>This position has been filled.</p>"))).toEqual({ state: "closed" }); expect(await checkJob(me, odd.id, page("", 503))).toEqual({ state: "unclear" });
    expect(soon(await see()).closing.map((j) => j.title)).toEqual(["Analyst"]); expect(old.id).toBeTruthy(); const b = await brief({ ...ws, role: "editor" } as never, me, ["career"], now); expect(b.points.map((p) => p.say).join()).toMatch(/One saved application closes within a week: “Analyst”/);
  });
  it("looks again by itself every few days, only while somebody still prepares", async () => {
    const a = await job({ link: "https://jobs.example.com/1", closesOn: null }), b = await job({ link: "https://jobs.example.com/2", closesOn: null }); await op("job.stage", { id: b.id, stage: "applied", note: "site" }); await q(`UPDATE career_jobs SET created_at=now() - interval '4 days', checked_at=NULL`); const asked: string[] = [], get: Get = async (u) => { asked.push(u); return { status: 404, body: "" }; };
    expect(await checkJobs(get)).toBe(1); expect(await checkJobs(get)).toBe(0); expect(asked).toEqual(["https://jobs.example.com/1"]); expect((await see()).jobs.find((j) => j.id === a.id)!.closed_at).toBeTruthy();
  });
  it("does not read sites that forbid it, and saves one link once", async () => { let n = 0; const get: Get = async () => { n++; return { status: 200, body: "" }; }; await expect(op("job.read", { text: "https://www.linkedin.com/jobs/view/1" }, me, get)).rejects.toThrow(/Copy the text/); expect(n).toBe(0); const a = await job({ link: "https://x.example.com/1" }); expect(await job({ link: "https://x.example.com/1" })).toEqual({ id: a.id, had: true }); await expect(op("job.read", { text: "https://127.0.0.1/x" }, me, undefined)).rejects.toThrow(); });
});
it("T28: a post needs confirmed work that may be shown, and stays a private draft", async () => {
  const a = (await op("item.save", work({ sure: false }))) as { id: string }; await expect(op("draft.make", { itemId: a.id, kind: "story" })).rejects.toThrow(/true first/); await op("item.save", work({ id: a.id, cleared: false })); await expect(op("draft.make", { itemId: a.id, kind: "story" })).rejects.toThrow(/may show/);
  await op("item.save", work({ id: a.id, did: "I used key sk-test1234567890abcd in React." })); const d = (await op("draft.make", { itemId: a.id, kind: "story" })) as { id: string }, v = await see(); expect(v.drafts.find((x) => x.id === d.id)).toMatchObject({ posted_on: null }); expect(v.drafts[0]!.body).not.toContain("sk-test"); expect((await q1<{ n: number }>(`SELECT count(*)::int n FROM posts`))!.n).toBe(0);
});
describe("T30: private from the employer", () => {
  it("nothing of it can be reached, changed or exported by the owner of the business", async () => {
    await op("item.save", work()); const j = await job(), p = (await op("practice", { question: "Tell me about yourself.", answer: "I want to leave Employer Ltd." })) as { id: string }; expect(await view(boss, TZ, now)).toBeNull(); await change(boss, TZ, "start", { goal: "work" }, { now });
    for (const [o, b] of [["job.stage", { id: j.id, stage: "withdrawn" }], ["job.remove", { id: j.id }], ["practice.remove", { id: p.id }], ["letter", { id: j.id }], ["cv.make", { jobId: j.id }], ["practice", { jobId: j.id, question: "x", answer: "y" }]] as const) await expect(op(o, b, boss), o).rejects.toThrow(/not found/i);
    expect((await see(boss)).jobs).toEqual([]); const t = await exportTables(); expect(t.map((x) => x.name).filter((x) => x.startsWith("career"))).toEqual([]); expect((await q(`SELECT column_name FROM information_schema.columns WHERE table_name LIKE 'career%' AND column_name='workspace_id'`))).toEqual([]);
    expect((await q(`SELECT 1 FROM audit_events WHERE action LIKE 'career%'`))).toEqual([]); expect((await brief({ ...ws, role: "owner" } as never, boss, ["career"], now)).points.map((x) => x.say).join()).not.toMatch(/Employer|developer/);
  });
});
it("T31: everything free works without a plan and without credits", async () => {
  expect((await see()).credits).toMatchObject({ left: 0, open: false }); for (const o of ["practice", "cv.make", "task", "share.make", undefined]) expect(worksAfterPlan("/api/career", "POST", o)).toBe(true); expect(worksAfterPlan("/api/career/business", "POST", "post")).toBe(false);
  await op("item.save", work()); await op("cv.make"); const r = (await op("practice", { question: "Tell me about yourself.", answer: "I built a stock alert." })) as { feedback: { better: string[] } }; expect(r.feedback.better.length).toBeGreaterThan(0); expect((await see()).task).not.toBeNull();
});
describe("T32: links", () => {
  const make = async (b: Record<string, unknown> = {}) => ((await op("share.make", { recipient: "Ada", fields: ["skills"], items: [], days: 7, ...b })) as { url: string }).url.split("/c/")[1]!;
  it("shows only what was ticked and never calls a skill verified", async () => {
    const a = (await op("item.save", work())) as { id: string }; await op("skill", { name: "Git", level: "can" }); await op("skill", { name: "SQL", level: "learning" }); await job(); await op("profile", { name: "Chidi", headline: "Developer", about: "Hidden about", email: "grad@example.com", phone: "0800", links: [] });
    const t = await make({ items: [a.id] }), s = (await openShare(t))!; expect(s.skills).toEqual([{ name: "React", state: "Evidence attached: Stock alert" }, { name: "Git", state: "Self-reported" }]); expect(s).toMatchObject({ about: null, contact: [] }); expect(JSON.stringify(s)).not.toMatch(/verified|grad@|0800|Bola|Hidden/i); expect((await openShare(await make()))!.skills.map((x) => x.state)).toEqual(["Self-reported", "Self-reported"]); // work that is not on the link is not named either
    await expect(q(`UPDATE career_skills SET level='verified'`)).rejects.toThrow(); expect(JSON.stringify(await q(`SELECT * FROM career_shares`))).not.toContain(t);
  });
  it("stops at once, at its end and when the work is taken back", async () => {
    const a = (await op("item.save", work())) as { id: string }, t = await make({ items: [a.id] }); await op("item.save", work({ id: a.id, cleared: false })); expect((await openShare(t))!.items).toEqual([]); await op("share.stop", { id: (await see()).shares[0]!.id }); expect(await openShare(t)).toBeNull();
    const u = await make(); await q(`UPDATE career_shares SET expires_at=now() - interval '1 second' WHERE revoked_at IS NULL`); expect(await openShare(u)).toBeNull(); expect(await openShare("x".repeat(43))).toBeNull(); await expect(make({ items: [a.id] })).rejects.toThrow(/confirmed/); await expect(make({ fields: ["email"] })).rejects.toThrow(/Choose something/);
  });
});
describe("T33: coaching credits", () => {
  const finish = async (u = me) => { await op("item.save", work(), u); await op("profile", { name: "C", headline: "Dev", about: "", email: "", phone: "", links: [] }, u); }, answer = async () => ((await op("practice", { question: "Tell me about yourself.", answer: "I am Chidi, mail me at a@b.com" })) as { id: string }).id;
  it("gives nothing until they are funded, each once, and never more than the limit", async () => {
    await finish(); expect((await see()).credits.left).toBe(0); await setCap(7); await Promise.all([op("profile", { name: "C", headline: "Dev", about: "", email: "", phone: "", links: [] }), op("profile", { name: "D", headline: "Dev", about: "", email: "", phone: "", links: [] }), answer(), answer()]); expect((await creditsOf(me)).left).toBe(7);
    await change(boss, TZ, "start", { goal: "work", roleKey: "qa" }, { now }); await finish(boss); expect((await creditsOf(boss)).left).toBe(0); await op("forget"); await op("start", { goal: "work", roleKey: "web" }); await finish(); expect((await creditsOf(me)).left).toBe(7); // starting over does not pay twice
  });
  it("is used once per answer, never below zero, and comes back when no answer arrives", async () => {
    await finish(); await setCap(5); await op("profile", { name: "C", headline: "Dev", about: "", email: "", phone: "", links: [] }); await q(`UPDATE career_awards SET credits=1`); await setCap(1); const ids = [await answer(), await answer(), await answer()]; let asked = 0; const seen: string[] = [], ok = async (o: { text: string }) => { asked++; seen.push(o.text); await new Promise((r) => setTimeout(r, 30)); return "Good start."; };
    await expect(coach(ws.id, me, ids[0]!, async () => { throw new Error("down"); })).rejects.toThrow(/credit is back/); expect((await creditsOf(me)).left).toBe(1); const r = await Promise.allSettled(ids.map((i) => coach(ws.id, me, i, ok))); expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1); expect(asked).toBe(1); expect((await creditsOf(me)).left).toBe(0); expect(seen[0]).not.toContain("a@b.com");
    const won = ids[r.findIndex((x) => x.status === "fulfilled")]!; expect((await coach(ws.id, me, won, ok)).text).toBe("Good start."); expect(asked).toBe(1); await expect(coach(ws.id, boss, won, ok)).rejects.toThrow();
  });
  it("ends on its date", async () => { await finish(); await setCap(5); await op("item.save", work()); expect((await creditsOf(me)).left).toBe(5); await q(`UPDATE career_awards SET expires_at=now() - interval '1 day'`); expect((await creditsOf(me)).left).toBe(0); });
});
it("T39: a career and a path go on side by side, and pausing one leaves the other", async () => {
  const w = { ws: ws.id, user: me, tz: TZ }; await saveAnswers(w, { niche: "service", enjoy: "graphic design", asked: "flyers", device: "phone", minutes: 30, money: "none", camera: "no", people: "alone", aim: "extra" } as never); const o = (await pathView(w)) as unknown as { asking: unknown }; expect(o.asking).toBeTruthy(); void choose;
  expect((await see()).task).not.toBeNull(); await op("plan", { paused: true }); expect((await see()).task).toBeNull(); expect((await brief({ ...ws, role: "editor" } as never, me, ["career"], now)).points).toEqual([]); expect((await pathView(w)).asking).toBeTruthy();
});
it("the plan ticks from what is recorded, a missed day takes nothing away and one task is enough", async () => {
  await op("item.save", work()); await op("profile", { name: "C", headline: "Dev", about: "", email: "", phone: "", links: [] }); await op("cv.make"); expect((await see()).plan.current).toBe(1); await op("skill", { name: "SQL", level: "learning" }); let v = await see(); expect(v.plan.steps[0]!.done).toBe(true); expect(v.plan.current).toBe(2);
  const k = v.task!.key; await op("task", { key: k, state: "later" }); v = await see(); expect(v.task!.key).not.toBe(k); expect(v.doneToday).toBe(false); await op("task", { key: v.task!.key, state: "done" }); expect((await see()).doneToday).toBe(true); const later = (await view(me, TZ, new Date("2027-02-20T09:00:00Z")))!; expect(later.plan).toMatchObject({ day: 48 }); expect(later.plan.steps[0]!.done).toBe(true); expect(later.doneToday).toBe(false);
  await op("plan", { days: 180, skip: 2 }); v = await see(); expect(v.plan.steps[5]!.to).toBe(180); expect(v.plan.current).toBe(3); await op("plan", { open: 2 }); expect((await see()).plan.current).toBe(2);
});
