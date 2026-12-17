import Link from "next/link";
import { CheckCircle2, Circle, Rocket } from "lucide-react";
import { requireWs, workerStatus } from "@/lib/page";
import { q, q1 } from "@/lib/db";
import { env } from "@/lib/env";
import { apiVersionStatus } from "@/providers/linkedin/adapter";
import { PUBLISH_SCOPE } from "@/domain/connections";
import { ANALYTICS_SCOPE } from "@/domain/analytics";
import { Badge, Button, Card } from "@/components/ui";
import { TorchArt } from "@/components/torch";
import { CopyText } from "./copy";

export const metadata = { title: "Go Live Checklist" };

type Step = { title: string; done: boolean; warn?: boolean; body: React.ReactNode; action?: React.ReactNode };

export default async function LaunchPage() {
  const { ws } = await requireWs();
  const e = env();
  const redirect = e.LINKEDIN_REDIRECT_URI || `${e.APP_BASE_URL}/api/connections/linkedin/callback`;
  const version = apiVersionStatus(e.LINKEDIN_API_VERSION || undefined);
  const https = e.APP_BASE_URL.startsWith("https://");
  const conn = await q1<{ id: string; display_name: string | null; scopes: string[]; last_check_ok: boolean | null; last_check_detail: string | null }>(
    `SELECT id, display_name, scopes, last_check_ok, last_check_detail FROM social_connections WHERE workspace_id=$1 AND provider='linkedin' AND status='ACTIVE' AND confirmed_at IS NOT NULL ORDER BY confirmed_at DESC LIMIT 1`, [ws.id]);
  const products = await q<{ n: number }>(`SELECT count(*)::int n FROM products WHERE workspace_id=$1 AND status='ACTIVE' AND url_confirmed_at IS NOT NULL AND cardinality(approved_facts) > 0`, [ws.id]);
  const worker = await workerStatus();
  const stop = await q1<{ value: { stopped: boolean } }>(`SELECT value FROM system_settings WHERE key='global_stop'`);
  const firstLive = await q1<{ post_id: string }>(`SELECT post_id FROM publications WHERE workspace_id=$1 AND NOT is_mock ORDER BY accepted_at LIMIT 1`, [ws.id]);
  const creds = Boolean(e.LINKEDIN_CLIENT_ID && e.LINKEDIN_CLIENT_SECRET);

  const steps: Step[] = [
    { title: "Create the LinkedIn developer app", done: creds, body: (
      <>
        <p>In the LinkedIn Developer Portal, create an app linked to a LinkedIn Page you manage, then request two products: <b>Sign In with LinkedIn using OpenID Connect</b> and <b>Share on LinkedIn</b>. Under <b>Auth</b>, add this exact redirect URL:</p>
        <div className="mt-2"><CopyText text={redirect} /></div>
        <p className="mt-2">Put the Client ID and Client Secret in the server&apos;s <code>.env</code> as <code>LINKEDIN_CLIENT_ID</code> / <code>LINKEDIN_CLIENT_SECRET</code>, never in chat or screenshots, then restart. Status: client ID {e.LINKEDIN_CLIENT_ID ? "set" : "missing"}, client secret {e.LINKEDIN_CLIENT_SECRET ? "set" : "missing"}.</p>
      </>) },
    { title: "Choose a current API version", done: version.ok, warn: version.level === "warn", body: <p>Set <code>LINKEDIN_API_VERSION</code> (format YYYYMM) to a version LinkedIn currently supports. Versions are retired after about a year. Status: {version.message}.</p> },
    { title: "Serve the app over HTTPS", done: https, warn: !https, body: <p>{https ? `Base URL ${e.APP_BASE_URL} uses HTTPS.` : `Base URL is ${e.APP_BASE_URL}. LinkedIn accepts http only for localhost testing; the always-on server needs HTTPS (see docs/deployment.md), and so does installing the app on your phone.`}</p> },
    { title: "Connect and confirm your LinkedIn profile", done: Boolean(conn), body: <p>{conn ? `Connected and confirmed: ${conn.display_name ?? "LinkedIn member"}.` : "Sign in with LinkedIn as the person who should post, then confirm the profile shown is the right one."}</p>,
      action: <Button asChild size="sm"><Link href="/connections">Connected Accounts</Link></Button> },
    { title: "Test the connection", done: conn?.last_check_ok === true, body: (
      <p>{conn ? (conn.last_check_ok === true ? `Passed: ${conn.last_check_detail}` : conn.last_check_ok === false ? `Failed: ${conn.last_check_detail}` : "Not run yet. Press Test connection on the account card: it checks the token with LinkedIn without posting.") : "Available after connecting."}
        {conn && <> Publishing permission: {conn.scopes.includes(PUBLISH_SCOPE) ? "granted" : "missing"}. Analytics permission: {conn.scopes.includes(ANALYTICS_SCOPE) ? "granted" : "not granted (you can enter figures yourself)"}.</>}</p>) },
    { title: "Add a product with approved facts and a confirmed link", done: (products[0]?.n ?? 0) > 0, body: <p>Generated posts use only approved facts. Open the purchase link once and confirm it.</p>, action: <Button asChild size="sm"><Link href="/library">Products &amp; Media</Link></Button> },
    { title: "Worker running, emergency stop off", done: worker.state === "online" && !stop?.value.stopped, body: <p>Worker: {worker.state}. Emergency stop: {stop?.value.stopped ? "ON (all sends held)" : "off"}.</p> },
    { title: "Avoid duplicates with Metricool", done: false, warn: true, body: <p>Before the first scheduled Torch Growth post, pause any Metricool schedule that posts the same content to this profile. Torch Growth cannot see Metricool, so this step stays open as a reminder.</p> },
    { title: "Turn on live publishing", done: e.ALLOW_LIVE_PUBLISH, body: <p>Set <code>ALLOW_LIVE_PUBLISH=true</code> on the server and restart. Each post still needs your approval, and each campaign your authorization.</p> },
    { title: "Make the first live post: text first", done: Boolean(firstLive), body: (
      <p>{firstLive ? <>First live post recorded. <Link className="text-ember underline" href={`/posts/${firstLive.post_id}`}>Open it</Link>, check it on LinkedIn, then mark it verified.</> : <>Create a short text post, open it and expand <b>What will be sent to LinkedIn</b>, then Publish now. After it&apos;s verified, try an image, then a video, then a carousel, one at a time. Record what happened in docs/linkedin-integration.md.</>}</p>),
      action: <Button asChild size="sm" variant="primary"><Link href="/studio">Content Studio</Link></Button> },
  ];
  const done = steps.filter((s) => s.done).length;
  return (
    <>
      <section className="hero mb-5 flex flex-wrap items-center gap-4 p-5 sm:p-6">
        <div className="icon-tile size-16 shrink-0"><TorchArt idPrefix="launch" className="h-12 w-auto" /></div>
        <div className="relative z-10 min-w-0 flex-1">
          <h1 className="text-2xl font-extrabold tracking-tight sm:text-[28px]">Go live with LinkedIn</h1>
          <p className="mt-1 text-sm text-muted">Live status of every step before the first real post. {done}/{steps.length} complete.</p>
          <div className="progress mt-3 max-w-md" role="progressbar" aria-valuemin={0} aria-valuemax={steps.length} aria-valuenow={done} aria-label="Go-live progress"><span style={{ width: `${(done / steps.length) * 100}%` }} /></div>
        </div>
        <Rocket className="relative z-10 hidden text-ember sm:block" size={36} aria-hidden />
      </section>
      <ol className="space-y-3">
        {steps.map((s, i) => (
          <li key={s.title}>
            <Card className={s.done ? "border-ok/30" : s.warn ? "border-warn/40" : ""}>
              <div className="flex flex-wrap items-start gap-3">
                {s.done ? <CheckCircle2 className="mt-0.5 shrink-0 text-ok" aria-label="Done" /> : <Circle className={`mt-0.5 shrink-0 ${s.warn ? "text-warn" : "text-muted"}`} aria-label="To do" />}
                <div className="min-w-0 flex-1">
                  <h2 className="font-bold">{i + 1}. {s.title} {s.done ? <Badge tone="ok">done</Badge> : s.warn ? <Badge tone="warn">check</Badge> : null}</h2>
                  <div className="mt-1 text-sm text-muted [&_b]:text-fg [&_code]:text-fg">{s.body}</div>
                </div>
                {s.action}
              </div>
            </Card>
          </li>
        ))}
      </ol>
    </>
  );
}
