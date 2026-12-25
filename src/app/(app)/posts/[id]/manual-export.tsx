"use client";
import { useState } from "react";
import { Button } from "@/components/ui";
import { Form, ErrorText, useAction, useApi } from "@/components/client";

/** Compliant manual publishing: the owner posts in the TikTok app, then records the link (owner-verified evidence). */
export function ManualExport({ postId, videoUrl, caption }: { postId: string; videoUrl: string; caption: string }) {
  const api = useApi();
  const { run, busy, error } = useAction();
  const [link, setLink] = useState("");
  const [copied, setCopied] = useState(false);
  return (
    <div className="mb-3 rounded-[12px] border border-ember/40 bg-ember/5 p-3 text-sm">
      <p className="font-semibold">Publish it yourself in TikTok</p>
      <ol className="mt-1 list-decimal space-y-1 pl-5 text-muted">
        <li>Download the video and copy the caption.</li>
        <li>Post it in the TikTok app, choosing privacy, interactions and disclosure there.</li>
        <li>Paste the TikTok video link here so Torch Growth can track it.</li>
      </ol>
      <div className="mt-2 flex flex-wrap gap-2">
        <Button asChild size="sm"><a href={videoUrl} download>Download video</a></Button>
        <Button size="sm" type="button" onClick={async () => { await navigator.clipboard.writeText(caption); setCopied(true); }}>{copied ? "Caption copied" : "Copy caption"}</Button>
      </div>
      <Form className="mt-2 flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); void run(() => api(`/api/posts/${postId}/manual-published`, { body: { link } })); }}>
        <label className="sr-only" htmlFor="tt-link">TikTok video link</label>
        <input id="tt-link" className="input min-w-0 flex-1" placeholder="https://www.tiktok.com/@you/video/…" value={link} onChange={(e) => setLink(e.target.value)} />
        <Button size="sm" variant="primary" disabled={busy || link.length < 10}>I posted it</Button>
      </Form>
      <ErrorText error={error} />
    </div>
  );
}
