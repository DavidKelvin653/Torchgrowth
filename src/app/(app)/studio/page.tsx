import Link from "next/link";
import { DateTime } from "luxon";
import { CalendarDays, Clock, ImageIcon, Pencil, Plus, SquareMenu } from "lucide-react";
import { requireWs } from "@/lib/page";
import { q, q1 } from "@/lib/db";
import { needed, atLeast } from "@/lib/roles";
import { listConnections, publicConnection } from "@/domain/connections";
import { aiDescription } from "@/content/ai";
import { Button, Empty, POST_STATUS, StatusBadge } from "@/components/ui";
import { Brand, Panel, Screen, Thumb } from "@/components/screen";
import { Kebab } from "@/components/kebab";
import { marksOf } from "@/components/brand-paths";
import { CalendarView } from "../calendar/view";
import { LibraryView } from "../library/view";
import { Studio, type StudioInit } from "./studio";

export const metadata = { title: "Content Studio" };
/** The order of the platforms in the row, the same for every brand. */
const ORDER = ["instagram", "facebook", "linkedin", "tiktok", "youtube"], place = (p: string) => (ORDER.includes(p) ? ORDER.indexOf(p) : ORDER.length);
const TABS = [{ key: "", label: "Compose", icon: Pencil, href: "/studio" }, { key: "calendar", label: "Calendar", icon: CalendarDays, href: "/studio?tab=calendar" }, { key: "library", label: "Library", icon: ImageIcon, href: "/studio?tab=library" }, { key: "scheduled", label: "Scheduled", icon: Clock, href: "/studio?tab=scheduled" }];

async function Scheduled({ ws, edit }: { ws: { id: string; timezone: string }; edit: boolean }) {
  const rows = await q<{ id: string; status: string; at: Date | null; caption: string; provider: string; account: string | null; asset: string | null; campaign: string | null }>(`SELECT p.id, p.status, p.scheduled_at at, r.caption, c.provider, c.display_name account, k.name campaign, CASE WHEN a.kind IN ('image','rendered_image') THEN a.id END asset FROM posts p JOIN post_revisions r ON r.id=p.latest_revision_id JOIN social_connections c ON c.id=p.connection_id LEFT JOIN assets a ON a.id=r.media_asset_id LEFT JOIN campaigns k ON k.id=p.campaign_id
      WHERE p.workspace_id=$1 AND p.status IN ('DRAFT','AWAITING_APPROVAL','APPROVED','SCHEDULED','QUEUED','RENDERING','MEDIA_READY','RETRY_WAIT') ORDER BY (p.status IN ('DRAFT','AWAITING_APPROVAL','APPROVED')), p.scheduled_at NULLS LAST, p.created_at DESC LIMIT 200`, [ws.id]);
  const day = (d: Date) => DateTime.fromJSDate(d, { zone: ws.timezone }).toFormat("ccc d LLL, HH:mm"), wait = rows.filter((r) => ["DRAFT", "AWAITING_APPROVAL", "APPROVED"].includes(r.status)), set = rows.filter((r) => !wait.includes(r));
  const list = (x: typeof rows) => <ul className="divide-y divide-line">{x.map((r) => <li key={r.id} className="flex items-center gap-3 py-2.5"><Thumb asset={r.asset} name={r.caption} className="h-12 w-16 shrink-0 rounded-[8px]" /><div className="min-w-0 flex-1"><Link href={`/posts/${r.id}`} className="block truncate font-medium hover:text-ember">{r.caption}</Link><p className="flex flex-wrap items-center gap-x-2 text-sm text-muted">{marksOf(r.provider)[0] && <Brand name={marksOf(r.provider)[0]!} size={16} bare />}{r.account}{r.at && <span>· {day(r.at)}</span>}{r.status !== "SCHEDULED" && <span className="xl:hidden">· {POST_STATUS[r.status]?.label}</span>}{r.campaign && <span>· {r.campaign}</span>}</p></div><span className="hidden xl:block"><StatusBadge status={r.status} /></span><Kebab name={r.caption.slice(0, 40)} items={[{ label: "Open", href: `/posts/${r.id}` }, ...(edit ? [{ label: "Change", href: `/studio?post=${r.id}` }, { label: r.status === "SCHEDULED" ? "Do not send it" : "Cancel it", bad: true, path: `/api/posts/${r.id}/cancel`, ask: "Cancel this post?" }] : [])]} /></li>)}</ul>;
  return <div className="grid items-start gap-4 lg:grid-cols-2"><Panel title={`Scheduled (${set.length})`} sub={`Times in ${ws.timezone}`}>{set.length ? list(set) : <Empty title="Nothing is scheduled">Write a post and choose its time.</Empty>}</Panel><Panel title={`Waiting for a yes (${wait.length})`} sub="These go out only after somebody approves them.">{wait.length ? list(wait) : <p className="text-muted">No draft waits.</p>}</Panel></div>;
}

export default async function StudioPage({ searchParams }: { searchParams: Promise<{ post?: string; product?: string; creative?: string; tab?: string; m?: string }> }) {
  const { ws } = await requireWs(), sp = await searchParams, edit = atLeast(ws.role, "editor"), tab = ["calendar", "library", "scheduled"].includes(sp.tab ?? "") ? sp.tab! : "";
  const head = { icon: SquareMenu, title: "Content Studio", sub: "Create, schedule and manage content across your connected accounts.", tabs: TABS, on: tab, action: edit ? <Button asChild variant="primary" size="lg"><Link href="/studio#schedule"><Plus size={22} aria-hidden /> {tab ? "Write a post" : "Schedule Post"}</Link></Button> : undefined };
  if (tab === "calendar") return <Screen {...head}><CalendarView ws={ws} m={sp.m} base="/studio?tab=calendar" head={false} /></Screen>;
  if (tab === "library") return <Screen {...head}><LibraryView ws={ws} head={false} /></Screen>;
  if (tab === "scheduled") return <Screen {...head}><Scheduled ws={ws} edit={edit} /></Screen>;
  const connections = (await listConnections(ws.id)).filter((c) => c.status !== "DISCONNECTED" && !["google_ads", "meta_ads"].includes(c.provider)).map((c) => ({ ...publicConnection(c), provider: c.provider, handle: c.external_handle ?? null })).sort((a, b) => place(a.provider) - place(b.provider));
  const products = await q<{ id: string; name: string; purchase_url: string | null; url_confirmed_at: Date | null; cover_asset_id: string | null }>(
    `SELECT id, name, purchase_url, url_confirmed_at, cover_asset_id FROM products WHERE workspace_id=$1 AND status='ACTIVE' ORDER BY name`, [ws.id]);
  const assets = await q<{ id: string; kind: string; original_name: string | null; width: number | null; height: number | null; template_id: string | null }>(
    `SELECT id, kind, original_name, width, height, template_id FROM assets WHERE workspace_id=$1 AND deleted_at IS NULL AND validation_status='VALID' AND rights_confirmed AND COALESCE(template_id,'') <> 'carousel-slide' ORDER BY created_at DESC LIMIT 80`, [ws.id]);
  let init: StudioInit | null = null;
  if (sp.post && /^[0-9a-f-]{36}$/.test(sp.post)) {
    const r = await q1<{ id: string; status: string; connection_id: string; product_id: string | null; caption: string; hashtags: string[]; media_asset_id: string | null; destination_url: string | null; generator: { angle?: string; templateId?: string }; platform_options: { carouselAssetIds?: string[] } | null }>(
      `SELECT p.id, p.status, p.connection_id, p.product_id, r.caption, r.hashtags, r.media_asset_id, r.destination_url, r.generator, r.platform_options
         FROM posts p JOIN post_revisions r ON r.id=p.latest_revision_id WHERE p.workspace_id=$1 AND p.id=$2`, [ws.id, sp.post]);
    if (r) init = { postId: r.id, status: r.status, connectionId: r.connection_id, productId: r.product_id, caption: r.caption, hashtags: r.hashtags, mediaAssetId: r.media_asset_id, more: r.platform_options?.carouselAssetIds, includeProductUrl: Boolean(r.destination_url), angle: r.generator.angle };
  }
  const art = !init && /^[0-9a-f-]{36}$/.test(sp.creative ?? "") ? await q1<{ product_id: string | null; body: string; asset_id: string }>(`SELECT product_id, body, asset_id FROM ad_creatives WHERE workspace_id=$1 AND id=$2`, [ws.id, sp.creative]) : null, made: StudioInit | null = art && { productId: art.product_id && products.some((p) => p.id === art.product_id) ? art.product_id : null, caption: art.body, mediaAssetId: art.asset_id };
  return <Screen {...head} title={init ? "Edit post" : head.title} sub={init ? "Saving makes a new version. An earlier approval no longer counts." : head.sub}>
    <Studio
      connections={connections.map((c) => ({ id: c.id, name: c.displayName ?? "Account", handle: c.handle, provider: c.provider, status: c.status, isMock: c.isMock, avatarUrl: c.avatarUrl }))}
      products={products.map((p) => ({ id: p.id, name: p.name, url: p.purchase_url, urlConfirmed: Boolean(p.url_confirmed_at), hasCover: Boolean(p.cover_asset_id) }))}
      assets={assets.filter((a) => a.kind !== "audio")}
      audio={assets.filter((a) => a.kind === "audio").map((a) => ({ id: a.id, name: a.original_name ?? "audio" }))}
      ai={aiDescription()} approve={atLeast(ws.role, needed("/api/posts/x/approve", "POST"))} start={DateTime.now().setZone(ws.timezone).plus({ days: 1 }).set({ hour: 10, minute: 0 }).toFormat("yyyy-MM-dd'T'HH:mm")}
      init={init ?? made ?? (sp.product ? { productId: sp.product } as StudioInit : null)}
    />
  </Screen>;
}
