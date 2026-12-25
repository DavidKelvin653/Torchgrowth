import { NextResponse, type NextRequest } from "next/server";
import { rateLimit } from "@/lib/auth";
import { sha256Hex } from "@/lib/crypto";
import { AppError } from "@/lib/errors";
import { log } from "@/lib/log";
import { hookCall } from "@/workflows/service";

export const dynamic = "force-dynamic";
/** Another service starts a workflow. The secret address is the permission; an Idempotency-Key makes a repeated call count once. */
export async function POST(req: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params, no = (error: string, status: number) => NextResponse.json({ error }, { status });
  if (!/^[A-Za-z0-9_-]{20,100}$/.test(token)) return no("not found", 404);
  if (!(await rateLimit(`workflow-hook:${sha256Hex(token)}`, 300, 3600))) return no("rate limited", 429);
  const raw = await req.text(); if (raw.length > 32_000) return no("too large", 413);
  let body: unknown = null; if (raw) try { body = JSON.parse(raw); } catch { return no("send JSON", 422); }
  try { return NextResponse.json(await hookCall(token, body, req.headers.get("idempotency-key")?.slice(0, 200) ?? null), { status: 202 }); }
  catch (e) { if (e instanceof AppError) return no(e.status === 404 ? "not found" : e.message, e.status); log("error", "workflow webhook failed", { err: (e as Error).message }); return no("unexpected error", 500); }
}
