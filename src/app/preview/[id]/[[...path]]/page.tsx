import { notFound } from "next/navigation";
import { requireWs } from "@/lib/page";
import { isUuid } from "@/lib/workspace";
import { catalogue, consentText } from "@/domain/pages";
import { previewSite } from "@/domain/sites";
import { SitePage } from "@/components/site-page";

export const dynamic = "force-dynamic";
export const metadata = { title: "Preview", robots: { index: false } };
/** The draft website with working links, for signed-in people of the brand. Views are not counted and forms do not send. */
export default async function Preview({ params }: { params: Promise<{ id: string; path?: string[] }> }) {
  const { ws } = await requireWs();
  const { id, path = [] } = await params;
  const p = isUuid(id) && path.length < 2 ? await previewSite(ws.id, id, path[0] ?? "") : null;
  if (!p) notFound();
  return <main className="grid min-h-dvh grid-rows-[auto_1fr]"><p className="sticky top-0 z-10 bg-[#17181b] px-4 py-2 text-center text-sm text-[#fff]">Draft preview. Only your team can see this. <a className="underline" href={`/pages?s=${id}`}>Back to editing</a></p>
    <SitePage products={await catalogue(ws.id, p.content)} title={p.title} brand={ws.name} content={p.content} slug={null} consent={consentText(ws.name)} images="private" site={{ name: p.name, look: p.look, base: `/preview/${id}`, menu: p.menu, here: p.path, logo: p.settings.logo, footer: p.settings.footer, privacyUrl: p.settings.privacyUrl }} /></main>;
}
