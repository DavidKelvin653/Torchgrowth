import Link from "next/link";
import { Check } from "lucide-react";
import { q } from "@/lib/db";
import { requireWs } from "@/lib/page";
import { atLeast } from "@/lib/roles";
import { setupOf, shareOf, steps } from "@/domain/setup";
import { ShowMe } from "@/components/tour";
import { PageHeader } from "@/components/ui";
import { ItemsImport } from "../import/ui";
import { FactsForm, FirstInvoice, PayForm, Share } from "./ui";

export const metadata = { title: "Get ready" };
export default async function Start() {
  const { ws } = await requireWs(), s = await setupOf(ws.id), list = steps(s), at = list.findIndex((x) => !x.done), manage = atLeast(ws.role, "manager");
  const products = at === 2 ? await q<{ id: string; name: string; price: number }>(`SELECT id, name, round(price*100)::float8 price FROM products WHERE workspace_id=$1 AND status='ACTIVE' AND price IS NOT NULL AND currency=$2 ORDER BY created_at LIMIT 200`, [ws.id, s.currency]) : [];
  const share = s.invoice && manage ? await shareOf(ws.id, s.invoice.id).catch(() => null) : null;
  const about = [`${s.items} item${s.items === 1 ? "" : "s"}`, s.paystack ? "Paystack is connected" : (s.pay ?? "").split("\n")[0]!, s.invoice?.number ?? ""];
  const body = [<ItemsImport key="i" currency={s.currency} stock={s.business !== "services"} />, <PayForm key="p" />, <FirstInvoice key="f" products={products} currency={s.currency} />];
  const more: [string, boolean, string, string][] = [
    ["Connect WhatsApp", s.whatsapp, "/messaging", "Then Torch can answer simple questions, send receipts and remind customers."],
    ["Bring in your customers", s.customers > 1, "/import", "From your phone, Excel or a list."],
    ...(s.business === "fashion" ? [["Check your sewing stages and deposit", true, "/orders/fashion", "Already set up: Cutting, Sewing, Fitting, Finishing, with a 50% deposit. Change them if you work differently."] as [string, boolean, string, string]] : []),
    ["Make a website", s.site, "/pages", "Torch prepares the pages. You check them before they go live."],
  ];
  return <>
    <PageHeader title={at < 0 ? "You are ready" : `Welcome, ${ws.name}`} subtitle={at < 0 ? "Your day starts on the Today page. Everything below can wait." : "Three steps, and you can be paid. You can stop and continue any time."} />
    {at >= 0 && manage && <div className="mt-5"><ShowMe id="start">Show me, step by step</ShowMe></div>}
    <ol className="mt-8 max-w-3xl">{list.map((x, n) => <li key={x.label} className="border-t border-line py-5" aria-current={n === at ? "step" : undefined}>
      <div className="flex items-center gap-3"><span aria-hidden className={`grid size-8 shrink-0 place-items-center rounded-full text-sm font-semibold ${x.done ? "bg-ok/15 text-ok" : n === at ? "bg-ember text-black" : "border border-line text-muted"}`}>{x.done ? <Check size={16} /> : n + 1}</span><h2 className={`text-lg font-semibold ${!x.done && n !== at ? "text-muted" : ""}`}>{x.label}</h2>{x.done && <span className="ml-auto min-w-0 truncate text-sm text-muted">{about[n]}</span>}</div>
      {n === at && (manage ? <div className="mt-5 sm:pl-11">{body[n]}</div> : <p className="mt-3 text-muted sm:pl-11">A manager can do this step.</p>)}
      {n === 2 && x.done && share && <div className="mt-5 sm:pl-11"><Share s={share} /></div>}</li>)}</ol>
    {at < 0 && <><p className="mt-2"><Link href="/today" className="inline-flex min-h-11 items-center font-medium underline">Go to Today</Link></p>
      <section className="mt-10 max-w-3xl"><h2 className="text-lg font-semibold">When you have a minute</h2>
        {manage && s.facts.length < 2 && <div className="border-b border-line py-4"><p className="font-medium">Tell Torch what customers always ask</p><p className="text-sm text-muted">Your agents use this, and Torch can answer with it on WhatsApp if you allow it.</p><FactsForm key={s.facts.join()} have={s.facts} /></div>}
        <ul className="divide-y divide-line">{more.map(([t, done, href, why]) => <li key={t}><Link href={href} className="grid min-h-14 grid-cols-[1fr_auto] items-center gap-4 py-3 hover:bg-elevated/50 sm:px-2"><span><span className="block font-medium">{t}</span><span className="block text-sm text-muted">{why}</span></span>{done && <span className="text-sm text-ok">Done</span>}</Link></li>)}</ul></section></>}
  </>;
}
