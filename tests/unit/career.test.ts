import { DateTime } from "luxon";
import { describe, expect, it } from "vitest";
import { exercise, recommend, ROLES, SKILLS, skillsIn } from "@/career/catalogue";
import { buildCv, careful, dateIn, feedback, flags, letter, matchJob, post, questions, readPage, readText, searches, sortText, webLink, type Item, type Profile, type Skill } from "@/career/rules";
import { cvDocx, cvPdf, portfolioHtml } from "@/career/files";

const now = DateTime.fromISO("2027-01-04") as DateTime<true>, me: Profile = { name: "Chịdị Ọkáfọ̀r", headline: "Junior web developer", about: "I like small useful tools.", email: "chidi@example.com", phone: "", links: [] };
const item = (o: Partial<Item> = {}): Item => ({ id: "a", kind: "project", title: "Stock alert", org: "class project", from_month: "2026-09", to_month: "2026-11", problem: "A shop kept running out of bread.", did: "I built a page in React that warns when stock is low.", proof: "I tested it with last month's list.", hard: "My first alert sent the same reminder twice.", improve: "Add a weekly summary.", tools: ["React"], link: null, source: "typed", cleared: true, confirmed_at: new Date(), ...o });
const skills: Skill[] = [{ name: "React", level: "can", item_id: "a" }, { name: "Git", level: "can", item_id: null }, { name: "SQL", level: "learning", item_id: null }];

it("every role has skills with an exercise, and three are offered without placing one answer above the rest", () => {
  for (const r of ROLES) { expect(r.skills.length).toBeGreaterThan(2); for (const s of r.skills) { expect(SKILLS, `${r.key} ${s}`).toContain(s); expect(exercise(s)).not.toContain("that takes an hour"); } }
  const a = recommend({ likes: ["look"], skills: ["Figma"], phoneOnly: false }); expect(a).toHaveLength(3); expect(a.map((x) => x.role.key)).toContain("ux"); expect(a[0]!.because.join()).toMatch(/good|Figma/);
  for (const f of recommend({ likes: ["build"], skills: [], phoneOnly: true })) if (!f.role.phone) expect(f.but).toMatch(/computer/);
  expect(recommend({ likes: [], skills: [], phoneOnly: false })[0]!.because[0]).toMatch(/gave nothing/);
});
it("names a skill only when the words are there", () => {
  expect(skillsIn("We need ReactJS, Postgres and git.")).toEqual(expect.arrayContaining(["React", "SQL", "Git"])); expect(skillsIn("A digital shop with many rests")).toEqual([]); expect(skillsIn("Strong in Blender", ["Blender"])).toEqual(["Blender"]); expect(skillsIn("C++ and C# (.NET)", ["C++", "C#"])).toEqual(["C++", "C#"]);
});
describe("T27, T28: only confirmed facts, in the person's own words", () => {
  it("sorts a description without writing a sentence of its own", () => {
    const t = "The shop kept running out of bread. I built a small alert. I tested it with last month's list. My first alert sent the same reminder twice. Next time I would improve the text.", r = sortText(t);
    expect(r.did).toBe("I built a small alert."); expect(r.proof).toMatch(/tested/); expect(r.hard).toMatch(/twice/); expect(r.improve).toMatch(/Next time/); expect(r.problem).toMatch(/running out/);
    for (const v of [r.did, r.proof, r.hard, r.improve, r.problem]) expect(t).toContain(v);
  });
  it("leaves unconfirmed work out and never turns a project into a job", () => {
    const cv = buildCv(me, [item(), item({ id: "b", title: "Secret", confirmed_at: null })], skills); expect(cv.sections.map((s) => s.title)).toEqual(["Projects"]); expect(JSON.stringify(cv)).not.toContain("Secret"); expect(cv.skills).toEqual(["React", "Git"]);
    const text = `${JSON.stringify(cv)}${post(item(), "story")}${letter(me, { title: "Developer", org: "Bola", body: "React" }, [item()], skills)}`; expect(text).not.toMatch(/Experience|employ|years of|expert/i);
  });
  it("puts what a vacancy asks for first and changes no fact", () => {
    const two = [item({ id: "x", title: "Poster", tools: ["Figma"] }), item()], a = buildCv(me, two, skills), b = buildCv(me, two, skills, { job: { title: "React developer", body: "React and Git" } }); expect(b.sections[0]!.entries[0]!.title).toBe("Stock alert"); const sort = (c: typeof a) => c.sections[0]!.entries.map((e) => JSON.stringify(e)).sort(); expect(sort(a)).toEqual(sort(b));
  });
  it("takes keys, addresses and numbers out of everything that is shown", () => {
    const bad = item({ did: "I used sk-live1234567890abcdef and wrote to ada@client.com, 0803 123 4567.", problem: "Internal client list" }); for (const t of [post(bad, "story"), post(bad, "article"), JSON.stringify(buildCv(me, [bad], skills).sections), portfolioHtml(me, [bad])]) expect(t).not.toMatch(/sk-live|ada@client|0803/);
    expect(flags({ ...bad, cleared: false }).join(" ")).toMatch(/password or key.*email address.*someone else/s); expect(flags(item({ did: "I raised sales by 40%." }))[0]).toMatch(/40%/); expect(flags(item({ confirmed_at: null }))[0]).toMatch(/not confirmed/);
    expect(post(item(), "story").startsWith("My first alert sent the same reminder twice.")).toBe(true); expect(post(item({ hard: null }), "story")).not.toMatch(/wrong|twice/);
  });
  it("makes files that other programs can read", async () => {
    const cv = buildCv(me, [item({ title: "Ṣọ́ọ̀bù <alert> & more" })], skills), pdf = await cvPdf(cv), docx = cvDocx(cv), html = portfolioHtml(me, [item({ title: "<script>alert(1)</script>" })]);
    expect(pdf.subarray(0, 5).toString()).toBe("%PDF-"); expect(docx.subarray(0, 2).toString()).toBe("PK"); expect(docx.toString("utf8")).toContain("Ṣọ́ọ̀bù &lt;alert&gt; &amp; more"); expect(html).not.toContain("<script"); expect(html).not.toMatch(/src=|@import|chidi@/);
  });
});
describe("T29: reading and matching a vacancy", () => {
  const ld = (o: object) => `<html><head><title>Jobs | X</title><script type="application/ld+json">${JSON.stringify({ "@context": "https://schema.org", "@graph": [{ "@type": "JobPosting", title: "Junior Developer", hiringOrganization: { name: "Bola Foods" }, jobLocation: { address: { addressLocality: "Lagos", addressCountry: "NG" } }, validThrough: "2027-01-10T23:59", description: "<p>React &amp; SQL</p><ul><li>Hybrid</li></ul>", baseSalary: { currency: "NGN", value: { minValue: 200000, maxValue: 300000, unitText: "MONTH" } }, ...o }] })}</script></head></html>`;
  it("reads what an employer states for search engines", () => { expect(readPage(ld({}), now)).toMatchObject({ title: "Junior Developer", org: "Bola Foods", place: "Lagos, NG", mode: "hybrid", pay: "NGN 200000 to 300000 each month", closes_on: "2027-01-10", kind: "job" }); expect(readPage(ld({ employmentType: "INTERN", jobLocationType: "TELECOMMUTE" }), now)).toMatchObject({ kind: "internship", mode: "remote" }); });
  it("reads pasted text, and leaves a date open when it could mean two days", () => {
    expect(readText("Data Analyst Intern\nCompany: Ada Ltd\nLocation: Abuja\nRemote work.\nApply by 20 January 2027", now)).toMatchObject({ title: "Data Analyst Intern", org: "Ada Ltd", place: "Abuja", mode: "remote", kind: "internship", closes_on: "2027-01-20" });
    expect(dateIn("Deadline: 04/05/2027", now)).toBeNull(); expect(dateIn("Deadline: 25/01/2027", now)).toBe("2027-01-25"); expect(dateIn("Closes January 9th", now)).toBe("2027-01-09"); expect(dateIn("We began in March 2020", now)).toBeNull();
  });
  it("names evidence, gaps and what is not stated, and never a score", () => {
    const m = matchJob({ title: "Developer", body: "React, SQL and TypeScript. 2+ years.", pay: null, place: "Abuja", mode: "onsite", closes_on: null, eligible: null }, { skills, items: [item()], place: "Lagos", mode: "remote" });
    expect(m.have).toEqual([{ skill: "React", proof: "Stock alert" }]); expect(m.learning).toEqual(["SQL"]); expect(m.gaps).toEqual(["TypeScript"]); expect(m.unknown).toEqual(["the pay", "the closing date", "who may apply"]); expect(m.notes).toHaveLength(3); expect(JSON.stringify(m)).not.toMatch(/%|score/);
  });
  it("warns of a vacancy that asks for money or bank details", () => { expect(careful("Pay a processing fee of N5000 and send your BVN")).toHaveLength(2); expect(careful("We pay your training. Competitive salary.")).toEqual([]); });
  it("a letter leaves the sentence that only the person can write open", () => { const t = letter(me, { title: "Developer", org: "Bola", body: "React and SQL" }, [item()], skills); expect(t).toContain("[Say in one sentence why Bola"); expect(t).toContain("Stock alert"); expect(t).not.toContain("SQL"); });
});
it("T30: feedback is tied to the words of the answer", () => {
  const q = questions("Junior web developer", "web", [item()], skills, null); expect(q.map((x) => x.kind)).toEqual(expect.arrayContaining(["you", "work", "skill", "pressure", "company", "exercise", "pay"]));
  const good = feedback(q[1]!.text, "work", "The shop kept running out of bread every weekend and the owner was losing customers. I built the Stock alert with React and asked the owner which items matter. In the end they ordered in time.", [item()], false); expect(good.good.join()).toMatch(/I built the Stock alert/); expect(good.good.join()).toMatch(/In the end/); expect(good.better).toEqual([]);
  const bad = feedback(q[0]!.text, "you", "Um we basically did, um, like, many things and um sales went up 300%", [item()], true); expect(bad.better.join()).toMatch(/words.*“we”.*ended/s); expect(feedback("x", "work", `I built it. ${"um ".repeat(5)}`, [], true).better.join()).toMatch(/filler/);
  expect(feedback("What salary are you hoping for?", "pay", "Anything is fine for me really, whatever you think is good.", [], false).better.join()).toMatch(/range.*Anything/s);
});
it("accepts only plain web addresses", () => { expect(webLink("javascript:alert(1)")).toBeNull(); expect(webLink("https://a:b@c.com")).toBeNull(); expect(webLink("https://c.com/x")).toBe("https://c.com/x"); for (const [, u] of searches("Nurse & carer", "Lagos")) expect(u).toContain("Nurse"); });
