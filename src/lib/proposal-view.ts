import { AGENTS, type AgentKey } from "@/agents/registry";
import type { ProposalRow } from "@/domain/proposals";
import type { ProposalView } from "@/components/proposal-card";

export const agentName = (key: string) => AGENTS[key as AgentKey]?.name ?? (key.startsWith("custom:") ? "Custom agent" : key.startsWith("ext:") ? key.slice(4) : key);
export const proposalView = (p: ProposalRow): ProposalView => ({
  id: p.id, title: p.title, agent: agentName(p.agent), discovered: p.discovered, prepared: p.prepared, why: p.why, impact: p.impact, resources: p.resources, risks: p.risks, risk: p.risk_class, rank: Math.round(Number(p.rank)), evidence: p.evidence, scores: p.scores, status: p.status, note: p.owner_note,
  action: p.action.type === "mission" ? "Approve and start" : p.action.type === "publish_page" || p.action.type === "publish_site" ? "Approve and publish" : "Accept", preview: p.action.type === "publish_page" ? `/pages?p=${p.action.pageId}` : p.action.type === "publish_site" ? `/pages?s=${p.action.siteId}` : null, tokens: p.action.type === "mission" ? p.action.maxTokens : null,
});
