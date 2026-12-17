"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui";
import { ErrorText, useAction, useApi } from "@/components/client";

type Asset = { id: string; kind: string; original_name: string | null; width: number | null; height: number | null; duration_ms: number | null };

export function FacebookComposer({ pages, assets, products }: { pages: { id: string; name: string }[]; assets: Asset[]; products: { id: string; name: string }[] }) {
  const api = useApi();
  const router = useRouter();
  const { run, busy, error } = useAction();
  const [connectionId, setConnectionId] = useState(pages[0]!.id);
  const [productId, setProductId] = useState("");
  const [includeUrl, setIncludeUrl] = useState(true);
  const [mediaId, setMediaId] = useState("");
  const [caption, setCaption] = useState("");
  const [hashtags, setHashtags] = useState("");
  const [videoTitle, setVideoTitle] = useState("");
  const media = assets.find((a) => a.id === mediaId);
  const isVideo = Boolean(media?.kind.includes("video"));
  const save = () => run(async () => {
    const r = await api<{ id: string }>("/api/posts", { body: {
      connectionId, productId: productId || null, caption, hashtags: hashtags.split(/[\s,]+/).map((t) => t.replace(/^#/, "")).filter(Boolean).slice(0, 10), mediaAssetId: mediaId || null,
      includeProductUrl: includeUrl, source: "manual", platformOptions: isVideo && videoTitle.trim() ? { videoTitle: videoTitle.trim() } : {},
    } });
    router.push(`/posts/${r.id}`);
  }, { refresh: false });
  return (
    <div className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="label">Page<select className="input" value={connectionId} onChange={(e) => setConnectionId(e.target.value)}>{pages.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
        <label className="label">Product (optional)<select className="input" value={productId} onChange={(e) => setProductId(e.target.value)}><option value="">None</option>{products.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
      </div>
      {productId && <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="size-5 accent-[#FF6A27]" checked={includeUrl} onChange={(e) => setIncludeUrl(e.target.checked)} /> Add the product&apos;s confirmed link</label>}
      <label className="label">Media (optional: one image or video)<select className="input" value={mediaId} onChange={(e) => setMediaId(e.target.value)}>
        <option value="">Text only</option>{assets.map((a) => <option key={a.id} value={a.id}>{a.original_name ?? a.kind}{a.width ? ` (${a.width}×${a.height}${a.duration_ms ? `, ${Math.round(a.duration_ms / 1000)}s` : ""})` : ""}</option>)}</select></label>
      {media && (isVideo ? <video src={`/api/assets/${media.id}/file`} controls className="max-h-[360px] w-full rounded-[10px] bg-black" /> : <img src={`/api/assets/${media.id}/file`} alt="Selected media" className="w-full max-w-sm rounded-[8px]" />)}
      {isVideo && <label className="label">Video title (optional)<input className="input" maxLength={255} value={videoTitle} onChange={(e) => setVideoTitle(e.target.value)} /></label>}
      <label className="label">Post text<textarea className="input !min-h-[140px]" maxLength={3000} value={caption} onChange={(e) => setCaption(e.target.value)} /></label>
      <label className="label">Hashtags (optional, up to 10)<input className="input" value={hashtags} onChange={(e) => setHashtags(e.target.value)} placeholder="#smallbusiness" /></label>
      <Button variant="primary" className="w-full" disabled={busy || !caption.trim()} onClick={save}>Save draft for approval</Button>
      <ErrorText error={error} />
    </div>
  );
}
