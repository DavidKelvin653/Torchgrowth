"use client";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowDown, ArrowUp, Plus, Trash2 } from "lucide-react";
import { Badge, Button, Card, CardTitle, cn } from "@/components/ui";
import { Form, ErrorText, useAction, useApi } from "@/components/client";

type Media = { id: string; kind: string; original_name: string | null; width: number | null; height: number | null; duration_ms: number | null };
type TextLayer = { id: string; type: "text"; text: string; style: "headline" | "body" | "caption" | "cta"; position: "top" | "center" | "bottom"; animation: "none" | "fade" | "slide_up"; startMs: number; color?: string };
type ImageLayer = { id: string; type: "image"; assetId: string; position: "top" | "center" | "bottom"; widthPct: number; animation: "none" | "fade" | "slide_up"; startMs: number };
type Scene = { id: string; durationMs: number; background: { type: "color"; color: string } | { type: "image"; assetId: string } | { type: "video"; assetId: string; startMs: number }; layers: (TextLayer | ImageLayer)[]; subtitle?: string; transition: "cut" | "fade" | "slide"; showLogo: boolean };
type Timeline = { preset: string; scenes: Scene[]; audio: { musicAssetId: string | null; musicVolume: number; voiceoverAssetId: string | null; voiceVolume: number; voiceConsent: boolean }; subtitles: { burnIn: boolean }; translations: Record<string, Record<string, string>> };
type Render = { id: string; language: string | null; preset: string; status: string; error: string | null; assetId: string; stale: boolean; createdAt: string; hasSrt: boolean };

const label = (m: Media) => `${m.original_name ?? m.kind}${m.width ? ` (${m.width}×${m.height}${m.duration_ms ? `, ${Math.round(m.duration_ms / 1000)}s` : ""})` : m.duration_ms ? ` (${Math.round(m.duration_ms / 1000)}s)` : ""}`;
const newId = (prefix: string, taken: string[]) => { let i = taken.length; while (taken.includes(`${prefix}${i}`)) i++; return `${prefix}${i}`; };

export function NewFromTemplate({ templates, products, videos }: { templates: { id: string; label: string }[]; products: { id: string; name: string }[]; videos: Media[] }) {
  const api = useApi();
  const router = useRouter();
  const { run, busy, error } = useAction();
  const [f, setF] = useState({ template: "product_showcase", preset: "vertical", productId: products[0]?.id ?? "", headline: "", points: "", cta: "", recordings: [] as string[] });
  const needsProduct = f.template === "product_showcase";
  return (
    <Form className="space-y-2.5" onSubmit={(e) => { e.preventDefault(); void run(async () => {
      const r = await api<{ id: string }>("/api/commercials", { body: { template: f.template, preset: f.preset, productId: f.productId || null, headline: f.headline || undefined, points: f.points.split("\n").map((x) => x.trim()).filter(Boolean).slice(0, 5), cta: f.cta || undefined, recordingAssetIds: f.recordings } });
      router.push(`/commercial?p=${r.id}`);
    }, { refresh: false }); }}>
      <label className="label">Template<select className="input" value={f.template} onChange={(e) => setF({ ...f, template: e.target.value })}>{templates.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}</select></label>
      <label className="label">Format<select className="input" value={f.preset} onChange={(e) => setF({ ...f, preset: e.target.value })}><option value="vertical">Vertical 9:16</option><option value="square">Square 1:1</option><option value="portrait">Portrait 4:5</option><option value="landscape">Landscape 16:9</option></select></label>
      {(needsProduct || f.template === "app_demo") && <label className="label">Product{needsProduct ? "" : " (optional)"}<select className="input" value={f.productId} onChange={(e) => setF({ ...f, productId: e.target.value })}><option value="">None</option>{products.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>}
      {!needsProduct && <label className="label">Headline<input className="input" maxLength={120} value={f.headline} onChange={(e) => setF({ ...f, headline: e.target.value })} /></label>}
      {!needsProduct && <label className="label">{f.template === "app_demo" ? "Caption per recording" : "Points"} (one per line)<textarea className="input !min-h-[80px]" value={f.points} onChange={(e) => setF({ ...f, points: e.target.value })} /></label>}
      {f.template === "app_demo" && <fieldset><legend className="label">Your screen recordings</legend>
        {videos.length ? <div className="max-h-40 space-y-1 overflow-y-auto text-sm">{videos.map((v) => <label key={v.id} className="flex min-w-0 items-center gap-2"><input type="checkbox" className="size-5 shrink-0 accent-[#FF6A27]" checked={f.recordings.includes(v.id)} onChange={(e) => setF({ ...f, recordings: e.target.checked ? [...f.recordings, v.id].slice(0, 5) : f.recordings.filter((x) => x !== v.id) })} /><span className="truncate">{label(v)}</span></label>)}</div>
          : <p className="text-xs text-muted">Upload a screen recording in Products &amp; Media first.</p>}</fieldset>}
      <label className="label">Call to action (optional)<input className="input" maxLength={40} value={f.cta} onChange={(e) => setF({ ...f, cta: e.target.value })} placeholder="Learn more" /></label>
      <Button variant="primary" className="w-full" disabled={busy}>Create</Button>
      <ErrorText error={error} />
    </Form>
  );
}

export function Editor({ project, renders, media, presets }: { project: { id: string; name: string; version: number; timeline: Timeline }; renders: Render[]; media: Media[]; presets: { id: string; label: string }[] }) {
  const api = useApi();
  const router = useRouter();
  const { run, busy, error } = useAction();
  const [name, setName] = useState(project.name);
  const [t, setT] = useState<Timeline>(project.timeline);
  const [dirty, setDirty] = useState(false);
  const [lang, setLang] = useState("");
  const [newLang, setNewLang] = useState("");
  const [renderPreset, setRenderPreset] = useState(project.timeline.preset);
  const images = media.filter((m) => m.kind.includes("image"));
  const videos = media.filter((m) => m.kind.includes("video"));
  const audio = media.filter((m) => m.kind === "audio");
  const update = (fn: (x: Timeline) => Timeline) => { setT((x) => fn(structuredClone(x))); setDirty(true); };
  const scene = (i: number, fn: (s: Scene) => void) => update((x) => { fn(x.scenes[i]!); return x; });
  const totalSec = t.scenes.reduce((n, s) => n + s.durationMs, 0) / 1000;
  const working = renders.some((r) => r.status === "queued");
  useEffect(() => { if (!working) return; const h = setInterval(() => router.refresh(), 4000); return () => clearInterval(h); }, [working, router]);

  const save = () => run(async () => { await api(`/api/commercials/${project.id}`, { method: "PUT", body: { name, timeline: t } }); setDirty(false); });
  const render = (language: string | null) => run(async () => { if (dirty) { await api(`/api/commercials/${project.id}`, { method: "PUT", body: { name, timeline: t } }); setDirty(false); } await api(`/api/commercials/${project.id}/render`, { body: { language, preset: renderPreset } }); });
  const textKeys = t.scenes.flatMap((s) => [...s.layers.filter((l): l is TextLayer => l.type === "text").map((l) => ({ key: `${s.id}.${l.id}`, src: l.text })), ...(s.subtitle ? [{ key: `${s.id}.subtitle`, src: s.subtitle }] : [])]);

  return (
    <div className="min-w-0 space-y-4">
      <Card>
        <div className="flex flex-wrap items-end gap-2">
          <label className="label min-w-0 flex-1">Name<input className="input" maxLength={120} value={name} onChange={(e) => { setName(e.target.value); setDirty(true); }} /></label>
          <label className="label">Format<select className="input" value={t.preset} onChange={(e) => update((x) => ({ ...x, preset: e.target.value }))}>{presets.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}</select></label>
          <Button variant="primary" disabled={busy || !dirty} onClick={save}>{dirty ? "Save changes" : "Saved"}</Button>
        </div>
        <p className="mt-2 text-xs text-muted">{t.scenes.length} scenes · about {totalSec.toFixed(1)} s (max 3 min). Text that does not fit is reported at render time instead of being cut.</p>
        <ErrorText error={error} />
      </Card>

      <div className="space-y-3">{t.scenes.map((s, i) => (
        <Card key={s.id} className="!p-3">
          <div className="flex flex-wrap items-center gap-2">
            <b className="text-sm">Scene {i + 1}</b>
            <label className="flex items-center gap-1 text-xs text-muted">Seconds<input className="input !h-8 !min-h-8 !w-16 !py-0 text-xs" type="number" min={1} max={20} step={0.5} value={s.durationMs / 1000} onChange={(e) => scene(i, (x) => { x.durationMs = Math.round(Math.min(20, Math.max(1, Number(e.target.value))) * 1000); })} /></label>
            {i > 0 && <label className="flex items-center gap-1 text-xs text-muted">Transition<select className="input !h-8 !min-h-8 !w-auto !py-0 text-xs" value={s.transition} onChange={(e) => scene(i, (x) => { x.transition = e.target.value as Scene["transition"]; })}><option value="fade">Fade</option><option value="slide">Slide</option><option value="cut">Cut</option></select></label>}
            <label className="flex items-center gap-1 text-xs text-muted"><input type="checkbox" className="size-4 accent-[#FF6A27]" checked={s.showLogo} onChange={(e) => scene(i, (x) => { x.showLogo = e.target.checked; })} /> Logo</label>
            <span className="ml-auto flex gap-1">
              <Button size="sm" aria-label="Move up" disabled={i === 0} onClick={() => update((x) => { [x.scenes[i - 1], x.scenes[i]] = [x.scenes[i]!, x.scenes[i - 1]!]; return x; })}><ArrowUp size={14} /></Button>
              <Button size="sm" aria-label="Move down" disabled={i === t.scenes.length - 1} onClick={() => update((x) => { [x.scenes[i + 1], x.scenes[i]] = [x.scenes[i]!, x.scenes[i + 1]!]; return x; })}><ArrowDown size={14} /></Button>
              <Button size="sm" aria-label="Delete scene" disabled={t.scenes.length === 1} onClick={() => update((x) => ({ ...x, scenes: x.scenes.filter((_, k) => k !== i) }))}><Trash2 size={14} /></Button>
            </span>
          </div>
          <div className="mt-2 grid gap-2 sm:grid-cols-3 [&>*]:min-w-0">
            <label className="label">Background<select className="input" value={s.background.type} onChange={(e) => scene(i, (x) => { const v = e.target.value; x.background = v === "color" ? { type: "color", color: "#0B0D10" } : v === "image" ? { type: "image", assetId: images[0]?.id ?? "" } : { type: "video", assetId: videos[0]?.id ?? "", startMs: 0 }; })}>
              <option value="color">Colour</option><option value="image" disabled={!images.length}>Image</option><option value="video" disabled={!videos.length}>Video / screen recording</option></select></label>
            {s.background.type === "color" ? <label className="label">Colour<input className="input !p-1" type="color" value={s.background.color} onChange={(e) => scene(i, (x) => { x.background = { type: "color", color: e.target.value.toUpperCase() }; })} /></label>
              : <label className="label sm:col-span-2">{s.background.type === "image" ? "Image" : "Video"}<select className="input" value={s.background.assetId} onChange={(e) => scene(i, (x) => { (x.background as { assetId: string }).assetId = e.target.value; })}>{(s.background.type === "image" ? images : videos).map((m) => <option key={m.id} value={m.id}>{label(m)}</option>)}</select></label>}
          </div>
          <ul className="mt-2 space-y-2">{s.layers.map((l, k) => (
            <li key={l.id} className="rounded-[10px] border border-line p-2">
              <div className="grid gap-2 sm:grid-cols-[1fr_auto_auto_auto_auto] [&>*]:min-w-0">
                {l.type === "text"
                  ? <input className="input" aria-label="Text" maxLength={220} value={l.text} onChange={(e) => scene(i, (x) => { (x.layers[k] as TextLayer).text = e.target.value; })} />
                  : <select className="input" aria-label="Image" value={l.assetId} onChange={(e) => scene(i, (x) => { (x.layers[k] as ImageLayer).assetId = e.target.value; })}>{images.map((m) => <option key={m.id} value={m.id}>{label(m)}</option>)}</select>}
                {l.type === "text" && <select className="input !w-auto" aria-label="Style" value={l.style} onChange={(e) => scene(i, (x) => { (x.layers[k] as TextLayer).style = e.target.value as TextLayer["style"]; })}><option value="headline">Headline</option><option value="body">Body</option><option value="caption">Caption</option><option value="cta">Button</option></select>}
                {l.type === "image" && <select className="input !w-auto" aria-label="Size" value={l.widthPct} onChange={(e) => scene(i, (x) => { (x.layers[k] as ImageLayer).widthPct = Number(e.target.value); })}>{[30, 45, 60, 80, 100].map((v) => <option key={v} value={v}>{v}% wide</option>)}</select>}
                <select className="input !w-auto" aria-label="Position" value={l.position} onChange={(e) => scene(i, (x) => { x.layers[k]!.position = e.target.value as TextLayer["position"]; })}><option value="top">Top</option><option value="center">Centre</option><option value="bottom">Bottom</option></select>
                <select className="input !w-auto" aria-label="Animation" value={l.animation} onChange={(e) => scene(i, (x) => { x.layers[k]!.animation = e.target.value as TextLayer["animation"]; })}><option value="fade">Fade in</option><option value="slide_up">Slide up</option><option value="none">No animation</option></select>
                <Button size="sm" aria-label="Remove layer" onClick={() => scene(i, (x) => { x.layers.splice(k, 1); })}><Trash2 size={14} /></Button>
              </div>
            </li>
          ))}</ul>
          <div className="mt-2 flex flex-wrap gap-2">
            <Button size="sm" disabled={s.layers.length >= 6} onClick={() => scene(i, (x) => { x.layers.push({ id: newId("t", x.layers.map((y) => y.id)), type: "text", text: "Your text", style: "body", position: "center", animation: "fade", startMs: 0 }); })}><Plus size={14} /> Text</Button>
            <Button size="sm" disabled={s.layers.length >= 6 || !images.length} onClick={() => scene(i, (x) => { x.layers.push({ id: newId("i", x.layers.map((y) => y.id)), type: "image", assetId: images[0]!.id, position: "center", widthPct: 60, animation: "fade", startMs: 0 }); })}><Plus size={14} /> Image</Button>
          </div>
          <label className="label mt-2">Subtitle / spoken line (optional)<input className="input" maxLength={200} value={s.subtitle ?? ""} onChange={(e) => scene(i, (x) => { x.subtitle = e.target.value || undefined; })} /></label>
        </Card>
      ))}
        <Button disabled={t.scenes.length >= 20} onClick={() => update((x) => ({ ...x, scenes: [...x.scenes, { id: newId("s", x.scenes.map((y) => y.id)), durationMs: 3000, background: { type: "color", color: "#0B0D10" }, layers: [], transition: "fade", showLogo: false }] }))}><Plus size={16} /> Add scene</Button>
      </div>

      <Card>
        <CardTitle title="Audio" subtitle="Only tracks you own or licensed. Music is lowered automatically under a voiceover." />
        <div className="grid gap-2 sm:grid-cols-2 [&>*]:min-w-0">
          <label className="label">Music<select className="input" value={t.audio.musicAssetId ?? ""} onChange={(e) => update((x) => ({ ...x, audio: { ...x.audio, musicAssetId: e.target.value || null } }))}><option value="">None</option>{audio.map((m) => <option key={m.id} value={m.id}>{label(m)}</option>)}</select></label>
          <label className="label">Music volume {Math.round(t.audio.musicVolume * 100)}%<input type="range" min={0} max={100} value={Math.round(t.audio.musicVolume * 100)} onChange={(e) => update((x) => ({ ...x, audio: { ...x.audio, musicVolume: Number(e.target.value) / 100 } }))} className="w-full accent-[#FF6A27]" /></label>
          <label className="label">Voiceover<select className="input" value={t.audio.voiceoverAssetId ?? ""} onChange={(e) => update((x) => ({ ...x, audio: { ...x.audio, voiceoverAssetId: e.target.value || null } }))}><option value="">None</option>{audio.map((m) => <option key={m.id} value={m.id}>{label(m)}</option>)}</select></label>
          <label className="label">Voice volume {Math.round(t.audio.voiceVolume * 100)}%<input type="range" min={0} max={150} value={Math.round(t.audio.voiceVolume * 100)} onChange={(e) => update((x) => ({ ...x, audio: { ...x.audio, voiceVolume: Number(e.target.value) / 100 } }))} className="w-full accent-[#FF6A27]" /></label>
        </div>
        {t.audio.voiceoverAssetId && <label className="mt-2 flex items-start gap-2 text-sm"><input type="checkbox" className="mt-0.5 size-5 accent-[#FF6A27]" checked={t.audio.voiceConsent} onChange={(e) => update((x) => ({ ...x, audio: { ...x.audio, voiceConsent: e.target.checked } }))} /> This voiceover is my own voice, or I have the speaker&apos;s permission to use it in advertising.</label>}
        <label className="mt-2 flex items-center gap-2 text-sm"><input type="checkbox" className="size-5 accent-[#FF6A27]" checked={t.subtitles.burnIn} onChange={(e) => update((x) => ({ ...x, subtitles: { burnIn: e.target.checked } }))} /> Burn subtitles into the video (an .srt file is always produced)</label>
      </Card>

      <Card>
        <CardTitle title="Languages" subtitle="Add your own translations; each language renders as a separate video with its own subtitles." />
        <div className="flex flex-wrap items-end gap-2">
          <label className="label">Language code<input className="input !w-28" value={newLang} onChange={(e) => setNewLang(e.target.value.trim())} placeholder="fr, yo, pt-BR" /></label>
          <Button size="sm" disabled={!/^[a-z]{2}(-[A-Z]{2})?$/.test(newLang) || Boolean(t.translations[newLang])} onClick={() => { update((x) => ({ ...x, translations: { ...x.translations, [newLang]: {} } })); setLang(newLang); setNewLang(""); }}>Add language</Button>
          {Object.keys(t.translations).map((l) => <button key={l} type="button" onClick={() => setLang(l)} className={cn("min-h-9 rounded-full border px-3 text-xs", lang === l ? "border-ember text-ember" : "border-line text-muted")}>{l}</button>)}
        </div>
        {lang && t.translations[lang] && <div className="mt-3 space-y-2">{textKeys.map((k) => (
          <label key={k.key} className="label"><span className="font-normal text-muted">{k.src}</span><input className="input" maxLength={220} value={t.translations[lang]![k.key] ?? ""} onChange={(e) => update((x) => { x.translations[lang]![k.key] = e.target.value; if (!e.target.value) delete x.translations[lang]![k.key]; return x; })} /></label>
        ))}</div>}
      </Card>

      <Card>
        <CardTitle title="Render" subtitle="Runs on the server worker; a 30-second 1080p video takes about a minute." />
        <div className="flex flex-wrap items-end gap-2">
          <label className="label">Export size<select className="input" value={renderPreset} onChange={(e) => setRenderPreset(e.target.value)}>{presets.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}</select></label>
          <Button variant="primary" disabled={busy} onClick={() => render(null)}>Render</Button>
          {Object.keys(t.translations).map((l) => <Button key={l} disabled={busy} onClick={() => render(l)}>Render {l}</Button>)}
        </div>
        {renders.length > 0 && <ul className="mt-3 space-y-2">{renders.map((r) => (
          <li key={r.id} className="rounded-[12px] border border-line p-3 text-sm">
            <p className="flex flex-wrap items-center gap-2"><Badge tone={r.status === "done" ? "ok" : r.status === "failed" ? "bad" : "info"}>{r.status === "queued" ? "rendering…" : r.status}</Badge><span>{r.preset}{r.language ? ` · ${r.language}` : ""}</span>{r.stale && <Badge>older version</Badge>}
              {r.status === "done" && <><a className="text-ember underline" href={`/api/assets/${r.assetId}/file`} download>Download MP4</a>{r.hasSrt && <a className="text-ember underline" href={`/api/commercials/renders/${r.id}/srt`}>Subtitles (.srt)</a>}</>}</p>
            {r.error && <p className="mt-1 text-xs text-bad">{r.error}</p>}
            {r.status === "done" && <video src={`/api/assets/${r.assetId}/file`} controls className="mt-2 max-h-[360px] w-full rounded-[10px] bg-black" />}
          </li>
        ))}</ul>}
        <p className="mt-2 text-xs text-muted">Finished videos appear in Products &amp; Media and can be used in the YouTube, Instagram, Facebook and TikTok studios.</p>
      </Card>
    </div>
  );
}
