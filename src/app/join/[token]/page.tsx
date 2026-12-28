import Link from "next/link";
import { current } from "@/domain/privacy";
import { signupOpen } from "@/domain/signup";
import { SignUp } from "@/components/account-forms";
import { SupportLine } from "@/components/support-line";

export const dynamic = "force-dynamic";
export const metadata = { title: "Create your account", robots: { index: false }, referrer: "no-referrer" as const };
export default async function Join({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params, open = await signupOpen(token);
  return <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center px-6 py-10">
    <p className="text-lg font-semibold">Torch <span className="text-ember">Growth</span></p>
    {open ? <><h1 className="mt-6 text-balance text-3xl font-semibold tracking-tight">Orders, invoices and customers, looked after for you</h1><p className="mb-8 mt-2 text-muted">Answer four questions. Torch prepares the rest.</p><SignUp token={token} /><p className="mt-6 text-sm">Already have an account? <Link className="underline" href="/login">Sign in</Link></p></>
      : <><h1 className="mt-6 text-3xl font-semibold tracking-tight">This link no longer works</h1><p className="mt-2 text-muted">It has expired or all its places are taken. Ask the person who sent it for a new one.</p><p className="mt-6"><Link className="underline" href="/login">Sign in</Link></p></>}
    {(await current(null)) && <p className="mt-4 text-sm"><a className="inline-flex min-h-11 items-center underline" href="/privacy" target="_blank">How Torch handles information</a></p>}
    <SupportLine />
  </main>;
}
