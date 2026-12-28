"use client";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui";
import { ErrorText, Form, useAction, useApi } from "@/components/client";

function useOp(path: string) { const api = useApi(), a = useAction(); return { ...a, op: <T = Record<string, unknown>,>(op: string, body: object = {}) => a.run(() => api<T>(path, { body: { op, ...body } })) }; }
const HEALTH = "/api/system/health", BACKUP = "/api/system/backup", L = "label !mb-0", IN = "input mt-1.5";

export function BackupNow({ running }: { running: boolean }) {
  const { op, busy, error } = useOp(BACKUP), router = useRouter(), [until, setUntil] = useState(0), wait = running || until > 0;
  useEffect(() => { if (!wait) return; const t = setInterval(() => { router.refresh(); setUntil((u) => (u && Date.now() > u ? 0 : u)); }, 3000); return () => clearInterval(t); }, [wait, router]);
  return <div className="mt-4"><Button disabled={busy || running} onClick={() => void op("now").then((r) => { if (r) setUntil(Date.now() + 15_000); })}>{running ? "Being made…" : "Make a backup now"}</Button><ErrorText error={error} /></div>;
}
export function Resume() { const { op, busy, error } = useOp(BACKUP); return <div className="mt-2"><Button disabled={busy} onClick={() => void op("resume")}>This is my real Torch. Start backups</Button><ErrorText error={error} /></div>; }
export function KeyBox({ saved }: { saved: boolean }) {
  const { op, busy, error } = useOp(BACKUP), [open, setOpen] = useState(false), [password, setPassword] = useState(""), [key, setKey] = useState<string | null>(null), [copied, setCopied] = useState(false);
  if (key) return <div className="mt-4 max-w-xl"><p className="select-all break-all rounded-[10px] bg-elevated p-4 font-mono text-lg" aria-label="Recovery key">{key}</p><p className="mt-2 text-sm text-muted">Write it on paper, or put it in a password manager.</p>
    <div className="mt-3 flex flex-wrap gap-2"><Button onClick={() => void navigator.clipboard.writeText(key).then(() => setCopied(true)).catch(() => undefined)}>{copied ? "Copied" : "Copy"}</Button><Button variant="primary" disabled={busy} onClick={() => void op("saved").then((r) => { if (r) { setKey(null); setOpen(false); } })}>I saved it</Button></div><ErrorText error={error} /></div>;
  if (!open) return <Button className="mt-4" variant={saved ? undefined : "primary"} onClick={() => setOpen(true)}>Show the recovery key</Button>;
  return <Form className="mt-4 grid max-w-sm gap-3" onSubmit={(e) => { e.preventDefault(); void op<{ key: string }>("key", { password }).then((r) => { if (r) { setPassword(""); setKey(r.key); } }); }}><label className={L}>Your Torch password<input className={IN} type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} /></label><div className="flex gap-2"><Button variant="primary" disabled={busy}>Show</Button><Button type="button" variant="ghost" onClick={() => setOpen(false)}>Close</Button></div><ErrorText error={error} /></Form>;
}
type Phone = "checking" | "none" | "home" | "blocked" | "off" | "on";
export function PhoneAlerts({ phones }: { phones: number }) {
  const { op, busy, error, setError } = useOp(HEALTH), [state, setState] = useState<Phone>("checking"), [sent, setSent] = useState<string | null>(null);
  useEffect(() => { void (async (): Promise<Phone> => {
    if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) return /iphone|ipad/i.test(navigator.userAgent) ? "home" : "none";
    if (Notification.permission === "denied") return "blocked"; const r = await navigator.serviceWorker.getRegistration(); return !r ? "none" : (await r.pushManager.getSubscription()) ? "on" : "off";
  })().catch((): Phone => "none").then(setState); }, []);
  const on = async () => {
    // Asked first, straight after the tap: a phone ignores the question otherwise.
    if ((await Notification.requestPermission()) !== "granted") return setState(Notification.permission === "denied" ? "blocked" : "off");
    const k = await op<{ key: string }>("phone.key"); if (!k) return;
    try {
      const raw = Uint8Array.from(atob(k.key.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0)), s = await (await navigator.serviceWorker.ready).pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: raw }), j = s.toJSON();
      if (await op("phone.add", { device: { endpoint: s.endpoint, p256dh: j.keys?.p256dh, auth: j.keys?.auth } })) setState("on"); else await s.unsubscribe();
    } catch { setError("This phone could not turn on alerts. Try again with a connection."); }
  };
  const off = async () => { const s = await (await navigator.serviceWorker.ready).pushManager.getSubscription(); if (s && (await op("phone.remove", { endpoint: s.endpoint }))) { await s.unsubscribe(); setState("off"); } };
  return <div className="mt-4 grid justify-items-start gap-3">{state === "off" && <Button variant="primary" disabled={busy} onClick={() => void on()}>Turn on alerts on this phone</Button>}{state === "on" && <><p>Alerts are on for this phone.</p><Button variant="ghost" disabled={busy} onClick={() => void off()}>Turn off on this phone</Button></>}
    {state === "home" && <p>On an iPhone, first add Torch to your home screen: tap Share, then Add to Home Screen. Open it from there and come back to this page.</p>}{state === "blocked" && <p>Notifications from Torch are blocked on this phone. Allow them in the settings of your browser, then open this page again.</p>}{state === "none" && <p>This browser cannot receive alerts. Open Torch in Chrome on your phone.</p>}
    {phones > 0 && <Button disabled={busy} onClick={() => void op<{ phones: number }>("test").then((r) => { if (r) setSent(`Sent to ${r.phones} ${r.phones === 1 ? "phone" : "phones"}. It should arrive in a few seconds.`); })}>Send a test alert</Button>}{sent && <p role="status">{sent}</p>}<ErrorText error={error} /></div>;
}
export function Fixed({ id }: { id: string }) { const { op, busy, error } = useOp(HEALTH); return <span><Button size="sm" variant="ghost" disabled={busy} onClick={() => void op("fixed", { id })}>This is fixed</Button><ErrorText error={error} /></span>; }
export function TellForm() {
  const { op, busy, error } = useOp(HEALTH), [message, setMessage] = useState("");
  return <Form className="mt-4 grid max-w-xl gap-3" onSubmit={(e) => { e.preventDefault(); void op("tell", { message }).then((r) => { if (r) setMessage(""); }); }}><label className={L}>Tell everyone about a problem<textarea className={IN} required minLength={5} maxLength={500} rows={3} placeholder="Payments are slow today. We are working on it." value={message} onChange={(e) => setMessage(e.target.value)} /></label><div><Button disabled={busy}>Show on the status page</Button></div><ErrorText error={error} /></Form>;
}
export function Solve({ id }: { id: string }) {
  const { op, busy, error } = useOp(HEALTH), [solution, setSolution] = useState("");
  return <Form className="mt-2 grid max-w-xl gap-2" onSubmit={(e) => { e.preventDefault(); void op("solve", { id, solution }); }}><label className={L}>What happened (optional)<input className={IN} maxLength={500} value={solution} onChange={(e) => setSolution(e.target.value)} /></label><div><Button size="sm" disabled={busy}>Solved</Button></div><ErrorText error={error} /></Form>;
}
export function AwayForm({ away }: { away: { endpoint: string; bucket: string } | null }) {
  const { op, busy, error } = useOp(BACKUP), [f, setF] = useState({ endpoint: "", region: "auto", bucket: "", keyId: "", secret: "" }), F = (k: keyof typeof f, label: string, more: object = {}) => <label className={L}>{label}<input className={IN} required autoComplete="off" value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} {...more} /></label>;
  if (away) return <div className="mt-3"><p className="break-all">{away.endpoint}</p><Button className="mt-2" variant="ghost" disabled={busy} onClick={() => void op("away", { storage: null })}>Stop using this storage</Button><p className="text-sm text-muted">The copies there stay until you delete them.</p><ErrorText error={error} /></div>;
  return <Form className="mt-4 grid max-w-xl gap-4" onSubmit={(e) => { e.preventDefault(); void op("away", { storage: f }).then((r) => { if (r) setF({ ...f, secret: "", keyId: "" }); }); }}>{F("endpoint", "Address", { type: "url", placeholder: "https://account.r2.cloudflarestorage.com" })}<div className="grid gap-4 sm:grid-cols-2">{F("bucket", "Bucket")}{F("region", "Region")}</div>{F("keyId", "Access key ID")}{F("secret", "Secret access key", { type: "password", autoComplete: "new-password" })}<div><Button disabled={busy}>Check and save</Button></div><ErrorText error={error} /></Form>;
}
