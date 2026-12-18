import { NextResponse } from "next/server";
import { env } from "@/lib/env";

export const dynamic = "force-dynamic";

/**
 * Digital Asset Links for the optional Android app (a Trusted Web Activity wrapping this site).
 * Published only when ANDROID_TWA_PACKAGE and ANDROID_TWA_CERT_SHA256 are configured; otherwise 404.
 */
export function GET() {
  const e = env();
  if (!e.ANDROID_TWA_PACKAGE || !e.ANDROID_TWA_CERT_SHA256) return new NextResponse("Not configured", { status: 404 });
  return NextResponse.json([{
    relation: ["delegate_permission/common.handle_all_urls"],
    target: { namespace: "android_app", package_name: e.ANDROID_TWA_PACKAGE, sha256_cert_fingerprints: e.ANDROID_TWA_CERT_SHA256.split(",") },
  }], { headers: { "Cache-Control": "public, max-age=3600" } });
}
