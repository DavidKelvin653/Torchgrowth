import { notFound } from "next/navigation";
import { consentText, countView, publicPage } from "@/domain/pages";
import { SitePage } from "@/components/site-page";

export const dynamic = "force-dynamic";
export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }) {
  const p = await publicPage((await params).slug);
  return p ? { title: { absolute: `${p.title} · ${p.brand}` }, description: p.content.description ?? undefined } : { title: "Not found", robots: { index: false } };
}
export default async function PublicPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const p = await publicPage(slug);
  if (!p) notFound();
  await countView(p.id);
  return <main className="min-h-dvh bg-[#fff]"><SitePage title={p.title} brand={p.brand} content={p.content} slug={slug} consent={consentText(p.brand)} /></main>;
}
