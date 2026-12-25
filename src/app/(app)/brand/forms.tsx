"use client";
import { useState } from "react";
import { Button } from "@/components/ui";
import { Form, ErrorText, useAction, useApi } from "@/components/client";

const lines = (s: string) => s.split("\n").map((x) => x.trim()).filter(Boolean);

export function Guidelines({ workspaceId, initial }: { workspaceId: string; initial: { accentColor: string; secondaryColor: string; fontStyle: string; visualDos: string; visualDonts: string; tone: string } }) {
  const api = useApi();
  const { run, busy, error } = useAction();
  const [f, setF] = useState(initial);
  return (
    <Form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void run(() => api(`/api/workspaces/${workspaceId}`, { method: "PATCH", body: { brand: { accentColor: f.accentColor, secondaryColor: f.secondaryColor, fontStyle: f.fontStyle, tone: f.tone, visualDos: lines(f.visualDos).slice(0, 15), visualDonts: lines(f.visualDonts).slice(0, 15) } } })); }}>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 [&>*]:min-w-0">
        <label className="label">Accent colour<input className="input !p-1" type="color" value={f.accentColor} onChange={(e) => setF({ ...f, accentColor: e.target.value.toUpperCase() })} /></label>
        <label className="label">Secondary colour<input className="input !p-1" type="color" value={f.secondaryColor} onChange={(e) => setF({ ...f, secondaryColor: e.target.value.toUpperCase() })} /></label>
        <label className="label">Typography<select className="input" value={f.fontStyle} onChange={(e) => setF({ ...f, fontStyle: e.target.value })}><option value="modern">Modern</option><option value="classic">Classic</option><option value="playful">Playful</option><option value="technical">Technical</option></select></label>
      </div>
      <label className="label">Tone of voice<input className="input" maxLength={120} value={f.tone} onChange={(e) => setF({ ...f, tone: e.target.value })} placeholder="Practical, warm, no hype" /></label>
      <div className="grid gap-3 sm:grid-cols-2 [&>*]:min-w-0">
        <label className="label">Do (one per line)<textarea className="input !min-h-[90px]" value={f.visualDos} onChange={(e) => setF({ ...f, visualDos: e.target.value })} placeholder={"Use real product photos\nPlenty of white space"} /></label>
        <label className="label">Don&apos;t (one per line)<textarea className="input !min-h-[90px]" value={f.visualDonts} onChange={(e) => setF({ ...f, visualDonts: e.target.value })} placeholder={"No stock-photo handshakes\nNo neon gradients"} /></label>
      </div>
      <Button variant="primary" disabled={busy}>Save guidelines</Button>
      <ErrorText error={error} />
    </Form>
  );
}

export function AudienceForm() {
  const api = useApi();
  const { run, busy, error } = useAction();
  const empty = { name: "", description: "", locations: "", ageRange: "", interests: "", platforms: [] as string[], isPrimary: false };
  const [f, setF] = useState(empty);
  const list = (s: string) => s.split(",").map((x) => x.trim()).filter(Boolean);
  return (
    <Form className="grid gap-3 md:grid-cols-2 [&>*]:min-w-0" onSubmit={(e) => { e.preventDefault(); void run(async () => {
      await api("/api/audiences", { body: { name: f.name, description: f.description, locations: list(f.locations), ageRange: f.ageRange || null, interests: list(f.interests), platforms: f.platforms, isPrimary: f.isPrimary } });
      setF(empty);
    }); }}>
      <label className="label">Name<input className="input" required maxLength={80} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="Lagos small-business owners" /></label>
      <label className="label">Age range<input className="input" value={f.ageRange} onChange={(e) => setF({ ...f, ageRange: e.target.value })} placeholder="25-44 or 18+" /></label>
      <label className="label md:col-span-2">Description<textarea className="input !min-h-[70px]" maxLength={1000} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></label>
      <label className="label">Locations (comma-separated)<input className="input" value={f.locations} onChange={(e) => setF({ ...f, locations: e.target.value })} placeholder="Lagos, Abuja" /></label>
      <label className="label">Interests (comma-separated)<input className="input" value={f.interests} onChange={(e) => setF({ ...f, interests: e.target.value })} placeholder="bookkeeping, pricing" /></label>
      <fieldset className="md:col-span-2"><legend className="label">Where they are</legend><div className="flex flex-wrap gap-1.5">{["linkedin", "instagram", "youtube", "facebook", "tiktok"].map((p) => { const on = f.platforms.includes(p); return (
        <button key={p} type="button" aria-pressed={on} onClick={() => setF({ ...f, platforms: on ? f.platforms.filter((x) => x !== p) : [...f.platforms, p] })} className={`min-h-9 rounded-full border px-3 text-xs font-semibold capitalize ${on ? "border-ember bg-ember/15 text-ember" : "border-line text-muted"}`}>{p}</button>); })}</div></fieldset>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="size-5 accent-[#FF6A27]" checked={f.isPrimary} onChange={(e) => setF({ ...f, isPrimary: e.target.checked })} /> Primary audience</label>
      <div className="md:col-span-2"><Button variant="primary" disabled={busy || !f.name.trim()}>Add audience</Button><ErrorText error={error} /></div>
    </Form>
  );
}

export function DeleteAudience({ id }: { id: string }) {
  const api = useApi();
  const { run, busy } = useAction();
  return <Button size="sm" disabled={busy} onClick={() => run(() => api(`/api/audiences/${id}`, { method: "DELETE" }))}>Remove</Button>;
}
