"use client";
import { useState } from "react";
import { Button } from "@/components/ui";
import { ErrorText, useReady } from "@/components/client";
import { PARTNERS, sheet, type Partner } from "@/network/rules";
import { date, useNetwork } from "./op";

/** Torch is connected to none of them. Whatever is written here stays on this page. */
export function Helpers({ had }: { had: { partner: Partner; state: "taken" | "declined"; at: string }[] }) {
  const ready = useReady(), [open, setOpen] = useState<Partner | null>(null);
  return <div inert={!ready}><h2 className="text-xl font-semibold">Help elsewhere</h2><p className="mt-1 text-muted">Torch is not connected to any of these and earns nothing from them. You can prepare a text to take there yourself, or do it without them.</p>
    <ul className="mt-5 divide-y divide-line border-y border-line">{(Object.keys(PARTNERS) as Partner[]).map((k) => { const p = PARTNERS[k], h = had.find((x) => x.partner === k); return <li key={k} className="py-5"><section aria-label={p.name}><h3 className="text-lg font-semibold">{p.name}</h3><p className="text-muted">{p.does}</p>{h?.state === "taken" && <p className="mt-1 text-sm">You went there on {date(h.at)}. {p.name} has not confirmed anything to Torch.</p>}
      <p className="mt-3 text-sm font-medium">Without {p.name}</p><ul className="ml-5 list-disc text-sm">{p.manual.map((m) => <li key={m}>{m}</li>)}</ul>{open === k ? <One k={k} close={() => setOpen(null)} /> : <Button size="sm" className="mt-3" onClick={() => setOpen(k)}>Prepare a text</Button>}</section></li>; })}</ul></div>;
}
function One({ k, close }: { k: Partner; close: () => void }) {
  const c = useNetwork(), p = PARTNERS[k], [need, setNeed] = useState(""), [copied, setCopied] = useState<boolean | null>(null), end = async (state: "taken" | "declined") => { if (await c.op("handoff", { partner: k, state })) close(); };
  return <div className="mt-4 grid gap-4 border-l-2 border-ember pl-4"><dl className="grid gap-2 text-sm">{[["For", p.name], ["Why", p.does], ["What goes along", p.fields], ["What Torch earns", "Nothing"]].map(([a, b]) => <div key={a}><dt className="text-muted">{a}</dt><dd>{b}</dd></div>)}</dl>
    <label><span className="label">{p.ask}</span><textarea className="input" rows={4} maxLength={2000} value={need} onChange={(e) => { setNeed(e.target.value); setCopied(null); }} /></label>{need.trim() && <pre className="whitespace-pre-wrap rounded-[12px] bg-elevated p-4 font-sans text-sm [overflow-wrap:anywhere]">{sheet(k, need)}</pre>}
    <div className="flex flex-wrap gap-2"><Button size="sm" disabled={!need.trim()} onClick={() => void navigator.clipboard.writeText(sheet(k, need)).then(() => setCopied(true), () => setCopied(false))}>{copied ? "Copied" : "Copy the text"}</Button><Button size="sm" variant="secondary" disabled={c.busy} onClick={() => void end("taken")}>I took it there</Button><Button size="sm" variant="ghost" disabled={c.busy} onClick={() => void end("declined")}>No, thank you</Button></div>{copied === false && <p role="alert" className="text-sm">Your browser did not allow copying. Select the text above.</p>}<p className="text-sm text-muted">Torch keeps only that you chose this, never the text.</p><ErrorText error={c.error} /></div>;
}
