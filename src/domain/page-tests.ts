import { z } from "zod";
import { q, q1 } from "@/lib/db";
import { audit } from "@/lib/audit";
import { AppError, notFound } from "@/lib/errors";
import { twoProportionP } from "./growth";
import { getPage, imageProblems, PageContent, publishProblems, type FormBlock, type PageContentT } from "./pages";

/**
 * Page A/B tests. The sample size is fixed before the start and results are judged once, when both versions reach it and
 * at least 7 days have passed, so an early lead is never called a winner. After 60 days a test ends without one.
 * The better version is recommended; only a person can publish it.
 */
export const MIN_DAYS = 7, MAX_DAYS = 60;
export type PageTest = { id: string; page_id: string; hypothesis: string; version_a: number; version_b: number; min_visitors: number; visitors_a: number; visitors_b: number; status: string; winner: "A" | "B" | null; p_value: string | null; verdict: string | null; started_at: Date; ended_at: Date | null; sent_a: number; sent_b: number };
const SENT = `(SELECT count(*)::int FROM site_submissions s WHERE s.experiment_id=e.id AND s.arm='A') sent_a, (SELECT count(*)::int FROM site_submissions s WHERE s.experiment_id=e.id AND s.arm='B') sent_b`;

export async function startTest(workspaceId: string, userId: string, pageId: string, raw: unknown) {
  const b = z.object({ versionB: z.number().int().min(1), hypothesis: z.string().trim().min(5).max(300), minVisitors: z.number().int().min(100).max(100_000).default(400) }).strict().parse(raw);
  const { page, versions } = await getPage(workspaceId, pageId);
  if (!page.live_version) throw new AppError("NOT_LIVE", "Publish the page first. The live version is version A.", 409);
  const v = versions.find((x) => x.version === b.versionB);
  if (!v || b.versionB === page.live_version) throw new AppError("BAD_VERSION", "Choose a saved version that is different from the live one", 422);
  const content = PageContent.parse(v.content), live = PageContent.parse(versions.find((x) => x.version === page.live_version)?.content ?? v.content);
  const site = page.site_id ? await (await import("./sites")).siteRules(page.site_id) : undefined;
  const bad = [...publishProblems(content, site), ...(await imageProblems(workspaceId, content))];
  if (bad.length) throw new AppError("NOT_READY", bad.join(". "), 422);
  const form = (c: PageContentT) => c.blocks.some((x): x is FormBlock => x.type === "form");
  if (!form(content) || !form(live)) throw new AppError("NO_GOAL", "Both versions need a form: sent forms are the result being measured", 422);
  if (await q1(`SELECT 1 FROM page_experiments WHERE page_id=$1 AND status='running'`, [pageId])) throw new AppError("TEST_RUNNING", "A test is already running on this page", 409);
  const r = await q1<{ id: string }>(`INSERT INTO page_experiments(workspace_id, page_id, hypothesis, version_a, version_b, min_visitors, started_by) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`, [workspaceId, pageId, b.hypothesis, page.live_version, b.versionB, b.minVisitors, userId]);
  await audit({ workspaceId, actor: `user:${userId}`, action: "page.test_start", entityType: "page", entityId: pageId, metadata: { a: page.live_version, b: b.versionB } });
  return { id: r!.id };
}
export async function stopTest(workspaceId: string, userId: string, pageId: string) {
  const r = await q1(`UPDATE page_experiments SET status='stopped', verdict='Stopped early. No conclusion.', ended_at=now() WHERE workspace_id=$1 AND page_id=$2 AND status='running' RETURNING id`, [workspaceId, pageId]);
  if (!r) throw notFound("Running test");
  await audit({ workspaceId, actor: `user:${userId}`, action: "page.test_stop", entityType: "page", entityId: pageId });
}
export const listTests = (workspaceId: string, pageId: string) => q<PageTest>(`SELECT e.*, ${SENT} FROM page_experiments e WHERE e.workspace_id=$1 AND e.page_id=$2 ORDER BY e.started_at DESC LIMIT 10`, [workspaceId, pageId]);

/** Which version a visitor sees. `seen` is the arm from their cookie; a new visitor is assigned at random and counted once. */
export async function assign(pageId: string, seen: (id: string) => string | undefined, isBot: boolean, random = Math.random) {
  const e = await q1<{ id: string; content_a: unknown; content_b: unknown }>(`SELECT e.id, a.content content_a, b.content content_b FROM page_experiments e JOIN site_page_versions a ON a.page_id=e.page_id AND a.version=e.version_a JOIN site_page_versions b ON b.page_id=e.page_id AND b.version=e.version_b WHERE e.page_id=$1 AND e.status='running'`, [pageId]);
  if (!e || isBot) return null;
  const prior = seen(e.id), arm: "A" | "B" = prior === "A" || prior === "B" ? prior : random() < 0.5 ? "A" : "B";
  if (prior !== arm) await q(arm === "A" ? `UPDATE page_experiments SET visitors_a=visitors_a+1 WHERE id=$1` : `UPDATE page_experiments SET visitors_b=visitors_b+1 WHERE id=$1`, [e.id]);
  return { id: e.id, arm, content: PageContent.parse(arm === "A" ? e.content_a : e.content_b) };
}

export function judgeTest(e: Pick<PageTest, "min_visitors" | "visitors_a" | "visitors_b" | "sent_a" | "sent_b" | "started_at">, now = new Date()): { done: false } | { done: true; winner: "A" | "B" | null; p: number | null; verdict: string } {
  const days = (+now - +new Date(e.started_at)) / 86400_000, enough = Math.min(e.visitors_a, e.visitors_b) >= e.min_visitors;
  if (!(enough && days >= MIN_DAYS)) return days >= MAX_DAYS ? { done: true, winner: null, p: null, verdict: `Too few visitors in ${MAX_DAYS} days. No conclusion.` } : { done: false };
  const sa = Math.min(e.sent_a, e.visitors_a), sb = Math.min(e.sent_b, e.visitors_b), ra = sa / e.visitors_a, rb = sb / e.visitors_b, p = twoProportionP(sa, e.visitors_a, sb, e.visitors_b);
  const f = (x: number) => `${(x * 100).toFixed(1)}%`;
  if (p === null || p >= 0.05) return { done: true, winner: null, p, verdict: `No clear difference: A ${f(ra)}, B ${f(rb)}. Keep the simpler version.` };
  const w = rb > ra ? "B" : "A";
  return { done: true, winner: w, p, verdict: `Version ${w} did better: A ${f(ra)}, B ${f(rb)}. A difference this large would be unusual by chance (p ${p < 0.001 ? "< 0.001" : `= ${p.toFixed(3)}`}).` };
}
export async function evaluateTests(now = new Date()) {
  let n = 0;
  for (const e of await q<PageTest>(`SELECT e.*, ${SENT} FROM page_experiments e WHERE e.status='running'`)) {
    const j = judgeTest(e, now);
    if (!j.done) continue;
    await q(`UPDATE page_experiments SET status='concluded', winner=$2, p_value=$3, verdict=$4, ended_at=now() WHERE id=$1 AND status='running'`, [e.id, j.winner, j.p, j.verdict]);
    n++;
  }
  return n;
}
