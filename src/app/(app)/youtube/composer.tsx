"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui";
import { ErrorText, useAction, useApi } from "@/components/client";

type Video = { id: string; kind: string; original_name: string | null; width: number | null; height: number | null; duration_ms: number | null };

export function YouTubeComposer({ connectionId, videos, products }: { connectionId: string; videos: Video[]; products: { id: string; name: string }[] }) {
  const api = useApi();
  const router = useRouter();
  const { run, busy, error } = useAction();
  const [videoId, setVideoId] = useState(videos[0]?.id ?? "");
  const [productId, setProductId] = useState("");
  const [title, setTitle] = useState("");
  const [desc, setDesc] = useState("");
  const [tags, setTags] = useState("");
  const [privacy, setPrivacy] = useState("private");
  const [kids, setKids] = useState<"" | "no" | "yes">("");
  const [format, setFormat] = useState<"short" | "video">("short");
  const [thumbId, setThumbId] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [extraVideo, setExtraVideo] = useState<Video | null>(null);
  const v = extraVideo?.id === videoId ? extraVideo : videos.find((x) => x.id === videoId);
  const shortsProblem = format === "short" && v && ((v.width && v.height && v.width > v.height) || (v.duration_ms && v.duration_ms > 180000)) ? "This video is not vertical/square or is over 3 minutes, so it can't be a Short." : null;

  const makeVertical = () => run(async () => {
    const r = await api<{ assetId: string }>("/api/content/render-video", { body: { productId: productId || null, headline: title || "Untitled", subheadline: desc.split("\n")[0]?.slice(0, 200) || undefined, aspect: "vertical", motion: true } });
    setNote("Rendering a vertical 1080×1920 template video on the server…");
    for (let i = 0; i < 120; i++) {
      await new Promise((res) => setTimeout(res, 2000));
      const a = await api<{ asset: { validation_status: string; validation_error: string | null; width: number; height: number; duration_ms: number } }>(`/api/assets/${r.assetId}`);
      if (a.asset.validation_status === "VALID") { setExtraVideo({ id: r.assetId, kind: "rendered_video", original_name: "Vertical template video", width: a.asset.width, height: a.asset.height, duration_ms: a.asset.duration_ms }); setVideoId(r.assetId); setNote("Vertical video ready."); return; }
      if (a.asset.validation_status === "INVALID") throw new Error(a.asset.validation_error ?? "Render failed");
    }
  }, { refresh: false });
  const makeThumb = () => run(async () => {
    const r = await api<{ assetId: string }>("/api/content/render", { body: { templateId: "educational-tip", productId: productId || null, headline: title, size: "youtube" } });
    setThumbId(r.assetId);
  }, { refresh: false });
  const save = () => run(async () => {
    const r = await api<{ id: string }>("/api/posts", { body: {
      connectionId, productId: productId || null, caption: desc || title, hashtags: tags.split(/[\s,]+/).filter((t) => t.startsWith("#")).map((t) => t.slice(1)), mediaAssetId: videoId, includeProductUrl: true, source: "manual",
      platformOptions: { title, privacyStatus: privacy, madeForKids: kids === "yes", format, tags: tags.split(",").map((t) => t.trim().replace(/^#/, "")).filter(Boolean).slice(0, 30), ...(thumbId ? { thumbnailAssetId: thumbId } : {}) },
    } });
    router.push(`/posts/${r.id}`);
  }, { refresh: false });

  return (
    <div className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="label">Format<select className="input" value={format} onChange={(e) => setFormat(e.target.value as "short" | "video")}><option value="short">Short (vertical, ≤ 3 min)</option><option value="video">Video</option></select></label>
        <label className="label">Product (optional)<select className="input" value={productId} onChange={(e) => setProductId(e.target.value)}><option value="">None</option>{products.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
      </div>
      <label className="label">Video<select className="input" value={videoId} onChange={(e) => setVideoId(e.target.value)}>
        <option value="">Choose…</option>{extraVideo && <option value={extraVideo.id}>{extraVideo.original_name}</option>}
        {videos.map((x) => <option key={x.id} value={x.id}>{x.original_name ?? x.kind} {x.width ? `(${x.width}×${x.height}, ${Math.round((x.duration_ms ?? 0) / 1000)}s)` : ""}</option>)}</select></label>
      <Button size="sm" disabled={busy || !title} onClick={makeVertical} title="Uses the title as the headline">Make a vertical template video</Button>
      {shortsProblem && <p className="text-sm text-bad">{shortsProblem}</p>}
      {videoId && <video src={`/api/assets/${videoId}/file`} controls className="max-h-[420px] w-full rounded-[10px] bg-black" />}
      <label className="label">Title (max 100)<input className="input" maxLength={100} required value={title} onChange={(e) => setTitle(e.target.value.replace(/[<>]/g, ""))} /></label>
      <label className="label">Description<textarea className="input !min-h-[120px]" maxLength={4800} value={desc} onChange={(e) => setDesc(e.target.value)} /></label>
      <label className="label">Tags (comma-separated)<input className="input" value={tags} onChange={(e) => setTags(e.target.value)} placeholder="personal finance, small business" /></label>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="label">Visibility<select className="input" value={privacy} onChange={(e) => setPrivacy(e.target.value)}><option value="private">Private</option><option value="unlisted">Unlisted</option><option value="public">Public</option></select></label>
        <fieldset><legend className="label">Made for kids? (required)</legend>
          <div className="flex gap-3 text-sm"><label className="flex items-center gap-1.5"><input type="radio" name="kids" checked={kids === "no"} onChange={() => setKids("no")} className="size-5 accent-[#FF6A27]" /> No</label>
            <label className="flex items-center gap-1.5"><input type="radio" name="kids" checked={kids === "yes"} onChange={() => setKids("yes")} className="size-5 accent-[#FF6A27]" /> Yes</label></div></fieldset>
      </div>
      <div className="flex flex-wrap items-center gap-2"><Button size="sm" disabled={busy || !title} onClick={makeThumb}>Render 1280×720 thumbnail from title</Button>{thumbId && <span className="text-xs text-muted">Custom thumbnails need a verified YouTube channel.</span>}</div>
      {thumbId && <img src={`/api/assets/${thumbId}/file`} alt="Thumbnail preview" className="w-full max-w-sm rounded-[8px]" />}
      {note && <p role="status" className="text-sm text-muted">{note}</p>}
      <Button variant="primary" className="w-full" disabled={busy || !title || !videoId || !kids || Boolean(shortsProblem)} onClick={save}>Save draft for approval</Button>
      <ErrorText error={error} />
    </div>
  );
}
