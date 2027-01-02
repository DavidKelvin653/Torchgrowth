import Link from "next/link";
import { Bot, CircleStop, Clock, FileText, Hand, Mail, MessageCircle, Repeat, Search, Split, UserPlus, Wrench, Zap, type LucideIcon } from "lucide-react";
import type { DefinitionT, Step } from "@/workflows/definition";
import { aboutStep, friendly, sidesOf, starts } from "./outline";

const W = 152, H = 62, GX = 28, GY = 22, PAD = 16;
type Node = { id: string; x: number; y: number; title: string; sub: string; ink: string; icon: LucideIcon }; type Edge = { from: string; to: string; label?: string };
const INK = { green: "#3ddc84", blue: "#4aa3f5", violet: "#a779e9", orange: "#ffa31a", pink: "#e0699a", gray: "#8b95a3" };
const face = (s: Step): [string, LucideIcon] => { switch (s.kind) {
  case "wait": case "listen": return [INK.violet, Clock]; case "ask": return [INK.orange, Hand]; case "if": return [INK.pink, Split]; case "each": return [INK.pink, Repeat]; case "parallel": return [INK.pink, Split]; case "stop": return [INK.gray, CircleStop]; case "agent": return [INK.blue, Bot];
  default: return [/send|mail|message|notify|reply|sms|whatsapp/.test(s.tool) ? INK.orange : INK.blue, /mail/.test(s.tool) ? Mail : /send|message|notify|reply|sms|whatsapp/.test(s.tool) ? MessageCircle : /find|list|search|look|get/.test(s.tool) ? Search : /draft|write|create/.test(s.tool) ? FileText : Wrench]; } };

/** Where every step stands: one after another to the right, and sides of a split above each other. */
export function layout(d: DefinitionT) {
  const nodes: Node[] = [], edges: Edge[] = [], f = (t: string) => friendly(t, d); type End = { id: string; label?: string };
  const deep = (steps: Step[]): number => Math.max(1, ...steps.map((s) => { const x = sidesOf(s); return x.length ? x.reduce((n, y) => n + deep(y.steps), 0) : 1; }));
  const put = (steps: Step[], x0: number, top: number, from: End[]): { x: number; ends: End[] } => { let x = x0, ends = from; const rows = deep(steps), mid = top + ((rows - 1) * (H + GY)) / 2;
    for (const s of steps) { const [ink, icon] = face(s); nodes.push({ id: s.id, x, y: mid, title: s.title, sub: s.kind === "wait" ? "" : aboutStep(s, f).split("\n")[0]!, ink, icon }); for (const e of ends) edges.push({ from: e.id, to: s.id, label: e.label }); ends = [{ id: s.id }]; x += W + GX;
      const sides = sidesOf(s); if (!sides.length) { if (s.kind === "stop") ends = []; continue; }
      const all = sides.reduce((n, y) => n + deep(y.steps), 0); let y = mid - ((all - 1) * (H + GY)) / 2, far = x; const out: End[] = [];
      for (const side of sides) { const r = put(side.steps, x + (s.kind === "if" ? 34 : 0), y, [{ id: s.id, label: s.kind === "if" ? (side.label === "Then" ? "Yes" : "No") : undefined }]); out.push(...r.ends); if (side.steps.length) far = Math.max(far, r.x); y += deep(side.steps) * (H + GY); }
      ends = out; x = far; }
    return { x, ends }; };
  nodes.push({ id: "", x: 0, y: ((deep(d.steps) - 1) * (H + GY)) / 2, title: d.trigger.kind === "event" ? starts(d.trigger) : "Start", sub: d.trigger.kind === "event" ? "This starts it" : starts(d.trigger), ink: INK.green, icon: d.trigger.kind === "event" ? (d.trigger.event === "customer_added" || d.trigger.event === "form_submitted" ? UserPlus : Zap) : d.trigger.kind === "schedule" || d.trigger.kind === "date" || d.trigger.kind === "every" ? Clock : Zap });
  const end = put(d.steps, W + GX, 0, [{ id: "" }]); return { nodes, edges, width: end.x - GX, height: deep(d.steps) * (H + GY) - GY };
}

/** The workflow as a picture. A tap on a step opens it for a change. The list of steps under it says the same in words. */
export function Canvas({ d, edit }: { d: DefinitionT; edit: string | null }) {
  const { nodes, edges, width, height } = layout(d), at = new Map(nodes.map((n) => [n.id, n])), high = Math.max(height + PAD * 2, 250), dy = (high - height) / 2;
  return <div tabIndex={0} role="group" aria-label={`Picture of the workflow: ${nodes.map((n) => n.title).join(", ")}`} className="flow overflow-x-auto rounded-b-[14px] border-t border-line"><div className="relative" style={{ width: width + PAD * 2, height: high }}>
    <svg aria-hidden width={width + PAD * 2} height={high} className="absolute inset-0 text-fg"><defs><marker id="flow-end" markerWidth="7" markerHeight="8" refX="5.5" refY="4" orient="auto"><path d="M1 1 5.5 4 1 7" fill="none" stroke="currentColor" strokeWidth="1.4" /></marker></defs>{edges.map((e, i) => { const a = at.get(e.from)!, b = at.get(e.to)!, x1 = a.x + W + PAD, y1 = a.y + H / 2 + dy, x2 = b.x + PAD - 2, y2 = b.y + H / 2 + dy, m = Math.max(x1 + 12, x2 - 22), r = Math.min(10, Math.abs(y2 - y1) / 2), s = y2 > y1 ? 1 : -1;
      return <g key={i}><path d={y1 === y2 ? `M${x1} ${y1}H${x2}` : `M${x1} ${y1}H${m - r}Q${m} ${y1} ${m} ${y1 + s * r}V${y2 - s * r}Q${m} ${y2} ${m + r} ${y2}H${x2}`} fill="none" stroke="currentColor" strokeWidth="1.8" markerEnd="url(#flow-end)" />{e.label && <text x={x2 - 20} y={y2 - 7} textAnchor="middle" fontSize="11.5" fill="currentColor">{e.label}</text>}</g>; })}</svg>
    {nodes.map((n) => { const inner = <><n.icon size={23} strokeWidth={1.9} aria-hidden /><span className="min-w-0"><span className="line-clamp-2 text-[13px] font-semibold leading-tight">{n.title}</span>{n.sub && <span className="block truncate text-[11.5px] leading-tight text-fg/80">{n.sub}</span>}</span></>, style = { left: n.x + PAD, top: n.y + dy, width: W, height: H, "--ink": n.ink } as React.CSSProperties, title = n.sub ? `${n.title}. ${n.sub}` : n.title;
      return edit ? <Link key={n.id || "start"} href={edit} title={title} style={style} className="flow-node">{inner}</Link> : <div key={n.id || "start"} title={title} style={style} className="flow-node">{inner}</div>; })}
  </div></div>;
}
