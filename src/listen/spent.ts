import { z } from "zod";
import { audit } from "@/lib/audit";
import { q, q1 } from "@/lib/db";
import { AppError, conflict, notFound } from "@/lib/errors";
import { CURRENCIES, show, toMinor } from "@/lib/minor";

/** What a mission took: hours of work and direct expenses, each for itself. Torch puts no price on an hour, and nothing here reaches the books. */
export type Spent = { minutes: number; money: string[]; rows: { id: string; on: string; what: string; note: string }[] };
export const hours = (m: number) => [m >= 60 && `${Math.floor(m / 60)} h`, m % 60 && `${m % 60} min`].filter(Boolean).join(" ") || "0 min";
export async function spentOf(ws: string, mission: string): Promise<Spent> {
  const [t, rows] = await Promise.all([q<{ currency: string | null; minutes: number; amount: string }>(`SELECT currency, COALESCE(sum(minutes),0)::int minutes, COALESCE(sum(amount),0)::text amount FROM listen_spent WHERE workspace_id=$1 AND mission_id=$2 GROUP BY currency ORDER BY currency`, [ws, mission]),
    q<{ id: string; on: string; minutes: number | null; amount: string | null; currency: string | null; note: string }>(`SELECT id, on_day::text "on", minutes, amount::text, currency, note FROM listen_spent WHERE workspace_id=$1 AND mission_id=$2 ORDER BY on_day DESC, created_at DESC LIMIT 50`, [ws, mission])]);
  return { minutes: t.find((x) => !x.currency)?.minutes ?? 0, money: t.filter((x) => x.currency).map((x) => show(x.amount, x.currency!)), rows: rows.map((r) => ({ id: r.id, on: r.on, note: r.note, what: r.minutes ? hours(r.minutes) : show(r.amount!, r.currency!) })) };
}
const note = z.string().trim().max(200).default(""), on = z.iso.date("Choose a day");
const In = z.discriminatedUnion("kind", [z.object({ kind: z.literal("work"), id: z.uuid(), on, hours: z.number().min(0), minutes: z.number().int().min(0).max(59), note }).strict(), z.object({ kind: z.literal("money"), id: z.uuid(), on, amount: z.string().max(30), currency: z.enum(CURRENCIES), note }).strict()]);
export async function spentOp(ws: { id: string }, user: string, op: string, b: Record<string, unknown>, today: string) {
  const log = (what: string, id: string) => audit({ workspaceId: ws.id, actor: `user:${user}`, action: `listen.${what}`, entityType: "listen", entityId: id });
  if (op === "spent.remove") { const r = await q1<{ mission_id: string }>(`DELETE FROM listen_spent WHERE workspace_id=$1 AND id=$2 RETURNING mission_id`, [ws.id, z.uuid().parse(b.id)]); if (!r) throw notFound("Entry"); await log("spent_remove", r.mission_id); return { ok: true }; }
  if (op !== "spent.add") throw new AppError("UNKNOWN_OP", "Unknown operation", 400);
  const i = In.parse(b); if (i.on > today) throw new AppError("DATE", "This day has not come yet", 422);
  const min = i.kind === "work" ? Math.round(i.hours * 60) + i.minutes : null, sum = i.kind === "money" ? toMinor(i.amount) : null;
  if (i.kind === "work" && (!min || min > 1440)) throw new AppError("TIME", "Write between one minute and 24 hours for one day", 422); if (i.kind === "money" && !sum) throw new AppError("AMOUNT", "Write an amount, such as 5,000", 422);
  const m = await q1<{ simulated: boolean }>(`SELECT simulated FROM listen_missions WHERE workspace_id=$1 AND id=$2`, [ws.id, i.id]); if (!m) throw notFound("Mission"); if (m.simulated) throw conflict("EXAMPLE", "Nothing real can be written into the example.");
  if ((await q1<{ n: number }>(`SELECT count(*)::int n FROM listen_spent WHERE mission_id=$1`, [i.id]))!.n >= 2000) throw conflict("LIMIT", "This mission holds 2,000 entries already");
  await q(`INSERT INTO listen_spent(workspace_id, mission_id, on_day, minutes, amount, currency, note, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`, [ws.id, i.id, i.on, min, sum, i.kind === "money" ? i.currency : null, i.note, user]); await log("spent", i.id); return { ok: true };
}
