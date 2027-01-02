import { q1 } from "@/lib/db";

/**
 * Growth tasks (the gamified side of Missions). Every task is checked against stored records each time the page loads:
 * nothing is self-reported, simulated (mock) publications never count, and XP/badges are only a progress score,
 * not money, perks or anything redeemable.
 */
export const STAGES = ["prelaunch", "launch", "growth", "scale"] as const;
export type Stage = (typeof STAGES)[number];
export const STAGE_LABEL: Record<Stage, string> = { prelaunch: "Pre-launch", launch: "Launch", growth: "Growth", scale: "Scale" };
export type Task = { id: string; stage: Stage; title: string; detail: string; xp: number; href: string; icon: string; done: boolean; progress?: { have: number; need: number } };
export type BadgeDef = { id: string; name: string; detail: string; earned: boolean };

export async function growthTasks(workspaceId: string) {
  const f = (await q1<Record<string, number>>(
    `WITH l AS (SELECT * FROM launches WHERE workspace_id=$1 AND status <> 'archived'),
          lp AS (SELECT m.kind, p.id, c.provider FROM launch_milestones m JOIN l ON l.id=m.launch_id CROSS JOIN LATERAL unnest(m.post_ids) pid
                   JOIN posts p ON p.id=pid JOIN publications pb ON pb.post_id=p.id AND NOT pb.is_mock JOIN social_connections c ON c.id=p.connection_id)
     SELECT
       (SELECT count(*)::int FROM products WHERE workspace_id=$1 AND status='ACTIVE' AND (approved_description <> '' OR cardinality(approved_facts) > 0)) products,
       (SELECT count(*)::int FROM social_connections WHERE workspace_id=$1 AND status='ACTIVE' AND provider NOT IN ('mock','google_ads','meta_ads')) accounts,
       (SELECT count(*)::int FROM l) launches,
       (SELECT count(*)::int FROM l WHERE published) pages,
       (SELECT count(*)::int FROM launch_milestones m JOIN l ON l.id=m.launch_id) milestones,
       (SELECT count(*)::int FROM lp WHERE kind='teaser') teaser,
       (SELECT count(DISTINCT provider)::int FROM lp) launch_platforms,
       (SELECT count(*)::int FROM lp WHERE kind='launch_day') launch_day,
       (SELECT COALESCE(max(n),0)::int FROM (SELECT count(*) n FROM launch_signups s JOIN l ON l.id=s.launch_id WHERE s.wants_beta GROUP BY s.launch_id) x) beta,
       (SELECT COALESCE(max(n),0)::int FROM (SELECT count(*) n FROM launch_signups s JOIN l ON l.id=s.launch_id GROUP BY s.launch_id) x) signups,
       (SELECT count(*)::int FROM commercial_renders WHERE workspace_id=$1 AND status='done') videos,
       (SELECT count(*)::int FROM publications WHERE workspace_id=$1 AND NOT is_mock) published,
       (SELECT count(*)::int FROM growth_experiments WHERE workspace_id=$1 AND status <> 'cancelled') experiments,
       (SELECT count(*)::int FROM growth_experiments WHERE workspace_id=$1 AND status IN ('concluded','inconclusive')) experiments_done,
       (SELECT count(*)::int FROM tracked_links WHERE workspace_id=$1) links,
       (SELECT count(*)::int FROM conversions WHERE workspace_id=$1) conversions,
       (SELECT count(*)::int FROM campaigns WHERE workspace_id=$1 AND status='ACTIVE') campaigns,
       (SELECT count(*)::int FROM campaign_costs WHERE workspace_id=$1) costs,
       (SELECT count(*)::int FROM ai_providers WHERE workspace_id=$1 AND enabled) ai,
       (SELECT count(*)::int FROM missions WHERE workspace_id=$1 AND every_hours IS NOT NULL AND status IN ('active','completed','paused')) recurring`,
    [workspaceId]))!;
  const t = (stage: Stage, id: string, title: string, detail: string, xp: number, href: string, icon: string, have: number, need = 1): Task =>
    ({ id, stage, title, detail, xp, href, icon, done: have >= need, ...(need > 1 ? { progress: { have: Math.min(have, need), need } } : {}) });
  const tasks: Task[] = [
    t("prelaunch", "product", "Add a product with approved facts", "Agents and launch posts only use facts you approve.", 60, "/library", "book", f.products!),
    t("prelaunch", "account", "Connect a social account", "LinkedIn, Facebook, Instagram, YouTube or TikTok.", 60, "/connections", "link", f.accounts!),
    t("prelaunch", "launch", "Create a launch", "Pick the product and the launch date.", 80, "/launches", "rocket", f.launches!),
    t("prelaunch", "page", "Publish your waiting-list page", "Needs a privacy-policy link; sign-ups need explicit consent.", 100, "/launches", "page", f.pages!),
    t("prelaunch", "schedule", "Build the launch schedule", "Teaser, announcement, demos, countdown and launch day.", 60, "/launches", "calendar", f.milestones!),
    t("launch", "teaser", "Publish a launch teaser", "Approve and publish the teaser milestone post.", 100, "/launches", "play", f.teaser!),
    t("launch", "share", "Share your landing page on 2 platforms", "Publish launch posts with the page link on two different networks.", 80, "/launches", "share", f.launch_platforms!, 2),
    t("launch", "beta", "Recruit 5 beta testers", "People who tick “beta tester” on your waiting-list page.", 150, "/launches", "users", f.beta!, 5),
    t("launch", "signups", "Reach 25 sign-ups", "Consented sign-ups on one launch page.", 150, "/launches", "users", f.signups!, 25),
    t("launch", "video", "Render a launch video", "Make a product video under Videos in the Ad Creative Generator.", 100, "/commercial?tab=videos", "film", f.videos!),
    t("launch", "launchday", "Publish your launch-day post", "The launch day milestone, approved and published.", 150, "/launches", "flag", f.launch_day!),
    t("growth", "posts", "Publish 10 posts", "Real publications (simulated ones don't count).", 100, "/studio", "pen", f.published!, 10),
    t("growth", "experiment", "Start a content experiment", "Test two versions of a post in A/B Testing.", 80, "/experiments", "flask", f.experiments!),
    t("growth", "experiment_done", "Get an experiment result", "Measured after the posts' metrics mature.", 120, "/experiments", "chart", f.experiments_done!),
    t("growth", "link", "Create a tracked link", "Count clicks from your posts to your shop or site.", 60, "/conversions", "link", f.links!),
    t("growth", "conversion", "Record your first conversion", "A sale, sign-up or download, entered by you or your site.", 120, "/conversions", "target", f.conversions!),
    t("scale", "campaign", "Run a recurring campaign", "Daily or weekly posting you authorised.", 100, "/campaigns/new", "megaphone", f.campaigns!),
    t("scale", "costs", "Enter campaign costs", "Unlocks cost per customer and ROAS.", 60, "/attribution", "coins", f.costs!),
    t("scale", "ai", "Connect an AI model", "Your own key or a free local model; built-in models stay off until funded.", 60, "/ai", "cpu", f.ai!),
    t("scale", "recurring", "Set up a recurring AI mission", "A mission that repeats on a schedule within your limits.", 100, "/missions?new=1", "repeat", f.recurring!),
  ];
  const stage = (s: Stage) => tasks.filter((x) => x.stage === s);
  const all = (s: Stage[]) => s.every((x) => stage(x).every((y) => y.done));
  const badges: BadgeDef[] = [
    { id: "starter", name: "Starter", detail: "Every pre-launch task done", earned: all(["prelaunch"]) },
    { id: "promoter", name: "Promoter", detail: "Landing page shared on 2 platforms", earned: tasks.find((x) => x.id === "share")!.done },
    { id: "beta", name: "Beta Hunter", detail: "5 beta testers recruited", earned: tasks.find((x) => x.id === "beta")!.done },
    { id: "launchpro", name: "Launch Pro", detail: "Every launch task done", earned: all(["launch"]) },
    { id: "growthmaster", name: "Growth Master", detail: "Every growth and scale task done", earned: all(["growth", "scale"]) },
  ];
  const done = tasks.filter((x) => x.done);
  return {
    tasks, badges,
    stages: STAGES.map((s) => ({ id: s, label: STAGE_LABEL[s], done: stage(s).filter((x) => x.done).length, total: stage(s).length })),
    xp: done.reduce((n, x) => n + x.xp, 0), xpTotal: tasks.reduce((n, x) => n + x.xp, 0),
    completed: done.length, today: tasks.filter((x) => !x.done).slice(0, 3),
  };
}
