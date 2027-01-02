import { NextResponse, type NextRequest } from "next/server";
import { rateLimit } from "@/lib/auth";
import { sha256Hex } from "@/lib/crypto";
import { AppError } from "@/lib/errors";
import { log } from "@/lib/log";
import { heard } from "@/listen/outcomes";

export const dynamic = "force-dynamic";
/** The business's own server says that somebody who agreed came or succeeded. The secret address is the permission; see docs/studios.md. */
export async function POST(req: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params, no = (error: string, status: number) => NextResponse.json({ error }, { status });
  if (!/^[A-Za-z0-9_-]{20,100}$/.test(token)) return no("not found", 404);
  if (!(await rateLimit(`outcomes:${sha256Hex(token)}`, 5000, 3600))) return no("rate limited", 429);
  const raw = await req.text(); if (raw.length > 2000) return no("too large", 413);
  let body: unknown; try { body = JSON.parse(raw); } catch { return no("send JSON", 422); }
  try { return NextResponse.json(await heard(token, body), { status: 202 }); }
  catch (e) { if (e instanceof AppError) return no(e.status === 404 ? "not found" : e.message, e.status); log("error", "outcome webhook failed", { err: (e as Error).message }); return no("unexpected error", 500); }
}
