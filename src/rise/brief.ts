import { DateTime } from "luxon";
import { listApprovals } from "@/agents/guardian";
import { preparedWork } from "@/domain/prepared";
import { q, q1 } from "@/lib/db";
import { show } from "@/lib/minor";
import type { Workspace } from "@/lib/workspace";
import { view } from "@/path/path";
import { TOPIC_LABELS } from "./topics";
import { dayIn, view as careerView } from "@/career/store";
import { soon } from "@/career/plan";
import { waiting as introductions } from "@/network/network";
import { soonMeetings } from "@/network/meetings";

/**
 * What the morning is about. Read from the records at the moment it is asked for, so a right that was taken away or a record that was
 * corrected counts at once, and nothing of it is stored. No model is asked. What is not known is said to be not known, never filled in.
 */
export const TOPICS = TOPIC_LABELS;
export type Topic = keyof typeof TOPICS;
/** What the evening asks about. The ids are checked again when something is saved. */
export type Focus = { kind: "step"; path: string; n: number; name: string } | { kind: "mission"; id: string; name: string };
export type Point = { topic: Topic; say: string; /** The answer to "Why?" or "How do you know?". */ because: string; source: string; href: string; period: string | null; /** When the source was last written to. Null when it is simply how things stand now. */ asOf: string | null; /** Too old to speak of today. */ old: boolean; act: string; small: string; focus: Focus | null };
export type Brief = { hello: string; points: Point[]; note: string | null; at: string };
const n = (x: number, one: string, many: string) => `${x === 1 ? "One" : x} ${x === 1 ? one : many}`, H = 3600_000;

async function gather(ws: Workspace, userId: string, now: Date, want: Set<Topic>): Promise<Point[]> {
  const since = new Date(now.getTime() - 24 * H), prev = new Date(now.getTime() - 48 * H), out: Point[] = [], day = "the last 24 hours, next to the 24 hours before";
  const when = (d: Date) => DateTime.fromJSDate(d, { zone: ws.timezone }).toFormat("d LLL, HH:mm");
  const [waiting, ready, asks, lists, paid, post, found, mission, path, job, asking, meets] = await Promise.all([
    want.has("customers") ? q1<{ n: number; oldest: Date | null }>(`SELECT count(*)::int n, min(t.waiting_since) oldest FROM inbox_threads t WHERE t.workspace_id=$1 AND t.status<>'closed' AND t.waiting_since IS NOT NULL AND NOT COALESCE((SELECT m.simulated FROM inbox_messages m WHERE m.thread_id=t.id AND m.direction='in' ORDER BY m.at DESC LIMIT 1), false)`, [ws.id]) : null,
    want.has("decisions") ? preparedWork(ws.id) : [], want.has("decisions") ? listApprovals(ws.id) : [],
    want.has("list") ? q<{ name: string; id: string; source: string | null; n: number; before: number; last: Date | null }>(`SELECT l.id, l.name, CASE WHEN s.referred_by IS NOT NULL THEN 'a friend''s invitation' ELSE NULLIF(translate(s.source,'-_','  '),'') END source, count(*) FILTER (WHERE s.created_at >= $2)::int n, count(*) FILTER (WHERE s.created_at < $2)::int before, max(s.created_at) "last" FROM launch_signups s JOIN launches l ON l.id=s.launch_id WHERE s.workspace_id=$1 AND s.created_at >= $3 AND s.created_at <= $4 GROUP BY 1,2,3`, [ws.id, since, prev, now]) : [],
    want.has("sales") ? q<{ currency: string; now: string; before: string; n: number; last: Date }>(`SELECT p.currency, COALESCE(sum(p.amount-p.refunded) FILTER (WHERE p.paid_at >= $2),0)::text "now", COALESCE(sum(p.amount-p.refunded) FILTER (WHERE p.paid_at < $2),0)::text before, count(*) FILTER (WHERE p.paid_at >= $2 AND p.amount > p.refunded)::int n, max(p.paid_at) "last" FROM payments p LEFT JOIN invoices i ON i.id=p.invoice_id WHERE p.workspace_id=$1 AND p.status='confirmed' AND p.mode<>'test' AND COALESCE(NOT i.test, true) AND p.paid_at >= $3 AND p.paid_at <= $4 GROUP BY 1 ORDER BY count(*) DESC`, [ws.id, since, prev, now]) : [],
    want.has("posts") ? q1<{ id: string; caption: string; seen: number; at: Date; source: string }>(`SELECT p.id, left(r.caption, 60) caption, COALESCE(m.views, m.impressions, m.members_reached) seen, m.captured_at at, m.source FROM post_metrics m JOIN posts p ON p.id=m.post_id JOIN post_revisions r ON r.id=p.latest_revision_id JOIN social_connections s ON s.id=p.connection_id WHERE m.workspace_id=$1 AND p.status='VERIFIED' AND s.provider<>'mock' AND m.captured_at <= $2 AND COALESCE(m.views, m.impressions, m.members_reached) IS NOT NULL ORDER BY m.captured_at DESC LIMIT 1`, [ws.id, now]) : null,
    want.has("market") ? q1<{ title: string; detail: string | null; bot: string; at: Date }>(`SELECT title, left(detail,200) detail, bot, updated_at at FROM bot_findings WHERE workspace_id=$1 AND status='open' AND severity<>'danger' AND updated_at >= $2 AND updated_at <= $3 ORDER BY updated_at DESC LIMIT 1`, [ws.id, prev, now]) : null,
    want.has("mission") ? q1<{ id: string; title: string; idea: string | null; ends: string }>(`SELECT m.id, m.title, m.ends_on::text ends, (SELECT left(i.body,140) FROM joint_ideas i WHERE i.mission_id=m.id AND i.done_at IS NULL ORDER BY i.created_at LIMIT 1) idea FROM joint_missions m WHERE m.workspace_id=$1 AND m.status='active' AND m.starts_on <= $2::date AND m.ends_on >= $2::date ORDER BY (m.owner_id=$3) DESC, m.ends_on LIMIT 1`, [ws.id, DateTime.fromJSDate(now, { zone: ws.timezone }).toISODate(), userId]) : null,
    want.has("step") ? view({ ws: ws.id, user: userId, tz: ws.timezone }) : null,
    want.has("career") ? careerView(userId, ws.timezone, now) : null, want.has("career") ? introductions(userId) : 0, want.has("career") ? soonMeetings(userId, ws.timezone, now) : [],
  ]);
  const add = (p: Omit<Point, "old" | "focus" | "asOf"> & { asOf: Date | null; old?: boolean; focus?: Focus }) => out.push({ old: false, focus: null, ...p, asOf: p.asOf?.toISOString() ?? null });

  if (waiting?.n) add({ topic: "customers", say: `${n(waiting.n, "customer is", "customers are")} waiting for an answer.`, because: `Their last message has no answer in your inbox. The oldest came on ${when(waiting.oldest!)}.`, source: "Your inbox", href: "/messaging?tab=inbox", period: null, asOf: null, act: "Answer the one who waited longest.", small: "Answer one customer now." });
  const open = ready.length + asks.length;
  if (open) add({ topic: "decisions", say: `${n(open, "thing waits", "things wait")} for your yes or no.`, because: `Torch prepared ${ready.length} on Today, and agents asked for ${asks.length} in Decisions. Nothing was sent.`, source: "Today and Decisions", href: ready.length ? "/today" : "/approvals", period: null, asOf: null, act: "Look through them and decide.", small: "Decide on the first one." });
  const byList = new Map<string, typeof lists>(); for (const r of lists) byList.set(r.id, [...(byList.get(r.id) ?? []), r]);
  const top = [...byList.values()].map((rows) => ({ name: rows[0]!.name, id: rows[0]!.id, n: rows.reduce((t, r) => t + r.n, 0), before: rows.reduce((t, r) => t + r.before, 0), by: rows.filter((r) => r.n && r.source).sort((a, b) => b.n - a.n)[0], last: new Date(Math.max(...rows.map((r) => r.last?.getTime() ?? 0))) })).sort((a, b) => b.n - a.n)[0];
  if (top?.n) add({ topic: "list", say: `${n(top.n, "person", "people")} joined the list for “${top.name}” since this time yesterday.${top.by ? ` ${top.by.n === top.n ? (top.n === 1 ? "They" : "All of them") : top.by.n === 1 ? "One" : top.by.n} came through “${top.by.source}”.` : ""}`,
    because: `The day before it was ${top.before}. ${top.by ? `${n(top.by.n, "sign-up carries", "sign-ups carry")} the label “${top.by.source}” from the link they opened. The link could have been shared elsewhere, so this does not prove what made them join.` : "Their links carried no label, so Torch does not know where they came from."}`, source: "The sign-ups of your launch page", href: `/launches?l=${top.id}`, period: day, asOf: top.last, act: "Ask the newest ones what they want to try first.", small: "Write one question you would like to ask them." });
  const cash = paid.find((p) => p.n > 0);
  if (cash) add({ topic: "sales", say: `${show(cash.now, cash.currency)} came in from ${n(cash.n, "payment", "payments").toLowerCase()} since this time yesterday.`, because: `The 24 hours before brought ${show(cash.before, cash.currency)}. Only confirmed payments count, after refunds. One day says little about a trend, and Torch does not know what caused it.`, source: "Confirmed payments", href: "/money", period: day, asOf: cash.last, act: "Thank the newest customer and ask what made them buy.", small: "Look at who paid." });
  if (mission) add({ topic: "mission", say: mission.idea ? `For “${mission.title}”, someone on your team wrote: “${mission.idea}”` : `“${mission.title}” is running until ${DateTime.fromISO(mission.ends).toFormat("d LLL")}.`, because: mission.idea ? "It is the oldest idea in that mission that nobody has marked as done." : "It is the shared mission that ends first. Its results are on its own page.", source: "Shared missions", href: `/joint?m=${mission.id}`, period: null, asOf: null, act: mission.idea ? "Decide whether to do it." : "Do one thing for it today.", small: "Open it and pick one thing.", focus: { kind: "mission", id: mission.id, name: mission.title } });
  const p = path?.path, t = p && !p.paused ? p.today : null;
  if (p && t) { const s = p.steps[t.n - 1]!, last = p.steps.flatMap((x) => x.proof).sort((a, b) => b.at.localeCompare(a.at))[0];
    add({ topic: "step", say: `${p.direction.title}. Your step is “${t.name}”. ${s.state === "blocked" ? t.stuck : t.late ? t.small : t.do}`, because: `${t.why} ${s.state === "blocked" ? "You said that you were stuck, so this is another way in." : t.late ? "It waited from an earlier day, so this is the smaller version." : "It is the next step on the path you chose."}`, source: "Your path", href: "/path", period: null, asOf: last ? new Date(last.at) : null, act: s.state === "blocked" ? t.stuck : t.do, small: t.small, focus: { kind: "step", path: p.id, n: t.n, name: t.name } }); }
  if (post) { const old = now.getTime() - post.at.getTime() > 48 * H; add({ topic: "posts", say: `Your post “${post.caption.trim()}” was seen ${post.seen.toLocaleString("en-GB")} times${old ? `, as of ${when(post.at)}. Nothing newer has arrived` : ""}.`, because: `${post.source === "owner_entered" ? "Someone in your team typed this number in" : "This number came from the network where it was published"} on ${when(post.at)}.${old ? " It is too old to say anything about today." : ""}`, source: "Post figures", href: `/posts/${post.id}`, period: "since it was published", asOf: post.at, old, act: "Look at what people wrote under it.", small: "Read the newest comment." }); }
  if (found) add({ topic: "market", say: `A tracker noticed: ${found.title}`, because: `${found.detail ? `${found.detail} ` : ""}It was seen on ${when(found.at)}. It is an observation, not proof of a cause.`, source: "Trackers", href: "/bots", period: null, asOf: found.at, act: "Read it and decide whether it matters to you.", small: "Read it." });
  if (asking) add({ topic: "career", say: `${n(asking, "person asks", "people ask")} to be introduced to you.`, because: "They answered a request in the member network. They do not have your contact details.", source: "Member network", period: null, asOf: null, href: "/network?view=people", act: "Say yes or no, both are fine.", small: "Read the first one." });
  for (const m of meets.slice(0, 2)) add(m.on ? { topic: "career", say: `You said you come to “${m.title}” ${m.when}${m.place ? `, ${m.place}` : ""}.`, because: `It is a meeting of the group “${m.name}”. Somebody in the group planned it, and Torch has not checked it.`, source: "Member network", period: null, asOf: null, href: `/network?view=groups&g=${m.group}`, act: "Look at how to get there.", small: "Say so in the group if you cannot come." }
    : { topic: "career", say: m.cancelled ? `“${m.title}”, planned for ${m.when}, was cancelled.` : `“${m.title}”, planned for ${m.when}, is being checked. Do not go before it is open again.`, because: `You said you come. It was planned in the group “${m.name}”.`, source: "Member network", period: null, asOf: null, href: `/network?view=groups&g=${m.group}`, act: "You do not need to do anything.", small: "Nothing to do." });
  if (job && !job.career.paused) {
    const s = soon({ ...job, today: dayIn(ws.timezone, now) }), on = (d: string) => DateTime.fromISO(d).toFormat("d LLL"), names = (l: { title: string }[]) => l.slice(0, 2).map((x) => `“${x.title}”`).join(" and "), base = { topic: "career" as const, source: "Your career", period: null, asOf: null, small: "Open it and do only the first line." };
    if (s.interviews.length) add({ ...base, say: `Your interview for ${names(s.interviews.slice(0, 1))} is on ${on(s.interviews[0]!.next_on!)}.`, because: "You wrote this date down yourself.", href: `/career?view=practice&j=${s.interviews[0]!.id}`, act: "Would you like to practise one question?" });
    else if (s.closing.length) add({ ...base, say: `${n(s.closing.length, "saved application closes", "saved applications close")} within a week: ${names(s.closing)}. The first is on ${on(s.closing[0]!.closes_on!)}.`, because: `The dates come from what you saved. ${s.closing[0]!.checked_at ? `Torch last read the page on ${when(new Date(s.closing[0]!.checked_at))}.` : "Torch has not read the page itself."}`, href: `/career?view=jobs&j=${s.closing[0]!.id}`, act: "Would you like to practise the interview or review your CV?" });
    else if (job.task && !job.doneToday) add({ ...base, say: `For your career today: ${job.task.title}.`, because: job.task.why, href: `/career?view=${job.task.view}`, act: `It takes about ${job.task.minutes} minutes.` });
  }
  return out;
}

const ORDER: Topic[] = ["customers", "list", "sales", "decisions", "mission", "step", "career", "market", "posts"];
/** One thing first. The rest waits until the person asks for something else. */
export async function brief(ws: Workspace, userId: string, topics: string[] = Object.keys(TOPICS), now = new Date()): Promise<Brief> {
  const points = (await gather(ws, userId, now, new Set(topics as Topic[]))).sort((a, b) => Number(a.old) - Number(b.old) || ORDER.indexOf(a.topic) - ORDER.indexOf(b.topic)), h = DateTime.fromJSDate(now, { zone: ws.timezone }).hour;
  const figures = points.some((p) => !p.old && (p.topic === "list" || p.topic === "sales" || p.topic === "customers"));
  return { hello: h < 12 ? "Good morning." : h < 17 ? "Good afternoon." : "Good evening.", points, at: now.toISOString(), note: figures ? null : points.length ? "There is nothing new in your figures since this time yesterday, so this is about your next task." : "Torch has nothing recorded to report yet. A good first step is to choose a direction." };
}
/** What the evening asks about: what the morning was about, else the step or mission that is open now. */
export async function focusNow(ws: Workspace, userId: string, now = new Date()): Promise<Focus | null> {
  const r = await q1<{ focus: Focus }>(`SELECT focus FROM rise_occurrences WHERE user_id=$1 AND workspace_id=$2 AND kind='morning' AND focus IS NOT NULL AND due_at > $3::timestamptz - interval '20 hours' AND due_at <= $3 ORDER BY due_at DESC LIMIT 1`, [userId, ws.id, now]);
  const points = await gather(ws, userId, now, new Set<Topic>(["step", "mission"])), same = (f: Focus) => points.some((p) => p.focus && JSON.stringify([p.focus.kind, "id" in p.focus ? p.focus.id : [p.focus.path, p.focus.n]]) === JSON.stringify([f.kind, "id" in f ? f.id : [f.path, f.n]]));
  return r && same(r.focus) ? r.focus : points.find((p) => p.topic === "step")?.focus ?? points[0]?.focus ?? null;
}
