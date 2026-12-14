import { AppError } from "./errors";

/** Accepts only public https URLs. The server never fetches them (no SSRF surface). */
export function validatePurchaseUrl(raw: string): string {
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    throw new AppError("BAD_URL", "Enter a full https:// link", 422);
  }
  if (u.protocol !== "https:") throw new AppError("BAD_URL", "Purchase links must use https://", 422);
  if (u.username || u.password) throw new AppError("BAD_URL", "Links must not contain credentials", 422);
  const h = u.hostname;
  if (h === "localhost" || /^[\d.]+$/.test(h) || h.includes(":") || !h.includes(".") || /\.(local|internal|lan)$/.test(h))
    throw new AppError("BAD_URL", "Use a public website address", 422);
  if (u.toString().length > 500) throw new AppError("BAD_URL", "Link is too long", 422);
  return u.toString();
}
