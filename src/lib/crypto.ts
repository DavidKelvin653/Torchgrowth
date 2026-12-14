import { createCipheriv, createDecipheriv, createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { env } from "./env";

/**
 * Authenticated encryption for OAuth tokens: AES-256-GCM with a random 96-bit nonce per
 * message and a versioned key ring. Format: v<keyVersion>.<nonce b64url>.<tag b64url>.<ciphertext b64url>
 * Keys live in environment/secrets manager, never in the database.
 */
function keyFor(version: number): Buffer {
  const e = env();
  const raw = version === e.TOKEN_KEY_VERSION ? e.TOKEN_ENCRYPTION_KEY : process.env[`TOKEN_ENCRYPTION_KEY_V${version}`];
  if (!raw) throw new Error(`Encryption key version ${version} is not configured`);
  const key = Buffer.from(raw, "base64");
  if (key.length !== 32) throw new Error("TOKEN_ENCRYPTION_KEY must be 32 bytes encoded as base64");
  return key;
}

export function encryptSecret(plaintext: string, aad: string): { ciphertext: string; keyVersion: number } {
  const version = env().TOKEN_KEY_VERSION;
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", keyFor(version), nonce);
  cipher.setAAD(Buffer.from(aad));
  const ct = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    ciphertext: `v${version}.${nonce.toString("base64url")}.${tag.toString("base64url")}.${ct.toString("base64url")}`,
    keyVersion: version,
  };
}

export function decryptSecret(ciphertext: string, aad: string): string {
  const [v, n, t, c] = ciphertext.split(".");
  if (!v || !n || !t || !c || !v.startsWith("v")) throw new Error("Malformed ciphertext");
  const decipher = createDecipheriv("aes-256-gcm", keyFor(Number(v.slice(1))), Buffer.from(n, "base64url"));
  decipher.setAAD(Buffer.from(aad));
  decipher.setAuthTag(Buffer.from(t, "base64url"));
  return Buffer.concat([decipher.update(Buffer.from(c, "base64url")), decipher.final()]).toString("utf8");
}

export function sha256Hex(input: string | Buffer): string {
  return createHash("sha256").update(input).digest("hex");
}

export function randomToken(bytes = 32): string {
  return randomBytes(bytes).toString("base64url");
}

export function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}
