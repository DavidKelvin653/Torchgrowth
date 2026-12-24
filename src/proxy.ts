import { NextResponse, type NextRequest } from "next/server";
import { DOMAIN_HEADER, hostOf, plan, routeHost, type Route } from "@/lib/domain-routing";

/** Sends a connected domain to its website. Requests for Torch itself pass through without a database lookup. */
export async function proxy(req: NextRequest) {
  // Only this file may set the header, so a visitor cannot pretend to come from a connected domain.
  const headers = new Headers(req.headers);
  headers.delete(DOMAIN_HEADER);
  const host = hostOf(req.headers.get("host"));
  const route: Route = await routeHost(host).catch(() => ({ kind: "unknown" as const }));
  const p = plan(route, req.method, req.nextUrl.pathname, req.nextUrl.search);
  if (p.do === "text") return new NextResponse(p.body, { status: p.status, headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" } });
  if (p.do === "redirect") return NextResponse.redirect(p.to, 308);
  if (p.do === "next") return NextResponse.next({ request: { headers } });
  headers.set(DOMAIN_HEADER, host!);
  const url = req.nextUrl.clone();
  url.pathname = p.path;
  return NextResponse.rewrite(url, { request: { headers } });
}

export const config = {
  // Uploads (api/assets) must stay out: a proxied request body is cut off at 10 MB without an error. They need a session,
  // which a connected domain never has. Static files and health checks do not need routing.
  matcher: ["/((?!_next/static|_next/image|api/assets|api/health).*)"],
};
