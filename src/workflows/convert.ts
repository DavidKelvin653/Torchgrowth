import { z } from "zod";
import { AppError } from "@/lib/errors";
import { allSteps, EVENTS, isDateOn, OPS, type DefinitionT, type EventName, type Step, type TriggerT } from "./definition";
import type { Field } from "./service";

const isRef = (v: string) => /^\s*\{\{[^{}]+\}\}\s*$/.test(v);
/** Forms and models give text; a number, a yes/no or a list is made from it here. */
export function typed(v: unknown, f: Field | undefined): unknown {
  if (typeof v !== "string" || !f || isRef(v)) return v; const t = v.trim();
  if (f.type === "number" || f.type === "integer") return t !== "" && Number.isFinite(Number(t)) ? Number(t) : v; if (f.type === "boolean") return /^(true|yes)$/i.test(t);
  if (f.type === "array" || f.type === "object" || f.type === "any") { if (/^[[{]/.test(t)) try { return JSON.parse(t); } catch { return v; } if (f.type === "array") return t.split("\n").map((x) => x.trim()).filter(Boolean); } return v;
}
/** One flat list, because many models fail at nested structures. `inside` names the step it belongs to, `part` the side of it. */
export const FlatStep = z.object({ id: z.string(), title: z.string(), kind: z.string(), inside: z.string(), part: z.string(), tool: z.string(), input: z.array(z.object({ name: z.string(), value: z.string() })), text: z.string(), list: z.string(), left: z.string(), op: z.string(), right: z.string(), number: z.number(), event: z.string(), contact: z.string(), answer: z.string() });
export const FlatStart = z.object({ kind: z.string(), time: z.string(), days: z.array(z.number()), hours: z.number(), event: z.string(), date: z.string() });
export type FlatStepT = z.infer<typeof FlatStep>; export type FlatStartT = z.infer<typeof FlatStart>;
const EMPTY: FlatStepT = { id: "", title: "", kind: "", inside: "", part: "", tool: "", input: [], text: "", list: "", left: "", op: "", right: "", number: 0, event: "", contact: "", answer: "" };
const between = (n: number, lo: number, hi: number, d: number) => (Number.isFinite(n) && n > 0 ? Math.min(hi, Math.max(lo, Math.round(n))) : d);

export function startOf(s: FlatStartT): TriggerT {
  const ev = Object.hasOwn(EVENTS, s.event) ? (s.event as EventName) : null;
  const time = /^([01]\d|2[0-3]):[0-5]\d$/.test(s.time) ? s.time : "07:40", on = s.date.trim();
  if (s.kind === "date" || (s.kind === "schedule" && on && !s.days.length)) { if (!isDateOn(on)) throw new AppError("WORKFLOW_INVALID", `"${on.slice(0, 20)}" is not a day. Write YYYY-MM-DD for one day, MM-DD for every year or DD for every month`, 422); return { kind: "date", time, on }; }
  if (s.kind === "schedule") return { kind: "schedule", time, days: (([...new Set(s.days.filter((d) => Number.isInteger(d) && d >= 1 && d <= 7))].sort()) as number[]).concat(s.days.length ? [] : [1, 2, 3, 4, 5]) };
  if (s.kind === "every") return { kind: "every", hours: between(s.hours, 1, 720, 24) }; if (s.kind === "event" && ev) return { kind: "event", event: ev }; if (s.kind === "webhook") return { kind: "webhook" };
  if (s.kind === "manual") return { kind: "manual" }; throw new AppError("WORKFLOW_INVALID", `"${s.kind} ${s.event}" is not a known way to start`, 422);
}
export const flatStart = (t: TriggerT): FlatStartT => ({ kind: t.kind, time: t.kind === "schedule" || t.kind === "date" ? t.time : "", days: t.kind === "schedule" ? t.days : [], hours: t.kind === "every" ? t.hours : 0, event: t.kind === "event" ? t.event : "", date: t.kind === "date" ? t.on : "" });

export function toFlat(d: Pick<DefinitionT, "steps" | "onFail">): FlatStepT[] {
  const out: FlatStepT[] = [], text = (v: unknown) => (typeof v === "string" ? v : JSON.stringify(v));
  const walk = (steps: Step[], inside: string, part: string) => { for (const s of steps) {
    const b = { ...EMPTY, id: s.id, title: s.title, kind: s.kind, inside, part };
    out.push(s.kind === "tool" ? { ...b, tool: s.tool, input: Object.entries(s.input).map(([name, v]) => ({ name, value: text(v) })) } : s.kind === "agent" ? { ...b, text: s.task, answer: s.answer } : s.kind === "ask" ? { ...b, text: s.question, number: s.hours, answer: s.onNo } : s.kind === "if" ? { ...b, left: s.left, op: s.op, right: s.right } : s.kind === "each" ? { ...b, list: s.list, number: s.max } : s.kind === "wait" ? { ...b, number: s.minutes } : s.kind === "listen" ? { ...b, event: s.event, contact: s.contact, number: s.hours } : s.kind === "stop" ? { ...b, text: s.reason } : b);
    if (s.kind === "if") { walk(s.then, s.id, "then"); walk(s.else, s.id, "else"); } else if (s.kind === "each") walk(s.steps, s.id, ""); else if (s.kind === "parallel") s.branches.forEach((x, i) => walk(x, s.id, String(i + 1)));
  } };
  walk(d.steps, "", ""); walk(d.onFail, "", "fail"); return out;
}
export function fromFlat(flat: FlatStepT[], fields: (tool: string) => { list: Field[]; reads: boolean } | undefined, old?: DefinitionT): Pick<DefinitionT, "steps" | "onFail"> {
  const bad = (m: string) => new AppError("WORKFLOW_INVALID", m, 422), ids = new Map<string, string>(), before = new Map(old ? allSteps([...old.steps, ...old.onFail]).map((s) => [s.id, s]) : []);
  if (flat.length > 40) throw bad("At most 40 steps");
  for (const s of flat) { let id = s.id.toLowerCase().replace(/[^a-z0-9_]+/g, "_").replace(/^[^a-z]+/, "").slice(0, 26) || "step"; const b = id; for (let n = 2; [...ids.values()].includes(id); n++) id = `${b}_${n}`; if (ids.has(s.id)) throw bad(`Two steps are called "${s.id}"`); ids.set(s.id, id); }
  const ref = (t: string) => t.replace(/\{\{\s*steps\.([^.{}\s]+)/g, (m, x: string) => (ids.has(x) ? `{{steps.${ids.get(x)}` : m));
  for (const s of flat) if (s.inside && (!ids.has(s.inside) || !["if", "each", "parallel"].includes(flat.find((x) => x.id === s.inside)!.kind))) throw bad(`"${s.title}" is inside "${s.inside}", which is not a step that holds other steps`);
  let made = 0;
  const kids = (inside: string, part: (p: string) => boolean): Step[] => flat.filter((s) => s.inside === inside && part(s.part)).map((s) => {
    made++; const b = { id: ids.get(s.id)!, title: s.title.trim().slice(0, 100) || s.kind }, was = before.get(b.id), keep = was && was.kind === s.kind ? was : undefined;
    switch (s.kind) {
      case "tool": { const f = fields(s.tool), k = keep?.kind === "tool" && keep.tool === s.tool ? keep : undefined; return { ...b, kind: "tool", tool: s.tool, input: Object.fromEntries(s.input.filter((x) => x.value !== "").map((x) => [x.name, typed(ref(x.value), f?.list.find((y) => y.name === x.name))])), retries: k?.retries ?? (f?.reads ? 1 : 0), onError: k?.onError ?? "stop", ...(k?.agent ? { agent: k.agent } : {}) }; }
      case "agent": { const k = keep?.kind === "agent" ? keep : undefined; return { ...b, kind: "agent", task: ref(s.text), answer: s.answer === "yesno" ? "yesno" : "text", retries: k?.retries ?? 1, onError: k?.onError ?? "stop", ...(k?.agent ? { agent: k.agent } : {}) }; }
      case "ask": return { ...b, kind: "ask", question: ref(s.text), hours: between(s.number, 1, 720, 72), onNo: s.answer === "go" ? "go" : "stop" };
      case "if": if (!(OPS as readonly string[]).includes(s.op)) throw bad(`"${s.title}" has an unknown condition "${s.op}"`); return { ...b, kind: "if", left: ref(s.left), op: s.op as (typeof OPS)[number], right: ref(s.right), then: kids(s.id, (p) => p !== "else"), else: kids(s.id, (p) => p === "else") };
      case "each": return { ...b, kind: "each", list: ref(s.list), max: between(s.number, 1, 50, 10), steps: kids(s.id, () => true) };
      case "parallel": { const parts = [...new Set(flat.filter((x) => x.inside === s.id).map((x) => x.part))]; return { ...b, kind: "parallel", branches: parts.map((p) => kids(s.id, (x) => x === p)) }; }
      case "wait": return { ...b, kind: "wait", minutes: between(s.number, 1, 43_200, 60) };
      case "listen": if (!Object.hasOwn(EVENTS, s.event)) throw bad(`"${s.title}" waits for an unknown event "${s.event}"`); return { ...b, kind: "listen", event: s.event as EventName, contact: ref(s.contact), hours: between(s.number, 1, 720, 48) };
      case "stop": return { ...b, kind: "stop", reason: ref(s.text) || "Finished" };
      default: throw bad(`"${s.title}" has an unknown kind "${s.kind}"`);
    }
  });
  const out = { steps: kids("", (p) => p !== "fail"), onFail: kids("", (p) => p === "fail") }; if (made !== flat.length) throw bad("Some steps are inside each other in a circle"); return out;
}
