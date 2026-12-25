"use client";
import { useState } from "react";
import { Button, Card, CardTitle } from "@/components/ui";
import { Form, ErrorText, useAction, useApi } from "@/components/client";

type W = { id: string; name: string; timezone: string; dailyPostCap: number; brandName: string; audience: string; tone: string; defaultCta: string; defaultHashtags: string; forbiddenClaims: string; approvedTips: string; accentColor: string };

export function WorkspaceSettings({ ws }: { ws: W }) {
  const api = useApi();
  const { run, busy, error } = useAction();
  const [f, setF] = useState(ws);
  const [saved, setSaved] = useState(false);
  const lines = (s: string) => s.split("\n").map((x) => x.trim()).filter(Boolean);
  return (
    <Card>
      <CardTitle title="Workspace & brand kit" subtitle="Used by templates and AI generation. Kept separate per workspace." />
      <Form className="grid gap-3 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); setSaved(false); run(async () => {
        await api(`/api/workspaces/${ws.id}`, { method: "PATCH", body: { name: f.name, timezone: f.timezone, dailyPostCap: Number(f.dailyPostCap), brand: { brandName: f.brandName, audience: f.audience, tone: f.tone, defaultCta: f.defaultCta, defaultHashtags: f.defaultHashtags.split(/[\s,]+/).filter(Boolean).slice(0, 5), forbiddenClaims: lines(f.forbiddenClaims), approvedTips: lines(f.approvedTips), accentColor: f.accentColor } } });
        setSaved(true);
      }); }}>
        <div><label className="label" htmlFor="wn">Workspace name</label><input id="wn" className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></div>
        <div><label className="label" htmlFor="wt">Timezone</label><input id="wt" className="input" value={f.timezone} onChange={(e) => setF({ ...f, timezone: e.target.value })} /></div>
        <div><label className="label" htmlFor="bn">Brand name on graphics</label><input id="bn" className="input" maxLength={80} value={f.brandName} onChange={(e) => setF({ ...f, brandName: e.target.value })} /></div>
        <div><label className="label" htmlFor="ac">Accent colour</label><input id="ac" type="color" className="input !p-1" value={f.accentColor} onChange={(e) => setF({ ...f, accentColor: e.target.value.toUpperCase() })} /></div>
        <div><label className="label" htmlFor="au">Audience</label><input id="au" className="input" value={f.audience} onChange={(e) => setF({ ...f, audience: e.target.value })} placeholder="Nigerian entrepreneurs and professionals" /></div>
        <div><label className="label" htmlFor="to">Tone</label><input id="to" className="input" value={f.tone} onChange={(e) => setF({ ...f, tone: e.target.value })} placeholder="Professional, practical, warm" /></div>
        <div><label className="label" htmlFor="cta">Default call to action</label><input id="cta" className="input" maxLength={40} value={f.defaultCta} onChange={(e) => setF({ ...f, defaultCta: e.target.value })} /></div>
        <div><label className="label" htmlFor="ht">Default hashtags</label><input id="ht" className="input" value={f.defaultHashtags} onChange={(e) => setF({ ...f, defaultHashtags: e.target.value })} /></div>
        <div className="sm:col-span-2"><label className="label" htmlFor="tips">Approved tips (one per line; used for "practical tip" posts)</label><textarea id="tips" className="input !min-h-[100px]" value={f.approvedTips} onChange={(e) => setF({ ...f, approvedTips: e.target.value })} /></div>
        <div className="sm:col-span-2"><label className="label" htmlFor="fc">Forbidden claims (one per line, in addition to built-in guards)</label><textarea id="fc" className="input !min-h-[80px]" value={f.forbiddenClaims} onChange={(e) => setF({ ...f, forbiddenClaims: e.target.value })} /></div>
        <div><label className="label" htmlFor="cap">Account-wide daily post cap</label><input id="cap" type="number" min={1} max={10} className="input" value={f.dailyPostCap} onChange={(e) => setF({ ...f, dailyPostCap: Number(e.target.value) })} /><p className="mt-1 text-xs text-muted">Raising it requires re-authorizing campaigns.</p></div>
        <div className="flex items-end gap-3 sm:col-span-2"><Button variant="primary" disabled={busy}>Save</Button>{saved && <span className="text-sm text-ok">Saved</span>}</div>
      </Form>
      <ErrorText error={error} />
    </Card>
  );
}

export function NewWorkspace({ defaultTz }: { defaultTz: string }) {
  const api = useApi();
  const { run, busy, error } = useAction();
  const [name, setName] = useState("");
  const [tz, setTz] = useState(defaultTz);
  return (
    <Card>
      <CardTitle title="Add a workspace" subtitle="Each brand (e.g. MoneyShift Africa, Crystal Garden Estate) keeps its own accounts, content, campaigns and history." />
      <Form className="flex flex-wrap items-end gap-3" onSubmit={(e) => { e.preventDefault(); run(async () => { await api("/api/workspaces", { body: { name, timezone: tz } }); setName(""); }); }}>
        <div className="min-w-[200px] flex-1"><label className="label" htmlFor="nwn">Name</label><input id="nwn" className="input" required value={name} onChange={(e) => setName(e.target.value)} /></div>
        <div className="min-w-[180px]"><label className="label" htmlFor="nwt">Timezone</label><input id="nwt" className="input" value={tz} onChange={(e) => setTz(e.target.value)} /></div>
        <Button disabled={busy}>Create</Button>
      </Form>
      <ErrorText error={error} />
    </Card>
  );
}

export function DeleteWorkspace({ id, name }: { id: string; name: string }) {
  const api = useApi();
  const { run, busy, error } = useAction();
  const [typed, setTyped] = useState("");
  const [done, setDone] = useState<string | null>(null);
  return (
    <Card className="border-bad/50">
      <CardTitle title="Danger zone: delete this workspace" subtitle="Permanently deletes its connected accounts (tokens revoked at LinkedIn where possible), products, media files, posts, campaigns, receipts and notifications." />
      <p className="mb-3 rounded-[10px] border border-warn/40 bg-warn/10 p-3 text-sm">Posts already published on LinkedIn are <b>not</b> deleted. Remove those on LinkedIn itself. Take a backup first if you may need the history.</p>
      <label className="label" htmlFor="delname">Type <b className="text-fg">{name}</b> to confirm</label>
      <input id="delname" className="input" value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" />
      <Button variant="danger" className="mt-3" disabled={busy || typed.trim() !== name} onClick={() => run(async () => {
        const r = await api<{ deleted: { posts: number; files: number; connections: number; revokedTokens: number } }>(`/api/workspaces/${id}`, { method: "DELETE", body: { confirmName: typed } });
        setDone(`Deleted: ${r.deleted.posts} posts, ${r.deleted.files} media files, ${r.deleted.connections} connections (${r.deleted.revokedTokens} tokens revoked at LinkedIn).`);
        setTyped("");
      })}>Delete workspace permanently</Button>
      {done && <p role="status" className="mt-2 text-sm text-ok">{done}</p>}
      <ErrorText error={error} />
    </Card>
  );
}
