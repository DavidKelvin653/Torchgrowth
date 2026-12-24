import { cookies, headers } from "next/headers";
import { notFound } from "next/navigation";
import { DOMAIN_HEADER } from "@/lib/domain-routing";
import { siteBase } from "@/domain/domains";
import { deviceClass } from "@/domain/conversions";
import { assign } from "@/domain/page-tests";
import { consentText, countView } from "@/domain/pages";
import { publicSite } from "@/domain/sites";
import { SitePage } from "@/components/site-page";

export const dynamic = "force-dynamic";
type P = { params: Promise<{ site: string; path?: string[] }> };
const load = async ({ params }: P) => { const { site, path = [] } = await params; return path.length > 1 ? null : { site, p: await publicSite(site, path[0] ?? "") }; };

export async function generateMetadata(props: P) {
  const r = await load(props), p = r?.p;
  if (!p) return { title: "Not found", robots: { index: false } };
  const url = `${await siteBase(r.site)}${p.path ? `/${p.path}` : ""}`, title = p.path ? `${p.title} · ${p.name}` : p.name, description = p.content.description ?? undefined;
  // Visitors must not be offered the Torch app, its icon or its offline mode on a customer's website.
  return { manifest: null, icons: null, appleWebApp: null, other: { "torch-public": "1" }, title: { absolute: title }, description, alternates: { canonical: url }, openGraph: { title, description, url, siteName: p.name, type: "website" } };
}
export default async function PublicSite(props: P) {
  const r = await load(props);
  if (!r?.p) notFound();
  const { p, site } = { p: r.p, site: r.site };
  await countView(p.id);
  const jar = await cookies(), h = await headers();
  const t = await assign(p.id, (id) => jar.get(`tg_x_${id}`)?.value, deviceClass(h.get("user-agent")) === "bot");
  return <main className="grid min-h-dvh"><SitePage title={p.title} brand={p.brand} content={t?.content ?? p.content} test={t ? { id: t.id, arm: t.arm } : null} slug={p.slug} consent={consentText(p.brand)}
    site={{ name: p.name, look: p.look, base: h.get(DOMAIN_HEADER) ? "" : `/s/${site}`, menu: p.menu, here: p.path, footer: p.settings.footer, privacyUrl: p.settings.privacyUrl }} /></main>;
}
