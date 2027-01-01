import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { rateLimit } from "@/lib/auth";
import { sha256Hex } from "@/lib/crypto";
import { env } from "@/lib/env";
import { AppError } from "@/lib/errors";
import { log } from "@/lib/log";
import { answerWithKey } from "@/rise/routine";

const Input = z.object({ key: z.string().min(20).max(600), do: z.enum(["snooze", "dismiss"]) }).strict();
/** The two buttons on a ringing phone. The key came inside the encrypted message. It puts that one alarm off or ends it; it signs nobody in and returns no text. */
export async function POST(req: NextRequest) {
  const fail = (message: string, status: number) => NextResponse.json({ error: { message } }, { status }), origin = req.headers.get("origin");
  if (origin && origin !== new URL(env().APP_BASE_URL).origin && origin !== req.nextUrl.origin) return fail("Cross-site request rejected", 403);
  const ip = (req.headers.get("x-forwarded-for") ?? "local").split(",")[0]!.trim(); if (!(await rateLimit(`rise:${sha256Hex(ip).slice(0, 24)}`, 60, 900))) return fail("Too many attempts", 429);
  const i = Input.safeParse(await req.json().catch(() => null)); if (!i.success) return fail("Alarm not found", 404);
  try { await answerWithKey(i.data.key, i.data.do); return NextResponse.json({ ok: true }, { headers: { "cache-control": "no-store" } }); }
  catch (e) { if (e instanceof AppError) return fail(e.message, e.status); log("error", "rise answer failed", { err: (e as Error).message }); return fail("Something went wrong", 500); }
}
