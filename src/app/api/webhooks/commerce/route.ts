import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { q1 } from "@/lib/db";
import { rateLimit } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { verifyWebhookSignature } from "@/domain/conversions";
import { recordCart, recordOrder } from "@/domain/commerce";

export const dynamic = "force-dynamic";

/**
 * Store events, signed like the conversion webhook (X-Torch-Signature: sha256=<hex HMAC of the raw body with CONVERSION_WEBHOOK_SECRET>).
 * Body: { workspaceId, type: "order" | "cart", data } — order data per OrderInput, cart data per CartInput.
 */
export async function POST(req: NextRequest) {
  if (!(await rateLimit("webhook:commerce", 3000, 3600))) return NextResponse.json({ error: "rate limited" }, { status: 429 });
  const raw = await req.text();
  if (raw.length > 100_000 || !verifyWebhookSignature(raw, req.headers.get("x-torch-signature"))) return NextResponse.json({ error: "invalid signature" }, { status: 401 });
  try {
    const b = z.object({ workspaceId: z.string().uuid(), type: z.enum(["order", "cart"]), data: z.unknown() }).strict().parse(JSON.parse(raw));
    if (!(await q1(`SELECT 1 FROM workspaces WHERE id=$1`, [b.workspaceId]))) return NextResponse.json({ error: "unknown workspace" }, { status: 404 });
    return NextResponse.json(b.type === "order" ? await recordOrder(b.workspaceId, "webhook:commerce", b.data, "webhook") : await recordCart(b.workspaceId, "webhook:commerce", b.data));
  } catch (e) {
    return NextResponse.json({ error: e instanceof AppError ? e.message : e instanceof z.ZodError ? e.issues[0]?.message : "invalid body" }, { status: e instanceof AppError ? e.status : 422 });
  }
}
