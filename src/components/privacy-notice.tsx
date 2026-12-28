import { sections } from "@/lib/privacy-text";

/** Plain words only: nothing in the text can become a link or HTML. */
export function PrivacyNotice({ title, body, date }: { title: string; body: string; date: string }) {
  return <article className="mx-auto max-w-2xl px-5 py-12 leading-relaxed"><h1 className="break-words text-3xl font-bold leading-tight">{title}</h1><p className="mt-2 text-sm opacity-70">Published {date}</p>
    {sections(body).map((s, i) => { const groups: { point: boolean; items: string[] }[] = []; for (const l of s.lines) { const g = groups.at(-1); if (g && g.point === l.point) g.items.push(l.text); else groups.push({ point: l.point, items: [l.text] }); }
      return <section key={i} className="mt-8">{s.title && <h2 className="text-xl font-semibold">{s.title}</h2>}{groups.map((g, k) => g.point ? <ul key={k} className="mt-2 list-disc space-y-1 break-words pl-5">{g.items.map((t, n) => <li key={n}>{t}</li>)}</ul> : g.items.map((t, n) => <p key={`${k}-${n}`} className="mt-2 break-words">{t}</p>))}</section>; })}</article>;
}
