import Link from "next/link";
import { PageHeader } from "@/components/ui";
import { requireWs } from "@/lib/page";
import { currentStudio } from "@/domain/studios";
import { flags } from "@/network/network";
import { STUDIOS, areasFor } from "@/lib/studios";

export const metadata = { title: "All pages" };

/** Every page of the studio on one screen, so nothing hides behind a small menu on a phone. */
export default async function More() {
  const { user } = await requireWs(), { studio } = await currentStudio(user.id), net = studio ? await flags() : null;
  return <><PageHeader title={studio ? STUDIOS[studio].name : "All pages"} subtitle="Everything you can open here." />
    <div className="grid gap-x-10 gap-y-8 sm:grid-cols-2 lg:grid-cols-3">{[...areasFor(studio)].sort((a, b) => Number(b.id === "more") - Number(a.id === "more")).map((a) => <section key={a.id} aria-label={a.label}><h2 className="text-lg font-semibold">{a.label}</h2><ul className="mt-1 divide-y divide-line">{a.pages.filter((p) => p.href !== "/more").map((p) => <li key={p.href}><Link href={p.href} className="block min-h-11 py-2.5 hover:text-ember"><span className="block font-medium">{p.label}</span><span className="block text-sm text-muted">{p.hint}</span></Link></li>)}</ul></section>)}</div>{net && (net.members || net.helpers) && <p className="mt-10 border-t border-line pt-4"><Link href="/network" className="block min-h-11 py-2.5 hover:text-ember"><span className="block font-medium">Member network</span><span className="block text-sm text-muted">People who look for work, help or somebody to work with</span></Link></p>}</>;
}
