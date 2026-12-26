import { randomUUID } from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { DateTime } from "luxon";
import sharp from "sharp";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { q, q1 } from "@/lib/db";
import { resetEnvCache } from "@/lib/env";
import { deleteAsset, ingestUpload } from "@/domain/assets";
import { recordConsent } from "@/domain/customers";
import { assertMyMedia } from "@/domain/mine";
import { approveWork, followSales, prepareChats, preparedWork, saveWorkSettings, workSettings } from "@/domain/prepared";
import { dispatchQueue, setupChannel } from "@/messaging/core";
import { receiveInbound, threadMessages } from "@/messaging/inbox";
import { readMedia } from "@/messaging/meta";
import { book, settleBooking } from "@/sales/bookings";
import { addItem, listItems } from "@/sales/match";
import { changePhoto } from "@/sales/photos";
import { preset } from "@/sales/presets";
import { saveSetup } from "@/sales/setup";
import { resetDb, seedOwner, seedWorkspace } from "../helpers";

// SIMULATED Meta server: it proves what we send and in which order, not what Meta accepts.
type Got = { path: string; body: { type?: string; text?: { body: string }; image?: { id: string; caption: string }; template?: { name: string; components: { parameters: { text: string }[] }[] } } | null; size: number };
let server: http.Server, got: Got[] = [], upload: "ok" | "400" = "ok", message: "ok" | "400" | "500" = "ok";
beforeAll(async () => {
  server = http.createServer((req, res) => {
    const parts: Buffer[] = []; req.on("data", (d: Buffer) => parts.push(d)); req.on("end", () => {
      const raw = Buffer.concat(parts), path = new URL(req.url!, "http://x").pathname.replace(/^\/v[\d.]+/, ""), json = (c: number, d: unknown) => { res.writeHead(c, { "content-type": "application/json" }); res.end(JSON.stringify(d)); };
      got.push({ path, body: path.endsWith("/messages") ? JSON.parse(raw.toString()) : null, size: raw.length });
      if (path.endsWith("/media")) return raw.toString("latin1").includes('name="messaging_product"') && upload === "ok" ? json(200, { id: `media-${got.length}` }) : json(400, { error: { message: "Unsupported photo" } });
      if (message !== "ok") return json(Number(message), { error: { message: "no" } });
      json(200, { messages: [{ id: `wamid.${randomUUID()}` }] });
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  process.env.MESSAGING_API_BASE_OVERRIDE = `http://127.0.0.1:${(server.address() as AddressInfo).port}`; process.env.MESSAGING_LIVE_ENABLED = "1"; resetEnvCache();
});
afterAll(() => { server.close(); delete process.env.MESSAGING_API_BASE_OVERRIDE; delete process.env.MESSAGING_LIVE_ENABLED; resetEnvCache(); });

const TZ = "Africa/Lagos", PHONE = "+2348030000001";
let owner: string, ws: string, flat: string, yaba: string, color = 0;
const photo = async (w = ws, rights = true) => { color++; return (await ingestUpload(w, owner, { name: "a.png", data: await sharp({ create: { width: 2400, height: 1800, channels: 3, background: { r: color, g: 90, b: 40 } } }).png().toBuffer() }, rights)).id; };
const put = async (id: string) => { const a = await photo(); await changePhoto(ws, owner, "add", { id, assetId: a }); return a; };
const live = async () => { await setupChannel(ws, owner, { channel: "whatsapp", provider: "meta_cloud", displayName: "Homes", phoneDisplay: "+2348000000001", phoneNumberId: "123456", wabaId: "654321", apiKey: "EAAtesttoken", webhookSecret: "app-secret-123" }); await q(`UPDATE messaging_channels SET status='ready', live_authorized_at=now() WHERE workspace_id=$1`, [ws]); };
const step = async (text: string) => { await q(`UPDATE inbox_messages SET at=at - interval '10 minutes'`); await q(`UPDATE outbound_messages SET queued_at=queued_at - interval '10 minutes', status=CASE WHEN status='queued' THEN 'sent' ELSE status END`); await q(`UPDATE prepared_work SET decided_at=decided_at - interval '10 minutes'`); await receiveInbound(ws, "whatsapp", PHONE, text, { simulated: false, name: "Ada Obi", at: new Date(Date.now() - 60_000) }); await prepareChats({ workspaceId: ws, reader: async () => { throw new Error("no AI"); } }); return (await preparedWork(ws))[0]; };
const queued = () => q<{ body: string; photo_asset_id: string | null; status: string; reason: string | null }>(`SELECT body, photo_asset_id, status, reason FROM outbound_messages ORDER BY not_before`);
const later = () => new Date(Date.now() + 5_000);
beforeEach(async () => {
  got = []; upload = "ok"; message = "ok"; await resetDb(); owner = await seedOwner(); ws = await seedWorkspace(owner, "Good Homes", TZ);
  await q(`INSERT INTO messaging_channels(workspace_id, channel, provider, status, display_name) VALUES ($1,'whatsapp','simulated','ready','WhatsApp')`, [ws]);
  await saveSetup(ws, owner, "real_estate", { ...preset("real_estate")!.settings, hours: [1, 2, 3, 4, 5, 6, 7].map((day) => ({ day, from: "09:00", to: "17:00" })) });
  flat = (await addItem(ws, owner, { name: "Admiralty flat", price: 450_000_000, currency: "NGN", details: { bedrooms: 3, area: "Lekki" } })).id;
  yaba = (await addItem(ws, owner, { name: "Marina flat", price: 400_000_000, currency: "NGN", details: { bedrooms: 3, area: "Lekki" } })).id;
});

describe("photos with an offer", () => {
  it("sends the first photo of each item after the text, made smaller, each as its own message", async () => {
    await live(); const a = await put(flat); await put(flat); const m = await put(yaba);
    const w = await step("Hello, I need a 3 bedroom in Lekki under 5m"); expect(w!.photos).toEqual([{ assetId: a, caption: "Admiralty flat" }, { assetId: m, caption: "Marina flat" }]); expect(await queued()).toHaveLength(0);
    await approveWork(ws, owner, w!.id); await dispatchQueue(later());
    expect(got.map((g) => g.body?.type ?? g.path)).toEqual(["text", "/123456/media", "image", "/123456/media", "image"]);
    expect(got[2]!.body!.image).toEqual({ id: "media-2", caption: "Admiralty flat" }); expect(got[4]!.body!.image!.caption).toBe("Marina flat"); expect(got[1]!.size).toBeLessThan(400_000);
    expect((await queued()).map((x) => x.status)).toEqual(["sent", "sent", "sent"]); await dispatchQueue(later()); expect(got).toHaveLength(5);
    const t = (await q1<{ id: string }>(`SELECT id FROM inbox_threads`))!.id, l = (await threadMessages(ws, t)).filter((x) => x.photo); expect(l.map((x) => x.body)).toEqual(["Admiralty flat", "Marina flat"]);
    expect((await readMedia(ws, l[0]!.id)).type).toBe("image/png"); const other = await seedWorkspace(owner, "Other"); await expect(readMedia(other, l[0]!.id)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(assertMyMedia(ws, owner, l[0]!.id)).rejects.toMatchObject({ code: "NOT_FOUND" }); await q(`UPDATE inbox_threads SET assigned_to=$1`, [`user:${owner}`]); await assertMyMedia(ws, owner, l[0]!.id);
  });
  it("sends no photo when the text was refused, when it was deleted, or when WhatsApp refuses it, and says so", async () => {
    await live(); await put(flat); message = "400"; const w = await step("3 bedroom in Lekki under 5m"); await approveWork(ws, owner, w!.id); await dispatchQueue(later());
    expect(got.map((g) => g.body?.type)).toEqual(["text"]); expect(await queued()).toMatchObject([{ status: "failed" }, { status: "blocked", reason: "The message this photo belongs to did not go out" }]);
    await q(`DELETE FROM outbound_messages`); await q(`DELETE FROM prepared_work`); message = "ok"; upload = "400"; got = [];
    await approveWork(ws, owner, (await step("photos of Admiralty flat please"))!.id); await dispatchQueue(later());
    expect(got.map((g) => g.body?.type ?? "upload")).toEqual(["text", "upload"]); expect((await queued())[1]).toMatchObject({ status: "failed", reason: "The photo was not sent: Unsupported photo" }); expect((await q1<{ waiting_since: Date | null }>(`SELECT waiting_since FROM inbox_threads`))!.waiting_since).toBeNull();
    await q(`DELETE FROM outbound_messages`); upload = "ok"; await approveWork(ws, owner, (await step("more photos of Admiralty flat"))!.id); await deleteAsset(ws, (await listItems(ws)).find((i) => i.id === flat)!.photos[0]!, owner); await dispatchQueue(later());
    expect((await queued())[1]).toMatchObject({ status: "blocked", reason: "The photo was deleted" });
  });
  it("answers a request for more photos of one item, and a day after it still books that item", async () => {
    for (let i = 0; i < 6; i++) await put(flat); await put(yaba); await approveWork(ws, owner, (await step("3 bedroom in Lekki under 5m"))!.id);
    const w = await step("Can I see more pictures of the first one please?"); expect(w!.text).toContain("here are photos of Admiralty flat. Would you like a viewing?"); expect(w!.photos).toHaveLength(5); await approveWork(ws, owner, w!.id);
    expect((await step("Yes please"))!.text).toContain("free for a viewing of Admiralty flat");
  });
  it("sends photos of every offered item when none is named, and leaves the rest to a person", async () => {
    await put(flat); await approveWork(ws, owner, (await step("3 bedroom in Lekki under 5m"))!.id); const w = await step("send me pictures"); expect(w!.text).toContain("here is a photo of Admiralty flat. We have no photos of Marina flat here."); expect(w!.photos).toHaveLength(1);
    expect((await step("send pictures of a 4 bedroom in Ikoyi"))!.text).toContain("nothing that fits");
    expect(await step("photos of Marina flat")).toBeUndefined(); expect(await step("can I see the pictures of your team")).toBeUndefined();
  });
  it("keeps to what was approved: without photos, or prepared again when one was removed", async () => {
    const a = await put(flat); let w = await step("3 bedroom in Lekki under 5m"); await approveWork(ws, owner, w!.id, undefined, false); expect((await queued()).filter((x) => x.photo_asset_id)).toHaveLength(0);
    w = await step("photos of Admiralty flat"); await changePhoto(ws, owner, "remove", { id: flat, assetId: a }); await expect(approveWork(ws, owner, w!.id)).rejects.toMatchObject({ code: "AGAIN" }); expect((await queued()).filter((x) => x.photo_asset_id)).toHaveLength(0);
  });
  it("keeps photos in order, uses the product's own picture, and refuses strangers and unconfirmed rights", async () => {
    const cover = await photo(); await q(`UPDATE products SET cover_asset_id=$2 WHERE id=$1`, [flat, cover]); const own = async () => (await listItems(ws)).find((i) => i.id === flat)!.photos; expect(await own()).toEqual([cover]);
    const b = await put(flat), c = await put(flat); expect(await own()).toEqual([cover, b, c]); await changePhoto(ws, owner, "first", { id: flat, assetId: c }); expect(await own()).toEqual([c, cover, b]);
    for (const x of [cover, b, c]) await changePhoto(ws, owner, "remove", { id: flat, assetId: x }); expect(await own()).toEqual([]);
    await expect(changePhoto(ws, owner, "add", { id: flat, assetId: await photo(ws, false) })).rejects.toMatchObject({ code: "ASSET_RIGHTS_UNCONFIRMED" });
    const other = await seedWorkspace(owner, "Other"), theirs = await photo(other); await expect(changePhoto(ws, owner, "add", { id: flat, assetId: theirs })).rejects.toMatchObject({ code: "NOT_FOUND" }); await expect(changePhoto(other, owner, "add", { id: flat, assetId: theirs })).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
});

describe("reminders by themselves", () => {
  /** Tomorrow at 10:00, seen today at 12:00. */
  const noon = () => DateTime.now().setZone(TZ).plus({ days: 1 }).set({ hour: 12, minute: 0, second: 0, millisecond: 0 }), on = (bookRemind: boolean) => saveWorkSettings(ws, owner, { readAi: false, followUp: false, bookRemind });
  const booked = async (practice = false) => {
    await receiveInbound(ws, "whatsapp", PHONE, "Hi", { simulated: practice, name: "Ada Obi" }); const c = (await q1<{ id: string }>(`SELECT id FROM contacts`))!.id; await q(`UPDATE inbox_threads SET waiting_since=NULL`);
    const b = await book(ws, `user:${owner}`, { contactId: c, productId: flat, startsAt: noon().plus({ days: 1 }).set({ hour: 10 }).toUTC().toISO(), practice }); await q(`UPDATE bookings SET status_at=now() - interval '1 day'`); return { id: b.id, contact: c };
  };
  /** Prepared at noon, and looked at again twenty minutes later. */
  const run = async () => { const n = noon().toJSDate(), a = await followSales({ workspaceId: ws, now: n }), b = await followSales({ workspaceId: ws, now: new Date(+n + 20 * 60_000) }); return { sent: a.sent + b.sent }; };

  it("sends nothing by itself while the switch is off, and only the owner's switch changes that", async () => {
    expect(await workSettings(ws)).toMatchObject({ book_remind: false }); await booked(); expect((await run()).sent).toBe(0); expect(await queued()).toHaveLength(0); expect(await preparedWork(ws)).toMatchObject([{ kind: "visit" }]);
    // What was already waiting when it went on stays with a person.
    await on(true); expect((await run()).sent).toBe(0); await saveWorkSettings(ws, owner, { readAi: false, followUp: true }); expect(await workSettings(ws)).toMatchObject({ book_remind: true, follow_up: true });
  });
  it("sends one reminder in fixed words once, into the open chat", async () => {
    await live(); await on(true); await booked(); expect((await run()).sent).toBe(1); expect((await run()).sent).toBe(0); await dispatchQueue(later());
    expect(got).toHaveLength(1); expect(got[0]!.body!.text!.body).toMatch(/^Hello Ada, a reminder of your viewing of Admiralty flat on .* at 10:00\. Please tell us if you cannot come\.$/); expect(await preparedWork(ws)).toHaveLength(0);
  });
  it("uses the approved template after 24 hours, and waits for a person without it", async () => {
    await live(); await on(true); expect(await q(`SELECT status FROM message_templates WHERE name='booking_reminder'`)).toEqual([{ status: "draft" }]); const b = await booked(); await q(`UPDATE inbox_threads SET last_inbound_at=now() - interval '3 days'`);
    expect((await run()).sent).toBe(0); expect((await preparedWork(ws))[0]!.note).toContain("consent"); await q(`DELETE FROM prepared_work`);
    await recordConsent(ws, `user:${owner}`, b.contact, { channel: "whatsapp", purpose: "service", status: "granted", source: "test", evidence: "Agreed at the counter" }); expect((await run()).sent).toBe(0); expect(await preparedWork(ws)).toMatchObject([{ kind: "visit", note: expect.stringContaining("is not approved") }]);
    await q(`UPDATE message_templates SET status='approved'`); await q(`DELETE FROM prepared_work`); await run(); await dispatchQueue(later());
    expect(got[0]!.body!.template).toMatchObject({ name: "booking_reminder", components: [{ parameters: [{ text: "Ada" }, { text: "Good Homes" }, { text: "viewing of Admiralty flat" }, { text: expect.stringMatching(/ at 10:00$/) }] }] });
  });
  it("stays silent for a booking that moved, was cancelled, or a customer who said STOP or waits for an answer", async () => {
    await live(); await on(true); const b = await booked(); await run(); await book(ws, `user:${owner}`, { contactId: b.contact, startsAt: noon().plus({ days: 1 }).set({ hour: 14 }).toUTC().toISO(), move: b.id }); await dispatchQueue(later()); expect(await queued()).toMatchObject([{ status: "blocked", reason: "The booking moved to another time" }]);
    await q(`UPDATE bookings SET status_at=now() - interval '1 day'`); await q(`UPDATE inbox_threads SET waiting_since=now()`); expect((await run()).sent).toBe(0);
    await q(`UPDATE inbox_threads SET waiting_since=NULL`); await q(`UPDATE prepared_work SET created_at=now(), auto_tried=false WHERE status='stale'`); expect((await followSales({ workspaceId: ws, now: noon().plus({ hours: 4 }).toJSDate() })).sent).toBe(1); await settleBooking(ws, owner, b.id, "cancelled"); await dispatchQueue(later()); expect((await queued()).map((x) => x.reason)).toContain("The booking is no longer open"); expect(got).toHaveLength(0);
  });
  it("never reminds a practice booking on a real number, sends nothing at night or during the emergency stop", async () => {
    await on(true); await booked(true); await live(); expect((await run()).sent).toBe(0); expect(await queued()).toHaveLength(0);
    await q(`DELETE FROM bookings`); await q(`DELETE FROM prepared_work`); await booked(); const n = noon().set({ hour: 20 }).toJSDate(); await followSales({ workspaceId: ws, now: n }); expect((await followSales({ workspaceId: ws, now: new Date(+n + 1_200_000) })).sent).toBe(0);
    await q(`INSERT INTO system_settings(key, value) VALUES ('global_stop','{"stopped":true}') ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value`); expect((await run()).sent).toBe(0); expect(await queued()).toHaveLength(0);
  });
  it("leaves the item out where health is involved", async () => {
    await saveSetup(ws, owner, "health", { ...preset("health")!.settings, hours: [1, 2, 3, 4, 5, 6, 7].map((day) => ({ day, from: "09:00", to: "17:00" })) }); await booked(); await run(); expect((await preparedWork(ws))[0]!.text).not.toContain("Admiralty");
  });
});
