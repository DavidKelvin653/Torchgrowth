"use client";
import { useEffect, useState } from "react";
import { Download } from "lucide-react";

type BIPEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: "accepted" | "dismissed" }> };

/** Registers the service worker (production only) so Android Chrome can install the app. */
export function ServiceWorkerRegistration() {
  useEffect(() => {
    if (process.env.NODE_ENV !== "production" || !("serviceWorker" in navigator) || document.querySelector('meta[name="torch-public"]')) return;
    navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch(() => undefined);
  }, []);
  return null;
}

/** Shows "Install app" only when the browser offers installation (Android Chrome, desktop Chrome/Edge). */
export function InstallButton() {
  const [evt, setEvt] = useState<BIPEvent | null>(null);
  useEffect(() => {
    const on = (e: Event) => { e.preventDefault(); setEvt(e as BIPEvent); };
    window.addEventListener("beforeinstallprompt", on);
    window.addEventListener("appinstalled", () => setEvt(null));
    return () => window.removeEventListener("beforeinstallprompt", on);
  }, []);
  if (!evt) return null;
  return (
    <button onClick={async () => { await evt.prompt(); await evt.userChoice; setEvt(null); }}
      className="inline-flex min-h-10 items-center gap-1.5 rounded-full border border-ember/50 bg-ember/10 px-3 text-sm font-semibold text-ember hover:bg-ember/20">
      <Download size={16} aria-hidden /> Install app
    </button>
  );
}
