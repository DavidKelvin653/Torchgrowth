import { redirect } from "next/navigation";
import { cookies } from "next/headers";
import { SESSION_COOKIE, sessionFromToken } from "@/lib/auth";
import { q1 } from "@/lib/db";
import { SupportLine } from "@/components/support-line";
import { LookGuard } from "@/components/look-guard";
import { LoginForm } from "./login-form";

export const dynamic = "force-dynamic";

export default async function LoginPage() {
  if (await sessionFromToken((await cookies()).get(SESSION_COOKIE)?.value)) redirect("/");
  const owner = await q1<{ n: number }>(`SELECT count(*)::int n FROM users`);
  return (
    <main className="grid min-h-dvh place-items-center p-4" style={{ background: "radial-gradient(80% 60% at 80% 0%, rgba(255,106,39,.22), transparent 60%), #0B0D10" }}>
      <div className="card w-full max-w-[400px] p-6 sm:p-8">
        <div className="mb-6 flex items-center gap-3">
          <img src="/icon.svg" alt="" width={44} height={44} className="rounded-[12px]" />
          <div>
            <h1 className="text-xl font-extrabold">Torch <span className="text-ember">Growth</span></h1>
            <p className="text-sm text-muted">Owner sign in</p>
          </div>
        </div>
        {owner?.n ? (
          <><LookGuard user={null} workspaces={[]} /><LoginForm /><SupportLine /><p className="mt-2 text-sm text-muted"><a className="inline-flex min-h-11 items-center underline underline-offset-2" href="/status">Does Torch work right now?</a></p></>
        ) : (
          <div className="text-sm text-muted">
            <p className="mb-2 font-semibold text-fg">No owner account yet.</p>
            <p>Create it on the server (there is no public sign-up or default password):</p>
            <pre className="mt-2 overflow-x-auto rounded-[10px] bg-elevated p-3 text-xs text-fg">pnpm owner:create --email you@example.com</pre>
          </div>
        )}
      </div>
    </main>
  );
}
