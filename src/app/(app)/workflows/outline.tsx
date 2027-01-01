import { allSteps, dateOnText, EVENTS, type DefinitionT, type Step, type TriggerT } from "@/workflows/definition";

export const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
export const OP: Record<string, string> = { is: "is", is_not: "is not", contains: "contains", more_than: "is more than", less_than: "is less than", empty: "is empty", not_empty: "is not empty" };
export const starts = (t: TriggerT) => (t.kind === "manual" ? "You start it" : t.kind === "schedule" ? `${t.days.length === 7 ? "Every day" : t.days.map((d) => DAYS[d - 1]).join(", ")} at ${t.time}` : t.kind === "date" ? `${dateOnText(t.on)} at ${t.time}` : t.kind === "every" ? `Every ${t.hours} hour${t.hours === 1 ? "" : "s"}` : t.kind === "event" ? EVENTS[t.event] : "Another service starts it");
/** {{steps.plan.text}} reads as [Write the plan: text]. */
export const friendly = (t: string, d: DefinitionT) => { const m = new Map(allSteps([...d.steps, ...d.onFail]).map((s) => [s.id, s.title])); return t.replace(/\{\{\s*([^{}]+?)\s*\}\}/g, (_x, p: string) => { const [r, id, ...rest] = p.split("."); return r === "steps" ? `[${m.get(id!) ?? id}${rest.length ? `: ${rest.join(" ")}` : ""}]` : r === "trigger" ? `[start: ${[id, ...rest].join(" ")}]` : `[${p}]`; }); };

export const aboutStep = (s: Step, f: (t: string) => string) => s.kind === "tool" ? Object.entries(s.input).filter(([, v]) => v !== "").map(([k, v]) => `${k}: ${f(typeof v === "string" ? v : JSON.stringify(v))}`).join(", ") : s.kind === "agent" ? f(s.task) : s.kind === "if" ? (s.left ? `If ${f(s.left)} ${OP[s.op]} ${f(s.right)}` : "") : s.kind === "each" ? (s.list ? `For each of ${f(s.list)}, at most ${s.max}` : "") : s.kind === "wait" ? `Wait ${s.minutes} minutes` : s.kind === "listen" ? `Wait until: ${EVENTS[s.event]}, at most ${s.hours} hours` : s.kind === "ask" ? f(s.question) : s.kind === "stop" ? f(s.reason) : "At the same time";
const MARK: Record<Step["kind"], string> = { tool: "Tool", agent: "Agent", ask: "You", if: "If", each: "Each", parallel: "Both", wait: "Wait", listen: "Wait", stop: "End" };
export const Mark = ({ kind }: { kind: Step["kind"] }) => <span aria-hidden className={`mt-0.5 w-12 shrink-0 self-start rounded-[6px] py-0.5 text-center text-xs font-medium ${kind === "ask" ? "bg-ember/15 text-ember" : "bg-white/10"}`}>{MARK[kind]}</span>;
/** The line that leads from one step to the next. */
export const Line = () => <span aria-hidden className="ml-9 block h-4 w-px bg-line" />;
export const sidesOf = (s: Step): { label: string; steps: Step[] }[] => (s.kind === "if" ? [{ label: "Then", steps: s.then }, { label: "Otherwise", steps: s.else }] : s.kind === "each" ? [{ label: "For each one", steps: s.steps }] : s.kind === "parallel" ? s.branches.map((steps, i) => ({ label: `Branch ${i + 1}`, steps })) : []);

export function Outline({ d, names }: { d: DefinitionT; names: Record<string, string> }) {
  const f = (t: string) => friendly(t, d);
  const Map = ({ steps }: { steps: Step[] }) => steps.length ? <ol>{steps.map((s, i) => { const sides = sidesOf(s); return <li key={s.id}>{i > 0 && <Line />}
    <div className="flex gap-3 rounded-[12px] border border-line p-3"><Mark kind={s.kind} /><div className="min-w-0"><b className="font-medium">{s.title}</b>{"agent" in s && s.agent && <span className="text-sm text-muted"> ({names[s.agent] ?? "an agent that is not active"})</span>}<p className="whitespace-pre-wrap break-words text-sm text-muted">{aboutStep(s, f)}</p></div></div>
    {sides.length > 0 && <><Line /><div className={`grid gap-4 border-l border-line pl-3 ${sides.length > 1 ? "lg:grid-cols-2" : ""}`}>{sides.map((x) => <div key={x.label} className="min-w-0"><p className="mb-1 text-sm font-medium">{x.label}</p><Map steps={x.steps} /></div>)}</div></>}</li>; })}</ol> : <p className="text-sm text-muted">Nothing</p>;
  return <div className="mt-3 max-w-3xl"><p className="rounded-[12px] border border-line p-3"><b className="font-medium">Start:</b> {starts(d.trigger)}</p><Line /><Map steps={d.steps} />{d.onFail.length > 0 && <div className="mt-6"><p className="mb-1 font-medium">If it fails</p><Map steps={d.onFail} /></div>}</div>;
}
