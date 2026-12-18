import { NextResponse, type NextRequest } from "next/server";
import { rateLimit } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { whatsappEvent, whatsappVerify } from "@/messaging/webhooks";

export const dynamic = "force-dynamic";
const err = (e: unknown) => NextResponse.json({ error: e instanceof AppError ? e.message : "invalid" }, { status: e instanceof AppError ? e.status : 400 });

export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const p = req.nextUrl.searchParams;
  try { return new NextResponse(await whatsappVerify((await ctx.params).id, p.get("hub.mode"), p.get("hub.verify_token"), p.get("hub.challenge")), { headers: { "content-type": "text/plain" } }); } catch (e) { return err(e); }
}
export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  if (!(await rateLimit(`wa-webhook:${id}`, 6000, 3600))) return NextResponse.json({ error: "rate limited" }, { status: 429 });
  const raw = await req.text();
  if (raw.length > 512_000) return NextResponse.json({ error: "too large" }, { status: 413 });
  try { return NextResponse.json(await whatsappEvent(id, raw, req.headers.get("x-hub-signature-256"))); } catch (e) { return err(e); }
}
