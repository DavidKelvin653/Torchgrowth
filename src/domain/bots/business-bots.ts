import fs from "node:fs";
import path from "node:path";
import { DateTime } from "luxon";
import { q, q1, tx } from "@/lib/db";
import { env } from "@/lib/env";
import { audit, notify } from "@/lib/audit";
import { checkCaption } from "@/content/validate";
import { computePlan, type PlanInput } from "../budget";
import { conversionStats } from "../conversions";
import { failedJobs } from "../ops";
import { loadBrand } from "../content";
import { syncGoogleAds } from "../ads-sync";
import { ready } from "./util";
import type { BotDefinition, Finding } from "./types";

/** Torch Conversion: first-party link clicks and recorded conversions (no tracking pixels, no personal data). */
export const conversionBot: BotDefinition = {
  key: "conversion", name: "Torch Conversion", purpose: "Measures clicks on Torch short links and recorded sales; flags links that get clicks but no sales.",
  defaultIntervalMinutes: 360, defaultDailyRunLimit: 6,
  async availability(ws) {
    const n = await q1<{ n: number }>(`SELECT count(*)::int n FROM tracked_links WHERE workspace_id=$1`, [ws]);
    return n?.n ? ready() : { status: "unavailable", detail: "Create a tracked link in Conversion Analytics first" };
  },
  async run(ctx) {
    const s7 = await conversionStats(ctx.workspaceId, 7);
    const s30 = await conversionStats(ctx.workspaceId, 30);
    const findings: Finding[] = [];
    for (const l of s30.links) {
      if (l.human_clicks >= 50 && l.conversions === 0)
        findings.push({ kind: "clicks_no_sales", severity: "warning", title: `${l.label || l.code}: ${l.human_clicks} clicks, no recorded sales (30 days)`, detail: "Check the landing page and price, or record sales you made through this link.", data: { linkId: l.id }, dedupeKey: `nosales:${l.id}` });
      if (l.clicks >= 20 && l.clicks - l.human_clicks >= l.clicks * 0.5)
        findings.push({ kind: "bot_clicks", severity: "info", title: `${l.label || l.code}: over half of clicks are link previews/bots`, detail: "These are excluded from conversion rates.", dedupeKey: `bots:${l.id}` });
    }
    const prevWeek = s30.totals.conversions - s7.totals.conversions;
    return { summary: `7 days: ${s7.totals.conversions} conversions, revenue ${s7.totals.revenue}; 30 days: ${s30.totals.conversions}. ${s30.links.length} tracked links.`, findings, state: { last7: s7.totals, prev23: prevWeek } };
  },
};

/** Torch Advertising: pacing, ROAS and cost per acquisition from recorded ad results. Never spends. */
export const advertisingBot: BotDefinition = {
  key: "advertising", name: "Torch Advertising", purpose: "Watches ad budget pacing, return on ad spend and cost per sale from your ad results. Never creates or funds ads.",
  defaultIntervalMinutes: 720, defaultDailyRunLimit: 4,
  async availability(ws) {
    const n = await q1<{ n: number }>(`SELECT count(*)::int n FROM ad_budget_plans WHERE workspace_id=$1`, [ws]);
    return n?.n ? ready() : { status: "unavailable", detail: "Create a plan in the Boost Centre first" };
  },
  async run(ctx) {
    const today = DateTime.fromJSDate(ctx.now, { zone: ctx.tz }).toISODate()!;
    const synced = await syncGoogleAds(ctx.workspaceId, ctx.tz).catch((e: Error) => ({ plans: 0, rows: 0, skipped: e.message }));
    const plans = await q<PlanInput & { id: string; name: string; currency: string }>(`SELECT * FROM ad_budget_plans WHERE workspace_id=$1 AND ends_on >= $2::date - 7`, [ctx.workspaceId, today]);
    const findings: Finding[] = [];
    for (const p of plans) {
      const rs = await q<{ spend: string; impressions: number | null; clicks: number | null; conversions: number | null; revenue: string | null }>(`SELECT spend, impressions, clicks, conversions, revenue FROM ad_results WHERE plan_id=$1`, [p.id]);
      const c = computePlan(p, rs, today);
      const revenue = rs.reduce((s, r) => s + Number(r.revenue ?? 0), 0);
      const roas = c.spent > 0 && rs.some((r) => r.revenue !== null) ? revenue / c.spent : null;
      if (c.pacing === "overspending") findings.push({ kind: "overspend", severity: "danger", title: `${p.name}: spending ahead of plan`, detail: c.advice.find((a) => a.includes("ahead of plan")) ?? "", data: { planId: p.id }, dedupeKey: `overspend:${p.id}:${today}` });
      if (roas !== null && roas < 1) findings.push({ kind: "low_roas", severity: "danger", title: `${p.name}: ROAS ${roas.toFixed(2)}, returning less than it costs`, detail: `${p.currency} ${revenue.toFixed(2)} revenue from ${p.currency} ${c.spent.toFixed(2)} spend. Pause or change targeting in the ad platform.`, data: { planId: p.id, roas }, dedupeKey: `roas:${p.id}:${today}` });
      if (c.cpa !== null && c.breakEvenCpa !== null && c.cpa > c.breakEvenCpa) findings.push({ kind: "cpa_above_breakeven", severity: "warning", title: `${p.name}: each sale costs more than it earns`, detail: c.advice[0] ?? "", data: { planId: p.id }, dedupeKey: `cpa:${p.id}:${today}` });
    }
    return { summary: `Synced ${synced.rows} Google Ads day(s)${"skipped" in synced && synced.skipped ? ` (${synced.skipped})` : ""}; checked ${plans.length} ad plan(s); ${findings.length} alert(s).`, findings };
  },
};

const DEFAULT_REPOS: Record<string, string> = { next: "vercel/next.js", "graphile-worker": "graphile/worker", sharp: "lovell/sharp", pdfkit: "foliojs/pdfkit", zod: "colinhacks/zod", pg: "brianc/node-postgres" };

/** Torch GitHub: security advisories and new releases for the open-source packages Torch Growth runs on. */
export const githubBot: BotDefinition = {
  key: "github", name: "Torch GitHub", purpose: "Checks GitHub's public advisory database and releases for the open-source packages Torch Growth is built on.",
  defaultIntervalMinutes: 1440, defaultDailyRunLimit: 2,
  availability: async () => ready(),
  async run(ctx) {
    const base = (env().NODE_ENV !== "production" && process.env.GITHUB_API_BASE_OVERRIDE) || "https://api.github.com";
    const headers: Record<string, string> = { Accept: "application/vnd.github+json", "User-Agent": "torch-growth-selfhosted", "X-GitHub-Api-Version": "2022-11-28", ...(env().GITHUB_TOKEN ? { Authorization: `Bearer ${env().GITHUB_TOKEN}` } : {}) };
    const pkg = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), "package.json"), "utf8")) as { dependencies: Record<string, string> };
    const repos = { ...DEFAULT_REPOS, ...((ctx.config.repos as Record<string, string> | undefined) ?? {}) };
    const findings: Finding[] = [];
    let checked = 0;
    for (const [name, repo] of Object.entries(repos)) {
      const installed = pkg.dependencies[name]?.replace(/^[\^~]/, "");
      if (!installed) continue;
      const adv = await fetch(`${base}/advisories?ecosystem=npm&affects=${encodeURIComponent(`${name}@${installed}`)}&per_page=20`, { headers, signal: AbortSignal.timeout(20000) });
      ctx.useUnits(1);
      if (adv.status === 403 || adv.status === 429) { findings.push({ kind: "github_rate_limit", severity: "info", title: "GitHub rate limit reached; remaining checks will run next time", dedupeKey: `rate:${ctx.now.toISOString().slice(0, 10)}` }); break; }
      if (adv.ok) for (const a of (await adv.json()) as { ghsa_id: string; summary: string; severity: string; html_url: string }[])
        findings.push({ kind: "security_advisory", severity: ["critical", "high"].includes(a.severity) ? "danger" : "warning", title: `${name}@${installed}: ${a.summary}`, detail: `${a.severity} severity (${a.ghsa_id}). Upgrade with pnpm and redeploy.`, data: { url: a.html_url, package: name }, dedupeKey: `ghsa:${a.ghsa_id}:${name}` });
      const rel = await fetch(`${base}/repos/${repo}/releases/latest`, { headers, signal: AbortSignal.timeout(20000) });
      ctx.useUnits(1);
      if (rel.ok) {
        const r = (await rel.json()) as { tag_name?: string; html_url?: string };
        const latest = (r.tag_name ?? "").replace(/^[a-z@/-]*v?/i, "");
        if (latest && latest.split(".")[0] !== installed.split(".")[0])
          findings.push({ kind: "major_release", severity: "info", title: `${name} ${latest} is available (installed ${installed})`, detail: "A major release can contain breaking changes. Upgrade deliberately and run the full test suite.", data: { url: r.html_url }, dedupeKey: `release:${name}:${latest}` });
      }
      checked++;
    }
    return { summary: `Checked ${checked} package(s) against GitHub advisories and releases; ${findings.filter((f) => f.kind === "security_advisory").length} advisories.`, findings };
  },
};

/**
 * Torch Guardian: safety watchdog. Its only automatic action is protective: it pauses a campaign after
 * three consecutive failed posts. It never publishes, resumes or widens anything.
 */
export const guardianBot: BotDefinition = {
  key: "guardian", name: "Torch Guardian", purpose: "Watches account health, failures, quotas, policy risks and other bots; pauses a campaign after repeated failures.",
  defaultIntervalMinutes: 30, defaultDailyRunLimit: 60,
  availability: async () => ready(),
  async run(ctx) {
    const findings: Finding[] = [];
    const ws = ctx.workspaceId;
    for (const c of await q<{ id: string; provider: string; display_name: string | null; status: string; token_expires_at: Date | null; refresh_ciphertext: string | null }>(
      `SELECT id, provider, display_name, status, token_expires_at, refresh_ciphertext FROM social_connections WHERE workspace_id=$1 AND provider <> 'mock' AND status <> 'DISCONNECTED'`, [ws])) {
      if (["REAUTH_REQUIRED", "ACCOUNT_MISMATCH"].includes(c.status)) findings.push({ kind: "account_attention", severity: "danger", title: `${c.provider} account ${c.display_name ?? ""} needs attention (${c.status.toLowerCase().replace("_", " ")})`, dedupeKey: `acct:${c.id}:${c.status}` });
      else if (c.token_expires_at && !c.refresh_ciphertext && c.token_expires_at.getTime() - ctx.now.getTime() < 3 * 864e5) findings.push({ kind: "token_expiring", severity: "warning", title: `${c.provider} access for ${c.display_name ?? "an account"} expires within 3 days`, dedupeKey: `exp:${c.id}:${c.token_expires_at.toISOString().slice(0, 10)}` });
    }
    const recon = await q1<{ n: number }>(`SELECT count(*)::int n FROM posts WHERE workspace_id=$1 AND status='NEEDS_RECONCILIATION'`, [ws]);
    if (recon?.n) findings.push({ kind: "reconcile", severity: "danger", title: `${recon.n} post(s) with unknown delivery: check the platform`, dedupeKey: `recon:${recon.n}` });
    const jobs = await failedJobs(10);
    if (jobs.length) findings.push({ kind: "failed_jobs", severity: "warning", title: `${jobs.length} background job(s) failed`, detail: jobs.map((j) => `${j.task_identifier}: ${j.last_error ?? ""}`).join(" | ").slice(0, 1500), dedupeKey: `jobs:${jobs[0]!.id}` });
    // Protective pause: 3 most recent finished campaign posts all failed.
    for (const camp of await q<{ id: string; name: string }>(`SELECT id, name FROM campaigns WHERE workspace_id=$1 AND status='ACTIVE'`, [ws])) {
      const last = await q<{ status: string }>(`SELECT status FROM posts WHERE campaign_id=$1 AND status IN ('FAILED','PROVIDER_ACCEPTED','VERIFIED','REAUTH_REQUIRED') ORDER BY updated_at DESC LIMIT 3`, [camp.id]);
      if (last.length === 3 && last.every((p) => p.status === "FAILED" || p.status === "REAUTH_REQUIRED")) {
        await tx(async (c) => {
          await q(`UPDATE campaigns SET status='PAUSED', updated_at=now() WHERE id=$1 AND status='ACTIVE'`, [camp.id], c);
          await audit({ workspaceId: ws, actor: "bot:guardian", action: "campaign.auto_pause", entityType: "campaign", entityId: camp.id, metadata: { reason: "3 consecutive failed posts" } }, c);
          await notify({ workspaceId: ws, severity: "danger", kind: "campaign_paused", message: `Guardian paused "${camp.name}" after 3 consecutive failed posts. Fix the cause, then resume it.`, entityType: "campaign", entityId: camp.id }, c);
        });
        findings.push({ kind: "campaign_paused", severity: "danger", title: `Paused "${camp.name}" after 3 failed posts in a row`, data: { campaignId: camp.id }, dedupeKey: `pause:${camp.id}:${ctx.now.toISOString().slice(0, 10)}` });
      }
    }
    // Policy: re-check pending content against the current brand rules.
    const brand = await loadBrand(ws);
    for (const p of await q<{ id: string; caption: string }>(`SELECT p.id, r.caption FROM posts p JOIN post_revisions r ON r.id=p.latest_revision_id WHERE p.workspace_id=$1 AND p.status IN ('SCHEDULED','AWAITING_APPROVAL','APPROVED')`, [ws])) {
      const chk = checkCaption(p.caption, [], null, brand.forbiddenClaims);
      if (!chk.ok) findings.push({ kind: "policy_risk", severity: "warning", title: "A pending post breaks your content rules", detail: chk.errors.join("; "), data: { postId: p.id }, dedupeKey: `policy:${p.id}` });
    }
    for (const qu of await q<{ provider: string; units: number; connection_id: string }>(`SELECT u.provider, u.units, u.connection_id FROM api_quota_usage u JOIN social_connections c ON c.id=u.connection_id WHERE c.workspace_id=$1 AND u.day >= current_date - 1`, [ws])) {
      const limit = qu.provider === "youtube" ? env().YOUTUBE_DAILY_QUOTA : null;
      if (limit && qu.units >= limit * 0.8) findings.push({ kind: "quota_high", severity: "warning", title: `${qu.provider} API quota ${Math.round((qu.units / limit) * 100)}% used today`, detail: "Uploads may wait until the daily reset (midnight Pacific Time for YouTube).", dedupeKey: `quota:${qu.connection_id}:${ctx.now.toISOString().slice(0, 10)}` });
    }
    for (const b of await q<{ bot: string; consecutive_failures: number; last_summary: string | null }>(`SELECT bot, consecutive_failures, last_summary FROM bots WHERE workspace_id=$1 AND enabled AND consecutive_failures >= 3 AND bot <> 'guardian'`, [ws]))
      findings.push({ kind: "bot_failing", severity: "warning", title: `Bot "${b.bot}" has failed ${b.consecutive_failures} times in a row`, detail: b.last_summary ?? "", dedupeKey: `botfail:${b.bot}:${b.consecutive_failures >= 6 ? "6" : "3"}` });
    return { summary: `${findings.length} item(s) need attention.`, findings };
  },
};
