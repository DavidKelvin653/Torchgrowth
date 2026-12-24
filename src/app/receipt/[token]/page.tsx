import { notFound } from "next/navigation";
import { show } from "@/lib/minor";
import { publicReceipt } from "@/payments/payments";

export const dynamic = "force-dynamic";
export const metadata = { title: { absolute: "Receipt" }, robots: { index: false, follow: false }, referrer: "no-referrer" as const, manifest: null, other: { "torch-public": "1" } };

/** Reads the payment as it is now, so a saved picture of it can always be checked against this page. */
export default async function ReceiptPage({ params }: { params: Promise<{ token: string }> }) {
  const r = await publicReceipt((await params).token);
  if (!r) notFound();
  const gone = r.status === "void" || (Number(r.refunded) > 0 && r.refunded === r.amount), test = r.mode === "test";
  const line = r.status === "void" ? "Not valid: the business withdrew this record" : gone ? "Refunded" : r.source === "paystack" ? "Confirmed by Paystack" : `Recorded by ${r.brand}`;
  const how = { paystack: "Online, through Paystack", cash: "Cash", transfer: "Bank transfer", card_terminal: "Card machine" }[r.source as "cash"];
  return (
    <main className="min-h-dvh bg-[#f5f4f1] px-4 py-8 text-[#17181b] sm:py-14"><article className="mx-auto max-w-md rounded-2xl bg-[#fff] p-6 sm:p-9">
      {test && <p className="mb-6 rounded-lg bg-[#fdf0cf] px-3 py-2 text-sm">This is a test. No real money was paid.</p>}
      <p className="text-lg font-semibold">{r.brand}</p><h1 className="mt-6 text-3xl font-semibold tracking-tight tabular-nums">{show(r.amount, r.currency)}</h1>
      <p role="status" className={`mt-2 font-medium ${gone ? "text-[#a3271b]" : "text-[#1a7440]"}`}>{line}</p>
      <dl className="mt-6 grid gap-2">{[["Invoice", r.number], ["Paid by", how], ["Date", r.paid_at ? new Intl.DateTimeFormat("en-GB", { dateStyle: "long", timeStyle: "short", timeZone: r.timezone }).format(r.paid_at) : ""], ...(Number(r.refunded) > 0 && !gone ? [["Refunded", show(r.refunded, r.currency)]] : [])].map(([k, v]) => <div key={k} className="flex justify-between gap-4"><dt className="text-[#5b5e66]">{k}</dt><dd className="text-right">{v}</dd></div>)}</dl>
      {r.source !== "paystack" && !gone && <p className="mt-6 text-sm text-[#5b5e66]">The business entered this payment by hand. Paystack did not check it.</p>}
    </article></main>
  );
}
