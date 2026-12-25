"use client";
import { useState } from "react";
import Link from "next/link";
import { Button } from "@/components/ui";
import { Form, ErrorText, useAction, useApi } from "@/components/client";

const ANGLES = ["book-feature", "educational-insight", "practical-tip", "product-benefit", "problem-solution", "factual-offer", "professional-cta"];

export function VariationsForm({ products, connections }: { products: { id: string; name: string }[]; connections: { id: string; name: string }[] }) {
  const api = useApi();
  const { run, busy, error } = useAction();
  const [productId, setProductId] = useState(products[0]!.id);
  const [connectionId, setConnectionId] = useState(connections[0]!.id);
  const [angles, setAngles] = useState<string[]>(["practical-tip", "product-benefit"]);
  const [done, setDone] = useState<string[] | null>(null);
  return (
    <Form className="space-y-3" onSubmit={(e) => { e.preventDefault(); run(async () => { const r = await api<{ postIds: string[] }>("/api/intelligence/variations", { body: { productId, connectionId, angles } }); setDone(r.postIds); }); }}>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="label">Product<select className="input" value={productId} onChange={(e) => setProductId(e.target.value)}>{products.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
        <label className="label">Account<select className="input" value={connectionId} onChange={(e) => setConnectionId(e.target.value)}>{connections.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
      </div>
      <fieldset><legend className="label">Angles to compare (2–3)</legend>
        <div className="flex flex-wrap gap-2">{ANGLES.map((a) => (
          <label key={a} className={`flex min-h-10 cursor-pointer items-center rounded-[10px] border px-3 text-sm ${angles.includes(a) ? "border-ember bg-ember/15 text-ember" : "border-line text-muted"}`}>
            <input type="checkbox" className="sr-only" checked={angles.includes(a)} onChange={() => setAngles((x) => (x.includes(a) ? x.filter((y) => y !== a) : x.length < 3 ? [...x, a] : x))} />{a}</label>
        ))}</div></fieldset>
      <Button variant="primary" disabled={busy || angles.length < 2}>Prepare variants</Button>
      {done && <p role="status" className="text-sm text-ok">{done.length} draft(s) ready: {done.map((id, i) => <Link key={id} className="ml-1 underline" href={`/posts/${id}`}>variant {String.fromCharCode(65 + i)}</Link>)}</p>}
      <ErrorText error={error} />
    </Form>
  );
}
