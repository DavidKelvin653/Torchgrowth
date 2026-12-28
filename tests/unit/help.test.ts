import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ARTICLES, GROUPS, findHelp, helpFor } from "@/lib/help";
import { LESSONS, isOn, pick } from "@/lib/lessons";
import { ALL_PAGES } from "@/lib/nav-map";
import { answerBy, daysText, promiseText } from "@/lib/support-time";

const app = (() => { const out: string[] = [], walk = (d: string) => { for (const f of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, f.name); if (f.isDirectory()) { if (!p.includes("/help")) walk(p); } else if (/\.tsx?$/.test(f.name)) out.push(fs.readFileSync(p, "utf8")); } }; walk("src/app"); walk("src/components"); out.push(fs.readFileSync("src/lib/roles.ts", "utf8")); return out.join("\n").replace(/&apos;/g, "'"); })();
/** Buttons whose words are put together in the code. */
const BUILT: Record<string, string> = { "Save invoice": "`Save ${kind}`" };
/** The text of a button, tab, title or field: whole, between the marks that end a text in the code. */
const shown = (l: string) => (BUILT[l] ? app.includes(BUILT[l]) : false) || new RegExp(`[>"}\`]\\s*${l.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*[<"{\`]`).test(app);

describe("the help guide", () => {
  it("names only buttons, tabs and fields that are really in the app", () => {
    const labels = ARTICLES.flatMap((a) => [...a.steps, ...(a.good ?? [])].flatMap((s) => [...s.matchAll(/\*\*(.+?)\*\*/g)].map((m) => [a.id, m[1]!] as const)));
    expect(labels.length).toBeGreaterThan(50); expect(labels.filter(([, l]) => !shown(l))).toEqual([]);
    for (const a of ARTICLES) for (const s of [...a.steps, ...(a.good ?? [])]) expect(s.split("**").length % 2, `${a.id}: ${s}`).toBe(1);
  });
  it("opens real pages, and every group has something", () => {
    expect(new Set(ARTICLES.map((a) => a.id)).size).toBe(ARTICLES.length); for (const g of GROUPS) expect(ARTICLES.some((a) => a.group === g), g).toBe(true);
    for (const a of ARTICLES) { for (const p of a.pages) expect(p === "/mine" || ALL_PAGES.some((x) => x.href === p), p).toBe(true); if (a.open) { const p = a.open.href.split(/[?#]/)[0]!; const own = `src/app/(app)${p === "/" ? "" : p}/page.tsx`, file = p === "/money/new" ? "src/app/(app)/money/[id]/page.tsx" : own; expect(fs.existsSync(file), p).toBe(true);
      const view = /[?&](view|tab)=(\w+)/.exec(a.open.href); if (view) expect(fs.readFileSync(file, "utf8"), a.open.href).toMatch(new RegExp(`\\["${view[2]}", "`)); } }
  });
  it("finds the answer from the words people use", () => {
    for (const [ask, id] of [["how do I send an invoice", "invoice"], ["customer sent me transfer alert", "paid"], ["people owe me money", "reminders"], ["pay salary", "payroll"], ["did I make profit this month", "profit"], ["connect my whatsapp number", "whatsapp"], ["add my worker", "people"], ["I forgot my password", "password"], ["upload excel list", "list"], ["stop it now emergency", "stop"], ["rent and fuel expenses", "bills"], ["cancel my subscription", "plan"]] as const) expect(findHelp(ask).slice(0, 3).map((a) => a.id), ask).toContain(id);
    expect(findHelp("zebra quantum")).toEqual([]); expect(findHelp("")).toEqual([]); expect(findHelp("a".repeat(9000))).toEqual([]); expect(findHelp("invoice salary password", { staff: true }).every((a) => a.staff)).toBe(true);
  });
  it("shows help for the page someone came from, and nothing for a strange address", () => {
    expect(helpFor("/money/abc-1?x=1").map((a) => a.id)).toContain("paid"); expect(helpFor("/").map((a) => a.id)).toEqual(["agents"]); expect(helpFor("https://evil.test/money")).toEqual([]); expect(helpFor(undefined)).toEqual([]); expect(helpFor("/moneybag")).toEqual([]);
  });
});
describe("guided lessons", () => {
  const step = (on: string) => ({ on, title: "", text: "" }), there = (...l: number[]) => (n: number) => l.includes(n), five = [0, 1, 2, 3, 4].map(() => step("/a"));
  it("light only things that are in the app, on real pages", () => {
    for (const l of LESSONS) for (const s of l.steps) { const p = s.on.replace("/*", "/[id]").replace("/money/new", "/money/[id]"); expect(fs.existsSync(`src/app/(app)${p}/page.tsx`), s.on).toBe(true); if (typeof s.find?.text === "string") expect(shown(s.find.text) || app.includes(`"${s.find.text}"`) || app.includes(s.find.text.replace(/ \d$/, " {n + 1}")) || app.includes(s.find.text.replace(/ \d$/, " ${n + 1}")) || app.includes(s.find.text), `${l.id}: ${s.find.text}`).toBe(true); }
    expect(new Set(LESSONS.map((l) => l.id)).size).toBe(LESSONS.length);
  });
  it("follow the page: skip what is done, go back when a save was refused, and wait first", () => {
    expect(pick(five, 1, there(1, 3), false)).toBe(1); expect(pick(five, 1, there(3), false)).toBeNull(); expect(pick(five, 1, there(3, 4), true)).toBe(3); expect(pick(five, 3, there(0, 2), true)).toBe(2); expect(pick(five, 3, there(), true)).toBeNull();
    expect([isOn("/money", "/money"), isOn("/money/x", "/money"), isOn("/money/x", "/money/*"), isOn("/money/", "/money/*"), isOn("/moneybag", "/money/*")]).toEqual([true, false, true, false, false]);
  });
});
describe("the promised time", () => {
  const h = { days: [1, 2, 3, 4, 5], opens: "09:00", closes: "17:00", timezone: "Africa/Lagos", replyHours: 4 }, by = (t: string, o = {}) => answerBy(new Date(t), { ...h, ...o }).toISOString();
  it("counts only open hours", () => {
    expect(by("2026-12-28T09:30:00Z")).toBe("2026-12-28T13:30:00.000Z"); // Monday 10:30 in Lagos
    expect(by("2026-12-28T14:00:00Z")).toBe("2026-12-29T10:00:00.000Z"); // 2 hours left today, 2 tomorrow
    expect(by("2027-01-01T18:00:00Z")).toBe("2027-01-04T12:00:00.000Z"); // Friday evening, so Monday
    expect(by("2026-12-28T03:00:00Z", { replyHours: 72 })).toBe("2027-01-07T16:00:00.000Z");
  });
  it("is said in words", () => { expect(promiseText(h)).toBe("We answer within 4 hours while we are open: Monday to Friday, 09:00 to 17:00."); expect(daysText([6, 1])).toBe("Monday, Saturday"); expect(daysText([1, 2, 3, 4, 5, 6, 7])).toBe("every day"); });
});
