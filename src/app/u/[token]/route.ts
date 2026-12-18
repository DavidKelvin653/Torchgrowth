import { NextResponse, type NextRequest } from "next/server";
import { rateLimit } from "@/lib/auth";
import { unsubscribe } from "@/messaging/core";

export const dynamic = "force-dynamic";
const page = (title: string, body: string, form = "") => new NextResponse(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${title}</title>
<style>body{font-family:system-ui,sans-serif;background:#0b0c0f;color:#f5f6f8;display:grid;place-items:center;min-height:100vh;margin:0}main{max-width:420px;padding:24px}button{background:#e85a1c;color:#fff;border:0;border-radius:10px;padding:12px 18px;font-size:16px;cursor:pointer}</style></head>
<body><main><h1>${title}</h1><p>${body}</p>${form}</main></body></html>`, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } });

// GET shows a confirmation button (link scanners must not unsubscribe people); POST unsubscribes,
// which also serves RFC 8058 one-click unsubscribe from mail clients (List-Unsubscribe-Post).
export async function GET(_req: NextRequest, ctx: { params: Promise<{ token: string }> }) {
  const { token } = await ctx.params;
  if (!/^[A-Za-z0-9_-]{10,40}$/.test(token)) return page("Link not valid", "This unsubscribe link is incomplete.");
  return page("Unsubscribe", "Stop receiving marketing messages from this sender?", `<form method="post"><button type="submit">Unsubscribe</button></form>`);
}
export async function POST(_req: NextRequest, ctx: { params: Promise<{ token: string }> }) {
  const { token } = await ctx.params;
  if (!/^[A-Za-z0-9_-]{10,40}$/.test(token) || !(await rateLimit(`unsub:${token}`, 20, 3600))) return page("Link not valid", "This unsubscribe link is incomplete.");
  const r = await unsubscribe(token);
  return r.ok ? page("You are unsubscribed", `${r.brand} will not send you marketing messages on this channel again.`) : page("Link not valid", "We could not find this message.");
}
