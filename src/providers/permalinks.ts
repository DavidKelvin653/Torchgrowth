/** Allowed permalink hosts per platform for owner-entered links (reconciliation, manual publishing). */
const HOSTS: Record<string, RegExp> = {
  linkedin: /(^|\.)linkedin\.com$/,
  youtube: /(^|\.)(youtube\.com|youtu\.be)$/,
  instagram: /(^|\.)instagram\.com$/,
  facebook: /(^|\.)(facebook\.com|fb\.watch)$/,
  tiktok: /(^|\.)tiktok\.com$/,
  mock: /^.+$/,
};
export const PLATFORM_NAME: Record<string, string> = { linkedin: "LinkedIn", youtube: "YouTube", instagram: "Instagram", facebook: "Facebook", tiktok: "TikTok", mock: "the mock platform" };

export function checkPermalink(provider: string, raw: string): string {
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    throw Object.assign(new Error("Enter a valid link"), { code: "BAD_PERMALINK" });
  }
  const host = HOSTS[provider];
  if (u.protocol !== "https:" || !host || !host.test(u.hostname)) throw Object.assign(new Error(`The link must be an https ${PLATFORM_NAME[provider] ?? provider} URL`), { code: "BAD_PERMALINK" });
  return u.toString();
}
