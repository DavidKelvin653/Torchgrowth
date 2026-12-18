import Link from "next/link";
import { Bot, Plug, ShieldCheck } from "lucide-react";
import { requireWs } from "@/lib/page";
import { q } from "@/lib/db";
import { listExternal, SCOPE_LABEL } from "@/agents/connect";
import { AGENTS, AGENT_KEYS } from "@/agents/registry";
import { Badge, Card, CardTitle, Empty, PageHeader, fmtDate } from "@/components/ui";
import { AddAgent, AgentControls, ApproveAgent } from "./forms";

export const metadata = { title: "Agent Connect" };
const TONE: Record<string, "ok" | "warn" | "bad" | "info" | "muted"> = { active: "ok", pending_approval: "warn", needs_review: "warn", disabled: "muted", rejected: "bad" };
const CLS: Record<string, "ok" | "warn" | "bad"> = { unique: "ok", overlapping: "warn", redundant: "bad" };

export default async function AgentConnect() {
  const { ws } = await requireWs();
  const agents = await listExternal(ws.id);
  const disabled = new Set((await q<{ agent: string }>(`SELECT agent FROM agent_settings WHERE workspace_id=$1 AND NOT enabled`, [ws.id])).map((r) => r.agent));
  return (
    <>
      <PageHeader title="Agent Connect" subtitle="Bring your own AI agents (REST or MCP) into the Torch team. Torch inspects them, compares them with the agents you already have, tests them, and only activates them after you approve. They run on their own servers; Torch never runs their code." />
      <div className="grid gap-4 xl:grid-cols-[380px_minmax(0,1fr)]">
        <div className="min-w-0 space-y-4">
          <Card><CardTitle icon={<Plug size={20} />} title="Add a custom agent" subtitle="Give its Torch manifest (URL or JSON). It is inspected and installed switched off." /><AddAgent /></Card>
          <Card>
            <CardTitle icon={<Bot size={20} />} title="Native agents" />
            <ul className="space-y-1 text-sm">{AGENT_KEYS.map((k) => <li key={k} className="flex items-center gap-2"><span className="min-w-0 flex-1 truncate">{AGENTS[k].name}</span><Badge tone={disabled.has(k) ? "muted" : "ok"}>{disabled.has(k) ? "off" : "on"}</Badge></li>)}</ul>
            <p className="mt-2 text-xs text-muted">Models and switches: <Link className="text-ember underline" href="/ai">AI Engine</Link>.</p>
          </Card>
          <Card>
            <CardTitle icon={<ShieldCheck size={20} />} title="How external agents are kept safe" />
            <ul className="list-disc space-y-1 pl-5 text-sm text-muted">
              <li>HTTPS only; redirects, private networks and cloud metadata addresses are refused.</li>
              <li>They receive only the data you grant, an opaque brand token instead of IDs, and signed requests.</li>
              <li>API keys are encrypted and never shown to AI models; responses that echo them are discarded.</li>
              <li>Rate, time and monthly spending limits; every call is logged; the emergency stop pauses them.</li>
              <li>Their answers are treated as untrusted data and can never run Torch tools or publish.</li>
              <li>If an agent changes its manifest, it is switched off until you approve it again.</li>
            </ul>
          </Card>
        </div>
        <div className="min-w-0 space-y-4">
          {agents.length ? agents.map((a) => {
            const insp = a.inspection;
            return (
              <Card key={a.id}>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="grid size-11 shrink-0 place-items-center rounded-[12px] border border-[#2dd4bf]/50 bg-[#2dd4bf]/10 text-xl" aria-hidden>{a.icon}</span>
                  <div className="min-w-0 flex-1"><b className="block truncate text-lg">{a.name}</b><span className="text-xs text-muted">@{a.handle} · {a.protocol.toUpperCase()} · {new URL(a.endpoint).host}</span></div>
                  <Badge tone={TONE[a.status]}>{a.status.replace("_", " ")}</Badge>
                  {a.last_health_at && <Badge tone={a.last_health_ok ? "ok" : "bad"}>{a.last_health_ok ? "healthy" : "unhealthy"} · {fmtDate(a.last_health_at, ws.timezone)}</Badge>}
                </div>
                {a.description && <p className="mt-2 text-sm text-muted">{a.description}</p>}
                <p className="mt-2 text-sm"><b>Verdict: {insp.verdict}.</b> {insp.reasons.join(" ")}</p>
                <div className="mt-3 grid gap-3 lg:grid-cols-2">
                  <div className="min-w-0"><p className="mb-1 text-xs font-semibold uppercase tracking-wider text-muted">Capabilities vs. your agents</p>
                    <ul className="space-y-1 text-sm">{insp.capabilities.map((c) => <li key={c.id} className="flex flex-wrap items-center gap-1.5"><Badge tone={CLS[c.classification]}>{c.classification}</Badge><span>{c.title}</span><span className="text-xs text-muted">{Math.round(c.overlapScore * 100)}% overlap{c.closest ? ` with ${c.closest}` : ""}</span></li>)}</ul></div>
                  <div className="min-w-0"><p className="mb-1 text-xs font-semibold uppercase tracking-wider text-muted">Compatibility tests</p>
                    <ul className="space-y-1 text-sm">{insp.tests.map((t) => <li key={t.name}><span className={t.ok ? "text-ok" : "text-bad"}>{t.ok ? "✓" : "✗"}</span> {t.name}: <span className="text-muted">{t.detail}</span></li>)}</ul></div>
                </div>
                <details className="mt-2 text-sm"><summary className="cursor-pointer text-muted">Security, cost and permissions</summary>
                  <ul className="mt-1 list-disc pl-5 text-muted">{insp.security.map((x) => <li key={x}>{x}</li>)}<li>{insp.cost}</li>
                    <li>Requests data: {a.manifest.permissions.length ? a.manifest.permissions.map((p) => SCOPE_LABEL[p]).join(", ") : "none"}</li>
                    {a.status === "active" && <li>Granted: {a.granted_scopes.length ? a.granted_scopes.map((p) => SCOPE_LABEL[p as keyof typeof SCOPE_LABEL]).join(", ") : "nothing"} · tools: {a.allowed_tools.join(", ") || "none"} · {a.rate_per_hour}/hour{a.monthly_cost_limit_usd ? ` · ≤ $${a.monthly_cost_limit_usd}/month` : ""}</li>}
                    {a.exception_reason && <li>Exception: {a.exception_reason}</li>}</ul></details>
                <p className="mt-2 text-xs text-muted">Last 30 days: {a.calls30} calls · {a.errors30} failed · ${Number(a.cost30 ?? 0).toFixed(2)} declared cost</p>
                {["pending_approval", "needs_review"].includes(a.status) && <ApproveAgent agent={{ id: a.id, protocol: a.protocol, permissions: a.manifest.permissions.map((p) => ({ id: p, label: SCOPE_LABEL[p] })), tools: a.manifest.tools.map((t) => t.name),
                  capabilities: insp.capabilities.map((c) => ({ id: c.id, title: c.title, redundant: c.classification === "redundant" })), paid: Number(a.per_call_usd) > 0 }} />}
                <AgentControls id={a.id} status={a.status} />
              </Card>
            );
          }) : <Card><Empty title="No external agents yet">Add one with its manifest. Example: <code>{`{"schema":"torch-agent/1","name":"…","protocol":"rest","endpoint":"https://…","capabilities":[…]}`}</code>. See docs/agent-connect.md.</Empty></Card>}
        </div>
      </div>
    </>
  );
}
