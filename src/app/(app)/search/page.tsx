import Link from "next/link";
import { Search } from "lucide-react";
import { requireWs } from "@/lib/page";
import { globalSearch } from "@/domain/search";
import { Card, Empty, PageHeader } from "@/components/ui";

export const metadata = { title: "Search" };

export default async function SearchPage({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const { ws } = await requireWs();
  const term = ((await searchParams).q ?? "").trim().slice(0, 100);
  const hits = await globalSearch(ws.id, term);
  return (
    <>
      <PageHeader title="Search" subtitle={`Everything in ${ws.name}. Press Ctrl K anywhere for quick search.`} />
      <form className="mb-4" role="search">
        <label className="relative block"><span className="sr-only">Search</span>
          <Search size={18} aria-hidden className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-muted" />
          <input name="q" defaultValue={term} autoFocus className="input !min-h-12 !rounded-full !pl-10" placeholder="Type at least 2 characters" maxLength={100} />
        </label>
      </form>
      {term.length < 2 ? null : hits.length ? (
        <Card className="!p-2"><ul className="divide-y divide-line">{hits.map((h) => (
          <li key={`${h.kind}-${h.id}`}><Link href={h.href} className="flex min-h-14 items-center gap-3 rounded-[12px] px-3 py-2 hover:bg-white/[.04]">
            <span className="w-24 shrink-0 text-xs font-semibold uppercase tracking-wide text-ember">{h.kind}</span>
            <span className="min-w-0"><span className="block truncate font-medium">{h.title}</span>{h.detail && <span className="block truncate text-xs text-muted">{h.detail}</span>}</span>
          </Link></li>))}</ul></Card>
      ) : <Card><Empty title="Nothing found">No match for “{term}” in this brand.</Empty></Card>}
    </>
  );
}
