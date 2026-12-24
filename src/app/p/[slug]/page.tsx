import { cookies, headers } from "next/headers";
import { notFound, permanentRedirect } from "next/navigation";
import { deviceClass } from "@/domain/conversions";
import { assign } from "@/domain/page-tests";
import { catalogue, consentText, publicPage } from "@/domain/pages";
import { mayServe } from "@/domain/hosting";
import { recordVisit, sourceOf } from "@/domain/site-stats";
import { SitePage } from "@/components/site-page";

export const dynamic = "force-dynamic";
export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }) {
  const p = await publicPage((await params).slug);
  return p ? { manifest: null, icons: null, appleWebApp: null, other: { "torch-public": "1" }, title: { absolute: p.content.seo?.title ?? `${p.title} · ${p.brand}` }, ...(p.content.seo?.hidden ? { robots: { index: false } } : {}), description: p.content.description ?? undefined } : { title: "Not found", robots: { index: false } };
}
export default async function PublicPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { slug } = await params;
  const p = await publicPage(slug);
  if (!p) notFound();
  if (p.site) permanentRedirect(`/s/${p.site}/${p.path}`);
  if (!(await mayServe(p.workspace_id, "page"))) return <main className="grid min-h-dvh place-items-center bg-[#fff] p-6 text-center text-[#17181b]"><p>This page is temporarily unavailable. Please try again later.</p></main>;
  const jar = await cookies(), h = await headers(), utm = (await searchParams).utm_source;
  await recordVisit({ id: p.id, workspaceId: p.workspace_id }, { source: sourceOf(h.get("referer"), typeof utm === "string" ? utm : null, h.get("host")), device: deviceClass(h.get("user-agent")) });
  const t = await assign(p.id, (id) => jar.get(`tg_x_${id}`)?.value, deviceClass(h.get("user-agent")) === "bot");
  const content = t?.content ?? p.content;
  return <main className="grid min-h-dvh"><SitePage products={await catalogue(p.workspace_id, content)} title={p.title} brand={p.brand} content={content} test={t ? { id: t.id, arm: t.arm } : null} slug={slug} consent={consentText(p.brand)} /></main>;
}
