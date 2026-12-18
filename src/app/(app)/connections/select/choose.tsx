"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui";
import { ErrorText, useAction, useApi } from "@/components/client";
import { PlatformMark, type PlatformId } from "../connect-flow";

type Option = { key: string; provider: string; sub: string; name: string; picture: string | null; kind: string | null; canPublish: boolean };
const GROUPS: { provider: string; title: string }[] = [{ provider: "facebook", title: "Facebook Pages" }, { provider: "instagram", title: "Instagram professional accounts" }];

export function ChooseAccounts({ choiceId, options, multi }: { choiceId: string; options: Option[]; multi: boolean }) {
  const api = useApi();
  const router = useRouter();
  const { run, busy, error } = useAction();
  const [sel, setSel] = useState<string[]>(options.length === 1 ? [options[0]!.key] : []);
  const submit = (keys: string[]) => run(async () => {
    const r = await api<{ connectionId: string; outcome: string }>("/api/connections/select", { body: { choiceId, keys } });
    router.push(`/connections?result=${r.outcome}&id=${r.connectionId}${keys.length > 1 ? `&n=${keys.length}` : ""}`);
  }, { refresh: false });
  const flip = (k: string) => setSel((s) => (s.includes(k) ? s.filter((x) => x !== k) : [...s, k]));
  const groups = [...GROUPS, ...[...new Set(options.map((o) => o.provider))].filter((p) => !GROUPS.some((g) => g.provider === p)).map((p) => ({ provider: p, title: "Accounts" }))];
  const row = (o: Option) => (
    <li key={o.key}>
      <label className="flex cursor-pointer items-center gap-3 rounded-[14px] border border-white/10 bg-white/[.03] p-3 has-[:checked]:border-ember has-[:checked]:bg-ember/10">
        {multi && <input type="checkbox" className="size-5 shrink-0 accent-[#FF6A27]" checked={sel.includes(o.key)} onChange={() => flip(o.key)} />}
        <span className="relative shrink-0">
          {o.picture ? <img src={o.picture} alt="" width={44} height={44} className="size-11 rounded-full object-cover" /> : <span className="grid size-11 place-items-center rounded-full bg-elevated text-sm font-bold">{o.name.replace(/^@/, "").slice(0, 1).toUpperCase()}</span>}
          {["facebook", "instagram"].includes(o.provider) && <span className="absolute -bottom-1 -right-1 rounded-[6px] bg-bg p-px"><PlatformMark id={o.provider as PlatformId} size={18} /></span>}
        </span>
        <span className="min-w-0 flex-1"><b className="block truncate">{o.name}</b>{(o.kind || !o.canPublish) && <span className="block truncate text-xs text-muted">{o.kind}{!o.canPublish ? `${o.kind ? " · " : ""}publishing permission not granted` : ""}</span>}</span>
        {!multi && <Button size="sm" variant="primary" disabled={busy} onClick={(e) => { e.preventDefault(); void submit([o.key]); }}>Connect</Button>}
      </label>
    </li>
  );
  return (
    <div>
      {groups.map((g) => { const items = options.filter((o) => o.provider === g.provider); return items.length ? (
        <section key={g.provider} className="mb-4">
          {multi && <h3 className="mb-2 text-sm font-semibold uppercase tracking-wider text-muted">{g.title}</h3>}
          <ul className="space-y-2">{items.map(row)}</ul>
        </section>) : null; })}
      {multi && <button type="button" disabled={busy || !sel.length} onClick={() => void submit(sel)}
        className="mt-2 flex min-h-[56px] w-full items-center justify-center rounded-[18px] bg-ember text-lg font-bold text-[#1a0a02] disabled:opacity-50">{busy ? "Connecting…" : sel.length ? `Connect ${sel.length} account${sel.length > 1 ? "s" : ""}` : "Select accounts to connect"}</button>}
      <ErrorText error={error} />
    </div>
  );
}
