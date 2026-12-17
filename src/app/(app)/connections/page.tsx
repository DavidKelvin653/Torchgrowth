import { Link2, ShieldCheck } from "lucide-react";
import { requireWs } from "@/lib/page";
import { listConnections, publicConnection } from "@/domain/connections";
import { env, linkedinConfigured, mockProviderAllowed } from "@/lib/env";
import { Badge, Card, CardTitle, Empty, PageHeader, fmtDate } from "@/components/ui";
import { ConnectButtons, ConnectionActions, PlatformConnect } from "./actions";
import { oauthProvider } from "@/providers/oauth";

export const metadata = { title: "Connected Accounts" };
const PLATFORM_LABEL: Record<string, string> = { linkedin: "LinkedIn personal profile", youtube: "YouTube channel", google_ads: "Google Ads account (reporting only)", instagram: "Instagram professional account", facebook: "Facebook Page", tiktok: "TikTok account", mock: "MOCK account" };

const STATUS: Record<string, { tone: "ok" | "warn" | "bad" | "muted"; label: string }> = {
  ACTIVE: { tone: "ok", label: "Connected & confirmed" },
  PENDING_CONFIRMATION: { tone: "warn", label: "Confirm this account" },
  REAUTH_REQUIRED: { tone: "bad", label: "Reconnect required" },
  ACCOUNT_MISMATCH: { tone: "bad", label: "Different account returned" },
  DISCONNECTED: { tone: "muted", label: "Disconnected" },
};

const ERRORS: Record<string, string> = {
  OAUTH_STATE_INVALID: "The connection link expired or was already used. Start again.",
  OAUTH_DENIED: "LinkedIn authorization was cancelled or not granted.",
  OIDC_REQUIRED: "LinkedIn did not return an identity. Enable 'Sign In with LinkedIn using OpenID Connect' on the LinkedIn app.",
  OAUTH_EXCHANGE_FAILED: "LinkedIn rejected the code exchange. Check client ID/secret and redirect URL.",
};

export default async function ConnectionsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const { ws } = await requireWs();
  const sp = await searchParams;
  const conns = (await listConnections(ws.id)).filter((c) => c.status !== "DISCONNECTED" || sp.showAll).map(publicConnection);
  const e = env();
  const missing = [!e.LINKEDIN_CLIENT_ID && "LINKEDIN_CLIENT_ID", !e.LINKEDIN_CLIENT_SECRET && "LINKEDIN_CLIENT_SECRET", !e.LINKEDIN_REDIRECT_URI && "LINKEDIN_REDIRECT_URI", !e.LINKEDIN_API_VERSION && "LINKEDIN_API_VERSION"].filter(Boolean) as string[];
  return (
    <>
      <PageHeader title="Connected Accounts" subtitle={`Accounts bound to the “${ws.name}” workspace. Each workspace keeps its own connections.`} />
      {sp.result === "pending_confirmation" && <p role="status" className="mb-4 rounded-[12px] border border-warn/40 bg-warn/10 p-3 text-sm">LinkedIn connected. Check the profile below and confirm it is the account you intend to publish to.</p>}
      {sp.result === "reconnected" && <p role="status" className="mb-4 rounded-[12px] border border-ok/40 bg-ok/10 p-3 text-sm">Reconnected the same LinkedIn account. Token and permissions refreshed.</p>}
      {sp.result === "mismatch" && <p role="alert" className="mb-4 rounded-[12px] border border-bad/40 bg-bad/10 p-3 text-sm">LinkedIn returned a <b>different account</b> than the one bound here. The original binding was kept and its campaigns were paused. Sign in to LinkedIn as the intended person and reconnect, or disconnect and add the new account separately.</p>}
      {sp.error && <p role="alert" className="mb-4 rounded-[12px] border border-bad/40 bg-bad/10 p-3 text-sm">{ERRORS[sp.error] ?? `Connection failed (${sp.error}).`}</p>}

      <div className="grid gap-4 lg:grid-cols-[1fr_360px]">
        <Card>
          <CardTitle icon={<Link2 size={22} />} title="Your connected accounts" subtitle="Publishing is enabled only after you confirm the exact profile." />
          {conns.length ? (
            <ul className="space-y-3">
              {conns.map((c) => {
                const st = STATUS[c.status] ?? { tone: "muted" as const, label: c.status };
                const days = c.tokenExpiresAt ? Math.round((new Date(c.tokenExpiresAt).getTime() - Date.now()) / 864e5) : null;
                return (
                  <li key={c.id} className="rounded-[12px] border border-line bg-elevated/40 p-4">
                    <div className="flex flex-wrap items-start gap-3">
                      {c.avatarUrl ? <img src={c.avatarUrl} alt="" width={48} height={48} className="size-12 rounded-full object-cover" /> : <div className="grid size-12 place-items-center rounded-full bg-[#0A66C2] text-lg font-bold">in</div>}
                      <div className="min-w-0 flex-1">
                        <p className="font-bold">{c.displayName ?? "LinkedIn member"} {c.isMock && <Badge tone="warn">MOCK, publishes nothing</Badge>}</p>
                        <p className="text-sm text-muted">{PLATFORM_LABEL[c.provider] ?? c.provider} · ref {c.accountRef}</p>
                      </div>
                      <Badge tone={st.tone}>{st.label}</Badge>
                    </div>
                    <dl className="mt-3 grid grid-cols-2 gap-2 text-sm sm:grid-cols-4">
                      <div><dt className="text-muted">Can publish</dt><dd className="font-semibold">{c.canPublish ? "Yes (w_member_social)" : "No: scope missing"}</dd></div>
                      <div><dt className="text-muted">Token expires</dt><dd className={`font-semibold ${days !== null && days < 7 ? "text-warn" : ""}`}>{c.tokenExpiresAt ? `${fmtDate(c.tokenExpiresAt, ws.timezone, false)} (${days}d)` : "—"}</dd></div>
                      <div><dt className="text-muted">Confirmed</dt><dd className="font-semibold">{c.confirmedAt ? fmtDate(c.confirmedAt, ws.timezone, false) : "Not yet"}</dd></div>
                      <div><dt className="text-muted">Last check</dt><dd className="font-semibold">{c.lastCheckedAt ? fmtDate(c.lastCheckedAt, ws.timezone) : "—"}</dd></div>
                      <div className="col-span-2 sm:col-span-4"><dt className="text-muted">Granted scopes</dt><dd className="font-mono text-xs">{c.scopes.join(" ") || "—"}</dd></div>
                    </dl>
                    {c.statusReason && <p className="mt-2 text-sm text-warn">{c.statusReason}</p>}
                    {c.lastCheckDetail && <p className="mt-1 text-xs text-muted">Last health check: {c.lastCheckOk === false ? "✕" : c.lastCheckOk ? "✓" : "•"} {c.lastCheckDetail}</p>}
                    {c.pendingDisplayName && <p className="mt-2 text-sm text-bad">Last reconnect returned: {c.pendingDisplayName} (ref {c.pendingAccountRef}). Not bound.</p>}
                    <ConnectionActions id={c.id} status={c.status} name={c.displayName ?? "this profile"} workspace={ws.name} isMock={c.isMock} provider={c.provider} />
                  </li>
                );
              })}
            </ul>
          ) : <Empty title="No accounts connected">Connect the LinkedIn profile you want this workspace to publish to.</Empty>}
        </Card>
        <div className="space-y-4">
          <Card className="ember-glow">
            <CardTitle title="Connect LinkedIn" subtitle="Official OAuth. Torch Growth never asks for your LinkedIn password." />
            <ConnectButtons linkedinReady={linkedinConfigured()} mockAllowed={mockProviderAllowed()} />
            {missing.length > 0 && (
              <div className="mt-3 rounded-[10px] border border-warn/40 bg-warn/10 p-3 text-sm">
                <p className="font-semibold text-warn">LinkedIn app not configured on this server</p>
                <p className="mt-1 text-muted">Missing: {missing.join(", ")}. Follow docs/linkedin-setup.md, set these as server environment variables, then restart.</p>
              </div>
            )}
          </Card>
          <Card>
            <CardTitle title="Connect other platforms" subtitle="Official OAuth with your own developer apps. Each account must be confirmed before use." />
            <PlatformConnect platforms={(["youtube", "instagram", "facebook", "tiktok", "google_ads"] as const).map((id) => { const p = oauthProvider(id); return { id, label: p.label, configured: p.configured(), missing: p.missingConfig(),
              note: id === "youtube" ? "Uploads Shorts/videos and reads statistics, comments and audience analytics for your channel."
                : id === "instagram" ? "Professional (Business or Creator) accounts only. Publishes images, Reels and carousels; reads insights and comments."
                : id === "facebook" ? "Publishes text, image and video posts as a Facebook Page you manage; reads reactions, comments, shares and viewers."
                : id === "tiktok" ? "Videos by direct post, TikTok inbox draft or manual export. Direct posts stay private until TikTok audits the app."
                : "Read-only: spend, clicks and conversions for campaigns you link in the Boost Centre." }; })} />
          </Card>
          <Card>
            <CardTitle icon={<ShieldCheck size={20} />} title="What is requested" />
            <ul className="list-disc space-y-1 pl-5 text-sm text-muted">
              <li><b className="text-fg">openid profile</b>: your name, photo and stable LinkedIn ID, to bind the account.</li>
              <li><b className="text-fg">w_member_social</b>: post on your behalf, only when you approve or authorize a campaign.</li>
              <li>No email, messaging, connections or analytics access is requested.</li>
              <li>Tokens are encrypted at rest and never shown in the browser.</li>
            </ul>
          </Card>
        </div>
      </div>
    </>
  );
}
