"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Activity, Archive, Flag, Scale, Users, MessageCircle, ArrowUp, Check, Crown, ImagePlus, LoaderCircle, MessageSquare, Palette, PanelLeft, Paperclip, Plus, Send, ShieldCheck, Telescope, TrendingUp, X } from "lucide-react";
import { ApiError, ErrorText, useAction, useApi, useApp } from "@/components/client";
import { Badge, Button, cn } from "@/components/ui";
import { Markdown } from "./markdown";

type AgentKey = "commander" | "scout" | "creative" | "boost" | "tracker" | "publisher" | "guardian";
type Mode = "chat" | "team" | "debate" | "mission";
const MODES: { id: Mode; label: string; icon: typeof Flag; help: string; placeholder: string }[] = [
  { id: "chat", label: "Chat", icon: MessageCircle, help: "One agent (auto-selected or chosen)", placeholder: "Ask Torch… e.g. “How did my YouTube Shorts do this month?”" },
  { id: "team", label: "Team", icon: Users, help: "Several specialists work in parallel; Commander combines their findings", placeholder: "Ask the team… e.g. “Plan next week's content across Instagram and YouTube”" },
  { id: "debate", label: "Debate", icon: Scale, help: "Specialists propose competing strategies and critique each other; Commander gives a verdict", placeholder: "Pose a decision… e.g. “Should I boost my best Reel or post more Shorts?”" },
  { id: "mission", label: "Mission", icon: Flag, help: "A persistent objective that runs on the server", placeholder: "Describe the objective… e.g. “Grow my Instagram and YouTube audience for 30 days and increase book sales”" },
];
type Msg = { contributions: { agent: string; kind: string; content: string }[]; id: string; role: "user" | "assistant" | "system"; agent: string | null; content: string; status: string; error: string | null; attachments: { assetId: string; name: string; sentToModel: boolean }[];
  toolEvents: { tool: string; status: string; summary?: string; error?: string; approvalId?: string; link?: string }[]; routeReason: string | null; model: string | null; providerLabel: string | null; tokens: number | null; costUsd: number | null; createdAt: string };
export type ArenaData = {
  tz: string; toolLabels: Record<string, string>; models: { ref: string; label: string; tier: string }[]; workspaceName: string; aiReady: boolean; preferredProvider: string | null;
  conversations: { id: string; title: string; updatedAt: string; lastAgent: string | null; messages: number }[];
  current: { id: string; title: string; mode: string; agent: string | null; messages: Msg[] } | null;
  approvals: { id: string; tool: string; input: unknown; reason: string; status: string }[];
  pendingApprovals: number;
  missions: { active: number; paused: number };
  agents: { key: AgentKey; name: string; role: string; enabled: boolean; lastActive: string | null; calls24h: number; working: boolean }[];
  images: { id: string; name: string; width: number | null; height: number | null }[];
};

export const AGENT_STYLE: Record<AgentKey, { icon: typeof Crown; color: string; short: string; starter: string }> = {
  commander: { icon: Crown, color: "#FF6A27", short: "Commander", starter: "Plan how I should grow my audience over the next 30 days with what's connected today." },
  scout: { icon: Telescope, color: "#4FB3FF", short: "Scout", starter: "What trends and opportunities have the tracking bots found for me?" },
  creative: { icon: Palette, color: "#E879F9", short: "Creative", starter: "Write three hook options for a short video about my product." },
  boost: { icon: TrendingUp, color: "#34D399", short: "Boost", starter: "Which of my posts are worth promoting, and what budget would you test?" },
  tracker: { icon: Activity, color: "#FBBF24", short: "Tracker", starter: "How did my posts perform in the last 30 days?" },
  publisher: { icon: Send, color: "#A78BFA", short: "Publisher", starter: "Is everything ready for publishing? Check accounts and the worker." },
  guardian: { icon: ShieldCheck, color: "#94A3B8", short: "Guardian", starter: "Run a safety check: tokens, quotas, emergency stop and worker health." },
};

function AgentAvatar({ agent, size = 32, pulse = false }: { agent: string | null; size?: number; pulse?: boolean }) {
  const s = AGENT_STYLE[(agent ?? "commander") as AgentKey] ?? AGENT_STYLE.commander;
  const Icon = s.icon;
  return (
    <span className={cn("relative grid shrink-0 place-items-center rounded-full", pulse && "animate-pulse")} style={{ width: size, height: size, background: `${s.color}22`, color: s.color, boxShadow: `inset 0 0 0 1px ${s.color}55` }} aria-hidden>
      <Icon size={Math.round(size * 0.5)} />
    </span>
  );
}

const ago = (iso: string) => {
  const m = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  return m < 1 ? "just now" : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`;
};

export function Arena({ data }: { data: ArenaData }) {
  const router = useRouter();
  const api = useApi();
  const { csrf, workspaceId } = useApp();
  const [input, setInput] = useState("");
  const [mode, setMode] = useState<Mode>("chat");
  const [modelRef, setModelRef] = useState("");
  const [team, setTeam] = useState<AgentKey[]>([]);
  const [choice, setChoice] = useState<"auto" | AgentKey>(data.current?.mode === "direct" && data.current.agent ? (data.current.agent as AgentKey) : "auto");
  const [attach, setAttach] = useState<string[]>([]);
  const [picker, setPicker] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [pending, setPending] = useState<{ user: string; attachments: string[]; agent: string | null; reason: string | null; text: string; done?: boolean; baseCount: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const taRef = useRef<HTMLTextAreaElement>(null);
  const messages = data.current?.messages ?? [];

  useEffect(() => { endRef.current?.scrollIntoView({ block: "end" }); }, [messages.length, pending?.text]);
  // Replace the streamed bubble with the saved messages as soon as the refreshed conversation arrives.
  useEffect(() => {
    if (pending?.done && messages.length >= pending.baseCount + 2) setPending(null);
  }, [messages.length, pending]);
  useEffect(() => { setChoice(data.current?.mode === "direct" && data.current.agent ? (data.current.agent as AgentKey) : "auto"); }, [data.current?.id, data.current?.mode, data.current?.agent]);

  const busy = Boolean(pending);
  const send = async (text = input) => {
    const t = text.trim();
    if (!t || busy) return;
    setError(null);
    setPending({ user: t, attachments: attach, agent: mode === "chat" ? (choice === "auto" ? null : choice) : null, baseCount: messages.length, reason: mode === "team" ? "Team Arena: specialists are working in parallel…" : mode === "debate" ? "Debate Arena: proposals, then critiques…" : mode === "mission" ? "Creating a mission…" : null, text: "" });
    setInput("");
    const sentAttach = attach;
    setAttach([]);
    try {
      let id = data.current?.id;
      if (!id) id = (await api<{ id: string }>("/api/arena/conversations", { body: { agent: choice === "auto" ? null : choice } })).id;
      const headers: Record<string, string> = { "content-type": "application/json", "x-csrf-token": csrf };
      if (workspaceId) headers["x-workspace-id"] = workspaceId;
      const res = await fetch(`/api/arena/conversations/${id}/messages`, { method: "POST", headers, credentials: "same-origin", body: JSON.stringify({ text: t, agent: mode === "chat" ? choice : "auto", attachmentIds: sentAttach, mode, team: mode === "team" || mode === "debate" ? team : [], modelRef: modelRef || null }) });
      if (!res.ok || !res.body) {
        const j = await res.json().catch(() => ({}));
        throw new ApiError(j?.error?.code ?? `HTTP_${res.status}`, j?.error?.message ?? `Request failed (${res.status})`);
      }
      if ((res.headers.get("content-type") ?? "").includes("application/json")) {
        // Mission mode: created on the server; the plan arrives as the worker runs it.
        await res.json().catch(() => ({}));
        setMode("chat");
        if (id !== data.current?.id) router.replace(`/?c=${id}`);
        router.refresh();
        return;
      }
      const agent = res.headers.get("x-agent");
      const reason = decodeURIComponent(res.headers.get("x-route-reason") ?? "");
      setPending((p) => (p ? { ...p, agent, reason } : p));
      const reader = res.body.getReader();
      const dec = new TextDecoder();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        const chunk = dec.decode(value, { stream: true });
        setPending((p) => (p ? { ...p, text: p.text + chunk } : p));
      }
      if (id !== data.current?.id) router.replace(`/?c=${id}`);
      router.refresh();
    } catch (e) {
      setError((e as Error).message);
      router.refresh();
    } finally {
      // Keep the streamed text visible until the server copy arrives (effect above); fallback after 8 s.
      setPending((p) => (p ? { ...p, done: true } : p));
      setTimeout(() => setPending((p) => (p?.done ? null : p)), 8000);
    }
  };

  const newChat = () => { setPending(null); setError(null); setInput(""); router.push("/"); setTimeout(() => taRef.current?.focus(), 50); };

  return (
    <div className="-mx-1 grid gap-4 lg:grid-cols-[240px_minmax(0,1fr)] xl:grid-cols-[240px_minmax(0,1fr)_250px]">
      {/* Conversations */}
      <aside className={cn("min-w-0 lg:block", historyOpen ? "block" : "hidden")} aria-label="Conversations">
        <div className="rounded-[16px] border border-line bg-surface p-3 lg:sticky lg:top-20">
          <Button variant="primary" className="w-full" onClick={newChat}><Plus size={16} /> New conversation</Button>
          <p className="mt-4 px-1 text-[11px] font-semibold uppercase tracking-wider text-muted">History</p>
          {data.conversations.length ? (
            <ul className="mt-1 max-h-[60dvh] space-y-0.5 overflow-y-auto">{data.conversations.map((c) => (
              <li key={c.id}><ConversationLink c={c} active={c.id === data.current?.id} onOpen={() => setHistoryOpen(false)} /></li>
            ))}</ul>
          ) : <p className="px-1 py-2 text-sm text-muted">Your conversations with the agents are saved here.</p>}
        </div>
      </aside>

      {/* Conversation */}
      <section className="flex min-h-[calc(100dvh-170px)] min-w-0 flex-col" aria-label="Torch Arena conversation">
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <Button size="sm" className="lg:hidden" onClick={() => setHistoryOpen((v) => !v)} aria-expanded={historyOpen}><PanelLeft size={16} /> History</Button>
          <h1 className="min-w-0 flex-1 truncate text-lg font-extrabold">{data.current?.title ?? <>Torch <span className="text-ember">Arena</span></>}</h1>
          {data.current && <ArchiveButton id={data.current.id} />}
          {(data.missions.active > 0 || data.missions.paused > 0) && <Link href="/missions"><Badge tone={data.missions.paused ? "warn" : "ember"}>{data.missions.active ? `${data.missions.active} mission${data.missions.active > 1 ? "s" : ""} running` : ""}{data.missions.active && data.missions.paused ? " · " : ""}{data.missions.paused ? `${data.missions.paused} paused` : ""}</Badge></Link>}
          {data.pendingApprovals > 0 && <Link href="/approvals"><Badge tone="warn">{data.pendingApprovals} approval{data.pendingApprovals > 1 ? "s" : ""} waiting</Badge></Link>}
        </div>

        {!data.aiReady && (
          <div role="status" className="mb-3 rounded-[14px] border border-warn/40 bg-warn/10 p-3 text-sm">
            <b>No AI model connected yet.</b> The agents need a model you provide: your own API key or a free self-hosted Ollama server. <Link href="/ai" className="font-semibold text-ember underline">Set up the AI Engine</Link>. Dashboards, bots and publishing work without it.
          </div>
        )}

        <div className="flex-1 space-y-5 pb-4">
          {messages.length === 0 && !pending ? <Welcome name={data.workspaceName} agents={data.agents} onPick={(k) => { setChoice(k); setInput(AGENT_STYLE[k].starter); taRef.current?.focus(); }} /> : null}
          {messages.map((m) => <MessageView key={m.id} m={m} approvals={data.approvals} labels={data.toolLabels} />)}
          {pending && !(pending.done && messages.length >= pending.baseCount + 2) && (
            <>
              <UserBubble text={pending.user} attachments={pending.attachments.map((id) => data.images.find((i) => i.id === id)?.name ?? "image")} />
              <div className="flex gap-3">
                <AgentAvatar agent={pending.agent} pulse={!pending.text} />
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold" style={{ color: AGENT_STYLE[(pending.agent ?? "commander") as AgentKey]?.color }}>{pending.agent ? `Torch ${AGENT_STYLE[pending.agent as AgentKey]?.short}` : mode === "chat" ? "Choosing the right agent…" : MODES.find((x) => x.id === mode)!.label}</p>
                  {pending.reason && <p className="text-xs text-muted">{pending.reason}</p>}
                  <div className="mt-1.5">{pending.text ? <Markdown text={pending.text} /> : <p className="flex items-center gap-2 text-sm text-muted"><LoaderCircle size={16} className="animate-spin" /> Working (reading your data with its tools)…</p>}</div>
                </div>
              </div>
            </>
          )}
          {error && <p role="alert" className="rounded-[12px] border border-bad/40 bg-bad/10 p-3 text-sm">{error}</p>}
          <div ref={endRef} />
        </div>

        {/* Composer */}
        <form className="sticky bottom-[76px] z-10 mt-auto rounded-[18px] border border-line bg-surface/95 p-2.5 shadow-[0_-12px_40px_rgba(0,0,0,.45)] backdrop-blur md:bottom-4" onSubmit={(e) => { e.preventDefault(); void send(); }}>
          {attach.length > 0 && (
            <div className="mb-2 flex flex-wrap gap-1.5">{attach.map((id) => { const im = data.images.find((i) => i.id === id); return (
              <span key={id} className="flex max-w-full items-center gap-1.5 rounded-full border border-line bg-elevated py-1 pl-1 pr-2 text-xs">
                <img src={`/api/assets/${id}/file`} alt="" className="size-6 rounded-full object-cover" /><span className="truncate">{im?.name ?? "Image"}</span>
                <button type="button" aria-label={`Remove ${im?.name ?? "image"}`} className="grid size-6 place-items-center rounded-full hover:bg-surface" onClick={() => setAttach((a) => a.filter((x) => x !== id))}><X size={12} /></button>
              </span>); })}</div>
          )}
          <label htmlFor="arena-input" className="sr-only">Message the Torch agents</label>
          <textarea id="arena-input" ref={taRef} rows={2} value={input} maxLength={8000} disabled={busy}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send(); } }}
            placeholder={!data.aiReady ? "Connect an AI model in AI Engine to start" : MODES.find((x) => x.id === mode)!.placeholder}
            className="block max-h-48 min-h-[52px] w-full resize-y bg-transparent px-2 py-1.5 text-[15px] outline-none placeholder:text-muted" />
          <div className="mb-1.5 flex gap-1 overflow-x-auto" role="radiogroup" aria-label="Mode">
            {MODES.map((x) => { const Icon = x.icon; return (
              <button key={x.id} type="button" role="radio" aria-checked={mode === x.id} disabled={busy} onClick={() => setMode(x.id)} title={x.help}
                className={cn("flex min-h-9 shrink-0 items-center gap-1.5 rounded-full border px-3 text-xs font-semibold", mode === x.id ? "border-ember bg-ember/15 text-ember" : "border-line text-muted hover:text-fg")}>
                <Icon size={14} />{x.label}</button>); })}
          </div>
          {(mode === "team" || mode === "debate") && (
            <div className="mb-1.5 flex flex-wrap items-center gap-1.5 text-xs" aria-label="Specialists">
              <span className="text-muted">{team.length ? "With:" : "Auto-pick specialists, or choose:"}</span>
              {data.agents.filter((a) => a.enabled && a.key !== "commander").map((a) => { const on = team.includes(a.key); return (
                <button key={a.key} type="button" aria-pressed={on} disabled={busy || (!on && team.length >= (mode === "team" ? 4 : 3))} onClick={() => setTeam((t) => (on ? t.filter((x) => x !== a.key) : [...t, a.key]))}
                  className={cn("flex min-h-8 items-center gap-1 rounded-full border px-2 disabled:opacity-40", on ? "border-ember/60 text-fg" : "border-line text-muted")}><AgentAvatar agent={a.key} size={18} />{AGENT_STYLE[a.key].short}</button>); })}
            </div>
          )}
          <div className="mt-1 flex flex-wrap items-center gap-2">
            {mode === "chat" && <label className="flex items-center gap-1.5 text-xs text-muted"><span className="sr-only sm:not-sr-only">Agent</span>
              <select className="input !h-9 !min-h-9 !w-auto !py-0 !text-sm" value={choice} onChange={(e) => setChoice(e.target.value as "auto" | AgentKey)} aria-label="Agent">
                <option value="auto">Auto-select agent</option>
                {data.agents.filter((a) => a.enabled).map((a) => <option key={a.key} value={a.key}>{a.name}</option>)}
              </select></label>}
            <div className="relative">
              <Button type="button" size="sm" onClick={() => setPicker((v) => !v)} aria-expanded={picker} disabled={busy}><Paperclip size={16} /> <span className="hidden sm:inline">Attach</span></Button>
              {picker && <ImagePicker images={data.images} selected={attach} onToggle={(id) => setAttach((a) => (a.includes(id) ? a.filter((x) => x !== id) : a.length < 4 ? [...a, id] : a))} onClose={() => setPicker(false)} />}
            </div>
            {data.models.length > 0 && mode !== "mission" && <label className="ml-auto flex min-w-0 items-center gap-1.5 text-xs text-muted"><span className="sr-only sm:not-sr-only">Model</span>
              <select className="input !h-9 !min-h-9 !w-auto max-w-[180px] !py-0 !text-sm" value={modelRef} onChange={(e) => setModelRef(e.target.value)} aria-label="Model">
                <option value="">Auto (cheapest capable)</option>
                {data.models.map((m) => <option key={m.ref} value={m.ref}>{m.label}</option>)}
              </select></label>}
            <Button variant="primary" size="sm" disabled={busy || !input.trim() || !data.aiReady} aria-label="Send">{busy ? <LoaderCircle size={16} className="animate-spin" /> : <ArrowUp size={16} />} <span className="hidden sm:inline">Send</span></Button>
          </div>
        </form>
      </section>

      {/* Agent roster */}
      <aside className="hidden min-w-0 xl:block" aria-label="Agents">
        <div className="rounded-[16px] border border-line bg-surface p-3 xl:sticky xl:top-20">
          <p className="px-1 text-[11px] font-semibold uppercase tracking-wider text-muted">Agents</p>
          <ul className="mt-2 space-y-1">{data.agents.map((a) => (
            <li key={a.key}><button type="button" disabled={!a.enabled || busy} onClick={() => { setChoice(a.key); taRef.current?.focus(); }}
              className={cn("flex w-full items-center gap-2.5 rounded-[10px] px-2 py-2 text-left hover:bg-elevated disabled:opacity-50", choice === a.key && "bg-elevated")}>
              <AgentAvatar agent={a.key} size={30} pulse={a.working || (busy && pending?.agent === a.key)} />
              <span className="min-w-0 flex-1"><span className="block truncate text-sm font-semibold">{AGENT_STYLE[a.key].short}</span>
                <span className="block truncate text-[11px] text-muted">{!a.enabled ? "Switched off" : (busy && pending?.agent === a.key) || a.working ? "Working…" : a.lastActive ? `Active ${ago(a.lastActive)}` : "Ready"}</span></span>
              {a.calls24h > 0 && <span className="text-[11px] text-muted" title="Model calls in the last 24 hours">{a.calls24h}</span>}
            </button></li>
          ))}</ul>
          <p className="mt-3 border-t border-line px-1 pt-3 text-[11px] leading-relaxed text-muted">One shared engine, seven roles. Agents can read your data and propose actions; anything that changes automation waits for your approval, and spending is never possible. <Link href="/ai" className="text-ember hover:underline">AI Engine</Link></p>
        </div>
      </aside>
    </div>
  );
}

function ConversationLink({ c, active, onOpen }: { c: ArenaData["conversations"][number]; active: boolean; onOpen: () => void }) {
  return (
    <Link href={`/?c=${c.id}`} onClick={onOpen} aria-current={active ? "page" : undefined}
      className={cn("flex items-center gap-2 rounded-[10px] px-2 py-2 text-sm hover:bg-elevated", active && "bg-elevated text-fg")}>
      {c.lastAgent ? <AgentAvatar agent={c.lastAgent} size={22} /> : <MessageSquare size={16} className="mx-[3px] shrink-0 text-muted" />}
      <span className="min-w-0 flex-1"><span className="block truncate">{c.title}</span><span className="block text-[11px] text-muted">{ago(c.updatedAt)}</span></span>
    </Link>
  );
}

function ArchiveButton({ id }: { id: string }) {
  const api = useApi();
  const router = useRouter();
  const { run, busy } = useAction();
  return <Button size="sm" disabled={busy} title="Archive conversation" aria-label="Archive conversation" onClick={() => run(async () => { await api(`/api/arena/conversations/${id}`, { method: "DELETE" }); router.push("/"); })}><Archive size={16} /></Button>;
}

function Welcome({ name, agents, onPick }: { name: string; agents: ArenaData["agents"]; onPick: (k: AgentKey) => void }) {
  return (
    <div className="relative overflow-hidden rounded-[20px] border border-line p-5 sm:p-7" style={{ background: "radial-gradient(70% 90% at 50% 0%, rgba(255,106,39,.16), transparent 70%), #111419" }}>
      <p className="text-xs font-semibold uppercase tracking-[.18em] text-ember">Torch Arena</p>
      <h2 className="mt-1 text-2xl font-extrabold leading-tight sm:text-3xl">What should we grow for {name} today?</h2>
      <p className="mt-2 max-w-2xl text-sm text-muted">Ask in plain words. Torch picks the right specialist automatically, or choose one below. Agents work from your real data and tell you when something isn&apos;t available.</p>
      <div className="mt-5 grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
        {agents.filter((a) => a.enabled).map((a) => (
          <button key={a.key} type="button" onClick={() => onPick(a.key)} className="group min-w-0 rounded-[14px] border border-line bg-surface/70 p-3 text-left transition hover:border-ember/50 hover:bg-surface">
            <span className="flex items-center gap-2"><AgentAvatar agent={a.key} size={28} /><b className="text-sm">{a.name}</b></span>
            <span className="mt-1.5 line-clamp-2 text-xs text-muted sm:line-clamp-none">{a.role}</span>
            <span className="mt-2 hidden text-xs text-fg/80 group-hover:text-fg sm:block">“{AGENT_STYLE[a.key].starter}”</span>
          </button>
        ))}
      </div>
    </div>
  );
}

function UserBubble({ text, attachments }: { text: string; attachments: string[] }) {
  return (
    <div className="flex justify-end">
      <div className="max-w-[85%] rounded-[16px] rounded-br-[6px] border border-ember/30 bg-ember/10 px-3.5 py-2.5 text-[15px]">
        <p className="whitespace-pre-wrap break-words">{text}</p>
        {attachments.length > 0 && <p className="mt-1.5 flex flex-wrap gap-1 text-xs text-muted">{attachments.map((a, i) => <span key={i} className="flex items-center gap-1"><ImagePlus size={12} />{a}</span>)}</p>}
      </div>
    </div>
  );
}

function MessageView({ m, approvals, labels }: { m: Msg; approvals: ArenaData["approvals"]; labels: Record<string, string> }) {
  if (m.role === "user") return <UserBubble text={m.content} attachments={m.attachments.map((a) => `${a.name}${a.sentToModel ? "" : " (reference only)"}`)} />;
  const style = AGENT_STYLE[(m.agent ?? "commander") as AgentKey] ?? AGENT_STYLE.commander;
  return (
    <div className="flex gap-3">
      <AgentAvatar agent={m.agent} />
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap items-baseline gap-x-2 text-sm"><b style={{ color: style.color }}>Torch {style.short}</b>{m.routeReason && <span className="text-xs text-muted">{m.routeReason}</span>}</p>
        {m.toolEvents.length > 0 && (
          <ul className="mt-1.5 flex flex-wrap gap-1.5" aria-label="Tools used">{m.toolEvents.filter((e) => e.status !== "needs_approval").map((e, i) => (
            <li key={i} className={cn("flex max-w-full items-center gap-1 rounded-full border px-2 py-0.5 text-[11px]", e.status === "ok" ? "border-ok/30 text-ok" : "border-bad/40 text-bad")} title={e.summary ?? e.error}>
              {e.status === "ok" ? <Check size={11} /> : <X size={11} />}{e.link ? <Link href={e.link} className="truncate underline">{labels[e.tool] ?? e.tool}: open</Link> : <span className="truncate">{labels[e.tool] ?? e.tool}{e.status !== "ok" ? `: ${e.status}` : ""}</span>}
            </li>
          ))}</ul>
        )}
        {m.contributions.length > 0 && (
          <div className="mt-2 space-y-1.5" aria-label="Specialist contributions">{m.contributions.map((c, i) => (
            <details key={i} className="group rounded-[12px] border border-line bg-surface/60 px-3 py-2">
              <summary className="flex cursor-pointer list-none items-center gap-2 text-sm"><AgentAvatar agent={c.agent} size={22} /><b>{AGENT_STYLE[c.agent as AgentKey]?.short ?? c.agent}</b>
                <span className="text-xs text-muted">{c.kind === "finding" ? "findings" : c.kind}</span>{c.kind === "error" && <Badge tone="bad">unavailable</Badge>}<span className="ml-auto text-xs text-muted group-open:hidden">Show</span></summary>
              <div className="mt-2 text-sm"><Markdown text={c.content} /></div>
            </details>
          ))}</div>
        )}
        <div className="mt-1.5">
          {m.status === "error" ? <p role="alert" className="rounded-[12px] border border-bad/40 bg-bad/10 p-3 text-sm">{m.error ?? "The agent could not answer."}</p>
            : m.status === "streaming" ? <p className="flex items-center gap-2 text-sm text-muted"><LoaderCircle size={16} className="animate-spin" /> Still working…</p>
            : <Markdown text={m.content} />}
        </div>
        {m.toolEvents.filter((e) => e.status === "needs_approval" && e.approvalId).map((e) => <ApprovalCard key={e.approvalId} approval={approvals.find((a) => a.id === e.approvalId)} fallbackLabel={labels[e.tool] ?? e.tool} id={e.approvalId!} />)}
        {m.status === "complete" && (m.tokens !== null || m.model) && <p className="mt-1.5 text-[11px] text-muted">{m.providerLabel} · {m.model}{m.tokens !== null ? ` · ${m.tokens.toLocaleString("en-GB")} tokens` : ""}{m.costUsd ? ` · ~$${m.costUsd.toFixed(4)}` : ""}</p>}
      </div>
    </div>
  );
}

function ApprovalCard({ approval, fallbackLabel, id }: { approval?: ArenaData["approvals"][number]; fallbackLabel: string; id: string }) {
  const api = useApi();
  const { run, busy, error } = useAction();
  const status = approval?.status ?? "pending";
  const detail: ReactNode = approval ? <code className="block break-all text-xs text-muted">{JSON.stringify(approval.input)}</code> : null;
  return (
    <div className="mt-2.5 rounded-[14px] border border-warn/40 bg-warn/5 p-3">
      <p className="flex flex-wrap items-center gap-2 text-sm"><ShieldCheck size={16} className="text-warn" /><b>Approval needed</b><span className="text-muted">{approval?.reason ?? fallbackLabel}</span></p>
      <div className="mt-1">{detail}</div>
      {status === "pending" ? (
        <div className="mt-2 flex gap-2">
          <Button size="sm" variant="primary" disabled={busy} onClick={() => run(() => api(`/api/agents/approvals/${id}`, { body: { decision: "approve" } }))}><Check size={14} /> Approve</Button>
          <Button size="sm" disabled={busy} onClick={() => run(() => api(`/api/agents/approvals/${id}`, { body: { decision: "reject" } }))}><X size={14} /> Reject</Button>
        </div>
      ) : <p className="mt-2 text-xs"><Badge tone={status === "executed" ? "ok" : status === "rejected" || status === "expired" ? "muted" : "bad"}>{status === "executed" ? "Approved and done" : status}</Badge></p>}
      <ErrorText error={error} />
    </div>
  );
}

function ImagePicker({ images, selected, onToggle, onClose }: { images: ArenaData["images"]; selected: string[]; onToggle: (id: string) => void; onClose: () => void }) {
  return (
    <div className="absolute bottom-12 left-0 z-20 w-[min(92vw,340px)] rounded-[14px] border border-line bg-surface p-3 shadow-2xl" role="dialog" aria-label="Attach images">
      <div className="mb-2 flex items-center justify-between"><b className="text-sm">Attach images (up to 4)</b><button type="button" onClick={onClose} aria-label="Close" className="grid size-8 place-items-center rounded-full hover:bg-elevated"><X size={16} /></button></div>
      {images.length ? (
        <div className="grid max-h-64 grid-cols-4 gap-1.5 overflow-y-auto">{images.map((i) => (
          <button key={i.id} type="button" onClick={() => onToggle(i.id)} aria-pressed={selected.includes(i.id)} title={i.name} className={cn("relative aspect-square overflow-hidden rounded-[8px] border-2", selected.includes(i.id) ? "border-ember" : "border-transparent")}>
            <img src={`/api/assets/${i.id}/file`} alt={i.name} className="size-full object-cover" />
            {selected.includes(i.id) && <span className="absolute right-1 top-1 grid size-5 place-items-center rounded-full bg-ember text-black"><Check size={12} /></span>}
          </button>
        ))}</div>
      ) : <p className="text-sm text-muted">No images yet.</p>}
      <p className="mt-2 text-xs text-muted">Upload new images in <Link href="/library" className="text-ember underline">Products &amp; Media</Link>. Images are sent to your AI model only if it supports vision; otherwise the model fails and says so.</p>
    </div>
  );
}
