import { siteBase } from "@/domain/domains";
import { sitemap } from "@/domain/sites";

export const dynamic = "force-dynamic";
export async function GET(_req: Request, ctx: { params: Promise<{ site: string }> }) {
  const { site } = await ctx.params;
  if (!(await sitemap(site))) return new Response("Not found", { status: 404 });
  return new Response(`User-agent: *\nAllow: /\nSitemap: ${await siteBase(site)}/sitemap.xml\n`, { headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "public, max-age=3600" } });
}
