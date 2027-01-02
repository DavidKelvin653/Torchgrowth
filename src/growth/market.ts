import { q } from "@/lib/db";

/** Competitors and topics, only from what the tracking bots read through official APIs. Nothing is estimated. */
export type Video = { id: string | null; title: string; at: string | null; views: number | null; likes: number | null; comments: number | null };
export type Rival = { id: string; label: string; channel: string; checked: Date | null; subscribers: number | null; videos: number | null; views: number | null; recent: Video[]; points: { day: string; views: number }[] };
type Raw = { videoId?: string; id?: string; title?: string; publishedAt?: string; views?: number; likes?: number; comments?: number };
const DAY = 864e5, iso = (t: number) => new Date(t).toISOString().slice(0, 10);

export async function rivals(ws: { id: string; timezone: string }, days: number): Promise<Rival[]> {
  const rows = await q<{ id: string; label: string; channel: string; checked: Date | null; subscribers: string | null; videos: string | null; views: string | null; recent: Raw[] | null; points: { day: string; views: number }[] | null }>(`SELECT c.id, c.label, c.external_id channel, s.captured_at checked, s.subscribers, s.videos, s.views, s.recent,
      (SELECT json_agg(x ORDER BY x.day) FROM (SELECT (captured_at AT TIME ZONE $2)::date::text AS day, max(views)::float8 views FROM competitor_snapshots WHERE competitor_id=c.id AND views IS NOT NULL AND captured_at > now() - make_interval(days => $3::int) GROUP BY 1) x) points
      FROM competitors c LEFT JOIN LATERAL (SELECT * FROM competitor_snapshots WHERE competitor_id=c.id ORDER BY captured_at DESC LIMIT 1) s ON true WHERE c.workspace_id=$1 ORDER BY c.created_at LIMIT 50`, [ws.id, ws.timezone, days]);
  const n = (x: string | number | null | undefined) => (x === null || x === undefined ? null : Number(x));
  return rows.map((r) => ({ id: r.id, label: r.label, channel: r.channel, checked: r.checked, subscribers: n(r.subscribers), videos: n(r.videos), views: n(r.views), points: r.points ?? [], recent: (r.recent ?? []).map((v) => ({ id: v.videoId ?? v.id ?? null, title: v.title ?? "Video", at: v.publishedAt ?? null, views: n(v.views), likes: n(v.likes), comments: n(v.comments) })) }));
}
/** The views a channel gained on each day. Between two looks they are divided evenly; before the first look they are unknown. */
export function gains(points: { day: string; views: number }[], from: string, to: string): (number | null)[] {
  const out: (number | null)[] = [], p = points.map((x) => ({ t: Date.parse(x.day), v: x.views }));
  for (let t = Date.parse(from); t <= Date.parse(to); t += DAY) { const b = p.findIndex((x) => x.t >= t), hi = p[b], lo = p[b - 1]; out.push(hi && lo ? Math.max(0, (hi.v - lo.v) / ((hi.t - lo.t) / DAY)) : null); } return out;
}
const sum = (x: (number | null)[]) => (x.every((v) => v === null) ? null : x.reduce<number>((a, b) => a + (b ?? 0), 0));
/** Last `n` days against the `n` days before. The change is said only when both are known completely. */
export function growth(r: Rival, today: string, n: number) { const t = Date.parse(today), now = gains(r.points, iso(t - (n - 1) * DAY), today), old = gains(r.points, iso(t - (2 * n - 1) * DAY), iso(t - n * DAY)), known = (x: (number | null)[]) => x.filter((v) => v !== null).length >= n - 1; return { now: known(now) ? sum(now) : null, before: known(old) ? sum(old) : null, line: now.filter((v): v is number => v !== null) }; }
/** How the new views of each day were split among the channels. */
export function shares(list: Rival[], from: string, to: string): (number | null)[][] { const g = list.map((r) => gains(r.points, from, to)); return g.map((own) => own.map((v, i) => { const all = g.reduce((n, x) => n + (x[i] ?? 0), 0); return v === null || all <= 0 ? null : (v / all) * 100; })); }

export type Topic = { topic: string; score: number; line: { day: string; score: number }[]; change: number | null; videos: string[] };
export const regionOf = (source: string) => /^[a-z_]+:[a-zA-Z]+:([A-Z]{2})\b/.exec(source)?.[1] ?? null;
export async function topics(ws: { id: string; timezone: string }, days: number, region: string | null): Promise<{ list: Topic[]; regions: string[]; at: Date | null }> {
  const rows = await q<{ topic: string; source: string; day: string; score: number; videos: { title?: string }[]; at: Date }>(`SELECT DISTINCT ON (source, topic, (captured_at AT TIME ZONE $2)::date) topic, source, (captured_at AT TIME ZONE $2)::date::text AS day, score::float8 score, examples videos, captured_at at FROM trend_topics WHERE workspace_id=$1 AND captured_at > now() - make_interval(days => $3::int) ORDER BY source, topic, (captured_at AT TIME ZONE $2)::date, captured_at DESC`, [ws.id, ws.timezone, days + 1]);
  const regions = [...new Set(rows.map((r) => regionOf(r.source)).filter((x): x is string => Boolean(x)))].sort(), m = new Map<string, Topic>(), at = rows.reduce<Date | null>((a, r) => (!a || r.at > a ? r.at : a), null);
  for (const r of rows) { if (region && regionOf(r.source) !== region) continue; const t = m.get(r.topic) ?? { topic: r.topic, score: 0, line: [], change: null, videos: [] }, same = t.line.find((x) => x.day === r.day); if (same) same.score = Math.max(same.score, r.score); else t.line.push({ day: r.day, score: r.score }); t.videos = [...new Set([...t.videos, ...r.videos.map((v) => v.title ?? "").filter(Boolean)])].slice(0, 6); m.set(r.topic, t); }
  const newest = rows.reduce((a, r) => (r.day > a ? r.day : a), "");
  for (const t of m.values()) { t.line.sort((a, b) => a.day.localeCompare(b.day)); const a = t.line[0]!, z = t.line.at(-1)!; t.score = z.day === newest ? z.score : 0; t.change = t.line.length > 1 && a.score > 0 ? (t.score - a.score) / a.score : null; }
  return { list: [...m.values()].filter((t) => t.score > 0).sort((a, b) => b.score - a.score), regions, at };
}
/** Other topics that share a word or a video with this one. */
export function related(t: Topic, all: Topic[], n = 5): string[] { const words = new Set(t.topic.toLowerCase().split(/\s+/).filter((w) => w.length > 3)); return all.filter((x) => x.topic !== t.topic && (x.videos.some((v) => t.videos.includes(v)) || x.topic.toLowerCase().split(/\s+/).some((w) => words.has(w)))).slice(0, n).map((x) => x.topic); }
/** The topic that grew most, with at least three looks at it. */
export const breakout = (all: Topic[]) => all.filter((t) => t.line.length >= 3 && (t.change ?? 0) > 0).sort((a, b) => b.change! - a.change!)[0] ?? null;
