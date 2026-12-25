"use client";
import { useState } from "react";
import { AlertTriangle, CalendarClock, CheckCircle2, Send, XCircle } from "lucide-react";
import { Button, Card, CardTitle } from "@/components/ui";
import { Form, ErrorText, useAction, useApi } from "@/components/client";

export function PostActions(p: { postId: string; status: string; revisionId: string; approved: boolean; isCampaign: boolean; tz: string; accountName: string; accountStatus: string; isMock: boolean; liveAllowed: boolean; scheduledAt: string | null }) {
  const api = useApi();
  const { run, busy, error } = useAction();
  const [local, setLocal] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [ack, setAck] = useState(false);
  const canApprove = ["DRAFT", "AWAITING_APPROVAL"].includes(p.status);
  const canSchedule = !p.isCampaign && ["DRAFT", "AWAITING_APPROVAL", "APPROVED", "SCHEDULED", "FAILED", "BLOCKED", "REAUTH_REQUIRED", "MISSED"].includes(p.status);
  const canCancel = ["DRAFT", "AWAITING_APPROVAL", "APPROVED", "SCHEDULED", "QUEUED", "RENDERING", "MEDIA_READY", "RETRY_WAIT", "REAUTH_REQUIRED", "BLOCKED", "FAILED", "MISSED"].includes(p.status);
  const accountOk = p.accountStatus === "ACTIVE";
  const approveThen = async () => { if (!p.approved) await api(`/api/posts/${p.postId}/approve`, { body: { expectedRevisionId: p.revisionId } }); };

  return (
    <Card className="ember-glow">
      <CardTitle title="Approve and publish" subtitle={p.scheduledAt && ["SCHEDULED", "QUEUED", "RETRY_WAIT"].includes(p.status) ? `Scheduled for ${p.scheduledAt} (${p.tz})` : `Account: ${p.accountName}${p.isMock ? " (MOCK)" : ""}`} />
      {!accountOk && <p className="mb-3 text-sm text-warn">The account is {p.accountStatus.toLowerCase().replace(/_/g, " ")}. Fix it in Connected Accounts before publishing.</p>}
      {!p.liveAllowed && <p className="mb-3 text-sm text-warn">Live publishing is disabled on this server (ALLOW_LIVE_PUBLISH=false). You can approve, but sending is blocked until the owner enables it.</p>}
      <div className="space-y-3">
        {canApprove && (
          <Button className="w-full" disabled={busy} onClick={() => run(() => api(`/api/posts/${p.postId}/approve`, { body: { expectedRevisionId: p.revisionId } }))}>
            <CheckCircle2 size={18} /> {p.isCampaign ? "Approve for its campaign slot" : "Approve this revision"}
          </Button>
        )}
        {canSchedule && (
          <div className="rounded-[12px] border border-line p-3">
            <label className="label" htmlFor="when">Schedule at ({p.tz} time)</label>
            <input id="when" type="datetime-local" className="input" value={local} onChange={(e) => setLocal(e.target.value)} />
            <Button className="mt-2 w-full" disabled={busy || !local || !accountOk} onClick={() => run(async () => { await approveThen(); await api(`/api/posts/${p.postId}/schedule`, { body: { local } }); })}>
              <CalendarClock size={18} /> {p.approved ? "Schedule" : "Approve & schedule"}
            </Button>
          </div>
        )}
        {canSchedule && !confirming && (
          <Button variant="primary" className="w-full" disabled={busy || !accountOk} onClick={() => setConfirming(true)}><Send size={18} /> Publish now…</Button>
        )}
        {confirming && (
          <div className="rounded-[12px] border border-ember/60 bg-ember/10 p-3 text-sm">
            <p className="font-semibold">{p.isMock ? "Send to the MOCK provider (nothing is published)." : `Publish publicly to LinkedIn as ${p.accountName}.`}</p>
            <p className="mt-1 text-muted">The server worker sends it within seconds. A sent post can only be deleted on LinkedIn itself. Make sure Metricool or another tool is not posting the same content.</p>
            <label className="mt-2 flex items-start gap-2"><input type="checkbox" className="mt-0.5 size-5 accent-[#FF6A27]" checked={ack} onChange={(e) => setAck(e.target.checked)} /> I reviewed the preview and approve this exact post.</label>
            <div className="mt-2 flex gap-2">
              <Button variant="primary" disabled={!ack || busy} onClick={() => run(async () => { await api(`/api/posts/${p.postId}/publish-now`, { body: { confirm: true, expectedRevisionId: p.revisionId } }); setConfirming(false); })}>Confirm publish</Button>
              <Button variant="ghost" onClick={() => { setConfirming(false); setAck(false); }}>Back</Button>
            </div>
          </div>
        )}
        {p.status === "SENDING" && <p className="text-sm text-ember">Sending now. This request may already have reached LinkedIn and cannot be recalled.</p>}
        {canCancel && (
          <Button variant="danger" size="sm" className="w-full" disabled={busy} onClick={() => { if (confirm("Cancel this post? It will not be sent.")) run(() => api(`/api/posts/${p.postId}/cancel`, { method: "POST" })); }}>
            <XCircle size={16} /> Cancel post
          </Button>
        )}
      </div>
      <ErrorText error={error} />
    </Card>
  );
}

export function VerifyButton({ postId, isMock }: { postId: string; isMock: boolean }) {
  const api = useApi();
  const { run, busy, error } = useAction();
  return (
    <>
      <Button disabled={busy} onClick={() => { if (confirm(isMock ? "Mark this MOCK receipt as owner-verified (test only)?" : "Confirm you opened LinkedIn and saw this post on the correct profile?")) run(() => api(`/api/posts/${postId}/verify`, { method: "POST" })); }}>
        <CheckCircle2 size={18} /> I've seen it on LinkedIn
      </Button>
      <ErrorText error={error} />
    </>
  );
}

export function ReconcilePanel({ postId, accountName }: { postId: string; accountName: string }) {
  const api = useApi();
  const { run, busy, error } = useAction();
  const [url, setUrl] = useState("");
  const [risk, setRisk] = useState(false);
  return (
    <Card className="border-bad/60">
      <CardTitle icon={<AlertTriangle size={22} className="text-bad" />} title="Delivery outcome unknown" subtitle="The connection failed after the request may have reached LinkedIn. Nothing was resent automatically." />
      <ol className="list-decimal space-y-1 pl-5 text-sm text-muted">
        <li>Open LinkedIn as <b className="text-fg">{accountName}</b> and check your recent activity (Me → Posts &amp; activity).</li>
        <li>Look for the post shown below.</li>
        <li>Tell Torch Growth what you found.</li>
      </ol>
      <div className="mt-4 grid gap-3 md:grid-cols-2">
        <div className="rounded-[12px] border border-line p-3">
          <p className="font-semibold">It IS on LinkedIn</p>
          <label className="label mt-2" htmlFor="pl">Post link (optional)</label>
          <input id="pl" className="input" placeholder="https://www.linkedin.com/feed/update/…" value={url} onChange={(e) => setUrl(e.target.value)} />
          <Button className="mt-2 w-full" disabled={busy} onClick={() => run(() => api(`/api/posts/${postId}/reconcile`, { body: { found: true, permalink: url || undefined } }))}>Record as published</Button>
        </div>
        <div className="rounded-[12px] border border-line p-3">
          <p className="font-semibold">It is NOT on LinkedIn</p>
          <label className="mt-2 flex items-start gap-2 text-sm"><input type="checkbox" className="mt-0.5 size-5 accent-[#FF6A27]" checked={risk} onChange={(e) => setRisk(e.target.checked)} /> I checked carefully and accept that resending could create a duplicate if LinkedIn is delayed.</label>
          <Button variant="danger" className="mt-2 w-full" disabled={busy || !risk} onClick={() => run(() => api(`/api/posts/${postId}/reconcile`, { body: { found: false, confirmDuplicateRisk: true } }))}>Resend once</Button>
        </div>
      </div>
      <ErrorText error={error} />
    </Card>
  );
}


export function MetricsForm({ postId }: { postId: string }) {
  const api = useApi();
  const { run, busy, error } = useAction();
  const [f, setF] = useState({ impressions: "", reactions: "", comments: "", reshares: "" });
  const v = (x: string) => (x.trim() === "" ? null : Math.max(0, Math.floor(Number(x))));
  return (
    <Form onSubmit={(e) => { e.preventDefault(); run(async () => { await api(`/api/posts/${postId}/metrics`, { body: { impressions: v(f.impressions), reactions: v(f.reactions), comments: v(f.comments), reshares: v(f.reshares) } }); setF({ impressions: "", reactions: "", comments: "", reshares: "" }); }); }}>
      <p className="mb-2 text-sm font-semibold">Add figures from LinkedIn (open the post on LinkedIn, then Analytics)</p>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {(["impressions", "reactions", "comments", "reshares"] as const).map((k) => (
          <div key={k}><label className="label capitalize" htmlFor={`m-${k}`}>{k}</label><input id={`m-${k}`} className="input" inputMode="numeric" value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value.replace(/[^0-9]/g, "") })} /></div>
        ))}
      </div>
      <Button size="sm" className="mt-2" disabled={busy || Object.values(f).every((x) => !x)}>Save figures</Button>
      <ErrorText error={error} />
    </Form>
  );
}
