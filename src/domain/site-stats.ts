import { q, q1 } from "@/lib/db";
import { addBytes, PAGE_BYTES } from "./hosting";

/** Visits are counted per day. A "visit" is one page view by something that does not identify itself as a robot. */
export type Source = "direct" | "search" | "social" | "whatsapp" | "email" | "site" | "other";
export const SOURCE_LABEL: Record<Source, string> = { direct: "Typed or unknown", search: "Search", social: "Social media", whatsapp: "WhatsApp", email: "Email", site: "Within the website", other: "Other websites" };
/** Reads the referring site's name or a utm_source tag, keeps only its group, and forgets the rest. */
export function sourceOf(referrer: string | null, utm: string | null, host: string | null): Source {
  let h = "";
  try { h = referrer ? new URL(referrer).hostname.toLowerCase() : ""; } catch { /* not an address */ }
  if (h && host && h === host.replace(/:\d+$/, "").toLowerCase()) return "site";
  const x = (utm ?? "").toLowerCase().slice(0, 40) || h;
  if (!x) return "direct";
  if (/whatsapp|(^|\.)wa\.me$/.test(x)) return "whatsapp";
  if (/newsletter|e-?mail|(^|\.)mail\.|outlook/.test(x)) return "email";
  if (/facebook|fb\.|instagram|tiktok|linkedin|lnkd|twitter|(^|\.)t\.co$|(^|\.)x\.com$|youtube|youtu\.be|threads|pinterest/.test(x)) return "social";
  if (/google|bing|duckduckgo|yahoo|ecosia|yandex/.test(x)) return "search";
  return "other";
}
export async function recordVisit(p: { id: string; workspaceId: string }, v: { source: Source; device: string }) {
  if (v.device === "bot") { await addBytes(p.workspaceId, PAGE_BYTES); return; } // robots cost bandwidth but are not visitors
  const device = ["mobile", "desktop", "tablet"].includes(v.device) ? v.device : "other";
  await Promise.all([
    q(`UPDATE site_pages SET views=views+1 WHERE id=$1`, [p.id]),
    q(`INSERT INTO page_traffic(page_id, day, source, device, views) VALUES ($1, (now() AT TIME ZONE 'UTC')::date, $2, $3, 1) ON CONFLICT (page_id, day, source, device) DO UPDATE SET views=page_traffic.views+1`, [p.id, v.source, device]),
    addBytes(p.workspaceId, PAGE_BYTES, 1),
  ]);
}

/** One website, or every page of the brand when siteId is null. */
export async function traffic(workspaceId: string, siteId: string | null, days = 30) {
  const own = `p.workspace_id=$1 AND ($2::uuid IS NULL OR p.site_id=$2)`, since = `(now() AT TIME ZONE 'UTC')::date - ($3::int - 1)`;
  const [daily, sources, devices, pages, buyers] = await Promise.all([
    q<{ day: string; views: number }>(`SELECT to_char(d.day,'YYYY-MM-DD') AS day, COALESCE((SELECT sum(t.views) FROM page_traffic t JOIN site_pages p ON p.id=t.page_id WHERE ${own} AND t.day=d.day::date),0)::int views FROM generate_series(${since}, (now() AT TIME ZONE 'UTC')::date, interval '1 day') d(day) ORDER BY 1`, [workspaceId, siteId, days]),
    q<{ source: Source; views: number }>(`SELECT t.source, sum(t.views)::int views FROM page_traffic t JOIN site_pages p ON p.id=t.page_id WHERE ${own} AND t.day >= ${since} GROUP BY 1 ORDER BY 2 DESC`, [workspaceId, siteId, days]),
    q<{ device: string; views: number }>(`SELECT t.device, sum(t.views)::int views FROM page_traffic t JOIN site_pages p ON p.id=t.page_id WHERE ${own} AND t.day >= ${since} GROUP BY 1 ORDER BY 2 DESC`, [workspaceId, siteId, days]),
    q<{ id: string; title: string; views: number; answers: number }>(`SELECT p.id, p.title, COALESCE((SELECT sum(t.views) FROM page_traffic t WHERE t.page_id=p.id AND t.day >= ${since}),0)::int views, (SELECT count(*)::int FROM site_submissions x WHERE x.page_id=p.id AND x.created_at >= ${since}) answers FROM site_pages p WHERE ${own} AND p.removed_at IS NULL ORDER BY views DESC, p.title LIMIT 50`, [workspaceId, siteId, days]),
    // Revenue attribution: paid orders by people who answered a form here first. It shows the order of events, not the cause.
    q<{ currency: string; people: number; orders: number; total: number }>(`SELECT o.currency, count(DISTINCT o.contact_id)::int people, count(*)::int orders, sum(o.total)::float8 total FROM commerce_orders o WHERE o.workspace_id=$1 AND o.status='paid' AND o.occurred_at >= ${since} AND EXISTS (SELECT 1 FROM site_submissions x JOIN site_pages p ON p.id=x.page_id WHERE ${own} AND x.contact_id=o.contact_id AND x.created_at <= o.occurred_at) GROUP BY 1 ORDER BY 3 DESC`, [workspaceId, siteId, days]),
  ]);
  const visits = daily.reduce((n, d) => n + d.views, 0), answers = pages.reduce((n, p) => n + p.answers, 0);
  return { days, visits, answers, rate: visits ? answers / visits : null, daily, sources, devices, pages, buyers };
}
export const publicPages = async (workspaceId: string) => (await q1<{ n: number }>(`SELECT count(*)::int n FROM site_pages WHERE workspace_id=$1 AND live_version IS NOT NULL`, [workspaceId]))!.n;
