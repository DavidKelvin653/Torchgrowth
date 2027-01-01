import { DateTime } from "luxon";
import { z } from "zod";
import { q, q1, tx } from "@/lib/db";
import { env } from "@/lib/env";
import { AppError, notFound } from "@/lib/errors";
import { audit } from "@/lib/audit";
import { leftList } from "./customers";
import { randomToken, sha256Hex } from "@/lib/crypto";
import { createPost, transition } from "./posts";

/**
 * Pre-launch campaigns (MVP 4 Phase G). A launch belongs to one product and uses only its approved facts.
 * The public waiting-list page collects e-mail only with an explicit, unticked consent box and a privacy link;
 * Torch never e-mails sign-ups itself (the owner exports them). Milestone posts are drafts awaiting approval.
 */
export const OBJECTIVES = ["waitlist", "beta", "sales", "awareness"] as const;
export const MILESTONE_LABEL = { teaser: "Teaser", announcement: "Announcement", beta_recruitment: "Beta recruitment", feature_demo: "Feature demo", countdown: "Countdown", launch_day: "Launch day", post_launch: "Follow-up" } as const;
type Kind = keyof typeof MILESTONE_LABEL;
const TEXT_PROVIDERS = ["linkedin", "facebook", "mock"];

export const LaunchInput = z.object({
  productId: z.string().uuid(),
  name: z.string().trim().min(1).max(120),
  slug: z.string().trim().toLowerCase().regex(/^[a-z0-9][a-z0-9-]{2,48}$/, "Use 3–49 lowercase letters, digits and hyphens"),
  launchAt: z.string().datetime({ offset: true }),
  objective: z.enum(OBJECTIVES).default("waitlist"),
  headline: z.string().trim().min(1).max(140).optional(),
  summary: z.string().trim().max(1200).optional(),
  betaEnabled: z.boolean().default(false),
  collectName: z.boolean().default(false),
  consentText: z.string().trim().min(20).max(600).optional(),
  privacyUrl: z.string().trim().url().max(300).nullable().default(null),
}).strict();
// No defaults here: a patch changes only the fields it names.
export const LaunchPatch = z.object({
  name: z.string().trim().min(1).max(120), launchAt: z.string().datetime({ offset: true }), objective: z.enum(OBJECTIVES),
  headline: z.string().trim().min(1).max(140), summary: z.string().trim().max(1200), betaEnabled: z.boolean(), collectName: z.boolean(),
  consentText: z.string().trim().min(20).max(600), privacyUrl: z.string().trim().url().max(300).nullable(),
  published: z.boolean(), status: z.enum(["planning", "launched", "archived"]),
}).partial().strict();

export type LaunchRow = { id: string; workspace_id: string; product_id: string; name: string; slug: string; launch_at: Date; objective: (typeof OBJECTIVES)[number]; headline: string; summary: string;
  beta_enabled: boolean; collect_name: boolean; consent_text: string; privacy_url: string | null; published: boolean; status: string; created_by: string; created_at: Date; updated_at: Date };

const base = () => env().APP_BASE_URL.replace(/\/$/, "");
export const landingUrl = (slug: string, src?: string) => `${base()}/l/${slug}${src ? `?src=${encodeURIComponent(src)}` : ""}`;
const httpsOrNull = (u: string | null | undefined) => { if (!u) return null; const x = new URL(u); if (x.protocol !== "https:") throw new AppError("BAD_URL", "The privacy policy link must use https://", 422); return x.toString(); };

async function product(workspaceId: string, id: string) {
  const p = await q1<{ id: string; name: string; approved_description: string; approved_facts: string[]; purchase_url: string | null }>(
    `SELECT id, name, approved_description, approved_facts, purchase_url FROM products WHERE workspace_id=$1 AND id=$2 AND status='ACTIVE'`, [workspaceId, id]);
  if (!p) throw notFound("Product");
  return p;
}

export async function createLaunch(workspaceId: string, actor: string, raw: unknown) {
  const i = LaunchInput.parse(raw);
  const p = await product(workspaceId, i.productId);
  if (!p.approved_description && !p.approved_facts.length) throw new AppError("NO_FACTS", "Add an approved description or facts to this product first; launch content uses only those", 422);
  if (new Date(i.launchAt) <= new Date()) throw new AppError("LAUNCH_IN_PAST", "Choose a launch date in the future", 422);
  if (await q1(`SELECT 1 FROM launches WHERE slug=$1`, [i.slug])) throw new AppError("SLUG_TAKEN", "That page address is taken; choose another", 409);
  const ws = await q1<{ name: string }>(`SELECT name FROM workspaces WHERE id=$1`, [workspaceId]);
  const r = await q1<{ id: string }>(
    `INSERT INTO launches(workspace_id, product_id, name, slug, launch_at, objective, headline, summary, beta_enabled, collect_name, consent_text, privacy_url, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING id`,
    [workspaceId, p.id, i.name, i.slug, i.launchAt, i.objective, i.headline ?? p.name, i.summary ?? p.approved_description, i.betaEnabled || i.objective === "beta", i.collectName,
      i.consentText ?? `I agree that ${ws!.name} may e-mail me about the launch of ${p.name}. I can ask to be removed at any time.`, httpsOrNull(i.privacyUrl), actor]);
  await audit({ workspaceId, actor, action: "launch.create", entityType: "launch", entityId: r!.id, metadata: { slug: i.slug } });
  return { id: r!.id };
}

export async function updateLaunch(workspaceId: string, actor: string, id: string, raw: unknown) {
  const i = LaunchPatch.parse(raw);
  const l = await getLaunch(workspaceId, id);
  const next = { ...l, ...(i.headline !== undefined && { headline: i.headline }), ...(i.summary !== undefined && { summary: i.summary }), ...(i.consentText !== undefined && { consent_text: i.consentText }),
    ...(i.privacyUrl !== undefined && { privacy_url: httpsOrNull(i.privacyUrl) }), ...(i.name !== undefined && { name: i.name }), ...(i.objective !== undefined && { objective: i.objective }),
    ...(i.betaEnabled !== undefined && { beta_enabled: i.betaEnabled }), ...(i.collectName !== undefined && { collect_name: i.collectName }), ...(i.launchAt !== undefined && { launch_at: new Date(i.launchAt) }),
    ...(i.published !== undefined && { published: i.published }), ...(i.status !== undefined && { status: i.status }) };
  if (next.published && !next.privacy_url) throw new AppError("PRIVACY_REQUIRED", "Add a link to your privacy policy before publishing a page that collects e-mail addresses", 422);
  if (next.status === "archived") next.published = false;
  await q(`UPDATE launches SET name=$3, launch_at=$4, objective=$5, headline=$6, summary=$7, beta_enabled=$8, collect_name=$9, consent_text=$10, privacy_url=$11, published=$12, status=$13, updated_at=now() WHERE workspace_id=$1 AND id=$2`,
    [workspaceId, id, next.name, next.launch_at, next.objective, next.headline, next.summary, next.beta_enabled, next.collect_name, next.consent_text, next.privacy_url, next.published, next.status]);
  await audit({ workspaceId, actor, action: i.published !== undefined && i.published !== l.published ? (i.published ? "launch.publish_page" : "launch.unpublish_page") : "launch.update", entityType: "launch", entityId: id });
}

export async function getLaunch(workspaceId: string, id: string) {
  const l = await q1<LaunchRow>(`SELECT * FROM launches WHERE workspace_id=$1 AND id=$2`, [workspaceId, id]);
  if (!l) throw notFound("Launch");
  return l;
}
export const listLaunches = (workspaceId: string) =>
  q<LaunchRow & { signups: number; product_name: string }>(`SELECT l.*, p.name product_name, (SELECT count(*)::int FROM launch_signups s WHERE s.launch_id=l.id) signups FROM launches l JOIN products p ON p.id=l.product_id WHERE l.workspace_id=$1 ORDER BY l.launch_at DESC`, [workspaceId]);

// ---- launch schedule ---------------------------------------------------------------------------
/** Builds milestone captions from the product name, approved description/facts, the date and the landing link only. */
export function planMilestones(l: Pick<LaunchRow, "launch_at" | "beta_enabled" | "objective">, p: { name: string; approved_description: string; approved_facts: string[] }, brand: string, tz: string, now = new Date()) {
  const at = DateTime.fromJSDate(l.launch_at, { zone: tz });
  const date = at.toFormat("d LLLL");
  const sentence = (t: string) => (t && !/[.!?…]$/.test(t.trim()) ? `${t.trim()}.` : t.trim());
  const lead = sentence(p.approved_description || p.approved_facts[0] || "");
  const m: { kind: Kind; days: number; caption: string }[] = [
    { kind: "teaser", days: -21, caption: `Something new is coming from ${brand} on ${date}. Join the waiting list to hear first:` },
    { kind: "announcement", days: -14, caption: `Introducing ${p.name}.${lead ? ` ${lead}` : ""} Launching ${date}. Join the waiting list:` },
    ...(l.beta_enabled ? [{ kind: "beta_recruitment" as const, days: -12, caption: `We are looking for beta testers for ${p.name} before it launches on ${date}. Sign up and tick "beta tester":` }] : []),
    ...p.approved_facts.slice(0, 3).map((f, k) => ({ kind: "feature_demo" as const, days: -10 + k * 2, caption: `${p.name}: ${sentence(f)} Launching ${date}:` })),
    { kind: "countdown", days: -3, caption: `3 days until ${p.name} launches. Join the waiting list:` },
    { kind: "countdown", days: -1, caption: `Tomorrow: ${p.name} launches. Last chance to join the waiting list:` },
    { kind: "launch_day", days: 0, caption: `${p.name} is available today.${lead ? ` ${lead}` : ""}` },
    { kind: "post_launch", days: 3, caption: `${p.name} launched on ${date}. Thank you to everyone who joined the waiting list.${lead ? ` ${lead}` : ""}` },
  ];
  return m.map((x) => ({ ...x, dueAt: at.plus({ days: x.days }).toJSDate(), title: `${MILESTONE_LABEL[x.kind]} (${x.days === 0 ? "launch day" : x.days < 0 ? `T${x.days}d` : `T+${x.days}d`})` }))
    .filter((x) => x.dueAt > now);
}

/** (Re)creates planned milestones with a tracked link each. Drafted milestones are kept. */
export async function planLaunch(workspaceId: string, actor: string, id: string, tz: string) {
  const l = await getLaunch(workspaceId, id);
  const p = await product(workspaceId, l.product_id);
  const ws = await q1<{ name: string }>(`SELECT name FROM workspaces WHERE id=$1`, [workspaceId]);
  const plan = planMilestones(l, p, ws!.name, tz);
  return tx(async (c) => {
    await q(`DELETE FROM launch_milestones WHERE launch_id=$1 AND status='planned'`, [id], c);
    const kept = await q<{ due_at: Date }>(`SELECT due_at FROM launch_milestones WHERE launch_id=$1`, [id], c);
    let n = 0;
    for (const m of plan) {
      if (kept.some((k) => k.due_at.getTime() === m.dueAt.getTime())) continue;
      // Own landing page: inserted directly (the public-https check for third-party links does not apply to our own URL).
      const link = await q1<{ id: string; code: string }>(`INSERT INTO tracked_links(workspace_id, code, destination_url, label, product_id) VALUES ($1,$2,$3,$4,$5) RETURNING id, code`,
        [workspaceId, randomToken(6).replace(/[^A-Za-z0-9_-]/g, "").slice(0, 8), landingUrl(l.slug, m.kind), `${l.name}: ${m.title}`.slice(0, 120), l.product_id], c);
      await q(`INSERT INTO launch_milestones(workspace_id, launch_id, kind, title, due_at, caption, link_id) VALUES ($1,$2,$3,$4,$5,$6,$7)`, [workspaceId, id, m.kind, m.title, m.dueAt, m.caption, link!.id], c);
      n++;
    }
    await audit({ workspaceId, actor, action: "launch.plan", entityType: "launch", entityId: id, metadata: { milestones: n } }, c);
    return { milestones: n };
  });
}

export async function listMilestones(workspaceId: string, launchId: string) {
  return q<{ id: string; kind: Kind; title: string; due_at: Date; caption: string; status: string; post_ids: string[]; code: string | null; clicks: number }>(
    `SELECT m.id, m.kind, m.title, m.due_at, m.caption, m.status, m.post_ids, l.code,
            (SELECT count(*)::int FROM link_clicks lc WHERE lc.link_id=m.link_id AND lc.device <> 'bot') clicks
       FROM launch_milestones m LEFT JOIN tracked_links l ON l.id=m.link_id WHERE m.workspace_id=$1 AND m.launch_id=$2 ORDER BY m.due_at`, [workspaceId, launchId]);
}

/** Creates one draft per chosen text-capable account, awaiting the owner's approval. Never schedules or publishes. */
export async function draftMilestone(workspaceId: string, actor: string, userId: string | null, milestoneId: string, connectionIds: string[]) {
  const m = await q1<{ id: string; launch_id: string; caption: string; code: string | null; status: string; title: string }>(
    `SELECT m.id, m.launch_id, m.caption, l.code, m.status, m.title FROM launch_milestones m LEFT JOIN tracked_links l ON l.id=m.link_id WHERE m.workspace_id=$1 AND m.id=$2`, [workspaceId, milestoneId]);
  if (!m) throw notFound("Milestone");
  if (m.status === "skipped") throw new AppError("SKIPPED", "This milestone was skipped", 409);
  const launch = await getLaunch(workspaceId, m.launch_id);
  const conns = await q<{ id: string; provider: string }>(`SELECT id, provider FROM social_connections WHERE workspace_id=$1 AND id = ANY($2::uuid[]) AND status='ACTIVE'`, [workspaceId, connectionIds]);
  if (!conns.length || conns.length !== new Set(connectionIds).size) throw notFound("Connected account");
  if (conns.some((c) => !TEXT_PROVIDERS.includes(c.provider))) throw new AppError("NEEDS_MEDIA", "Instagram, YouTube and TikTok posts need media: create those in their studios with the milestone's link", 422);
  const link = m.code ? `${base()}/r/${m.code}` : landingUrl(launch.slug);
  const ids = await tx(async (c) => {
    const out: string[] = [];
    for (const conn of conns) {
      const { post } = await createPost(c, { workspaceId, connectionId: conn.id, productId: launch.product_id, userId, actor,
        revision: { caption: `${m.caption} ${link}`, hashtags: [], mediaAssetId: null, destinationUrl: null, source: "template", generator: { launchId: launch.id, milestoneId: m.id, milestone: m.title } } });
      await transition(c, post.id, "AWAITING_APPROVAL", actor, `Launch milestone: ${m.title}`);
      out.push(post.id);
    }
    await q(`UPDATE launch_milestones SET post_ids = post_ids || $2::uuid[], status='drafted' WHERE id=$1`, [m.id, out], c);
    return out;
  });
  await audit({ workspaceId, actor, action: "launch.milestone_drafted", entityType: "launch", entityId: launch.id, metadata: { milestoneId: m.id, posts: ids.length } });
  return { postIds: ids };
}

export async function skipMilestone(workspaceId: string, id: string) {
  if (!(await q1(`UPDATE launch_milestones SET status='skipped' WHERE workspace_id=$1 AND id=$2 AND status='planned' RETURNING id`, [workspaceId, id]))) throw new AppError("NOT_PLANNED", "Only planned milestones can be skipped", 409);
}

// ---- public sign-up -----------------------------------------------------------------------------
export const SignupInput = z.object({
  email: z.string().trim().toLowerCase().email().max(254),
  name: z.string().trim().max(80).optional(),
  wantsBeta: z.boolean().default(false),
  betaNote: z.string().trim().max(300).optional(),
  consent: z.literal(true, { message: "Tick the consent box to join" }),
  source: z.string().trim().max(40).regex(/^[\w-]*$/).optional(),
  ref: z.string().trim().max(20).regex(/^[\w-]*$/).optional(),
  website: z.string().max(0, "Invalid").optional(), // honeypot: real people never fill it
}).strict();

export async function publicLaunch(slug: string) {
  const l = await q1<LaunchRow & { product_name: string; approved_facts: string[]; brand: string }>(
    `SELECT l.*, p.name product_name, p.approved_facts, w.name brand FROM launches l JOIN products p ON p.id=l.product_id JOIN workspaces w ON w.id=l.workspace_id
      WHERE l.slug=$1 AND l.published AND l.status <> 'archived' AND w.status='ACTIVE'`, [slug]);
  return l;
}

export async function signup(slug: string, raw: unknown) {
  const i = SignupInput.parse(raw);
  const l = await publicLaunch(slug);
  if (!l) throw notFound("Page");
  const referrer = i.ref ? await q1<{ id: string }>(`SELECT id FROM launch_signups WHERE launch_id=$1 AND referral_code=$2`, [l.id, i.ref]) : null;
  const code = randomToken(6).replace(/[^A-Za-z0-9]/g, "").slice(0, 8);
  const removal = randomToken(24);
  const r = await q1<{ id: string }>(
    `INSERT INTO launch_signups(workspace_id, launch_id, email, name, wants_beta, beta_note, source, referral_code, referred_by, consent_text, removal_hash)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) ON CONFLICT (launch_id, email) DO NOTHING RETURNING id`,
    [l.workspace_id, l.id, i.email, l.collect_name ? i.name || null : null, l.beta_enabled && i.wantsBeta, l.beta_enabled && i.wantsBeta ? i.betaNote || null : null, i.source || null, code, referrer?.id ?? null, l.consent_text, sha256Hex(removal)]);
  // Same answer whether or not the address was already on the list (no membership disclosure).
  if (!r) return { ok: true as const, referralUrl: null, removalUrl: null };
  return { ok: true as const, referralUrl: `${landingUrl(l.slug)}?ref=${code}`, removalUrl: `${base()}/l/${l.slug}/remove?t=${removal}` };
}

export async function removeSignup(slug: string, token: string) {
  return tx(async (c) => {
    const r = await q1<{ workspace_id: string; email: string; name: string }>(`DELETE FROM launch_signups s USING launches l WHERE l.id=s.launch_id AND l.slug=$1 AND s.removal_hash=$2 RETURNING s.workspace_id, s.email, l.name`, [slug, sha256Hex(token)], c);
    if (r) await leftList(c, r.workspace_id, r.email, r.name);
    return Boolean(r);
  });
}

export async function deleteSignup(workspaceId: string, actor: string, id: string) {
  if (!(await q1(`DELETE FROM launch_signups WHERE workspace_id=$1 AND id=$2 RETURNING id`, [workspaceId, id]))) throw notFound("Sign-up");
  await audit({ workspaceId, actor, action: "launch.signup_deleted", entityType: "launch_signup", entityId: id });
}

export async function exportSignups(workspaceId: string, actor: string, launchId: string) {
  await getLaunch(workspaceId, launchId);
  const rows = await q<{ email: string; name: string | null; wants_beta: boolean; beta_note: string | null; source: string | null; referred: boolean; created_at: Date; consent_text: string }>(
    `SELECT email, name, wants_beta, beta_note, source, referred_by IS NOT NULL referred, created_at, consent_text FROM launch_signups WHERE workspace_id=$1 AND launch_id=$2 ORDER BY created_at`, [workspaceId, launchId]);
  await audit({ workspaceId, actor, action: "launch.signups_exported", entityType: "launch", entityId: launchId, metadata: { rows: rows.length } });
  const cell = (v: unknown) => { const s = String(v ?? ""); return /^[=+\-@]/.test(s) ? `"'${s.replace(/"/g, '""')}"` : `"${s.replace(/"/g, '""')}"`; };
  return ["email,name,beta_tester,beta_note,source,referred,signed_up_at,consent_text", ...rows.map((r) => [r.email, r.name, r.wants_beta, r.beta_note, r.source, r.referred, r.created_at.toISOString(), r.consent_text].map(cell).join(","))].join("\n");
}

const mask = (e: string) => { const [u, d] = e.split("@"); return `${u!.slice(0, 1)}***@${d}`; };

/** Launch performance from stored data only: sign-ups, sources, referrals, landing clicks and milestone posts. */
export async function launchReport(workspaceId: string, launchId: string, tz: string) {
  const l = await getLaunch(workspaceId, launchId);
  const total = await q1<{ n: number; beta: number; referred: number }>(`SELECT count(*)::int n, count(*) FILTER (WHERE wants_beta)::int beta, count(*) FILTER (WHERE referred_by IS NOT NULL)::int referred FROM launch_signups WHERE launch_id=$1`, [launchId]);
  const byDay = await q<{ day: string; n: number }>(`SELECT to_char(created_at AT TIME ZONE $2, 'YYYY-MM-DD') AS day, count(*)::int n FROM launch_signups WHERE launch_id=$1 GROUP BY 1 ORDER BY 1`, [launchId, tz]);
  const bySource = await q<{ source: string; n: number }>(`SELECT COALESCE(CASE WHEN referred_by IS NOT NULL THEN 'referral' END, source, 'direct') source, count(*)::int n FROM launch_signups WHERE launch_id=$1 GROUP BY 1 ORDER BY 2 DESC`, [launchId]);
  const referrers = (await q<{ email: string; n: number }>(`SELECT r.email, count(*)::int n FROM launch_signups s JOIN launch_signups r ON r.id=s.referred_by WHERE s.launch_id=$1 GROUP BY r.email ORDER BY 2 DESC LIMIT 10`, [launchId])).map((r) => ({ who: mask(r.email), n: r.n }));
  const milestones = await listMilestones(workspaceId, launchId);
  const clicks = milestones.reduce((n, m) => n + m.clicks, 0);
  const postIds = milestones.flatMap((m) => m.post_ids);
  const posts = postIds.length ? await q<{ id: string; status: string; provider: string; exposure: number | null; engagements: number | null }>(
    `SELECT p.id, p.status, c.provider, COALESCE(m.impressions, m.views, m.members_reached) exposure, COALESCE(m.reactions,0)+COALESCE(m.comments,0)+COALESCE(m.reshares,0)+COALESCE(m.saves,0) engagements
       FROM posts p JOIN social_connections c ON c.id=p.connection_id LEFT JOIN LATERAL (SELECT * FROM post_metrics WHERE post_id=p.id ORDER BY captured_at DESC LIMIT 1) m ON true
      WHERE p.workspace_id=$1 AND p.id = ANY($2::uuid[])`, [workspaceId, postIds]) : [];
  return {
    launch: { id: l.id, name: l.name, slug: l.slug, launchAt: l.launch_at, published: l.published, status: l.status, url: landingUrl(l.slug) },
    signups: total!.n, betaTesters: total!.beta, referredSignups: total!.referred, byDay, bySource, topReferrers: referrers,
    landingClicks: clicks, clickToSignupRate: clicks > 0 ? Math.min(1, (total!.n - total!.referred) / clicks) : null,
    posts: { drafted: posts.length, published: posts.filter((p) => ["PROVIDER_ACCEPTED", "VERIFIED"].includes(p.status)).length,
      exposure: posts.reduce((n, p) => n + (p.exposure ?? 0), 0), engagements: posts.reduce((n, p) => n + (p.engagements ?? 0), 0) },
    milestones: milestones.map((m) => ({ title: m.title, dueAt: m.due_at, status: m.status, posts: m.post_ids.length, clicks: m.clicks })),
    note: "Sign-ups and clicks are first-party records; post figures come from platform APIs or owner entries. Clicks from link previews and bots are excluded.",
  };
}
