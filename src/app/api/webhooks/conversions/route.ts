import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { q1 } from "@/lib/db";
import { rateLimit } from "@/lib/auth";
import { EVENT_TYPES, recordConversion, verifyWebhookSignature } from "@/domain/conversions";

const Touch = z.object({ clickId: z.string().max(40).optional(), linkCode: z.string().max(20).optional(), at: z.string().datetime({ offset: true }).optional() }).strict();
const Body = z.object({ workspaceId: z.string().uuid(), ref: z.string().min(1).max(120), occurredAt: z.string().datetime({ offset: true }), amount: z.number().min(0).max(1e10).nullable().default(null), currency: z.string().regex(/^[A-Z]{3}$/).nullable().default(null),
  linkCode: z.string().max(20).nullable().default(null), clickId: z.string().max(40).nullable().default(null), campaign: z.string().max(20).nullable().default(null),
  event: z.enum(EVENT_TYPES).default("purchase"), touches: z.array(Touch).max(19).default([]) });

/**
 * Signed conversion webhook (disabled unless CONVERSION_WEBHOOK_SECRET is set). Header:
 * X-Torch-Signature: sha256=<hex HMAC-SHA256(raw body)>. Idempotent per `ref`; events older than 7 days are refused.
 * Optional: event (registration|app_download|trial|purchase|subscription|lead|other), clickId (the tg_click value),
 * campaign (the tg_campaign value), touches [{ clickId } | { linkCode, at }] for earlier visits, oldest first.
 */
export async function POST(req: NextRequest) {
  if (!(await rateLimit("webhook:conversions", 600, 3600))) return NextResponse.json({ error: "rate limited" }, { status: 429 });
  const raw = await req.text();
  if (raw.length > 10_000 || !verifyWebhookSignature(raw, req.headers.get("x-torch-signature"))) return NextResponse.json({ error: "invalid signature" }, { status: 401 });
  const parsed = Body.safeParse(JSON.parse(raw));
  if (!parsed.success) return NextResponse.json({ error: "invalid body" }, { status: 422 });
  const b = parsed.data;
  if (Date.now() - new Date(b.occurredAt).getTime() > 7 * 864e5) return NextResponse.json({ error: "event too old" }, { status: 422 });
  if (!(await q1(`SELECT 1 FROM workspaces WHERE id=$1`, [b.workspaceId]))) return NextResponse.json({ error: "unknown workspace" }, { status: 404 });
  const r = await recordConversion(b.workspaceId, { occurredAt: new Date(b.occurredAt), revenue: b.amount, currency: b.currency, linkCode: b.linkCode, clickId: b.clickId, campaignRef: b.campaign, eventType: b.event, touches: b.touches, externalRef: b.ref, source: "webhook" }, "webhook").catch((e: Error) => ({ error: e.message }));
  if ("error" in r) return NextResponse.json(r, { status: 422 });
  return NextResponse.json({ ok: true, duplicate: r.duplicate, attributionBasis: r.attributionBasis });
}
