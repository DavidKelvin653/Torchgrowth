import { cookies, headers } from "next/headers";
import { notFound, permanentRedirect } from "next/navigation";
import { deviceClass } from "@/domain/conversions";
import { assign } from "@/domain/page-tests";
import { consentText, countView, publicPage } from "@/domain/pages";
import { SitePage } from "@/components/site-page";

export const dynamic = "force-dynamic";
export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }) {
  const p = await publicPage((await params).slug);
  return p ? { manifest: null, icons: null, appleWebApp: null, other: { "torch-public": "1" }, title: { absolute: `${p.title} · ${p.brand}` }, description: p.content.description ?? undefined } : { title: "Not found", robots: { index: false } };
}
export default async function PublicPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const p = await publicPage(slug);
  if (!p) notFound();
  if (p.site) permanentRedirect(`/s/${p.site}/${p.path}`);
  await countView(p.id);
  const jar = await cookies();
  const t = await assign(p.id, (id) => jar.get(`tg_x_${id}`)?.value, deviceClass((await headers()).get("user-agent")) === "bot");
  return <main className="grid min-h-dvh"><SitePage title={p.title} brand={p.brand} content={t?.content ?? p.content} test={t ? { id: t.id, arm: t.arm } : null} slug={slug} consent={consentText(p.brand)} /></main>;
}
