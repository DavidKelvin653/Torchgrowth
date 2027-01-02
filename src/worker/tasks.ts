import type { TaskList } from "graphile-worker";
import { z } from "zod";
import { publishPost } from "@/domain/publish";
import { processTemplateVideo, processVideo } from "@/domain/assets";
import { runPlannerTick } from "@/domain/campaigns";
import { reconcileStaleSending } from "@/domain/publish";
import { log } from "@/lib/log";
import { collectMetrics, tokenExpiryWarnings } from "@/domain/analytics";
import { checkConnections, cleanup } from "@/domain/ops";
import { dispatchDueBots, runBot } from "@/domain/bots/runtime";
import { BOT_KEYS } from "@/domain/bots/types";
import { generateDailyReports } from "@/domain/reports";
import { processCommercialRender } from "@/domain/commercial";
import { dispatchMissions, planMission, stepMission } from "@/agents/missions";
import { releaseStaleReservations } from "@/ai/engine";
import { checkAllProviders } from "@/ai/config";
import { compressConversation, compressConversations, learnForAllWorkspaces } from "@/agents/context";

const PublishPayload = z.object({ postId: z.string().uuid(), revisionId: z.string().uuid() });
const VideoPayload = z.object({ assetId: z.string().uuid() });
const RenderVideoPayload = z.object({ assetId: z.string().uuid(), productId: z.string().uuid().nullable(), headline: z.string().max(160), subheadline: z.string().max(300).optional(), benefits: z.array(z.string().max(120)).max(3).optional(), cta: z.string().max(40).optional(), motion: z.boolean().optional(), aspect: z.enum(["square", "vertical"]).optional(), audioAssetId: z.string().uuid().nullable().optional() });

export const taskList: TaskList = {
  publish_post: async (payload, helpers) => {
    const p = PublishPayload.parse(payload);
    const r = await publishPost(p);
    log("info", "publish_post", { jobId: helpers.job.id, postId: p.postId, ...r });
  },
  process_video: async (payload) => {
    await processVideo(VideoPayload.parse(payload).assetId);
  },
  render_commercial: async (payload) => {
    await processCommercialRender(z.object({ renderId: z.string().uuid() }).parse(payload).renderId);
  },
  render_video: async (payload) => {
    await processTemplateVideo(RenderVideoPayload.parse(payload));
  },
  planner_tick: async (_payload, helpers) => {
    const r = await runPlannerTick();
    if (r.created || r.prepared || r.missed) log("info", "planner", { jobId: helpers.job.id, ...r });
  },
  collect_metrics: async () => {
    const r = await collectMetrics();
    if (r.collected) log("info", "metrics collected", r);
  },
  partner_tick: async () => { const r = await (await import("@/partners/service")).partnerTick(); if (r.reminders || r.renewals || r.infarate) log("info", "partners", r); },
  commission_tick: async () => { await (await import("@/payments/commission")).commissionTick(); },
  payroll_tick: async () => { await (await import("@/payments/payroll")).payrollTick(); },
  bills_tick: async () => { await (await import("@/payments/bills")).billsTick(); },
  // On a developer's machine backups and checks would only be noise; there a person starts them by hand.
  backup_tick: async () => { if (process.env.NODE_ENV !== "production") return; const r = await (await import("@/ops/storage")).workerNight(); if (r) log("info", "backup", { result: r }); },
  backup_now: async () => { await (await import("@/ops/storage")).workerNow(); },
  health_tick: async () => { if (process.env.NODE_ENV !== "production") return; await (await import("@/ops/health")).sample(); },
  retention_tick: async () => { const n = await (await import("@/domain/retention")).retentionTick(); if (n) log("info", "old customer data removed", { n }); },
  report_tick: async () => { await (await import("@/payments/report")).reportTick(); },
  ads_tick: async () => { const m = await import("@/ads/ads"); await m.adsTick(); const n = await m.engineTick(); if (n) log("info", "ad drafts prepared", { n }); },
  listen_tick: async () => { const n = await (await import("@/listen/listen")).listenTick(); if (n) log("info", "listening", { n }); },
  rise_tick: async () => { await (await import("@/rise/routine")).riseTick(); },
  career_tick: async () => { await (await import("@/career/store")).checkJobs(); },
  joint_tick: async () => { await (await import("@/joint/joint")).jointTick(); },
  support_tick: async () => { await (await import("@/domain/support")).supportTick(); },
  daily_ops: async () => {
    const checks = await checkConnections();
    const warnings = await tokenExpiryWarnings();
    const cleaned = await cleanup();
    await (await import("@/workflows/service")).forgetRuns();
    await (await import("@/agents/own-memory")).forgetOld();
    log("info", "daily ops", { connectionsChecked: checks.length, failedChecks: checks.filter((c) => c.ok === false).length, warnings, cleaned });
  },
  bot_dispatch: async () => {
    const n = await dispatchDueBots();
    if (n) log("info", "bots dispatched", { n });
  },
  bot_run: async (payload) => {
    const p = z.object({ workspaceId: z.string().uuid(), bot: z.enum(BOT_KEYS) }).parse(payload);
    const r = await runBot(p.workspaceId, p.bot);
    log("info", "bot run", { bot: p.bot, status: r.status, summary: r.summary.slice(0, 200) });
  },
  daily_reports: async () => {
    log("info", "daily growth reports", { workspaces: await generateDailyReports() });
  },
  mission_plan: async (payload) => {
    const p = z.object({ missionId: z.string().uuid() }).parse(payload);
    log("info", "mission plan", { missionId: p.missionId, ...(await planMission(p.missionId)) });
  },
  mission_step: async (payload) => {
    const p = z.object({ missionId: z.string().uuid() }).parse(payload);
    const r = await stepMission(p.missionId);
    if (r.ran || r.done) log("info", "mission step", { missionId: p.missionId, ...r });
  },
  mission_dispatch: async () => {
    const r = await dispatchMissions();
    if (r.started || r.recovered || r.ended) log("info", "missions dispatched", r);
  },
  conversation_compress: async (payload) => {
    const p = z.object({ workspaceId: z.string().uuid(), conversationId: z.string().uuid() }).parse(payload);
    await compressConversation(p.workspaceId, p.conversationId).catch((e: Error) => log("warn", "compression skipped", { err: e.message }));
  },
  ai_provider_checks: async () => {
    const r = await checkAllProviders();
    if (r.checked) log("info", "AI provider availability checked", r);
  },
  growth_experiments: async () => {
    const { evaluateOpenExperiments } = await import("@/domain/growth");
    const r = await evaluateOpenExperiments();
    if (r.evaluated) log("info", "growth experiments evaluated", r);
  },
  agent_connect_checks: async () => {
    const { checkExternalAgents } = await import("@/agents/connect");
    const r = await checkExternalAgents();
    if (r.checked) log("info", "external agents checked", r);
  },
  messaging_dispatch: async () => {
    const m = await import("@/messaging/core");
    const started = await m.startDueCampaigns();
    const seq = await m.dispatchSequences();
    const sent = await m.dispatchQueue();
    const simulated = await m.simulateOutcomes();
    if (started.started || seq.queued || sent.sent || sent.blocked || simulated) log("info", "messaging", { ...started, sequences: seq.queued, ...sent, simulated });
  },
  affiliate_accrual: async () => {
    const { accrueReferralCommissions } = await import("@/domain/commerce");
    const n = await accrueReferralCommissions();
    if (n) log("info", "affiliate commissions accrued", { n });
  },
  messaging_daily: async () => {
    const { enrollInactive } = await import("@/messaging/core");
    const n = await enrollInactive();
    if (n) log("info", "inactive contacts enrolled", { n });
  },
  opportunity_radar: async () => {
    const { scanAll } = await import("@/domain/radar");
    log("info", "opportunity radar", await scanAll());
  },
  builder_plan: async (payload) => { const { writePlan } = await import("@/agents/planner"), id = z.object({ planId: z.string().uuid() }).parse(payload).planId; log("info", "builder plan", { planId: id, result: await writePlan(id) }); },
  agent_improve: async (payload) => { const { writeImprovement } = await import("@/agents/evolve"), id = z.object({ improvementId: z.string().uuid() }).parse(payload).improvementId; log("info", "agent improvement", { improvementId: id, result: await writeImprovement(id) }); },
  agent_tests: async (payload) => { const { runTests } = await import("@/agents/tests"), id = z.object({ runId: z.string().uuid() }).parse(payload).runId; log("info", "agent tests", { runId: id, result: await runTests(id) }); },
  workflow_run: async (payload) => { const { advance } = await import("@/workflows/run"), id = z.object({ runId: z.string().uuid() }).parse(payload).runId; log("info", "workflow run", { runId: id, result: await advance(id) }); },
  workflow_tick: async () => { const { workflowTick } = await import("@/workflows/service"); const r = await workflowTick(); if (r.started || r.woken) log("info", "workflows", r); await (await import("@/agents/evolve")).sweepImprovements(); await (await import("@/agents/planner")).sweepPlans(); await (await import("@/agents/tests")).sweepTests(); },
  prepare_chats: async () => { const { prepareChats } = await import("@/domain/prepared"); const n = await prepareChats(); if (n) log("info", "chats prepared", { n }); },
  follow_sales: async () => { const { followSales } = await import("@/domain/prepared"); const r = await followSales(); if (r.prepared || r.sent) log("info", "sales followed", r); },
  inbox_care: async () => {
    const [{ followUpTick, waitingTick }, { fetchMedia }] = await Promise.all([import("@/messaging/service"), import("@/messaging/meta")]);
    const files = await fetchMedia(), alerts = await waitingTick(), followUps = await followUpTick();
    if (files || alerts || followUps) log("info", "inbox", { files, alerts, followUps });
    // Last, because a slow provider must not delay the alerts.
    const { transcribeNotes } = await import("@/messaging/voice"); await transcribeNotes();
  },
  auto_reply: async (p) => { const { autoReply } = await import("@/messaging/auto-reply"); await autoReply((p as { messageId: string }).messageId); const { dispatchQueue } = await import("@/messaging/core"); await dispatchQueue(); },
  template_sync: async () => { const { syncAllTemplates } = await import("@/messaging/meta"); await syncAllTemplates(); },
  payment_events: async () => { const { processEvents } = await import("@/payments/payments"); await processEvents(); },
  payment_checks: async () => {
    const { recheckPayments } = await import("@/payments/payments");
    const r = await recheckPayments();
    if (r.unclear) log("warn", "some payments could not be checked", r);
  },
  invoice_reminders: async () => {
    const { reminderTick } = await import("@/payments/reminders");
    const n = await reminderTick();
    if (n) log("info", "invoice reminders queued", { n });
  },
  hosting_usage: async () => {
    const { hostingTick } = await import("@/domain/hosting");
    const r = await hostingTick();
    if (r.warned) log("info", "hosting limits", r);
  },
  domain_checks: async () => {
    const { recheckDomains } = await import("@/domain/domains");
    const r = await recheckDomains();
    if (r.changed) log("info", "custom domains checked", r);
  },
  page_tests: async () => {
    const { evaluateTests } = await import("@/domain/page-tests");
    const n = await evaluateTests();
    if (n) log("info", "page tests concluded", { n });
  },
  plans: async () => {
    const { plansTick } = await import("@/domain/plans");
    const n = await plansTick();
    if (n) log("info", "plan invoices prepared", { n });
  },
  briefings: async () => {
    const { briefingTick } = await import("@/domain/briefing");
    const { measureImpact } = await import("@/domain/proposals");
    const n = await briefingTick(), measured = await measureImpact();
    if (n || measured) log("info", "executive briefings", { created: n, measured });
  },
  memory_maintenance: async () => {
    log("info", "memory maintenance", { learned: await learnForAllWorkspaces(), compressed: await compressConversations() });
  },
  maintenance: async () => {
    const { expireAuthorizations } = await import("@/domain/autopublish");
    const expired = await expireAuthorizations();
    if (expired) log("info", "autonomous publishing authorizations expired", { count: expired });
    const released = await releaseStaleReservations();
    if (released) log("warn", "stale AI reservations released", { count: released });
    const n = await reconcileStaleSending();
    if (n) log("warn", "stale sends moved to NEEDS_RECONCILIATION", { count: n });
  },
};

// Each cron item runs once per minute; "max=1" stops a backlog of missed minutes being replayed after downtime.
export const crontab = [
  "* * * * * planner_tick ?max=1&jobKey=planner_tick&jobKeyMode=replace",
  "* * * * * maintenance ?max=1&jobKey=maintenance&jobKeyMode=replace",
  "7 * * * * collect_metrics ?max=1&jobKey=collect_metrics&jobKeyMode=replace",
  "47 * * * * partner_tick ?max=1&jobKey=partner_tick&jobKeyMode=replace",
  "23 5 * * * daily_ops ?max=1&jobKey=daily_ops&jobKeyMode=replace",
  "*/5 * * * * bot_dispatch ?max=1&jobKey=bot_dispatch&jobKeyMode=replace",
  "41 4 * * * daily_reports ?max=1&jobKey=daily_reports&jobKeyMode=replace",
  "*/5 * * * * mission_dispatch ?max=1&jobKey=mission_dispatch&jobKeyMode=replace",
  "29 * * * * ai_provider_checks ?max=1&jobKey=ai_provider_checks&jobKeyMode=replace",
  "53 * * * * growth_experiments ?max=1&jobKey=growth_experiments&jobKeyMode=replace",
  "37 * * * * agent_connect_checks ?max=1&jobKey=agent_connect_checks&jobKeyMode=replace",
  "* * * * * messaging_dispatch ?max=1&jobKey=messaging_dispatch&jobKeyMode=replace",
  "13 * * * * affiliate_accrual ?max=1&jobKey=affiliate_accrual&jobKeyMode=replace",
  "43 6 * * * messaging_daily ?max=1&jobKey=messaging_daily&jobKeyMode=replace",
  "11 */6 * * * opportunity_radar ?max=1&jobKey=opportunity_radar&jobKeyMode=replace",
  "* * * * * inbox_care ?max=1&jobKey=inbox_care&jobKeyMode=replace",
  "* * * * * workflow_tick ?max=1&jobKey=workflow_tick&jobKeyMode=replace",
  "* * * * * prepare_chats ?max=1&jobKey=prepare_chats&jobKeyMode=replace",
  "*/5 * * * * follow_sales ?max=1&jobKey=follow_sales&jobKeyMode=replace",
  "27 * * * * template_sync ?max=1&jobKey=template_sync&jobKeyMode=replace",
  "* * * * * payment_checks ?max=1&jobKey=payment_checks&jobKeyMode=replace",
  "*/15 * * * * invoice_reminders ?max=1&jobKey=invoice_reminders&jobKeyMode=replace",
  "*/10 * * * * commission_tick ?max=1&jobKey=commission_tick&jobKeyMode=replace",
  "21 * * * * payroll_tick ?max=1&jobKey=payroll_tick&jobKeyMode=replace",
  "36 * * * * bills_tick ?max=1&jobKey=bills_tick&jobKeyMode=replace",
  "41 * * * * report_tick ?max=1&jobKey=report_tick&jobKeyMode=replace",
  "* * * * * ads_tick ?max=1&jobKey=ads_tick&jobKeyMode=replace",
  "19 * * * * listen_tick ?max=1&jobKey=listen_tick&jobKeyMode=replace",
  "* * * * * rise_tick ?max=1&jobKey=rise_tick&jobKeyMode=replace",
  "47 * * * * career_tick ?max=1&jobKey=career_tick&jobKeyMode=replace",
  "*/10 * * * * joint_tick ?max=1&jobKey=joint_tick&jobKeyMode=replace",
  "*/10 * * * * support_tick ?max=1&jobKey=support_tick&jobKeyMode=replace",
  "26 0 * * * retention_tick ?max=1&jobKey=retention_tick&jobKeyMode=replace",
  "*/30 * * * * backup_tick ?max=1&jobKey=backup_tick&jobKeyMode=replace",
  "*/5 * * * * health_tick ?max=1&jobKey=health_tick&jobKeyMode=replace",
  "19 * * * * hosting_usage ?max=1&jobKey=hosting_usage&jobKeyMode=replace",
  "47 * * * * domain_checks ?max=1&jobKey=domain_checks&jobKeyMode=replace",
  "33 * * * * page_tests ?max=1&jobKey=page_tests&jobKeyMode=replace",
  "9 * * * * plans ?max=1&jobKey=plans&jobKeyMode=replace",
  "3 * * * * briefings ?max=1&jobKey=briefings&jobKeyMode=replace",
  "17 3 * * * memory_maintenance ?max=1&jobKey=memory_maintenance&jobKeyMode=replace",
].join("\n");
