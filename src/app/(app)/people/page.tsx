import { requireWs } from "@/lib/page";
import { listTeam, openInvites } from "@/domain/team";
import { ROLE_INFO, ROLES } from "@/lib/roles";
import { OpButton } from "@/components/op-button";
import { PageHeader, fmtDate } from "@/components/ui";
import { listNewBusinesses, listSignupLinks } from "@/domain/signup";
import { InviteForm, RoleSelect } from "./forms";
import { PasswordLink, SignupLink } from "./businesses";

export const metadata = { title: "People" };
export default async function People() {
  const { ws, user } = await requireWs();
  const owner = ws.role === "owner";
  const [team, invites] = await Promise.all([listTeam(ws.id), owner ? openInvites(ws.id) : []]);
  const runs = user.role === "owner", [links, joined] = runs ? await Promise.all([listSignupLinks(), listNewBusinesses()]) : [[], []];
  const roles = ROLES.filter((r) => r !== "owner").reverse().map((r) => ({ id: r, ...ROLE_INFO[r] }));
  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader title="People" subtitle={`Who can work on ${ws.name}. Your role: ${ROLE_INFO[ws.role].label}.`} />
      {owner && <InviteForm roles={roles} />}
      <ul className="mt-8 divide-y divide-line border-y border-line">{team.map((m) => (
        <li key={m.id} className="flex flex-wrap items-center gap-3 py-4"><span className="min-w-0 flex-1 basis-52"><b className="block truncate font-medium">{m.email}{m.id === user.id && <span className="font-normal text-muted"> (you)</span>}</b><span className="text-sm text-muted">Joined {fmtDate(m.joined_at, ws.timezone, false)}</span></span>
          {owner && m.role !== "owner" ? <><RoleSelect id={m.id} role={m.role} email={m.email} roles={roles} /><OpButton path={`/api/team/${m.id}`} body={{ action: "remove" }} variant="ghost" ask={`Remove ${m.email} from ${ws.name}? They lose access immediately.`}>Remove</OpButton></> : <span className="text-sm">{ROLE_INFO[m.role].label}</span>}</li>))}</ul>
      {invites.length > 0 && <section className="mt-8"><h2 className="text-lg font-semibold">Waiting to join</h2><ul className="mt-2 divide-y divide-line">{invites.map((i) => <li key={i.id} className="flex flex-wrap items-center gap-3 py-3"><span className="min-w-0 flex-1 basis-52"><span className="block truncate">{i.email}</span><span className="text-sm text-muted">{ROLE_INFO[i.role].label} · link works until {fmtDate(i.expires_at, ws.timezone)}</span></span><OpButton path={`/api/team/${i.id}`} body={{ action: "revoke_invite" }} variant="ghost">Cancel</OpButton></li>)}</ul></section>}
      {runs && <section className="mt-12"><h2 className="text-lg font-semibold">New businesses</h2><p className="mt-1 max-w-prose text-sm text-muted">Share a link and a business can open its own account on this Torch. You do not see its customers or money, and it does not see yours. It cannot use your AI budget.</p><SignupLink />
        {links.length > 0 && <ul className="mt-4 divide-y divide-line">{links.map((l) => <li key={l.id} className="flex flex-wrap items-center gap-3 py-3"><span className="min-w-0 flex-1 basis-52"><span className="block truncate">{l.note ?? "Sign-up link"}</span><span className="text-sm text-muted">{l.used} of {l.max_accounts} joined, works until {fmtDate(l.expires_at, ws.timezone, false)}</span></span><OpButton path="/api/signup" body={{ op: "stop", id: l.id }} variant="ghost" ask="Stop this link? Businesses that already joined keep their accounts.">Stop</OpButton></li>)}</ul>}
        {joined.length > 0 && <><h3 className="mt-6 font-semibold">Joined</h3><ul className="mt-1 divide-y divide-line">{joined.map((j) => <li key={j.id} className="flex flex-wrap items-center gap-3 py-3"><span className="min-w-0 flex-1 basis-52"><span className="block truncate font-medium">{j.name}</span><span className="block truncate text-sm text-muted">{j.email}, joined {fmtDate(j.created_at, ws.timezone, false)}. {j.minutes === null ? "No invoice yet" : `First invoice after ${j.minutes < 120 ? `${j.minutes} minute${j.minutes === 1 ? "" : "s"}` : `${Math.round(j.minutes / 60)} hours`}`}</span></span><PasswordLink id={j.user_id} email={j.email} /></li>)}</ul></>}</section>}
      <section className="mt-10"><h2 className="text-lg font-semibold">What each role can do</h2><dl className="mt-2 divide-y divide-line text-sm">{[...ROLES].reverse().map((r) => <div key={r} className="grid gap-1 py-3 sm:grid-cols-[120px_1fr]"><dt className="font-medium">{ROLE_INFO[r].label}</dt><dd className="text-muted">{ROLE_INFO[r].does}</dd></div>)}</dl></section>
    </div>
  );
}
