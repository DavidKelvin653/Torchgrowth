import Link from "next/link";
import { Search } from "lucide-react";
import { requireWs } from "@/lib/page";
import { q } from "@/lib/db";
import { Card, Empty, PageHeader } from "@/components/ui";

export const metadata = { title: "Search" };
type Hit = { kind: string; id: string; title: string; detail: string | null };
const HREF: Record<string, (id: string) => string> = {
  Launch: (id) => `/launches?l=${id}`, Campaign: (id) => `/campaigns/${id}`, Product: () => "/library", Post: (id) => `/posts/${id}`,
  Mission: (id) => `/missions?m=${id}`, Conversation: (id) => `/?c=${id}`, Commercial: (id) => `/commercial?p=${id}`, Experiment: () => "/experiments",
};

export default async function SearchPage({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const { ws } = await requireWs();
  const term = ((await searchParams).q ?? "").trim().slice(0, 100);
  const like = `%${term.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
  const hits = term.length >= 2 ? await q<Hit>(
    `(SELECT 'Launch' kind, id::text, name title, slug detail FROM launches WHERE workspace_id=$1 AND (name ILIKE $2 OR headline ILIKE $2) LIMIT 10)
     UNION ALL (SELECT 'Campaign', id::text, name, goal FROM campaigns WHERE workspace_id=$1 AND (name ILIKE $2 OR goal ILIKE $2) LIMIT 10)
     UNION ALL (SELECT 'Product', id::text, name, approved_description FROM products WHERE workspace_id=$1 AND status='ACTIVE' AND (name ILIKE $2 OR approved_description ILIKE $2) LIMIT 10)
     UNION ALL (SELECT 'Post', p.id::text, left(r.caption, 90), p.status FROM posts p JOIN post_revisions r ON r.id=p.latest_revision_id WHERE p.workspace_id=$1 AND r.caption ILIKE $2 ORDER BY p.created_at DESC LIMIT 10)
     UNION ALL (SELECT 'Mission', id::text, title, status FROM missions WHERE workspace_id=$1 AND (title ILIKE $2 OR objective ILIKE $2) LIMIT 10)
     UNION ALL (SELECT 'Conversation', id::text, COALESCE(title, 'Conversation'), mode FROM conversations WHERE workspace_id=$1 AND title ILIKE $2 LIMIT 10)
     UNION ALL (SELECT 'Commercial', id::text, name, template FROM commercial_projects WHERE workspace_id=$1 AND name ILIKE $2 LIMIT 10)
     UNION ALL (SELECT 'Experiment', id::text, name, hypothesis FROM growth_experiments WHERE workspace_id=$1 AND (name ILIKE $2 OR hypothesis ILIKE $2) LIMIT 10)`,
    [ws.id, like]) : [];
  return (
    <>
      <PageHeader title="Search" subtitle={`Launches, campaigns, products, posts, missions, conversations, commercials and experiments in ${ws.name}.`} />
      <form className="mb-4" role="search">
        <label className="relative block"><span className="sr-only">Search</span>
          <Search size={18} aria-hidden className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-muted" />
          <input name="q" defaultValue={term} autoFocus className="input !min-h-12 !rounded-full !pl-10" placeholder="Type at least 2 characters" maxLength={100} />
        </label>
      </form>
      {term.length < 2 ? null : hits.length ? (
        <Card className="!p-2"><ul className="divide-y divide-line">{hits.map((h) => (
          <li key={`${h.kind}-${h.id}`}><Link href={HREF[h.kind]!(h.id)} className="flex min-h-14 items-center gap-3 rounded-[12px] px-3 py-2 hover:bg-white/[.04]">
            <span className="w-24 shrink-0 text-xs font-semibold uppercase tracking-wide text-ember">{h.kind}</span>
            <span className="min-w-0"><span className="block truncate font-medium">{h.title}</span>{h.detail && <span className="block truncate text-xs text-muted">{h.detail}</span>}</span>
          </Link></li>))}</ul></Card>
      ) : <Card><Empty title="Nothing found">No match for “{term}” in this brand.</Empty></Card>}
    </>
  );
}
