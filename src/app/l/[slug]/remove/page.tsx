import { RemoveButton } from "./remove";

export const dynamic = "force-dynamic";
export const metadata = { title: "Remove me", robots: { index: false } };

export default async function RemovePage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<{ t?: string }> }) {
  const { slug } = await params;
  const { t } = await searchParams;
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-4 px-5">
      <h1 className="text-2xl font-bold">Remove me from this waiting list</h1>
      <p className="text-muted">Your e-mail address and sign-up details are deleted immediately.</p>
      {t ? <RemoveButton slug={slug} token={t} /> : <p className="text-bad">This link is incomplete. Use the full link you received when you joined.</p>}
    </main>
  );
}
