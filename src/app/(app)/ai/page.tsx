import { Cpu, ShieldCheck, Users } from "lucide-react";
import { requireWs } from "@/lib/page";
import { listProviders, agentSettings, listLimits, listModels } from "@/ai/config";
import { catalogue } from "@/ai/gateway";
import { builtinStatus } from "@/ai/builtin";
import { q, q1 } from "@/lib/db";
import { costReport, type CostLine } from "@/ai/costs";
import { usageReport } from "@/ai/engine";
import { PROVIDER_META } from "@/ai/providers";
import { AGENTS, AGENT_KEYS } from "@/agents/registry";
import { TOOLS } from "@/agents/tools";
import "@/agents/tools-ops";
import { Badge, Card, CardTitle, CapabilityBadge, Empty, PageHeader, fmtDate } from "@/components/ui";
import { AddLimit, AddProvider, AgentToggle, BudgetForm, DeleteLimit, ProviderActions } from "./forms";
import { AddModel, AgentModel, BuiltinToggle, CompareModels, DeleteModel } from "./gateway-forms";

export const metadata = { title: "AI Engine" };

const money = (x: number) => `$${x > 0 && x < 0.1 ? x.toFixed(4) : x.toFixed(2)}`;
const n = (x: number) => x.toLocaleString("en-GB");

export default async function AiEnginePage() {
  const { ws, user } = await requireWs();
  const [providers, report, settings, limits, models, cat, builtin] = await Promise.all([listProviders(ws.id), usageReport(ws.id), agentSettings(ws.id), listLimits(ws.id), listModels(ws.id), catalogue(ws.id), builtinStatus()]);
  const allowBuiltin = (await q1<{ allow_builtin: boolean }>(`SELECT allow_builtin FROM ai_budgets WHERE workspace_id=$1`, [ws.id]))?.allow_builtin ?? false;
  const [costs, members] = await Promise.all([costReport(ws.id), q<{ id: string; name: string }>(`SELECT u.id, u.email AS name FROM workspace_members m JOIN users u ON u.id=m.user_id WHERE m.workspace_id=$1 ORDER BY 2 LIMIT 100`, [ws.id])]);
  const catOptions = cat.map((c) => ({ ref: c.ref, label: `${c.label} (${c.tier}${c.vision ? ", images" : ""}${c.builtin ? ", built-in" : ""})` }));
  const { totals, budget, byAgent } = report;
  const setting = (k: string) => settings.find((s) => s.agent === k);
  const pct = (a: number, b: number) => (b > 0 ? Math.min(100, Math.round((a / b) * 100)) : 100);
  return (
    <>
      <PageHeader title="AI Engine" subtitle="One shared intelligence engine for all seven Torch agents. You bring the model: your own API keys or a local Ollama server. Torch Growth never pays for, or resells, AI usage." />
      <div className="grid gap-4 xl:grid-cols-[1fr_380px]">
        <Card>
          <CardTitle icon={<Cpu size={20} />} title="Model providers" subtitle="Tried in priority order. Automatic fallback only goes to providers you allow." />
          {providers.length ? (
            <ul className="space-y-2.5">{providers.map((p, i) => (
              <li key={p.id} className="rounded-[12px] border border-line p-3">
                <div className="flex flex-wrap items-center gap-2">
                  <b className="text-fg">{p.label}</b><Badge>{PROVIDER_META[p.kind].label}</Badge>
                  {i === 0 && p.enabled ? <Badge tone="ember">Preferred</Badge> : null}
                  {!p.enabled ? <Badge>Off</Badge> : p.fallback_allowed && i > 0 ? <Badge tone="info">Fallback allowed</Badge> : null}
                  <Badge tone={p.is_paid ? "warn" : "ok"}>{p.is_paid ? "Bills you per use" : "No per-call cost"}</Badge>
                  {p.last_check_ok === null ? <CapabilityBadge status="unavailable" label="Not checked" /> : <CapabilityBadge status={p.last_check_ok ? "ready" : "error"} label={p.last_check_ok ? "Reachable" : "Check failed"} />}
                </div>
                <p className="mt-1 text-sm text-muted">Light: <code>{p.light_model}</code> · Strong: <code>{p.strong_model}</code>{p.has_key ? " · key stored (encrypted)" : ""}{p.base_url ? <> · <span className="break-all">{p.base_url}</span></> : null}</p>
                {p.is_paid && (p.price_in_per_mtok === null || p.price_out_per_mtok === null) && <p className="text-xs text-warn">Add per-million-token prices to see cost estimates.</p>}
                {p.suspended_reason && <p role="alert" className="mt-1 rounded-[8px] border border-bad/40 bg-bad/10 p-2 text-xs"><b>Suspended by Guardian:</b> {p.suspended_reason} Turn it back on only after checking the provider.</p>}
                {p.last_check_detail && <p className="text-xs text-muted">Last check {p.last_check_at ? fmtDate(p.last_check_at, ws.timezone) : ""}: {p.last_check_detail}</p>}
                {models.filter((m) => m.provider_id === p.id).length > 0 && <ul className="mt-1.5 flex flex-wrap gap-1.5 text-xs">{models.filter((m) => m.provider_id === p.id).map((m) => (
                  <li key={m.id} className="flex items-center gap-1 rounded-full border border-line py-0.5 pl-2 pr-1"><code>{m.model_id}</code><span className="text-muted">{m.tier}{m.supports_vision ? " · images" : ""}{m.price_in_per_mtok ? ` · $${Number(m.price_in_per_mtok)}/${Number(m.price_out_per_mtok)}` : ""}</span><DeleteModel id={m.id} /></li>
                ))}</ul>}
                <ProviderActions id={p.id} enabled={p.enabled} fallbackAllowed={p.fallback_allowed} first={i === 0} isPaid={p.is_paid} />
              </li>
            ))}</ul>
          ) : <Empty title="No AI provider yet">Agents can't think until you add one. The cheapest option is a self-hosted Ollama server (no per-call cost). Tracking bots and all deterministic features keep working without AI.</Empty>}
          <div className="mt-4 border-t border-line pt-4"><AddProvider /></div>
          {providers.length > 0 && <div className="mt-4 border-t border-line pt-4"><p className="mb-2 text-sm font-semibold">Add a model to a provider</p><AddModel providers={providers.map((p) => ({ id: p.id, label: p.label }))} />
            <p className="mt-2 text-xs text-muted">Models are optional: without them each provider offers its light and strong model. Tier, image support and prices drive automatic routing: the cheapest authorised model that can do the task is used.</p></div>}
        </Card>
        <div className="space-y-4">
          <Card>
            <CardTitle title="Usage & budgets" subtitle="UTC day and month. Calls stop when a limit is reached." />
            <dl className="space-y-3 text-sm">
              <div><dt className="flex justify-between"><span>Tokens today</span><b>{n(totals.dayTokens)} / {n(budget.daily_token_limit)}</b></dt><dd className="mt-1 h-2 rounded-full bg-elevated"><div className="h-2 rounded-full bg-ember" style={{ width: `${pct(totals.dayTokens, budget.daily_token_limit)}%` }} /></dd></div>
              <div><dt className="flex justify-between"><span>Tokens this month</span><b>{n(totals.monthTokens)} / {n(Number(budget.monthly_token_limit))}</b></dt><dd className="mt-1 h-2 rounded-full bg-elevated"><div className="h-2 rounded-full bg-ember" style={{ width: `${pct(totals.monthTokens, Number(budget.monthly_token_limit))}%` }} /></dd></div>
              <div className="flex justify-between"><span>Estimated cost today / month</span><b>${totals.dayCost.toFixed(4)} / ${totals.monthCost.toFixed(4)}</b></div>
              {totals.unpricedCalls > 0 && <p className="text-xs text-warn">{totals.unpricedCalls} paid call(s) this month have no price set, so the cost shown is incomplete.</p>}
            </dl>
            <div className="mt-4 border-t border-line pt-4"><BudgetForm budget={{ dailyTokenLimit: budget.daily_token_limit, monthlyTokenLimit: Number(budget.monthly_token_limit), dailyCostLimitUsd: budget.daily_cost_limit_usd === null ? null : Number(budget.daily_cost_limit_usd), monthlyCostLimitUsd: budget.monthly_cost_limit_usd === null ? null : Number(budget.monthly_cost_limit_usd), maxOutputTokens: budget.max_output_tokens }} /></div>
          </Card>
          <Card>
            <CardTitle title="This month by agent" />
            {byAgent.length ? <table className="w-full text-sm"><thead className="text-left text-xs text-muted"><tr><th className="py-1">Agent · model</th><th className="text-right">Calls</th><th className="text-right">Tokens</th></tr></thead><tbody>
              {byAgent.map((r) => <tr key={`${r.agent}-${r.model}`} className="border-t border-line"><td className="py-1.5"><span className="font-medium">{r.agent ? AGENTS[r.agent as keyof typeof AGENTS]?.name ?? r.agent : "System"}</span><br /><code className="text-xs text-muted">{r.model}</code>{r.blocked ? <span className="text-xs text-warn"> · {r.blocked} blocked by budget</span> : null}{r.errors ? <span className="text-xs text-bad"> · {r.errors} failed</span> : null}</td><td className="text-right">{r.calls}</td><td className="text-right">{n(Number(r.tokens))}</td></tr>)}
            </tbody></table> : <p className="text-sm text-muted">No AI calls yet.</p>}
          </Card>
        </div>
      </div>
      <div className="mt-4 grid grid-cols-1 gap-4 xl:grid-cols-2">
        <Card>
          <CardTitle title="Built-in models" subtitle="Models funded by whoever runs this installation. Off unless the server enables them and sets an installation-wide monthly spending cap." />
          <p className="text-sm"><Badge tone={builtin.enabled ? "ok" : "muted"}>{builtin.enabled ? "Available" : "Off"}</Badge> <span className="text-muted">{builtin.reason}</span></p>
          {builtin.enabled && user.role === "owner" && <BuiltinToggle allow={allowBuiltin} />}
          <p className="mt-2 text-xs text-muted">Credentials for built-in models stay on the server and are never shown. Consumer subscriptions (e.g. a chat app plan) do not include API access; built-in models use API keys the installation owner pays for.</p>
        </Card>
        <Card>
          <CardTitle title="Compare models" subtitle="Send one prompt to 2–3 models and compare answers, tokens and cost. Counts against your budgets." />
          {cat.length >= 2 ? <CompareModels options={catOptions} /> : <p className="text-sm text-muted">Needs at least two models in the catalogue.</p>}
        </Card>
      </div>
      <Card className="mt-4"><CardTitle title="What AI costs you this month" subtitle="Counted at every call to a model. Reminders, reports, bots, schedules, sums and look-ups run without AI." />
        <p className="text-sm"><b className="text-lg text-fg">{money(costs.cost)}</b> so far{costs.limit !== null ? <> of your limit of {money(costs.limit)}</> : <>. <span className="text-warn">No spending limit for the month is set. Set one above.</span></>}{costs.pace !== null && costs.cost > 0 ? `. At this pace the month comes to about ${money(costs.pace)}.` : ""}</p>
        {costs.jobs.length ? <div className="mt-3 grid gap-6 md:grid-cols-3">{([["By job", costs.jobs], ["By studio", costs.studios], ["By person", costs.people]] as [string, CostLine[]][]).map(([t, l]) => <div key={t} className="min-w-0 text-sm"><p className="mb-1 font-semibold">{t}</p><ul className="divide-y divide-line">{l.map((x) => <li key={x.key} className="flex justify-between gap-3 py-1.5"><span className="min-w-0">{x.name}<span className="block text-xs text-muted">{n(x.asks)} {x.asks === 1 ? "call" : "calls"} · {n(x.tokens)} tokens</span></span><span className="shrink-0 tabular-nums">{money(x.cost)}</span></li>)}</ul></div>)}</div> : <p className="mt-2 text-sm text-muted">No AI was used this month.</p>}
      </Card>
      <Card className="mt-4"><CardTitle title="Where it went this month" subtitle="AI use of departments and missions, and the tools your agents used most." />
        <div className="grid gap-6 md:grid-cols-3">{([["Departments", report.byDepartment], ["Missions", report.byMission]] as const).map(([t, l]) => <div key={t} className="min-w-0 text-sm"><p className="mb-1 font-semibold">{t}</p>{l.length ? <ul className="divide-y divide-line">{l.map((r, i) => <li key={i} className="flex justify-between gap-3 py-1.5"><span className="min-w-0 truncate">{r.name}</span><span className="shrink-0 tabular-nums">{n(Number(r.tokens))} tokens{Number(r.cost) > 0 ? `, $${Number(r.cost).toFixed(2)}` : ""}</span></li>)}</ul> : <p className="text-muted">Nothing yet.</p>}</div>)}
          <div className="min-w-0 text-sm"><p className="mb-1 font-semibold">Tools</p>{report.byTool.length ? <ul className="divide-y divide-line">{report.byTool.map((r) => <li key={r.tool} className="flex justify-between gap-3 py-1.5"><span className="min-w-0 truncate">{TOOLS[r.tool]?.title ?? r.tool}</span><span className="shrink-0 tabular-nums">{n(r.calls)}{r.failed ? ` (${n(r.failed)} failed)` : ""}</span></li>)}</ul> : <p className="text-muted">Nothing yet.</p>}</div></div></Card>
      <Card className="mt-4">
        <CardTitle title="Extra limits" subtitle="Optional caps on top of the workspace budget, per person, agent or provider. Checked atomically before every model step, including calls already in flight." />
        {limits.length ? <ul className="mb-3 space-y-1.5 text-sm">{limits.map((l) => (
          <li key={l.id} className="flex flex-wrap items-center gap-2 rounded-[10px] border border-line p-2.5"><Badge>{l.scope === "user" ? "person" : l.scope}</Badge>
            <span className="min-w-0 flex-1 truncate">{l.scope === "agent" ? AGENTS[l.scope_key as keyof typeof AGENTS]?.name ?? l.name ?? l.scope_key : l.scope === "provider" ? providers.find((p) => p.id === l.scope_key)?.label ?? l.scope_key : l.scope_key === "*" ? "Each person" : l.name ?? l.scope_key}</span>
            <span className="text-xs text-muted">{[l.daily_tokens && `${n(Number(l.daily_tokens))} tokens/day`, l.monthly_tokens && `${n(Number(l.monthly_tokens))} tokens/month`, l.daily_cost_usd && `$${Number(l.daily_cost_usd).toFixed(2)}/day`, l.monthly_cost_usd && `$${Number(l.monthly_cost_usd).toFixed(2)}/month`].filter(Boolean).join(" · ")}</span>
            <DeleteLimit id={l.id} /></li>
        ))}</ul> : <p className="mb-3 text-sm text-muted">No extra limits.</p>}
        <AddLimit people={[{ id: "*", label: "Each person" }, ...members.map((m) => ({ id: m.id, label: m.name }))]} agents={AGENT_KEYS.map((k) => ({ id: k, label: AGENTS[k].name }))} providers={providers.map((p) => ({ id: p.id, label: p.label }))} />
      </Card>
      <Card className="mt-4">
        <CardTitle icon={<Users size={20} />} title="Torch agents" subtitle="Seven roles, one engine. Tool permissions are enforced by Guardian in code." />
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {AGENT_KEYS.map((k) => { const a = AGENTS[k]; const s = setting(k); return (
            <div key={k} className="min-w-0 rounded-[12px] border border-line p-3">
              <div className="flex items-center justify-between gap-2"><b>{a.name}</b><Badge tone={s?.enabled === false ? "muted" : "ok"}>{s?.enabled === false ? "Off" : "On"}</Badge></div>
              <p className="mt-1 text-sm text-muted">{a.role}</p>
              <p className="mt-2 text-xs text-muted">Tools: {a.tools.map((t) => TOOLS[t]?.title ?? t).join(" · ")}</p>
              <AgentModel agent={k} value={s?.model_ref ?? null} options={catOptions} />
              <AgentToggle agent={k} enabled={s?.enabled !== false} tier={(s?.tier_override as "light" | "strong" | null) ?? null} defaultTier={a.tier} actionLimit={s?.daily_action_limit ?? 30} />
            </div>
          ); })}
        </div>
        <p className="mt-3 flex items-start gap-2 text-xs text-muted"><ShieldCheck size={16} className="shrink-0 text-ok" /> Agents can never spend money. Changing automation needs your approval. Emergency stop blocks every agent action that changes something. Every tool call is logged.</p>
      </Card>
    </>
  );
}
