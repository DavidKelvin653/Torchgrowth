import Link from "next/link";
import { Bookmark, Film, Image as Picture, Layers, Plus, Sparkles } from "lucide-react";
import { requireWs } from "@/lib/page";
import { q } from "@/lib/db";
import { atLeast } from "@/lib/roles";
import { loadBrand } from "@/domain/content";
import { batchOf, creatives, FORMAT_KEYS, type Creative } from "@/growth/creatives";
import { Panel, Screen } from "@/components/screen";
import { Button, Empty } from "@/components/ui";
import { AdCard, Brief, Strip, Variations, type Ad } from "./creative";
import { CommercialView } from "./view";

export const metadata = { title: "Ad Creative Generator" };
const ad = (x: Creative): Ad => ({ id: x.id, batch: x.batch, productId: x.product_id, product: x.product, format: x.format, color: x.color, headline: x.headline, sub: x.look.sub, facts: x.look.facts, cta: x.cta, body: x.body, asset: x.asset_id, saved: x.saved });
const COLORS: [string, string][] = [["#ff8c14", "Orange"], ["#0a5c1f", "Green"], ["#fff3d9", "Cream"], ["#5487b5", "Blue"]];

export default async function CreativePage({ searchParams }: { searchParams: Promise<{ tab?: string; p?: string; b?: string; f?: string; product?: string }> }) {
  const { ws } = await requireWs(), sp = await searchParams, edit = atLeast(ws.role, "editor"), tab = sp.p ? "videos" : ["variations", "saved", "videos"].includes(sp.tab ?? "") ? sp.tab! : "";
  const tabs = [{ key: "", label: "Create", icon: Sparkles, href: "/commercial" }, { key: "variations", label: "Variations", icon: Layers, href: "/commercial?tab=variations" }, { key: "saved", label: "Saved", icon: Bookmark, href: "/commercial?tab=saved" }, { key: "videos", label: "Videos", icon: Film, href: "/commercial?tab=videos" }];
  const head = { icon: Picture, title: "Ad Creative Generator", sub: "Turn a product into ads that are ready to run.", tabs, on: tab };
  if (tab === "videos") return <Screen {...head}><CommercialView ws={ws} p={sp.p} /></Screen>;
  if (tab) { const list = (await creatives(ws.id, { saved: tab === "saved" })).map(ad); return <Screen {...head} action={edit && <Button asChild variant="primary" size="lg"><Link href="/commercial"><Plus size={19} aria-hidden /> Generate</Link></Button>}>{list.length ? <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">{list.map((a) => <AdCard key={a.id} a={a} edit={edit} />)}</ul> : <Panel><Empty title={tab === "saved" ? "Nothing saved yet" : "No ads yet"}>{tab === "saved" ? "Tap Save under an ad you like." : "Open Create and tap Generate."}</Empty></Panel>}</Screen>; }
  const [products, photos, brand, all] = await Promise.all([q<{ id: string; name: string; ready: boolean }>(`SELECT id, name, (approved_description<>'' OR cardinality(approved_facts)>0) ready FROM products WHERE workspace_id=$1 AND status='ACTIVE' ORDER BY name LIMIT 500`, [ws.id]),
    q<{ id: string; name: string }>(`SELECT id, COALESCE(original_name, 'Picture') name FROM assets WHERE workspace_id=$1 AND kind='image' AND validation_status='VALID' AND rights_confirmed AND deleted_at IS NULL ORDER BY created_at DESC LIMIT 60`, [ws.id]), loadBrand(ws.id), sp.product ? [] : batchOf(ws.id, /^[0-9a-f-]{36}$/.test(sp.b ?? "") ? sp.b! : null)]);
  const wish = FORMAT_KEYS.find((k) => k === sp.f), last = all.at(-1), format = all.length ? (wish && all.some((x) => x.format === wish) ? wish : all[0]!.format) : wish ?? "square", ads = all.filter((x) => x.format === format).map(ad), a0 = ads[0], accent = brand.accentColor && /^#[0-9a-f]{6}$/i.test(brand.accentColor) ? brand.accentColor.toLowerCase() : null, colors = accent && !COLORS.some(([c]) => c === accent) ? [[accent, "Your brand"] as [string, string], ...COLORS.slice(accent ? 1 : 0)] : COLORS, color = a0?.color ?? colors[0]![0];
  const productId = [sp.product, last?.product_id].find((x) => x && products.some((p) => p.id === x)) ?? products.find((p) => p.ready)?.id ?? products[0]?.id ?? "";
  return <Screen {...head} action={edit && products.length > 0 && <Button type="submit" form="brief" variant="primary" size="lg"><Plus size={19} aria-hidden /> Generate</Button>}>
    {!products.length ? <Panel><Empty title="Add a product first">Torch makes ads from what you wrote about a product. <Link href="/products" className="text-ember underline underline-offset-2">Add a product</Link></Empty></Panel> : <><div className="grid gap-4 lg:grid-cols-[230px_minmax(0,1fr)] 2xl:grid-cols-[280px_minmax(0,1fr)]">
      {edit && <Panel label="Brief"><Brief key={`${last?.batch ?? ""}${format}${color}${productId}`} products={products} photos={photos} colors={colors} start={{ productId, format, color, batch: last?.batch ?? null }} /></Panel>}
      <Panel title={a0 ? `Creative Variations for ${a0.product ?? "your product"}` : "Creative Variations"}>{ads.length ? <Variations key={`${last!.batch}${format}`} ads={ads} edit={edit} /> : <Empty title="Three ads with one tap">Choose the product and tap Generate. Torch writes them from your own facts and draws the pictures here, at no cost.</Empty>}</Panel></div>
      {edit && <Strip batch={last?.batch ?? null} format={format} color={color} />}</>}
  </Screen>;
}
