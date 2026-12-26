import Link from "next/link";
import { requireWs } from "@/lib/page";
import { atLeast } from "@/lib/roles";
import { AppError } from "@/lib/errors";
import { listCustom } from "@/agents/custom";
import { PACKS, packConfig } from "@/agents/packs";
import { NEW_AGENT } from "@/workflows/service";
import { fit, listInstalls, listTemplates, myTemplates, openTemplate, prepare, REASONS, CATEGORIES, reviewList, Source, updateOf, type Permissions } from "@/market/service";
import { readPackage, REMOVED_LABEL, type PackageT } from "@/market/package";
import { Badge, Button, Empty, PageHeader } from "@/components/ui";
import { Packs } from "../builder/packs";
import { Outline } from "../workflows/outline";
import { AddTemplate, Block, Decide, Download, Report, ShareForm, TakeUpdate, Withdraw } from "./forms";

export const metadata = { title: "Ready-made agents" };
const ID = /^[0-9a-f-]{36}$/;
const Back = () => <Link href="/templates" className="text-sm font-medium text-ember">All ready-made agents</Link>;
const H = ({ children }: { children: React.ReactNode }) => <h2 className="text-xl font-semibold">{children}</h2>;

function May({ p }: { p: Permissions }) {
  const rows: [string, string[]][] = [["Looks up", p.reads], ["Prepares", p.prepares], ["Asks you before each", p.asks]];
  return <section className="mt-6"><H>What it may do</H>{rows.some(([, l]) => l.length) ? <dl className="mt-1 grid gap-1">{rows.map(([k, l]) => l.length > 0 && <div key={k}><dt className="inline font-medium">{k}: </dt><dd className="inline text-muted">{l.join(", ")}</dd></div>)}</dl> : <p className="text-muted">It uses no tools. It only answers and writes.</p>}
    <p className="mt-2 text-sm text-muted">It cannot publish, spend money or change its own limits. It sees none of your data before you add it, and its author sees nothing of yours.</p></section>;
}
/** All of it, as text. Nothing is hidden from whoever shares, reviews or adds it. */
function Whole({ p, open }: { p: PackageT; open?: boolean }) {
  const names = { [NEW_AGENT]: p.agent?.name ?? "" };
  return <>{p.agent && <details className="mt-4" open={open}><summary className="cursor-pointer py-2 font-medium">Its instructions</summary><p>{p.agent.config.role}</p><p className="mt-2 whitespace-pre-wrap break-words text-muted">{p.agent.config.instructions}</p>{p.agent.config.objectives.length > 0 && <p className="mt-2 text-muted">Goals: {p.agent.config.objectives.join("; ")}</p>}{p.agent.config.measures.length > 0 && <p className="mt-2 text-muted">Success: {p.agent.config.measures.join("; ")}</p>}{p.agent.config.keywords.length > 0 && <p className="mt-2 text-muted">Words it listens for: {p.agent.config.keywords.join(", ")}</p>}</details>}
    {p.workflows.map((w) => <details key={w.name} className="mt-2" open={open}><summary className="cursor-pointer py-2 font-medium">Workflow: {w.name}</summary>{w.definition.goal && <p className="text-muted">{w.definition.goal}</p>}<Outline d={w.definition} names={names} /></details>)}
    {p.tests.length > 0 && <details className="mt-2"><summary className="cursor-pointer py-2 font-medium">{p.tests.length === 1 ? "One test" : `${p.tests.length} tests`}</summary><ul className="divide-y divide-line text-sm">{p.tests.map((t) => <li key={t.name} className="py-2"><b className="font-medium">{t.name}</b><p className="text-muted">{t.message}</p>{t.checks.rule && <p className="text-muted">Good when: {t.checks.rule}</p>}</li>)}</ul></details>}
    {p.services.length > 0 && <p className="mt-3">It worked with: {p.services.map((s) => `${s.title} (${s.about.replace(/\.$/, "")})`).join("; ")}.</p>}</>;
}
const Look = ({ l }: { l: string[] }) => l.length > 0 && <div className="mt-4 text-warn"><p className="font-medium">Look at this twice</p><ul className="list-disc pl-5">{l.map((x) => <li key={x}>{x}</li>)}</ul></div>;
const LeftOut = ({ l }: { l: { name: string; why: string }[] }) => l.length > 0 && <div className="mt-4"><p className="font-medium">Left out</p><ul className="list-disc pl-5 text-muted">{l.map((x) => <li key={x.name}>{x.name}: {x.why}</li>)}</ul></div>;

async function SharePage({ ws, source, boss, brand }: { ws: string; source: string; boss: boolean; brand: string }) {
  const p = await prepare(ws, source).catch((e) => { if (e instanceof AppError) return e.message; throw e; });
  if (typeof p === "string") return <><PageHeader title="Share" action={<Back />} /><Empty title="This cannot be shared yet">{p}</Empty></>;
  const had = (await myTemplates(ws)).find((t) => t.source === source);
  if (had?.status === "blocked") return <><PageHeader title="Share" action={<Back />} /><Empty title="This template was blocked">{had.blocked_why}</Empty></>;
  const start = had ? { title: had.title, summary: had.summary, author: had.author, category: had.category } : { title: p.name, summary: p.pkg.agent?.config.role ?? p.pkg.workflows[0]!.definition.goal, author: brand, category: "other" };
  return <><PageHeader title={`Share ${p.name}`} subtitle="Others get a copy. It holds no customers, documents, keys or results of yours." action={<Back />} /><div className="max-w-3xl">
    {p.removed.length > 0 && <section><H>Taken out for you</H><ul className="mt-1 divide-y divide-line">{p.removed.map((r) => <li key={r.kind + r.was} className="py-2"><b className="font-medium">{REMOVED_LABEL[r.kind]}: </b><span className="break-words text-muted">{r.kind === "key" ? "removed" : r.was}</span></li>)}</ul></section>}
    <LeftOut l={p.leftOut} /><section className="mt-6"><H>This is what others get</H><Whole p={p.pkg} open /></section><Look l={p.look} />
    <ShareForm source={source} fingerprint={p.fingerprint} start={start} categories={CATEGORIES} boss={boss} again={Boolean(had)} /><div className="mt-4"><Download doc={p.pkg} name={p.pkg.agent?.handle ?? "workflow"} /></div></div></>;
}
async function OnePage({ ws, id, manage }: { ws: string; id: string; manage: boolean }) {
  const t = await openTemplate(ws, id).catch((e) => { if (e instanceof AppError) return e.code === "NEWER_FORMAT" ? e.message : null; throw e; });
  if (!t || typeof t === "string") return <><PageHeader title="Ready-made agent" action={<Back />} /><Empty title="This one is not available">{t ?? "Its author took it back, or it was blocked."}</Empty></>;
  const nothing = !t.plan.agent && !t.plan.workflows.length;
  return <><PageHeader title={t.title} subtitle={`By ${t.author}. ${CATEGORIES[t.category]}. Version ${t.version}. Free.`} action={<Back />} /><div className="max-w-3xl"><p className="text-lg">{t.summary}</p>
    <May p={t.permissions} /><Look l={t.look} /><LeftOut l={t.leftOut} />{t.permissions.missing.length > 0 && <p className="mt-4 text-muted">This Torch does not have {t.permissions.missing.length === 1 ? "one tool" : `${t.permissions.missing.length} tools`} that it was made with. They are left out.</p>}
    {t.plan.needs.length > 0 && <section className="mt-6"><H>You will need</H><ul className="divide-y divide-line">{t.plan.needs.map((n) => <li key={n.what} className="py-2"><b className="font-medium">{n.what}</b><span className="text-muted"> {n.why}.</span></li>)}</ul></section>}
    <Whole p={t.package} />
    {t.mine ? <p className="mt-6 text-muted">This is yours. Others see it like this.</p> : t.have ? <p className="mt-6">You already added it. <Link href="/templates?v=mine" className="text-ember">See what you have</Link></p> : nothing ? <p className="mt-6 text-warn">Nothing in it works on this Torch, so it cannot be added.</p> : manage ? <AddTemplate id={t.id} fingerprint={t.fingerprint} asks={t.permissions.asks.length > 0} /> : <p className="mt-6 text-muted">A manager can add it.</p>}
    {!t.mine && manage && <Report id={t.id} reasons={REASONS} />}</div></>;
}
async function UpdatePage({ ws, id, manage }: { ws: string; id: string; manage: boolean }) {
  const u = await updateOf(ws, id).catch((e) => { if (e instanceof AppError) return null; throw e; });
  if (!u) return <><PageHeader title="New version" action={<Back />} /><Empty title="There is no new version">You have the newest one, or its author took it back.</Empty></>;
  return <><PageHeader title={`New version of ${u.title}`} subtitle={u.changes || `Version ${u.to}. You have version ${u.from}.`} action={<Back />} /><div className="max-w-3xl">
    {u.ownEdits && <p className="text-warn">You changed its instructions yourself. The new version replaces your text. You find your version under Version history.</p>}<Look l={u.look} />
    {u.text.map((t) => <section key={t.what} className="mt-6"><H>{t.what}</H><div className="mt-2 grid gap-4 md:grid-cols-2"><div><p className="text-sm font-medium">Now</p><p className="whitespace-pre-wrap break-words text-muted">{t.before || "Nothing"}</p></div><div><p className="text-sm font-medium">New</p><p className="whitespace-pre-wrap break-words">{t.after || "Nothing"}</p></div></div></section>)}
    {u.flows.length > 0 && <section className="mt-6"><H>Workflows</H><ul className="list-disc pl-5">{u.flows.map((f) => <li key={f.name}>{f.name}: {f.how === "new" ? "new" : "changed. It takes the place of the one you have"}</li>)}</ul></section>}
    {u.tests.length > 0 && <p className="mt-6">New tests: {u.tests.join(", ")}.</p>}{u.gone.length > 0 && <p className="mt-6">It no longer uses: {u.gone.join(", ")}.</p>}<LeftOut l={u.leftOut} />
    {manage ? <TakeUpdate id={u.id} fingerprint={u.fingerprint} tools={u.newTools} /> : <p className="mt-6 text-muted">A manager can use it.</p>}</div></>;
}

export default async function Templates({ searchParams }: { searchParams: Promise<{ t?: string; u?: string; share?: string; v?: string; q?: string }> }) {
  const { ws, user } = await requireWs(), sp = await searchParams, manage = atLeast(ws.role, "manager"), boss = user.role === "owner";
  if (sp.share && Source.safeParse(sp.share).success && manage) return <SharePage ws={ws.id} source={sp.share} boss={boss} brand={ws.name} />;
  if (sp.t && ID.test(sp.t)) return <OnePage ws={ws.id} id={sp.t} manage={manage} />;
  if (sp.u && ID.test(sp.u)) return <UpdatePage ws={ws.id} id={sp.u} manage={manage} />;
  if (sp.v === "review" && boss) {
    const { waiting, reports } = await reviewList(user);
    const seen = await Promise.all(waiting.map(async (w) => { try { const pkg = readPackage(w.package); return { w, pkg, f: await fit(ws.id, pkg, w.title, w.summary) }; } catch { return { w, pkg: null, f: null }; } }));
    return <><PageHeader title="Templates to look at" subtitle="Other businesses see a template only after you accepted it." action={<Back />} /><div className="max-w-3xl">
      {reports.length > 0 && <section className="mb-10"><H>Reported</H><ul className="divide-y divide-line">{reports.map((r) => <li key={r.id} className="py-4"><Link href={`/templates?t=${r.id}`} className="font-medium text-ember">{r.title}</Link><span className="text-muted"> by {r.author}</span><ul className="mt-1 list-disc pl-5">{r.reports.map((x, i) => <li key={i}>{REASONS[x.reason]}{x.details && `: ${x.details}`} <span className="text-muted">(version {x.version})</span></li>)}</ul>{r.status === "blocked" ? <p>Blocked.</p> : <Block id={r.id} />}</li>)}</ul></section>}
      <H>Waiting</H>{seen.length ? <ul className="divide-y divide-line">{seen.map(({ w, pkg, f }) => <li key={w.id} className="py-6"><h3 className="text-lg font-semibold">{w.title}</h3><p className="text-muted">By {w.author} ({w.brand}). {CATEGORIES[w.category]}. Version {w.version}.</p><p className="mt-2">{w.summary}</p>{w.changes && <p className="mt-2">New: {w.changes}</p>}
        {pkg && f ? <><May p={f.permissions} /><Look l={f.look} /><Whole p={pkg} open /></> : <p className="mt-2 text-warn">This one can no longer be read. Send it back.</p>}<Decide versionId={w.id} fingerprint={w.fingerprint} /></li>)}</ul> : <p className="mt-1 text-muted">Nothing waits for you.</p>}</div></>;
  }
  const [have, mine] = await Promise.all([listInstalls(ws.id), myTemplates(ws.id)]);
  if (sp.v === "mine") return <><PageHeader title="Added and shared" action={<Back />} /><div className="max-w-3xl space-y-10">
    <section><H>You added</H>{have.length ? <ul className="divide-y divide-line">{have.map((i) => <li key={i.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-3"><Link href={i.agent_id ? `/builder?a=${i.agent_id}` : `/workflows?w=${i.first}`} className="min-w-0 flex-1 font-medium text-ember">{i.title}</Link>{i.state === "blocked" ? <Badge tone="bad">Blocked by the owner of this Torch</Badge> : i.state === "live" && i.newest && i.newest > i.version ? <Link href={`/templates?u=${i.id}`} className="text-sm text-ember">See the new version</Link> : <span className="text-sm text-muted">Version {i.version}</span>}</li>)}</ul> : <p className="mt-1 text-muted">Nothing yet.</p>}</section>
    <section><H>You shared</H>{mine.length ? <ul className="divide-y divide-line">{mine.map((t) => <li key={t.id} className="py-3"><p className="flex flex-wrap items-center gap-2"><b className="min-w-0 flex-1 font-medium">{t.title}</b><Badge tone={t.status === "blocked" || t.state === "refused" ? "bad" : t.state === "waiting" ? "warn" : t.status === "live" ? "ok" : "muted"}>{t.status === "blocked" ? "Blocked" : t.state === "waiting" ? "Being looked at" : t.state === "refused" ? "Sent back" : t.status === "live" ? "Shared" : "Taken back"}</Badge></p>
      {(t.blocked_why || (t.state === "refused" && t.reason)) && <p className="mt-1 text-warn">{t.blocked_why ?? t.reason}</p>}<p className="mt-1 text-sm text-muted">{t.added === 1 ? "One business added it." : `${t.added} businesses added it.`}</p>{manage && t.status !== "blocked" && <p className="mt-2 flex flex-wrap items-center gap-3"><Link href={`/templates?share=${t.source}`} className="text-sm text-ember">Share a new version</Link>{t.status !== "withdrawn" && <Withdraw id={t.id} />}</p>}</li>)}</ul> : <p className="mt-1 text-muted">Nothing yet. Open one of your agents and choose &quot;Share it with other businesses&quot;.</p>}</section></div></>;
  const find = (sp.q ?? "").slice(0, 80), shared = (await listTemplates(ws.id, find)), agents = await listCustom(ws.id), fresh = have.filter((i) => i.state === "live" && i.newest && i.newest > i.version).length;
  const waits = boss ? await reviewList(user).then((r) => r.waiting.length + r.reports.length) : 0, packs = PACKS.filter((p) => !find || `${p.industry} ${p.name} ${p.role}`.toLowerCase().includes(find.toLowerCase()));
  return <><PageHeader title="Ready-made agents" subtitle="Add one, let Torch test it, then switch it on." action={<Link href="/templates?v=mine" className="text-sm font-medium text-ember">Added and shared</Link>} /><div className="max-w-3xl space-y-10">
    {waits > 0 && <p><Link href="/templates?v=review" className="text-ember">{waits === 1 ? "One template waits" : `${waits} templates wait`} for you to look at</Link></p>}
    {fresh > 0 && <p><Link href="/templates?v=mine" className="text-ember">{fresh === 1 ? "One agent has" : `${fresh} agents have`} a new version</Link></p>}
    <form role="search" className="flex gap-2"><input className="input" type="search" name="q" aria-label="Find an agent" placeholder="What should it do?" defaultValue={find} /><Button className="shrink-0">Find</Button></form>
    <section><H>From other businesses</H>{shared.length ? <ul className="divide-y divide-line">{shared.map((t) => <li key={t.id}><Link href={`/templates?t=${t.id}`} className="block py-3"><b className="font-medium">{t.title}</b><span className="block text-muted">{t.summary}</span><span className="block text-sm text-muted">By {t.author}{t.mine ? " (you)" : ""}. {CATEGORIES[t.category]}.{t.added > 0 ? ` Added by ${t.added === 1 ? "one business" : `${t.added} businesses`}.` : ""}</span></Link></li>)}</ul> : <p className="mt-1 text-muted">{find ? "Nothing found." : "Nobody has shared one yet. You can share an agent of yours from its page."}</p>}</section>
    <section><H>By Torch</H>{(!find || /partner|supplier/i.test(find)) && <p className="mt-2"><Link href="/partners" className="font-medium text-ember">Partnership Agent</Link><span className="block text-muted">Finds partners, checks their terms and prepares the first message.</span></p>}<Packs packs={packs.map((p) => ({ id: p.id, industry: p.industry, role: p.role, teach: p.teach, agent: { handle: p.handle, name: p.name, icon: p.icon, color: p.color, config: packConfig(p) }, have: agents.find((a) => a.handle === p.handle)?.id ?? null }))} /></section>
  </div></>;
}
