import { getProvider } from "@/providers/registry";
import type { InstagramAdapter } from "@/providers/instagram/adapter";
import { q, q1 } from "@/lib/db";
import { isQuestion, keywords, sentiment } from "@/content/text-analysis";
import { ytChannels, ytCommentThreads, ytMostPopular, ytPlaylistItems, ytVideos } from "@/providers/youtube/read";
import { hasConnection, readAuth, ready } from "./util";
import type { BotDefinition, Finding } from "./types";

/** Torch Trends: emerging topics from YouTube's official most-popular chart for your region (1 quota unit/run). */
export const trendsBot: BotDefinition = {
  key: "trends", name: "Torch Trends", purpose: "Finds emerging topics from YouTube's most-popular chart in your region (official API, 1 quota unit per run).",
  defaultIntervalMinutes: 720, defaultDailyRunLimit: 4,
  availability: async (ws) => (await hasConnection(ws, "youtube")) ?? ready(),
  async run(ctx) {
    const auth = await readAuth(ctx.workspaceId, "youtube");
    if (!auth) return { summary: "No YouTube connection", findings: [], skipped: true };
    const region = String(ctx.config.regionCode ?? "NG").toUpperCase().slice(0, 2);
    const category = ctx.config.categoryId ? String(ctx.config.categoryId) : undefined;
    const r = await ytMostPopular(auth, region, category);
    ctx.useUnits(1);
    const vids = r.items ?? [];
    const kw = keywords(vids.map((v) => ({ text: `${v.snippet?.title ?? ""} ${(v.snippet?.tags ?? []).join(" ")}`, weight: Math.log10(Number(v.statistics?.viewCount ?? 0) + 10) })), 20);
    for (const k of kw) {
      const examples = vids.filter((v) => `${v.snippet?.title} ${(v.snippet?.tags ?? []).join(" ")}`.toLowerCase().includes(k.term)).slice(0, 3).map((v) => ({ id: v.id, title: v.snippet?.title }));
      await q(`INSERT INTO trend_topics(workspace_id, source, topic, score, examples) VALUES ($1,$2,$3,$4,$5)`, [ctx.workspaceId, `youtube:mostPopular:${region}${category ? `:${category}` : ""}`, k.term, k.score, JSON.stringify(examples)]);
    }
    const prev = new Map(((ctx.state.topics as { term: string; score: number }[] | undefined) ?? []).map((t) => [t.term, t.score]));
    const findings: Finding[] = [];
    for (const k of kw.slice(0, 10)) {
      const before = prev.get(k.term);
      if (before === undefined || k.score >= before * 1.5)
        findings.push({ kind: "emerging_topic", severity: "opportunity", title: `Emerging on YouTube (${region}): "${k.term}"`, detail: `Appears in ${k.docs} of today's ${vids.length} most-popular videos${before !== undefined ? `, up from score ${before} to ${k.score}` : ""}.`, data: { term: k.term, region, score: k.score }, dedupeKey: `emerging:${region}:${k.term}:${ctx.now.toISOString().slice(0, 10)}` });
    }
    return { summary: `Read ${vids.length} most-popular videos in ${region}; ${kw.length} recurring topics; ${findings.length} emerging.`, findings, state: { topics: kw.map((k) => ({ term: k.term, score: k.score })), region } };
  },
};

/**
 * Torch Competitor: public YouTube channel statistics and recent uploads for channels you add.
 * LinkedIn and Instagram competitors are not tracked: their official APIs don't expose this for
 * personal/creator accounts, and scraping is not allowed.
 */
export const competitorBot: BotDefinition = {
  key: "competitor", name: "Torch Competitor", purpose: "Tracks public stats and new uploads of YouTube channels you choose (official API; no scraping).",
  defaultIntervalMinutes: 1440, defaultDailyRunLimit: 2,
  async availability(ws) {
    const c = await hasConnection(ws, "youtube");
    if (c) return c;
    const n = await q1<{ n: number }>(`SELECT count(*)::int n FROM competitors WHERE workspace_id=$1`, [ws]);
    return n?.n ? ready() : { status: "unavailable", detail: "Add competitor YouTube channels in the Competitor Tracker" };
  },
  async run(ctx) {
    const auth = await readAuth(ctx.workspaceId, "youtube");
    if (!auth) return { summary: "No YouTube connection", findings: [], skipped: true };
    const comps = await q<{ id: string; external_id: string; label: string }>(`SELECT id, external_id, label FROM competitors WHERE workspace_id=$1 AND platform='youtube' LIMIT 50`, [ctx.workspaceId]);
    const r = await ytChannels(auth, comps.map((c) => c.external_id));
    ctx.useUnits(1);
    const findings: Finding[] = [];
    for (const c of comps) {
      const ch = r.items?.find((i) => i.id === c.external_id);
      if (!ch) { findings.push({ kind: "competitor_missing", severity: "warning", title: `Competitor channel not found: ${c.label}`, detail: "Check the channel ID.", dedupeKey: `missing:${c.id}` }); continue; }
      let recent: { videoId?: string; title?: string; publishedAt?: string; views?: number; likes?: number; comments?: number }[] = [];
      const uploads = ch.contentDetails?.relatedPlaylists?.uploads;
      if (uploads) {
        const pl = await ytPlaylistItems(auth, uploads, 5);
        ctx.useUnits(1);
        recent = (pl.items ?? []).map((i) => ({ videoId: i.contentDetails?.videoId, title: i.snippet?.title, publishedAt: i.contentDetails?.videoPublishedAt }));
        const ids = recent.map((x) => x.videoId).filter((x): x is string => Boolean(x));
        if (ids.length) { // How each new video does: one more unit for all of them.
          const stats = new Map((await ytVideos(auth, ids)).items?.map((v) => [v.id, v.statistics]) ?? []), n = (x?: string) => (x === undefined ? undefined : Number(x));
          ctx.useUnits(1);
          recent = recent.map((x) => { const s = x.videoId ? stats.get(x.videoId) : undefined; return s ? { ...x, views: n(s.viewCount), likes: n(s.likeCount), comments: n(s.commentCount) } : x; });
        }
      }
      const subs = ch.statistics?.hiddenSubscriberCount ? null : Number(ch.statistics?.subscriberCount ?? 0);
      const prev = await q1<{ subscribers: string | null; recent: { videoId?: string }[]; captured_at: Date }>(`SELECT subscribers, recent, captured_at FROM competitor_snapshots WHERE competitor_id=$1 ORDER BY captured_at DESC LIMIT 1`, [c.id]);
      await q(`INSERT INTO competitor_snapshots(competitor_id, subscribers, videos, views, recent) VALUES ($1,$2,$3,$4,$5)`, [c.id, subs, Number(ch.statistics?.videoCount ?? 0), Number(ch.statistics?.viewCount ?? 0), JSON.stringify(recent)]);
      const known = new Set((prev?.recent ?? []).map((x) => x.videoId));
      const fresh = prev ? recent.filter((x) => x.videoId && !known.has(x.videoId)) : [];
      for (const v of fresh) findings.push({ kind: "competitor_upload", severity: "info", title: `${c.label} published: ${v.title}`, data: { videoId: v.videoId, competitorId: c.id }, dedupeKey: `upload:${v.videoId}` });
      if (prev?.subscribers && subs !== null) {
        const delta = subs - Number(prev.subscribers);
        if (Math.abs(delta) >= Math.max(100, Number(prev.subscribers) * 0.02))
          findings.push({ kind: "competitor_growth", severity: "info", title: `${c.label}: ${delta > 0 ? "+" : ""}${delta.toLocaleString("en-GB")} subscribers since last check`, data: { competitorId: c.id, delta }, dedupeKey: `growth:${c.id}:${ctx.now.toISOString().slice(0, 10)}` });
      }
    }
    return { summary: `Checked ${comps.length} competitor channel(s); ${findings.length} finding(s).`, findings };
  },
};

/** Torch Feedback: reads comments on your own YouTube videos; flags unanswered questions and negative sentiment. Never replies. */
export const feedbackBot: BotDefinition = {
  key: "feedback", name: "Torch Feedback", purpose: "Reads comments on your own YouTube videos and Instagram posts and flags unanswered questions and sentiment shifts. Read-only: it never replies or likes.",
  defaultIntervalMinutes: 360, defaultDailyRunLimit: 6,
  availability: async (ws) => {
    const yt = await hasConnection(ws, "youtube");
    const ig = await hasConnection(ws, "instagram", "instagram_business_manage_comments");
    if (!yt || !ig) return ready();
    return yt.status === "needs_connection" ? (ig.status === "needs_connection" ? { status: "needs_connection", detail: "Needs a connected YouTube or Instagram account" } : ig) : yt;
  },
  async run(ctx) {
    const findings: Finding[] = [];
    const counts = { positive: 0, negative: 0, neutral: 0, questions: 0 };
    let posts = 0;
    const sources: string[] = [];
    const auth = (await hasConnection(ctx.workspaceId, "youtube")) ? null : await readAuth(ctx.workspaceId, "youtube");
    if (auth) {
      sources.push("YouTube");
      const vids = await q<{ provider_post_id: string; post_id: string }>(
        `SELECT provider_post_id, post_id FROM publications WHERE workspace_id=$1 AND provider='youtube' AND NOT is_mock AND accepted_at > now() - interval '30 days' ORDER BY accepted_at DESC LIMIT 5`, [ctx.workspaceId]);
      posts += vids.length;
      for (const v of vids) {
        const r = await ytCommentThreads(auth, v.provider_post_id);
        ctx.useUnits(1);
        for (const t of r.items ?? []) {
          const text = t.snippet?.topLevelComment?.snippet?.textOriginal ?? "";
          counts[sentiment(text)]++;
          if (isQuestion(text) && (t.snippet?.totalReplyCount ?? 0) === 0) {
            counts.questions++;
            findings.push({ kind: "unanswered_question", severity: "opportunity", title: `Unanswered question: "${text.slice(0, 90)}"`, detail: `From ${t.snippet?.topLevelComment?.snippet?.authorDisplayName ?? "a viewer"}. Reply on YouTube, or turn it into your next post.`, data: { platform: "youtube", videoId: v.provider_post_id, postId: v.post_id, commentId: t.id }, dedupeKey: `question:${t.id}` });
          }
        }
      }
    }
    const igAuth = (await hasConnection(ctx.workspaceId, "instagram", "instagram_business_manage_comments")) ? null : await readAuth(ctx.workspaceId, "instagram");
    if (igAuth) {
      sources.push("Instagram");
      const ig = getProvider("instagram") as InstagramAdapter;
      const media = await q<{ provider_post_id: string; post_id: string }>(
        `SELECT provider_post_id, post_id FROM publications WHERE workspace_id=$1 AND provider='instagram' AND NOT is_mock AND accepted_at > now() - interval '30 days' ORDER BY accepted_at DESC LIMIT 5`, [ctx.workspaceId]);
      posts += media.length;
      for (const m of media) {
        const comments = await ig.listComments(igAuth, m.provider_post_id);
        for (const c of comments) {
          counts[sentiment(c.text)]++;
          if (isQuestion(c.text)) {
            counts.questions++;
            findings.push({ kind: "unanswered_question", severity: "opportunity", title: `Question on Instagram: "${c.text.slice(0, 90)}"`, detail: "Reply on Instagram, or turn it into your next post.", data: { platform: "instagram", mediaId: m.provider_post_id, postId: m.post_id, commentId: c.id }, dedupeKey: `ig-question:${c.id}` });
          }
        }
      }
    }
    if (!sources.length) return { summary: "No YouTube or Instagram connection with comment access", findings: [], skipped: true };
    const total = counts.positive + counts.negative + counts.neutral;
    if (total >= 10 && counts.negative / total >= 0.3)
      findings.push({ kind: "negative_sentiment", severity: "warning", title: `${Math.round((counts.negative / total) * 100)}% of recent comments are negative`, detail: "Read the latest comments before posting more on the same topic.", dedupeKey: `negative:${ctx.now.toISOString().slice(0, 10)}` });
    return { summary: `Read ${total} comments on ${posts} post(s) (${sources.join(" + ")}): ${counts.positive} positive, ${counts.negative} negative, ${counts.questions} questions.`, findings, state: { ...ctx.state, lastCounts: counts } };
  },
};
