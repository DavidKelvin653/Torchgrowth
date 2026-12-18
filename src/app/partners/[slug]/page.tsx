import { notFound } from "next/navigation";
import { publicProgram } from "@/domain/commerce";
import { ApplyForm } from "./apply";

export const dynamic = "force-dynamic";
export const metadata = { title: "Partner programme" };

export default async function Partners({ params }: { params: Promise<{ slug: string }> }) {
  const p = await publicProgram((await params).slug);
  if (!p) notFound();
  const rate = p.default_kind === "percent" ? `${Number(p.default_rate)}% of each sale` : `${p.currency} ${Number(p.default_rate)} per sale`;
  return (
    <main className="mx-auto flex min-h-dvh max-w-xl flex-col justify-center gap-5 px-5 py-10">
      <p className="text-sm font-semibold uppercase tracking-wide text-ember">{p.brand}</p>
      <h1 className="text-3xl font-bold">Partner programme</h1>
      <p className="text-muted">Earn {rate} you refer, tracked for {p.cookie_days} days after a click on your link or when your code is used. Applications are reviewed by {p.brand}.</p>
      <details className="rounded-[14px] border border-line p-3 text-sm"><summary className="cursor-pointer font-semibold">Programme terms</summary><p className="mt-2 whitespace-pre-wrap text-muted">{p.terms}</p></details>
      <ApplyForm slug={p.slug} />
    </main>
  );
}
