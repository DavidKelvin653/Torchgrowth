/**
 * Platform registry. Content rules per platform, plus what each integration requires. Only platforms
 * with `implemented: true` can be connected; the rest are listed truthfully as planned, with the
 * access a real integration needs (no buttons, no fake connections).
 */
export type PlatformSpec = {
  id: string; name: string; implemented: boolean; textLimit: number; maxHashtags: number;
  media: ("text" | "image" | "video" | "document")[];
  access: string; // what the owner/app needs before the integration can work
};

export const PLATFORMS: PlatformSpec[] = [
  { id: "linkedin", name: "LinkedIn (personal profile)", implemented: true, textLimit: 3000, maxHashtags: 5, media: ["text", "image", "video", "document"], access: "LinkedIn developer app with Share on LinkedIn + Sign In with OpenID Connect; analytics needs Member Post Analytics access" },
  { id: "linkedin_page", name: "LinkedIn Company Page", implemented: false, textLimit: 3000, maxHashtags: 5, media: ["text", "image", "video", "document"], access: "LinkedIn Community Management API approval (w_organization_social)" },
  { id: "facebook", name: "Facebook Page", implemented: true, textLimit: 63206, maxHashtags: 10, media: ["text", "image", "video"], access: "Meta app with Facebook Login; permissions pages_show_list, pages_manage_posts, pages_read_engagement, read_insights approved in App Review (and business verification for other people's Pages); public HTTPS app URL for images/videos" },
  { id: "instagram", name: "Instagram (professional account)", implemented: true, textLimit: 2200, maxHashtags: 30, media: ["image", "video"], access: "Meta app with Instagram API (Instagram Login), permissions instagram_business_basic, instagram_business_content_publish, instagram_business_manage_insights and instagram_business_manage_comments approved in App Review, plus a public HTTPS app URL" },
  { id: "threads", name: "Threads", implemented: false, textLimit: 500, maxHashtags: 1, media: ["text", "image", "video"], access: "Threads API app (threads_content_publish) with Meta review" },
  { id: "x", name: "X (Twitter)", implemented: false, textLimit: 280, maxHashtags: 3, media: ["text", "image", "video"], access: "X API project; posting volume depends on the paid API tier the owner buys" },
  { id: "youtube", name: "YouTube (Shorts + videos)", implemented: true, textLimit: 5000, maxHashtags: 15, media: ["video"], access: "Google Cloud project with YouTube Data API v3 + YouTube Analytics API enabled, OAuth client, OAuth consent verification, and a passed API compliance audit for public uploads" },
  { id: "tiktok", name: "TikTok", implemented: true, textLimit: 2200, maxHashtags: 10, media: ["video"], access: "TikTok developer app with Login Kit and Content Posting API (Direct Post and/or Upload); scopes user.info.basic, video.publish, video.upload, video.list. Until the app passes TikTok's audit, direct posts are private and limited to 5 users/day; TikTok does not approve internal-only upload tools, so manual export is provided." },
];

export function platform(id: string) {
  const p = PLATFORMS.find((x) => x.id === id);
  if (!p) throw new Error(`Unknown platform ${id}`);
  return p;
}

/** Platform-specific validation of a composed post (used before adding new adapters' send paths). */
export function checkForPlatform(id: string, text: string, hashtags: string[], mediaKind: "text" | "image" | "video" | "document") {
  const p = platform(id);
  const errors: string[] = [];
  if ([...text].length > p.textLimit) errors.push(`${p.name}: text is ${[...text].length} characters (limit ${p.textLimit})`);
  if (hashtags.length > p.maxHashtags) errors.push(`${p.name}: at most ${p.maxHashtags} hashtags`);
  if (!p.media.includes(mediaKind)) errors.push(`${p.name} does not accept ${mediaKind} posts`);
  return { ok: errors.length === 0, errors };
}
