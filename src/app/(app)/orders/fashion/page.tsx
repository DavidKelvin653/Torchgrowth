import Link from "next/link";
import { requireWs } from "@/lib/page";
import { atLeast } from "@/lib/roles";
import { FASHION, fashionStatus, getPack } from "@/orders/packs";
import { PageHeader } from "@/components/ui";
import { PackForm, Samples } from "./ui";

export const metadata = { title: "Fashion pack" };
export default async function Fashion() {
  const { ws } = await requireWs(), [pack, s] = await Promise.all([getPack(ws.id), fashionStatus(ws.id)]), manage = atLeast(ws.role, "manager");
  const todo: [string, boolean, string, string][] = [
    ["Add what you sell", s.items > 0, "/stock", s.items ? `${s.items} option${s.items === 1 ? "" : "s"} in stock` : "Sizes and colours are counted one by one. Custom sewing needs no stock."],
    ["Say how customers pay you", s.pay, "/money?view=settings", "Connect Paystack or write your bank details."],
    ["Connect WhatsApp", s.wa, "/messaging", "Until then, share order links from your own WhatsApp."],
    ["Send your message wording for approval", s.wa && s.templates === 0, "/messaging?tab=templates", s.templates ? `${s.templates} drafts are ready to check and submit.` : "Needed to write to customers after 24 hours."],
    ["Decide about payment reminders", s.reminders, "/money?view=settings", "Off until you switch them on. After the deposit, nobody is reminded before their order is ready."],
    ["Teach and test your Fashion Desk agent", s.agent === "active", s.agent_id ? `/builder?a=${s.agent_id}` : "/builder", "It is a draft. Add your sewing times, delivery areas and alteration rules, test it, then activate it."],
    ["Make a website with an order form", s.site, "/pages", "Choose the Fashion type. You fill in the parts in brackets before it can go live."],
    ["Take your first order", s.orders > 0, "/orders/new", "From a chat, or start a new one here."],
  ];
  return <>
    <p className="mb-2 text-sm"><Link className="text-muted underline" href="/orders">Orders</Link></p>
    <PageHeader title="Fashion pack" subtitle="From the first question to delivery, set up for people who sew or sell clothes" />
    {!pack && <ul className="mt-6 grid max-w-prose gap-2">{["Stages such as sewing and fitting, with a promised date on every order", "Your usual deposit filled in, with the balance due when the order is ready", "Customer measurements", `${FASHION.replies.length} quick replies and 6 WhatsApp messages, as drafts`, "A draft agent that follows your orders"].map((t) => <li key={t} className="border-l-2 border-ember pl-3">{t}</li>)}</ul>}
    {manage ? <PackForm s={pack ?? FASHION} added={Boolean(pack)} /> : !pack && <p className="mt-6 text-muted">A manager can add this pack.</p>}
    {pack && <><section className="mt-12 max-w-2xl"><h2 className="text-lg font-semibold">Get ready to sell</h2><ul className="mt-2 divide-y divide-line">{todo.map(([t, done, href, why]) => <li key={t}><Link href={href} className="grid min-h-14 grid-cols-[1fr_auto] items-center gap-4 py-3 hover:bg-elevated/50 sm:px-2"><span className="min-w-0"><span className="block font-medium">{t}</span><span className="block text-sm text-muted">{why}</span></span><span className={`text-sm ${done ? "text-ok" : "text-muted"}`}>{done ? "Done" : "To do"}</span></Link></li>)}</ul></section>
      {manage && <section className="mt-12 max-w-2xl"><h2 className="text-lg font-semibold">Examples</h2><p className="mt-1 text-sm text-muted">Three orders at different points, to see how it works. They are marked Example, use no stock, and never count in your figures.</p><Samples n={s.samples} /></section>}</>}
  </>;
}
