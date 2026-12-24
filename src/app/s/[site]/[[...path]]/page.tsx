import { cookies, headers } from "next/headers";
import { notFound } from "next/navigation";
import { env } from "@/lib/env";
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
  const url = `${env().APP_BASE_URL.replace(/\/$/, "")}/s/${r.site}${p.path ? `/${p.path}` : ""}`, title = p.path ? `${p.title} · ${p.name}` : p.name, description = p.content.description ?? undefined;
  return { title: { absolute: title }, description, alternates: { canonical: url }, openGraph: { title, description, url, siteName: p.name, type: "website" } };
}
export default async function PublicSite(props: P) {
  const r = await load(props);
  if (!r?.p) notFound();
  const { p, site } = { p: r.p, site: r.site };
  await countView(p.id);
  const jar = await cookies();
  const t = await assign(p.id, (id) => jar.get(`tg_x_${id}`)?.value, deviceClass((await headers()).get("user-agent")) === "bot");
  return <main className="grid min-h-dvh"><SitePage title={p.title} brand={p.brand} content={t?.content ?? p.content} test={t ? { id: t.id, arm: t.arm } : null} slug={p.slug} consent={consentText(p.brand)}
    site={{ name: p.name, look: p.look, base: `/s/${site}`, menu: p.menu, here: p.path, footer: p.settings.footer, privacyUrl: p.settings.privacyUrl }} /></main>;
}
