"use client";
import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui";
import { ErrorText, useAction, useApi } from "@/components/client";

export type IgAsset = { id: string; kind: string; original_name: string | null; width: number | null; height: number | null; duration_ms: number | null };
type MediaType = "IMAGE" | "REELS" | "CAROUSEL";

const isVideo = (a: IgAsset) => a.kind.includes("video");
const ratioOk = (a: IgAsset) => !a.width || !a.height || (a.width / a.height >= 0.799 && a.width / a.height <= 1.911);
const label = (a: IgAsset) => `${a.original_name ?? a.kind}${a.width ? ` (${a.width}×${a.height}${a.duration_ms ? `, ${Math.round(a.duration_ms / 1000)}s` : ""})` : ""}`;

/** Client-side checks mirror the server's (which are authoritative). */
function problems(type: MediaType, main: IgAsset | undefined, items: IgAsset[], caption: string): string[] {
  const p: string[] = [];
  if (!main) return ["Choose the main image or video"];
  if (type === "IMAGE" && (isVideo(main) || !ratioOk(main))) p.push(isVideo(main) ? "Image posts need an image" : "Images must be between 4:5 and 1.91:1");
  if (type === "REELS" && (!isVideo(main) || (main.duration_ms !== null && (main.duration_ms < 3000 || main.duration_ms > 900000)))) p.push(isVideo(main) ? "Reels must be 3 seconds to 15 minutes" : "A Reel needs a video");
  if (type === "CAROUSEL") {
    if (items.length < 1) p.push("Add at least one more item to the carousel");
    if (items.length > 19) p.push("Carousels hold at most 20 items");
    [main, ...items].forEach((a, i) => { if (!isVideo(a) && !ratioOk(a)) p.push(`Item ${i + 1}: images must be between 4:5 and 1.91:1`); });
  }
  if ([...caption].length > 2200) p.push("Captions are limited to 2200 characters");
  return p;
}

export function InstagramComposer({ connectionId, assets, products }: { connectionId: string; assets: IgAsset[]; products: { id: string; name: string }[] }) {
  const api = useApi();
  const router = useRouter();
  const { run, busy, error } = useAction();
  const [type, setType] = useState<MediaType>("IMAGE");
  const [extra, setExtra] = useState<IgAsset[]>([]);
  const all = useMemo(() => [...extra, ...assets], [extra, assets]);
  const [mainId, setMainId] = useState("");
  const [itemIds, setItemIds] = useState<string[]>([]);
  const [productId, setProductId] = useState("");
  const [headline, setHeadline] = useState("");
  const [caption, setCaption] = useState("");
  const [hashtags, setHashtags] = useState("");
  const [altText, setAltText] = useState("");
  const [shareToFeed, setShareToFeed] = useState(true);
  const [note, setNote] = useState<string | null>(null);
  const main = all.find((a) => a.id === mainId);
  const items = itemIds.map((id) => all.find((a) => a.id === id)).filter(Boolean) as IgAsset[];
  const issues = problems(type, main, items, caption);
  const choices = all.filter((a) => (type === "REELS" ? isVideo(a) : type === "IMAGE" ? !isVideo(a) : true));

  const waitFor = async (assetId: string, name: string) => {
    for (let i = 0; i < 120; i++) {
      const a = await api<{ asset: { validation_status: string; validation_error: string | null; width: number; height: number; duration_ms: number | null; kind: string } }>(`/api/assets/${assetId}`);
      if (a.asset.validation_status === "VALID") return { id: assetId, kind: a.asset.kind, original_name: name, width: a.asset.width, height: a.asset.height, duration_ms: a.asset.duration_ms };
      if (a.asset.validation_status === "INVALID") throw new Error(a.asset.validation_error ?? "Render failed");
      await new Promise((res) => setTimeout(res, 2000));
    }
    throw new Error("Rendering is taking too long; check Media later");
  };
  const renderImage = (size: "square" | "portrait") => run(async () => {
    const r = await api<{ assetId: string }>("/api/content/render", { body: { templateId: "educational-tip", productId: productId || null, headline, size } });
    const a = await waitFor(r.assetId, `${size === "square" ? "Square" : "Portrait 4:5"} graphic`);
    setExtra((x) => [a, ...x]);
    if (type === "CAROUSEL" && mainId) setItemIds((x) => [...x, a.id]); else setMainId(a.id);
  }, { refresh: false });
  const renderReel = () => run(async () => {
    const r = await api<{ assetId: string }>("/api/content/render-video", { body: { productId: productId || null, headline: headline || "Untitled", subheadline: caption.split("\n")[0]?.slice(0, 200) || undefined, aspect: "vertical", motion: true } });
    setNote("Rendering a vertical 1080×1920 video on the server…");
    const a = await waitFor(r.assetId, "Vertical Reel video");
    setExtra((x) => [a, ...x]);
    setMainId(a.id);
    setNote("Reel video ready.");
  }, { refresh: false });
  const save = () => run(async () => {
    const r = await api<{ id: string }>("/api/posts", { body: {
      connectionId, productId: productId || null, caption, hashtags: hashtags.split(/[\s,]+/).map((t) => t.replace(/^#/, "")).filter(Boolean).slice(0, 30), mediaAssetId: mainId, includeProductUrl: false, source: "manual",
      platformOptions: { mediaType: type, ...(type === "REELS" ? { shareToFeed } : {}), ...(type !== "REELS" && altText.trim() ? { altText: altText.trim() } : {}), ...(type === "CAROUSEL" ? { carouselAssetIds: itemIds } : {}) },
    } });
    router.push(`/posts/${r.id}`);
  }, { refresh: false });

  return (
    <div className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="label">Post type<select className="input" value={type} onChange={(e) => { setType(e.target.value as MediaType); setMainId(""); setItemIds([]); }}>
          <option value="IMAGE">Image</option><option value="REELS">Reel (video)</option><option value="CAROUSEL">Carousel (2–20 items)</option></select></label>
        <label className="label">Product (optional)<select className="input" value={productId} onChange={(e) => setProductId(e.target.value)}><option value="">None</option>{products.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
      </div>
      <label className="label">Headline for generated media<input className="input" maxLength={120} value={headline} onChange={(e) => setHeadline(e.target.value)} placeholder="Used only when you render a graphic or video" /></label>
      <div className="flex flex-wrap gap-2">
        {type !== "REELS" && <><Button size="sm" disabled={busy || !headline} onClick={() => renderImage("portrait")}>Render 4:5 graphic</Button><Button size="sm" disabled={busy || !headline} onClick={() => renderImage("square")}>Render square graphic</Button></>}
        {type === "REELS" && <Button size="sm" disabled={busy || !headline} onClick={renderReel}>Render vertical Reel video</Button>}
      </div>
      <label className="label">{type === "CAROUSEL" ? "First item" : type === "REELS" ? "Video" : "Image"}<select className="input" value={mainId} onChange={(e) => setMainId(e.target.value)}>
        <option value="">Choose…</option>{choices.map((a) => <option key={a.id} value={a.id}>{label(a)}</option>)}</select></label>
      {type === "CAROUSEL" && (
        <fieldset className="rounded-[10px] border border-line p-3"><legend className="label px-1">More carousel items ({items.length + (main ? 1 : 0)}/20)</legend>
          <div className="max-h-56 space-y-1.5 overflow-y-auto text-sm">
            {all.filter((a) => a.id !== mainId).map((a) => (
              <label key={a.id} className="flex min-w-0 items-center gap-2"><input type="checkbox" className="size-5 shrink-0 accent-[#FF6A27]" checked={itemIds.includes(a.id)}
                onChange={(e) => setItemIds((x) => (e.target.checked ? [...x, a.id] : x.filter((y) => y !== a.id)))} /><span className="truncate">{label(a)}</span></label>
            ))}
          </div></fieldset>
      )}
      {main && (isVideo(main) ? <video src={`/api/assets/${main.id}/file`} controls className="max-h-[420px] w-full rounded-[10px] bg-black" /> : <img src={`/api/assets/${main.id}/file`} alt="Selected media" className="w-full max-w-sm rounded-[8px]" />)}
      <label className="label">Caption<textarea className="input !min-h-[120px]" maxLength={2200} value={caption} onChange={(e) => setCaption(e.target.value)} /></label>
      <p className="text-xs text-muted">{[...caption].length}/2200 · Links in Instagram captions are not clickable.</p>
      <label className="label">Hashtags (up to 30)<input className="input" value={hashtags} onChange={(e) => setHashtags(e.target.value)} placeholder="#smallbusiness #marketing" /></label>
      {type !== "REELS" && <label className="label">Alt text (optional, for accessibility)<input className="input" maxLength={1000} value={altText} onChange={(e) => setAltText(e.target.value)} /></label>}
      {type === "REELS" && <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="size-5 accent-[#FF6A27]" checked={shareToFeed} onChange={(e) => setShareToFeed(e.target.checked)} /> Also show the Reel in the main feed</label>}
      {note && <p role="status" className="text-sm text-muted">{note}</p>}
      {mainId && issues.length > 0 && <ul className="list-disc pl-5 text-sm text-bad">{issues.map((i) => <li key={i}>{i}</li>)}</ul>}
      <Button variant="primary" className="w-full" disabled={busy || !mainId || issues.length > 0 || !caption.trim()} onClick={save}>Save draft for approval</Button>
      <ErrorText error={error} />
    </div>
  );
}
