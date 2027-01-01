import { createCipheriv, createECDH, createHmac, createPrivateKey, randomBytes, sign as signWith } from "node:crypto";
import { z } from "zod";
import { decryptSecret, encryptSecret } from "@/lib/crypto";
import { q, q1 } from "@/lib/db";
import { env } from "@/lib/env";
import { AppError } from "@/lib/errors";

/** Web Push (RFC 8030, 8291, 8292): free messages from this server to a phone that asked for them. The push service cannot read them. */
export type Device = { endpoint: string; p256dh: string; auth: string };
const b64 = (b: Buffer) => b.toString("base64url"), un = (s: string) => Buffer.from(s, "base64url"), AAD = "system:push";
/** Only the push services of the browsers. Anything else could be used to make this server call an address of someone's choice. */
const HOSTS = /^(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|web\.push\.apple\.com|[a-z0-9-]+\.push\.apple\.com|[a-z0-9-]+\.notify\.windows\.com)$/;
export const DeviceInput = z.object({ endpoint: z.string().url().max(1000).refine((u) => { const x = new URL(u); return x.protocol === "https:" && !x.port && !x.username && HOSTS.test(x.hostname); }, "This browser's alert service is not known to Torch"), p256dh: z.string().refine((k) => un(k).length === 65 && un(k)[0] === 4, "Bad key"), auth: z.string().refine((k) => un(k).length === 16, "Bad key") }).strict();

type Keys = { public: string; private: string };
/** Made once for this installation. A new pair would silence every phone. */
export async function pushKeys(): Promise<Keys> {
  const read = async () => (await q1<{ value: { public: string; private: string } }>(`SELECT value FROM system_settings WHERE key='push_keys'`))?.value;
  let v = await read();
  if (!v) { const e = createECDH("prime256v1"); e.generateKeys(); await q(`INSERT INTO system_settings(key, value) VALUES ('push_keys', $1) ON CONFLICT (key) DO NOTHING`, [JSON.stringify({ public: b64(e.getPublicKey()), private: encryptSecret(b64(e.getPrivateKey()), AAD).ciphertext })]); v = (await read())!; }
  return { public: v.public, private: decryptSecret(v.private, AAD) };
}

const hmac = (key: Buffer, data: Buffer) => createHmac("sha256", key).update(data).digest();
/** aes128gcm in one record. `fixed` is only for tests. */
export function seal(d: Pick<Device, "p256dh" | "auth">, text: string, fixed?: { salt: Buffer; privateKey: Buffer }): Buffer {
  const to = un(d.p256dh), salt = fixed?.salt ?? randomBytes(16), mine = createECDH("prime256v1"); if (fixed) mine.setPrivateKey(fixed.privateKey); else mine.generateKeys();
  const own = mine.getPublicKey(), secret = hmac(hmac(un(d.auth), mine.computeSecret(to)), Buffer.concat([Buffer.from("WebPush: info\0"), to, own, Buffer.from([1])])), prk = hmac(salt, secret);
  const key = hmac(prk, Buffer.from("Content-Encoding: aes128gcm\0\x01")).subarray(0, 16), nonce = hmac(prk, Buffer.from("Content-Encoding: nonce\0\x01")).subarray(0, 12);
  const c = createCipheriv("aes-128-gcm", key, nonce), size = Buffer.alloc(4); size.writeUInt32BE(4096);
  return Buffer.concat([salt, size, Buffer.from([own.length]), own, c.update(Buffer.concat([Buffer.from(text), Buffer.from([2])])), c.final(), c.getAuthTag()]);
}
export function vapid(endpoint: string, k: Keys, contact: string, now = Date.now()) {
  const part = (o: object) => b64(Buffer.from(JSON.stringify(o))), pub = un(k.public), body = `${part({ typ: "JWT", alg: "ES256" })}.${part({ aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + 12 * 3600, sub: contact })}`;
  const key = createPrivateKey({ format: "jwk", key: { kty: "EC", crv: "P-256", x: b64(pub.subarray(1, 33)), y: b64(pub.subarray(33)), d: k.private } });
  return `vapid t=${body}.${b64(signWith("sha256", Buffer.from(body), { key, dsaEncoding: "ieee-p1363" }))}, k=${k.public}`;
}
export async function pushTo(d: Device, message: { title: string; body: string; url: string } & Record<string, unknown>, call: typeof fetch = fetch, /** After this many seconds the push service gives up on a phone that is off. */ ttl = 86400): Promise<"ok" | "gone" | "failed"> {
  if (!DeviceInput.shape.endpoint.safeParse(d.endpoint).success) return "gone";
  // The contact is this installation's address, never the owner's email: the push service is an outside company.
  const r = await call(d.endpoint, { method: "POST", redirect: "error", signal: AbortSignal.timeout(10_000), headers: { ttl: String(ttl), urgency: "high", "content-type": "application/octet-stream", "content-encoding": "aes128gcm", authorization: vapid(d.endpoint, await pushKeys(), env().APP_BASE_URL) }, body: new Uint8Array(seal(d, JSON.stringify(message))) });
  return r.ok ? "ok" : r.status === 404 || r.status === 410 ? "gone" : "failed";
}
export async function addDevice(userId: string, raw: unknown) {
  const d = DeviceInput.parse(raw); if ((await q1<{ n: number }>(`SELECT count(*)::int n FROM alert_devices WHERE user_id=$1`, [userId]))!.n >= 10) throw new AppError("TOO_MANY", "Ten phones already get alerts", 422);
  await q(`INSERT INTO alert_devices(user_id, endpoint, p256dh, auth) VALUES ($1,$2,$3,$4) ON CONFLICT (endpoint) DO UPDATE SET user_id=$1, p256dh=$3, auth=$4`, [userId, d.endpoint, d.p256dh, d.auth]);
}
