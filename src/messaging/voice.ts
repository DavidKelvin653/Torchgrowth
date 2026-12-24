import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { z } from "zod";
import { q, q1 } from "@/lib/db";
import { audit } from "@/lib/audit";
import { decryptSecret } from "@/lib/crypto";
import { AppError, notFound } from "@/lib/errors";
import { log } from "@/lib/log";
import { meterAudio } from "@/ai/engine";
import { keyAad, PROVIDER_META, type ProviderRow } from "@/ai/providers";
import { answerFor, stopped } from "./auto-reply";
import { mediaPath, readMedia } from "./meta";

/**
 * Voice notes, written out by a provider the owner added and pays for. The text helps a person answer. It never answers by itself:
 * automatic answers skip every voice note, clear or not.
 */
const MAX_MINUTES = 5, SURE = 0.6, KINDS = ["openai", "openai_compatible"];
export type Part = { t: string; u: boolean };
export const VoiceInput = z.object({ on: z.boolean(), providerId: z.string().uuid().nullable(), model: z.string().trim().max(120).nullable(), pricePerMinute: z.number().min(0).max(100).nullable() }).strict();
export const voiceProviders = (workspaceId: string) => q<{ id: string; label: string; is_paid: boolean }>(`SELECT id, label, is_paid FROM ai_providers WHERE workspace_id=$1 AND scope<>'builtin' AND enabled AND kind=ANY($2) ORDER BY priority`, [workspaceId, KINDS]);
export async function saveVoice(workspaceId: string, userId: string, raw: unknown) {
  const b = VoiceInput.parse(raw), p = b.providerId ? (await voiceProviders(workspaceId)).find((x) => x.id === b.providerId) : null;
  if (b.providerId && !p) throw notFound("AI provider");
  if (b.on && (!p || !b.model)) throw new AppError("VOICE_PROVIDER", "Choose the provider and enter its speech model", 422);
  if (b.on && p!.is_paid && !b.pricePerMinute) throw new AppError("VOICE_PRICE", "Enter what one minute costs, so your AI spending limits can hold", 422);
  await q(`INSERT INTO inbox_settings(workspace_id, voice_on, voice_provider_id, voice_model, voice_price_per_minute) VALUES ($1,$2,$3,$4,$5) ON CONFLICT (workspace_id) DO UPDATE SET voice_on=$2, voice_provider_id=$3, voice_model=$4, voice_price_per_minute=$5`, [workspaceId, b.on, b.providerId, b.model || null, b.pricePerMinute]);
  await audit({ workspaceId, actor: `user:${userId}`, action: "messaging.voice_notes", entityType: "workspace", entityId: workspaceId, metadata: { on: b.on, model: b.model } });
}

const Answer = z.object({ text: z.string(), segments: z.array(z.object({ text: z.string(), avg_logprob: z.number().optional(), no_speech_prob: z.number().optional(), compression_ratio: z.number().optional() }).passthrough()).optional().nullable(), logprobs: z.array(z.object({ token: z.string(), logprob: z.number() }).passthrough()).optional().nullable() }).passthrough();
/** Splits the text into sure and unsure pieces. A model that gives no confidence is treated as unsure throughout. */
export function confidence(raw: unknown): { text: string; parts: Part[]; clear: boolean; known: boolean } {
  const a = Answer.parse(raw), text = a.text.trim(), parts: Part[] = [];
  const add = (t: string, u: boolean) => { const last = parts.at(-1); if (last && last.u === u) last.t += t; else parts.push({ t, u }); };
  if (a.logprobs?.length) {
    // Tokens are pieces of words, so a word is as sure as its least sure piece.
    const words: { t: string; p: number }[] = [];
    for (const x of a.logprobs) { const p = Math.exp(x.logprob), w = words.at(-1); if (!w || /^\s/.test(x.token)) words.push({ t: x.token, p }); else { w.t += x.token; w.p = Math.min(w.p, p); } }
    for (const w of words) add(w.t, w.p < SURE);
  } else if (a.segments?.length && a.segments.every((s) => s.avg_logprob !== undefined)) for (const s of a.segments) add(s.text, Math.exp(s.avg_logprob!) < SURE || (s.no_speech_prob ?? 0) > 0.5 || (s.compression_ratio ?? 0) > 2.4);
  else return { text, parts: text ? [{ t: text, u: true }] : [], clear: false, known: false };
  if (parts.length) parts[0]!.t = parts[0]!.t.trimStart();
  return { text, parts, clear: Boolean(text) && !parts.some((p) => p.u), known: true };
}
const run = promisify(execFile);
async function minutesOf(file: string) {
  const { stdout } = await run("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", file], { timeout: 15000, maxBuffer: 65536 }), s = Number(stdout.trim());
  if (!Number.isFinite(s) || s <= 0) throw new AppError("BAD_AUDIO", "The recording cannot be read", 422);
  return s / 60;
}
const EXT: Record<string, string> = { "audio/ogg": "ogg", "audio/mpeg": "mp3", "audio/mp4": "m4a", "audio/aac": "aac", "audio/amr": "amr" };
async function ask(p: ProviderRow, key: string | null, model: string, data: Buffer, type: string) {
  const f = new FormData(), whisper = /whisper/i.test(model);
  f.append("model", model); f.append("file", new File([new Uint8Array(data)], `voice.${EXT[type] ?? "ogg"}`, { type }));
  // Whisper models give confidence per sentence, the newer ones per word.
  f.append("response_format", whisper ? "verbose_json" : "json"); if (!whisper) f.append("include[]", "logprobs");
  f.append("prompt", "A customer in Nigeria writes to a shop, in Nigerian English or Pidgin. Prices are in naira.");
  const base = (p.base_url ?? PROVIDER_META[p.kind].defaultBaseUrl ?? "").replace(/\/+$/, "");
  const res = await fetch(`${base}/audio/transcriptions`, { method: "POST", headers: key ? { authorization: `Bearer ${key}` } : {}, body: f, redirect: "error", signal: AbortSignal.timeout(90_000) }).catch(() => { throw new AppError("VOICE_UNREACHABLE", `${p.label} did not answer`, 502); });
  if (!res.ok) throw new AppError("VOICE_REJECTED", res.status === 401 || res.status === 403 ? `${p.label} refused the key` : res.status === 404 ? `${p.label} does not know the model "${model}"` : `${p.label} answered ${res.status}`, 502);
  return res.json();
}
/** Worker: a few at a time. Each attempt is counted before it starts, because it may cost money. */
export async function transcribeNotes(limit = 5) {
  if (await stopped()) return 0;
  await q(`UPDATE inbox_messages SET transcript_state='failed', transcript_note='Torch stopped while writing this out' WHERE transcript_state='working' AND at < now() - interval '1 hour'`);
  let done = 0;
  for (const m of await q<{ id: string; workspace_id: string; media_type: string; voice_model: string; voice_price_per_minute: string | null; transcript_tries: number; voice_provider_id: string }>(`SELECT m.id, t.workspace_id, m.media_type, s.voice_model, s.voice_price_per_minute, m.transcript_tries, s.voice_provider_id FROM inbox_messages m JOIN inbox_threads t ON t.id=m.thread_id JOIN inbox_settings s ON s.workspace_id=t.workspace_id AND s.voice_on AND s.voice_provider_id IS NOT NULL AND s.voice_model IS NOT NULL JOIN workspaces w ON w.id=t.workspace_id AND w.status='ACTIVE'
      WHERE m.media_kind='audio' AND m.media_state='ready' AND m.transcript_state IS NULL AND m.at > now() - interval '2 days' ORDER BY m.at LIMIT $1`, [limit])) {
    if (!(await q1(`UPDATE inbox_messages SET transcript_state='working', transcript_tries=transcript_tries+1 WHERE id=$1 AND transcript_state IS NULL RETURNING id`, [m.id]))) continue;
    const fail = (note: string, again = false) => q(`UPDATE inbox_messages SET transcript_state=$2, transcript_note=$3 WHERE id=$1`, [m.id, again && m.transcript_tries < 2 ? null : "failed", note.slice(0, 200)]);
    try {
      const p = await q1<ProviderRow>(`SELECT * FROM ai_providers WHERE id=$1 AND workspace_id=$2 AND scope<>'builtin' AND enabled AND suspended_at IS NULL`, [m.voice_provider_id, m.workspace_id]);
      if (!p || !KINDS.includes(p.kind)) throw new AppError("VOICE_PROVIDER", "The AI provider for voice notes is switched off", 409);
      if (p.is_paid && !Number(m.voice_price_per_minute)) throw new AppError("VOICE_PRICE", "The price per minute is missing", 409);
      const minutes = await minutesOf(mediaPath(m.workspace_id, m.id));
      if (minutes > MAX_MINUTES) { await fail(`Longer than ${MAX_MINUTES} minutes. Please listen to it.`); continue; }
      // Everything that can fail here fails before any cost is reserved.
      const key = p.api_key_ciphertext ? decryptSecret(p.api_key_ciphertext, keyAad(p.id)) : null;
      const { data } = await readMedia(m.workspace_id, m.id), cost = p.is_paid ? minutes * Number(m.voice_price_per_minute) : 0;
      const r = confidence(await meterAudio({ workspaceId: m.workspace_id, provider: p, model: m.voice_model, cost, isFree: (e) => e instanceof AppError && e.code === "VOICE_REJECTED" }, () => ask(p, key, m.voice_model, data, m.media_type)));
      if (!r.text) { await fail("No words were heard"); continue; }
      await q(`UPDATE inbox_messages SET transcript=$2, transcript_parts=$3, transcript_clear=$4, transcript_state='ready', transcript_note=$5 WHERE id=$1`, [m.id, r.text.slice(0, 8000), JSON.stringify(r.parts), r.clear, r.known ? null : "This model does not say how sure it is, so check all of it."]); done++;
    } catch (e) { log("warn", "voice note not written out", { messageId: m.id, err: (e as Error).message }); await fail(e instanceof AppError ? e.message : "The recording could not be written out", e instanceof AppError && e.code === "VOICE_UNREACHABLE"); }
  }
  return done;
}

const DETAILS = /(₦|\bngn\b|\bnaira\b|\d|\bk\b|\b(hundred|thousand|million|one|two|three|four|five|six|seven|eight|nine|ten|dozen)\b|\b(today|tomorrow|tonight|yesterday|monday|tuesday|wednesday|thursday|friday|saturday|sunday|january|february|march|april|june|july|august|september|october|november|december|next week|weekend|o'?clock)\b|\b(street|avenue|road|close|estate|junction|bus stop|house number|crescent|address|deliver to|bring (it|am) to)\b)/i;
/** A first version for a person to read, change and send. It repeats amounts, dates and addresses back instead of trusting them. */
export async function voiceDraft(workspaceId: string, name: string | null, transcript: string, clear: boolean) {
  const hi = `Hello${name ? ` ${name.trim().split(/\s+/)[0]}` : ""}, thank you for your voice note.`, quote = transcript.length > 400 ? `${transcript.slice(0, 400).replace(/\s+\S*$/, "")}…` : transcript;
  if (DETAILS.test(transcript)) return `${hi} To be sure I have the details right, I heard: “${quote}” Is that correct?`;
  if (!clear) return `${hi} I could not hear all of it clearly. Could you please type the main part?`;
  const v = await answerFor(workspaceId, transcript);
  return v.send ? `${hi} ${v.text}` : null;
}
