import { q } from "@/lib/db";

/**
 * Agent Academy: scores each agent on what it actually did in 30 days. A score needs MIN_ACTIONS actions, because a
 * percentage from two calls means nothing. Lessons are suggestions for the owner; agents never change their own rules.
 */
export const MIN_ACTIONS = 10;
export type Grade = { agent: string; actions: number; reliability: number | null; approval: number | null; decided: number; tasks: number; taskSuccess: number | null; consults: number; blocked: number; tokens: number; costUsd: number; score: number | null; lesson: string | null };

export async function academy(workspaceId: string): Promise<Grade[]> {
  const [calls, tasks, usage, decided] = await Promise.all([
    q<{ agent: string; ok: number; bad: number; denied: number; consults: number }>(`SELECT agent, count(*) FILTER (WHERE status='ok')::int ok, count(*) FILTER (WHERE status IN ('error','invalid'))::int bad, count(*) FILTER (WHERE status='denied')::int denied, count(*) FILTER (WHERE tool='consult_agent' AND status='ok')::int consults FROM agent_tool_calls WHERE workspace_id=$1 AND created_at > now() - interval '30 days' GROUP BY agent`, [workspaceId]),
    q<{ agent: string; done: number; failed: number }>(`SELECT agent, count(*) FILTER (WHERE status='done')::int done, count(*) FILTER (WHERE status='failed')::int failed FROM mission_tasks WHERE workspace_id=$1 AND finished_at > now() - interval '30 days' GROUP BY agent`, [workspaceId]),
    q<{ agent: string; tokens: string; cost: string }>(`SELECT agent, COALESCE(sum(input_tokens+output_tokens),0)::text tokens, COALESCE(sum(cost_usd),0)::text AS cost FROM ai_usage WHERE workspace_id=$1 AND agent IS NOT NULL AND created_at > now() - interval '30 days' GROUP BY agent`, [workspaceId]),
    q<{ agent: string; yes: number; no: number }>(`SELECT agent, count(*) FILTER (WHERE yes)::int yes, count(*) FILTER (WHERE NOT yes)::int AS no FROM (SELECT agent, status IN ('approved','executed','failed') yes FROM agent_approvals WHERE workspace_id=$1 AND decided_at > now() - interval '30 days' AND status<>'expired' UNION ALL SELECT agent, status IN ('approved','executed') FROM proposals WHERE workspace_id=$1 AND decided_at > now() - interval '30 days' AND origin='agent' AND status IN ('approved','executed','rejected')) x GROUP BY agent`, [workspaceId]),
  ]);
  const ids = new Set([...calls, ...tasks, ...usage, ...decided].map((r) => r.agent));
  return [...ids].map((agent) => {
    const c = calls.find((x) => x.agent === agent), t = tasks.find((x) => x.agent === agent), u = usage.find((x) => x.agent === agent), d = decided.find((x) => x.agent === agent);
    const tried = (c?.ok ?? 0) + (c?.bad ?? 0), nt = (t?.done ?? 0) + (t?.failed ?? 0), nd = (d?.yes ?? 0) + (d?.no ?? 0);
    const reliability = tried ? c!.ok / tried : null, taskSuccess = nt ? t!.done / nt : null, approval = nd ? d!.yes / nd : null;
    const actions = tried + nt + nd;
    const parts = [[reliability, 0.4], [taskSuccess, 0.35], [approval, 0.25]].filter((p): p is [number, number] => p[0] !== null);
    const score = actions >= MIN_ACTIONS && parts.length ? Math.round((parts.reduce((n, [v, w]) => n + v * w, 0) / parts.reduce((n, [, w]) => n + w, 0)) * 100) : null;
    const lesson = nd >= 5 && approval! < 0.5 ? "You reject most of its requests. Add what you expect to Business DNA." : tried >= MIN_ACTIONS && reliability! < 0.7 ? "Many tool calls fail. Check its connections or give it a stronger model." : (c?.denied ?? 0) >= 5 ? "It often tries actions it is not allowed to take. Clarify its role." : null;
    return { agent, actions, reliability, approval, decided: nd, tasks: nt, taskSuccess, consults: c?.consults ?? 0, blocked: c?.denied ?? 0, tokens: Number(u?.tokens ?? 0), costUsd: Number(u?.cost ?? 0), score, lesson };
  }).sort((a, b) => (b.score ?? -1) - (a.score ?? -1) || b.actions - a.actions);
}
