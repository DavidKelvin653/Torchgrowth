import { afterEach, describe, expect, it } from "vitest";
import { decryptSecret, encryptSecret } from "@/lib/crypto";
import { env, resetEnvCache } from "@/lib/env";
import { redact } from "@/lib/log";
import { getProvider } from "@/providers/registry";
import { assetPath } from "@/media/storage";

const saved = { ...process.env };
afterEach(() => {
  process.env = { ...saved };
  resetEnvCache();
});

describe("token encryption (T21)", () => {
  it("round-trips with AAD binding and detects tampering", () => {
    const { ciphertext } = encryptSecret("secret-token", "conn:1");
    expect(ciphertext).not.toContain("secret-token");
    expect(decryptSecret(ciphertext, "conn:1")).toBe("secret-token");
    expect(() => decryptSecret(ciphertext, "conn:2")).toThrow();
    const parts = ciphertext.split(".");
    parts[3] = Buffer.from("tampered").toString("base64url");
    expect(() => decryptSecret(parts.join("."), "conn:1")).toThrow();
  });
  it("uses a fresh nonce for every encryption", () => {
    expect(encryptSecret("x", "a").ciphertext).not.toBe(encryptSecret("x", "a").ciphertext);
  });
  it("decrypts with a previous key version during rotation", () => {
    const old = encryptSecret("tok", "c").ciphertext;
    process.env.TOKEN_ENCRYPTION_KEY_V1 = process.env.TOKEN_ENCRYPTION_KEY;
    process.env.TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 9).toString("base64");
    process.env.TOKEN_KEY_VERSION = "2";
    resetEnvCache();
    expect(decryptSecret(old, "c")).toBe("tok");
    expect(encryptSecret("tok", "c").ciphertext.startsWith("v2.")).toBe(true);
  });
});

describe("log redaction (T21)", () => {
  it("redacts secret-like keys and bearer tokens", () => {
    const r = redact({ access_token: "abc", nested: { clientSecret: "s", ok: "fine" }, header: "Bearer eyJhbGciOi.x.y", code: "oauthcode" }) as Record<string, unknown>;
    expect(JSON.stringify(r)).not.toMatch(/abc|eyJhbGciOi|oauthcode|"s"/);
    expect((r.nested as Record<string, unknown>).ok).toBe("fine");
  });
});

describe("production configuration hardening (T19, T21)", () => {
  const prod = () => {
    (process.env as Record<string, string>).NODE_ENV = "production";
    process.env.APP_BASE_URL = "https://torch.example.com";
    process.env.SESSION_SECRET = "x".repeat(64);
    process.env.ALLOW_MOCK_PROVIDER = "false";
    process.env.LINKEDIN_REDIRECT_URI = "https://torch.example.com/api/connections/linkedin/callback";
    resetEnvCache();
  };
  it("accepts a secure production config", () => {
    prod();
    expect(env().NODE_ENV).toBe("production");
  });
  it("refuses the mock provider in production", () => {
    prod();
    process.env.ALLOW_MOCK_PROVIDER = "true";
    resetEnvCache();
    expect(() => env()).toThrow(/ALLOW_MOCK_PROVIDER/);
  });
  it("refuses http base URL and weak session secret in production", () => {
    prod();
    process.env.APP_BASE_URL = "http://torch.example.com";
    resetEnvCache();
    expect(() => env()).toThrow(/https/);
    prod();
    process.env.SESSION_SECRET = "short-but-32-characters-long-xxxx";
    resetEnvCache();
    expect(() => env()).toThrow(/SESSION_SECRET/);
  });
  it("mock provider is unavailable when not allowed", () => {
    process.env.ALLOW_MOCK_PROVIDER = "false";
    resetEnvCache();
    expect(() => getProvider("mock")).toThrow(/disabled/);
  });
});

describe("asset path traversal (T14)", () => {
  it("rejects anything but generated storage keys", () => {
    expect(() => assetPath("../../etc/passwd")).toThrow();
    expect(() => assetPath("ab/../../x.png")).toThrow();
    expect(assetPath("ab/0b7f0e9c-1234-4abc-8def-0123456789ab.png")).toMatch(/0b7f0e9c/);
  });
});
