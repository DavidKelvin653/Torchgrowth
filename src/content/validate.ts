import { composePlain, LINKEDIN_COMMENTARY_LIMIT } from "@/providers/linkedin/text";

export const MAX_HASHTAGS = 5;

/** Phrases the app never publishes automatically (unverifiable claims). Brand kit can add more. */
export const DEFAULT_FORBIDDEN = [
  "guarantee", "guaranteed", "risk-free", "risk free", "get rich", "overnight", "100% success", "double your money",
  "passive income guaranteed", "limited spots", "only a few left", "act now", "testimonial", "as seen on",
];

export function normalizeCaption(s: string): string {
  return s
    .replace(/\r\n?/g, "\n")
    .replace(/<[^>]*>/g, "") // strip markup
    .replace(/[\u200B-\u200D\uFEFF]/g, "")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function normalizeHashtags(tags: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const t of tags) {
    const c = t.replace(/^#+/, "").replace(/[^\p{L}\p{N}_]/gu, "");
    if (c.length < 2 || c.length > 40 || seen.has(c.toLowerCase())) continue;
    seen.add(c.toLowerCase());
    out.push(c);
  }
  return out.slice(0, MAX_HASHTAGS);
}

export type CaptionCheck = { ok: boolean; errors: string[]; warnings: string[]; length: number; preview: string };

export function checkCaption(caption: string, hashtags: string[], destinationUrl: string | null, forbidden: string[] = []): CaptionCheck {
  const errors: string[] = [];
  const warnings: string[] = [];
  const preview = composePlain(caption, hashtags, destinationUrl);
  if (!caption.trim()) errors.push("Caption is empty");
  if (preview.length > LINKEDIN_COMMENTARY_LIMIT) errors.push(`Post is ${preview.length} characters; LinkedIn allows ${LINKEDIN_COMMENTARY_LIMIT}`);
  const urls: string[] = caption.match(/https?:\/\/\S+/g) ?? [];
  if (new Set(urls).size !== urls.length) errors.push("The same URL appears more than once");
  if (destinationUrl && urls.length && !urls.includes(destinationUrl)) warnings.push("Caption contains a URL that is not the confirmed destination URL");
  const lower = caption.toLowerCase();
  for (const f of [...DEFAULT_FORBIDDEN, ...forbidden]) if (f && lower.includes(f.toLowerCase())) errors.push(`Contains a restricted claim: "${f}"`);
  if (hashtags.length > MAX_HASHTAGS) errors.push(`Use at most ${MAX_HASHTAGS} hashtags`);
  if (preview.length > 1300) warnings.push("Long post: LinkedIn shows roughly the first 200 characters before 'see more'");
  return { ok: errors.length === 0, errors, warnings, length: preview.length, preview };
}

/** Word-trigram Jaccard similarity used to skip near-identical posts. */
export function similarity(a: string, b: string): number {
  const grams = (s: string) => {
    const w = s.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, " ").split(/\s+/).filter(Boolean);
    const g = new Set<string>();
    for (let i = 0; i + 2 < w.length; i++) g.add(`${w[i]} ${w[i + 1]} ${w[i + 2]}`);
    return g;
  };
  const A = grams(a);
  const B = grams(b);
  if (!A.size || !B.size) return a.trim().toLowerCase() === b.trim().toLowerCase() ? 1 : 0;
  let inter = 0;
  for (const g of A) if (B.has(g)) inter++;
  return inter / (A.size + B.size - inter);
}
