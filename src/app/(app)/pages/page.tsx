import Link from "next/link";
import { requireWs } from "@/lib/page";
import { consentText, getPage, listPages, PAGE_TEMPLATES, submissions } from "@/domain/pages";
import { Badge, Empty, PageHeader, fmtDate } from "@/components/ui";
import { listTests } from "@/domain/page-tests";
import { NewPage, PageEditor } from "./editor";
import { TestPanel } from "./test-panel";

export const metadata = { title: "Pages" };
export default async function Pages({ searchParams }: { searchParams: Promise<{ p?: string }> }) {
  const { ws } = await requireWs();
  const id = (await searchParams).p;
  const sel = id && /^[0-9a-f-]{36}$/.test(id) ? await getPage(ws.id, id).catch(() => null) : null;
  if (sel) {
    const [subs, tests] = await Promise.all([submissions(ws.id, sel.page.id), listTests(ws.id, sel.page.id)]);
    const keys = [...new Set(subs.flatMap((s) => Object.keys(s.answers)))].slice(0, 6);
    return (
      <>
        <PageEditor key={`${sel.page.id}:${sel.page.current_version}:${sel.page.live_version}`} page={{ id: sel.page.id, slug: sel.page.slug, title: sel.page.title, version: sel.page.current_version, live: sel.page.live_version }} content={sel.content} brand={ws.name} consent={consentText(ws.name)} versions={sel.versions.map((v) => ({ version: v.version, note: v.note, at: fmtDate(v.created_at, ws.timezone), by: v.created_by.startsWith("agent:") ? v.created_by.slice(6) : "you" }))} />
        <TestPanel pageId={sel.page.id} live={sel.page.live_version} versions={sel.versions.map((v) => v.version)} tests={tests.map((t) => ({ id: t.id, hypothesis: t.hypothesis, a: t.version_a, b: t.version_b, min: t.min_visitors, va: t.visitors_a, vb: t.visitors_b, sa: t.sent_a, sb: t.sent_b, status: t.status, winner: t.winner, verdict: t.verdict }))} />
        <section className="mt-12"><h2 className="text-xl font-semibold">Answers <span className="text-muted">{subs.length}</span></h2><p className="text-sm text-muted">{sel.page.views} page views</p>
          {subs.length ? <div className="mt-3 overflow-x-auto"><table className="w-full text-left text-sm"><thead className="text-muted"><tr><th className="py-2 pr-4 font-normal">When</th>{keys.map((k) => <th key={k} className="pr-4 font-normal">{k}</th>)}<th className="font-normal">Marketing</th></tr></thead><tbody>{subs.map((s) => <tr key={s.id} className="border-t border-line align-top"><td className="whitespace-nowrap py-2.5 pr-4 text-muted">{fmtDate(s.created_at, ws.timezone)}</td>{keys.map((k) => <td key={k} className="max-w-xs break-words pr-4 pt-2.5">{s.answers[k] ?? ""}</td>)}<td className="pt-2.5">{s.marketing_consent ? "Yes" : "No"}</td></tr>)}</tbody></table></div> : <p className="mt-3 text-muted">No answers yet.</p>}</section>
      </>
    );
  }
  const pages = await listPages(ws.id);
  return (
    <>
      <PageHeader title="Pages" subtitle="Landing pages, products, events, surveys and lead forms. Nothing is public until you publish." />
      <NewPage templates={Object.entries(PAGE_TEMPLATES).map(([k, t]) => ({ id: k, label: t.label }))} />
      {pages.length ? <ul className="mt-8 divide-y divide-line border-y border-line">{pages.map((p) => <li key={p.id}><Link href={`/pages?p=${p.id}`} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-4 hover:text-ember"><span className="min-w-0 flex-1 basis-60"><b className="block truncate font-semibold">{p.title}</b><span className="block truncate text-sm text-muted">/p/{p.slug}</span></span><Badge tone={p.live_version ? "ok" : "muted"}>{p.live_version ? (p.live_version === p.current_version ? "live" : "live, newer draft") : "draft"}</Badge><span className="text-sm text-muted">{p.views} views · {p.submissions} answers</span></Link></li>)}</ul> : <div className="mt-8"><Empty title="No pages yet">Start from a template, or ask Creative in the Arena to draft one.</Empty></div>}
    </>
  );
}
