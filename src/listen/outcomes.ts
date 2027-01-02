import { z } from "zod";
import { createTrackedLink } from "@/domain/conversions";
import { audit } from "@/lib/audit";
import { randomToken, sha256Hex } from "@/lib/crypto";
import { q, q1, tx } from "@/lib/db";
import { env } from "@/lib/env";
import { AppError, conflict, notFound } from "@/lib/errors";

/**
 * What came of a mission, counted by the business's own website or app, and only for people who agreed there.
 * Goal and window are fixed before the first event. Nothing is guessed: what cannot be linked is shown as not linked.
 */
export const WINDOW = 7;
export type Measured = { goal: string; basis: string; url: string | null; link: string | null; since: string; stopped: string | null; heard: string | null; clicks: number;
  /** Different people who agreed and came through the link. */ visitors: number; /** Of them, whose seven days are over. */ ripe: number; reached: number; rate: number | null;
  /** Reached it, but their seven days still run. */ early: number; late: number; unlinked: number; otherVisits: number; noConsent: number; repeats: number };

export async function measured(ws: string, mission: string, now = new Date()): Promise<Measured | null> {
  const m = await q1<Omit<Measured, "rate" | "link"> & { code: string | null }>(`WITH v AS (SELECT who, min(happened_at) first FROM listen_outcomes WHERE workspace_id=$1 AND mission_id=$2 AND kind='visit' AND click>0 GROUP BY who),
      s AS (SELECT x.happened_at at, v.who, v.first, v.first + interval '7 days' <= $3 ripe FROM listen_outcomes x LEFT JOIN listen_outcomes y ON y.mission_id=x.mission_id AND y.kind='visit' AND x.click>0 AND y.click=x.click LEFT JOIN v ON v.who=y.who AND v.first <= x.happened_at WHERE x.workspace_id=$1 AND x.mission_id=$2 AND x.kind='success'),
      g AS (SELECT who, ripe, min(at) < min(first) + interval '7 days' intime, count(*) n FROM s WHERE who IS NOT NULL GROUP BY who, ripe)
    SELECT m.goal, m.basis, l.destination_url url, l.code, m.started_at::text since, m.stopped_at::text stopped, m.heard_at::text heard, m.no_consent "noConsent", m.repeats,
      (SELECT count(*)::int FROM link_clicks c WHERE (c.link_id=m.link_id OR c.link_id IN (SELECT unnest(ARRAY[t.link_a, t.link_b]) FROM listen_tests t WHERE t.mission_id=m.mission_id)) AND c.device<>'bot') clicks, (SELECT count(*)::int FROM v) visitors, (SELECT count(*)::int FROM v WHERE first + interval '7 days' <= $3) ripe,
      (SELECT count(*)::int FROM g WHERE ripe AND intime) reached, (SELECT count(*)::int FROM g WHERE NOT ripe AND intime) early, (SELECT count(*)::int FROM g WHERE NOT intime) late, (SELECT count(*)::int FROM s WHERE who IS NULL) unlinked,
      (SELECT count(DISTINCT who)::int FROM listen_outcomes o WHERE o.workspace_id=$1 AND o.mission_id=$2 AND kind='visit' AND NOT EXISTS (SELECT 1 FROM v WHERE v.who=o.who)) "otherVisits"
    FROM listen_measures m LEFT JOIN tracked_links l ON l.id=m.link_id WHERE m.workspace_id=$1 AND m.mission_id=$2`, [ws, mission, now]);
  if (!m) return null; const { code, ...r } = m; return { ...r, link: code ? `${base()}/r/${code}` : null, rate: r.ripe > 0 ? r.reached / r.ripe : null };
}
const base = () => env().APP_BASE_URL.replace(/\/$/, ""), key = () => { const t = randomToken(32); return { address: `${base()}/api/webhooks/outcomes/${t}`, hash: sha256Hex(t) }; };

const Start = z.object({ id: z.uuid(), goal: z.string().trim().min(1, "What counts as a success?").max(200), basis: z.string().trim().min(1, "Where do people agree to be counted?").max(300), url: z.string().trim().min(1, "Which page do they come to?").max(1000) }).strict();
export async function measure(ws: string, user: string, op: string, b: Record<string, unknown>) {
  const log = (what: string, id: string) => audit({ workspaceId: ws, actor: `user:${user}`, action: `listen.${what}`, entityType: "listen", entityId: id });
  if (op === "measure.start") {
    const i = Start.parse(b), m = await q1<{ brand: string; simulated: boolean; state: string; on: boolean }>(`SELECT brand, simulated, state, EXISTS (SELECT 1 FROM listen_measures x WHERE x.mission_id=m.id) "on" FROM listen_missions m WHERE workspace_id=$1 AND id=$2`, [ws, i.id]); if (!m) throw notFound("Mission");
    if (m.simulated) throw conflict("EXAMPLE", "The example cannot be measured. Begin your own mission."); if (m.state === "ended") throw conflict("ENDED", "This mission has ended"); if (m.on) throw conflict("STARTED", "Counting has begun already. The goal cannot change any more.");
    const k = key(), link = await createTrackedLink(ws, user, { destinationUrl: i.url, label: `Listening: ${m.brand}`, appendClickId: true });
    if (!(await q1(`INSERT INTO listen_measures(mission_id, workspace_id, link_id, goal, basis, token_hash, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT (mission_id) DO NOTHING RETURNING 1 x`, [i.id, ws, link.id, i.goal, i.basis, k.hash, user]))) { await q(`DELETE FROM tracked_links WHERE id=$1`, [link.id]); throw conflict("STARTED", "Counting has begun already. The goal cannot change any more."); }
    await log("measure", i.id); return { ok: true, address: k.address };
  }
  const id = z.uuid().parse(b.id);
  if (op === "measure.key") { const k = key(); if (!(await q1(`UPDATE listen_measures SET token_hash=$3 WHERE workspace_id=$1 AND mission_id=$2 AND stopped_at IS NULL RETURNING 1 x`, [ws, id, k.hash]))) throw notFound("Count"); await log("measure_key", id); return { ok: true, address: k.address }; }
  if (op === "measure.stop") { if (!(await q1(`UPDATE listen_measures SET token_hash=NULL, stopped_at=COALESCE(stopped_at, now()) WHERE workspace_id=$1 AND mission_id=$2 RETURNING 1 x`, [ws, id]))) throw notFound("Count"); await log("measure_stop", id); return { ok: true }; }
  if (op === "measure.remove") { if (!(await q1(`DELETE FROM listen_measures WHERE workspace_id=$1 AND mission_id=$2 RETURNING 1 x`, [ws, id]))) throw notFound("Count"); await log("measure_remove", id); return { ok: true }; }
  throw new AppError("UNKNOWN_OP", "Unknown operation", 400);
}

/** The id is a random number that the sender made up. An email address or a name does not pass. */
const Event = z.object({ event: z.enum(["visit", "success"]), id: z.string().regex(/^[A-Za-z0-9-]{8,80}$/, "id must be a random number or code of 8 to 80 letters, digits and dashes, never a name, a phone number or an email address").refine((x) => !/^\d{8,15}$/.test(x), "id looks like a phone number. Use a random code"), consent: z.boolean().default(false), click: z.string().max(80).default(""), at: z.iso.datetime({ offset: true }).optional() }).strict();
export async function heard(token: string, body: unknown, now = new Date()): Promise<{ counted: boolean; why?: string }> {
  const hash = sha256Hex(token); const m0 = await q1<{ id: string }>(`SELECT mission_id id FROM listen_measures WHERE token_hash=$1`, [hash]); if (!m0) throw notFound("Count");
  // Without a yes of the person nothing about them is stored, not even the random number.
  const said = (body as { consent?: unknown } | null)?.consent; if (said !== true) { await q(`UPDATE listen_measures SET no_consent=no_consent+1, heard_at=$2 WHERE token_hash=$1`, [hash, now]); return { counted: false, why: "no consent" }; }
  const p = Event.safeParse(body); if (!p.success) throw new AppError("BODY", p.error.issues[0]?.message ?? "invalid body", 422); const e = p.data, at = e.at ? new Date(e.at) : now;
  if (+at > +now + 5 * 60_000 || +at < +now - 8 * 864e5) throw new AppError("TIME", "at must be within the last 8 days", 422);
  return tx(async (c) => {
    const m = await q1<{ mission_id: string; workspace_id: string; link_id: string | null }>(`SELECT mission_id, workspace_id, link_id FROM listen_measures WHERE token_hash=$1 FOR UPDATE`, [hash], c); if (!m) throw notFound("Count");
    const who = sha256Hex(`${m.mission_id}:${e.id}`); let click = e.click && m.link_id ? Number((await q1<{ id: string }>(`SELECT id FROM link_clicks WHERE click_token=$2 AND (link_id=$1 OR link_id IN (SELECT unnest(ARRAY[link_a, link_b]) FROM listen_tests WHERE mission_id=$3))`, [m.link_id, e.click, m.mission_id], c))?.id ?? 0) : 0;
    // A passed-on address carries the visit of somebody else. It counts for that person only.
    if (e.event === "visit" && click && (await q1(`SELECT 1 FROM listen_outcomes WHERE mission_id=$1 AND kind='visit' AND click=$2 AND who<>$3`, [m.mission_id, click, who], c))) click = 0;
    const r = await q1(`INSERT INTO listen_outcomes(workspace_id, mission_id, kind, who, click, happened_at) VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING RETURNING id`, [m.workspace_id, m.mission_id, e.event, who, click, at], c);
    await q(`UPDATE listen_measures SET heard_at=$2, repeats=repeats+$3 WHERE mission_id=$1`, [m.mission_id, now, r ? 0 : 1], c); return r ? { counted: true } : { counted: false, why: "known already" };
  });
}
