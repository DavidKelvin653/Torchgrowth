import { rulesText, SegmentRules } from "@/domain/customers";
import { TOOLS, type AgentTool } from "@/agents/tools";
import { allSteps, dateOnText, EVENTS, refsIn, type DefinitionT, type Step, type TriggerT } from "./definition";

/**
 * What a workflow really does, told from its steps and not by the model that wrote it. The owner reads this text, so it can never
 * promise something that is not in the workflow. `gapsOf` compares the steps with what the owner asked for.
 */
type ToolT = Pick<AgentTool<unknown>, "id" | "title" | "permission" | "sensitive">;
type Find = (id: string) => ToolT | undefined;
const native: Find = (id) => TOOLS[id];
const DAYS = ["", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"], list = (l: string[]) => (l.length < 2 ? l.join("") : `${l.slice(0, -1).join(", ")} and ${l.at(-1)}`), low = (s: string) => (/^[A-Z][a-z]/.test(s) ? s[0]!.toLowerCase() + s.slice(1) : s);
export function whenText(t: TriggerT): string {
  if (t.kind === "schedule") return t.days.length === 7 ? `Every day at ${t.time}` : t.days.join() === "1,2,3,4,5" ? `Every working day at ${t.time}` : `Every ${list([...t.days].sort().map((d) => DAYS[d]!))} at ${t.time}`;
  if (t.kind === "date") return `${dateOnText(t.on)} at ${t.time}`;
  return t.kind === "every" ? (t.hours === 1 ? "Every hour" : `Every ${t.hours} hours`) : t.kind === "event" ? `When this happens: ${low(EVENTS[t.event])}` : t.kind === "webhook" ? "When another service calls it" : "When you start it";
}
const audience = (input: Record<string, unknown>) => { const r = SegmentRules.safeParse(input.rules); return r.success ? rulesText(r.data) : input.everyone === true ? "everyone who agreed to get messages" : ""; };
function stepText(s: Step, find: Find): string {
  switch (s.kind) {
    case "tool": { const t = find(s.tool), who = audience(s.input), what = `${t?.title ?? s.tool}${who ? ` (${who})` : ""}`; return t?.sensitive ? `asks for your yes, then: ${what}` : t?.permission === "read" ? `looks up: ${what}` : `prepares: ${what}`; }
    case "agent": return s.answer === "yesno" ? `lets AI judge: ${s.title}` : `lets AI write: ${s.title}`;
    case "ask": return `asks you: ${s.title}`; case "wait": return `waits ${s.minutes >= 1440 ? `${Math.round(s.minutes / 1440)} day(s)` : s.minutes >= 60 ? `${Math.round(s.minutes / 60)} hour(s)` : `${s.minutes} minutes`}`;
    case "listen": return `waits up to ${s.hours} hours for: ${low(EVENTS[s.event])}`; case "stop": return `stops: ${s.reason}`;
    case "if": return `only if it fits (${s.title}): ${s.then.map((x) => stepText(x, find)).join("; ") || "nothing"}${s.else.length ? `; otherwise: ${s.else.map((x) => stepText(x, find)).join("; ")}` : ""}`;
    case "each": return `for each one: ${s.steps.map((x) => stepText(x, find)).join("; ")}`; case "parallel": return s.branches.flat().map((x) => stepText(x, find)).join("; ");
  }
}
/** How often one run asks an AI model. A loop counts as many times as it may turn. */
export const aiCalls = (steps: Step[]): number => steps.reduce((n, s) => n + (s.kind === "agent" ? 1 : s.kind === "if" ? Math.max(aiCalls(s.then), aiCalls(s.else)) : s.kind === "each" ? s.max * aiCalls(s.steps) : s.kind === "parallel" ? s.branches.reduce((m, b) => m + aiCalls(b), 0) : 0), 0);
export function describeWorkflow(d: DefinitionT, find: Find = native): string {
  const ai = aiCalls(d.steps); return `${whenText(d.trigger)} Torch ${d.steps.map((s) => stepText(s, find)).join(", then ")}. ${ai ? `AI is used ${ai === 1 ? "once" : `up to ${ai} times`} each time.` : "It runs without AI, so it costs nothing in AI use."}`;
}

const ORDER_NOTE = "It starts when an order is confirmed, not when a customer first writes. Orders that customers ask for in a chat wait for your yes on Today without any workflow";
const NOT_BOUGHT = /\b(not|n['’]?t|never|no|stopped|without)\b[^.]{0,30}\b(bought|buy|buying|order(ed|ing)?|purchas\w*|patronis\w*)\b|\bwin.?back\b|\b(lapsed|inactive|dormant|old) (customers|clients|buyers)\b/i, SEND = /\b(send|message|email|e-mail|write to|text them|remind|greet|tell)\b/i;
/** Things missing between what was asked and what the steps do. Each sentence says what to change, so a model can repair it and an owner can read it. */
export function gapsOf(d: DefinitionT, asked: string, find: Find = native): string[] {
  const steps = allSteps(d.steps), out: string[] = [], own = (s: Step): unknown => (s.kind === "tool" ? s.input : s.kind === "agent" ? s.task : s.kind === "if" ? [s.left, s.right] : s.kind === "each" ? s.list : s.kind === "listen" ? s.contact : s.kind === "ask" ? s.question : s.kind === "stop" ? s.reason : "");
  const used = new Set([...steps, ...allSteps(d.onFail)].flatMap((s) => refsIn(own(s))).filter((r) => r.startsWith("steps.")).map((r) => r.split(".")[1]!)), tools = steps.filter((s): s is Extract<Step, { kind: "tool" }> => s.kind === "tool"), has = (re: RegExp) => tools.some((s) => re.test(s.tool));
  for (const s of tools) {
    if (find(s.tool)?.permission === "read" && !used.has(s.id)) out.push(`"${s.title}" looks something up, but no later step uses or shows it. To show it to the owner use tell_owner`);
    if (/_create_campaign$/.test(s.tool) && !s.input.segmentId && !s.input.rules && s.input.everyone !== true) out.push(`"${s.title}" does not say which customers get the message. Give it rules`);
    if (/_draft_template$/.test(s.tool) && has(/_(request_send|create_campaign)$/)) out.push(`"${s.title}" makes new wording each time, and wording must be approved before it can be sent. Use ${s.tool.startsWith("mail") ? "mail_send_group with the whole text" : "wa_send_group with an approved template"} instead`);
  }
  for (const s of steps) if (s.kind === "agent" && !used.has(s.id)) out.push(`What "${s.title}" writes is not used or shown to anyone. To show it to the owner use tell_owner with {{steps.${s.id}.text}} as text`);
  if (has(/_create_campaign$/) && !has(/_(request_send|send_group)$/)) out.push("It prepares a message to a group but never asks to send it. Use mail_send_group or wa_send_group");
  const rules = JSON.stringify(tools.map((s) => s.input));
  if (NOT_BOUGHT.test(asked) && !/notBoughtForDays/.test(rules)) out.push("The owner means customers who have not bought for some time, but no step picks only those. Use the rule notBoughtForDays");
  // Words that never change are written once, now. Asking a model again every morning costs money and gives the same text.
  const reads = new Map(tools.map((s) => [s.id, s.tool])), fixed = /^(list_products|business_dna|list_accounts)$/;
  for (const s of steps) if (s.kind === "agent" && s.answer === "text" && tools.some((t) => /_(send_group|draft_template)$/.test(t.tool) && refsIn(t.input).some((r) => r.startsWith(`steps.${s.id}.`))) && refsIn(s.task).every((r) => r === "today" || fixed.test(reads.get(r.split(".")[1] ?? "") ?? ""))) out.push(`"${s.title}" would ask AI for the same words every time. Write the text now, straight into the message`);
  if (SEND.test(asked) && !has(/_(send_group|request_send|remind|reply|send)$|^tell_owner$/) && !steps.some((s) => s.kind === "ask")) out.push("It never sends anything and never shows you a message to send");
  const at = d.trigger, daily = at.kind === "schedule" && at.days.length === 7;
  if (/\bbirthdays?\b/i.test(asked) && !A_DAY.test(asked)) {
    if (!/birthdayOn/.test(rules)) out.push('The owner means customers on their birthday, but no step picks only those. Use the rule birthdayOn with the value "today"');
    if (!daily) out.push("Birthdays can be on any day, so start it every day: start.kind schedule with the days 1 to 7");
  } else if (A_DAY.test(asked) && ["schedule", "every", "manual"].includes(at.kind)) out.push("The owner means a date. Use start.kind date, with date MM-DD for every year, DD for every month or YYYY-MM-DD for one day");
  if (MOVING.test(asked) && !A_DAY.test(asked) && at.kind !== "manual") out.push("This feast is on another day every year and Torch does not know the day. Use start.kind manual, or choose the date yourself");
  if (ASKS.test(asked) && !steps.some((s) => s.kind === "ask" || (s.kind === "tool" && find(s.tool)?.sensitive))) out.push("The owner wants to be asked first, but no step asks. Add an ask step");
  if (/\bnew order\b/i.test(asked) && d.trigger.kind === "event" && d.trigger.event === "order_confirmed") out.push(ORDER_NOTE);
  for (const s of tools) if (s.tool === "tell_owner" && /\.data\s*\}\}/.test(JSON.stringify(s.input))) out.push(`"${s.title}" would show you raw data. Use a report, or the summary of the step`);
  return [...new Set(out)];
}
/**
 * "Look up what sells, then show it" is one report that ordinary software writes well. The look-up step goes, and its raw data is taken out of the text.
 * Only at the top level, and only when no other step uses the look-up.
 */
const AS_REPORT: Record<string, string> = { invoice_list: "who_owes_me", stock_to_reorder: "low_stock", customers_waiting: "customers_waiting", bills_overview: "bills_to_pay", sales_by_item: "best_sellers", orders_list: "open_orders" };
export function withReports(steps: Step[]): Step[] {
  const tell = steps.filter((s): s is Extract<Step, { kind: "tool" }> => s.kind === "tool" && s.tool === "tell_owner"); if (tell.length !== 1) return steps;
  const t = tell[0]!, at = steps.indexOf(t), reports = new Set(Array.isArray(t.input.reports) ? (t.input.reports as string[]) : []); let text = typeof t.input.text === "string" ? t.input.text : "";
  const gone = steps.slice(0, at).filter((s) => {
    if (s.kind !== "tool" || !AS_REPORT[s.tool] || (s.tool === "invoice_list" || s.tool === "orders_list" ? (s.input.view ?? "open") !== "open" : false)) return false;
    const mine = new RegExp(`\\{\\{steps\\.${s.id}\\.[^}]*\\}\\}`, "g"); if (steps.some((o) => o !== s && refsIn(o === t ? { ...t.input, text: "" } : o).some((r) => r.startsWith(`steps.${s.id}.`)))) return false;
    text = text.replace(mine, "").trim(); reports.add(AS_REPORT[s.tool]!); return true;
  });
  return gone.length ? steps.filter((s) => !gone.includes(s)).map((s) => (s === t ? { ...t, input: { ...t.input, text, reports: [...reports].slice(0, 5) } } : s)) : steps;
}
/** A look-up whose answer no step uses does nothing. It is left out when the workflow does something without it. */
export function withoutIdle(steps: Step[], find: Find = native): Step[] {
  const rest = steps.filter((s) => !(s.kind === "tool" && find(s.tool)?.permission === "read" && !steps.some((o) => o !== s && refsIn(o).some((r) => r.startsWith(`steps.${s.id}.`)))));
  return rest.some((s) => s.kind === "ask" || (s.kind === "tool" && find(s.tool)?.permission !== "read")) ? rest : steps;
}
const MOVING = /\b(easter|eid|sallah|ramadan|mothers?['’]?s? day|fathers?['’]?s? day)\b/i, A_DAY = /\b(first|1st|\d{1,2}(st|nd|rd|th)?) (day )?(of )?(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)\w*|\b(jan|feb|mar|apr|jun|jul|aug|sep|oct|nov|dec)\w* \d{1,2}\b|\b(christmas|new year|valentine)\b|\bevery (month|year)\b|\b(monthly|yearly)\b/i, ASKS = /\b(ask me|after i (say|agree|approve)|let me (approve|decide|check)|if i (accept|agree))\b/i;
/** An agent whose text speaks of something it has no tool for. */
export function agentGaps(text: string, tools: string[]): string[] {
  const has = (re: RegExp) => tools.some((t) => re.test(t));
  return ([["WhatsApp", /whats ?app/i, /^(wa_|support_|customers_waiting|invoice_(send|remind))/], ["email", /\be-?mails?\b/i, /^(mail_|partner_|invoice_(send|remind)|support_)/], ["posting on social media", /\b(instagram|facebook|linkedin|tiktok)\b/i, /post|list_accounts|audience|growth/], ["bookings", /\b(book(s|ing)? (a |an |the )?(visits?|times?|appointments?)|appointments?)\b/i, /^booking_/]] as const)
    .filter(([, re, need]) => re.test(text) && !has(need)).map(([w]) => `Its description speaks of ${w}, but it has no tool for that yet`);
}
