import { z } from "zod";
import { authed, wsOf } from "@/lib/api";
import { q1 } from "@/lib/db";
import { AppError } from "@/lib/errors";

// Subtitles (SubRip) for a finished render, for uploading alongside the video.
export const GET = authed<{ id: string }>(async ({ req, user, params }) => {
  const ws = await wsOf(req, user);
  const r = await q1<{ srt: string | null }>(`SELECT srt FROM commercial_renders WHERE workspace_id=$1 AND id=$2 AND status='done'`, [ws.id, z.string().uuid().parse(params.id)]);
  if (!r?.srt) throw new AppError("NOT_FOUND", "No subtitles for this render", 404);
  return new Response(r.srt, { headers: { "Content-Type": "application/x-subrip; charset=utf-8", "Content-Disposition": `attachment; filename="commercial-${params.id.slice(0, 8)}.srt"` } });
});
