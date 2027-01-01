"use client";
import type { StudioId } from "@/lib/studios";
import { createContext, useCallback, useContext, useState, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import { isOnce } from "@/lib/once-paths";
import { actionKey } from "@/lib/phone";

type Ctx = { user: string; csrf: string; workspaceId: string | null; tz: string; /** Which studio is open, or null while there are none or nothing is chosen. */ studio?: StudioId | null };
const AppCtx = createContext<Ctx>({ user: "", csrf: "", workspaceId: null, tz: "Africa/Lagos" });

export function AppProvider({ value, children }: { value: Ctx; children: React.ReactNode }) {
  return <AppCtx.Provider value={value}>{children}</AppCtx.Provider>;
}
export const useApp = () => useContext(AppCtx);

export class ApiError extends Error {
  constructor(public code: string, message: string, public requestId?: string) {
    super(message);
  }
}

/** fetch wrapper: CSRF token + workspace header, JSON errors with stable codes. */
export function useApi() {
  const { user, csrf, workspaceId } = useApp();
  return useCallback(
    async <T = unknown,>(path: string, init: { method?: string; body?: unknown; form?: FormData; keepalive?: boolean } = {}): Promise<T> => {
      const headers: Record<string, string> = { "x-csrf-token": csrf };
      if (workspaceId) headers["x-workspace-id"] = workspaceId;
      if (init.body !== undefined) headers["content-type"] = "application/json";
      const method = init.method ?? (init.body || init.form ? "POST" : "GET"), payload = init.body !== undefined ? JSON.stringify(init.body) : undefined;
      const once = method === "POST" && payload !== undefined && isOnce(path) ? await actionKey([user, workspaceId, path, payload].join("\n")).catch(() => null) : null;
      if (once) headers["x-action-key"] = once.id;
      const lost = () => new ApiError("NO_ANSWER", method === "GET" ? "No answer from Torch. Try again when you have a connection." : once ? "No answer from Torch. Press again when you have a connection. It will not be done twice." : "No answer from Torch. Check whether it was done before you try again.");
      const res = await fetch(path, { method, headers, body: init.form ?? payload, credentials: "same-origin", keepalive: init.keepalive }).catch(() => { throw lost(); });
      const data = await res.json().catch(() => null);
      // An answer that is cut off, or that comes from something between the phone and Torch, says nothing about the action.
      if (data === null && (res.ok || res.status >= 500)) throw lost();
      if (res.ok || !["STILL_RUNNING", "INTERNAL_ERROR"].includes(data?.error?.code)) once?.answered();
      if (!res.ok) throw new ApiError(data?.error?.code ?? "HTTP_" + res.status, data?.error?.message ?? `Request failed (${res.status})`, data?.error?.requestId);
      return data as T;
    },
    [user, csrf, workspaceId],
  );
}

/** Runs an action with busy/error state and refreshes server data on success. */
export function useAction() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = useCallback(
    async <T,>(fn: () => Promise<T>, opts: { refresh?: boolean } = {}): Promise<T | undefined> => {
      setBusy(true);
      setError(null);
      try {
        const out = await fn();
        if (opts.refresh !== false) router.refresh();
        return out;
      } catch (e) {
        setError(e instanceof ApiError ? `${e.message}${e.requestId ? ` (ref ${e.requestId.slice(0, 8)})` : ""}` : (e as Error).message);
      } finally {
        setBusy(false);
      }
    },
    [router],
  );
  return { busy, error, setError, run };
}

/** On a small phone an error can appear behind the bottom menu, where nobody sees it. */
const reveal = (e: HTMLElement | null) => e?.scrollIntoView({ block: "nearest" });
export function ErrorText({ error }: { error: string | null }) {
  if (!error) return null;
  return (
    <p role="alert" ref={reveal} className="mt-2 scroll-mb-28 scroll-mt-28 rounded-[10px] border border-bad/40 bg-bad/10 px-3 py-2 text-sm text-bad">
      {error}
    </p>
  );
}

const never = () => () => {};
/** False until the code of the page runs. A button that only works with code must not take a tap before that: the tap would be lost. */
export const useReady = () => useSyncExternalStore(never, () => true, () => false);
/**
 * Use this for every form. On a slow phone a form is visible before its code runs, and what someone chooses in that moment stays on
 * screen but is never registered. So the form cannot be touched until it works.
 */
export function Form(props: React.ComponentProps<"form">) {
  return <form {...props} inert={!useReady()} />;
}
