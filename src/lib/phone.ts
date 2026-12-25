/**
 * What this phone keeps by itself: unfinished forms (7 days) and keys of actions that got no answer (6 hours).
 * It holds only what the person typed, never something loaded from the server, and signing out removes it.
 */
const DRAFT = "tg-draft:", SENT = "tg-sent:", WEEK = 7 * 86400_000, SIX_HOURS = 6 * 3600_000;
const memory = new Map<string, string>(); // for a browser that refuses storage
const store = () => { try { return window.localStorage; } catch { return null; } };
function put(k: string, v: unknown, forMs: number) { const s = JSON.stringify({ v, until: Date.now() + forMs }); memory.set(k, s); try { store()?.setItem(k, s); } catch { /* full: memory still has it */ } }
function get<T>(k: string): T | null {
  try { const s = store()?.getItem(k) ?? memory.get(k); if (!s) return null; const x = JSON.parse(s) as { v: T; until: number }; if (x.until > Date.now()) return x.v; } catch { /* unreadable */ }
  drop(k); return null;
}
function drop(k: string) { memory.delete(k); try { store()?.removeItem(k); } catch { /* refused */ } }

export const saveDraft = (k: string, v: unknown) => put(DRAFT + k, v, WEEK);
export const readDraft = <T,>(k: string) => get<T>(DRAFT + k);
export const dropDraft = (k: string) => drop(DRAFT + k);
export function forgetAll() { memory.clear(); const s = store(); if (s) for (const k of Object.keys(s)) if (k.startsWith(DRAFT) || k.startsWith(SENT)) drop(k); }

async function hash(text: string) {
  const b = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
  return Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
}
/** The same press, sent again after a lost answer, carries the same key. Null when the browser cannot make one. */
export async function actionKey(what: string): Promise<{ id: string; answered: () => void } | null> {
  if (typeof crypto === "undefined" || !crypto.subtle || !crypto.randomUUID) return null;
  const k = SENT + (await hash(what)), id = get<string>(k) ?? crypto.randomUUID();
  put(k, id, SIX_HOURS);
  return { id, answered: () => drop(k) };
}
