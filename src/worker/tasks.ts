import type { TaskList } from "graphile-worker";
import { z } from "zod";
import { publishPost } from "@/domain/publish";
import { processTemplateVideo, processVideo } from "@/domain/assets";
import { runPlannerTick } from "@/domain/campaigns";
import { reconcileStaleSending } from "@/domain/publish";
import { log } from "@/lib/log";
import { collectMetrics, tokenExpiryWarnings } from "@/domain/analytics";
import { checkConnections, cleanup } from "@/domain/ops";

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
  daily_ops: async () => {
    const checks = await checkConnections();
    const warnings = await tokenExpiryWarnings();
    const cleaned = await cleanup();
    log("info", "daily ops", { connectionsChecked: checks.length, failedChecks: checks.filter((c) => c.ok === false).length, warnings, cleaned });
  },
  maintenance: async () => {
    const n = await reconcileStaleSending();
    if (n) log("warn", "stale sends moved to NEEDS_RECONCILIATION", { count: n });
  },
};

// Each cron item runs once per minute; "max=1" stops a backlog of missed minutes being replayed after downtime.
export const crontab = [
  "* * * * * planner_tick ?max=1&jobKey=planner_tick&jobKeyMode=replace",
  "* * * * * maintenance ?max=1&jobKey=maintenance&jobKeyMode=replace",
  "7 * * * * collect_metrics ?max=1&jobKey=collect_metrics&jobKeyMode=replace",
  "23 5 * * * daily_ops ?max=1&jobKey=daily_ops&jobKeyMode=replace",
].join("\n");
