import { NextResponse, type NextRequest } from "next/server";
import { rateLimit } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { receiveCallback } from "@/agents/connect";

export const dynamic = "force-dynamic";

/** Signed asynchronous results from external agents: X-Torch-Timestamp + X-Torch-Signature (HMAC of "<ts>.<body>"). */
export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  if (!/^[0-9a-f-]{36}$/.test(id)) return NextResponse.json({ error: "not found" }, { status: 404 });
  if (!(await rateLimit(`ext-callback:${id}`, 600, 3600))) return NextResponse.json({ error: "rate limited" }, { status: 429 });
  const raw = await req.text();
  if (raw.length > 32_000) return NextResponse.json({ error: "too large" }, { status: 413 });
  try {
    return NextResponse.json(await receiveCallback(id, raw, req.headers.get("x-torch-timestamp"), req.headers.get("x-torch-signature")));
  } catch (e) {
    return NextResponse.json({ error: e instanceof AppError ? e.message : "invalid" }, { status: e instanceof AppError ? e.status : 400 });
  }
}
