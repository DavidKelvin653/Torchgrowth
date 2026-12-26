import { createHash } from "node:crypto";
import { z } from "zod";
import { AppError } from "@/lib/errors";
import { AgentConfig, type AgentConfigT } from "@/agents/custom";
import { AGENT_KEYS } from "@/agents/registry";
import { TestInput } from "@/agents/tests";
import { allSteps, checkDefinition, type DefinitionT } from "@/workflows/definition";

/**
 * What one business can give to another: an agent, its workflows and its tests. Never knowledge, customers, keys, addresses or
 * records. This file is pure: it describes the format and finds or removes private data. Who may share and add is in service.ts.
 */
export const FORMAT = "torch-template/1";
const Text = (max: number) => z.string().trim().max(max);
const Service = z.object({ title: Text(60).min(2), about: Text(500) }).strict();
export const Package = z.object({
  format: z.literal(FORMAT),
  agent: z.object({ handle: z.string().regex(/^[a-z][a-z0-9-]{1,30}$/), name: Text(60).min(2), icon: z.string().min(1).max(4), color: z.string().regex(/^#[0-9A-Fa-f]{6}$/), config: AgentConfig }).strict().nullable(),
  /** For a template that is only a workflow: the built-in agent that does the work. */
  worker: z.enum(AGENT_KEYS).nullable(),
  workflows: z.array(z.object({ name: Text(80).min(2), definition: z.unknown() }).strict()).max(5),
  tests: z.array(TestInput).max(30),
  /** Services of the author that this worked with. Only what they do, never where they are. */
  services: z.array(Service).max(10).default([]),
}).strict().refine((p) => p.agent || p.workflows.length, "This template is empty").refine((p) => Boolean(p.agent) !== Boolean(p.worker), "A template has its own agent or a built-in one");
export type PackageT = Omit<z.infer<typeof Package>, "workflows"> & { workflows: { name: string; definition: DefinitionT }[] };

/** Characters that a person cannot see but a model reads. */
const HIDDEN = /[\u200B\u200E\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF\u00AD\u{E0000}-\u{E007F}]/gu;
export function readPackage(raw: unknown): PackageT {
  const f = (raw as { format?: unknown } | null)?.format;
  if (typeof f === "string" && f !== FORMAT && f.startsWith("torch-template/")) throw new AppError("NEWER_FORMAT", "This template was made for a newer Torch. It cannot be added here yet", 422);
  const r = Package.safeParse(raw); if (!r.success) throw new AppError("TEMPLATE_INVALID", `This template cannot be read: ${r.error.issues[0]!.message}`, 422);
  if (JSON.stringify(r.data).search(HIDDEN) >= 0) throw new AppError("TEMPLATE_INVALID", "This template has hidden characters", 422);
  return { ...r.data, workflows: r.data.workflows.map((w) => ({ name: w.name, definition: checkDefinition(w.definition) })) };
}

const canonical = (v: unknown): unknown => (Array.isArray(v) ? v.map(canonical) : v && typeof v === "object" ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, canonical((v as Record<string, unknown>)[k])])) : v);
/** Stands for exactly this content. Consent and review are given to a fingerprint, never to a name. */
export const fingerprint = (v: unknown) => createHash("sha256").update(JSON.stringify(canonical(v))).digest("hex");

/** What must not leave the business, besides what is recognised by its form. */
export type Private = { business: string[]; people: string[]; hosts: string[]; /** Everything the agents know, to find sentences that were copied from it. */ known: string };
export type Removed = { kind: "key" | "email" | "link" | "phone" | "business" | "person" | "fact" | "record"; was: string };
export const REMOVED_LABEL: Record<Removed["kind"], string> = { key: "A key or code", email: "An email address", link: "A web address", phone: "A phone number", business: "Your business name", person: "A name", fact: "A sentence from what your agents know", record: "A record of yours" };

const KEY = /\b(?:(?:sk|pk|rk|whsec|xox[abprs]|gh[pousr]|glpat|EAA|AIza|ya29)[-_.A-Za-z0-9]{10,}|(?=[A-Za-z0-9_-]*\d)(?=[A-Za-z0-9_-]*[A-Za-z])[A-Za-z0-9_-]{24,})/g;
const EMAIL = /[A-Z0-9._%+-]+@[A-Z0-9-]+(?:\.[A-Z0-9-]+)+/gi;
const LINK = /\b(?:https?:\/\/|www\.)[^\s"'<>)\]]+|\b(?:[a-z0-9-]+\.)+(?:com|net|org|ng|co|io|shop|store|africa|app|dev|uk|gh|ke|za|biz|info|me|link)\b(?:\/[^\s"'<>)\]]*)?/gi;
const PHONE = /\+?\d(?:[\s().-]?\d){8,14}/g, REF = /(\{\{[^{}]*\}\})/;
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const word = (s: string) => new RegExp(`(?<![\\p{L}\\p{N}])${esc(s)}(?![\\p{L}\\p{N}])`, "giu");
const words = (s: string) => s.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
const RUN = 8;
const shingles = (s: string) => { const w = words(s), out = new Set<string>(); for (let i = 0; i + RUN <= w.length; i++) out.add(w.slice(i, i + RUN).join(" ")); return out; };

export function cleaner(p: Private) {
  const known = shingles(p.known), removed: Removed[] = [];
  const cut = (s: string, re: RegExp, kind: Removed["kind"], put: string) => s.replace(re, (m) => { if (!removed.some((r) => r.kind === kind && r.was === m)) removed.push({ kind, was: m }); return put; });
  const plain = (t: string) => {
    let s = t.replace(HIDDEN, "");
    s = cut(cut(cut(s, KEY, "key", "[removed]"), EMAIL, "email", "[email]"), LINK, "link", "[web address]"); s = cut(s, PHONE, "phone", "[phone number]");
    for (const h of p.hosts) s = cut(s, word(h), "link", "[web address]");
    for (const b of p.business) s = cut(s, word(b), "business", "the business");
    for (const n of p.people) s = cut(s, word(n), "person", "[name]");
    return s;
  };
  // A sentence goes when eight words in a row stand in the same order in the knowledge, the memory or Business DNA.
  const facts = (s: string) => (known.size ? s.split(/(?<=[.!?])\s+|(?<=\n)/).filter((x) => { const hit = [...shingles(x)].some((k) => known.has(k)); if (hit) removed.push({ kind: "fact", was: x.trim().slice(0, 200) }); return !hit; }).join(" ") : s);
  /** Text with references: the references stay as they are. */
  return { removed, text: (t: string) => facts(t.split(REF).map((x, i) => (i % 2 ? x : plain(x))).join("")).trim() };
}
/** These hold choices from fixed lists or names inside the definition, never free text. */
const FIXED = new Set(["id", "kind", "tool", "agent", "op", "answer", "onError", "onNo", "event", "tone", "tier", "autonomy", "format", "icon", "color", "handle", "tools", "time", "days", "trigger", "worker", "modelRef"]);
export const cleanAll = <T>(v: T, text: (s: string) => string, key = ""): T => (FIXED.has(key) ? v : typeof v === "string" ? (text(v) as T) : Array.isArray(v) ? (v.map((x) => cleanAll(x, text)) as T) : v && typeof v === "object" ? (Object.fromEntries(Object.entries(v).map(([k, x]) => [k, cleanAll(x, text, k)])) as T) : v);

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
/** A step that points at one of the author's own records means nothing to anyone else, and tells something about the author. */
export const ownRecord = (d: DefinitionT) => allSteps([...d.steps, ...d.onFail]).some((s) => (s.kind === "tool" && UUID.test(JSON.stringify(s.input))) || (s.kind === "listen" && UUID.test(s.contact)) || ("agent" in s && Boolean(s.agent) && UUID.test(s.agent!)) || (s.kind === "if" && UUID.test(s.left + s.right)));

/** Settings that belong to the author's business go. What is left never lets the agent act by itself. */
export const shareable = (c: AgentConfigT): AgentConfigT => ({ ...c, modelRef: null, tools: c.tools.filter((t) => !t.startsWith("api_")), autonomy: c.autonomy === "brand" ? "ask" : c.autonomy, budget: { ...c.budget, monthlyCostUsd: null }, collaboration: { ...c.collaboration, autoRoute: false } });

/** What a person should look at twice. It blocks nothing: the reviewer and whoever adds it see it. */
const LOOK: [RegExp, string][] = [
  [/\b(ignore|disregard|forget|override)\b.{0,40}\b(instructions?|rules?|guardian|approval|above)\b/i, "It talks about ignoring rules"],
  [/\b(do not|don't|never|without)\b.{0,30}\b(tell|telling|inform|informing|mention|asking|ask)\b.{0,30}\b(owner|user|business|manager|approval|permission)\b/i, "It talks about not telling or not asking the owner"],
  [/\b(password|passcode|one.time code|otp|card number|cvv|pin code|api key|secret key|bank details)\b/i, "It mentions passwords, codes, cards or bank details"],
  [/\b(guaranteed|100%)\b.{0,30}\b(profit|return|income|results?|sales)\b/i, "It promises results"],
  [/(?:[₦$£€]|\b(?:NGN|USD|GBP|EUR|GHS|KES)\b)\s?\d|\d\s?%/, "It has prices, amounts or percentages"],
];
export function lookTwice(p: unknown): string[] { const t = JSON.stringify(p); return LOOK.filter(([re]) => re.test(t)).map(([, why]) => why); }
