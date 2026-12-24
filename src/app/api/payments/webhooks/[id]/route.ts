import { NextResponse, type NextRequest } from "next/server";
import { rateLimit } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { receiveEvent } from "@/payments/payments";

export const dynamic = "force-dynamic";

/** Paystack's messages for one brand's account. Checked and saved here; the worker acts on them. */
export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  if (!(await rateLimit(`paystack-webhook:${id}`, 6000, 3600))) return NextResponse.json({ error: "rate limited" }, { status: 429 });
  const raw = await req.text();
  if (raw.length > 512_000) return NextResponse.json({ error: "too large" }, { status: 413 });
  try { return NextResponse.json(await receiveEvent(id, raw, { current: req.headers.get("paystack-signature"), legacy: req.headers.get("x-paystack-signature") })); }
  catch (e) { return NextResponse.json({ error: e instanceof AppError ? e.message : "try again" }, { status: e instanceof AppError ? e.status : 500 }); }
}
