/**
 * LinkedIn "little text format" used by the REST Posts API commentary field.
 * Reserved characters must be backslash-escaped or text after them can be dropped.
 * Hashtags use the documented template {hashtag|\#|tag}.
 * NOTE: verify against current LinkedIn docs before first live post (see docs/linkedin-integration.md).
 */
const RESERVED = /[\\|{}@[\]()<>#*_~]/g;

export function escapeLittleText(s: string): string {
  return s.replace(RESERVED, (ch) => `\\${ch}`);
}

export function hashtagTemplate(tag: string): string {
  const clean = tag.replace(/^#/, "").replace(/[^\p{L}\p{N}_]/gu, "");
  return clean ? `{hashtag|\\#|${clean}}` : "";
}

export const LINKEDIN_COMMENTARY_LIMIT = 3000;

/** Builds the plain-text body the owner previews (no escaping). */
export function composePlain(caption: string, hashtags: string[], destinationUrl: string | null): string {
  const parts = [caption.trim()];
  if (destinationUrl && !caption.includes(destinationUrl)) parts.push(destinationUrl);
  const tags = hashtags.map((t) => "#" + t.replace(/^#/, "").replace(/[^\p{L}\p{N}_]/gu, "")).filter((t) => t.length > 1);
  if (tags.length) parts.push(tags.join(" "));
  return parts.join("\n\n");
}

/** Builds provider commentary: escaped caption + URL + hashtag templates. */
export function composeCommentary(caption: string, hashtags: string[], destinationUrl: string | null): string {
  const parts = [escapeLittleText(caption.trim())];
  if (destinationUrl && !caption.includes(destinationUrl)) parts.push(escapeLittleText(destinationUrl));
  const tags = hashtags.map(hashtagTemplate).filter(Boolean);
  if (tags.length) parts.push(tags.join(" "));
  return parts.join("\n\n");
}
