import Link from "next/link";
import { notFound } from "next/navigation";
import { requireWs } from "@/lib/page";
import { current, draftFor, noticeUrl, outdated } from "@/domain/privacy";
import { preview, rulesOf } from "@/domain/retention";
import { PageHeader, fmtDate } from "@/components/ui";
import { CleanUp, NoticeForm, TorchAbout } from "./ui";

export const metadata = { title: "Customer information" };
/** For the owner of the business. The owner of this installation also finds the notice of Torch itself here. */
export default async function CustomerInformation() {
  const { ws, user } = await requireWs(); if (ws.role !== "owner") notFound();
  const [rules, n, old, own] = await Promise.all([rulesOf(ws.id), current(ws.id), outdated(ws.id), user.role === "owner" ? current(null) : null]), counts = await preview(ws.id, rules), draft = n && !old ? n.body : await draftFor(ws.id, n?.contact ?? "");
  const S = "mt-10 border-t border-line pt-6", H = "text-lg font-semibold", D = (d: Date) => fmtDate(d, ws.timezone, false), link = "inline-flex min-h-11 items-center underline underline-offset-2";
  return <div className="max-w-3xl"><Link href="/settings" className={`${link} text-sm`}>Settings</Link><PageHeader title="Customer information" subtitle="What you keep about customers, for how long, and the page that tells them" />
    <section aria-label="Clean-up" className="mt-8"><h2 className={H}>Clean up by itself</h2><p className="mt-1 max-w-prose text-muted">Old chats you no longer need can only cause trouble if a phone is lost. Torch can remove them for you. Orders, invoices and payments always stay, and nobody with something open is touched.</p>
      {rules.on && <p className="mt-3">{rules.startsAt && rules.startsAt > new Date() ? `On. The first clean-up is on ${D(rules.startsAt)}. Until then nothing is removed.` : `On.${rules.lastRunAt ? ` Last clean-up on ${D(rules.lastRunAt)}. Removed so far: ${rules.removed.files} pictures and voice notes, ${rules.removed.chats} messages, ${rules.removed.people} people.` : ""}`}</p>}
      <CleanUp value={{ on: rules.on, files: rules.files, chats: rules.chats, people: rules.people }} counts={counts} /></section>
    <section aria-label="Privacy page" className={S}><h2 className={H}>Privacy page for your customers</h2>
      {n ? <p className="mt-1">Published on {D(n.published_at)}. Your invoices link to it. <a className={link} href={noticeUrl(ws.id)} target="_blank" rel="noreferrer">Open it</a></p> : <p className="mt-1 max-w-prose text-muted">Torch wrote a first text from what you really use. Read it, change what is not right, and publish it. Your invoices then link to it.</p>}
      {old && <p className="mt-3 border-l-4 border-warn pl-4">What you use or how long you keep things has changed since then. Torch wrote a new text below. Parts you had changed yourself must be added again.</p>}
      {/* New times mean a new text, so the form starts again with it. */}<NoticeForm key={`${n?.id ?? "new"}-${rules.on}-${rules.files}-${rules.chats}-${rules.people}`} path="/api/privacy" published={Boolean(n)} contact={n?.contact ?? ""} body={draft} open={!n || old} url={noticeUrl(ws.id)} /></section>
    <section aria-label="When a customer asks" className={S}><h2 className={H}>When a customer asks about their information</h2><ul className="mt-2 max-w-prose list-disc space-y-1 pl-5"><li>Open the customer. <b>Export this person&apos;s data</b> gives a copy to send them.</li><li><b>Erase contact</b> removes them, their chats and their files. Invoices stay, without their name.</li><li>Answer within 30 days, and make sure it is really them who asks.</li></ul><Link className={link} href="/crm">Open customers</Link></section>
    {user.role === "owner" && <section aria-label="Torch's own notice" className={S}><h2 className={H}>Privacy notice of Torch itself</h2><p className="mt-1 max-w-prose text-muted">For everyone who runs a business on this Torch. It is a legal text: a qualified adviser for Nigerian data protection has to read it before you publish it.</p>
      {own && <p className="mt-2">Published on {D(own.published_at)}, read by {own.read_by}. <a className={link} href="/privacy" target="_blank" rel="noreferrer">Open it</a></p>}
      <TorchAbout /><NoticeForm key={own?.id ?? "torch"} path="/api/system/privacy" published={Boolean(own)} contact={own?.contact ?? ""} body={own?.body ?? ""} open={false} adviser url="/privacy" /></section>}</div>;
}
