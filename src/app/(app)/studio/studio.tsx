"use client";
import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { Bookmark, CalendarDays, Ellipsis, Heart, ImagePlus, MessageCircle, Monitor, Send, Smartphone, Sparkles, ThumbsUp, Wand2, X } from "lucide-react";
import { Badge, Button, cn } from "@/components/ui";
import { ErrorText, useAction, useApi } from "@/components/client";
import { Brand, Panel } from "@/components/screen";
import { marksOf, type Mark } from "@/components/brand-paths";
import { UploadForm } from "../library/library";

export type StudioInit = { postId?: string; status?: string; connectionId?: string; productId?: string | null; caption?: string; hashtags?: string[]; mediaAssetId?: string | null; more?: string[]; includeProductUrl?: boolean; angle?: string };
type Conn = { id: string; name: string; handle: string | null; provider: string; status: string; isMock: boolean; avatarUrl: string | null };
type Product = { id: string; name: string; url: string | null; urlConfirmed: boolean; hasCover: boolean };
type Asset = { id: string; kind: string; original_name: string | null; width: number | null; height: number | null; template_id: string | null };
type Check = { ok: boolean; errors: string[]; warnings: string[]; length: number; preview: string };

const ANGLES = [
  ["book-feature", "Book / product feature"], ["educational-insight", "Educational insight"], ["practical-tip", "Practical tip"], ["product-benefit", "Product benefit"],
  ["problem-solution", "Problem → solution"], ["factual-offer", "Approved factual offer"], ["professional-cta", "Professional call to action"],
] as const;
const TEMPLATES = [["book-spotlight", "Book spotlight (needs cover)"], ["educational-tip", "Educational tip"], ["product-offer", "Product offer"]] as const;
/** These two ask for answers that only their own page has. */
const OWN: Record<string, string> = { youtube: "/youtube", tiktok: "/tiktok" };
const ALL: Mark[] = ["instagram", "facebook", "linkedin", "tiktok", "youtube", "x"], LABEL: Record<string, string> = { instagram: "Instagram", facebook: "Facebook", linkedin: "LinkedIn", youtube: "YouTube", tiktok: "TikTok" };

export function Studio({ connections, products, assets, audio, ai, init, start, approve }: { /** The first time that is suggested, in the time zone of the business. */ start: string; /** May this person approve and schedule? */ approve: boolean; connections: Conn[]; products: Product[]; assets: Asset[]; audio: { id: string; name: string }[]; ai: { configured: boolean; label: string }; init: StudioInit | null }) {
  const api = useApi();
  const router = useRouter();
  const { run, busy, error } = useAction();
  const usable = connections.filter((c) => c.status === "ACTIVE");
  const [chosen, setChosen] = useState<string[]>([init?.connectionId ?? usable.find((c) => !OWN[c.provider])?.id ?? ""].filter(Boolean)), [shown, setShown] = useState(""), [at, setAt] = useState(start), [phone, setPhone] = useState(false), [adding, setAdding] = useState(false), [look, setLook] = useState(0), [results, setResults] = useState<{ name: string; id: string | null; text: string; ok: boolean }[]>([]);
  const [productId, setProductId] = useState<string>(init?.productId ?? "");
  const [angle, setAngle] = useState<string>(init?.angle ?? "book-feature");
  const [variant, setVariant] = useState(0);
  const [caption, setCaption] = useState(init?.caption ?? "");
  const [hashtags, setHashtags] = useState((init?.hashtags ?? []).join(" "));
  const [includeUrl, setIncludeUrl] = useState(init?.includeProductUrl ?? true);
  const kindOf = (id: string) => assets.find((a) => a.id === id)?.kind ?? "rendered_image";
  const [media, setMedia] = useState<{ id: string; kind: string }[]>([init?.mediaAssetId, ...(init?.more ?? [])].filter((x): x is string => Boolean(x)).map((id) => ({ id, kind: kindOf(id) })));
  const use = (id: string | null, kind: string) => { setMedia(id ? [{ id, kind }] : []); setLook(0); }, mediaKind = media[0]?.kind ?? null, seen = media[Math.min(look, media.length - 1)];
  const [g, setG] = useState({ templateId: "educational-tip", headline: "", subheadline: "", benefits: "", cta: "", size: "square" });
  const [source, setSource] = useState<"manual" | "template" | "ai">("manual");
  const [check, setCheck] = useState<Check | null>(null);
  const [notes, setNotes] = useState<string[]>([]);
  const product = products.find((p) => p.id === productId);
  const picked = connections.filter((c) => chosen.includes(c.id)), conn = picked.find((c) => c.id === shown) ?? picked[0], limit = picked.some((c) => c.provider === "instagram") ? 2200 : 3000;
  const destinationUrl = product && includeUrl && product.url && product.urlConfirmed ? product.url : null;
  const tags = useMemo(() => hashtags.split(/[\s,]+/).filter(Boolean), [hashtags]);

  useEffect(() => {
    const t = setTimeout(async () => {
      if (!caption.trim()) return setCheck(null);
      try { setCheck(await api<Check>("/api/content/check", { body: { caption, hashtags: tags, destinationUrl } })); } catch { /* shown on save */ }
    }, 350);
    return () => clearTimeout(t);
  }, [caption, tags, destinationUrl, api]);

  const generate = () => run(async () => {
    const r = await api<{ draft: { caption: string; hashtags: string[]; headline: string; subheadline: string; benefits: string[]; cta: string; templateId: string; mediaAssetId: string | null; source: "ai" | "template"; renderWarnings: string[] } }>(
      "/api/content/generate", { body: { productId, angle, variant, withGraphic: true } });
    const d = r.draft;
    setCaption(d.caption); setHashtags(d.hashtags.join(" ")); setSource(d.source);
    setG({ templateId: d.templateId, headline: d.headline, subheadline: d.subheadline, benefits: d.benefits.join("\n"), cta: d.cta, size: "square" });
    use(d.mediaAssetId, "rendered_image");
    setNotes([d.source === "ai" ? "Generated by the configured AI model from approved facts. Review carefully." : "Written by deterministic templates from approved facts only.", ...d.renderWarnings]);
    setVariant((v) => v + 1);
  }, { refresh: false });

  const render = () => run(async () => {
    const r = await api<{ assetId: string; warnings: string[] }>("/api/content/render", { body: { templateId: g.templateId, productId: productId || null, headline: g.headline, subheadline: g.subheadline || undefined, benefits: g.benefits.split("\n").map((s) => s.trim()).filter(Boolean).slice(0, 3), cta: g.cta || undefined, size: g.size } });
    use(r.assetId, "rendered_image"); setNotes(r.warnings);
  }, { refresh: false });

  const [videoNote, setVideoNote] = useState<string | null>(null);
  const [motion, setMotion] = useState(true);
  const [audioId, setAudioId] = useState("");
  const [slides, setSlides] = useState<string[]>([]);
  const makeCarousel = () => run(async () => {
    const points = g.benefits.split("\n").map((x) => x.trim()).filter(Boolean).slice(0, 8);
    const r = await api<{ documentAssetId: string; slideAssetIds: string[]; pages: number }>("/api/content/carousel", { body: { productId: productId || null, title: g.headline, subtitle: g.subheadline || undefined, points, cta: g.cta || undefined } });
    use(r.documentAssetId, "rendered_document"); setSlides(r.slideAssetIds);
    setVideoNote(`Carousel ready: ${r.pages}-page PDF document post. Swipe through the preview.`);
  }, { refresh: false });
  const makeVideo = () => run(async () => {
    const r = await api<{ assetId: string }>("/api/content/render-video", { body: { productId: productId || null, headline: g.headline, subheadline: g.subheadline || undefined, benefits: g.benefits.split("\n").map((x) => x.trim()).filter(Boolean).slice(0, 3), cta: g.cta || undefined, motion, audioAssetId: audioId || null } });
    setVideoNote("Rendering on the server worker (usually under a minute)…");
    for (let i = 0; i < 120; i++) {
      await new Promise((res) => setTimeout(res, 2000));
      const a = await api<{ asset: { validation_status: string; validation_error: string | null; duration_ms: number | null } }>(`/api/assets/${r.assetId}`);
      if (a.asset.validation_status === "VALID") {
        use(r.assetId, "rendered_video");
        setVideoNote(`Template video ready (${Math.round((a.asset.duration_ms ?? 0) / 1000)} s, no audio). Review it in the preview.`);
        return;
      }
      if (a.asset.validation_status === "INVALID") { setVideoNote(null); throw new Error(a.asset.validation_error ?? "Video render failed"); }
    }
    setVideoNote("Still rendering. Check Products & Media shortly.");
  }, { refresh: false });

  const input = (c: Conn) => { const first = media[0], ig = c.provider === "instagram" && first; return { connectionId: c.id, productId: productId || null, caption, hashtags: tags, mediaAssetId: first?.id ?? null, includeProductUrl: includeUrl, source, angle: productId ? angle : undefined, templateId: mediaKind === "rendered_image" && source !== "manual" ? g.templateId : undefined, altText: g.headline ? `${g.headline}. ${g.subheadline}`.trim() : undefined,
    ...(ig ? { platformOptions: media.length > 1 ? { mediaType: "CAROUSEL", carouselAssetIds: media.slice(1).map((m) => m.id) } : { mediaType: first.kind.includes("video") ? "REELS" : "IMAGE" } } : {}) }; };
  const save = () => run(async () => {
    if (init?.postId) { await api(`/api/posts/${init.postId}`, { method: "PATCH", body: input(conn!) }); return router.push(`/posts/${init.postId}`); }
    const made: string[] = []; for (const c of picked) made.push((await api<{ id: string }>("/api/posts", { body: input(c) })).id);
    router.push(made.length === 1 ? `/posts/${made[0]}` : "/studio?tab=scheduled");
  }, { refresh: false });
  /** One tap approves exactly what the preview shows, for each chosen account. What one account refuses stays a draft and says why. */
  const schedule = () => run(async () => {
    const out: typeof results = []; for (const c of picked) { let id: string | null = null; try {
      id = (await api<{ id: string }>("/api/posts", { body: input(c) })).id; const p = await api<{ post: { latest_revision_id: string } }>(`/api/posts/${id}`);
      await api(`/api/posts/${id}/approve`, { body: { expectedRevisionId: p.post.latest_revision_id } }); await api(`/api/posts/${id}/schedule`, { body: { local: at } }); out.push({ name: c.name, id, ok: true, text: "is scheduled" });
    } catch (e) { out.push({ name: c.name, id, ok: false, text: (e as Error).message }); } }
    if (out.every((r) => r.ok)) return router.push("/studio?tab=scheduled"); setResults(out); setChosen((x) => x.filter((id) => !out[picked.findIndex((c) => c.id === id)]?.ok));
  }, { refresh: false });

  if (!connections.length) return <Panel><p>Connect an account first. Then you can write for it here. <Link className="text-ember underline" href="/connections">Go to Connected Accounts</Link></p></Panel>;
  const ready = !busy && Boolean(caption.trim()) && picked.length > 0 && (!check || check.ok) && caption.length <= limit, images = media.filter((m) => m.kind.includes("image")).length, tick = (c: Conn) => { setChosen((x) => (x.includes(c.id) ? x.filter((y) => y !== c.id) : [...x, c.id])); setShown(c.id); };
  const box = "flex min-h-11 flex-1 items-center justify-center gap-2.5 px-2.5", square = (on: boolean) => <span aria-hidden className={cn("grid size-5 shrink-0 place-items-center rounded-[5px] border-2 text-[12px] font-black", on ? "border-[#ff8a1f] bg-[#ff8a1f] text-black" : "border-fg/60")}>{on ? "✓" : ""}</span>, name = conn ? conn.handle ?? conn.name : "";
  const words = check?.preview ?? caption, pictureFirst = conn?.provider === "instagram" || conn?.provider === "tiktok";
  const shownMedia = seen && (seen.kind === "rendered_document"
    ? <div className="flex snap-x gap-2 overflow-x-auto p-2" aria-label="Carousel slides">{slides.length ? slides.map((s, i) => <img key={s} src={`/api/assets/${s}/file`} alt={`Slide ${i + 1}`} className="w-[80%] shrink-0 snap-start rounded-[8px]" />) : <a href={`/api/assets/${seen.id}/file`} target="_blank" rel="noopener" className="p-3 text-sm text-ember underline">Open carousel PDF</a>}</div>
    : seen.kind.includes("video") ? <video src={`/api/assets/${seen.id}/file`} controls className="w-full bg-black" /> : <img src={`/api/assets/${seen.id}/file`} alt="Attached graphic preview" className="max-h-[520px] w-full object-cover" />);
  const said = <p className="whitespace-pre-wrap break-words px-4 py-3 text-[15px] leading-relaxed">{pictureFirst && words && <b className="mr-2">{name}</b>}{words || <span className="text-[#a6afbb]">Your caption will appear here.</span>}</p>;

  return (
    <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
      <div className="min-w-0 space-y-4">
        <Panel title={init?.postId ? "Edit Post" : "Create Post"} id="schedule">
          <fieldset className="border-t border-line pt-3"><legend className="sr-only">Post to</legend><p aria-hidden className="mb-2 text-sm font-semibold">Post to</p>
            <div className="grid grid-cols-3 rounded-[12px] border border-line bg-white/[.02] sm:flex sm:flex-wrap">{connections.map((c) => { const on = chosen.includes(c.id), mark = marksOf(c.provider)[0], own = OWN[c.provider], face = <>{mark ? <Brand name={mark} size={27} bare /> : <span className="text-sm">{c.isMock ? "Practice" : c.name}</span>}<span className="sr-only">{mark}: </span>{connections.filter((x) => x.provider === c.provider).length > 1 && <span className="max-w-28 truncate text-sm">{c.name}</span>}</>;
              return own && !init?.postId ? <Link key={c.id} href={own} title={`${c.name}. This platform asks a few more questions, on its own page.`} className={cn(box, "rounded-[12px] hover:bg-white/[.05]")}>{square(false)}{face}<span className="sr-only">{c.name}, opens its own page</span></Link>
                : <label key={c.id} title={`${c.name}${c.status === "ACTIVE" ? "" : ". Not confirmed yet: it can only keep drafts."}`} className={cn(box, "cursor-pointer rounded-[12px] border border-transparent", on && "border-[#ff8a1f] bg-ember/10")}><input type="checkbox" className="peer sr-only" checked={on} disabled={Boolean(init?.postId)} onChange={() => tick(c)} /><span className="rounded-[5px] peer-focus-visible:outline-2 peer-focus-visible:outline-ember">{square(on)}</span>{face}<span className="sr-only">{c.name}</span></label>; })}
              {!init?.postId && ALL.filter((m) => !connections.some((c) => marksOf(c.provider)[0] === m)).map((m) => m === "x" ? <span key={m} title="Torch cannot post to X yet" className={cn(box, "opacity-40")}>{square(false)}<Brand name="x" size={27} bare /><span className="sr-only">X: Torch cannot post there yet</span></span> : <Link key={m} href="/connections" title="Not connected yet. Tap to connect it." className={cn(box, "rounded-[12px] opacity-50 hover:opacity-100")}>{square(false)}<Brand name={m} size={27} bare /><span className="sr-only">Connect {m}</span></Link>)}</div></fieldset>
          {conn && conn.status !== "ACTIVE" && <p className="mt-2 text-sm text-warn">{conn.name} is not confirmed yet. You can write, but nothing goes out until you confirm it under Connected accounts.</p>}
          <label className="mb-2 mt-4 block text-sm font-semibold" htmlFor="caption">Caption</label>
          <div className="relative"><textarea id="caption" className="input min-h-[150px] pb-8" value={caption} onChange={(e) => { setCaption(e.target.value); if (source !== "manual") setSource("manual"); }} maxLength={3000} /><span className={cn("pointer-events-none absolute bottom-2.5 right-3 rounded bg-surface px-1 text-xs tabular-nums", (check?.length ?? caption.length) > limit ? "text-bad" : "text-muted")}>{check?.length ?? caption.length} / {limit}</span></div>
          {check && (check.errors.length > 0 || check.warnings.length > 0) && <ul className="mt-2 space-y-1 text-sm">{check.errors.map((e) => <li key={e} className="text-bad">✕ {e}</li>)}{check.warnings.map((w) => <li key={w} className="text-warn">! {w}</li>)}</ul>}
          <p className="mb-2 mt-4 text-sm font-semibold">Media ({media.length})</p>
          <ul className="grid grid-cols-2 gap-3 sm:grid-cols-4">{media.map((m, i) => <li key={m.id} className="relative"><button type="button" aria-label={`Show picture ${i + 1}`} aria-pressed={seen?.id === m.id} onClick={() => setLook(i)} className={cn("grid h-24 w-full place-items-center overflow-hidden rounded-[10px] border-2 bg-elevated text-sm", seen?.id === m.id ? "border-[#ff8a1f]" : "border-transparent")}>{m.kind.includes("image") ? <img src={`/api/assets/${m.id}/file`} alt="" className="size-full object-cover" /> : m.kind.includes("video") ? <video src={`/api/assets/${m.id}/file`} muted preload="metadata" className="size-full object-cover" /> : "Carousel PDF"}</button><button type="button" aria-label={`Remove picture ${i + 1}`} onClick={() => { setMedia((x) => x.filter((y) => y.id !== m.id)); setLook(0); }} className="absolute right-1 top-1 grid size-8 place-items-center"><span className="grid size-6 place-items-center rounded-full bg-black/85 text-[#fff]"><X size={15} strokeWidth={3} aria-hidden /></span></button></li>)}
            <li><button type="button" aria-expanded={adding} onClick={() => setAdding((x) => !x)} className="grid h-24 w-full place-items-center content-center gap-1.5 rounded-[10px] border border-dashed border-fg/40 text-sm hover:border-ember hover:text-ember"><ImagePlus size={26} aria-hidden />Add Media</button></li></ul>
          {images > 1 && picked.some((c) => c.provider !== "instagram") && <p className="mt-2 text-sm text-muted">Instagram shows all {media.length}. The other accounts show the first one.</p>}
          {adding && <div className="mt-3 rounded-[12px] border border-line p-3"><UploadForm />{assets.length > 0 && <><p className="mb-2 mt-4 text-sm font-semibold">From your library</p><ul className="grid max-h-64 grid-cols-3 gap-2 overflow-y-auto sm:grid-cols-5">{assets.map((a) => { const on = media.some((m) => m.id === a.id); return <li key={a.id}><button type="button" aria-pressed={on} title={a.original_name ?? a.template_id ?? a.kind} onClick={() => { const alone = !a.kind.includes("image") || media.some((m) => !m.kind.includes("image")); setMedia((x) => (on ? x.filter((m) => m.id !== a.id) : alone ? [{ id: a.id, kind: a.kind }] : [...x, { id: a.id, kind: a.kind }].slice(0, 10))); setLook(0); }} className={cn("grid aspect-square w-full place-items-center overflow-hidden rounded-[8px] border-2 bg-elevated p-0 text-xs", on ? "border-[#ff8a1f]" : "border-transparent")}>{a.kind.includes("image") ? <img src={`/api/assets/${a.id}/file`} alt={a.original_name ?? "Picture"} loading="lazy" className="size-full object-cover" /> : a.kind.includes("video") ? "Video" : "PDF"}</button></li>; })}</ul></>}</div>}
          {!init?.postId && approve && <label className="mb-2 mt-4 block text-sm font-semibold" htmlFor="when">Schedule for</label>}
          <div className={cn("flex flex-wrap items-center gap-3", init?.postId && "mt-4")}>{init?.postId ? <Button variant="primary" size="lg" disabled={!ready} onClick={save}>Save new revision</Button> : <>{approve && <input id="when" type="datetime-local" className="input !w-auto min-w-0 flex-1 basis-44" value={at} onChange={(e) => setAt(e.target.value)} />}{approve && <Button variant="primary" size="lg" className="flex-1 sm:flex-none" disabled={!ready || !at || picked.some((c) => c.status !== "ACTIVE")} onClick={schedule}><CalendarDays size={20} aria-hidden />{busy ? "Working…" : "Schedule Post"}</Button>}{!approve && <Button variant="primary" disabled={!ready} onClick={save}>Save draft</Button>}</>}</div>
          {approve && !init?.postId && <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 text-sm text-muted"><p className="min-w-0 flex-1 basis-52">Schedule Post approves exactly what the preview shows. You can stop it until it goes out.</p><Button size="sm" disabled={!ready} onClick={save}>Save draft</Button></div>}
          {results.length > 0 && <ul role="status" className="mt-3 space-y-1 text-sm">{results.map((r) => <li key={r.name} className={r.ok ? "text-ok" : "text-warn"}><b>{r.name}</b> {r.ok ? r.text : `was not scheduled: ${r.text}`}{!r.ok && r.id && <> <Link className="underline" href={`/posts/${r.id}`}>Open the draft</Link></>}</li>)}</ul>}
          <ErrorText error={error} />
        </Panel>

        <Panel title="Let Torch write it" icon={<Sparkles size={22} aria-hidden />} sub={ai.label}>
          <div className="grid gap-3 sm:grid-cols-2"><div><label className="label" htmlFor="prod">Product (optional)</label><select id="prod" className="input" value={productId} onChange={(e) => setProductId(e.target.value)}><option value="">None: general post</option>{products.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></div>
            {product && <div><label className="label" htmlFor="angle">Content angle</label><select id="angle" className="input" value={angle} onChange={(e) => setAngle(e.target.value)}>{ANGLES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></div>}</div>
          {product && <><label className="mt-3 flex items-start gap-2 text-sm"><input type="checkbox" className="mt-0.5 size-5 accent-[#FF6A27]" checked={includeUrl} onChange={(e) => setIncludeUrl(e.target.checked)} disabled={!product.url} /><span>{product.url ? <>Add purchase link <span className="break-all font-mono text-xs">{product.url}</span> {product.urlConfirmed ? <Badge tone="ok">confirmed</Badge> : <Badge tone="bad">not confirmed: confirm in Library</Badge>}</> : "This product has no purchase link."}</span></label>
            <Button variant="primary" className="mt-3" onClick={generate} disabled={busy}><Wand2 size={18} /> {variant ? "Generate another" : "Generate"}</Button><p className="mt-2 text-sm text-muted">Torch uses only the facts you approved. A price appears only if you entered it.</p></>}
          {notes.map((n) => <p key={n} className="mt-2 text-sm text-muted">{n}</p>)}
          <label className="label mt-4" htmlFor="tags">Hashtags (up to 5, space-separated)</label><input id="tags" className="input" value={hashtags} onChange={(e) => setHashtags(e.target.value)} placeholder="SmallBusiness Lagos" />
          <details className="mt-4 rounded-[12px] border border-line p-3" open={Boolean(g.headline)}>
            <summary className="cursor-pointer font-semibold">Design a template graphic</summary>
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              <div><label className="label" htmlFor="tpl">Template</label><select id="tpl" className="input" value={g.templateId} onChange={(e) => setG({ ...g, templateId: e.target.value })}>{TEMPLATES.map(([v, l]) => <option key={v} value={v} disabled={v === "book-spotlight" && !product?.hasCover}>{l}</option>)}</select></div>
              <div><label className="label" htmlFor="size">Size</label><select id="size" className="input" value={g.size} onChange={(e) => setG({ ...g, size: e.target.value })}><option value="square">Square 1080×1080</option><option value="landscape">Landscape 1200×627</option></select></div>
              <div className="sm:col-span-2"><label className="label" htmlFor="hl">Headline</label><input id="hl" className="input" value={g.headline} maxLength={160} onChange={(e) => setG({ ...g, headline: e.target.value })} /></div>
              <div className="sm:col-span-2"><label className="label" htmlFor="sub">Supporting text</label><input id="sub" className="input" value={g.subheadline} maxLength={300} onChange={(e) => setG({ ...g, subheadline: e.target.value })} /></div>
              {<div className="sm:col-span-2"><label className="label" htmlFor="ben">Benefits / video highlights (one per line, max 3; used by the product-offer graphic and template video)</label><textarea id="ben" className="input !min-h-[90px]" value={g.benefits} onChange={(e) => setG({ ...g, benefits: e.target.value })} /></div>}
              <div><label className="label" htmlFor="cta">Button text</label><input id="cta" className="input" value={g.cta} maxLength={40} onChange={(e) => setG({ ...g, cta: e.target.value })} /></div>
              <div className="flex flex-wrap items-end gap-2"><Button onClick={render} disabled={busy || !g.headline.trim()}>Render graphic</Button>
                <Button onClick={makeVideo} disabled={busy || !g.headline.trim()} title="CPU-rendered slideshow: opening, up to 3 highlights from Benefits, and a call to action">Make 15–30s video</Button>
                <Button onClick={makeCarousel} disabled={busy || !g.headline.trim() || !g.benefits.trim()} title="LinkedIn PDF document post: cover, one slide per Benefits line (max 8), call to action">Make carousel (PDF)</Button></div>
              <div className="flex flex-wrap items-center gap-4 text-sm sm:col-span-2">
                <label className="flex items-center gap-2"><input type="checkbox" className="size-5 accent-[#FF6A27]" checked={motion} onChange={(e) => setMotion(e.target.checked)} /> Subtle zoom in videos</label>
                <label className="flex items-center gap-2">Video music
                  <select className="input !min-h-10 !w-auto !py-1.5 text-sm" value={audioId} onChange={(e) => setAudioId(e.target.value)} aria-label="Video music">
                    <option value="">None</option>{audio.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                  </select></label>
                {audio.length === 0 && <span className="text-xs text-muted">Upload music you own or license in Products &amp; Media to add a track.</span>}
              </div>
              {videoNote && <p role="status" className="text-sm text-muted sm:col-span-2">{videoNote}</p>}
            </div>
          </details>
        </Panel>
      </div>

      <Panel className="lg:sticky lg:top-20" title={conn ? `${conn.isMock ? "Practice" : LABEL[conn.provider] ?? conn.name} Preview` : "Preview"} icon={conn && marksOf(conn.provider)[0] ? <Brand name={marksOf(conn.provider)[0]!} size={32} bare /> : undefined} right={<span role="group" aria-label="Size of the preview" className="flex overflow-hidden rounded-[10px] border border-line">{([[false, Monitor, "Large screen"], [true, Smartphone, "Phone"]] as const).map(([v, I, l]) => <button key={l} type="button" aria-label={l} aria-pressed={phone === v} onClick={() => setPhone(v)} className={cn("grid h-9 w-12 place-items-center", phone === v ? "bg-ember/25 text-ember-2 outline-1 -outline-offset-1 outline-ember" : "text-fg/80")}><I size={18} aria-hidden /></button>)}</span>}>
        {picked.length > 1 && <div className="mb-3 flex flex-wrap gap-2">{picked.map((c) => <button key={c.id} type="button" aria-pressed={conn?.id === c.id} onClick={() => setShown(c.id)} className={cn("field-chip", conn?.id === c.id && "field-chip-on")}>{marksOf(c.provider)[0] && <Brand name={marksOf(c.provider)[0]!} size={18} bare />}{c.name}</button>)}</div>}
        <article aria-label="Post preview" className={cn("mx-auto overflow-hidden rounded-[12px] border border-white/20 bg-[#121518] text-[#f5f6f8]", phone ? "max-w-[320px]" : "max-w-[560px]")}>
          <div className="flex items-center gap-3 p-3.5">{conn?.avatarUrl ? <img src={conn.avatarUrl} alt="" className="size-10 rounded-full" /> : <span aria-hidden className="grid size-10 place-items-center rounded-full bg-gradient-to-br from-[#ff8a1f] to-[#c2410c] font-bold">{(conn?.name ?? "T").charAt(0).toUpperCase()}</span>}<div className="min-w-0 flex-1 leading-tight"><p className="truncate text-sm font-semibold">{name || "—"}{conn?.isMock ? " (MOCK)" : ""}</p><p className="truncate text-xs text-[#a6afbb]">{pictureFirst ? conn?.name : "Now · Public"}</p></div><Ellipsis size={20} aria-hidden /></div>
          {!pictureFirst && said}{shownMedia}{(pictureFirst || shownMedia) && <div aria-hidden className="flex items-center gap-4 px-4 pt-3">{pictureFirst ? <><Heart size={24} /><MessageCircle size={24} /><Send size={23} /><Bookmark size={24} className="ml-auto" /></> : <><ThumbsUp size={20} /><MessageCircle size={20} /><Send size={19} /></>}</div>}{pictureFirst ? said : <div className="h-3" />}
        </article></Panel>
    </div>
  );
}
