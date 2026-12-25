"use client";
import Link from "next/link";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowDown, ArrowUp, ExternalLink } from "lucide-react";
import { Badge, Button, cn } from "@/components/ui";
import { Form, ErrorText, useAction, useApi } from "@/components/client";
import { contrast, BACKGROUNDS, readable } from "@/lib/site-look";
import type { SettingsT } from "@/domain/sites";

const slugify = (s: string, n: number) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, n);
export function NewSite({ brand, templates }: { brand: string; templates: { id: string; label: string; about: string }[] }) {
  const api = useApi();
  const router = useRouter();
  const { run, busy, error } = useAction();
  const [f, setF] = useState({ name: brand, slug: "", template: templates[0]!.id });
  const [about, setAbout] = useState("");
  const write = f.template === "ai";
  return (
    <Form className="mt-3" onSubmit={(e) => { e.preventDefault(); void run(async () => { const slug = f.slug || slugify(f.name, 40); const r = await api<{ id: string }>("/api/sites", { body: write ? { op: "generate", site: { name: f.name, slug, about } } : { op: "create", site: { ...f, slug } } }); router.push(`/pages?s=${r.id}`); }); }}>
      <div role="group" aria-label="Website type" className="flex flex-wrap gap-2">{templates.map((t) => <button key={t.id} type="button" aria-pressed={f.template === t.id} className={cn("chip", f.template === t.id && "chip-on")} onClick={() => setF({ ...f, template: t.id })}>{t.label}</button>)}<button type="button" aria-pressed={write} className={cn("chip", write && "chip-on")} onClick={() => setF({ ...f, template: "ai" })}>Write it for me</button></div>
      {write ? <label className="label mt-3">What does the business do, and for whom?<textarea className="input mt-1.5 !min-h-[100px]" required minLength={20} maxLength={2000} value={about} onChange={(e) => setAbout(e.target.value)} /><span className="mt-1 block text-sm font-normal text-muted">Uses your connected AI provider and its budget. You get a draft; anything it does not know is left in [brackets].</span></label> : <p className="mt-2 text-sm text-muted">{templates.find((t) => t.id === f.template)?.about}. Uses the products in your Library.</p>}
      <div className="mt-3 grid gap-2 sm:grid-cols-[1fr_1fr_auto] sm:items-end"><label className="label !mb-0">Website name<input className="input mt-1.5" required minLength={2} maxLength={80} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></label><label className="label !mb-0">Website address<input className="input mt-1.5" maxLength={41} placeholder={slugify(f.name, 40) || "my-business"} value={f.slug} onChange={(e) => setF({ ...f, slug: e.target.value.toLowerCase() })} /></label><Button variant="primary" disabled={busy || f.name.trim().length < 2 || (write && about.trim().length < 20)}>{write ? (busy ? "Writing…" : "Write draft") : "Create website"}</Button></div><ErrorText error={error} />
    </Form>
  );
}

type Pg = { id: string; path: string; title: string; menu: boolean; version: number; live: number | null; views: number; answers: number };
export function SiteManager({ site, pages, changed, problems, releases, fingerprint, address, images }: { images: { id: string; name: string }[]; address: string; site: { id: string; slug: string; name: string; live: number | null; settings: SettingsT }; pages: Pg[]; changed: boolean; problems: { pageId: string; title: string; problems: string[] }[]; releases: { release: number; note: string | null; pages: number; at: string }[]; fingerprint: string }) {
  const api = useApi();
  const { run, busy, error } = useAction();
  const [name, setName] = useState(site.name);
  const [s, setS] = useState(site.settings);
  const [np, setNp] = useState({ title: "", path: "" });
  const op = (body: Record<string, unknown>) => run(() => api("/api/sites", { body: { id: site.id, ...body } }));
  const arrange = (list: Pg[]) => op({ op: "arrange", pages: list.map((p) => ({ id: p.id, menu: p.menu })) });
  const move = (i: number, d: number) => { const l = [...pages]; const [x] = l.splice(i, 1); l.splice(i + d, 0, x!); void arrange(l); };
  const dirty = name !== site.name || JSON.stringify(s) !== JSON.stringify(site.settings);
  const look = (x: Partial<SettingsT["look"]>) => setS({ ...s, look: { ...s.look, ...x } });
  const bg = BACKGROUNDS[s.look.background], adjusted = contrast(s.look.accent, bg) < 3;
  const icon = "grid size-10 place-items-center rounded-full text-muted hover:bg-elevated hover:text-fg disabled:opacity-30";
  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-4"><div className="min-w-0"><Link href="/pages" className="text-sm text-muted hover:text-fg">All websites</Link><h1 className="truncate text-3xl font-semibold tracking-tight">{site.name}</h1>
        <p className="mt-1 flex flex-wrap items-center gap-2 text-sm"><Badge tone={site.live ? "ok" : "muted"}>{site.live ? "live" : "draft"}</Badge>{site.live ? <a href={address} target="_blank" rel="noopener" className="inline-flex min-w-0 items-center gap-1 break-all text-ember">{address.replace(/^https?:\/\//, "")}<ExternalLink size={14} aria-hidden /></a> : <span className="text-muted">/s/{site.slug}</span>}{site.live && changed && <span className="text-warn">Changes not published yet</span>}</p></div>
        <div className="flex flex-wrap gap-2"><Button asChild><a href={`/preview/${site.id}`} target="_blank" rel="noopener">Preview</a></Button><Button variant="primary" disabled={busy || dirty || !changed || problems.length > 0} title={dirty ? "Save your design first" : problems.length ? "Finish the items below first" : undefined} onClick={() => { if (confirm(`Publish ${pages.length} pages? Anyone can see them.`)) void op({ op: "publish", fingerprint }); }}>Publish website</Button></div></div>
      <ErrorText error={error} />
      {problems.length > 0 && <section className="mt-6 border-l-2 border-warn pl-4"><h2 className="font-semibold">Finish these before publishing</h2><ul className="mt-1 space-y-1 text-sm">{problems.map((p) => <li key={p.pageId}><Link href={`/pages?p=${p.pageId}`} className="font-medium text-ember">{p.title}</Link>: {p.problems.join(". ")}</li>)}</ul></section>}
      <div className="mt-8 grid gap-10 lg:grid-cols-[minmax(0,1fr)_320px]">
        <section><h2 className="text-xl font-semibold">Pages</h2>
          <ul className="mt-2 divide-y divide-line border-y border-line">{pages.map((p, i) => <li key={p.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-3"><Link href={`/pages?p=${p.id}`} className="min-w-0 flex-1 basis-40 hover:text-ember"><b className="block truncate font-medium">{p.title}</b><span className="block truncate text-sm text-muted">/{p.path}{p.live && p.live !== p.version ? " · newer draft" : ""} · {p.views} view{p.views === 1 ? "" : "s"}{p.answers ? ` · ${p.answers} answer${p.answers === 1 ? "" : "s"}` : ""}</span></Link>
            {p.path === "" ? <span className="px-2 text-sm text-muted">Home</span> : <><label className="flex items-center gap-1.5 text-sm"><input type="checkbox" className="size-4 accent-ember" disabled={busy} checked={p.menu} onChange={(e) => void arrange(pages.map((x) => (x.id === p.id ? { ...x, menu: e.target.checked } : x)))} />Menu</label>
              <span className="flex"><button className={icon} aria-label={`Move ${p.title} up`} disabled={busy || i <= 1} onClick={() => move(i, -1)}><ArrowUp size={16} /></button><button className={icon} aria-label={`Move ${p.title} down`} disabled={busy || i === pages.length - 1} onClick={() => move(i, 1)}><ArrowDown size={16} /></button></span>
              <Button size="sm" variant="ghost" disabled={busy} aria-label={`Remove ${p.title}`} onClick={() => { if (confirm(p.live ? `Remove "${p.title}"? Visitors see it until you publish again.` : `Delete the draft page "${p.title}"?`)) void op({ op: "page.remove", pageId: p.id }); }}>Remove</Button></>}</li>)}</ul>
          <Form className="mt-4 grid gap-2 sm:grid-cols-[1fr_1fr_auto] sm:items-end" onSubmit={(e) => { e.preventDefault(); void run(async () => { await api("/api/sites", { body: { op: "page.add", id: site.id, page: { title: np.title, path: np.path || slugify(np.title, 40) } } }); setNp({ title: "", path: "" }); }); }}><label className="label !mb-0">New page<input className="input mt-1.5" required minLength={2} maxLength={120} placeholder="Pricing" value={np.title} onChange={(e) => setNp({ ...np, title: e.target.value })} /></label><label className="label !mb-0">Page address<input className="input mt-1.5" maxLength={41} placeholder={slugify(np.title, 40) || "pricing"} value={np.path} onChange={(e) => setNp({ ...np, path: e.target.value.toLowerCase() })} /></label><Button disabled={busy || np.title.trim().length < 2}>Add page</Button></Form>
        </section>
        <Form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void op({ op: "update", site: { name, settings: s } }); }}><h2 className="text-xl font-semibold">Design</h2>
          <label className="label">Name in the header<input className="input mt-1.5" required minLength={2} maxLength={80} value={name} onChange={(e) => setName(e.target.value)} /></label>
          <label className="label">Logo<select className="input mt-1.5" value={s.logo ?? ""} onChange={(e) => setS({ ...s, logo: e.target.value || null })}><option value="">Show the name</option>{images.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select>{!images.length && <span className="mt-1 block text-sm font-normal text-muted">Upload it in the <Link href="/library" className="text-ember">Library</Link> first.</span>}</label>
          <div className="grid grid-cols-2 gap-3 [&>*]:min-w-0"><label className="label">Accent colour<input className="input mt-1.5 !h-11 !p-1" type="color" value={s.look.accent} onChange={(e) => look({ accent: e.target.value })} /></label>
            <Pick label="Background" value={s.look.background} on={(v) => look({ background: v as never })} opts={[["white", "White"], ["warm", "Warm"], ["cool", "Cool"], ["dark", "Dark"]]} />
            <Pick label="Typeface" value={s.look.font} on={(v) => look({ font: v as never })} opts={[["modern", "Modern"], ["classic", "Classic"], ["technical", "Technical"]]} />
            <Pick label="Corners" value={s.look.corners} on={(v) => look({ corners: v as never })} opts={[["soft", "Soft"], ["square", "Square"]]} /></div>
          {adjusted && <p className="flex items-center gap-2 text-sm text-muted"><span aria-hidden className="size-4 shrink-0 rounded-full border border-line" style={{ background: readable(s.look.accent, bg, 3) }} />Your colour is hard to see on this background, so the website uses this shade.</p>}
          <label className="label">Footer<textarea className="input mt-1.5 !min-h-[70px]" maxLength={300} placeholder={"© Your business\nAddress or opening hours"} value={s.footer ?? ""} onChange={(e) => setS({ ...s, footer: e.target.value || null })} /></label>
          <label className="label">Privacy policy link (needed for forms)<input className="input mt-1.5" type="url" placeholder="https://" maxLength={300} value={s.privacyUrl ?? ""} onChange={(e) => setS({ ...s, privacyUrl: e.target.value || null })} /></label>
          <Button disabled={busy || !dirty}>Save design</Button></Form>
      </div>
      {releases.length > 0 && <section className="mt-12"><h2 className="text-xl font-semibold">Releases</h2><p className="text-sm text-muted">Going back changes what visitors see. Your drafts stay as they are.</p><ul className="mt-2 divide-y divide-line border-y border-line">{releases.map((r) => <li key={r.release} className="flex flex-wrap items-center gap-3 py-3 text-sm"><span className="min-w-0 flex-1"><b className="font-medium">Release {r.release}</b><span className="block text-muted">{r.at} · {r.pages} pages{r.note ? ` · ${r.note}` : ""}</span></span>{r.release === site.live ? <Badge tone="ok">live</Badge> : <Button size="sm" disabled={busy} onClick={() => { if (confirm(`Show release ${r.release} to visitors again?`)) void op({ op: "restore", release: r.release }); }}>Go back to this</Button>}</li>)}</ul>{site.live && <div className="mt-4"><Button size="sm" variant="danger" disabled={busy} onClick={() => { if (confirm("Take the whole website offline?")) void op({ op: "offline" }); }}>Take offline</Button></div>}</section>}
      <Copying site={site} />
    </>
  );
}
function Copying({ site }: { site: { id: string; name: string; live: number | null } }) {
  const api = useApi();
  const router = useRouter();
  const { run, busy, error } = useAction();
  const [n, setN] = useState(`${site.name} copy`.slice(0, 80));
  return <section className="mt-12"><h2 className="text-xl font-semibold">Copy, export or delete</h2>
    <Form className="mt-3 flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); void run(async () => { const r = await api<{ id: string }>("/api/sites", { body: { op: "duplicate", id: site.id, site: { name: n, slug: slugify(n, 40) } } }); router.push(`/pages?s=${r.id}`); }); }}><label className="label !mb-0 min-w-0 flex-1 basis-60 sm:max-w-sm">Name of the copy<input className="input mt-1.5" required minLength={3} maxLength={80} value={n} onChange={(e) => setN(e.target.value)} /></label><Button disabled={busy}>Make a copy</Button></Form>
    <div className="mt-4 flex flex-wrap items-center gap-2">{site.live ? <><Button size="sm" asChild><a href={`/api/sites/${site.id}/export`} download>Download as files</a></Button><span className="text-sm text-muted">HTML, CSS and images for any web host. Forms keep using this website.</span></> : <><Button size="sm" variant="danger" disabled={busy} onClick={() => { if (confirm(`Delete "${site.name}" with its pages, releases and form answers? This cannot be undone.`)) void run(async () => { await api("/api/sites", { body: { op: "delete", id: site.id } }); router.push("/pages"); }); }}>Delete website</Button><span className="text-sm text-muted">Publish it to download it as files.</span></>}</div><ErrorText error={error} /></section>;
}
function Pick({ label, value, on, opts }: { label: string; value: string; on: (v: string) => void; opts: [string, string][] }) { return <label className="label">{label}<select className="input mt-1.5" value={value} onChange={(e) => on(e.target.value)}>{opts.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>; }
