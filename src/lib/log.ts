/** Structured logger with secret redaction. Never log OAuth codes, tokens or secrets. */
const SECRET_KEYS = /(token|secret|password|authorization|code|cookie|api[_-]?key|ciphertext)/i;
const BEARER = /Bearer\s+[A-Za-z0-9._~+/=-]+/g;
/** Keys that stand inside a text, such as an address or an error of another service. */
const KEY_IN_TEXT = /\b(?:sk|pk|rk|whsec|xox[abprs]|gh[pousr]|glpat|EAA|AIza|ya29)[-_.A-Za-z0-9]{12,}/g, KEY_IN_URL = /([?&][^=&\s]*(?:token|key|secret|password|signature|code)[^=&\s]*=)[^&\s"']+/gi, USER_IN_URL = /(\w+:\/\/[^\s/:@]+:)[^\s/@]+@/g;

export function redact(value: unknown, depth = 0): unknown {
  if (depth > 5) return "[depth]";
  if (typeof value === "string") return value.replace(BEARER, "Bearer [REDACTED]").replace(KEY_IN_TEXT, "[REDACTED]").replace(KEY_IN_URL, "$1[REDACTED]").replace(USER_IN_URL, "$1[REDACTED]@");
  if (Array.isArray(value)) return value.map((v) => redact(v, depth + 1));
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = SECRET_KEYS.test(k) ? "[REDACTED]" : redact(v, depth + 1);
    }
    return out;
  }
  return value;
}

type Level = "debug" | "info" | "warn" | "error";

export function log(level: Level, msg: string, fields: Record<string, unknown> = {}) {
  if (level === "debug" && process.env.LOG_DEBUG !== "1") return;
  const line = JSON.stringify({ t: new Date().toISOString(), level, msg, ...(redact(fields) as object) });
  if (level === "error" || level === "warn") console.error(line);
  else console.log(line);
}
