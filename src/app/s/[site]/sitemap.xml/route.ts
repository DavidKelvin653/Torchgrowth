import { env } from "@/lib/env";
import { sitemap } from "@/domain/sites";

export const dynamic = "force-dynamic";
export async function GET(_req: Request, ctx: { params: Promise<{ site: string }> }) {
  const { site } = await ctx.params;
  const m = await sitemap(site);
  if (!m) return new Response("Not found", { status: 404 });
  const base = `${env().APP_BASE_URL.replace(/\/$/, "")}/s/${encodeURIComponent(site)}`;
  // Paths contain only lowercase letters, digits and dashes, so nothing needs escaping.
  const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${m.paths.map((p) => `  <url><loc>${base}${p ? `/${p}` : ""}</loc><lastmod>${m.at.toISOString().slice(0, 10)}</lastmod></url>`).join("\n")}\n</urlset>\n`;
  return new Response(xml, { headers: { "Content-Type": "application/xml; charset=utf-8", "Cache-Control": "public, max-age=3600" } });
}
