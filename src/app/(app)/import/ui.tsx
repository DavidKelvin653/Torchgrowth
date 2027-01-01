"use client";
import { useState, useSyncExternalStore } from "react";
import { X } from "lucide-react";
import { Button } from "@/components/ui";
import { ErrorText, Form } from "@/components/client";
import { MAX_ROWS, phoneOf, readFile, readItems, readPeople } from "@/lib/intake";
import { monthDayText } from "@/lib/month-day";
import { plain, toMinor } from "@/lib/minor";
import { useOrders } from "../orders/ui";

const L = "label !mb-0", txt = (n: number | null) => (n === null ? "" : plain(n).replace(/\.00$/, "")), many = (n: number, one: string, more: string) => `${n} ${n === 1 ? one : more}`;
/** Paste or choose a file. It is read on this device; only the checked rows are sent. */
export function Source({ label, hint, accept, onText, setError, children }: { label: string; hint: string; accept: string; onText: (t: string) => void; setError: (e: string | null) => void; children?: React.ReactNode }) {
  const [text, setText] = useState("");
  return <Form className="grid gap-3" onSubmit={(e) => { e.preventDefault(); onText(text); }}>
    <label className={L}>{label}<textarea rows={6} className="input mt-1.5" placeholder={hint} value={text} onChange={(e) => setText(e.target.value)} /></label>
    <div className="flex flex-wrap items-center gap-2"><Button variant="primary" disabled={!text.trim()}>Read my list</Button>{children}
      <label className="inline-flex min-h-11 cursor-pointer items-center rounded-xl border border-line px-4 text-sm font-medium focus-within:outline-2 focus-within:outline-ember">Choose a file<input type="file" className="sr-only" accept={accept} onChange={async (e) => { const f = e.target.files?.[0]; e.target.value = ""; if (!f) return; setError(null); try { onText(await readFile(f)); } catch (x) { setError((x as Error).message); } }} /></label></div></Form>;
}

type Row = { name: string; option: string; price: string; quantity: string; line: string; check: string | null };
export function ItemsImport({ currency, stock }: { currency: string; stock: boolean }) {
  const { op, busy, error, setError } = useOrders("/api/setup"), [rows, setRows] = useState<Row[] | null>(null), [done, setDone] = useState<string[] | null>(null), [more, setMore] = useState(false);
  const full = more || Boolean(rows?.some((r) => r.option || r.quantity));
  const read = (t: string) => { const l = readItems(t); setDone(null); if (!l.length) return setError("No items found. Write one item on each line, for example: Ankara gown 45,000"); setError(null); setRows(l.map((i) => ({ name: i.name, option: i.option, price: txt(i.price), quantity: i.quantity === null ? "" : String(i.quantity), line: i.line, check: i.check }))); };
  const set = (n: number, x: Partial<Row>) => setRows((r) => r!.map((v, k) => (k === n ? { ...v, ...x } : v))), good = (r: Row) => Boolean(r.name.trim()) && (toMinor(r.price) ?? 0) > 0 && /^\d{0,6}$/.test(r.quantity.trim()), ready = rows?.filter(good) ?? [], left = (rows?.length ?? 0) - ready.length;
  const save = async () => {
    const batch = ready.slice(0, 300), r = await op("items", { list: { currency, items: batch.map((x) => ({ name: x.name.trim(), option: x.option.trim(), price: toMinor(x.price)!, quantity: x.quantity.trim() ? Number(x.quantity) : null })) } });
    if (r) { const rest = rows!.filter((x) => !batch.includes(x)); setRows(rest.length ? rest : null); setDone([`${many(r.added as number, "item", "items")} added.`, ...(r.skipped as string[])]); }
  };
  return <div className="grid gap-4">{done && <div role="status" className="border-l-2 border-ember pl-3 text-sm">{done.map((d) => <p key={d}>{d}</p>)}</div>}
    {!rows ? <Source label="Paste your price list" hint={"Ankara gown 45,000\nSenator wear 60k\nAso ebi blouse ₦28,000"} accept=".csv,.txt,.tsv,.xlsx" onText={read} setError={setError} /> : <>
      <p className="text-sm text-muted">Check what Torch read{left > 0 && `. ${many(left, "line needs", "lines need")} you`}.</p>
      <ul className="grid gap-3">{rows.map((r, n) => <li key={n} className={`grid gap-2 border-b border-line pb-3 ${full ? "grid-cols-[1fr_7rem] sm:grid-cols-[1fr_9rem_8rem_6rem_auto]" : "grid-cols-[1fr_6.5rem_auto]"}`}>
        <input aria-label={`Item ${n + 1}`} maxLength={160} className={`input ${full ? "col-span-2 sm:col-span-1" : ""}`} value={r.name} onChange={(e) => set(n, { name: e.target.value })} />
        {full && <input aria-label={`Size or colour of item ${n + 1}`} placeholder="Size, colour" maxLength={80} className="input" value={r.option} onChange={(e) => set(n, { option: e.target.value })} />}
        <input aria-label={`Price of item ${n + 1}`} inputMode="decimal" placeholder="Price" className="input" value={r.price} onChange={(e) => set(n, { price: e.target.value })} />
        {full && <input aria-label={`How many of item ${n + 1}`} inputMode="numeric" placeholder="How many" className="input" value={r.quantity} onChange={(e) => set(n, { quantity: e.target.value })} />}
        <Button type="button" variant="ghost" className={full ? "" : "px-2"} aria-label={`Remove item ${n + 1}`} onClick={() => setRows(rows.length > 1 ? rows.filter((_, k) => k !== n) : null)}>{full ? "Remove" : <X size={18} aria-hidden />}</Button>
        {r.check && !good(r) && <p className="col-span-full break-words text-sm text-warn">{r.check}. You wrote: {r.line}</p>}</li>)}</ul>
      {stock && !full && <div><Button type="button" size="sm" onClick={() => setMore(true)}>Add sizes, colours or how many you have</Button></div>}
      {full && <p className="text-sm text-muted">Leave &ldquo;How many&rdquo; empty for things you make to order.</p>}
      <div className="flex flex-wrap gap-2"><Button variant="primary" disabled={busy || !ready.length} onClick={() => void save()}>Save {many(Math.min(ready.length, 300), "item", "items")}</Button><Button disabled={busy} onClick={() => { setRows(null); setError(null); }}>Start again</Button></div></>}
    <ErrorText error={error} /></div>;
}

type Picker = { select: (p: string[], o: { multiple: boolean }) => Promise<{ name?: string[]; tel?: string[] }[]> };
const picker = () => (navigator as unknown as { contacts?: Picker }).contacts, never = () => () => {};
type P = { name: string; phone: string; email: string | null; birthday: string | null; line: string; check: string | null };
export function PeopleImport({ currency }: { currency: string }) {
  const { op, busy, error, setError } = useOrders("/api/setup"), [rows, setRows] = useState<P[] | null>(null), [done, setDone] = useState<string | null>(null), canPick = useSyncExternalStore(never, () => Boolean(picker()?.select), () => false);
  const show = (l: ReturnType<typeof readPeople>) => { setDone(null); if (!l.length) return setError("No customers found. Write one on each line, for example: Kemi 0803 000 0000"); setError(null); setRows(l.map((p) => ({ name: p.name, phone: p.phone ?? "", email: p.email, birthday: p.birthday ?? null, line: p.line, check: p.check }))); };
  const good = (p: P) => (p.phone.trim() ? phoneOf(p.phone, currency) !== null : Boolean(p.email)), ready = rows?.filter(good) ?? [], left = (rows?.length ?? 0) - ready.length;
  const save = async () => {
    const batch = ready.slice(0, 500), r = await op("people", { list: { people: batch.map((p) => ({ name: p.name.trim() || null, phone: p.phone.trim() ? phoneOf(p.phone, currency) : null, email: p.email, ...(p.birthday ? { birthday: p.birthday } : {}) })) } });
    if (r) { const rest = rows!.filter((x) => !batch.includes(x)); setRows(rest.length ? rest : null); setDone(`${many(r.added as number, "customer", "customers")} added.${r.already ? ` ${r.already} were already in Torch.` : ""}${r.birthdays ? ` ${many(r.birthdays as number, "birthday", "birthdays")} filled in.` : ""}`); }
  };
  const pick = async () => { try { const l = await picker()!.select(["name", "tel"], { multiple: true }); if (l.length) show(readPeople(l.slice(0, MAX_ROWS).map((c) => `${(c.name?.[0] ?? "").replace(/[\d\r\n]/g, " ")}\t${c.tel?.[0] ?? ""}`).join("\n"), currency)); } catch { setError("Your phone did not share the contacts. You can paste them instead."); } };
  return <div className="grid gap-4">{done && <p role="status" className="border-l-2 border-ember pl-3 text-sm">{done}</p>}
    {!rows ? <Source label="Paste names and phone numbers" hint={"Kemi Ojo 0803 000 0000\nTunde Bello 0805 000 0000"} accept=".csv,.txt,.tsv,.xlsx,.vcf" onText={(t) => show(readPeople(t, currency))} setError={setError}>{canPick && <Button type="button" onClick={() => void pick()}>Choose from my phone</Button>}</Source> : <>
      <p className="text-sm text-muted">Remove anyone who is not a customer{left > 0 && `. ${many(left, "person needs", "people need")} a full phone number`}.</p>
      <ul className="grid gap-3">{rows.map((p, n) => <li key={n} className="grid grid-cols-[1fr_auto] gap-2 border-b border-line pb-3 sm:grid-cols-[1fr_1fr_auto]"><input aria-label={`Name ${n + 1}`} maxLength={120} className="input" value={p.name} onChange={(e) => setRows(rows.map((x, k) => (k === n ? { ...x, name: e.target.value } : x)))} /><input aria-label={`Phone ${n + 1}`} type="tel" className="input col-start-1 sm:col-start-auto" value={p.phone} onChange={(e) => setRows(rows.map((x, k) => (k === n ? { ...x, phone: e.target.value } : x)))} /><Button type="button" size="sm" aria-label={`Remove ${p.name || `person ${n + 1}`}`} onClick={() => setRows(rows.length > 1 ? rows.filter((_, k) => k !== n) : null)}>Remove</Button>{p.email && <span className="col-span-full break-all text-sm text-muted">{p.email}</span>}{p.birthday && <span className="col-span-full text-sm text-muted">Birthday: {monthDayText(p.birthday)}</span>}{!good(p) && <p className="col-span-full break-words text-sm text-warn">{p.check ?? "The phone number is not complete"}. You wrote: {p.line}</p>}</li>)}</ul>
      <div className="flex flex-wrap gap-2"><Button variant="primary" disabled={busy || !ready.length} onClick={() => void save()}>Save {many(Math.min(ready.length, 500), "customer", "customers")}</Button><Button disabled={busy} onClick={() => { setRows(null); setError(null); }}>Start again</Button></div></>}
    <ErrorText error={error} /></div>;
}
