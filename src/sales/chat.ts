import { DateTime } from "luxon";
import { q, q1 } from "@/lib/db";
import { AppError } from "@/lib/errors";
import { log } from "@/lib/log";
import { isYes } from "@/messaging/order-reader";
import { reply, type Photo } from "@/messaging/inbox";
import type { Data, Kind } from "@/domain/prepared";
import { book, dealFor, freeTimes, threeTimes, upcoming, whenText, type Booking } from "./bookings";
import { canSell, itemLine, listItems, matchItems, mergeWish, nextQuestion, openWant, savedTexts, saveWant, wishText, type Item, type Want } from "./match";
import { asksForItems, asksForPhotos, asksToBook, cancels, changesBooking, emptyWish, hasWish, namesItem, readPick, readWhen, readWish, unread, withoutPhotos, type Wish } from "./read";
import { bookedWhat, sendReminder } from "./reminders";
import { getSetup, type Setup } from "./setup";

/**
 * The sales desk behind the chat. It turns a customer's message into the next step (fitting items, free times, a booking) and leaves
 * that step waiting for one yes. Nothing here sends by itself, and only saved items, saved prices and free times are ever used.
 */
export type Step = { kind: Kind; data: Data } | null;
export const hello = (n: string | null) => `Hello${n?.trim() ? ` ${n.trim().split(/\s+/)[0]}` : ""}`;
export type Chat = { workspace_id: string; thread_id: string; contact_id: string; name: string | null; simulated: boolean; channel?: string };
/** "a viewing of the flat", "an appointment for a haircut". */
const forWhat = (s: Setup, item: string | null) => (item ? ` ${/viewing|drive|inspection|tour/i.test(s.booking) ? "of" : "for"} ${item}` : "");
const listed = (l: string[]) => l.map((x, i) => `${i + 1}. ${x}`).join("\n"), low = (s: string) => s.toLowerCase(), an = (s: string) => `${/^[aeiou]/i.test(s) ? "an" : "a"} ${low(s)}`;

/** What Torch last offered in this chat, as long as nobody wrote anything else since then. */
async function lastOffer(threadId: string) {
  return (await q1<{ data: Data }>(`SELECT p.data FROM prepared_work p WHERE p.thread_id=$1 AND p.status='done' AND p.kind IN ('reply','match') AND p.decided_at > now() - interval '7 days'
      AND NOT EXISTS (SELECT 1 FROM outbound_messages m WHERE m.thread_id=$1 AND m.queued_at > p.decided_at + interval '1 minute') ORDER BY p.decided_at DESC LIMIT 1`, [threadId]))?.data ?? null;
}
const offerText = (s: Setup, tz: string, times: Date[], what: string | null) => `these times are free for ${an(s.booking)}${forWhat(s, what)}:\n${listed(times.map((t) => whenText(t, tz)))}\nWhich one suits you?`;

/** Null means: not about finding or booking something, or not certain. The other readers, or a person, take it. */
export async function salesStep(c: Chat, said: string, tz: string, now = new Date()): Promise<Step> {
  const s = await getSetup(c.workspace_id); if (!s) return null;
  // A customer who calls something off, or takes it back, is a person's work.
  if (cancels(said)) return null;
  const items = await listItems(c.workspace_id), values = savedTexts(s.fields, items), offer = await lastOffer(c.thread_id), local = DateTime.fromJSDate(now, { zone: tz });
  if (asksForPhotos(said)) { const p = photoStep(c, s, said, tz, items, offer); if (p !== undefined) return p; }
  else if (s.bookings) { const b = await bookingStep(c, s, said, tz, local, items, offer); if (b !== undefined) return b; }
  if (!s.matching) return null;
  const heard = readWish(said, s, values); if (!heard) return null;
  const open = await openWant(c.workspace_id, c.contact_id, c.simulated, 14);
  if (!hasWish(heard)) return namesItem(said, s) && !open ? ask(c, s, said) : null;
  if (!open && !asksForItems(said, s)) return null;
  const wish = open ? mergeWish(open.wish, heard) : mergeWish(emptyWish(), heard), want = await saveWant(c.workspace_id, "system:sales", { contactId: c.contact_id, threadId: c.thread_id, wish, practice: c.simulated });
  const a = answer(s, c.name, items, wish, unread(said, s, values).length > 0);
  return { kind: "reply", data: { said, wantId: want.id, unread: unread(said, s, values), ...a, ...(c.channel === "whatsapp" ? firstPhotos(items, a.picks) : {}) } };
}
/** One photo with each item of an offer. */
const firstPhotos = (items: Item[], picks: string[] = []): Pick<Data, "photos"> => { const l = picks.flatMap((id) => { const i = items.find((x) => x.id === id); return i?.photos[0] ? [{ assetId: i.photos[0], caption: i.name }] : []; }); return l.length ? { photos: l } : {}; };
/** "Can I see more pictures of the second one?" `undefined`: no item is meant, so the message may be about something else. */
function photoStep(c: Chat, s: Setup, said: string, tz: string, items: Item[], offer: Data | null): Step | undefined {
  const picks = offer?.picks ?? (offer?.productId ? [offer.productId] : []), rest = withoutPhotos(said), k = readPick(rest, picks.length), named = items.filter((i) => canSell(i) && low(said).includes(low(i.name)));
  const ids = named.length === 1 ? [named[0]!.id] : named.length ? [] : k !== null ? [picks[k]!] : picks;
  if (!ids.length) return undefined;
  // "Send pictures of a 4 bedroom", after an offer, is a new wish, and "pictures of your office" something else: neither is about the items in that offer.
  if (!named.length && k === null) { const w = readWish(said, s, savedTexts(s.fields, items)); if (!w || hasWish(w) || unread(said, s, {}).length) return undefined; }
  const when = readWhen(said, DateTime.now().setZone(tz), s.hours), l = ids.map((id) => items.find((i) => i.id === id));
  // A day in the same message, an item that is gone, or no photos: a person answers.
  if (c.channel !== "whatsapp" || when.date || when.minutes !== null || l.some((i) => !i || !canSell(i))) return null;
  const all = l as Item[], photos = all.flatMap((i) => i.photos.slice(0, all.length > 1 ? 2 : 5).map((assetId) => ({ assetId, caption: i.name }))); if (!photos.length) return null;
  const has = all.filter((i) => i.photos.length), some = `${photos.length === 1 ? "here is a photo" : "here are photos"} of ${has.map((i) => i.name).join(", ")}.`, none = all.filter((i) => !i.photos.length);
  const next = s.bookings ? `Would you like ${an(s.booking)}? Tell me ${all.length > 1 ? "which one, and " : ""}a day that suits you.` : all.length > 1 ? "Which one would you like?" : "Would you like this one?";
  return { kind: "reply", data: { said, picks: ids, facts: all.map((i) => itemLine(s.fields, i)).join("\n"), photos, text: `${hello(c.name)}, ${some}${none.length ? ` We have no photos of ${none.map((i) => i.name).join(", ")} here.` : ""} ${next}` } };
}
const ask = (c: Chat, s: Setup, said: string): Step => { const l = s.fields.filter((f) => f.ask).slice(0, 2).map((f) => f.ask!); return { kind: "reply", data: { said, text: `${hello(c.name)}, thank you for your message. ${[...l, "What is your budget?"].slice(0, 2).join(" ")}` } }; };

/** The reply with up to three items. It says plainly when nothing fits, and names what is different about the nearest ones. */
export function answer(s: Setup, name: string | null, items: Item[], wish: Wish, partly = false): Pick<Data, "text" | "picks" | "facts"> {
  const { exact, near } = matchItems(items, wish, s.fields), top = exact.slice(0, 3), question = nextQuestion(s.fields, wish), hi = hello(name);
  const lines = (l: Item[]) => l.map((i) => itemLine(s.fields, i)), facts = (l: Item[]) => ({ picks: l.map((i) => i.id), facts: lines(l).join("\n") });
  const next = s.bookings ? `Would you like ${an(s.booking)}? Tell me which one, and a day that suits you.` : "Which one would you like?";
  if (top.length) return { text: `${hi}, ${partly ? "this is what we have" : top.length === 1 ? "this fits what you are looking for" : "these fit what you are looking for"}:\n${listed(lines(top))}\n${exact.length > 3 && question ? `We have ${exact.length - 3} more. ${question}` : next}`, ...facts(top) };
  const close = near.slice(0, 2), label = (m: string) => (m === "price" ? "price" : low(s.fields.find((f) => f.key === m)?.label ?? m));
  if (close.length) return { text: `${hi}, we have nothing that fits ${wishText(s.fields, wish)} right now. The nearest we have:\n${listed(close.map((x) => `${itemLine(s.fields, x.item)}. Different: ${label(x.miss[0]!)}`))}\nWould one of these work for you?`, ...facts(close.map((x) => x.item)) };
  return { text: `${hi}, we have nothing that fits ${wishText(s.fields, wish)} right now. I have noted it, so that we can tell you when something comes in.${question ? ` ${question}` : ""}` };
}

/** `undefined`: this is not about a time. */
async function bookingStep(c: Chat, s: Setup, said: string, tz: string, now: DateTime, items: Item[], offer: Data | null): Promise<Step | undefined> {
  const slots = offer?.slots ?? [], picks = offer?.picks ?? [], when = readWhen(said, now, s.hours), named = when.date !== null || when.minutes !== null || when.part !== null, wants = asksToBook(said, s), change = changesBooking(said), mine = change || wants || slots.length ? await upcoming(c.workspace_id, c.contact_id, c.simulated) : [];
  let move: string | null = offer?.move ?? null, productId: string | null = offer?.productId ?? null;
  if (change) { if (mine.length !== 1) return null; move = mine[0]!.id; productId = mine[0]!.product_id; }
  const name = (id: string | null) => items.find((i) => i.id === id)?.name ?? null;
  const step = (startsAt: Date): Step => ({ kind: "book", data: { said, startsAt: startsAt.toISOString(), productId, move, when: whenText(startsAt, tz), item: name(productId), text: bookedText(s, tz, c.name, startsAt, name(productId), Boolean(move)) } });
  const free = async () => freeTimes(c.workspace_id, tz, { practice: c.simulated, now: now.toJSDate(), except: move, setup: s });
  const times = async (first = ""): Promise<Step> => {
    const all = await free(), some = threeTimes(all, tz, when), l = some.length ? some : threeTimes(all, tz); if (!l.length) return null;
    const lead = first || (when.date && !some.length ? "we have no free time on that day. " : ""), text = `${hello(c.name)}, ${lead}${offerText(s, tz, l, name(productId))}`;
    return { kind: "reply", data: { said, text: text.replace(/\. these/, ". These"), slots: l.map((x) => x.toISOString()), productId, move } };
  };
  if (slots.length && !change) {
    const k = readPick(said, slots.length), local = slots.map((x) => DateTime.fromISO(x, { zone: tz }));
    const same = named && !when.unsure ? local.filter((d) => (!when.date || d.toISODate() === when.date) && (when.minutes === null || d.hour * 60 + d.minute === when.minutes) && (!when.part || (d.hour < 12 ? "morning" : d.hour < 16 ? "afternoon" : "evening") === when.part)) : [];
    const chosen = k !== null ? local[k] : same.length === 1 ? same[0] : isYes(said) && slots.length === 1 ? local[0] : undefined;
    if (chosen) return (await free()).some((d) => +d === chosen.toMillis()) ? step(chosen.toJSDate()) : times("that time was just taken. ");
  }
  if (picks.length && !change) {
    const k = readPick(said, picks.length) ?? (isYes(said) && picks.length === 1 ? 0 : null), byName = items.filter((i) => picks.includes(i.id) && low(said).includes(low(i.name))), id = k !== null ? picks[k]! : byName.length === 1 ? byName[0]!.id : null;
    // "The second one on Monday": the number is read from the words before the day.
    const lead = id === null && named ? readPick(said.replace(/\b(on|by|for|at|tomorrow|today|next|this)\b.*$/i, ""), picks.length) : null;
    if (id ?? (lead !== null)) { productId = id ?? picks[lead!]!; if (!items.some((i) => i.id === productId && canSell(i))) return null; if (!named) return times(); }
    else if (!wants && !named) return undefined;
  } else if (!wants && !change && !(slots.length && named)) return undefined;
  // "Can I view a 3 bedroom in Lekki?": first the items, then the time.
  if (!productId && !change && s.matching && !named) { const w = readWish(said, s, savedTexts(s.fields, items)); if (w && hasWish(w)) return undefined; }
  if (!productId) { const byName = items.filter((i) => canSell(i) && low(said).includes(low(i.name))); if (byName.length === 1) productId = byName[0]!.id; }
  if (when.date && when.minutes !== null && !when.unsure) { const at = now.startOf("day").set({ year: +when.date.slice(0, 4), month: +when.date.slice(5, 7), day: +when.date.slice(8) }).set({ hour: Math.floor(when.minutes / 60), minute: when.minutes % 60 }).toMillis(); return (await free()).some((d) => +d === at) ? step(new Date(at)) : times("that time is not free. "); }
  return times();
}
export const bookedText = (s: Setup, tz: string, name: string | null, at: Date | string, item: string | null, moved: boolean) => `${hello(name)}, your ${low(s.booking)}${forWhat(s, item)} is ${moved ? "moved to" : "booked for"} ${whenText(at, tz)}.${s.place ? ` Where: ${s.place}.` : ""} Please write to us here if you cannot come.`;

// ---- steps that follow from the records --------------------------------------------------------------
export type Follow = { kind: Kind; key: string; contactId: string; threadId: string | null; data: Data; practice: boolean };
const visitText = (s: Setup, tz: string, b: Booking, what: string) => {
  const hi = hello(b.customer), of = forWhat(s, b.product), at = whenText(b.starts_at, tz), word = low(s.booking);
  return what === "booked" || what === "moved" ? bookedText(s, tz, b.customer, b.starts_at, b.product, what === "moved") : what === "cancelled" ? `${hi}, your ${word}${of} on ${at} is cancelled. Write to us here if you would like another time.`
    : what === "before" ? `${hi}, a reminder of your ${bookedWhat(s, b.product)} on ${at}.${s.place ? ` Where: ${s.place}.` : ""} Please tell us if you cannot come.`
    : what === "came" ? `${hi}, thank you for coming. Do you have any questions${b.product ? ` about ${b.product}` : ""}, or shall we talk about the next step?` : `${hi}, we missed you at your ${word}${of}. Would you like another time?`;
};
/** Reminders, what to write after a visit, and new items for people who asked for exactly that. Nobody is written to while they wait for an answer. */
export async function salesFollowUps(w: { id: string; tz: string }, now: Date): Promise<Follow[]> {
  const s = await getSetup(w.id), out: Follow[] = []; if (!s) return out;
  const waiting = `EXISTS (SELECT 1 FROM inbox_threads t WHERE t.contact_id=x.contact_id AND t.waiting_since IS NOT NULL AND t.status<>'closed')`;
  const left = `EXISTS (SELECT 1 FROM suppressions u JOIN contacts k ON k.id=x.contact_id WHERE u.workspace_id=x.workspace_id AND u.address IN (k.phone, k.email))`;
  for (const b of await q<Booking & { what: string }>(`SELECT x.*, c.name customer, p.name product, (SELECT t.id FROM inbox_threads t WHERE t.contact_id=x.contact_id ORDER BY (t.channel='whatsapp') DESC LIMIT 1) thread_id,
        CASE WHEN x.tell IS NOT NULL THEN x.tell WHEN x.status='booked' THEN 'before' ELSE x.status END what
      FROM bookings x JOIN contacts c ON c.id=x.contact_id LEFT JOIN products p ON p.id=x.product_id
      WHERE x.workspace_id=$1 AND NOT ${left} AND ((x.tell IS NOT NULL AND x.starts_at > $2) OR (x.tell IS NULL AND NOT ${waiting} AND ((x.status='booked' AND x.starts_at BETWEEN $2::timestamptz + interval '1 hour' AND $2::timestamptz + interval '24 hours' AND x.status_at < $2::timestamptz - interval '6 hours') OR (x.status IN ('came','missed') AND x.status_at > $2::timestamptz - interval '3 days')))) ORDER BY x.starts_at LIMIT 100`, [w.id, now]))
    out.push({ kind: "visit", key: `visit:${b.id}:${b.what}:${new Date(b.starts_at).toISOString()}`, contactId: b.contact_id, threadId: b.thread_id, practice: b.practice, data: { bookingId: b.id, what: b.what, startsAt: new Date(b.starts_at).toISOString(), text: visitText(s, w.tz, b, b.what) } });
  if (!s.matching) return out;
  const wants = await q<Want & { customer: string | null; channel: string | null }>(`SELECT x.*, c.name customer, (SELECT t.channel FROM inbox_threads t WHERE t.id=x.thread_id) channel FROM sales_wants x JOIN contacts c ON c.id=x.contact_id WHERE x.workspace_id=$1 AND x.status='open' AND x.updated_at > $2::timestamptz - interval '90 days' AND x.updated_at < $2::timestamptz - interval '1 hour' AND (x.told_at IS NULL OR x.told_at < $2::timestamptz - interval '3 days') AND NOT ${waiting} AND NOT ${left} ORDER BY x.updated_at DESC LIMIT 300`, [w.id, now]);
  if (!wants.length) return out;
  const items = await listItems(w.id);
  for (const x of wants) {
    const fresh = matchItems(items, x.wish, s.fields).exact.filter((i) => !x.offered.includes(i.id) && !tooOld(i, x)).slice(0, 3); if (!fresh.length) continue;
    const lines = fresh.map((i) => itemLine(s.fields, i));
    out.push({ kind: "match", key: `match:${x.id}:${fresh.map((i) => i.id).sort().join("+")}`, contactId: x.contact_id, threadId: x.thread_id, practice: x.practice, data: { wantId: x.id, picks: fresh.map((i) => i.id), facts: lines.join("\n"), ...(x.channel === "whatsapp" ? firstPhotos(items, fresh.map((i) => i.id)) : {}), text: `${hello(x.customer)}, you asked us for ${wishText(s.fields, x.wish)}. We now have:\n${listed(lines)}\n${s.bookings ? `Would you like ${an(s.booking)}?` : "Which one would you like?"} If you no longer need this, just tell us.` } });
  }
  return out;
}
/** What was already there, unchanged, when the customer last wrote was part of that answer. */
const tooOld = (i: Item, x: Want) => +new Date(i.changed) <= +new Date(x.updated_at);

// ---- after the yes ------------------------------------------------------------------------------------
type Done = { sent: boolean; reason: string | null; href: string | null; share: string | null };
const AGAIN = (m: string) => new AppError("AGAIN", `${m} Torch prepares this again in a minute.`, 409);
/** Prices, details and times are read again at the moment of the yes. */
export async function stillTrue(workspaceId: string, tz: string, d: Data, practice = false) {
  if (d.facts) { const s = await getSetup(workspaceId), items = await listItems(workspaceId), now = (d.picks ?? []).map((id) => items.find((i) => i.id === id)); if (!s || now.some((i) => !i || !canSell(i)) || now.map((i) => itemLine(s.fields, i!)).join("\n") !== d.facts) throw AGAIN("An item, its price or its details changed."); }
  if (d.photos?.length && (await photosNow(workspaceId, d)).length !== d.photos.length) throw AGAIN("A photo was changed or deleted.");
  if (d.slots?.length) { const free = new Set((await freeTimes(workspaceId, tz, { practice, except: d.move ?? null })).map((x) => +x)); if (d.slots.some((x) => !free.has(+new Date(x)))) throw AGAIN("One of these times is no longer free."); }
}
/** The photos that were shown for approval and still belong to their item. */
export async function photosNow(workspaceId: string, d: Data): Promise<Photo[]> { if (!d.photos?.length) return []; const own = new Set((await listItems(workspaceId)).filter((i) => d.picks?.includes(i.id)).flatMap((i) => i.photos)); return d.photos.filter((p) => own.has(p.assetId)); }
export const shown = (d: Data) => (d.wantId ? q(`UPDATE sales_wants SET offered=(SELECT array_agg(DISTINCT x) FROM unnest(offered || $2::uuid[]) x), told_at=now() WHERE id=$1`, [d.wantId, d.picks ?? []]) : Promise.resolve([]));
/** Writes in the customer's chat. A chat that waits for an answer keeps waiting: this message is not that answer. */
async function write(workspaceId: string, actor: string, contactId: string, threadId: string | null, text: string, photos: Photo[] = []): Promise<{ sent: boolean; reason: string | null }> {
  const t = await q1<{ id: string; waiting_since: Date | null; status: string }>(`SELECT id, waiting_since, status FROM inbox_threads WHERE workspace_id=$1 AND contact_id=$2 AND ($3::uuid IS NULL OR id=$3) ORDER BY (channel='whatsapp') DESC LIMIT 1`, [workspaceId, contactId, threadId]);
  if (!t) return { sent: false, reason: "This customer has no chat in Torch" };
  try { await reply(workspaceId, actor, t.id, text, photos); } catch (e) { if (!(e instanceof AppError)) log("warn", "sales message not sent", { threadId: t.id, err: (e as Error).message }); return { sent: false, reason: e instanceof AppError ? e.message : "The message could not be prepared" }; }
  if (t.waiting_since) await q(`UPDATE inbox_threads SET waiting_since=$2, status=$3 WHERE id=$1`, [t.id, t.waiting_since, t.status]);
  return { sent: true, reason: null };
}
export async function doSales(p: { workspace_id: string; kind: Kind; contact_id: string | null; thread_id: string | null; practice: boolean; data: Data }, actor: string, tz: string, edited?: string, photos = true): Promise<Done> {
  const ws = p.workspace_id, d = p.data, text = edited?.trim() || d.text!;
  if (p.kind === "book") {
    const b = await book(ws, actor, { contactId: p.contact_id, productId: d.productId ?? null, startsAt: d.startsAt, practice: p.practice, move: d.move ?? null }).catch((e) => { throw e instanceof AppError && ["TAKEN", "PAST"].includes(e.code) ? AGAIN(e.message) : e; });
    // From here on the booking stands, whatever happens to the message.
    if (!p.practice && !b.moved) await dealFor(ws, actor, p.contact_id!, d.productId ?? null, (await getSetup(ws))!.booking).catch((e: Error) => log("warn", "deal not opened", { err: e.message }));
    const r = p.thread_id ? await reply(ws, actor, p.thread_id, text).then(() => ({ sent: true, reason: null }), (e: Error) => ({ sent: false, reason: e instanceof AppError ? e.message : "The message could not be prepared" })) : await write(ws, actor, p.contact_id!, null, text);
    return { ...r, href: "/sales", share: r.sent ? null : text };
  }
  if (p.kind === "visit") {
    const b = await q1<Booking>(`SELECT * FROM bookings WHERE workspace_id=$1 AND id=$2`, [ws, d.bookingId]), what = b && (b.tell ?? (b.status === "booked" ? "before" : b.status));
    if (!b || what !== d.what || (d.startsAt && +new Date(b.starts_at) !== +new Date(d.startsAt)) || (["before", "booked", "moved"].includes(d.what!) && +new Date(b.starts_at) < Date.now())) throw new AppError("CHANGED", "This booking changed in the meantime", 409);
    const r = d.what === "before" ? await sendReminder(ws, b, (await getSetup(ws))!, text, text !== d.text) : await write(ws, actor, b.contact_id, p.thread_id, text); await q(`UPDATE bookings SET tell=NULL, status_at=CASE WHEN $2 THEN now() ELSE status_at END WHERE id=$1`, [b.id, ["booked", "moved"].includes(d.what!)]);
    return { ...r, href: "/sales", share: r.sent ? null : text };
  }
  if (!(await q1(`SELECT 1 FROM sales_wants WHERE id=$1 AND workspace_id=$2 AND status='open'`, [d.wantId, ws]))) throw new AppError("CHANGED", "This customer is no longer looking for it", 409);
  await stillTrue(ws, tz, d, p.practice); const r = await write(ws, actor, p.contact_id!, p.thread_id, text, photos ? await photosNow(ws, d) : []); await shown(d);
  return { ...r, href: "/sales", share: r.sent ? null : text };
}
