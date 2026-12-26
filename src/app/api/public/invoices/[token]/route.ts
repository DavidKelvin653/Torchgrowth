import { NextResponse, type NextRequest } from "next/server";
import { z, ZodError } from "zod";
import { rateLimit } from "@/lib/auth";
import { sha256Hex } from "@/lib/crypto";
import { isAppHost } from "@/lib/domain-routing";
import { AppError } from "@/lib/errors";
import { answerQuote } from "@/payments/invoices";
import { startPayment } from "@/payments/payments";

export const dynamic = "force-dynamic";
const Body = z.discriminatedUnion("do", [z.object({ do: z.literal("pay"), all: z.boolean().default(false), email: z.string().max(200).nullable().default(null) }).strict(), z.object({ do: z.enum(["accept", "decline"]) }).strict()]);

export async function POST(req: NextRequest, ctx: { params: Promise<{ token: string }> }) {
  if (!isAppHost(req.headers.get("host"))) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const { token } = await ctx.params, ip = (req.headers.get("x-forwarded-for") ?? "").split(",")[0]!.trim() || "unknown";
  if (!(await rateLimit(`invoice:${sha256Hex(token).slice(0, 24)}`, 40, 3600)) || !(await rateLimit(`invoice-ip:${sha256Hex(ip).slice(0, 24)}`, 120, 3600))) return NextResponse.json({ error: "Too many tries. Wait a few minutes." }, { status: 429 });
  try {
    const b = Body.parse(await req.json());
    if (b.do === "pay") return NextResponse.json(await startPayment(token, b.email, null, b.all));
    await answerQuote(token, b.do === "accept");
    return NextResponse.json({ ok: true });
  } catch (e) { return NextResponse.json({ error: e instanceof ZodError ? e.issues[0]?.message : e instanceof AppError ? e.message : "Something went wrong. Nothing was charged." }, { status: e instanceof AppError ? e.status : e instanceof ZodError ? 422 : 500 }); }
}
