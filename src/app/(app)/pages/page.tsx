import Link from "next/link";
import { requireWs } from "@/lib/page";
import { catalogue, consentText, getPage, listPages, PAGE_TEMPLATES, submissions } from "@/domain/pages";
import { Badge, Empty, PageHeader, fmtDate } from "@/components/ui";
import { listTests } from "@/domain/page-tests";
import { q } from "@/lib/db";
import { fingerprint, getSite, hasChanges, listReleases, listSites, SITE_TEMPLATES, siteProblems } from "@/domain/sites";
import { NewPage, PageEditor } from "./editor";
import { listDomains, MAX_DOMAINS, recordFor, siteBase, target } from "@/domain/domains";
import { limits, usage } from "@/domain/hosting";
import { traffic } from "@/domain/site-stats";
import { Hosting } from "./hosting";
import { SiteResults } from "./results";
import { Domains } from "./domains";
import { NewSite, SiteManager } from "./site";
import { TestPanel } from "./test-panel";

export const metadata = { title: "Websites" };
const libraryImages = (workspaceId: string) => q<{ id: string; name: string }>(`SELECT id, COALESCE(original_name, kind) AS name FROM assets WHERE workspace_id=$1 AND deleted_at IS NULL AND validation_status='VALID' AND rights_confirmed AND kind LIKE '%image%' ORDER BY created_at DESC LIMIT 100`, [workspaceId]);
export default async function Pages({ searchParams }: { searchParams: Promise<{ p?: string; s?: string }> }) {
  const { ws, user } = await requireWs();
  const { p: id, s: siteId } = await searchParams;
  const sel = id && /^[0-9a-f-]{36}$/.test(id) ? await getPage(ws.id, id).catch(() => null) : null;
  if (sel) {
    const images = await libraryImages(ws.id), products = await catalogue(ws.id, { description: null, privacyUrl: null, blocks: [{ type: "products", heading: null, productIds: [], button: "Buy" }] });
    const web = sel.page.site_id ? await getSite(ws.id, sel.page.site_id) : null;
    const frame = web ? { name: web.site.name, look: web.site.settings.look, base: `/s/${web.site.slug}`, menu: web.pages.filter((x) => x.in_menu || x.path === "").map((x) => ({ path: x.path, label: x.title })), here: sel.page.path!, logo: web.site.settings.logo, footer: web.site.settings.footer, privacyUrl: web.site.settings.privacyUrl } : null;
    const [subs, tests] = await Promise.all([submissions(ws.id, sel.page.id), listTests(ws.id, sel.page.id)]);
    const keys = [...new Set(subs.flatMap((s) => Object.keys(s.answers)))].slice(0, 6);
    return (
      <>
        <PageEditor products={products} images={images} site={frame} siteId={sel.page.site_id} key={`${sel.page.id}:${sel.page.current_version}:${sel.page.live_version}`} page={{ id: sel.page.id, slug: sel.page.slug, title: sel.page.title, version: sel.page.current_version, live: sel.page.live_version }} content={sel.content} brand={ws.name} consent={consentText(ws.name)} versions={sel.versions.map((v) => ({ version: v.version, note: v.note, at: fmtDate(v.created_at, ws.timezone), by: v.created_by.startsWith("agent:") ? v.created_by.slice(6) : "you" }))} />
        <TestPanel pageId={sel.page.id} live={sel.page.live_version} versions={sel.versions.map((v) => v.version)} tests={tests.map((t) => ({ id: t.id, hypothesis: t.hypothesis, a: t.version_a, b: t.version_b, min: t.min_visitors, va: t.visitors_a, vb: t.visitors_b, sa: t.sent_a, sb: t.sent_b, status: t.status, winner: t.winner, verdict: t.verdict }))} />
        <section className="mt-12"><h2 className="text-xl font-semibold">Answers <span className="text-muted">{subs.length}</span></h2><p className="text-sm text-muted">{sel.page.views} page views</p>
          {subs.length ? <div className="mt-3 overflow-x-auto"><table className="w-full text-left text-sm"><thead className="text-muted"><tr><th className="py-2 pr-4 font-normal">When</th>{keys.map((k) => <th key={k} className="pr-4 font-normal">{k}</th>)}<th className="font-normal">Marketing</th></tr></thead><tbody>{subs.map((s) => <tr key={s.id} className="border-t border-line align-top"><td className="whitespace-nowrap py-2.5 pr-4 text-muted">{fmtDate(s.created_at, ws.timezone)}</td>{keys.map((k) => <td key={k} className="max-w-xs break-words pr-4 pt-2.5">{s.answers[k] ?? ""}</td>)}<td className="pt-2.5">{s.marketing_consent ? "Yes" : "No"}</td></tr>)}</tbody></table></div> : <p className="mt-3 text-muted">No answers yet.</p>}</section>
      </>
    );
  }
  const web = siteId && /^[0-9a-f-]{36}$/.test(siteId) ? await getSite(ws.id, siteId).catch(() => null) : null;
  if (web) {
    const [problems, changed, releases, domains, address, images, results] = await Promise.all([siteProblems(ws.id, web), hasChanges(web), listReleases(web.site.id), listDomains(ws.id, web.site.id), siteBase(web.site.slug), libraryImages(ws.id), traffic(ws.id, web.site.id)]);
    return <><SiteManager images={images} address={address} key={fingerprint(web)} fingerprint={fingerprint(web)} site={{ id: web.site.id, slug: web.site.slug, name: web.site.name, live: web.site.live_release, settings: web.site.settings }} changed={changed} problems={problems}
      pages={web.pages.map((p) => ({ id: p.id, path: p.path, title: p.title, menu: p.in_menu, version: p.current_version, live: p.live_version, views: p.views, answers: p.submissions }))} releases={releases.map((r) => ({ release: r.release, note: r.note, pages: r.pages, at: fmtDate(r.created_at, ws.timezone) }))} />
      {web.site.live_release !== null || results.visits > 0 ? <SiteResults t={results} /> : null}
      <Domains siteId={web.site.id} live={web.site.live_release !== null} max={MAX_DOMAINS} target={target()} domains={domains.map((d) => ({ id: d.id, hostname: d.hostname, status: d.status, primary: d.is_primary, detail: d.detail, record: recordFor(d), checked: d.checked_at ? fmtDate(d.checked_at, ws.timezone) : null, cert: d.cert_expires_at ? { until: fmtDate(d.cert_expires_at, ws.timezone), days: Math.floor((+d.cert_expires_at - Date.now()) / 86400_000) } : null }))} /></>;
  }
  const [pages, sites, max, used] = await Promise.all([listPages(ws.id), listSites(ws.id), limits(ws.id), usage(ws.id)]);
  return (
    <>
      <PageHeader title="Websites and pages" subtitle="Nothing is public until you publish." />
      <h2 className="text-xl font-semibold">Websites</h2>
      <NewSite brand={ws.name} templates={Object.entries(SITE_TEMPLATES).map(([k, t]) => ({ id: k, label: t.label, about: t.about }))} />
      {sites.length > 0 && <ul className="mt-6 divide-y divide-line border-y border-line">{sites.map((s) => <li key={s.id}><Link href={`/pages?s=${s.id}`} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-4 hover:text-ember"><span className="min-w-0 flex-1 basis-60"><b className="block truncate font-semibold">{s.name}</b><span className="block truncate text-sm text-muted">/s/{s.slug}</span></span><Badge tone={s.live_release ? "ok" : "muted"}>{s.live_release ? "live" : "draft"}</Badge><span className="text-sm text-muted">{s.pages} pages · {s.views} views</span></Link></li>)}</ul>}
      <h2 className="mb-3 mt-12 text-xl font-semibold">Single pages</h2>
      <NewPage templates={Object.entries(PAGE_TEMPLATES).map(([k, t]) => ({ id: k, label: t.label }))} />
      {pages.length ? <ul className="mt-8 divide-y divide-line border-y border-line">{pages.map((p) => <li key={p.id}><Link href={`/pages?p=${p.id}`} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-4 hover:text-ember"><span className="min-w-0 flex-1 basis-60"><b className="block truncate font-semibold">{p.title}</b><span className="block truncate text-sm text-muted">/p/{p.slug}</span></span><Badge tone={p.live_version ? "ok" : "muted"}>{p.live_version ? (p.live_version === p.current_version ? "live" : "live, newer draft") : "draft"}</Badge><span className="text-sm text-muted">{p.views} views · {p.submissions} answers</span></Link></li>)}</ul> : <div className="mt-8"><Empty title="No single pages yet">Start from a template, or ask Creative in the Arena to draft one.</Empty></div>}
      <Hosting workspaceId={ws.id} canChange={user.role === "owner"} limits={{ sites: max.sites, storageMb: max.storageMb, bandwidthMb: max.bandwidthMb }} used={used} />
    </>
  );
}
