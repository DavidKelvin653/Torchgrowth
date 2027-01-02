"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button, Card } from "@/components/ui";
import { Form, ErrorText, useAction, useApi } from "@/components/client";

const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

export function CampaignForm({ tz, connections, products, start }: { /** From a template. */ start?: { name: string; goal: string; weekdays: number[]; time: string; days: number | null }; tz: string; connections: { id: string; name: string }[]; products: { id: string; name: string }[] }) {
  const api = useApi();
  const router = useRouter();
  const { run, busy, error } = useAction();
  const today = new Date().toISOString().slice(0, 10);
  const [f, setF] = useState({ name: start?.name ?? "", goal: start?.goal ?? "", connectionId: connections[0]?.id ?? "", productIds: products.map((p) => p.id), weekdays: start?.weekdays ?? [1, 2, 3, 4, 5, 6, 7], localTime: start?.time ?? "09:00", timezone: tz, startsOn: today, endsOn: start?.days ? new Date(Date.parse(today) + (start.days - 1) * 864e5).toISOString().slice(0, 10) : "", approvalMode: "MANUAL", image: true });
  const toggle = <T,>(arr: T[], v: T) => (arr.includes(v) ? arr.filter((x) => x !== v) : [...arr, v]);
  if (!connections.length || !products.length) return <Card><p>You need at least one connected account and one product first.</p></Card>;
  return (
    <Card className="max-w-3xl">
      <Form className="grid gap-4 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); run(async () => {
        const r = await api<{ id: string }>("/api/campaigns", { body: { name: f.name, goal: f.goal, connectionId: f.connectionId, productIds: f.productIds, weekdays: f.weekdays, localTime: f.localTime, timezone: f.timezone, startsOn: f.startsOn, endsOn: f.endsOn || null, approvalMode: f.approvalMode, contentTypes: f.image ? ["text", "image"] : ["text"], maxDailyPosts: 1 } });
        router.push(`/campaigns/${r.id}`);
      }, { refresh: false }); }}>
        <div className="sm:col-span-2"><label className="label" htmlFor="cn">Name</label><input id="cn" className="input" required maxLength={120} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></div>
        <div className="sm:col-span-2"><label className="label" htmlFor="cg">Goal (for your reference)</label><input id="cg" className="input" maxLength={300} value={f.goal} onChange={(e) => setF({ ...f, goal: e.target.value })} placeholder="Make our new menu known" /></div>
        <div className="sm:col-span-2"><label className="label" htmlFor="ca">Publish to account</label><select id="ca" className="input" value={f.connectionId} onChange={(e) => setF({ ...f, connectionId: e.target.value })}>{connections.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></div>
        <fieldset className="sm:col-span-2"><legend className="label">Products to rotate</legend>
          <div className="flex flex-wrap gap-2">{products.map((p) => <label key={p.id} className="flex min-h-11 items-center gap-2 rounded-[10px] border border-line px-3 text-sm"><input type="checkbox" className="size-5 accent-[#FF6A27]" checked={f.productIds.includes(p.id)} onChange={() => setF({ ...f, productIds: toggle(f.productIds, p.id) })} />{p.name}</label>)}</div></fieldset>
        <fieldset className="sm:col-span-2"><legend className="label">Days</legend>
          <div className="flex flex-wrap gap-2">{DAYS.map((d, i) => <label key={d} className={`grid min-h-11 min-w-12 cursor-pointer place-items-center rounded-[10px] border px-2 text-sm font-semibold ${f.weekdays.includes(i + 1) ? "border-ember bg-ember/15 text-ember" : "border-line text-muted"}`}><input type="checkbox" className="sr-only" checked={f.weekdays.includes(i + 1)} onChange={() => setF({ ...f, weekdays: toggle(f.weekdays, i + 1).sort() })} />{d}</label>)}</div></fieldset>
        <div><label className="label" htmlFor="ct">Time</label><input id="ct" type="time" className="input" required value={f.localTime} onChange={(e) => setF({ ...f, localTime: e.target.value })} /></div>
        <div><label className="label" htmlFor="tz">Timezone (IANA)</label><input id="tz" className="input" required value={f.timezone} onChange={(e) => setF({ ...f, timezone: e.target.value })} /></div>
        <div><label className="label" htmlFor="cs">Start date</label><input id="cs" type="date" className="input" required value={f.startsOn} onChange={(e) => setF({ ...f, startsOn: e.target.value })} /></div>
        <div><label className="label" htmlFor="ce">End date (blank = ongoing)</label><input id="ce" type="date" className="input" value={f.endsOn} onChange={(e) => setF({ ...f, endsOn: e.target.value })} /></div>
        <fieldset className="sm:col-span-2"><legend className="label">Approval</legend>
          <label className="flex items-start gap-2 text-sm"><input type="radio" name="am" className="mt-0.5 size-5 accent-[#FF6A27]" checked={f.approvalMode === "MANUAL"} onChange={() => setF({ ...f, approvalMode: "MANUAL" })} /><span><b>Approve each post</b> (recommended). Content is prepared about 36h ahead; unapproved slots are skipped, never posted.</span></label>
          <p className="mt-2 text-sm text-muted">Want posts to publish without approving each one? After you authorize the campaign, open it and set up <b>autonomous publishing</b> with your own limits (accounts, categories, volume, time window, end date).</p></fieldset>
        <label className="flex items-center gap-2 text-sm sm:col-span-2"><input type="checkbox" className="size-5 accent-[#FF6A27]" checked={f.image} onChange={(e) => setF({ ...f, image: e.target.checked })} /> Attach a branded template graphic to each post</label>
        <div className="sm:col-span-2"><Button variant="primary" disabled={busy || !f.productIds.length || !f.weekdays.length}>Save draft campaign</Button><ErrorText error={error} /></div>
      </Form>
    </Card>
  );
}
