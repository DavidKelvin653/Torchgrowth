import Link from "next/link";
import { Link2 } from "lucide-react";
import { requireWs } from "@/lib/page";
import { listConnections, publicConnection } from "@/domain/connections";
import { env, linkedinConfigured, mockProviderAllowed } from "@/lib/env";
import { Badge, Card, CardTitle, Empty, fmtDate } from "@/components/ui";
import { ConnectionActions, GoogleAdsAndMock, MetaAds } from "./actions";
import { ConnectFlow, type Platform, type PlatformId } from "./connect-flow";
import { instagramConnectMode, oauthProvider } from "@/providers/oauth";

export const metadata = { title: "Connected Accounts" };
const PLATFORM_LABEL: Record<string, string> = { linkedin: "LinkedIn personal profile", youtube: "YouTube channel", google_ads: "Google Ads account (reporting only)", meta_ads: "Meta advertising account", instagram: "Instagram professional account", facebook: "Facebook Page", tiktok: "TikTok account", mock: "MOCK account" };

const STATUS: Record<string, { tone: "ok" | "warn" | "bad" | "muted"; label: string }> = {
  ACTIVE: { tone: "ok", label: "Connected & confirmed" },
  PENDING_CONFIRMATION: { tone: "warn", label: "Confirm this account" },
  REAUTH_REQUIRED: { tone: "bad", label: "Reconnect required" },
  ACCOUNT_MISMATCH: { tone: "bad", label: "Different account returned" },
  DISCONNECTED: { tone: "muted", label: "Disconnected" },
};

const ERRORS: Record<string, string> = {
  OAUTH_STATE_INVALID: "The connection link expired or was already used. Start again.",
  OAUTH_DENIED: "The platform's authorization was cancelled or not granted.",
  META_NO_ASSETS: "Meta did not share any Facebook Page or Instagram professional account with Torch Growth. Connect again and select at least one (and allow Page and Instagram access).",
  META_PERMISSION_MISSING: "Meta refused a request because a permission was not granted. Connect again and allow the requested permissions.",
  RECONNECT_ACCOUNT_NOT_GRANTED: "That account was not included when you signed in to Meta. Reconnect and select it in Meta's dialog.",
  REAUTH_REQUIRED: "The platform reports the authorization as expired or removed. Connect again.",
  OIDC_REQUIRED: "LinkedIn did not return an identity. Enable 'Sign In with LinkedIn using OpenID Connect' on the LinkedIn app.",
  OAUTH_EXCHANGE_FAILED: "LinkedIn rejected the code exchange. Check client ID/secret and redirect URL.",
};

const ORDER: PlatformId[] = ["instagram", "facebook", "linkedin", "youtube", "tiktok"];
const KIND: Record<PlatformId, string> = { linkedin: "Personal profile", youtube: "YouTube channel", instagram: "Professional account", facebook: "Facebook Page", tiktok: "TikTok account" };

/** What each platform's OAuth request actually asks for (mirrors the scopes in src/providers/oauth.ts). */
function accessFor(id: PlatformId, linkedinScopes: string): Platform["access"] {
  switch (id) {
    case "linkedin": {
      const analytics = linkedinScopes.split(/\s+/).includes("r_member_postAnalytics");
      return [{ kind: "details", label: "View profile details", requested: true }, { kind: "analytics", label: "Read analytics", requested: analytics, note: analytics ? undefined : "Requested once LinkedIn grants this app post-analytics access" },
        { kind: "publish", label: "Publish approved posts", requested: true }];
    }
    case "youtube": return [{ kind: "details", label: "View channel details", requested: true }, { kind: "analytics", label: "Read analytics and comments", requested: true }, { kind: "publish", label: "Upload approved videos", requested: true }];
    case "instagram": return [{ kind: "details", label: "View account details", requested: true }, { kind: "analytics", label: "Read insights, read and moderate comments", requested: true }, { kind: "publish", label: "Publish approved posts", requested: true }];
    case "facebook": return [{ kind: "details", label: "View Pages you manage", requested: true }, { kind: "analytics", label: "Read engagement and insights", requested: true }, { kind: "publish", label: "Publish approved posts", requested: true }];
    case "tiktok": return [{ kind: "details", label: "View profile details", requested: true }, { kind: "analytics", label: "Read video statistics", requested: true }, { kind: "publish", label: "Publish approved videos", requested: true }];
  }
}

export default async function ConnectionsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const { ws, workspaces } = await requireWs();
  const sp = await searchParams;
  const rows = await listConnections(ws.id);
  const conns = rows.filter((c) => c.status !== "DISCONNECTED" || sp.showAll).map(publicConnection);
  const e = env();
  const platforms: Platform[] = ORDER.map((id) => {
    const prov = oauthProvider(id);
    const live = rows.filter((c) => c.provider === id && c.status !== "DISCONNECTED");
    const c = live.find((x) => x.status === "PENDING_CONFIRMATION") ?? live.find((x) => x.status === "ACTIVE") ?? live[0];
    const ig = id === "instagram" ? instagramConnectMode() : null;
    const meta = id === "facebook" || ig?.via === "facebook";
    return { id, label: id === "facebook" ? "Facebook" : prov.label, startVia: ig?.via ?? id, note: meta ? "One Meta login connects your Facebook Pages and Instagram professional accounts. You choose which ones next." : null,
      configured: id === "linkedin" ? linkedinConfigured() : ig ? Boolean(ig.via) : prov.configured(), missing: ig ? ig.missing : prov.missingConfig(), accountKind: KIND[id], access: accessFor(id, e.LINKEDIN_SCOPES),
      account: c ? { id: c.id, name: c.display_name ?? `${prov.label} account`, avatarUrl: c.avatar_url, kindLabel: KIND[id], status: c.status, handle: c.external_handle, via: c.provider === "instagram" && c.author_urn.startsWith("instagram:fb:") ? "facebook" : c.provider } : null };
  });
  const lastProvider = sp.p && (ORDER as string[]).includes(sp.p) ? (sp.p as PlatformId) : (platforms.find((p) => p.account?.status === "PENDING_CONFIRMATION")?.id ?? "linkedin");
  return (
    <>
      {sp.result === "pending_confirmation" && <p role="status" className="mx-auto mb-4 max-w-[560px] rounded-[12px] border border-warn/40 bg-warn/10 p-3 text-sm">Connected. Check the account below and confirm it is the one you intend to publish to.</p>}
      {sp.result === "reconnected" && <p role="status" className="mx-auto mb-4 max-w-[560px] rounded-[12px] border border-ok/40 bg-ok/10 p-3 text-sm">Reconnected the same account. Token and permissions refreshed.</p>}
      {sp.result === "mismatch" && <p role="alert" className="mx-auto mb-4 max-w-[560px] rounded-[12px] border border-bad/40 bg-bad/10 p-3 text-sm">The platform returned a <b>different account</b> than the one bound here. The original binding was kept and its campaigns were paused. Sign in as the intended account and reconnect, or disconnect and add the new account separately.</p>}
      {sp.error && <p role="alert" className="mx-auto mb-4 max-w-[560px] rounded-[12px] border border-bad/40 bg-bad/10 p-3 text-sm">{ERRORS[sp.error] ?? `Connection failed (${sp.error}).`}</p>}

      <ConnectFlow key={ws.id} workspaces={workspaces.map((w) => ({ id: w.id, name: w.name }))} current={ws.id} platforms={platforms} initial={lastProvider} />

      <div className="mx-auto mt-10 max-w-[960px] space-y-4">
        <Card>
          <CardTitle icon={<Link2 size={22} />} title={`Connected to ${ws.name}`} subtitle="Publishing is enabled only after you confirm the exact account. Each brand keeps its own connections." />
          {conns.length ? (
            <ul className="space-y-3">
              {conns.map((c) => {
                const st = STATUS[c.status] ?? { tone: "muted" as const, label: c.status };
                const days = c.tokenExpiresAt ? Math.round((new Date(c.tokenExpiresAt).getTime() - Date.now()) / 864e5) : null;
                return (
                  <li key={c.id} className="rounded-[12px] border border-line bg-elevated/40 p-4">
                    <div className="flex flex-wrap items-start gap-3">
                      {c.avatarUrl ? <img src={c.avatarUrl} alt="" width={48} height={48} className="size-12 rounded-full object-cover" /> : <div className="grid size-12 place-items-center rounded-full bg-white/10 text-lg font-bold">{(c.displayName ?? c.provider)[0]!.toUpperCase()}</div>}
                      <div className="min-w-0 flex-1">
                        <p className="font-bold">{c.displayName ?? "Account"} {c.isMock && <Badge tone="warn">MOCK, publishes nothing</Badge>}</p>
                        <p className="text-sm text-muted">{PLATFORM_LABEL[c.provider] ?? c.provider} · ref {c.accountRef}</p>
                      </div>
                      <Badge tone={st.tone}>{st.label}</Badge>
                    </div>
                    <dl className="mt-3 grid grid-cols-2 gap-2 text-sm sm:grid-cols-4">
                      <div><dt className="text-muted">Can publish</dt><dd className="font-semibold">{c.canPublish ? "Yes" : "No: permission missing"}</dd></div>
                      <div><dt className="text-muted">Token expires</dt><dd className={`font-semibold ${days !== null && days < 7 ? "text-warn" : ""}`}>{c.tokenExpiresAt ? `${fmtDate(c.tokenExpiresAt, ws.timezone, false)} (${days}d)` : "—"}</dd></div>
                      <div><dt className="text-muted">Confirmed</dt><dd className="font-semibold">{c.confirmedAt ? fmtDate(c.confirmedAt, ws.timezone, false) : "Not yet"}</dd></div>
                      <div><dt className="text-muted">Last check</dt><dd className="font-semibold">{c.lastCheckedAt ? fmtDate(c.lastCheckedAt, ws.timezone) : "—"}</dd></div>
                      <div className="col-span-2 sm:col-span-4"><dt className="text-muted">Granted permissions</dt><dd className="break-all font-mono text-xs">{c.scopes.join(" ") || "—"}</dd></div>
                    </dl>
                    {c.statusReason && <p className="mt-2 text-sm text-warn">{c.statusReason}</p>}
                    {c.lastCheckDetail && <p className="mt-1 text-xs text-muted">Last health check: {c.lastCheckOk === false ? "✕" : c.lastCheckOk ? "✓" : "•"} {c.lastCheckDetail}</p>}
                    {c.pendingDisplayName && <p className="mt-2 text-sm text-bad">Last reconnect returned: {c.pendingDisplayName} (ref {c.pendingAccountRef}). Not bound.</p>}
                    <ConnectionActions id={c.id} status={c.status} name={c.displayName ?? "this account"} workspace={ws.name} isMock={c.isMock} provider={c.connectVia} />
                  </li>
                );
              })}
            </ul>
          ) : <Empty title="No accounts connected yet">Choose a platform above and connect the account this brand should publish to.</Empty>}
          {!sp.showAll && rows.some((c) => c.status === "DISCONNECTED") && <Link href="/connections?showAll=1" className="mt-3 inline-block text-sm text-ember underline">Show disconnected accounts</Link>}
        </Card>
        <Card>
          <CardTitle title="Also available" subtitle="Official sign-in only. Torch never asks for your passwords; tokens are encrypted and never shown in the browser." />
          <MetaAds configured={oauthProvider("meta_ads").configured()} missing={oauthProvider("meta_ads").missingConfig()} />
          <GoogleAdsAndMock configured={oauthProvider("google_ads").configured()} missing={oauthProvider("google_ads").missingConfig()} mockAllowed={mockProviderAllowed()} />
        </Card>
      </div>
    </>
  );
}
