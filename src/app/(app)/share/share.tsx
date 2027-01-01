"use client";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui";
import { ErrorText, useAction, useApi, useApp, useReady } from "@/components/client";
import { readDraft, saveDraft } from "@/lib/phone";
import { masked } from "@/lib/private-data";

type Got = { text: string; image: File | null } | null;
/** Asks the part of Torch that lives on the phone for what was shared. It gives it once. */
const fetchShared = () => new Promise<Got>((done) => { const sw = typeof navigator === "undefined" ? null : navigator.serviceWorker?.controller; if (!sw) return done(null); const c = new MessageChannel(), t = setTimeout(() => done(null), 3000); c.port1.onmessage = (e) => { clearTimeout(t); done(e.data as Got); }; sw.postMessage("torch:shared", [c.port2]); });

export function Share({ came, canSave }: { came: boolean; canSave: boolean }) {
  const api = useApi(), router = useRouter(), ready = useReady(), { user, workspaceId } = useApp(), { run, busy, error } = useAction();
  const [was, setWas] = useState(""), [text, setText] = useState(""), [image, setImage] = useState<{ file: File; url: string } | null>(null), [mine, setMine] = useState(false), [said, setSaid] = useState<string | null>(null);
  useEffect(() => { if (!came) return; let on = true; void fetchShared().then((g) => { if (!on) return; if (!g || (!g.text && !g.image)) return setSaid("Nothing arrived from the other app. You can paste it below."); setWas(g.text); setText(masked(g.text)); if (g.image) setImage({ file: g.image, url: URL.createObjectURL(g.image) }); }); return () => { on = false; }; }, [came]);
  useEffect(() => () => { if (image) URL.revokeObjectURL(image.url); }, [image]);
  const clear = (s: string) => { setWas(""); setText(""); setImage(null); setMine(false); setSaid(s); }, covered = Boolean(was) && text === masked(was) && text !== was;
  const send = () => { const k = `${user}:${workspaceId}:arena:new`, had = readDraft<string>(k), t = `I want to talk about this, which I shared from another app:\n\n${text.trim()}`; saveDraft(k, had && had !== t ? `${had}\n\n${t}` : t); router.push("/"); };
  const keep = () => void run(async () => { const f = new FormData(); f.set("file", image!.file); f.set("rightsConfirmed", "true"); await api("/api/assets", { method: "POST", form: f }); clear("The picture is in your library."); }, { refresh: false });
  return <div className="max-w-2xl" inert={!ready}>
    {said && <p role="status" className="mb-4 border-l-2 border-ember pl-4">{said}</p>}
    {image && <section aria-label="Picture" className="mb-6"><img src={image.url} alt="The picture you shared" className="max-h-80 max-w-full rounded-[12px]" />{canSave ? <><label className="mt-3 flex min-h-11 items-center gap-3"><input type="checkbox" className="size-5" checked={mine} onChange={(e) => setMine(e.target.checked)} />I may use this picture</label><Button disabled={busy || !mine} onClick={keep}>Save it to the library</Button></> : <p className="mt-2 text-sm text-muted">Your role cannot add pictures to the library.</p>}</section>}
    <label><span className="label">What Torch would get</span><textarea className="input" rows={9} maxLength={6000} value={text} placeholder="Paste a link or some text" onChange={(e) => { setText(e.target.value); setSaid(null); }} /></label>
    {covered && <p className="mt-2 text-sm text-muted">Phone numbers, email addresses and keys are covered. Names are not. <button type="button" className="min-h-11 underline underline-offset-2" onClick={() => setText(was)}>Show it as it was</button></p>}
    <div className="mt-4 flex flex-wrap gap-2"><Button disabled={!text.trim()} onClick={send}>Put it in the Arena</Button>{text.trim() && text !== masked(text) && <Button variant="secondary" onClick={() => { setWas(text); setText(masked(text)); }}>Cover private details</Button>}<Button variant="ghost" onClick={() => clear("Cancelled. Nothing was sent or kept.")}>Cancel</Button></div>
    <p className="mt-4 text-sm text-muted">In the Arena you can still change it. It goes to your agents only when you press send there.</p><ErrorText error={error} />
  </div>;
}
