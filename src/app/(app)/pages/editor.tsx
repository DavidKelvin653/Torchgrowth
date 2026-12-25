"use client";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowDown, ArrowUp, ExternalLink, Plus, Trash2 } from "lucide-react";
import { Badge, Button, cn } from "@/components/ui";
import { Form, ErrorText, useAction, useApi } from "@/components/client";
import { SitePage, type SiteFrame } from "@/components/site-page";
import type { CatalogueItem, FormBlock, PageContentT } from "@/domain/pages";

type Block = PageContentT["blocks"][number];
const slugify = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60);
const LABEL: Record<Block["type"], string> = { hero: "Headline", points: "Points", text: "Text", event: "Date and place", price: "Price", image: "Image", quote: "Quote", faq: "Questions", products: "Products", whatsapp: "WhatsApp button", form: "Form" };
const FRESH: { [K in Block["type"]]: Block } = {
  hero: { type: "hero", headline: "[Headline]", text: null, button: null }, points: { type: "points", heading: null, items: [{ title: "[Point]", text: null }] }, text: { type: "text", heading: null, body: "[Text]" }, event: { type: "event", when: "[When]", where: "[Where]", host: null },
  image: { type: "image", assetId: "", alt: "", caption: null }, quote: { type: "quote", text: "[What the customer really said]", by: "[Name, with permission]" },
  price: { type: "price", label: "[Product]", price: "[Price]", note: null }, faq: { type: "faq", items: [{ q: "[Question]", a: "[Answer]" }] }, products: { type: "products", heading: "Products", productIds: [], button: "Buy" }, whatsapp: { type: "whatsapp", heading: null, number: "", label: "Chat on WhatsApp", message: "Hello, I have a question" }, form: { type: "form", heading: "Get in touch", fields: [{ key: "email", label: "Email", type: "email", required: true, options: [] }], button: "Send", thanks: "Thank you.", marketing: false },
};

export function NewPage({ templates }: { templates: { id: string; label: string }[] }) {
  const api = useApi();
  const router = useRouter();
  const { run, busy, error } = useAction();
  const [f, setF] = useState({ title: "", slug: "", template: templates[0]!.id });
  return (
    <Form id="new" onSubmit={(e) => { e.preventDefault(); void run(async () => { const r = await api<{ id: string }>("/api/pages", { body: { op: "create", page: { ...f, slug: f.slug || slugify(f.title) } } }); router.push(`/pages?p=${r.id}`); }); }}>
      <div role="group" aria-label="Template" className="flex flex-wrap gap-2">{templates.map((t) => <button key={t.id} type="button" aria-pressed={f.template === t.id} className={cn("chip", f.template === t.id && "chip-on")} onClick={() => setF({ ...f, template: t.id })}>{t.label}</button>)}</div>
      <div className="mt-3 grid gap-2 sm:grid-cols-[1fr_1fr_auto] sm:items-end"><label className="label !mb-0">Page name<input className="input mt-1.5" required minLength={2} maxLength={120} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} /></label><label className="label !mb-0">Address<input className="input mt-1.5" maxLength={61} placeholder={slugify(f.title) || "spring-offer"} value={f.slug} onChange={(e) => setF({ ...f, slug: e.target.value.toLowerCase() })} /></label><Button variant="primary" disabled={busy || f.title.trim().length < 2}>Create page</Button></div><ErrorText error={error} />
    </Form>
  );
}

export type Img = { id: string; name: string };
export function PageEditor({ page, content, brand, consent, versions, images, site = null, siteId = null, products }: { products: CatalogueItem[]; images: Img[]; site?: SiteFrame | null; siteId?: string | null; page: { id: string; slug: string; title: string; version: number; live: number | null }; content: PageContentT; brand: string; consent: string; versions: { version: number; note: string | null; at: string; by: string }[] }) {
  const api = useApi();
  const { run, busy, error } = useAction();
  const [title, setTitle] = useState(page.title);
  const [c, setC] = useState(content);
  const [tab, setTab] = useState<"edit" | "preview">("edit");
  const [size, setSize] = useState<keyof typeof SIZES>("desktop");
  const [sel, setSel] = useState<number | null>(null);
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => { if (sel === null) return; const d = list.current?.querySelector<HTMLDetailsElement>(`[data-block="${sel}"]`); if (d) { d.open = true; d.scrollIntoView({ block: "nearest" }); } }, [sel]);
  // Sections not finished enough to show are left out of the preview; `at` keeps their real positions.
  const at = c.blocks.flatMap((b, i) => ((b.type === "image" && !b.assetId) || (b.type === "whatsapp" && !b.number) ? [] : [i]));
  const remove = (i: number) => { setC({ ...c, blocks: c.blocks.filter((_, k) => k !== i) }); setSel(null); };
  const typed = (i: number, path: string, value: string) => { const b = structuredClone(c.blocks[i]!) as unknown as Record<string, unknown>; const ks = path.split("."); let o: Record<string, unknown> = b; for (const k of ks.slice(0, -1)) o = o[k] as Record<string, unknown>; o[ks.at(-1)!] = value; put(i, b as unknown as Block); };
  const dirty = title !== page.title || JSON.stringify(c) !== JSON.stringify(content);
  useEffect(() => { if (!dirty) return; const stay = (e: BeforeUnloadEvent) => e.preventDefault(); addEventListener("beforeunload", stay); return () => removeEventListener("beforeunload", stay); }, [dirty]);
  const put = (i: number, b: Block) => setC({ ...c, blocks: c.blocks.map((x, k) => (k === i ? b : x)) });
  const move = (i: number, d: number) => { const b = [...c.blocks]; const [x] = b.splice(i, 1); b.splice(i + d, 0, x!); setC({ ...c, blocks: b }); if (sel !== null) setSel(i + d); };
  const op = (body: Record<string, unknown>) => run(() => api("/api/pages", { body: { id: page.id, ...body } }));
  return (
    <>
      <div className="flex flex-wrap items-center gap-3"><Link href={siteId ? `/pages?s=${siteId}` : "/pages"} className="text-sm text-muted hover:text-fg">{site ? `Back to ${site.name}` : "All pages"}</Link><Badge tone={page.live ? "ok" : "muted"}>{page.live ? `version ${page.live} is live` : "draft"}</Badge>{page.live && <a href={site ? `${site.base}/${site.here}` : `/p/${page.slug}`} target="_blank" rel="noopener" className="inline-flex items-center gap-1 text-sm text-ember">{site ? `${site.base}/${site.here}` : `/p/${page.slug}`}<ExternalLink size={14} aria-hidden /></a>}
        <div className="ml-auto flex flex-wrap gap-2">{!site && page.live && <Button size="sm" variant="ghost" disabled={busy} onClick={() => { if (confirm("Take this page offline?")) void op({ op: "unpublish" }); }}>Unpublish</Button>}
          <Button size="sm" disabled={busy || !dirty} onClick={() => void op({ op: "save", page: { base: page.version, title, content: c } })}>{busy ? "Saving…" : "Save draft"}</Button>
          {!site && <Button size="sm" variant="primary" disabled={busy || dirty || page.live === page.version} title={dirty ? "Save your changes first" : undefined} onClick={() => { if (confirm(`Publish version ${page.version}? Anyone with the link can see it.`)) void op({ op: "publish", version: page.version }); }}>Publish</Button>}</div></div>
      {site && <p className="mt-2 text-sm text-muted">Save here, then publish the whole website from its overview.</p>}
      <ErrorText error={error} />
      <div className="mt-4 flex gap-1 lg:hidden" role="group" aria-label="View">{(["edit", "preview"] as const).map((t) => <button key={t} aria-pressed={tab === t} className={cn("chip capitalize", tab === t && "chip-on")} onClick={() => setTab(t)}>{t}</button>)}</div>
      <div className="mt-4 grid gap-8 lg:grid-cols-[minmax(0,400px)_minmax(0,1fr)]">
        <div ref={list} className={cn(tab === "preview" && "hidden lg:block")}>
          <Text label="Page name" value={title} onChange={(v) => setTitle(v ?? "")} />
          {c.blocks.map((b, i) => <details key={i} data-block={i} className={cn("border-t border-line", sel === i && "border-l-2 border-l-ember pl-3")} open={i === 0}><summary className="flex min-h-12 cursor-pointer items-center gap-2 font-medium">{LABEL[b.type]}<span className="min-w-0 flex-1 truncate text-sm font-normal text-muted">{"headline" in b ? b.headline : "heading" in b ? b.heading : ""}</span></summary>
            <div className="space-y-3 pb-4"><Fields b={b} images={images} products={products} set={(x) => put(i, x)} />
              <div className="flex gap-1"><Icon label="Move up" off={i === 0} on={() => move(i, -1)}><ArrowUp size={16} /></Icon><Icon label="Move down" off={i === c.blocks.length - 1} on={() => move(i, 1)}><ArrowDown size={16} /></Icon><Icon label={`Remove ${LABEL[b.type]}`} off={c.blocks.length === 1} on={() => remove(i)}><Trash2 size={16} /></Icon></div></div></details>)}
          <div className="border-t border-line py-4"><p className="mb-2 text-sm text-muted">Add a section</p><div className="flex flex-wrap gap-2">{(Object.keys(LABEL) as Block["type"][]).filter((t) => t !== "form" || !c.blocks.some((b) => b.type === "form")).map((t) => <button key={t} disabled={c.blocks.length >= 15} className="chip" onClick={() => setC({ ...c, blocks: [...c.blocks, structuredClone(FRESH[t])] })}><Plus size={14} aria-hidden />{LABEL[t]}</button>)}</div></div>
          <div className="space-y-3 border-t border-line py-4"><Text label={site ? "Privacy policy link (only if different from the website's)" : "Privacy policy link (needed for forms)"} value={c.privacyUrl} onChange={(v) => setC({ ...c, privacyUrl: v })} placeholder="https://" /></div>
          <Seo c={c} set={setC} fallback={site && site.here !== "" ? `${title} · ${site.name}` : site ? site.name : `${title} · ${brand}`} address={site ? `${site.base}${site.here ? `/${site.here}` : ""}` : `/p/${page.slug}`} images={images} />
          <details className="border-t border-line py-3 text-sm"><summary className="cursor-pointer font-medium">Version history</summary><ul className="mt-2 divide-y divide-line">{versions.map((v) => <li key={v.version} className="flex items-center gap-3 py-2"><span className="min-w-0 flex-1">Version {v.version} by {v.by}<span className="block truncate text-xs text-muted">{v.at}{v.note ? ` · ${v.note}` : ""}</span></span>{v.version === page.version ? <span className="text-xs text-muted">current</span> : <Button size="sm" variant="ghost" disabled={busy || dirty} onClick={() => void op({ op: "restore", version: v.version })}>Restore</Button>}</li>)}</ul></details>
        </div>
        <div className={cn("min-w-0", tab === "edit" && "hidden lg:block")}>
          <div className="mb-2 flex flex-wrap items-center gap-1"><div role="group" aria-label="Screen size" className="flex gap-1">{(Object.keys(SIZES) as (keyof typeof SIZES)[]).map((k) => <button key={k} aria-pressed={size === k} className={cn("chip capitalize", size === k && "chip-on")} onClick={() => setSize(k)}>{k}</button>)}</div><p className="ml-auto text-sm text-muted">Click any text to change it.</p></div>
          <Screen width={SIZES[size]}><SitePage title={title} brand={brand} content={{ ...c, blocks: at.map((i) => c.blocks[i]!) }} slug={null} consent={consent} site={site} images="private" products={products}
            edit={{ selected: sel === null ? null : at.indexOf(sel), select: (k) => setSel(at[k]!), text: (k, p, v) => typed(at[k]!, p, v), tools: (k) => { const i = at[k]!; return <div className="absolute right-2 top-2 z-10 flex rounded-full border border-line bg-surface shadow-sm"><Icon label="Move section up" off={i === 0} on={() => move(i, -1)}><ArrowUp size={16} /></Icon><Icon label="Move section down" off={i === c.blocks.length - 1} on={() => move(i, 1)}><ArrowDown size={16} /></Icon><Icon label="Remove section" off={c.blocks.length === 1} on={() => remove(i)}><Trash2 size={16} /></Icon></div>; } }} /></Screen></div>
      </div>
    </>
  );
}

const SIZES = { mobile: 390, tablet: 820, desktop: 1200 };
/** Shows the page at a real screen width, scaled down when the space is narrower. The page's layout follows this width. */
function Screen({ width, children }: { width: number; children: React.ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState(0);
  useEffect(() => { const o = new ResizeObserver(([e]) => setRoom(e!.contentRect.width)); if (box.current) o.observe(box.current); return () => o.disconnect(); }, []);
  return <div ref={box} aria-label="Preview" role="region"><div className="mx-auto overflow-hidden rounded-[14px] border border-line" style={{ width, zoom: room ? Math.min(1, room / width) : 1 }}>{children}</div></div>;
}
function Seo({ c, set, fallback, address, images }: { c: PageContentT; set: (c: PageContentT) => void; fallback: string; address: string; images: Img[] }) {
  const seo = c.seo ?? { title: null, image: null, hidden: false }, upd = (x: Partial<typeof seo>) => { const n = { ...seo, ...x }; set({ ...c, seo: n.title || n.image || n.hidden ? n : undefined }); };
  const title = seo.title ?? fallback, d = c.description ?? "";
  return <details className="border-t border-line py-3"><summary className="cursor-pointer font-medium">Search engines and sharing</summary><div className="mt-3 space-y-3">
    <div className="rounded-[12px] border border-line p-3 text-sm"><p className="truncate text-xs text-muted">{address}</p><p className="truncate text-base text-info">{title}</p><p className="line-clamp-2 text-muted">{d || "Without a description, search engines pick text from the page."}</p></div>
    <Text label={`Search title (${title.length} of about 60 characters)`} value={seo.title} placeholder={fallback} onChange={(v) => upd({ title: v?.slice(0, 70) ?? null })} />
    <Text label={`Description (${d.length} of about 155 characters)`} value={c.description} onChange={(v) => set({ ...c, description: v })} />
    <label className="label">Picture when shared<select className="input mt-1.5" value={seo.image ?? ""} onChange={(e) => upd({ image: e.target.value || null })}><option value="">None</option>{images.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select></label>
    <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-0.5 size-4 accent-ember" checked={seo.hidden} onChange={(e) => upd({ hidden: e.target.checked })} />Ask search engines not to list this page</label></div></details>;
}
function Icon({ label, on, off, children }: { label: string; on: () => void; off?: boolean; children: React.ReactNode }) { return <button type="button" aria-label={label} title={label} disabled={off} onClick={on} className="grid size-10 place-items-center rounded-full text-muted hover:bg-elevated hover:text-fg disabled:opacity-30">{children}</button>; }
function Text({ label, value, onChange, long, placeholder }: { label: string; value: string | null; onChange: (v: string | null) => void; long?: boolean; placeholder?: string }) {
  const p = { className: cn("input mt-1.5", long && "!min-h-[90px]"), value: value ?? "", placeholder, onChange: (e: { target: { value: string } }) => onChange(e.target.value || null) };
  return <label className="label">{label}{long ? <textarea {...p} /> : <input {...p} />}</label>;
}

/** Empty required text is kept as an empty string, so saving reports it instead of silently inventing a value. */
function Fields({ b, images, products, set }: { b: Block; images: Img[]; products: CatalogueItem[]; set: (b: Block) => void }) {
  switch (b.type) {
    case "hero": return <><Text label="Headline" value={b.headline} onChange={(v) => set({ ...b, headline: v ?? "" })} /><Text label="Text" long value={b.text} onChange={(v) => set({ ...b, text: v })} /><div className="grid grid-cols-2 gap-2 [&>*]:min-w-0"><Text label="Button" value={b.button?.label ?? null} onChange={(v) => set({ ...b, button: v ? { label: v, href: b.button?.href ?? "#form" } : null })} />{b.button && <Text label="Goes to" value={b.button.href} onChange={(v) => set({ ...b, button: { ...b.button!, href: v ?? "#form" } })} />}</div></>;
    case "text": return <><Text label="Heading" value={b.heading} onChange={(v) => set({ ...b, heading: v })} /><Text label="Text" long value={b.body} onChange={(v) => set({ ...b, body: v ?? "" })} /></>;
    case "event": return <><Text label="When" value={b.when} onChange={(v) => set({ ...b, when: v ?? "" })} /><Text label="Where" value={b.where} onChange={(v) => set({ ...b, where: v ?? "" })} /><Text label="Host" value={b.host} onChange={(v) => set({ ...b, host: v })} /></>;
    case "price": return <><Text label="Name" value={b.label} onChange={(v) => set({ ...b, label: v ?? "" })} /><Text label="Price" value={b.price} onChange={(v) => set({ ...b, price: v ?? "" })} /><Text label="Note" value={b.note} onChange={(v) => set({ ...b, note: v })} /></>;
    case "points": return <><Text label="Heading" value={b.heading} onChange={(v) => set({ ...b, heading: v })} />{b.items.map((p, i) => <div key={i} className="grid grid-cols-[1fr_auto] gap-1"><div className="space-y-1.5"><input aria-label={`Point ${i + 1}`} className="input" value={p.title} onChange={(e) => set({ ...b, items: b.items.map((x, k) => (k === i ? { ...x, title: e.target.value } : x)) })} /><input aria-label={`Point ${i + 1} detail`} placeholder="Detail (optional)" className="input" value={p.text ?? ""} onChange={(e) => set({ ...b, items: b.items.map((x, k) => (k === i ? { ...x, text: e.target.value || null } : x)) })} /><input aria-label={`Point ${i + 1} link`} placeholder="Link, e.g. /about (optional)" className="input" value={p.href ?? ""} onChange={(e) => set({ ...b, items: b.items.map((x, k) => (k === i ? { ...x, href: e.target.value || null } : x)) })} /></div><Icon label={`Remove point ${i + 1}`} off={b.items.length === 1} on={() => set({ ...b, items: b.items.filter((_, k) => k !== i) })}><Trash2 size={16} /></Icon></div>)}<Button size="sm" type="button" disabled={b.items.length >= 8} onClick={() => set({ ...b, items: [...b.items, { title: "", text: null }] })}>Add point</Button></>;
    case "faq": return <>{b.items.map((p, i) => <div key={i} className="grid grid-cols-[1fr_auto] gap-1"><div className="space-y-1.5"><input aria-label={`Question ${i + 1}`} className="input" value={p.q} onChange={(e) => set({ ...b, items: b.items.map((x, k) => (k === i ? { ...x, q: e.target.value } : x)) })} /><textarea aria-label={`Answer ${i + 1}`} className="input !min-h-[70px]" value={p.a} onChange={(e) => set({ ...b, items: b.items.map((x, k) => (k === i ? { ...x, a: e.target.value } : x)) })} /></div><Icon label={`Remove question ${i + 1}`} off={b.items.length === 1} on={() => set({ ...b, items: b.items.filter((_, k) => k !== i) })}><Trash2 size={16} /></Icon></div>)}<Button size="sm" type="button" disabled={b.items.length >= 12} onClick={() => set({ ...b, items: [...b.items, { q: "", a: "" }] })}>Add question</Button></>;
    case "image": return <>{images.length ? <label className="label">Image from your library<select className="input mt-1.5" value={b.assetId} onChange={(e) => set({ ...b, assetId: e.target.value })}><option value="" disabled>Choose an image</option>{images.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select></label> : <p className="text-sm text-muted">Upload an image in the <Link href="/library" className="text-ember">Library</Link> first.</p>}<Text label="Describe the image for people who cannot see it" value={b.alt} onChange={(v) => set({ ...b, alt: v ?? "" })} /><Text label="Caption" value={b.caption} onChange={(v) => set({ ...b, caption: v })} /></>;
    case "quote": return <><Text label="Quote" long value={b.text} onChange={(v) => set({ ...b, text: v ?? "" })} /><Text label="Who said it" value={b.by} onChange={(v) => set({ ...b, by: v ?? "" })} /><p className="text-xs text-muted">Use real quotes only, with permission.</p></>;
    case "products": return <><Text label="Heading" value={b.heading} onChange={(v) => set({ ...b, heading: v })} /><Text label="Button" value={b.button} onChange={(v) => set({ ...b, button: v ?? "" })} />
      {products.length ? <fieldset><legend className="text-sm font-medium">Products to show</legend><p className="text-xs text-muted">Choose none to show all of them. Prices come from your product list.</p>{products.map((p) => <label key={p.id} className="flex min-h-10 items-center gap-2 text-sm"><input type="checkbox" className="size-4 accent-ember" checked={b.productIds.includes(p.id)} disabled={!b.productIds.includes(p.id) && b.productIds.length >= 12} onChange={(e) => set({ ...b, productIds: e.target.checked ? [...b.productIds, p.id] : b.productIds.filter((x) => x !== p.id) })} /><span className="min-w-0 truncate">{p.name}{!p.url && <span className="text-muted"> (no confirmed link, so no button)</span>}</span></label>)}</fieldset> : <p className="text-sm text-muted">Add products in the <Link href="/library" className="text-ember">Library</Link> first.</p>}</>;
    case "whatsapp": return <><Text label="Heading" value={b.heading} onChange={(v) => set({ ...b, heading: v })} /><Text label="WhatsApp number with country code" placeholder="+2348012345678" value={b.number} onChange={(v) => set({ ...b, number: (v ?? "").replace(/[\s()-]/g, "") })} /><Text label="Button" value={b.label} onChange={(v) => set({ ...b, label: v ?? "" })} /><Text label="First message" value={b.message} onChange={(v) => set({ ...b, message: v ?? "" })} /><p className="text-xs text-muted">The message also names this page, so you know where the customer came from.</p></>;
    case "form": return <FormFields b={b} set={set} />;
  }
}
function FormFields({ b, set }: { b: FormBlock; set: (b: Block) => void }) {
  const upd = (i: number, x: Partial<FormBlock["fields"][number]>) => set({ ...b, fields: b.fields.map((f, k) => (k === i ? { ...f, ...x } : f)) });
  const next = () => { let n = b.fields.length + 1; while (b.fields.some((f) => f.key === `q${n}`)) n++; return `q${n}`; };
  return <><Text label="Heading" value={b.heading} onChange={(v) => set({ ...b, heading: v ?? "" })} />
    {b.fields.map((f, i) => <div key={f.key} className="grid grid-cols-[1fr_auto] gap-1"><div className="space-y-1.5"><input aria-label={`Field ${i + 1} label`} className="input" value={f.label} onChange={(e) => upd(i, { label: e.target.value })} /><div className="flex items-center gap-3"><select aria-label={`Field ${i + 1} type`} className="input !w-auto" value={f.type} onChange={(e) => upd(i, { type: e.target.value as typeof f.type, options: e.target.value === "choice" ? ["Yes", "No"] : [] })}>{[["text", "Short text"], ["long", "Long text"], ["email", "Email"], ["phone", "Phone"], ["choice", "Choice"], ["rating", "Rating"]].map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select><label className="flex items-center gap-1.5 text-sm"><input type="checkbox" className="size-4 accent-ember" checked={f.required} onChange={(e) => upd(i, { required: e.target.checked })} />Required</label></div>{f.type === "choice" && <input aria-label={`Field ${i + 1} options`} className="input" value={f.options.join(", ")} onChange={(e) => upd(i, { options: e.target.value.split(",").map((o) => o.trimStart()).slice(0, 10) })} />}</div><Icon label={`Remove field ${i + 1}`} off={b.fields.length === 1} on={() => set({ ...b, fields: b.fields.filter((_, k) => k !== i) })}><Trash2 size={16} /></Icon></div>)}
    <Button size="sm" type="button" disabled={b.fields.length >= 12} onClick={() => set({ ...b, fields: [...b.fields, { key: next(), label: "", type: "text", required: false, options: [] }] })}>Add field</Button>
    <div className="grid grid-cols-2 gap-2 [&>*]:min-w-0"><Text label="Button" value={b.button} onChange={(v) => set({ ...b, button: v ?? "" })} /><Text label="Thank-you message" value={b.thanks} onChange={(v) => set({ ...b, thanks: v ?? "" })} /></div>
    <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-0.5 size-4 accent-ember" checked={b.marketing} onChange={(e) => set({ ...b, marketing: e.target.checked })} />Offer an optional, unticked box to receive marketing email</label></>;
}
