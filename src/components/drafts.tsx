"use client";
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import { dropDraft, forgetAll, readDraft, saveDraft } from "@/lib/phone";
import { Button } from "./ui";
import { useApi, useApp } from "./client";

/** State of a form that survives a lost connection, a reload and a closed app. Call `clear` when it is saved, or `reset` to empty the form too. Not for passwords or keys. */
export function useDraft<T>(name: string | null, initial: T) {
  const { user, workspaceId } = useApp(), key = name && `${user}:${workspaceId}:${name}`;
  const [first] = useState(initial), [value, setValue] = useState(initial), [kept, setKept] = useState(false);
  useEffect(() => {
    if (!key) return;
    let on = true;
    queueMicrotask(() => { const d = readDraft<T>(key); if (on && d !== null) { setValue(d); setKept(true); } });
    return () => { on = false; };
  }, [key]);
  const set = useCallback((v: T) => { setValue(v); if (key) saveDraft(key, v); }, [key]);
  const clear = useCallback(() => { setKept(false); if (key) dropDraft(key); }, [key]);
  const reset = useCallback(() => { setValue(first); clear(); }, [first, clear]);
  return { value, set, clear, reset, kept };
}
export function Kept({ show, again }: { show: boolean; again: () => void }) {
  if (!show) return null;
  return <p role="status" className="flex flex-wrap items-center gap-3 text-sm text-muted">This is what you typed before.<Button type="button" size="sm" onClick={again}>Start again</Button></p>;
}

const listen = (f: () => void) => { window.addEventListener("online", f); window.addEventListener("offline", f); return () => { window.removeEventListener("online", f); window.removeEventListener("offline", f); }; };
/** Shows at once that the phone has no connection, and brings the page up to date when it is back. */
export function Connection() {
  const on = useSyncExternalStore(listen, () => navigator.onLine, () => true), router = useRouter();
  useEffect(() => { const f = () => router.refresh(); window.addEventListener("online", f); return () => window.removeEventListener("online", f); }, [router]);
  return on ? null : <p role="status" className="sticky top-16 z-20 border-b border-warn/40 bg-bg px-4 py-2 text-center text-sm text-warn">No connection. You can keep typing, and save when it is back.</p>;
}

/** Signing out also removes what was typed on this phone, because someone else may use it next. */
export function useSignOut() {
  const api = useApi();
  return async () => { await api("/api/auth/logout", { method: "POST" }); forgetAll(); window.location.href = "/login"; };
}
