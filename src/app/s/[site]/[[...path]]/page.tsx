import { cookies, headers } from "next/headers";
import { notFound } from "next/navigation";
import { SITE_HEADER } from "@/lib/domain-routing";
import { siteBase } from "@/domain/domains";
import { deviceClass } from "@/domain/conversions";
import { assign } from "@/domain/page-tests";
import { catalogue, consentText } from "@/domain/pages";
import { mayServe } from "@/domain/hosting";
import { recordVisit, sourceOf } from "@/domain/site-stats";
import { publicSite } from "@/domain/sites";
import { SitePage } from "@/components/site-page";

export const dynamic = "force-dynamic";
type P = { params: Promise<{ site: string; path?: string[] }>; searchParams: Promise<Record<string, string | string[] | undefined>> };
const load = async ({ params }: P) => { const { site, path = [] } = await params; return path.length > 1 ? null : { site, p: await publicSite(site, path[0] ?? "") }; };

export async function generateMetadata(props: P) {
  const r = await load(props), p = r?.p;
  // Nothing of Torch on a customer's website: not its name, app, icon or offline mode.
  const plain = { manifest: null, icons: null, appleWebApp: null, other: { "torch-public": "1" } };
  if (!p) return { ...plain, title: { absolute: "Page not found" }, description: null, robots: { index: false } };
  const url = `${await siteBase(r.site)}${p.path ? `/${p.path}` : ""}`, seo = p.content.seo, title = seo?.title ?? (p.path ? `${p.title} · ${p.name}` : p.name), description = p.content.description ?? null;
  return { ...plain, title: { absolute: title }, description, robots: seo?.hidden ? { index: false } : undefined, alternates: { canonical: url }, openGraph: { ...(seo?.image ? { images: [new URL(`/api/public/image/${seo.image}`, url).href] } : {}), title, description: description ?? undefined, url, siteName: p.name, type: "website" } };
}
export default async function PublicSite(props: P) {
  const r = await load(props);
  if (!r?.p) notFound();
  const { p, site } = { p: r.p, site: r.site };
  if (!(await mayServe(p.workspaceId, "page"))) return <main className="grid min-h-dvh place-items-center bg-[#fff] p-6 text-center text-[#17181b]"><p>This website is temporarily unavailable. Please try again later.</p></main>;
  const jar = await cookies(), h = await headers(), utm = (await props.searchParams).utm_source;
  await recordVisit(p, { source: sourceOf(h.get("referer"), typeof utm === "string" ? utm : null, h.get("host")), device: deviceClass(h.get("user-agent")) });
  const t = await assign(p.id, (id) => jar.get(`tg_x_${id}`)?.value, deviceClass(h.get("user-agent")) === "bot");
  const content = t?.content ?? p.content;
  return <main className="grid min-h-dvh"><SitePage products={await catalogue(p.workspaceId, content)} title={p.title} brand={p.brand} content={content} test={t ? { id: t.id, arm: t.arm } : null} slug={p.slug} consent={consentText(p.brand)}
    site={{ name: p.name, look: p.look, base: h.get(SITE_HEADER) ? "" : `/s/${site}`, menu: p.menu, here: p.path, logo: p.settings.logo, footer: p.settings.footer, privacyUrl: p.settings.privacyUrl }} /></main>;
}
