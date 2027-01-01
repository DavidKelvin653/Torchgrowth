"use client";
import { Form } from "@/components/client";
import { useEffect, useState } from "react";
import type { CatalogueItem, FormBlock, PageContentT } from "@/domain/pages";
import { DEFAULT_LOOK, siteVars, type Look } from "@/lib/site-look";

/** `base` is where the website lives ("/s/shop"), `image` turns a library ID into an address. */
export type SiteFrame = { name: string; look: Look; base: string; menu: { path: string; label: string }[]; here: string; footer: string | null; privacyUrl: string | null; logo?: string | null };
/** In the editor, sections can be selected and their text typed in place. `path` is the field inside the block, such as "items.0.title". */
export type EditMode = { selected: number | null; select: (i: number) => void; text: (i: number, path: string, value: string) => void; tools: (i: number) => React.ReactNode };
type Test = { id: string; arm: "A" | "B" } | null;
/** Renders page blocks for both the live page and the editor preview, so what you approve is what people see. */
export function SitePage({ title, brand, content, slug, consent, test = null, site = null, images = "public", products = [], edit = null }: { products?: CatalogueItem[]; edit?: EditMode | null; title: string; brand: string; content: PageContentT; slug: string | null; consent: string; test?: Test; site?: SiteFrame | null; images?: "public" | "private" }) {
  // Remembers only which version was shown (A or B), so a returning visitor sees the same page. No identifier is stored.
  useEffect(() => { if (test) document.cookie = `tg_x_${test.id}=${test.arm}; path=/; max-age=5184000; samesite=lax`; }, [test]);
  const btn = "inline-flex min-h-12 items-center rounded-[var(--s-round)] bg-[var(--s-accent)] px-6 font-semibold text-[var(--s-on)] hover:opacity-90";
  const to = (h: string) => (h.startsWith("/") ? `${site?.base ?? ""}${h === "/" ? "" : h}` || "/" : h);
  const img = (id: string, sizes = "(max-width: 56rem) 100vw, 56rem") => (images === "public" ? { src: `/api/public/image/${id}`, srcSet: `/api/public/image/${id}?w=800 800w, /api/public/image/${id} 1600w`, sizes } : { src: `/api/assets/${id}/file` });
  const t = (i: number, path: string, value: string) => (edit ? <Typed value={value} onDone={(v) => edit.text(i, path, v)} /> : value);
  const privacyUrl = content.privacyUrl ?? site?.privacyUrl ?? null;
  const H = "text-balance text-2xl font-semibold tracking-tight @min-[40rem]:text-3xl";
  return (
    <div className="@container bg-[var(--s-bg)] text-[var(--s-fg)]" style={siteVars(site?.look ?? DEFAULT_LOOK)}>
      <div className="mx-auto max-w-4xl px-6 py-8 @min-[40rem]:py-12">
        {site ? <header className="flex flex-wrap items-center gap-x-8 gap-y-3"><a href={site.base || "/"} className="text-lg font-bold">{site.logo ? <img {...img(site.logo, "160px")} alt={site.name} className="h-10 w-auto max-w-[200px] object-contain" /> : site.name}</a>{site.menu.length > 1 && <nav aria-label="Website" className="flex flex-wrap gap-x-6 gap-y-2">{site.menu.map((m) => <a key={m.path} href={to(`/${m.path}`)} aria-current={m.path === site.here ? "page" : undefined} className="py-1 text-[var(--s-soft)] underline-offset-8 hover:text-[var(--s-fg)] aria-[current]:text-[var(--s-fg)] aria-[current]:underline">{m.label}</a>)}</nav>}</header> : <p className="font-semibold">{brand}</p>}
        {content.blocks.map((b, i) => { const shown = (() => {
          switch (b.type) {
            case "hero": return <header key={i} className="py-10 @min-[40rem]:py-16"><h1 className="text-balance text-4xl font-bold leading-[1.08] tracking-tight @min-[40rem]:text-6xl">{t(i, "headline", b.headline)}</h1>{b.text && <p className="mt-5 max-w-xl text-lg text-[var(--s-soft)] @min-[40rem]:text-xl">{t(i, "text", b.text)}</p>}{b.button && <a href={to(b.button.href)} rel="noopener" className={`mt-8 ${btn}`}>{t(i, "button.label", b.button.label)}</a>}</header>;
            case "points": return <section key={i} className="border-t border-[var(--s-line)] py-10">{b.heading && <h2 className={`mb-6 ${H}`}>{t(i, "heading", b.heading)}</h2>}<ul className="grid gap-x-10 gap-y-6 @min-[40rem]:grid-cols-2">{b.items.map((p, k) => <li key={k}>{p.href && !edit ? <a href={to(p.href)} className="text-lg font-semibold underline underline-offset-4 hover:text-[var(--s-accent-text)]">{p.title}</a> : <b className="text-lg font-semibold">{t(i, `items.${k}.title`, p.title)}</b>}{p.text && <p className="mt-1 text-[var(--s-soft)]">{t(i, `items.${k}.text`, p.text)}</p>}</li>)}</ul></section>;
            case "text": return <section key={i} className="border-t border-[var(--s-line)] py-10">{b.heading && <h2 className={`mb-4 ${H}`}>{t(i, "heading", b.heading)}</h2>}<p className="max-w-[65ch] whitespace-pre-line text-lg leading-relaxed">{t(i, "body", b.body)}</p></section>;
            case "image": return <figure key={i} className="py-8"><img {...img(b.assetId)} alt={b.alt} loading={i > 1 ? "lazy" : undefined} className="h-auto w-full rounded-[var(--s-round)]" />{b.caption && <figcaption className="mt-2 text-sm text-[var(--s-soft)]">{b.caption}</figcaption>}</figure>;
            case "quote": return <figure key={i} className="border-t border-[var(--s-line)] py-10"><blockquote className="text-balance text-2xl font-medium leading-snug @min-[40rem]:text-3xl">{t(i, "text", b.text)}</blockquote><figcaption className="mt-4 text-[var(--s-soft)]">{b.by}</figcaption></figure>;
            case "event": return <section key={i} className="border-t border-[var(--s-line)] py-10"><p className="text-2xl font-semibold">{t(i, "when", b.when)}</p><p className="mt-1 text-lg text-[var(--s-soft)]">{b.where}{b.host ? ` · with ${b.host}` : ""}</p></section>;
            case "price": return <section key={i} className="border-t border-[var(--s-line)] py-10"><p className="text-lg text-[var(--s-soft)]">{t(i, "label", b.label)}</p><p className="text-[clamp(1.75rem,9vw,3rem)] font-bold leading-none tracking-tight [overflow-wrap:anywhere]">{t(i, "price", b.price)}</p>{b.note && <p className="mt-2 text-[var(--s-soft)]">{b.note}</p>}</section>;
            case "faq": return <section key={i} className="border-t border-[var(--s-line)] py-6">{b.items.map((f, k) => <details key={k} className="border-b border-[var(--s-line)] py-4 last:border-0"><summary className="cursor-pointer text-lg font-semibold">{f.q}</summary><p className="mt-2 max-w-[65ch] whitespace-pre-line text-[var(--s-soft)]">{f.a}</p></details>)}</section>;
            case "form": return <SiteForm key={i} form={b} test={test} slug={slug} consent={consent} privacyUrl={privacyUrl} btn={btn} heading={H} />;
            case "products": { const items = products.filter((p) => !b.productIds.length || b.productIds.includes(p.id)); return <section key={i} className="border-t border-[var(--s-line)] py-10">{b.heading && <h2 className={`mb-6 ${H}`}>{t(i, "heading", b.heading)}</h2>}{items.length ? <ul className="grid gap-x-8 gap-y-10 @min-[40rem]:grid-cols-2">{items.map((p) => <li key={p.id} className="flex flex-col items-start">{p.image && <img {...img(p.image, "(max-width: 40rem) 100vw, 28rem")} alt="" loading="lazy" className="mb-4 aspect-[4/3] w-full rounded-[var(--s-round)] object-cover" />}<h3 className="text-lg font-semibold">{p.name}</h3>{p.about && <p className="mt-1 text-[var(--s-soft)]">{p.about}</p>}{p.price && <p className="mt-2 text-lg font-semibold">{p.price}</p>}{p.url && <a href={p.url} rel="noopener" className={`mt-4 ${btn}`}>{b.button}<span className="sr-only"> {p.name}</span></a>}</li>)}</ul> : <p className="text-[var(--s-soft)]">Nothing is available right now.</p>}</section>; }
            case "whatsapp": return <section key={i} className="border-t border-[var(--s-line)] py-10">{b.heading && <h2 className={`mb-6 ${H}`}>{t(i, "heading", b.heading)}</h2>}<a href={`https://wa.me/${b.number.slice(1)}?text=${encodeURIComponent(`${b.message} (from: ${title})`)}`} rel="noopener noreferrer" target="_blank" className={btn}>{b.label}</a></section>;
          }
        })(); return edit ? <div key={i} role="group" aria-label={`Section ${i + 1}`} data-section={i} onClickCapture={(e) => { if ((e.target as HTMLElement).closest("a")) e.preventDefault(); edit.select(i); }} onFocus={() => edit.select(i)} className={`relative -mx-4 px-4 outline-offset-0 ${edit.selected === i ? "outline-2 outline-[#ff6a00]" : "hover:outline hover:outline-1 hover:outline-[var(--s-field)]"}`}>{edit.selected === i && edit.tools(i)}{shown}</div> : shown; })}
        <footer className="border-t border-[var(--s-line)] pt-6 text-sm text-[var(--s-soft)]">{site?.footer ? <span className="whitespace-pre-line">{site.footer}</span> : site?.name ?? brand}{privacyUrl && <> · <a className="underline" href={privacyUrl} rel="noopener noreferrer" target="_blank">Privacy policy</a></>}<span className="sr-only">{title}</span></footer>
      </div>
    </div>
  );
}

/** Text typed straight onto the page. The browser owns it while typing; the editor gets it when the person leaves it. */
function Typed({ value, onDone }: { value: string; onDone: (v: string) => void }) {
  return <span key={value} contentEditable="plaintext-only" suppressContentEditableWarning spellCheck role="textbox" aria-label="Edit text" className="cursor-text rounded-sm outline-none focus:bg-[color-mix(in_srgb,var(--s-accent)_12%,transparent)]" onBlur={(e) => { const v = (e.currentTarget.textContent ?? "").trim(); if (v !== value) onDone(v); }} onKeyDown={(e) => { if (e.key === "Escape") { e.currentTarget.textContent = value; e.currentTarget.blur(); } }}>{value}</span>;
}

function SiteForm({ form, test, slug, consent, privacyUrl, btn, heading }: { form: FormBlock; test: Test; slug: string | null; consent: string; privacyUrl: string | null; btn: string; heading: string }) {
  // The browser keeps the values (not React), so text typed while the page is still loading is not lost. Sending waits until it can work.
  const [ready, setReady] = useState(false);
  useEffect(() => setReady(true), []);
  const [st, setSt] = useState<{ busy?: boolean; error?: string; done?: string }>({});
  const cls = "mt-1.5 block w-full min-h-12 rounded-[var(--s-round)] border border-[var(--s-field)] bg-[var(--s-bg)] px-3 py-2 text-base text-[var(--s-fg)]";
  const send = async (data: FormData) => {
    const v = Object.fromEntries(form.fields.map((f) => [f.key, String(data.get(f.key) ?? "")]).filter(([, x]) => x));
    if (!slug) { setSt({ error: "This is a preview. The form works after you publish." }); return; }
    setSt({ busy: true });
    const res = await fetch(`/api/public/pages/${slug}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ answers: v, marketing: data.get("_marketing") === "on", website: String(data.get("_website") ?? ""), test }) }).catch(() => null);
    const j = res ? ((await res.json().catch(() => ({}))) as { error?: string; thanks?: string }) : {};
    setSt(res?.ok ? { done: j.thanks ?? "Thank you." } : { error: j.error ?? "Could not send. Check your connection and try again." });
  };
  return (
    <section id="form" className="scroll-mt-6 border-t border-[var(--s-line)] py-10">
      {st.done ? <p role="status" className="text-2xl font-semibold">{st.done}</p> : <>
        <h2 className={heading}>{form.heading}</h2>
        <Form className="mt-6 max-w-md space-y-4" onSubmit={(e) => { e.preventDefault(); void send(new FormData(e.currentTarget)); }}>
          {form.fields.map((f) => { const p = { required: f.required, name: f.key }; const label = <>{f.label}{!f.required && <span className="font-normal text-[var(--s-soft)]"> (optional)</span>}</>;
            if (f.type === "rating") return <fieldset key={f.key}><legend className="font-medium">{label}</legend><div className="mt-2 flex gap-2">{[1, 2, 3, 4, 5].map((n) => <label key={n} className="grid size-12 cursor-pointer place-items-center rounded-[var(--s-round)] border border-[var(--s-field)] font-semibold has-[:checked]:border-[var(--s-accent)] has-[:checked]:bg-[var(--s-accent)] has-[:checked]:text-[var(--s-on)] has-[:focus-visible]:outline-2"><input type="radio" className="sr-only" name={f.key} required={f.required} value={n} />{n}</label>)}</div><p className="mt-1 text-sm text-[var(--s-soft)]">1 is poor, 5 is excellent</p></fieldset>;
            return <label key={f.key} className="block font-medium">{label}{f.type === "long" ? <textarea className={`${cls} min-h-28`} maxLength={3000} {...p} /> : f.type === "choice" ? <select className={cls} {...p}><option value="">Choose</option>{f.options.map((o) => <option key={o}>{o}</option>)}</select> : <input className={cls} maxLength={300} type={f.type === "email" ? "email" : f.type === "phone" ? "tel" : "text"} autoComplete={f.type === "email" ? "email" : f.type === "phone" ? "tel" : f.key === "name" ? "name" : undefined} {...p} />}</label>; })}
          <label className="sr-only" aria-hidden>Leave empty<input tabIndex={-1} autoComplete="off" name="_website" /></label>
          {form.marketing && <label className="flex items-start gap-3 text-sm"><input type="checkbox" className="mt-0.5 size-5 shrink-0 accent-[var(--s-accent)]" name="_marketing" />{consent}</label>}
          <button className={`${btn} disabled:opacity-60`} disabled={st.busy || !ready}>{st.busy ? "Sending…" : form.button}</button>
          {privacyUrl && <p className="text-sm text-[var(--s-soft)]">We use your answers to reply to you. See our <a className="underline" href={privacyUrl} target="_blank" rel="noopener noreferrer">privacy policy</a>.</p>}
          {st.error && <p role="alert" className="font-medium text-[var(--s-error)]">{st.error}</p>}
        </Form></>}
    </section>
  );
}
