import { createHmac } from "node:crypto";
import { env } from "./env";
import { safeEqual } from "./crypto";

/**
 * Short-lived, unguessable public URLs for single assets. Needed because Instagram's publishing API
 * fetches media from a public URL. Token = assetId.expiry.HMAC(secret, assetId|expiry).
 */
const key = () => createHmac("sha256", env().SESSION_SECRET).update("signed-media-v1").digest();

export function signMediaToken(assetId: string, ttlSec = 3600, now = Date.now()) {
  const exp = Math.floor(now / 1000) + Math.min(ttlSec, 3600);
  const sig = createHmac("sha256", key()).update(`${assetId}|${exp}`).digest("base64url");
  return `${assetId}.${exp}.${sig}`;
}

export function verifyMediaToken(token: string, now = Date.now()): string | null {
  token = token.replace(/\.jpg$/, "");
  const m = /^([0-9a-f-]{36})\.(\d{10})\.([A-Za-z0-9_-]{43})$/.exec(token);
  if (!m) return null;
  const [, assetId, exp, sig] = m as unknown as [string, string, string, string];
  if (Number(exp) * 1000 < now) return null;
  const expect = createHmac("sha256", key()).update(`${assetId}|${exp}`).digest("base64url");
  return safeEqual(sig, expect) ? assetId : null;
}

export function publicMediaUrl(assetId: string, ttlSec = 3600) {
  return `${env().APP_BASE_URL.replace(/\/$/, "")}/api/media/public/${signMediaToken(assetId, ttlSec)}`;
}
