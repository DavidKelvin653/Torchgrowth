import { NextResponse, type NextRequest } from "next/server";
import { ZodError } from "zod";
import { rateLimit } from "@/lib/auth";
import { sha256Hex } from "@/lib/crypto";
import { AppError } from "@/lib/errors";
import { applyAffiliate } from "@/domain/commerce";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest, ctx: { params: Promise<{ slug: string }> }) {
  const { slug } = await ctx.params;
  const ip = (req.headers.get("x-forwarded-for") ?? "").split(",")[0]!.trim() || "unknown";
  if (!(await rateLimit(`partner-apply:${slug}:${sha256Hex(ip).slice(0, 24)}`, 5, 3600))) return NextResponse.json({ error: "Too many applications from here" }, { status: 429 });
  try { return NextResponse.json(await applyAffiliate(slug, await req.json())); }
  catch (e) { return NextResponse.json({ error: e instanceof ZodError ? e.issues[0]?.message : e instanceof AppError ? e.message : "Invalid request" }, { status: e instanceof AppError ? e.status : 422 }); }
}
