import fs from "node:fs/promises";
import sharp from "sharp";
import { q } from "@/lib/db";
import { AppError } from "@/lib/errors";
import { siteVars } from "@/lib/site-look";
import { zip } from "@/lib/zip";
import { assetPath } from "@/media/storage";
import { siteBase } from "./domains";
import { catalogue, waLink, type CatalogueItem, type PageContentT } from "./pages";
import { liveRelease, publicSite, getSite } from "./sites";

/**
 * The published website as plain HTML, CSS and images that work on any host. Forms need a server, so an exported form is
 * a link to the form on the hosted website.
 */
const e = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const CSS = `*{box-sizing:border-box}body{margin:0;background:var(--s-bg);color:var(--s-fg);line-height:1.6;font-size:17px}main,header.site,footer{max-width:56rem;margin:0 auto;padding:0 1.5rem}header.site{display:flex;flex-wrap:wrap;gap:.5rem 1.5rem;align-items:center;padding-top:1.5rem}header.site a{color:inherit;text-decoration:none}header.site .name{font-weight:600;margin-right:auto}header.site img{height:2.5rem;width:auto}a{color:var(--s-accent-text)}h1{font-size:clamp(2.2rem,6vw,3.7rem);line-height:1.08;letter-spacing:-.02em;margin:0 0 1rem;text-wrap:balance}h2{font-size:1.8rem;letter-spacing:-.01em;margin:0 0 1rem}section{padding:2.5rem 0;border-top:1px solid var(--s-line)}section:first-child{border:0}.soft{color:var(--s-soft)}.btn{display:inline-block;background:var(--s-accent);color:var(--s-on);text-decoration:none;font-weight:600;padding:.75rem 1.5rem;border-radius:var(--s-round)}.grid{display:grid;gap:1.5rem 2.5rem;grid-template-columns:repeat(auto-fit,minmax(15rem,1fr));list-style:none;padding:0;margin:0}img{max-width:100%;height:auto;border-radius:var(--s-round)}.price{font-size:2.8rem;font-weight:700;margin:0}.text{white-space:pre-line;max-width:65ch}blockquote{font-size:1.6rem;margin:0 0 1rem}summary{cursor:pointer;font-weight:600;padding:.6rem 0}footer{border-top:1px solid var(--s-line);padding-top:1.5rem;padding-bottom:2rem;font-size:.9rem;color:var(--s-soft);white-space:pre-line}`;

function render(c: PageContentT, title: string, items: CatalogueItem[], href: (h: string) => string, form: string) {
  const h2 = (x: string | null) => (x ? `<h2>${e(x)}</h2>` : ""), p = (x: string | null, cls = "soft") => (x ? `<p class="${cls}">${e(x)}</p>` : "");
  return c.blocks.map((b) => {
    switch (b.type) {
      case "hero": return `<section><h1>${e(b.headline)}</h1>${p(b.text)}${b.button ? `<p><a class="btn" href="${e(b.button.href === "#form" ? form : href(b.button.href))}">${e(b.button.label)}</a></p>` : ""}</section>`;
      case "points": return `<section>${h2(b.heading)}<ul class="grid">${b.items.map((i) => `<li>${i.href ? `<a href="${e(i.href === "#form" ? form : href(i.href))}"><b>${e(i.title)}</b></a>` : `<b>${e(i.title)}</b>`}${p(i.text)}</li>`).join("")}</ul></section>`;
      case "text": return `<section>${h2(b.heading)}${p(b.body, "text")}</section>`;
      case "image": return `<section><img src="images/${b.assetId}.webp" alt="${e(b.alt)}" loading="lazy">${p(b.caption)}</section>`;
      case "quote": return `<section><blockquote>${e(b.text)}</blockquote>${p(b.by)}</section>`;
      case "event": return `<section><h2>${e(b.when)}</h2>${p(b.where + (b.host ? ` · with ${b.host}` : ""))}</section>`;
      case "price": return `<section>${p(b.label)}<p class="price">${e(b.price)}</p>${p(b.note)}</section>`;
      case "faq": return `<section>${b.items.map((f) => `<details><summary>${e(f.q)}</summary>${p(f.a, "text soft")}</details>`).join("")}</section>`;
      case "products": return `<section>${h2(b.heading)}<ul class="grid">${items.filter((x) => !b.productIds.length || b.productIds.includes(x.id)).map((x) => `<li>${x.image ? `<img src="images/${x.image}.webp" alt="" loading="lazy">` : ""}<b>${e(x.name)}</b>${p(x.about)}${x.price ? `<p><b>${e(x.price)}</b></p>` : ""}${x.url ? `<p><a href="${e(x.url)}">${e(b.button)}</a></p>` : ""}</li>`).join("")}</ul></section>`;
      case "whatsapp": return `<section>${h2(b.heading)}<p><a class="btn" href="${e(waLink(b, title))}">${e(b.label)}</a></p></section>`;
      case "form": return `<section id="form">${h2(b.heading)}<p><a class="btn" href="${e(form)}">${e(b.button)}</a></p></section>`;
    }
  }).join("\n");
}

export async function exportSite(workspaceId: string, id: string) {
  const { site } = await getSite(workspaceId, id), live = await liveRelease(site);
  if (!live) throw new AppError("NOT_LIVE", "Publish the website before exporting it", 409);
  const base = await siteBase(site.slug), images = new Set<string>(), files: { name: string; data: Buffer | string }[] = [];
  const href = (h: string) => (h === "/" ? "index.html" : h.startsWith("/") ? `${h.slice(1)}.html` : h);
  for (const pg of live.pages) {
    const s = (await publicSite(site.slug, pg.path))!, items = await catalogue(workspaceId, s.content);
    for (const b of s.content.blocks) { if (b.type === "image") images.add(b.assetId); if (b.type === "products") for (const x of items) if (x.image && (!b.productIds.length || b.productIds.includes(x.id))) images.add(x.image); }
    if (s.settings.logo) images.add(s.settings.logo);
    const vars = Object.entries(siteVars(s.look)).map(([k, v]) => (k.startsWith("--") ? `${k}:${v}` : `${k.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`)}:${v}`)).join(";");
    const title = s.content.seo?.title ?? (pg.path ? `${s.title} · ${s.name}` : s.name), privacy = s.content.privacyUrl ?? s.settings.privacyUrl;
    files.push({ name: pg.path ? `${pg.path}.html` : "index.html", data: `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${e(title)}</title>${s.content.description ? `<meta name="description" content="${e(s.content.description)}">` : ""}${s.content.seo?.hidden ? `<meta name="robots" content="noindex">` : ""}<link rel="stylesheet" href="style.css"></head>
<body style="${e(vars)}"><header class="site"><a class="name" href="index.html">${s.settings.logo ? `<img src="images/${s.settings.logo}.webp" alt="${e(s.name)}">` : e(s.name)}</a>${s.menu.map((m) => `<a href="${href(`/${m.path}`)}">${e(m.label)}</a>`).join("")}</header>
<main>${render(s.content, s.title, items, href, `${base}${pg.path ? `/${pg.path}` : ""}#form`)}</main>
<footer>${e(s.settings.footer ?? s.name)}${privacy ? ` · <a href="${e(privacy)}">Privacy policy</a>` : ""}</footer></body></html>
` });
  }
  files.push({ name: "style.css", data: CSS });
  for (const a of await q<{ id: string; storage_key: string }>(`SELECT id, storage_key FROM assets WHERE workspace_id=$1 AND id=ANY($2::uuid[]) AND deleted_at IS NULL`, [workspaceId, [...images]]))
    files.push({ name: `images/${a.id}.webp`, data: await sharp(await fs.readFile(assetPath(a.storage_key))).rotate().resize({ width: 1600, withoutEnlargement: true }).webp({ quality: 80 }).toBuffer() });
  files.push({ name: "README.txt", data: `${live.name}: release ${site.live_release}\nOpen index.html. Upload all files to any web host.\nForms open on ${base}, because they need a server.\nPrices and products are as they were on ${new Date().toISOString().slice(0, 10)}.\n` });
  return { name: `${site.slug}-release-${site.live_release}.zip`, data: zip(files) };
}
