import { NextResponse, type NextRequest } from "next/server";
import { hostOf, plan, routeHost, SITE_HEADER, unavailable } from "@/lib/domain-routing";

/** Decides by hostname. Torch's own address passes through without a database lookup; anything unrecognised is refused. */
export async function proxy(req: NextRequest) {
  // Only this file may set the header, so a visitor cannot pretend to come from a connected domain.
  const headers = new Headers(req.headers);
  headers.delete(SITE_HEADER);
  const p = plan(await routeHost(hostOf(req.headers.get("host"))), req.method, req.nextUrl.pathname, req.nextUrl.search);
  if (p.do === "refuse") return unavailable(p.status);
  if (p.do === "text") return new NextResponse(p.body, { headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" } });
  // Browsers remember a permanent redirect for ever unless told otherwise, which would outlive a change of domain.
  if (p.do === "redirect") return NextResponse.redirect(p.to, { status: 308, headers: { "cache-control": "public, max-age=3600" } });
  if (p.site) {
    headers.set(SITE_HEADER, p.site);
    // A website needs only its own A/B test cookies. Torch's session is never passed on, even if a browser sent one.
    const own = (req.headers.get("cookie") ?? "").split(";").map((c) => c.trim()).filter((c) => c.startsWith("tg_x_"));
    if (own.length) headers.set("cookie", own.join("; ")); else headers.delete("cookie");
  }
  if (p.do === "next") return NextResponse.next({ request: { headers } });
  const url = req.nextUrl.clone();
  url.pathname = p.path;
  return NextResponse.rewrite(url, { request: { headers } });
}

export const config = {
  // Three things skip the proxy. Public build files. Health checks, which the hosting provider calls by its own name.
  // And exactly the upload address: a proxied body is cut off at 10 MB without an error. authed() checks its hostname.
  matcher: ["/((?!_next/static/|api/assets$|api/health/live$|api/health/ready$).*)"],
};
