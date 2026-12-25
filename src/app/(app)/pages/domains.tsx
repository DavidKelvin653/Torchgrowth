"use client";
import { useState } from "react";
import { Copy } from "lucide-react";
import { Badge, Button } from "@/components/ui";
import { Form, ErrorText, useAction, useApi } from "@/components/client";

type D = { id: string; hostname: string; status: "pending" | "verified" | "active" | "lost"; primary: boolean; detail: string | null; record: { type: string; name: string; value: string }; checked: string | null; cert: { until: string; days: number } | null };
const S = { pending: { tone: "warn", label: "waiting for DNS" }, verified: { tone: "info", label: "almost there" }, active: { tone: "ok", label: "working" }, lost: { tone: "bad", label: "disconnected" } } as const;

export function Domains({ siteId, live, max, target, domains }: { siteId: string; live: boolean; max: number; target: string | null; domains: D[] }) {
  const api = useApi();
  const { run, busy, error } = useAction();
  const [host, setHost] = useState("");
  const op = (body: Record<string, unknown>) => run(() => api("/api/domains", { body }));
  return (
    <section className="mt-12"><h2 className="text-xl font-semibold">Your own domain</h2><p className="text-sm text-muted">Use an address you already own, such as www.yourbusiness.com. Torch does not sell domains.</p>
      {domains.length < max && <Form className="mt-3 flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); void run(async () => { await api("/api/domains", { body: { op: "add", siteId, hostname: host } }); setHost(""); }); }}><label className="label !mb-0 min-w-0 flex-1 basis-60 sm:max-w-sm">Domain<input className="input mt-1.5" required maxLength={300} autoCapitalize="none" spellCheck={false} placeholder="www.yourbusiness.com" value={host} onChange={(e) => setHost(e.target.value)} /></label><Button disabled={busy || host.trim().length < 4}>Add domain</Button></Form>}
      <ErrorText error={error} />
      {domains.length > 0 && <ul className="mt-5 divide-y divide-line border-y border-line">{domains.map((d) => (
        <li key={d.id} className="py-5"><div className="flex flex-wrap items-center gap-2"><b className="min-w-0 break-all font-medium">{d.hostname}</b><Badge tone={S[d.status].tone}>{S[d.status].label}</Badge>{d.primary && <Badge tone="muted">main address</Badge>}
          <span className="ml-auto flex flex-wrap gap-1">{d.status === "active" && !d.primary && <Button size="sm" disabled={busy} onClick={() => void op({ op: "primary", id: d.id })}>Make main address</Button>}<Button size="sm" disabled={busy} onClick={() => void op({ op: "check", id: d.id })}>{busy ? "Checking…" : "Check now"}</Button><Button size="sm" variant="ghost" disabled={busy} aria-label={`Remove ${d.hostname}`} onClick={() => { if (confirm(`Disconnect ${d.hostname}? It stops showing this website.`)) void op({ op: "remove", id: d.id }); }}>Remove</Button></span></div>
          {d.detail && <p className="mt-1 text-sm text-muted" role="status">{d.detail}{d.checked ? ` Checked ${d.checked}.` : ""}</p>}
          {(d.status === "active" || d.status === "verified") && <p className="mt-1 text-sm"><span className="text-muted">Secure connection: </span>{d.status === "active" ? (d.cert ? <span className={d.cert.days < 14 ? "text-warn" : ""}>working, certificate valid until {d.cert.until}{d.cert.days < 14 ? ". It should renew by itself; check your hosting provider if it does not." : ""}</span> : "working") : "not ready yet"}</p>}
          {d.status !== "active" && <ol className="mt-4 space-y-4 text-sm">
            <li><p className="font-medium">1. Prove the domain is yours</p><p className="text-muted">Add this record where you manage the domain (often where you bought it). Keep it there.</p>
              <dl className="mt-2 max-w-2xl divide-y divide-line rounded-[12px] border border-line">{[["Type", d.record.type], ["Name", d.record.name], ["Value", d.record.value]].map(([k, v]) => <div key={k} className="flex items-center gap-3 px-3 py-2"><dt className="w-14 shrink-0 text-muted">{k}</dt><dd className="min-w-0 flex-1 break-all font-mono text-xs">{v}</dd>{k !== "Type" && <button className="grid size-9 shrink-0 place-items-center text-muted hover:text-fg" aria-label={`Copy ${k!.toLowerCase()}`} title="Copy" onClick={() => void navigator.clipboard.writeText(v!)}><Copy size={15} /></button>}</div>)}</dl>
              <p className="mt-1.5 text-xs text-muted">Some providers add your domain to the name by themselves. If so, enter only the part before it.</p></li>
            <li><p className="font-medium">2. Point it at this server</p>{target ? <p className="text-muted">Add a CNAME record from <span className="break-all font-mono text-xs">{d.hostname}</span> to <span className="break-all font-mono text-xs">{target}</span>. For a domain without www, your provider may call this ALIAS or ANAME.</p> : <p className="text-muted">Add {d.hostname} as a custom domain where Torch is hosted (on Railway: the web service&apos;s Settings, under Networking). It shows you what to add at your domain provider and creates the certificate.</p>}</li></ol>}
        </li>))}</ul>}
      {domains.some((d) => d.status === "active") && !live && <p className="mt-3 text-sm text-warn">Publish the website so visitors see something at your domain.</p>}
    </section>
  );
}
