"use client";
/** One browser registration serves the owner's alerts and TorchRise. Each keeps its own list on the server, so turning one off never silences the other. */
export type PushState = "none" | "home" | "blocked" | "off" | "on";
export type PushDevice = { endpoint: string; p256dh?: string; auth?: string };
const current = async () => (await navigator.serviceWorker.getRegistration())?.pushManager.getSubscription() ?? null;
export const pushEndpoint = async () => ("serviceWorker" in navigator && "PushManager" in window ? (await current().catch(() => null))?.endpoint ?? null : null);
/** `known` asks the server whether this phone is on that list. */
export async function pushState(known: (endpoint: string) => Promise<boolean>): Promise<PushState> {
  if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) return /iphone|ipad/i.test(navigator.userAgent) ? "home" : "none";
  if (Notification.permission === "denied") return "blocked"; if (!(await navigator.serviceWorker.getRegistration())) return "none";
  const s = await current(); return s && (await known(s.endpoint)) ? "on" : "off";
}
/** Call it straight after a tap: a phone ignores the question otherwise. */
export const askPush = async (): Promise<"granted" | "blocked" | "off"> => { const a = await Notification.requestPermission(); return a === "granted" ? "granted" : a === "denied" ? "blocked" : "off"; };
export async function subscribePush(key: string): Promise<PushDevice> {
  const raw = Uint8Array.from(atob(key.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0)), s = await (await navigator.serviceWorker.ready).pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: raw }), j = s.toJSON();
  return { endpoint: s.endpoint, p256dh: j.keys?.p256dh, auth: j.keys?.auth };
}
