import { DateTime } from "luxon";
import type { PoolClient } from "pg";
import { z } from "zod";
import { q1 } from "@/lib/db";
import { reaches, type Kind } from "./rules";

/** What every part of the member network needs: who this is, who blocked whom, and texts that give away no way to reach somebody. */
export type Member = { id: string; name: string; headline: string; about: string; place: string; available: string; skills: string[]; kinds: Kind[]; found: boolean; suspended_at: string | null; suspended_why: string | null };
export const M = `id, name, headline, about, place, available, skills, kinds, found, suspended_at::text, suspended_why`;
export const NOT_BLOCKED = (a: string, b: string) => `NOT EXISTS (SELECT 1 FROM network_blocks k WHERE (k.member_id=${a} AND k.blocked_id=${b}) OR (k.member_id=${b} AND k.blocked_id=${a}))`;
export const row = (user: string, c?: PoolClient) => q1<Member>(`SELECT ${M} FROM network_members WHERE user_id=$1 AND left_at IS NULL${c ? " FOR UPDATE" : ""}`, [user], c);
/** Days are counted in UTC: these people live in different places. */
export const day = (now: Date) => DateTime.fromJSDate(now, { zone: "utc" }).toISODate()!;
export const s = (n: number) => z.string().trim().max(n), Id = z.uuid();
export const clean = (n: number) => s(n).refine((t) => !reaches(t), "Leave out phone numbers, links and email addresses. You share them after you both said yes.");
export const words = z.array(clean(60)).max(20).transform((a) => [...new Map(a.filter(Boolean).map((x) => [x.toLowerCase(), x])).values()]);
/** Who leads group `g`: the founder, or whoever has been in it longest. */
export const LEADER = (g: string) => `(SELECT x.member_id FROM network_group_members x JOIN network_members y ON y.id=x.member_id WHERE x.group_id=${g} AND x.state='in' AND y.suspended_at IS NULL AND y.left_at IS NULL ORDER BY x.founder DESC, x.joined_at, x.member_id LIMIT 1)`;
