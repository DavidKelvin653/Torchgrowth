import Link from "next/link";
import { requireWs } from "@/lib/page";
import { q } from "@/lib/db";
import { academy, MIN_ACTIONS } from "@/agents/academy";
import { autoUsed, getPolicy, GRANTABLE, LEVEL_INFO, LEVELS } from "@/agents/autonomy";
import { AGENTS, AGENT_KEYS } from "@/agents/registry";
import { Badge, fmtDate } from "@/components/ui";
import { AutonomyForm } from "./autonomy";

export const metadata = { title: "Team" };
const pct = (x: number | null) => (x === null ? "—" : `${Math.round(x * 100)}%`);

export default async function Team() {
  const { ws } = await requireWs();
  const [policy, used, grades, off, custom] = await Promise.all([getPolicy(ws.id), autoUsed(ws.id), academy(ws.id), q<{ agent: string }>(`SELECT agent FROM agent_settings WHERE workspace_id=$1 AND NOT enabled`, [ws.id]), q<{ id: string; name: string; status: string; role: string }>(`SELECT a.id, a.name, a.status, v.config->>'role' role FROM custom_agents a JOIN custom_agent_versions v ON v.agent_id=a.id AND v.version=a.current_version WHERE a.workspace_id=$1 AND a.status <> 'archived' ORDER BY a.name`, [ws.id])]);
  const team = [...AGENT_KEYS.map((k) => ({ key: k as string, name: AGENTS[k].name, role: AGENTS[k].role, on: !off.some((o) => o.agent === k), href: "/ai" })), ...custom.map((c) => ({ key: `custom:${c.id}`, name: c.name, role: c.role, on: c.status === "active", href: `/builder?a=${c.id}` }))].map((a) => ({ ...a, g: grades.find((g) => g.agent === a.key) })).sort((a, b) => (b.g?.actions ?? 0) - (a.g?.actions ?? 0));
  return (
    <>
      <h1 className="text-3xl font-semibold tracking-tight">Your team</h1>
      <section className="mt-6" aria-label="Autonomy">
        <AutonomyForm policy={{ level: policy.level, grantedTools: policy.granted_tools, maxAutoPerDay: policy.max_auto_per_day, missionTokenCap: policy.mission_token_cap, activeFrom: policy.active_from?.slice(0, 5) ?? null, activeTo: policy.active_to?.slice(0, 5) ?? null }} levels={LEVELS.map((l) => ({ id: l, ...LEVEL_INFO[l] }))} grantable={Object.entries(GRANTABLE).map(([id, label]) => ({ id, label }))} />
        {policy.expired && <p role="status" className="mt-2 text-sm text-warn">Your earlier authorisation ended, so agents are back to Operator.</p>}
        {policy.expires_at && !policy.expired && <p className="mt-2 text-sm text-muted">Authorised until {fmtDate(policy.expires_at, ws.timezone)}. {used} of {policy.max_auto_per_day} unattended actions used in 24 hours.</p>}
      </section>
      <section className="mt-12"><h2 className="text-xl font-semibold">Agent Academy</h2><p className="mt-1 text-sm text-muted">Measured over 30 days: tool success, finished tasks and how often you approve. A score needs {MIN_ACTIONS} actions.</p>
        <ul className="mt-3 divide-y divide-line border-y border-line">{team.map((a) => (
          <li key={a.key} className="grid gap-x-6 gap-y-2 py-4 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
            <div className="min-w-0"><p className="flex items-center gap-2"><Link href={a.href} className="font-semibold hover:text-ember">{a.name}</Link>{!a.on && <Badge>off</Badge>}</p><p className="text-sm text-muted">{a.role}</p>{a.g?.lesson && <p className="mt-1 text-sm text-warn">{a.g.lesson}</p>}</div>
            {a.g?.actions ? <dl className="grid grid-cols-5 gap-4 text-right text-sm">{[["Score", a.g.score ?? "—"], ["Reliable", pct(a.g.reliability)], ["Tasks", pct(a.g.taskSuccess)], ["Approved", pct(a.g.approval)], ["Cost", `$${a.g.costUsd.toFixed(2)}`]].map(([k, v]) => <div key={k}><dt className="text-xs text-muted">{k}</dt><dd className="font-medium">{v}</dd></div>)}</dl> : <p className="text-sm text-muted">No recent activity</p>}
          </li>))}</ul></section>
    </>
  );
}
