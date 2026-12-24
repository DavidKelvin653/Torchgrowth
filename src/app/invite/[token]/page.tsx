import Link from "next/link";
import { cookies } from "next/headers";
import { SESSION_COOKIE, sessionFromToken } from "@/lib/auth";
import { findInvite } from "@/domain/team";
import { ROLE_INFO } from "@/lib/roles";
import { JoinExisting, JoinNew } from "./join";

export const dynamic = "force-dynamic";
export const metadata = { title: "Join the team", robots: { index: false }, referrer: "no-referrer" as const };
export default async function InvitePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const i = await findInvite(token);
  const user = await sessionFromToken((await cookies()).get(SESSION_COOKIE)?.value);
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center px-6 py-10">
      {!i ? <><h1 className="text-3xl font-semibold tracking-tight">This invitation no longer works</h1><p className="mt-2 text-muted">It has expired or was already used. Ask for a new link.</p></> : <>
        <h1 className="text-balance text-3xl font-semibold tracking-tight">Join {i.brand} on Torch Growth</h1>
        <p className="mt-2 text-muted">You are invited as {ROLE_INFO[i.role].label.toLowerCase()} with {i.email}. {ROLE_INFO[i.role].does}</p>
        <div className="mt-6">{user ? user.email === i.email ? <JoinExisting token={token} csrf={user.csrfToken} /> : <p>You are signed in as {user.email}. Sign out, then open this link again.</p>
          : i.has_account ? <p>You already have an account. <Link href="/login" className="text-ember">Sign in</Link>, then open this link again.</p> : <JoinNew token={token} email={i.email} />}</div></>}
    </main>
  );
}
