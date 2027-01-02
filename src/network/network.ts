import { DateTime } from "luxon";
import { z } from "zod";
import { audit } from "@/lib/audit";
import { q, q1, tx } from "@/lib/db";
import { AppError, conflict, forbidden, notFound } from "@/lib/errors";
import { clean, day, Id, LEADER, M, NOT_BLOCKED, row, s, words, type Member } from "./base";
import { leaveAll } from "./groups";
import { checkedOf, forgetReviews, type Checked } from "./reviews";
import { fit, KINDS, PARTNERS, PAY, screen, weight, WHY, type Kind, type Listing } from "./rules";

/**
 * People who chose to be findable, what they look for, and introductions. Nobody's contact leaves Torch's hands before both sides said yes.
 * Switches for the whole installation, all off at first. Agents have no way in here. A teammate or an employer sees no more than any other member.
 */
export type Flags = { members: boolean; helpers: boolean; groups: boolean; events: boolean; reviews: boolean };
export const flags = async (): Promise<Flags> => { const v = (await q1<{ v: Partial<Flags> }>(`SELECT value v FROM system_settings WHERE key='network'`))?.v; const members = Boolean(v?.members), groups = members && Boolean(v?.groups); return { members, helpers: Boolean(v?.helpers), groups, events: groups && Boolean(v?.events), reviews: members && Boolean(v?.reviews) }; };
export const setFlags = (f: Partial<Flags>) => q(`INSERT INTO system_settings(key, value) VALUES ('network', $1) ON CONFLICT (key) DO UPDATE SET value=$1, updated_at=now()`, [JSON.stringify(f)]);

export type { Member } from "./base";
export type Open = Listing & { by: string; headline: string; why: string | null; asked: boolean; checked: Checked[] };
export type Mine = Listing & { brief: string; state: "waiting" | "open" | "refused" | "suspended" | "closed"; over: boolean; held: string[]; decided_why: string | null; people: { id: string; name: string; headline: string; about: string; place: string; available: string; skills: string[]; why: string; checked: Checked[] }[] };
export type Intro = { id: string; mine: boolean; listing: string; kind: Kind; name: string; headline: string; message: string; state: "asked" | "accepted" | "declined" | "withdrawn" | "ended"; contact: string | null; brief: string | null; created_at: string; live: boolean };
export type Net = { me: Member | null; today: string; open: Open[]; mine: Mine[]; intros: Intro[]; blocked: { id: string; name: string }[] };

const L = `l.id, l.kind, l.title, l.body, l.pay, l.pay_note, l.timing, l.place, l.eligible, l.skills, l.closes_on::text`;

export async function network(user: string, now = new Date()): Promise<Net> {
  const me = await row(user), today = day(now); if (!me) return { me: null, today, open: [], mine: [], intros: [], blocked: [] };
  const [open, mine, intros, blocked] = await Promise.all([
    me.suspended_at ? [] : q<Listing & { by: string; headline: string; member_id: string; asked: boolean }>(`SELECT ${L}, m.name "by", m.headline, l.member_id, EXISTS (SELECT 1 FROM network_intros i WHERE i.listing_id=l.id AND (i.from_id=$1 OR i.to_id=$1)) asked FROM network_listings l JOIN network_members m ON m.id=l.member_id WHERE l.state='open' AND l.closes_on >= $2 AND l.member_id<>$1 AND m.suspended_at IS NULL AND m.left_at IS NULL AND ${NOT_BLOCKED("$1", "l.member_id")} ORDER BY l.created_at DESC LIMIT 200`, [me.id, today]),
    q<Omit<Mine, "over" | "people">>(`SELECT ${L}, l.brief, l.state, l.held, l.decided_why FROM network_listings l WHERE l.member_id=$1 ORDER BY l.created_at DESC LIMIT 50`, [me.id]),
    q<Intro>(`SELECT i.id, i.from_id=$1 mine, l.title listing, l.kind, o.name, o.headline, i.message, i.state, CASE WHEN i.state='accepted' THEN CASE WHEN i.from_id=$1 THEN i.to_contact ELSE i.from_contact END END contact, CASE WHEN i.state='accepted' AND l.brief<>'' THEN l.brief END brief, i.created_at::text, (l.state='open' AND l.closes_on >= $2 AND o.suspended_at IS NULL) live
      FROM network_intros i JOIN network_listings l ON l.id=i.listing_id JOIN network_members o ON o.id=CASE WHEN i.from_id=$1 THEN i.to_id ELSE i.from_id END WHERE (i.from_id=$1 OR i.to_id=$1) AND ${NOT_BLOCKED("i.from_id", "i.to_id")} ORDER BY i.created_at DESC LIMIT 200`, [me.id, today]),
    q<{ id: string; name: string }>(`SELECT m.id, m.name FROM network_blocks k JOIN network_members m ON m.id=k.blocked_id WHERE k.member_id=$1 ORDER BY k.created_at DESC`, [me.id])]);
  const live = mine.filter((l) => l.state === "open" && l.closes_on >= today), people = live.length && !me.suspended_at ? await q<Member>(`SELECT ${M} FROM network_members m WHERE m.found AND m.suspended_at IS NULL AND m.left_at IS NULL AND m.id<>$1 AND (m.skills && $2 OR m.kinds && $3) AND ${NOT_BLOCKED("$1", "m.id")} ORDER BY m.created_at DESC LIMIT 200`, [me.id, [...new Set(live.flatMap((l) => l.skills))], [...new Set(live.map((l) => l.kind))]]) : [];
  const had = live.length ? new Set((await q<{ k: string }>(`SELECT listing_id || ':' || CASE WHEN from_id=$1 THEN to_id ELSE from_id END k FROM network_intros WHERE from_id=$1 OR to_id=$1`, [me.id])).map((x) => x.k)) : new Set<string>();
  const checked = (await flags()).reviews ? await checkedOf([...open.map((l) => l.member_id), ...people.map((p) => p.id)], now) : new Map<string, Checked[]>();
  return { me, today, blocked, intros, open: open.map(({ member_id, ...l }) => ({ ...l, why: fit(l, me), checked: checked.get(member_id) ?? [] })).sort((a, b) => weight(b, me) - weight(a, me)),
    mine: mine.map((l) => ({ ...l, over: l.closes_on < today, people: live.includes(l) ? people.filter((p) => !had.has(`${l.id}:${p.id}`)).map((p) => ({ p, why: fit(l, p), w: weight(l, p) })).filter((x) => x.why).sort((a, b) => b.w - a.w).slice(0, 10).map(({ p, why }) => ({ id: p.id, name: p.name, headline: p.headline, about: p.about, place: p.place, available: p.available, skills: p.skills, why: why!, checked: checked.get(p.id) ?? [] })) : [] })) };
}
/** How many people wait for an answer, for the morning briefing. */
/** Skills of this person that a member looked at, for the person's own career link. Nothing while the network or this part is closed, or the person is suspended or gone. */
export const checkedFor = async (user: string): Promise<Checked[]> => { if (!(await flags()).reviews) return []; const m = await q1<{ id: string }>(`SELECT id FROM network_members WHERE user_id=$1 AND suspended_at IS NULL AND left_at IS NULL`, [user]); return m ? ((await checkedOf([m.id])).get(m.id) ?? []) : []; };
export const waiting = async (user: string) => ((await flags()).members ? (await q1<{ n: number }>(`SELECT count(*)::int n FROM network_intros i JOIN network_members m ON m.id=i.to_id JOIN network_members f ON f.id=i.from_id JOIN network_listings l ON l.id=i.listing_id WHERE m.user_id=$1 AND i.state='asked' AND f.suspended_at IS NULL AND l.state='open' AND l.closes_on >= (now() AT TIME ZONE 'utc')::date AND ${NOT_BLOCKED("i.from_id", "i.to_id")}`, [user]))!.n : 0);

const kinds = Object.keys(KINDS) as [Kind];
const Join = z.object({ name: clean(80).min(1, "Which name may others see?"), headline: clean(160).default(""), about: clean(800).default(""), place: clean(120).default(""), available: clean(160).default(""), skills: words.default([]), kinds: z.array(z.enum(kinds)).max(5).default([]), found: z.boolean().default(false), adult: z.boolean().optional() }).strict();
const ListIn = z.object({ id: Id.optional(), kind: z.enum(kinds), title: clean(120).min(1, "Give it a title"), body: clean(3000).min(1, "Say what it is about"), pay: z.enum(Object.keys(PAY) as [keyof typeof PAY]), pay_note: clean(160).default(""), timing: clean(160).default(""), place: clean(120).default(""), eligible: clean(300).default(""), skills: words.default([]), brief: s(6000).default(""), closes_on: z.iso.date("Choose the last day") }).strict();
const contact = s(200).min(1, "How may they reach you?");

export async function change(user: string, op: string, b: Record<string, unknown>, now = new Date()): Promise<{ ok: true; state?: string }> {
  return tx(async (c) => {
    const me = await row(user, c), done = { ok: true as const }, today = day(now);
    if (op === "join") {
      const { adult, ...i } = Join.parse(b), v = [i.name, i.headline, i.about, i.place, i.available, i.skills, i.kinds, i.found];
      // Coming back gives the same entry, with its blocks, its refusals and a suspension.
      const had = me ?? (await q1<{ id: string }>(`SELECT id FROM network_members WHERE user_id=$1 FOR UPDATE`, [user], c));
      if (had) await q(`UPDATE network_members SET name=$2, headline=$3, about=$4, place=$5, available=$6, skills=$7, kinds=$8, found=$9, left_at=NULL WHERE id=$1`, [had.id, ...v], c);
      else { if (!adult) throw new AppError("ADULTS", "The member network is for people of 18 and older", 422); await q(`INSERT INTO network_members(user_id, name, headline, about, place, available, skills, kinds, found, adult_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,now())`, [user, ...v], c); }
      return done;
    }
    if (!me) throw notFound("Member");
    // Empties everything this person wrote. What stays is that somebody blocked them or said no, without a name or a word.
    if (op === "leave") { await leaveAll(c, me.id); await forgetReviews(c, me.id); await q(`DELETE FROM network_listings WHERE member_id=$1`, [me.id], c); await q(`UPDATE network_intros SET message=CASE WHEN from_id=$1 THEN 'Left' ELSE message END, from_contact=CASE WHEN from_id=$1 THEN 'Left' ELSE from_contact END, to_contact=CASE WHEN to_id=$1 THEN NULL ELSE to_contact END, state=CASE state WHEN 'asked' THEN CASE WHEN from_id=$1 THEN 'withdrawn' ELSE 'declined' END WHEN 'accepted' THEN 'ended' ELSE state END WHERE from_id=$1 OR to_id=$1`, [me.id], c); await q(`UPDATE network_members SET name='Left', headline='', about='', place='', available='', skills='{}', kinds='{}', found=false, left_at=now() WHERE id=$1`, [me.id], c); return done; }
    if (op === "unblock") { await q(`DELETE FROM network_blocks WHERE member_id=$1 AND blocked_id=$2`, [me.id, Id.parse(b.id)], c); return done; }
    /** Found only through something this person can see: an introduction, an open listing, or a member shown with their own listing. */
    const other = async () => {
      const i = z.object({ introId: Id.nullish(), listingId: Id.nullish(), memberId: Id.nullish(), postId: Id.nullish(), eventId: Id.nullish(), groupId: Id.nullish() }).parse(b), inside = (g: string) => `EXISTS (SELECT 1 FROM network_group_members p WHERE p.group_id=${g} AND p.member_id=$1 AND p.state='in')`;
      const r = i.postId ? await q1<{ id: string; listing: string | null; shown: string }>(`SELECT member_id id, NULL listing, body shown FROM network_posts WHERE id=$2 AND member_id<>$1 AND hidden_at IS NULL AND ${inside("group_id")}`, [me.id, i.postId], c)
        : i.eventId ? await q1<{ id: string; listing: string | null; shown: string }>(`SELECT member_id id, NULL listing, concat_ws(E'\\n', title, body, place, cost) shown FROM network_events WHERE id=$2 AND member_id<>$1 AND state='open' AND ${inside("group_id")}`, [me.id, i.eventId], c)
        : i.groupId ? await q1<{ id: string; listing: string | null; shown: string }>(`SELECT ${LEADER("g.id")} id, NULL listing, concat_ws(E'\\n', g.name, g.about, g.rules) shown FROM network_groups g WHERE g.id=$2 AND ${LEADER("g.id")}<>$1 AND (g.state='open' OR ${inside("g.id")})`, [me.id, i.groupId], c)
        : i.introId ? await q1<{ id: string; listing: string | null; shown: string }>(`SELECT CASE WHEN from_id=$1 THEN to_id ELSE from_id END id, CASE WHEN l.member_id<>$1 THEN l.id END listing, CASE WHEN from_id=$1 THEN l.title || E'\\n' || l.body ELSE i.message END shown FROM network_intros i JOIN network_listings l ON l.id=i.listing_id WHERE i.id=$2 AND (from_id=$1 OR to_id=$1)`, [me.id, i.introId], c)
        : i.listingId ? await q1<{ id: string; listing: string | null; shown: string }>(`SELECT member_id id, id listing, title || E'\\n' || body shown FROM network_listings WHERE id=$2 AND member_id<>$1 AND state='open'`, [me.id, i.listingId], c)
        : i.memberId ? await q1<{ id: string; listing: string | null; shown: string }>(`SELECT id, NULL listing, concat_ws(E'\\n', name, headline, about) shown FROM network_members WHERE id=$2 AND id<>$1 AND found AND suspended_at IS NULL`, [me.id, i.memberId], c) : null;
      if (!r) throw notFound("Member"); return { ...r, post: i.postId ?? null, event: i.postId ? null : i.eventId ?? null, group: i.postId || i.eventId ? null : i.groupId ?? null };
    };
    if (op === "block") { const o = await other(); await q(`INSERT INTO network_blocks(member_id, blocked_id) VALUES ($1,$2) ON CONFLICT DO NOTHING`, [me.id, o.id], c); await q(`UPDATE network_intros SET state=CASE state WHEN 'asked' THEN CASE WHEN from_id=$1 THEN 'withdrawn' ELSE 'declined' END ELSE 'ended' END, answered_at=COALESCE(answered_at, now()) WHERE state IN ('asked','accepted') AND ((from_id=$1 AND to_id=$2) OR (from_id=$2 AND to_id=$1))`, [me.id, o.id], c); return done; }
    if (op === "report") {
      const i = z.object({ why: z.enum(Object.keys(WHY) as [keyof typeof WHY]), note: s(1000).default("") }).parse(b), o = await other();
      await q(`INSERT INTO network_reports(by_id, about_id, listing_id, why, note, shown, post_id, event_id, group_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT DO NOTHING`, [me.id, o.id, o.listing, i.why, i.note, o.shown.slice(0, 4000), o.post, o.event, o.group], c);
      // Three different people are enough to take it out of sight until somebody has looked.
      if (o.listing) await q(`UPDATE network_listings SET state='waiting', held=array_append(held, 'Three people reported it.'), passed_at=NULL, updated_at=now() WHERE id=$1 AND state='open' AND (SELECT count(DISTINCT by_id) FROM network_reports WHERE listing_id=$1 AND resolved_at IS NULL) >= 3`, [o.listing], c);
      const three = (col: string) => `(SELECT count(DISTINCT by_id) FROM network_reports WHERE ${col}=$1 AND resolved_at IS NULL) >= 3`; if (o.post) await q(`UPDATE network_posts SET hidden_at=now() WHERE id=$1 AND ${three("post_id")}`, [o.post], c); if (o.event) await q(`UPDATE network_events SET state='waiting', held=array_append(held, 'Three people reported it.') WHERE id=$1 AND state='open' AND ${three("event_id")}`, [o.event], c); if (o.group) await q(`UPDATE network_groups SET state='waiting', held=array_append(held, 'Three people reported it.') WHERE id=$1 AND state='open' AND ${three("group_id")}`, [o.group], c); return done;
    }
    if (op === "intro.withdraw") { if (!(await q1(`UPDATE network_intros SET state='withdrawn', answered_at=now() WHERE id=$2 AND from_id=$1 AND state='asked' RETURNING id`, [me.id, Id.parse(b.id)], c))) throw notFound("Request"); return done; }
    if (op === "listing.close") { if (!(await q1(`UPDATE network_listings SET state='closed', updated_at=now() WHERE id=$2 AND member_id=$1 AND state IN ('waiting','open') RETURNING id`, [me.id, Id.parse(b.id)], c))) throw notFound("Request"); return done; }
    if (op === "intro.answer") {
      const i = z.object({ id: Id, yes: z.boolean(), contact: s(200).default("") }).strict().parse(b), r = await q1<{ live: boolean }>(`SELECT (l.state='open' AND l.closes_on >= $3 AND f.suspended_at IS NULL) live FROM network_intros i JOIN network_listings l ON l.id=i.listing_id JOIN network_members f ON f.id=i.from_id WHERE i.id=$2 AND i.to_id=$1 AND i.state='asked' AND ${NOT_BLOCKED("i.from_id", "i.to_id")} FOR UPDATE OF i`, [me.id, i.id, today], c); if (!r) throw notFound("Request");
      if (i.yes) { if (me.suspended_at) throw forbidden("You cannot use the network now"); if (!r.live) throw conflict("OVER", "This is no longer open"); } await q(`UPDATE network_intros SET state=$2, to_contact=$3, answered_at=now() WHERE id=$1`, [i.id, i.yes ? "accepted" : "declined", i.yes ? contact.parse(i.contact) : null], c); return done;
    }
    if (me.suspended_at) throw forbidden("You cannot use the network now");
    if (op === "listing.save") {
      const { id, ...i } = ListIn.parse(b), last = DateTime.fromISO(today).plus({ days: 90 }).toISODate()!; if (i.closes_on < today || i.closes_on > last) throw new AppError("DATE", "Choose a last day within the next 90 days", 422);
      const was = id ? await q1<{ state: string; passed: boolean }>(`SELECT state, passed_at IS NOT NULL passed FROM network_listings WHERE id=$2 AND member_id=$1 FOR UPDATE`, [me.id, id], c) : null; if (id && !was) throw notFound("Request"); if (was?.state === "suspended") throw conflict("SUSPENDED", "This was taken down and cannot be changed");
      if (!id || was!.state === "closed" || was!.state === "refused") { const n = (await q1<{ n: number }>(`SELECT count(*)::int n FROM network_listings WHERE member_id=$1 AND state IN ('waiting','open') AND closes_on >= $2`, [me.id, today], c))!.n; if (n >= 5) throw conflict("LIMIT", "Five open requests are the most. Close one first."); }
      // The first one of everybody is looked at by a person. Later ones only when something in them stands out.
      const held = screen(i), known = await q1(`SELECT 1 FROM network_listings WHERE member_id=$1 AND passed_at IS NOT NULL LIMIT 1`, [me.id], c), state = held.length || !known || was?.state === "waiting" || was?.state === "refused" ? "waiting" : "open", v = [i.kind, i.title, i.body, i.pay, i.pay_note, i.timing, i.place, i.eligible, i.skills, i.brief, i.closes_on, state, held];
      if (id) await q(`UPDATE network_listings SET kind=$2, title=$3, body=$4, pay=$5, pay_note=$6, timing=$7, place=$8, eligible=$9, skills=$10, brief=$11, closes_on=$12, state=$13, held=$14, decided_why=NULL, updated_at=now() WHERE id=$1`, [id, ...v], c);
      else await q(`INSERT INTO network_listings(member_id, kind, title, body, pay, pay_note, timing, place, eligible, skills, brief, closes_on, state, held) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`, [me.id, ...v], c);
      return { ok: true, state };
    }
    if (op === "intro.ask") {
      const i = z.object({ listingId: Id, memberId: Id.nullish(), message: clean(800).min(1, "Write one or two sentences"), contact }).strict().parse(b), l = await q1<{ member_id: string }>(`SELECT l.member_id FROM network_listings l JOIN network_members m ON m.id=l.member_id WHERE l.id=$1 AND l.state='open' AND l.closes_on >= $2 AND m.suspended_at IS NULL AND m.left_at IS NULL FOR SHARE OF l`, [i.listingId, today], c); if (!l) throw notFound("Request");
      // To the person who wrote it, or from them to somebody who agreed to be found and whom this request fits.
      const own = l.member_id === me.id, to = own ? i.memberId : l.member_id; if (!to || to === me.id) throw notFound("Member");
      if (!(await q1(`SELECT 1 FROM network_members m WHERE m.id=$2 AND m.suspended_at IS NULL AND m.left_at IS NULL ${own ? "AND m.found" : ""} AND ${NOT_BLOCKED("$1", "m.id")}`, [me.id, to], c))) throw notFound("Member");
      if ((await q1<{ n: number }>(`SELECT count(*)::int n FROM network_intros WHERE from_id=$1 AND created_at > now() - interval '1 day'`, [me.id], c))!.n >= 10) throw new AppError("SLOW_DOWN", "Ten requests in a day are the most", 429);
      if (!(await q1(`INSERT INTO network_intros(listing_id, from_id, to_id, message, from_contact) VALUES ($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING RETURNING id`, [i.listingId, me.id, to, i.message, i.contact], c))) throw conflict("ASKED", "One of you asked already. A no is not asked again."); return done;
    }
    throw new AppError("UNKNOWN_OP", "Unknown operation", 400);
  });
}

export type Queue = { listings: (Listing & { by: string; member: string; held: string[]; state: string })[]; reports: { id: string; why: keyof typeof WHY; note: string; shown: string; created_at: string; listing_id: string | null; listing_state: string | null; about_id: string | null; name: string | null; suspended: boolean; group_id: string | null; group_state: string | null; event_id: string | null; event_state: string | null; post_id: string | null; post_hidden: boolean }[]; groups: { id: string; name: string; about: string; rules: string; by: string | null; held: string[]; state: string }[]; events: { id: string; title: string; body: string; place: string; cost: string; starts_at: string; by: string; held: string[]; state: string }[]; offers: { id: string; name: string; skills: string[]; why: string; state: string }[]; objections: { id: string; name: string; skill: string; looked: string | null; why: string | null; objection: string; by: string | null }[]; suspended: { id: string; name: string; why: string | null }[] };
/** For the owner of the installation only. It holds what people wrote for others to read, and never a contact or a brief. */
export async function queue(): Promise<Queue> {
  const [listings, reports, suspended, groups, events, offers, objections] = await Promise.all([q<Queue["listings"][number]>(`SELECT ${L}, m.name "by", m.id member, l.held, l.state FROM network_listings l JOIN network_members m ON m.id=l.member_id WHERE l.state='waiting' OR (l.state='suspended' AND l.decided_at > now() - interval '30 days') ORDER BY (l.state='suspended'), l.updated_at LIMIT 100`),
    q<Queue["reports"][number]>(`SELECT r.id, r.why, r.note, r.shown, r.created_at::text, r.listing_id, l.state listing_state, r.about_id, m.name, COALESCE(m.suspended_at IS NOT NULL, false) suspended, r.group_id, g.state group_state, r.event_id, e.state event_state, r.post_id, COALESCE(p.hidden_at IS NOT NULL, false) post_hidden FROM network_reports r LEFT JOIN network_groups g ON g.id=r.group_id LEFT JOIN network_events e ON e.id=r.event_id LEFT JOIN network_posts p ON p.id=r.post_id LEFT JOIN network_listings l ON l.id=r.listing_id LEFT JOIN network_members m ON m.id=r.about_id WHERE r.resolved_at IS NULL ORDER BY r.created_at LIMIT 100`), q<Queue["suspended"][number]>(`SELECT id, name, suspended_why why FROM network_members WHERE suspended_at IS NOT NULL AND left_at IS NULL ORDER BY suspended_at DESC LIMIT 100`),
    q<Queue["groups"][number]>(`SELECT g.id, g.name, g.about, g.rules, (SELECT name FROM network_members WHERE id=${LEADER("g.id")}) "by", g.held, g.state FROM network_groups g WHERE g.state='waiting' OR (g.state='suspended' AND g.updated_at > now() - interval '30 days') ORDER BY (g.state='suspended'), g.updated_at LIMIT 100`),
    q<Queue["events"][number]>(`SELECT e.id, e.title, e.body, e.place, e.cost, e.starts_at::text, m.name "by", e.held, e.state FROM network_events e JOIN network_members m ON m.id=e.member_id WHERE e.state='waiting' AND e.starts_at > now() ORDER BY e.starts_at LIMIT 100`),
    q<Queue["offers"][number]>(`SELECT v.member_id id, m.name, v.skills, v.why, v.state FROM network_reviewers v JOIN network_members m ON m.id=v.member_id WHERE v.state IN ('offered','active') AND m.left_at IS NULL ORDER BY (v.state='active'), v.created_at LIMIT 200`),
    q<Queue["objections"][number]>(`SELECT r.id, m.name, r.skill, r.looked, r.why, r.objection, (SELECT name FROM network_members WHERE id=r.reviewer_id) "by" FROM network_reviews r JOIN network_members m ON m.id=r.member_id WHERE r.objection IS NOT NULL AND r.settled IS NULL AND r.state IN ('no','revoked') ORDER BY r.created_at LIMIT 100`)]);
  return { listings, reports, suspended, groups, events, offers, objections };
}
const why = s(500).min(3, "Say why, in a sentence. The person reads it.");
export async function moderate(by: string, op: string, b: Record<string, unknown>) {
  const id = Id.parse(b.id), log = (action: string) => audit({ actor: `user:${by}`, action: `network.${action}`, entityType: "network", entityId: id }), one = async (sql: string, v: unknown[]) => { if (!(await q1(sql, v))) throw notFound("Entry"); };
  switch (op) {
    case "listing.open": await one(`UPDATE network_listings SET state='open', passed_at=now(), decided_at=now(), decided_why=NULL, held='{}', updated_at=now() WHERE id=$1 AND state IN ('waiting','suspended') RETURNING id`, [id]); break;
    case "listing.refuse": await one(`UPDATE network_listings SET state='refused', decided_at=now(), decided_why=$2, updated_at=now() WHERE id=$1 AND state='waiting' RETURNING id`, [id, why.parse(b.why)]); break;
    case "listing.suspend": await one(`UPDATE network_listings SET state='suspended', passed_at=NULL, decided_at=now(), decided_why=$2, updated_at=now() WHERE id=$1 AND state IN ('waiting','open') RETURNING id`, [id, why.parse(b.why)]); break;
    case "group.open": await one(`UPDATE network_groups SET state='open', held='{}', decided_why=NULL, updated_at=now() WHERE id=$1 AND state IN ('waiting','suspended') RETURNING id`, [id]); break;
    case "group.refuse": await one(`UPDATE network_groups SET state='refused', decided_why=$2, updated_at=now() WHERE id=$1 AND state='waiting' RETURNING id`, [id, why.parse(b.why)]); break;
    case "group.suspend": await one(`UPDATE network_groups SET state='suspended', decided_why=$2, updated_at=now() WHERE id=$1 AND state IN ('waiting','open') RETURNING id`, [id, why.parse(b.why)]); break;
    case "event.open": await one(`UPDATE network_events SET state='open', held='{}', decided_why=NULL WHERE id=$1 AND state='waiting' RETURNING id`, [id]); break;
    case "event.suspend": await one(`UPDATE network_events SET state='suspended', decided_why=$2 WHERE id=$1 AND state IN ('waiting','open') RETURNING id`, [id, why.parse(b.why)]); break;
    case "post.hide": await one(`UPDATE network_posts SET hidden_at=COALESCE(hidden_at, now()) WHERE id=$1 RETURNING id`, [id]); break;
    case "post.show": await one(`UPDATE network_posts SET hidden_at=NULL WHERE id=$1 RETURNING id`, [id]); break;
    case "reviewer.yes": await one(`UPDATE network_reviewers SET state='active' WHERE member_id=$1 AND state='offered' RETURNING member_id`, [id]); break;
    case "reviewer.no": await one(`UPDATE network_reviewers SET state='refused' WHERE member_id=$1 AND state='offered' RETURNING member_id`, [id]); break;
    case "reviewer.stop": await one(`UPDATE network_reviewers SET state='stopped' WHERE member_id=$1 AND state='active' RETURNING member_id`, [id]); break;
    case "objection.keep": await one(`UPDATE network_reviews SET settled=$2 WHERE id=$1 AND objection IS NOT NULL AND settled IS NULL AND state IN ('no','revoked') RETURNING id`, [id, why.parse(b.why)]); break;
    // Somebody else looks again. The one who decided before does not.
    case "objection.again": await one(`UPDATE network_reviews r SET state='asked', not_by=reviewer_id, reviewer_id=NULL, looked=NULL, why=NULL, decided_at=NULL, ends_on=NULL, objection=NULL WHERE id=$1 AND objection IS NOT NULL AND settled IS NULL AND state IN ('no','revoked') AND NOT EXISTS (SELECT 1 FROM network_reviews o WHERE o.member_id=r.member_id AND lower(o.skill)=lower(r.skill) AND o.state='asked') RETURNING id`, [id]); break;
    case "member.suspend": await one(`UPDATE network_members SET suspended_at=now(), suspended_why=$2 WHERE id=$1 AND suspended_at IS NULL RETURNING id`, [id, why.parse(b.why)]); break;
    case "member.restore": await one(`UPDATE network_members SET suspended_at=NULL, suspended_why=NULL WHERE id=$1 AND suspended_at IS NOT NULL RETURNING id`, [id]); break;
    case "report.resolve": await one(`UPDATE network_reports SET resolved_at=now(), resolution=$2 WHERE id=$1 AND resolved_at IS NULL RETURNING id`, [id, why.parse(b.why)]); break;
    default: throw new AppError("UNKNOWN_OP", "Unknown operation", 400);
  }
  await log(op); return { ok: true as const };
}

/** No partner is connected, so nothing can be handed over from here. This keeps only which one and what the person chose, never the text. */
export async function handoff(user: string, b: Record<string, unknown>) {
  const i = z.object({ partner: z.enum(Object.keys(PARTNERS) as [keyof typeof PARTNERS]), state: z.enum(["taken", "declined"]) }).strict().parse(b); await q(`INSERT INTO network_handoffs(user_id, partner, state) VALUES ($1,$2,$3)`, [user, i.partner, i.state]); return { ok: true as const };
}
export const handoffs = (user: string) => q<{ partner: keyof typeof PARTNERS; state: "taken" | "declined"; at: string }>(`SELECT DISTINCT ON (partner) partner, state, created_at::text "at" FROM network_handoffs WHERE user_id=$1 ORDER BY partner, created_at DESC`, [user]);
