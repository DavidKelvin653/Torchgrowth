"use client";
import { useState } from "react";
import { Button } from "@/components/ui";
import { Form, ErrorText, useAction, useApi } from "@/components/client";

export function AddMemory({ kinds }: { kinds: string[] }) {
  const api = useApi();
  const { run, busy, error } = useAction();
  const [kind, setKind] = useState("preference");
  const [content, setContent] = useState("");
  const [pinned, setPinned] = useState(false);
  return (
    <Form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void run(async () => { await api("/api/memory", { body: { kind, content, pinned, importance: 4 } }); setContent(""); }); }}>
      <label className="label">Type<select className="input" value={kind} onChange={(e) => setKind(e.target.value)}>{kinds.map((k) => <option key={k} value={k}>{k}</option>)}</select></label>
      <label className="label">What should the agents know?<textarea className="input !min-h-[90px]" maxLength={1200} value={content} onChange={(e) => setContent(e.target.value)} placeholder="e.g. Never post on Sundays. Our audience is small-business owners in Lagos." /></label>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="size-5 accent-[#FF6A27]" checked={pinned} onChange={(e) => setPinned(e.target.checked)} /> Pin (always included)</label>
      <Button variant="primary" disabled={busy || content.trim().length < 3}>Save</Button>
      <ErrorText error={error} />
    </Form>
  );
}

export function MemoryActions({ id, pinned }: { id: string; pinned: boolean }) {
  const api = useApi();
  const { run, busy, error } = useAction();
  return (
    <div className="mt-2 flex gap-2">
      <Button size="sm" disabled={busy} onClick={() => run(() => api(`/api/memory/${id}`, { method: "PATCH", body: { pinned: !pinned } }))}>{pinned ? "Unpin" : "Pin"}</Button>
      <Button size="sm" disabled={busy} onClick={() => run(() => api(`/api/memory/${id}`, { method: "DELETE" }))}>Delete</Button>
      <ErrorText error={error} />
    </div>
  );
}
