import { z } from "zod";
import { q, q1, tx } from "@/lib/db";
import { audit, notify } from "@/lib/audit";
import { decryptSecret, encryptSecret } from "@/lib/crypto";
import { AppError, notFound } from "@/lib/errors";
import { log } from "@/lib/log";
import { checkEndpoint, safeRequest } from "@/lib/safe-http";
import { stopped } from "@/messaging/auto-reply";
import { event, getPartner, saveResult, type Evidence, type TermRow } from "./service";
import { KINDS, PLATFORM, TERM_KEYS, TERMS } from "./terms";

/**
 * Infarate as one client of the partnership work, through its API only (docs/infarate-contract.md). Each brand has its own key.
 * Infarate keeps its provider list, its decisions and its money; Torch offers a partner to it and keeps the answer.
 * No live Infarate has been seen: this is tested against a simulated one.
 */
const S = (max: number) => z.string().max(max);
export const Account = z.object({ name: S(120).min(1), mode: z.enum(["test", "live"]), permissions: z.array(S(60)).max(50) });
const Candidate = z.object({ reference: S(64), id: S(120), status: z.enum(["received", "accepted", "declined"]), note: S(1000).nullish() });
const Provider = z.object({ id: S(120), name: S(200), kind: S(60).nullish(), website: S(300).nullish(), countries: z.array(S(60)).max(300).default([]), terms: S(2000).nullish() });
const Results = z.object({ month: S(7), results: z.array(z.object({ reference: S(64), currency: z.string().regex(/^[A-Z]{3}$/), orders: z.number().int().min(0), sales_minor: z.number().int().min(0), earned_minor: z.number().int().min(0) })).max(2000) });
export const PERMISSIONS = { "providers:read": "See its provider list", "candidates:write": "Offer it a partner", "results:read": "Read the results of your partners" } as const;
type Permission = keyof typeof PERMISSIONS;
type Row = { workspace_id: string; base_url: string; secret_ciphertext: string; mode: "test" | "live"; account_name: string; permissions: string[]; status: "connected" | "refused"; checked_at: Date };

const aad = (ws: string) => `infarate:${ws}`;
async function call<T>(base: string, key: string, path: string, shape: z.ZodType<T>, o: { method?: "GET" | "POST"; body?: unknown; once?: string } = {}): Promise<T> {
  const r = await safeRequest(`${base}/v1${path}`, { method: o.method ?? "GET", timeoutMs: 15_000, maxBytes: 1024 * 1024, body: o.body === undefined ? undefined : JSON.stringify(o.body), headers: { accept: "application/json", authorization: `Bearer ${key}`, ...(o.body === undefined ? {} : { "content-type": "application/json" }), ...(o.once ? { "idempotency-key": o.once } : {}) } });
  if (r.status === 401 || r.status === 403) throw new AppError("INFARATE_REFUSED", "Infarate does not accept this key for this", 403);
  if (r.status === 404) throw new AppError("INFARATE_NOT_FOUND", "Infarate does not know this", 404);
  if (r.status >= 400 && r.status < 500 && ![408, 425, 429].includes(r.status)) throw new AppError("INFARATE_DECLINED", `Infarate did not take it (${r.status})`, 422);
  if (r.status < 200 || r.status > 299) throw new AppError("INFARATE_UNCLEAR", `Infarate answered with ${r.status}`, 502);
  try { return shape.parse(JSON.parse(r.body)); } catch { throw new AppError("INFARATE_UNCLEAR", "Infarate's answer does not follow the agreed form", 502); }
}
const row = (ws: string) => q1<Row>(`SELECT * FROM infarate_connections WHERE workspace_id=$1`, [ws]);
/** For pages and agents: never the key. */
export async function infarateState(ws: string) { const r = await row(ws); return r && { baseUrl: r.base_url, mode: r.mode, account: r.account_name, permissions: r.permissions, status: r.status, checkedAt: r.checked_at }; }
async function ready(ws: string, need: Permission) {
  const r = await row(ws); if (!r) throw new AppError("NOT_CONNECTED", "Infarate is not connected", 409); if (r.status !== "connected") throw new AppError("INFARATE_REFUSED", "Infarate refused the key. Connect it again", 409);
  if (!r.permissions.includes(need)) throw new AppError("NO_PERMISSION", `Your Infarate key may not do this: ${PERMISSIONS[need]}`, 403);
  return { ...r, key: decryptSecret(r.secret_ciphertext, aad(ws)) };
}
export async function connectInfarate(ws: string, userId: string, raw: unknown) {
  const i = z.object({ baseUrl: z.string().trim().max(200), key: z.string().trim().min(12, "This key is too short").max(500).regex(/^[\x21-\x7e]+$/, "This does not look like a key") }).strict().parse(raw), u = checkEndpoint(i.baseUrl);
  if (u.search || u.hash) throw new AppError("BAD_ENDPOINT", "Enter only the address of the API", 422);
  const base = `${u.origin}${u.pathname.replace(/\/+$/, "").replace(/\/v1$/, "")}`, a = await call(base, i.key, "/account", Account), sec = encryptSecret(i.key, aad(ws));
  await q(`INSERT INTO infarate_connections(workspace_id, base_url, secret_ciphertext, mode, account_name, permissions, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT (workspace_id) DO UPDATE SET base_url=$2, secret_ciphertext=$3, mode=$4, account_name=$5, permissions=$6, status='connected', checked_at=now(), created_by=$7`, [ws, base, sec.ciphertext, a.mode, a.name, a.permissions, userId]);
  await audit({ workspaceId: ws, actor: `user:${userId}`, action: "infarate.connect", metadata: { host: u.host, mode: a.mode, permissions: a.permissions } }); return { account: a.name, mode: a.mode };
}
export async function disconnectInfarate(ws: string, userId: string) { await q(`DELETE FROM infarate_connections WHERE workspace_id=$1`, [ws]); await audit({ workspaceId: ws, actor: `user:${userId}`, action: "infarate.disconnect" }); return { ok: true }; }

/** Infarate's own list, read when it is asked for and not copied into Torch. */
export async function infarateProviders(ws: string, search = "") { const c = await ready(ws, "providers:read"); return (await call(c.base_url, c.key, `/providers?search=${encodeURIComponent(search.slice(0, 100))}&limit=50`, z.object({ providers: z.array(Provider).max(50) }))).providers; }

/** What Infarate would get: public evidence and terms. The words of an agreement stay here, as they may be private. No contact person, no customer and nothing from the brand's profile. */
export async function offerOf(ws: string, partnerId: string) {
  const p = await getPartner(ws, partnerId), terms = await q<TermRow>(`SELECT term, answer, detail, quote, source, recorded_by FROM partner_terms WHERE partner_id=$1`, [partnerId]), pages = await q<Evidence>(`SELECT url, title, read_at FROM partner_evidence WHERE partner_id=$1 ORDER BY url LIMIT 10`, [partnerId]);
  const missing = PLATFORM.filter((t) => !terms.some((x) => x.term === t)), problem = !p.host || !p.site_ok ? "Their website was not read yet" : missing.length ? `Still open: ${missing.map((t) => TERMS[t].title).join(" ")}` : null;
  return { problem, payload: { name: p.name, kind: p.kind, website: p.host ? `https://${p.host}` : "", terms: TERM_KEYS.flatMap((t) => { const x = terms.find((y) => y.term === t); return x ? [{ term: t, answer: x.answer, detail: x.detail, quote: x.source.startsWith("http") ? x.quote : null, source: x.source === "agreement" || x.source.startsWith("http") ? x.source : "owner" }] : []; }), evidence: pages.map((e) => ({ url: e.url, title: e.title })) } };
}
export type OfferPayload = Awaited<ReturnType<typeof offerOf>>["payload"];
/** The approval holds for exactly this: which partner, and every answer about it. */
export const OfferInput = z.object({ partnerId: z.string().uuid(), name: z.string().max(120), website: z.string().max(200), kind: z.string().max(40), mode: z.enum(["test", "live"]), account: z.string().max(120), answers: z.array(z.string().max(600)).max(20) }).strict();
const SHOWN: Record<string, string> = { yes: "Yes. ", no: "No. ", limited: "With limits. ", stated: "" };
export const answersOf = (p: OfferPayload) => p.terms.map((t) => `${TERMS[t.term].title} ${SHOWN[t.answer]}${t.detail}`);
export async function offerPartner(ws: string, userId: string, raw: unknown) {
  const i = OfferInput.parse(raw), c = await ready(ws, "candidates:write"), { payload, problem } = await offerOf(ws, i.partnerId);
  if (problem) throw new AppError("NOT_READY", problem, 409); if (await stopped()) throw new AppError("EMERGENCY_STOP", "Emergency stop is active", 409);
  if (payload.name !== i.name || payload.website !== i.website || payload.kind !== i.kind || c.mode !== i.mode || c.account_name !== i.account || JSON.stringify(answersOf(payload)) !== JSON.stringify(i.answers)) throw new AppError("CHANGED", "The partner changed since this was shown. Look at it again", 409);
  const o = await tx(async (cl) => {
    const p = await getPartner(ws, i.partnerId, cl, true), was = await q1<{ id: string; status: string }>(`SELECT id, status FROM infarate_offers WHERE partner_id=$1`, [p.id], cl); if (was && was.status !== "failed") throw new AppError("ALREADY_OFFERED", was.status === "unclear" ? "It is not clear whether Infarate has it. Torch asks again by itself" : "Infarate already has this partner", 409);
    if (was) await q(`DELETE FROM infarate_offers WHERE id=$1`, [was.id], cl);
    const r = (await q1<{ id: string }>(`INSERT INTO infarate_offers(workspace_id, partner_id, payload, mode, status, approved_by) VALUES ($1,$2,$3,$4,'sending',$5) RETURNING id`, [ws, p.id, JSON.stringify(payload), c.mode, userId], cl))!;
    await audit({ workspaceId: ws, actor: `user:${userId}`, action: "infarate.offer_approved", entityType: "partner", entityId: p.id, metadata: { offer: r.id, mode: c.mode } }, cl); return r;
  });
  try { const a = await call(c.base_url, c.key, "/candidates", Candidate, { method: "POST", body: { reference: o.id, ...payload }, once: o.id }); if (a.reference !== o.id) throw new AppError("INFARATE_UNCLEAR", "Infarate answered about something else", 502); await settle(ws, o.id, a.status, a.id, a.note ?? null); return { status: a.status }; }
  catch (e) {
    const no = e instanceof AppError && ["INFARATE_REFUSED", "INFARATE_DECLINED", "INFARATE_NOT_FOUND", "BLOCKED_ADDRESS"].includes(e.code); await settle(ws, o.id, no ? "failed" : "unclear", null, no ? (e as Error).message : "No clear answer. Torch asks Infarate about it and does not send it again");
    if (no) throw e; return { status: "unclear" as const };
  }
}
const SAY = { sending: "is being sent to", unclear: "may or may not have reached", received: "was received by", accepted: "was accepted by", declined: "was declined by", failed: "did not reach" } as const;
async function settle(ws: string, id: string, status: keyof typeof SAY, ref: string | null, note: string | null) {
  await tx(async (c) => {
    const r = await q1<{ partner_id: string; mode: string; old: string }>(`UPDATE infarate_offers o SET status=$3, provider_ref=COALESCE($4, provider_ref), note=$5, updated_at=now() FROM (SELECT id, status FROM infarate_offers WHERE id=$2 AND workspace_id=$1 FOR UPDATE) w WHERE o.id=w.id AND w.status IN ('sending','unclear','received') RETURNING o.partner_id, o.mode, w.status old`, [ws, id, status, ref, note], c); if (!r || r.old === status) return;
    const p = await getPartner(ws, r.partner_id, c), test = r.mode === "test", say = `${p.name} ${SAY[status]} Infarate${test ? " (its test mode)" : ""}${note ? `: ${note}` : ""}`; await event(ws, p.id, "infarate", say, "system", { simulated: test }, c);
    if (["accepted", "declined", "unclear"].includes(status)) await notify({ workspaceId: ws, severity: status === "unclear" ? "warning" : "info", kind: "infarate_offer", message: `${test ? "[Test] " : ""}${say}`, entityType: "partner", entityId: p.id }, c);
  });
}
/** Asks about one offer. An offer that Infarate does not know did not arrive, and may be sent again by a person. */
export async function checkOffer(ws: string, partnerId: string) {
  const o = await q1<{ id: string; status: string; mode: string }>(`SELECT id, status, mode FROM infarate_offers WHERE workspace_id=$1 AND partner_id=$2`, [ws, partnerId]); if (!o) throw notFound("Offer"); const c = await ready(ws, "candidates:write"); if (c.mode !== o.mode) throw new AppError("OTHER_MODE", `This offer was made in Infarate's ${o.mode} mode`, 409);
  try { const a = await call(c.base_url, c.key, `/candidates/${o.id}`, Candidate); if (a.reference === o.id) await settle(ws, o.id, a.status, a.id, a.note ?? null); }
  catch (e) { if (e instanceof AppError && e.code === "INFARATE_NOT_FOUND" && ["sending", "unclear"].includes(o.status)) await settle(ws, o.id, "failed", null, "Infarate does not know it, so it did not arrive"); else throw e; }
  return { ok: true };
}
/** Every hour: answers about offers, and the results of live partners. Test results are never written down as results. */
export async function infarateTick() {
  let n = 0;
  for (const c of await q<{ ws: string; mode: string; permissions: string[]; old: boolean }>(`SELECT c.workspace_id ws, c.mode, c.permissions, c.checked_at < now() - interval '20 hours' old FROM infarate_connections c JOIN workspaces w ON w.id=c.workspace_id AND w.status='ACTIVE' WHERE c.status='connected'`)) try {
    for (const o of await q<{ partner_id: string }>(`SELECT partner_id FROM infarate_offers WHERE workspace_id=$1 AND mode=$2 AND (status IN ('received','unclear') OR (status='sending' AND updated_at < now() - interval '5 minutes')) ORDER BY updated_at LIMIT 50`, [c.ws, c.mode])) { await checkOffer(c.ws, o.partner_id); n++; }
    if (c.old) {
      const r = await row(c.ws), a = await call(r!.base_url, decryptSecret(r!.secret_ciphertext, aad(c.ws)), "/account", Account);
      await q(`UPDATE infarate_connections SET mode=$2, permissions=$3, account_name=$4, checked_at=now() WHERE workspace_id=$1`, [c.ws, a.mode, a.permissions, a.name]);
      if (a.mode === "live" && a.permissions.includes("results:read")) await readResults(c.ws);
    }
  } catch (e) {
    const refused = e instanceof AppError && e.code === "INFARATE_REFUSED";
    if (refused) { await q(`UPDATE infarate_connections SET status='refused' WHERE workspace_id=$1`, [c.ws]); await notify({ workspaceId: c.ws, severity: "warning", kind: "infarate_refused", message: "Infarate refused your key. Connect it again on the Partners page" }); }
    log("warn", "infarate check failed", { ws: c.ws, code: e instanceof AppError ? e.code : "ERROR" });
  }
  return n;
}
export async function readResults(ws: string, now = new Date()) {
  const c = await ready(ws, "results:read"); if (c.mode !== "live") throw new AppError("TEST_MODE", "Infarate is in test mode. Test numbers are not kept as results", 409); let n = 0;
  for (const back of [0, 1]) { const month = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - back, 1)).toISOString().slice(0, 7), r = await call(c.base_url, c.key, `/results?month=${month}`, Results); if (r.month !== month) continue;
    for (const x of r.results) { const o = await q1<{ partner_id: string }>(`SELECT partner_id FROM infarate_offers WHERE workspace_id=$1 AND id::text=$2 AND mode='live' AND status='accepted'`, [ws, x.reference]); if (!o) continue; await saveResult(ws, o.partner_id, { month, currency: x.currency, orders: x.orders, sales: x.sales_minor, earned: x.earned_minor }, "infarate"); n++; } }
  return n;
}
export const kindName = (k: string) => KINDS[k as keyof typeof KINDS] ?? k;
