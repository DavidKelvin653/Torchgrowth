import { NextResponse, type NextRequest } from "next/server";
import { rateLimit } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { emailEvent } from "@/messaging/webhooks";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  if (!(await rateLimit(`email-webhook:${id}`, 6000, 3600))) return NextResponse.json({ error: "rate limited" }, { status: 429 });
  const raw = await req.text();
  if (raw.length > 512_000) return NextResponse.json({ error: "too large" }, { status: 413 });
  const h = req.headers;
  try { return NextResponse.json(await emailEvent(id, raw, { authorization: h.get("authorization"), svixId: h.get("svix-id"), svixTs: h.get("svix-timestamp"), svixSig: h.get("svix-signature") })); }
  catch (e) { return NextResponse.json({ error: e instanceof AppError ? e.message : "invalid" }, { status: e instanceof AppError ? e.status : 400 }); }
}
