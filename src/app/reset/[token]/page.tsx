import { passwordLinkOwner } from "@/domain/signup";
import { NewPassword } from "@/components/account-forms";
import { SupportLine } from "@/components/support-line";

export const dynamic = "force-dynamic";
export const metadata = { title: "New password", robots: { index: false }, referrer: "no-referrer" as const };
export default async function Reset({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params, who = await passwordLinkOwner(token);
  return <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center px-6 py-10">
    {who ? <><h1 className="text-3xl font-semibold tracking-tight">Choose a new password</h1><p className="mb-8 mt-2 break-words text-muted">For {who.email}</p><NewPassword token={token} email={who.email} /></>
      : <><h1 className="text-3xl font-semibold tracking-tight">This link no longer works</h1><p className="mt-2 text-muted">It was already used or is older than 24 hours. Ask for a new one.</p></>}
    <SupportLine />
  </main>;
}
