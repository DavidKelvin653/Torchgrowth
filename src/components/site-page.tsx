"use client";
import { useEffect, useState } from "react";
import type { FormBlock, PageContentT } from "@/domain/pages";

type Test = { id: string; arm: "A" | "B" } | null;
/** Renders page blocks for both the live page and the editor preview, so what you approve is what people see. */
export function SitePage({ title, brand, content, slug, consent, test = null }: { title: string; brand: string; content: PageContentT; slug: string | null; consent: string; test?: Test }) {
  // Remembers only which version was shown (A or B), so a returning visitor sees the same page. No identifier is stored.
  useEffect(() => { if (test) document.cookie = `tg_x_${test.id}=${test.arm}; path=/p/; max-age=5184000; samesite=lax`; }, [test]);
  const btn = "inline-flex min-h-12 items-center rounded-[12px] bg-[#c2410c] px-6 font-semibold text-[#fff] hover:bg-[#a5370a]";
  const H = "text-balance text-2xl font-semibold tracking-tight sm:text-3xl";
  return (
    <div className="bg-[#fff] text-[#17181b]" style={{ colorScheme: "light" }}>
      <div className="mx-auto max-w-3xl px-6 py-8 sm:py-12">
        <p className="font-semibold">{brand}</p>
        {content.blocks.map((b, i) => {
          switch (b.type) {
            case "hero": return <header key={i} className="py-10 sm:py-16"><h1 className="text-balance text-4xl font-bold leading-[1.08] tracking-tight sm:text-6xl">{b.headline}</h1>{b.text && <p className="mt-5 max-w-xl text-lg text-[#4b515b] sm:text-xl">{b.text}</p>}{b.button && <a href={b.button.href} rel="noopener" className={`mt-8 ${btn}`}>{b.button.label}</a>}</header>;
            case "points": return <section key={i} className="border-t border-[#dedbd6] py-10">{b.heading && <h2 className={`mb-6 ${H}`}>{b.heading}</h2>}<ul className="grid gap-x-10 gap-y-6 sm:grid-cols-2">{b.items.map((p, k) => <li key={k}><b className="text-lg font-semibold">{p.title}</b>{p.text && <p className="mt-1 text-[#4b515b]">{p.text}</p>}</li>)}</ul></section>;
            case "text": return <section key={i} className="border-t border-[#dedbd6] py-10">{b.heading && <h2 className={`mb-4 ${H}`}>{b.heading}</h2>}<p className="max-w-[65ch] whitespace-pre-line text-lg leading-relaxed">{b.body}</p></section>;
            case "event": return <section key={i} className="border-t border-[#dedbd6] py-10"><p className="text-2xl font-semibold">{b.when}</p><p className="mt-1 text-lg text-[#4b515b]">{b.where}{b.host ? ` · with ${b.host}` : ""}</p></section>;
            case "price": return <section key={i} className="border-t border-[#dedbd6] py-10"><p className="text-lg text-[#4b515b]">{b.label}</p><p className="text-5xl font-bold tracking-tight">{b.price}</p>{b.note && <p className="mt-2 text-[#4b515b]">{b.note}</p>}</section>;
            case "faq": return <section key={i} className="border-t border-[#dedbd6] py-6">{b.items.map((f, k) => <details key={k} className="border-b border-[#dedbd6] py-4 last:border-0"><summary className="cursor-pointer text-lg font-semibold">{f.q}</summary><p className="mt-2 max-w-[65ch] whitespace-pre-line text-[#4b515b]">{f.a}</p></details>)}</section>;
            case "form": return <SiteForm key={i} form={b} test={test} slug={slug} consent={consent} privacyUrl={content.privacyUrl} btn={btn} heading={H} />;
          }
        })}
        <footer className="border-t border-[#dedbd6] pt-6 text-sm text-[#5a606a]">{brand}{content.privacyUrl && <> · <a className="underline" href={content.privacyUrl} rel="noopener noreferrer" target="_blank">Privacy policy</a></>}<span className="sr-only">{title}</span></footer>
      </div>
    </div>
  );
}

function SiteForm({ form, test, slug, consent, privacyUrl, btn, heading }: { form: FormBlock; test: Test; slug: string | null; consent: string; privacyUrl: string | null; btn: string; heading: string }) {
  const [v, setV] = useState<Record<string, string>>({});
  const [marketing, setMarketing] = useState(false);
  const [website, setWebsite] = useState("");
  const [st, setSt] = useState<{ busy?: boolean; error?: string; done?: string }>({});
  const cls = "mt-1.5 block w-full min-h-12 rounded-[10px] border border-[#8b9099] bg-[#fff] px-3 py-2 text-base text-[#17181b]";
  const send = async () => {
    if (!slug) { setSt({ error: "This is a preview. The form works after you publish." }); return; }
    setSt({ busy: true });
    const res = await fetch(`/api/public/pages/${slug}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ answers: v, marketing, website, test }) }).catch(() => null);
    const j = res ? ((await res.json().catch(() => ({}))) as { error?: string; thanks?: string }) : {};
    setSt(res?.ok ? { done: j.thanks ?? "Thank you." } : { error: j.error ?? "Could not send. Check your connection and try again." });
  };
  return (
    <section id="form" className="scroll-mt-6 border-t border-[#dedbd6] py-10">
      {st.done ? <p role="status" className="text-2xl font-semibold">{st.done}</p> : <>
        <h2 className={heading}>{form.heading}</h2>
        <form className="mt-6 max-w-md space-y-4" onSubmit={(e) => { e.preventDefault(); void send(); }}>
          {form.fields.map((f) => { const p = { required: f.required, value: v[f.key] ?? "", onChange: (e: { target: { value: string } }) => setV({ ...v, [f.key]: e.target.value }) }; const label = <>{f.label}{!f.required && <span className="font-normal text-[#5a606a]"> (optional)</span>}</>;
            if (f.type === "rating") return <fieldset key={f.key}><legend className="font-medium">{label}</legend><div className="mt-2 flex gap-2">{[1, 2, 3, 4, 5].map((n) => <label key={n} className="grid size-12 cursor-pointer place-items-center rounded-[10px] border border-[#8b9099] font-semibold has-[:checked]:border-[#c2410c] has-[:checked]:bg-[#c2410c] has-[:checked]:text-[#fff] has-[:focus-visible]:outline-2"><input type="radio" className="sr-only" name={f.key} required={f.required} value={n} checked={v[f.key] === String(n)} onChange={p.onChange} />{n}</label>)}</div><p className="mt-1 text-sm text-[#5a606a]">1 is poor, 5 is excellent</p></fieldset>;
            return <label key={f.key} className="block font-medium">{label}{f.type === "long" ? <textarea className={`${cls} min-h-28`} maxLength={3000} {...p} /> : f.type === "choice" ? <select className={cls} {...p}><option value="">Choose</option>{f.options.map((o) => <option key={o}>{o}</option>)}</select> : <input className={cls} maxLength={300} type={f.type === "email" ? "email" : f.type === "phone" ? "tel" : "text"} autoComplete={f.type === "email" ? "email" : f.type === "phone" ? "tel" : f.key === "name" ? "name" : undefined} {...p} />}</label>; })}
          <label className="sr-only" aria-hidden>Leave empty<input tabIndex={-1} autoComplete="off" value={website} onChange={(e) => setWebsite(e.target.value)} /></label>
          {form.marketing && <label className="flex items-start gap-3 text-sm"><input type="checkbox" className="mt-0.5 size-5 shrink-0 accent-[#c2410c]" checked={marketing} onChange={(e) => setMarketing(e.target.checked)} />{consent}</label>}
          <button className={`${btn} disabled:opacity-60`} disabled={st.busy}>{st.busy ? "Sending…" : form.button}</button>
          {privacyUrl && <p className="text-sm text-[#5a606a]">We use your answers to reply to you. See our <a className="underline" href={privacyUrl} target="_blank" rel="noopener noreferrer">privacy policy</a>.</p>}
          {st.error && <p role="alert" className="font-medium text-[#b42318]">{st.error}</p>}
        </form></>}
    </section>
  );
}
