import { z } from "zod";
import { AppError } from "@/lib/errors";
import { isMonthDay, monthDayText } from "@/lib/month-day";

/** A workflow is data, never code: typed steps with limits, checked before it is saved and again before it is switched on. */
export const EVENTS = { message_received: "A customer writes", customer_added: "A new customer is saved", form_submitted: "Someone fills in a form", order_confirmed: "An order is confirmed", order_paid: "An order is paid", order_ready: "An order is ready", order_delivered: "An order is delivered", invoice_paid: "An invoice is paid", ticket_opened: "A support ticket is opened" } as const;
export type EventName = keyof typeof EVENTS;
/** What a later step can use from what started the workflow. */
export const EVENT_FIELDS: Record<EventName, string[]> = {
  message_received: ["text", "customer", "contactId", "threadId", "channel"], customer_added: ["customer", "contactId", "source"], form_submitted: ["answers", "customer", "contactId"],
  order_confirmed: ["number", "customer", "contactId", "orderId"], order_paid: ["number", "customer", "contactId", "orderId"], order_ready: ["number", "customer", "contactId", "orderId"], order_delivered: ["number", "customer", "contactId", "orderId"],
  invoice_paid: ["number", "customer", "contactId", "invoiceId"], ticket_opened: ["subject", "customer", "contactId", "ticketId"],
};
const event = z.enum(Object.keys(EVENTS) as [EventName, ...EventName[]]);
/** "2027-01-01" is one day, "01-01" that day every year, "31" that day every month (a shorter month uses its last day). */
export const isDateOn = (s: string) => /^(0[1-9]|[12]\d|3[01])$/.test(s) || isMonthDay(s) || (/^20\d{2}-\d{2}-\d{2}$/.test(s) && isMonthDay(s.slice(5)) && !Number.isNaN(Date.parse(s)) && new Date(s).toISOString().startsWith(s));
export const dateOnText = (s: string) => (s.length === 2 ? `Every month on day ${+s}` : s.length === 5 ? `Every year on ${monthDayText(s)}` : `Once, on ${monthDayText(s.slice(5))} ${s.slice(0, 4)}`);
const Trigger = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("manual") }).strict(),
  z.object({ kind: z.literal("schedule"), time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/), days: z.array(z.number().int().min(1).max(7)).min(1).max(7) }).strict(),
  z.object({ kind: z.literal("date"), time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/), on: z.string().refine(isDateOn, "Choose a day that exists") }).strict(),
  z.object({ kind: z.literal("every"), hours: z.number().int().min(1).max(720) }).strict(),
  z.object({ kind: z.literal("event"), event }).strict(),
  z.object({ kind: z.literal("webhook") }).strict(),
]);
export type TriggerT = z.infer<typeof Trigger>;

const base = { id: z.string().regex(/^[a-z][a-z0-9_]{0,29}$/, "Step names use small letters, digits and _"), title: z.string().trim().min(1).max(100) };
const agent = z.string().max(60), text = z.string().trim().min(1).max(4000), onError = z.enum(["stop", "continue"]).default("stop"), retries = z.number().int().min(0).max(3).default(0);
const value = z.union([z.string().max(4000), z.number(), z.boolean(), z.null(), z.array(z.unknown()).max(50), z.record(z.string(), z.unknown())]);
export type Step =
  | { id: string; title: string; kind: "tool"; tool: string; agent?: string; input: Record<string, unknown>; retries: number; onError: "stop" | "continue" }
  | { id: string; title: string; kind: "agent"; agent?: string; task: string; answer: "text" | "yesno"; retries: number; onError: "stop" | "continue" }
  | { id: string; title: string; kind: "if"; left: string; op: (typeof OPS)[number]; right: string; then: Step[]; else: Step[] }
  | { id: string; title: string; kind: "each"; list: string; max: number; steps: Step[] }
  | { id: string; title: string; kind: "parallel"; branches: Step[][] }
  | { id: string; title: string; kind: "wait"; minutes: number }
  | { id: string; title: string; kind: "listen"; event: EventName; contact: string; hours: number }
  | { id: string; title: string; kind: "ask"; question: string; hours: number; onNo: "stop" | "go" }
  | { id: string; title: string; kind: "stop"; reason: string };
export const STEP_LIMIT = 40;
export const OPS = ["is", "is_not", "contains", "more_than", "less_than", "empty", "not_empty"] as const;
const Steps: z.ZodType<Step[]> = z.lazy(() => z.array(StepSchema).max(40)) as never;
const StepSchema: z.ZodType<Step> = z.lazy(() => z.discriminatedUnion("kind", [
  z.object({ ...base, kind: z.literal("tool"), tool: z.string().max(80), agent: agent.optional(), input: z.record(z.string(), value), retries, onError }).strict(),
  z.object({ ...base, kind: z.literal("agent"), agent: agent.optional(), task: text, answer: z.enum(["text", "yesno"]).default("text"), retries, onError }).strict(),
  z.object({ ...base, kind: z.literal("if"), left: text, op: z.enum(OPS), right: z.string().max(500).default(""), then: Steps, else: Steps }).strict(),
  z.object({ ...base, kind: z.literal("each"), list: text, max: z.number().int().min(1).max(50), steps: Steps }).strict(),
  z.object({ ...base, kind: z.literal("parallel"), branches: z.array(Steps).min(2).max(4) }).strict(),
  z.object({ ...base, kind: z.literal("wait"), minutes: z.number().int().min(1).max(43_200) }).strict(),
  z.object({ ...base, kind: z.literal("listen"), event, contact: z.string().max(200).default(""), hours: z.number().int().min(1).max(720) }).strict(),
  z.object({ ...base, kind: z.literal("ask"), question: text, hours: z.number().int().min(1).max(720).default(72), onNo: z.enum(["stop", "go"]).default("stop") }).strict(),
  z.object({ ...base, kind: z.literal("stop"), reason: z.string().trim().min(1).max(300) }).strict(),
])) as never;
export const Definition = z.object({
  goal: z.string().trim().max(500).default(""), agent, trigger: Trigger, steps: Steps, onFail: Steps.default([]),
  limits: z.object({ steps: z.number().int().min(1).max(300).default(100), tokens: z.number().int().min(1000).max(500_000).default(50_000), runsPerDay: z.number().int().min(1).max(500).default(50) }).strict().default({ steps: 100, tokens: 50_000, runsPerDay: 50 }),
}).strict();
export type DefinitionT = z.infer<typeof Definition>;

// ---- references: {{trigger.text}}, {{steps.find.data.0.name}}, {{item.name}} ---------------------------
/** {{first_name|there}} and the like belong to a message template and are filled in for each customer when it is sent, so they stay as they are. */
const TAG = "(?!\\s*(?:first_name|name|company|brand)\\s*[|}])", REF = new RegExp(`\\{\\{${TAG}\\s*([^{}]+?)\\s*\\}\\}`, "g"), ONLY = new RegExp(`^\\{\\{${TAG}\\s*([^{}]+?)\\s*\\}\\}$`), PATH = /^[A-Za-z0-9_-]+(\.[A-Za-z0-9_-]+)*$/;
export const refsIn = (v: unknown): string[] => (typeof v === "string" ? [...v.matchAll(REF)].map((m) => m[1]!) : Array.isArray(v) ? v.flatMap(refsIn) : v && typeof v === "object" ? Object.values(v).flatMap(refsIn) : []);
export type Scope = { trigger: unknown; steps: Record<string, unknown>; item?: unknown; number?: number; failure?: { message: string }; today: string };
export function look(scope: Scope, path: string): unknown {
  return path.split(".").reduce<unknown>((x, k) => (x !== null && typeof x === "object" && Object.hasOwn(x, k) ? (x as Record<string, unknown>)[k] : undefined), scope);
}
const asText = (v: unknown) => (typeof v === "string" ? v : JSON.stringify(v)).slice(0, 8000);
/** Fills in references. One that stands alone keeps its type. `missing` collects what was not there. */
export function fill<T>(v: T, scope: Scope, missing: string[], wrap: (s: string) => string = (s) => s): T {
  const get = (p: string) => { const x = look(scope, p); if (x === undefined) missing.push(p); return x; };
  if (typeof v === "string") {
    const only = ONLY.exec(v);
    if (only && wrap("") === "") return get(only[1]!) as T;
    return v.replace(REF, (_m, p: string) => { const x = get(p); return x === undefined || x === null ? "" : wrap(asText(x)); }) as T;
  }
  if (Array.isArray(v)) return v.map((x) => fill(x, scope, missing, wrap)) as T;
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, fill(x, scope, missing, wrap)])) as T;
  return v;
}
export function holds(left: unknown, op: (typeof OPS)[number], right: string): boolean {
  const l = left === null || left === undefined ? "" : typeof left === "object" ? JSON.stringify(left) : String(left), a = l.trim().toLowerCase(), b = right.trim().toLowerCase(), n = (x: string) => (x.trim() === "" ? NaN : Number(x.replace(/[₦$£€,\s]/g, "")));
  const none = a === "" || (Array.isArray(left) && !left.length);
  switch (op) { case "is": return a === b; case "is_not": return a !== b; case "contains": return b !== "" && a.includes(b); case "more_than": return n(a) > n(b); case "less_than": return n(a) < n(b); case "empty": return none; case "not_empty": return !none; }
}

/** Every rule that does not need the database: names, order of references, size and depth. */
export function checkDefinition(raw: unknown): DefinitionT {
  const bad = (m: string) => new AppError("WORKFLOW_INVALID", m, 422), p = Definition.safeParse(raw);
  if (!p.success) {
    // Name the step the way the owner does, not by its place in the data.
    const i = p.error.issues[0]!; let at: unknown = raw, title = ""; for (const k of i.path) { at = at && typeof at === "object" ? (at as Record<PropertyKey, unknown>)[k] : undefined; if (at && typeof at === "object" && typeof (at as { title?: unknown }).title === "string") title = (at as { title: string }).title; }
    throw bad(`${title ? `"${title}" is not complete: ` : ""}${String(i.path.findLast((k) => typeof k === "string") ?? "workflow")}: ${i.message}`);
  }
  const d = p.data, ids = new Set<string>(); let count = 0;
  if (!d.steps.length) throw bad("Add at least one step");
  const walk = (steps: Step[], known: Set<string>, depth: number, loop: boolean, failing: boolean) => {
    if (depth > 4) throw bad("Steps are nested too deeply");
    for (const s of steps) {
      if (ids.has(s.id)) throw bad(`Two steps are called "${s.id}"`); ids.add(s.id); if (++count > STEP_LIMIT) throw bad(`At most ${STEP_LIMIT} steps`);
      const own = s.kind === "tool" ? [s.input] : s.kind === "agent" ? [s.task] : s.kind === "if" ? [s.left, s.right] : s.kind === "each" ? [s.list] : s.kind === "listen" ? [s.contact] : s.kind === "ask" ? [s.question] : s.kind === "stop" ? [s.reason] : [];
      for (const r of own.flatMap(refsIn)) {
        const [root, name] = r.split("."), ok = PATH.test(r) && (root === "trigger" || root === "today" || (root === "steps" && known.has(name ?? "")) || (loop && (root === "item" || root === "number")) || (failing && r === "failure.message"));
        if (!ok) throw bad(`"${s.title}" uses {{${r}}}, which is not known at that point`);
      }
      if (s.kind === "if") { const a = new Set(known), b = new Set(known); walk(s.then, a, depth + 1, loop, failing); walk(s.else, b, depth + 1, loop, failing); for (const x of [...a, ...b]) known.add(x); if (!s.then.length && !s.else.length) throw bad(`"${s.title}" has no steps inside`); }
      else if (s.kind === "each") { if (!/^\{\{[^{}]+\}\}$/.test(s.list.trim())) throw bad(`"${s.title}" needs one list from an earlier step`); if (!s.steps.length) throw bad(`"${s.title}" has no steps inside`); walk(s.steps, new Set(known), depth + 1, true, failing); }
      else if (s.kind === "parallel") { const all = s.branches.map((b) => { if (!b.length) throw bad(`"${s.title}" has an empty branch`); const k = new Set(known); walk(b, k, depth + 1, loop, failing); return k; }); for (const k of all) for (const x of k) known.add(x); }
      known.add(s.id);
    }
  };
  const top = new Set<string>(); walk(d.steps, top, 1, false, false); walk(d.onFail, new Set(ids), 1, false, true);
  return d;
}
export function allSteps(steps: Step[]): Step[] { return steps.flatMap((s) => [s, ...(s.kind === "if" ? allSteps([...s.then, ...s.else]) : s.kind === "each" ? allSteps(s.steps) : s.kind === "parallel" ? s.branches.flatMap(allSteps) : [])]); }
