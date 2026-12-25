import { createHmac } from "node:crypto";
import { env } from "@/lib/env";
import { AppError } from "@/lib/errors";
import { safeEqual } from "@/lib/crypto";

/**
 * Paystack adapter, from Paystack's public documentation. Tested only against a SIMULATED Paystack server; not yet
 * exercised with a real account. Amounts are whole numbers in the smallest unit.
 */
const base = () => env().PAYSTACK_API_BASE_OVERRIDE || "https://api.paystack.co";
export type Tx = { id: string; status: string; reference: string; amount: number; currency: string; domain: string; paidAt: Date | null; card: Card | null };
/** `code` can charge the card, so it is a secret. Only a card that Paystack calls reusable is ever returned. */
export type Card = { code: string; email: string; brand: string; last4: string; ends: string };

async function call(secret: string, path: string, body?: unknown) {
  const res = await fetch(`${base()}${path}`, { method: body ? "POST" : "GET", headers: { authorization: `Bearer ${secret}`, ...(body ? { "content-type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined, redirect: "error", signal: AbortSignal.timeout(15000) })
    .catch(() => { throw new AppError("PAYSTACK_UNREACHABLE", "Paystack did not answer", 502); });
  const j = (await res.json().catch(() => null)) as { status?: boolean; message?: string; data?: unknown } | null;
  if (res.status === 401) throw new AppError("PAYSTACK_KEY", "Paystack refused the secret key", 409);
  if (res.status === 404) throw new AppError("PAYSTACK_NOT_FOUND", "Paystack does not know this payment", 404);
  if (res.status >= 500 || !j) throw new AppError("PAYSTACK_UNREACHABLE", "Paystack did not answer clearly", 502);
  if (!res.ok || j.status !== true) throw new AppError("PAYSTACK_REJECTED", `Paystack: ${String(j.message ?? res.status).slice(0, 200)}`, 502);
  return j.data;
}
export const checkKey = (secret: string) => call(secret, "/transaction?perPage=1");

export async function initialize(secret: string, i: { email: string; amount: number; currency: string; reference: string; callbackUrl: string; invoiceId: string }) {
  const d = (await call(secret, "/transaction/initialize", { email: i.email, amount: i.amount, currency: i.currency, reference: i.reference, callback_url: i.callbackUrl, metadata: { torch_invoice: i.invoiceId } })) as { authorization_url?: unknown };
  const url = String(d?.authorization_url ?? "");
  if (!url.startsWith("https://")) throw new AppError("PAYSTACK_REJECTED", "Paystack returned no payment page", 502);
  return url;
}
function cardIn(d: Record<string, unknown>): Card | null {
  const a = d.authorization as Record<string, unknown> | undefined, email = String((d.customer as { email?: unknown } | undefined)?.email ?? ""), y = Number(a?.exp_year), m = Number(a?.exp_month);
  if (a?.reusable !== true || a.channel !== "card" || !/^AUTH_[A-Za-z0-9]+$/.test(String(a.authorization_code)) || !/^\d{4}$/.test(String(a.last4)) || !email || !(m >= 1 && m <= 12) || !(y >= 2000 && y < 2100)) return null;
  return { code: String(a.authorization_code), email, brand: String(a.brand ?? a.card_type ?? "card").trim().slice(0, 30), last4: String(a.last4), ends: new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10) };
}
/** Charges a saved card. The answer is not used: what happened is always read again with `verify`. */
export async function charge(secret: string, i: { code: string; email: string; amount: number; currency: string; reference: string; invoiceId: string }) {
  await call(secret, "/transaction/charge_authorization", { authorization_code: i.code, email: i.email, amount: i.amount, currency: i.currency, reference: i.reference, metadata: { torch_invoice: i.invoiceId } });
}
export async function verify(secret: string, reference: string): Promise<Tx> {
  const d = (await call(secret, `/transaction/verify/${encodeURIComponent(reference)}`)) as Record<string, unknown>;
  if (!d || typeof d.amount !== "number" || !Number.isInteger(d.amount) || typeof d.reference !== "string") throw new AppError("PAYSTACK_UNREACHABLE", "Paystack's answer was not understood", 502);
  const at = d.paid_at ? new Date(String(d.paid_at)) : null;
  return { id: String(d.id), status: String(d.status), reference: d.reference, amount: d.amount, currency: String(d.currency), domain: String(d.domain), paidAt: at && !Number.isNaN(+at) ? at : null, card: cardIn(d) };
}
/** Money that really went back. Pending and failed refunds do not count. */
export async function refundedTotal(secret: string, transactionId: string) {
  const d = (await call(secret, `/refund?transaction=${encodeURIComponent(transactionId)}&perPage=100`)) as { amount?: unknown; status?: unknown; transaction?: unknown }[];
  if (!Array.isArray(d)) throw new AppError("PAYSTACK_UNREACHABLE", "Paystack's answer was not understood", 502);
  // The filter is applied again here, so a refund of another payment can never be counted.
  return d.filter((r) => r.status === "processed" && String((r.transaction as { id?: unknown } | null)?.id ?? r.transaction) === transactionId).reduce((n, r) => n + (Number.isInteger(Number(r.amount)) ? Number(r.amount) : 0), 0);
}

const TOLERANCE = 300;
/**
 * `Paystack-Signature: t=<seconds>,v1=<key id>:<hex>` signs "t.body" with the signing secret (whsec_...), HMAC-SHA512.
 * The older `X-Paystack-Signature` signs the body with the secret key and carries no time. It is accepted only when the newer
 * header is absent or no signing secret is saved, because without a time an old message can be sent again (which changes nothing).
 */
export function signatureOk(raw: string, h: { current: string | null; legacy: string | null }, keys: { secret: string; signing: string | null }, now = Date.now()) {
  if (h.current && keys.signing) {
    const parts = h.current.split(",").map((p) => p.trim()), t = parts.find((p) => p.startsWith("t="))?.slice(2) ?? "";
    if (!/^\d{9,12}$/.test(t) || Math.abs(now / 1000 - Number(t)) > TOLERANCE) return false;
    const want = createHmac("sha512", keys.signing).update(`${t}.${raw}`).digest("hex");
    return parts.filter((p) => p.startsWith("v1=")).some((p) => safeEqual(p.slice(p.lastIndexOf(":") + 1).replace(/^v1=/, ""), want));
  }
  return Boolean(h.legacy) && safeEqual(h.legacy!, createHmac("sha512", keys.secret).update(raw).digest("hex"));
}
