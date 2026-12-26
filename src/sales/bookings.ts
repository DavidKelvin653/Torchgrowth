import type { PoolClient } from "pg";
import { DateTime } from "luxon";
import { z } from "zod";
import { q, q1, tx } from "@/lib/db";
import { audit } from "@/lib/audit";
import { AppError, notFound } from "@/lib/errors";
import { mins, type When } from "./read";
import { needSetup, type Setup } from "./setup";

/** Times customers booked: a viewing, a test drive, a fitting, an appointment. Two customers never get the last free place. */
export type Booking = { id: string; contact_id: string; product_id: string | null; starts_at: Date; ends_at: Date; status: "booked" | "came" | "missed" | "cancelled"; tell: "booked" | "moved" | "cancelled" | null; practice: boolean; customer: string | null; product: string | null; thread_id: string | null };
const COLS = `b.*, c.name customer, p.name product, (SELECT t.id FROM inbox_threads t WHERE t.contact_id=b.contact_id ORDER BY (t.channel='whatsapp') DESC LIMIT 1) thread_id FROM bookings b JOIN contacts c ON c.id=b.contact_id LEFT JOIN products p ON p.id=b.product_id`;
export const listBookings = (workspaceId: string) => q<Booking>(`SELECT ${COLS} WHERE b.workspace_id=$1 AND ((b.status='booked' AND b.starts_at > now() - interval '14 days') OR b.tell IS NOT NULL) ORDER BY b.starts_at LIMIT 200`, [workspaceId]);
export const upcoming = (workspaceId: string, contactId: string, practice: boolean) => q<Booking>(`SELECT ${COLS} WHERE b.workspace_id=$1 AND b.contact_id=$2 AND b.practice=$3 AND b.status='booked' AND b.starts_at > now() ORDER BY b.starts_at`, [workspaceId, contactId, practice]);
export const whenText = (d: Date | string, tz: string) => DateTime.fromJSDate(new Date(d), { zone: tz }).setLocale("en-GB").toFormat("cccc d LLLL 'at' HH:mm");

type Taken = { starts_at: Date; ends_at: Date };
const HORIZON = 21;
const takenFrom = (workspaceId: string, practice: boolean, from: Date, except: string | null, c?: PoolClient) => q<Taken>(`SELECT starts_at, ends_at FROM bookings WHERE workspace_id=$1 AND practice=$2 AND status='booked' AND ends_at > $3 AND ($4::uuid IS NULL OR id<>$4)`, [workspaceId, practice, from, except], c);
const room = (taken: Taken[], start: number, end: number, atOnce: number) => taken.filter((t) => +new Date(t.starts_at) < end && +new Date(t.ends_at) > start).length < atOnce;
/** Every time that can still be booked, in the business's own hours and time zone. */
export async function freeTimes(workspaceId: string, tz: string, o: { practice?: boolean; now?: Date; date?: string | null; days?: number; except?: string | null; setup?: Setup } = {}) {
  const s = o.setup ?? (await needSetup(workspaceId)), now = DateTime.fromJSDate(o.now ?? new Date(), { zone: tz }), first = now.plus({ hours: s.noticeHours }), taken = await takenFrom(workspaceId, o.practice ?? false, now.toJSDate(), o.except ?? null), out: Date[] = [];
  if (!s.bookings) return out;
  for (let i = 0; i < (o.days ?? HORIZON); i++) {
    const day = now.startOf("day").plus({ days: i }), h = s.hours.find((x) => x.day === day.weekday), iso = day.toISODate()!;
    if (!h || s.closedOn.includes(iso) || (o.date && o.date !== iso)) continue;
    for (let m = mins(h.from); m + s.minutes <= mins(h.to); m += s.minutes) {
      const at = day.set({ hour: Math.floor(m / 60), minute: m % 60 });
      if (at >= first && room(taken, at.toMillis(), at.toMillis() + s.minutes * 60_000, s.atOnce)) out.push(at.toJSDate());
    }
  }
  return out;
}
/** Up to three times that leave a real choice: the first of a day, one later that day, then the next day. */
export function threeTimes(all: Date[], tz: string, want: Partial<When> = {}) {
  const local = (d: Date) => DateTime.fromJSDate(d, { zone: tz }), part = (h: number) => (h < 12 ? "morning" : h < 16 ? "afternoon" : "evening"), out: Date[] = [];
  let list = all; if (want.date) list = list.filter((d) => local(d).toISODate() === want.date);
  if (want.part) { const p = list.filter((d) => part(local(d).hour) === want.part); if (p.length) list = p; }
  if (want.minutes != null) { const by = (d: Date) => Math.abs(local(d).hour * 60 + local(d).minute - want.minutes!); return [...list].sort((a, b) => by(a) - by(b) || +a - +b).slice(0, 3).sort((a, b) => +a - +b); }
  const days = new Map<string, Date[]>(); for (const d of list) days.set(local(d).toISODate()!, [...(days.get(local(d).toISODate()!) ?? []), d]);
  for (const l of days.values()) { out.push(l[0]!); const later = l.find((d) => local(d).hour >= 14 && d !== l[0]); if (later) out.push(later); if (out.length >= 3) break; }
  if (days.size === 1 && out.length < 3) for (const d of list) if (out.length < 3 && !out.includes(d)) out.push(d);
  return out.slice(0, 3).sort((a, b) => +a - +b);
}

const BookInput = z.object({ contactId: z.string().uuid(), productId: z.string().uuid().nullable().default(null), startsAt: z.string().datetime({ offset: true }), practice: z.boolean().default(false), tell: z.boolean().default(false), move: z.string().uuid().nullable().default(null) }).strict();
/** Books or moves. The set-up row is locked, so of two people after the last place the second is told that it is gone. */
export async function book(workspaceId: string, actor: string, raw: unknown) {
  const b = BookInput.parse(raw), start = new Date(b.startsAt), s = await needSetup(workspaceId);
  if (!s.bookings) throw new AppError("NO_BOOKINGS", "Bookings are switched off in your sales set-up", 409);
  if (+start <= Date.now()) throw new AppError("PAST", "This time has passed", 409);
  return tx(async (c) => {
    await q1(`SELECT 1 FROM sales_setup WHERE workspace_id=$1 FOR UPDATE`, [workspaceId], c);
    const was = b.move ? await q1<Booking>(`SELECT * FROM bookings WHERE workspace_id=$1 AND id=$2 AND contact_id=$3 AND status='booked' FOR UPDATE`, [workspaceId, b.move, b.contactId], c) : null;
    if (b.move && !was) throw new AppError("CHANGED", "The first booking is no longer open", 409);
    const practice = was?.practice ?? b.practice, end = new Date(+start + s.minutes * 60_000), product = b.productId ?? was?.product_id ?? null;
    if (!room(await takenFrom(workspaceId, practice, new Date(), was?.id ?? null, c), +start, +end, s.atOnce)) throw new AppError("TAKEN", "This time was just taken. Choose another one.", 409);
    if (!(await q1(`SELECT 1 FROM contacts WHERE workspace_id=$1 AND id=$2`, [workspaceId, b.contactId], c))) throw notFound("Customer");
    if (product && !was) { const p = await q1<{ availability: string; name: string }>(`SELECT availability, name FROM products WHERE workspace_id=$1 AND id=$2 AND status='ACTIVE'`, [workspaceId, product], c); if (!p) throw notFound("Item"); if (p.availability === "sold") throw new AppError("CHANGED", `${p.name} was sold. Write to the customer first.`, 409); }
    if (!was && (await q1(`SELECT 1 FROM bookings WHERE workspace_id=$1 AND contact_id=$2 AND practice=$3 AND status='booked' AND starts_at=$4`, [workspaceId, b.contactId, practice, start], c))) throw new AppError("BOOKED_ALREADY", "This customer has this time already", 409);
    const id = was ? (await q(`UPDATE bookings SET starts_at=$2, ends_at=$3, tell=$4, status_at=now() WHERE id=$1`, [was.id, start, end, b.tell ? "moved" : null], c), was.id)
      : (await q1<{ id: string }>(`INSERT INTO bookings(workspace_id, contact_id, product_id, starts_at, ends_at, practice, tell, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`, [workspaceId, b.contactId, product, start, end, practice, b.tell ? "booked" : null, actor], c))!.id;
    await audit({ workspaceId, actor, action: was ? "booking.move" : "booking.create", entityType: "booking", entityId: id, metadata: { startsAt: start.toISOString(), practice } }, c);
    return { id, moved: Boolean(was) };
  });
}
/** Someone who books is a real chance, so it joins the open deals by itself. A practice booking never does. */
export async function dealFor(workspaceId: string, actor: string, contactId: string, productId: string | null, word: string) {
  if (await q1(`SELECT 1 FROM deals WHERE workspace_id=$1 AND contact_id=$2 AND stage NOT IN ('won','lost')`, [workspaceId, contactId])) return;
  const p = productId ? await q1<{ name: string; price: string | null; currency: string | null }>(`SELECT name, price, currency FROM products WHERE workspace_id=$1 AND id=$2`, [workspaceId, productId]) : null;
  const { createDeal, moveDeal } = await import("@/domain/customers"), d = await createDeal(workspaceId, actor, { contactId, title: (p?.name ?? word).slice(0, 160), value: p?.price && p.currency ? Number(p.price) : null, currency: p?.price ? p.currency : null });
  await moveDeal(workspaceId, actor, d.id, "qualified");
}
export async function settleBooking(workspaceId: string, userId: string, id: string, raw: unknown) {
  const status = z.enum(["came", "missed", "cancelled"]).parse(raw), actor = `user:${userId}`;
  const b = await q1<Booking>(`SELECT * FROM bookings WHERE workspace_id=$1 AND id=$2`, [workspaceId, id]); if (!b) throw notFound("Booking");
  if (status !== "cancelled" && +new Date(b.starts_at) > Date.now()) throw new AppError("TOO_EARLY", "This has not taken place yet", 409);
  if (!(await q1(`UPDATE bookings SET status=$3, status_at=now(), tell=CASE WHEN $3='cancelled' AND starts_at > now() THEN 'cancelled' END WHERE workspace_id=$1 AND id=$2 AND status='booked' RETURNING id`, [workspaceId, id, status]))) throw new AppError("ALREADY_DECIDED", "This booking was settled already", 409);
  await audit({ workspaceId, actor, action: `booking.${status}`, entityType: "booking", entityId: id });
  const d = status === "came" && !b.practice ? await q1<{ id: string }>(`SELECT id FROM deals WHERE workspace_id=$1 AND contact_id=$2 AND stage IN ('new','qualified') ORDER BY created_at DESC LIMIT 1`, [workspaceId, b.contact_id]) : null;
  if (d) await (await import("@/domain/customers")).moveDeal(workspaceId, actor, d.id, "proposal");
  return { ok: true };
}
