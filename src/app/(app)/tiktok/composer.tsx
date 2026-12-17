"use client";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui";
import { ErrorText, useAction, useApi } from "@/components/client";

type Video = { id: string; kind: string; original_name: string | null; width: number | null; height: number | null; duration_ms: number | null };
type Creator = { canPost: boolean; reason: string | null; nickname?: string | null; username?: string | null; privacyOptions?: string[]; commentDisabled?: boolean; duetDisabled?: boolean; stitchDisabled?: boolean; maxDurationSec?: number | null };
const PRIVACY: Record<string, string> = { PUBLIC_TO_EVERYONE: "Everyone", MUTUAL_FOLLOW_FRIENDS: "Friends", FOLLOWER_OF_CREATOR: "Followers", SELF_ONLY: "Only me" };
const MUSIC = "https://www.tiktok.com/legal/page/global/music-usage-confirmation/en";
const BC = "https://www.tiktok.com/legal/page/global/bc-policy/en";

export function TikTokComposer({ accounts, videos }: { accounts: { id: string; name: string; canPublish: boolean; canUpload: boolean }[]; videos: Video[] }) {
  const api = useApi();
  const router = useRouter();
  const { run, busy, error } = useAction();
  const [connectionId, setConnectionId] = useState(accounts[0]!.id);
  const acct = accounts.find((a) => a.id === connectionId)!;
  const [mode, setMode] = useState<"direct" | "inbox" | "manual">(acct.canPublish ? "direct" : acct.canUpload ? "inbox" : "manual");
  const [creator, setCreator] = useState<Creator | null>(null);
  const [creatorError, setCreatorError] = useState<string | null>(null);
  const [videoId, setVideoId] = useState("");
  const [caption, setCaption] = useState("");
  const [hashtags, setHashtags] = useState("");
  const [privacy, setPrivacy] = useState("");
  const [allow, setAllow] = useState({ comment: false, duet: false, stitch: false });
  const [commercial, setCommercial] = useState(false);
  const [yourBrand, setYourBrand] = useState(false);
  const [branded, setBranded] = useState(false);
  const [aigc, setAigc] = useState(false);
  const [consent, setConsent] = useState(false);
  const video = videos.find((v) => v.id === videoId);

  // Latest creator info whenever the posting screen (account) changes, as TikTok requires.
  useEffect(() => {
    if (mode === "manual") return;
    let off = false;
    setCreator(null);
    setCreatorError(null);
    api<Creator>(`/api/tiktok/creator?connectionId=${connectionId}`).then((c) => { if (!off) setCreator(c); }).catch((e: Error) => { if (!off) setCreatorError(e.message); });
    return () => { off = true; };
  }, [api, connectionId, mode]);

  const tooLong = Boolean(video?.duration_ms && creator?.maxDurationSec && video.duration_ms / 1000 > creator.maxDurationSec);
  const problems = [
    !videoId && "Choose a video",
    mode === "direct" && !privacy && "Choose who can view this video",
    commercial && !yourBrand && !branded && "You need to indicate if your content promotes yourself, a third party, or both.",
    branded && privacy === "SELF_ONLY" && "Branded content visibility cannot be set to private.",
    mode !== "manual" && !consent && "Agree to the declaration below",
    mode !== "manual" && creator && !creator.canPost && (creator.reason ?? "This account can't post right now. Try again later."),
    tooLong && `This creator can post videos up to ${creator!.maxDurationSec} seconds`,
  ].filter(Boolean) as string[];
  const label = branded ? "Your video will be labeled as 'Paid partnership'" : yourBrand ? "Your video will be labeled as 'Promotional content'" : null;

  const save = () => run(async () => {
    const r = await api<{ id: string }>("/api/posts", { body: {
      connectionId, caption, hashtags: hashtags.split(/[\s,]+/).map((t) => t.replace(/^#/, "")).filter(Boolean).slice(0, 10), mediaAssetId: videoId, includeProductUrl: false, source: "manual",
      platformOptions: { mode, ...(mode === "direct" ? { privacyLevel: privacy } : {}), allowComment: allow.comment, allowDuet: allow.duet, allowStitch: allow.stitch, commercial, yourBrand: commercial && yourBrand, brandedContent: commercial && branded, isAigc: aigc, consent: mode === "manual" ? false : consent },
    } });
    router.push(`/posts/${r.id}`);
  }, { refresh: false });

  return (
    <div className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="label">Account<select className="input" value={connectionId} onChange={(e) => setConnectionId(e.target.value)}>{accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></label>
        <label className="label">How to post<select className="input" value={mode} onChange={(e) => setMode(e.target.value as typeof mode)}>
          <option value="direct" disabled={!acct.canPublish}>Direct post{acct.canPublish ? "" : " (not authorised)"}</option>
          <option value="inbox" disabled={!acct.canUpload}>Inbox draft (finish in TikTok){acct.canUpload ? "" : " (not authorised)"}</option>
          <option value="manual">Manual export (post it yourself)</option></select></label>
      </div>
      {mode !== "manual" && (creatorError ? <p role="alert" className="text-sm text-bad">{creatorError}</p>
        : creator ? <p className="text-sm">Posting to <b>{creator.nickname ?? "TikTok account"}</b>{creator.username ? <span className="text-muted"> @{creator.username}</span> : null}</p>
        : <p className="text-sm text-muted">Checking the TikTok account…</p>)}
      <label className="label">Video<select className="input" value={videoId} onChange={(e) => setVideoId(e.target.value)}>
        <option value="">Choose…</option>{videos.map((v) => <option key={v.id} value={v.id}>{v.original_name ?? v.kind}{v.width ? ` (${v.width}×${v.height}, ${Math.round((v.duration_ms ?? 0) / 1000)}s)` : ""}</option>)}</select></label>
      {video && <video src={`/api/assets/${video.id}/file`} controls className="max-h-[420px] w-full rounded-[10px] bg-black" aria-label="Preview of the video to be posted" />}
      <label className="label">Caption (title)<textarea className="input !min-h-[110px]" maxLength={2200} value={caption} onChange={(e) => setCaption(e.target.value)} /></label>
      <label className="label">Hashtags (optional)<input className="input" value={hashtags} onChange={(e) => setHashtags(e.target.value)} placeholder="#smallbusiness #money" /></label>
      {mode === "direct" && (
        <label className="label">Who can view this video<select className="input" value={privacy} onChange={(e) => setPrivacy(e.target.value)} required>
          <option value="" disabled>Select…</option>
          {(creator?.privacyOptions ?? []).map((p) => <option key={p} value={p} disabled={p === "SELF_ONLY" && branded} title={p === "SELF_ONLY" && branded ? "Branded content visibility cannot be set to private." : undefined}>{PRIVACY[p] ?? p}</option>)}
        </select></label>
      )}
      {mode === "direct" && (
        <fieldset><legend className="label">Allow users to</legend>
          <div className="flex flex-wrap gap-4 text-sm">{(["comment", "duet", "stitch"] as const).map((k) => { const disabled = Boolean(creator?.[`${k}Disabled` as const]); return (
            <label key={k} className={`flex items-center gap-2 ${disabled ? "opacity-40" : ""}`}><input type="checkbox" className="size-5 accent-[#FF6A27]" disabled={disabled} checked={allow[k] && !disabled} onChange={(e) => setAllow({ ...allow, [k]: e.target.checked })} />{k[0]!.toUpperCase() + k.slice(1)}</label>); })}</div>
        </fieldset>
      )}
      <fieldset className="rounded-[12px] border border-line p-3">
        <label className="flex items-center justify-between gap-3 text-sm font-semibold">Disclose video content<input type="checkbox" role="switch" className="size-5 accent-[#FF6A27]" checked={commercial} onChange={(e) => { setCommercial(e.target.checked); if (!e.target.checked) { setYourBrand(false); setBranded(false); } }} /></label>
        <p className="mt-1 text-xs text-muted">Turn on to disclose that this video promotes goods or services in exchange for something of value.</p>
        {commercial && <div className="mt-2 space-y-2 text-sm">
          <label className="flex items-start gap-2"><input type="checkbox" className="mt-0.5 size-5 accent-[#FF6A27]" checked={yourBrand} onChange={(e) => setYourBrand(e.target.checked)} /><span><b>Your brand</b><br /><span className="text-xs text-muted">You are promoting yourself or your own business.</span></span></label>
          <label className="flex items-start gap-2"><input type="checkbox" className="mt-0.5 size-5 accent-[#FF6A27]" checked={branded} disabled={privacy === "SELF_ONLY"} title={privacy === "SELF_ONLY" ? "Branded content visibility cannot be set to private." : undefined} onChange={(e) => setBranded(e.target.checked)} /><span><b>Branded content</b><br /><span className="text-xs text-muted">You are promoting another brand or a third party.</span></span></label>
          {label && <p role="status" className="text-xs text-warn">{label}</p>}
        </div>}
      </fieldset>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="size-5 accent-[#FF6A27]" checked={aigc} onChange={(e) => setAigc(e.target.checked)} /> Label as AI-generated content</label>
      {mode !== "manual" ? (
        <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-0.5 size-5 accent-[#FF6A27]" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
          <span>By posting, you agree to TikTok&apos;s {branded ? <><a className="text-ember underline" href={BC} target="_blank" rel="noopener noreferrer">Branded Content Policy</a> and </> : null}<a className="text-ember underline" href={MUSIC} target="_blank" rel="noopener noreferrer">Music Usage Confirmation</a>.</span></label>
      ) : <p className="text-xs text-muted">Manual export: after approval, download the video and copy the caption from the post page, post it in the TikTok app, then paste the TikTok link back so Torch can track it.</p>}
      <p className="text-xs text-muted">Nothing is sent to TikTok until you approve this draft. After posting, it may take a few minutes for TikTok to process the video before it appears on your profile.</p>
      {problems.length > 0 && videoId && <ul className="list-disc pl-5 text-sm text-bad">{problems.map((p) => <li key={p}>{p}</li>)}</ul>}
      <Button variant="primary" className="w-full" disabled={busy || problems.length > 0} onClick={save}>Save draft for approval</Button>
      <ErrorText error={error} />
    </div>
  );
}
