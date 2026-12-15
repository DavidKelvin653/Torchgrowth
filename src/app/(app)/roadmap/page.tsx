import { CheckCircle2, Circle, Clock } from "lucide-react";
import { Badge, Card, CardTitle } from "@/components/ui";
import { TorchArt } from "@/components/torch";

export const metadata = { title: "Roadmap" };

// Honest product roadmap. Nothing here is a working control; ad features are not built and spend nothing.
const PHASES = [
  { name: "P1: Organic LinkedIn publishing", status: "now" as const, items: [
    ["Connect & confirm LinkedIn profile", true], ["Content Studio, templates & graphics", true], ["15–30s template videos", true],
    ["Scheduling, campaigns & always-on worker", true], ["Publication evidence & history", true], ["LinkedIn PDF carousels", true],
    ["Analytics (owner-entered + LinkedIn API where permitted)", true], ["Learning campaign optimizer", true], ["Ad budget planner (you pay platforms directly)", true],
    ["First live LinkedIn posts (needs your app credentials)", false],
    ["Always-on server + Android install", false], ["7-day live trial run", false],
  ] },
  { name: "P2: Broader Metricool alternative", status: "next" as const, items: [
    ["More platforms (Facebook, Instagram, X, YouTube, TikTok…): registry and limits ready, adapters need each platform's app approval", false], ["Team approval workflow", false], ["Competitor insights", false],
  ] },
  { name: "P3: Full Torch Growth", status: "later" as const, items: [
    ["Ads Manager (launching ads): you pay ad platforms directly; nothing launches without your approval", false], ["Campaign optimization", false], ["Advanced video commercials", false], ["CRM, inbox & email", false],
  ] },
];
const TONE = { now: { tone: "ember" as const, label: "In progress" }, next: { tone: "info" as const, label: "Next" }, later: { tone: "muted" as const, label: "Later" } };

export default function Roadmap() {
  return (
    <>
      <section className="hero mb-5 flex items-center gap-4 p-5 sm:p-6">
        <TorchArt idPrefix="roadmap" className="h-20 w-auto shrink-0 sm:h-24" />
        <div className="relative z-10">
          <h1 className="text-2xl font-extrabold tracking-tight sm:text-[28px]">Roadmap</h1>
          <p className="mt-1 max-w-2xl text-sm text-muted sm:text-[15px]">Ads Manager and other later features are <b className="text-fg">not built yet</b>. This page shows what exists and what is planned. Nothing here spends money or posts anything.</p>
        </div>
      </section>
      <div className="grid gap-4 lg:grid-cols-3">
        {PHASES.map((p) => (
          <Card key={p.name} className={p.status === "now" ? "ember-glow" : ""}>
            <CardTitle title={p.name} action={<Badge tone={TONE[p.status].tone}>{TONE[p.status].label}</Badge>} />
            <ul className="space-y-2 text-sm">
              {p.items.map(([label, done]) => (
                <li key={label as string} className="flex items-start gap-2">
                  {done ? <CheckCircle2 size={18} className="mt-px shrink-0 text-ok" aria-label="Done" /> : p.status === "now" ? <Clock size={18} className="mt-px shrink-0 text-warn" aria-label="Pending" /> : <Circle size={18} className="mt-px shrink-0 text-muted" aria-label="Planned" />}
                  <span className={done ? "text-muted" : ""}>{label}</span>
                </li>
              ))}
            </ul>
          </Card>
        ))}
      </div>
    </>
  );
}
