"use client";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { X } from "lucide-react";
import { Button } from "./ui";
import { useApi } from "./client";

const START = "torch:tour";
export const startTour = () => window.dispatchEvent(new Event(START));
const STEPS = [
  { href: "/dna", title: "Tell your agents about the business", text: "Answer a few questions. Confirmed facts guide everything they do." },
  { href: "/team", title: "Choose how much they may do alone", text: "Start with Operator. Spending and messaging people always need you." },
  { href: "/opportunities", title: "See what they find", text: "Opportunities are ranked by evidence. Each comes with prepared work." },
  { href: "/approvals", title: "You decide", text: "Approve, ask for changes or reject. Approving runs exactly what is shown." },
  { href: "/impact", title: "Check what it earned", text: "Impact shows revenue, costs and what can be traced to your work." },
];
/** First-run walkthrough: a small panel that opens the real pages. It never blocks the page and can be skipped. */
export function Tour({ done }: { done: boolean }) {
  const api = useApi();
  const router = useRouter();
  const [at, setAt] = useState<number | null>(done ? null : -1);
  useEffect(() => { const on = () => setAt(-1); window.addEventListener(START, on); return () => window.removeEventListener(START, on); }, []);
  if (at === null) return null;
  const end = () => { setAt(null); void api("/api/prefs", { body: { tourDone: true } }); };
  const go = (n: number) => { setAt(n); router.push(STEPS[n]!.href); };
  const s = STEPS[at];
  return (
    <section aria-label="Walkthrough" className="card fixed inset-x-3 bottom-[calc(76px+env(safe-area-inset-bottom))] z-30 p-4 shadow-2xl md:inset-x-auto md:bottom-5 md:right-5 md:w-[340px]">
      <div className="flex items-start gap-3"><div className="min-w-0 flex-1" aria-live="polite"><p className="text-xs text-muted">{s ? `Step ${at + 1} of ${STEPS.length}` : "Two minutes"}</p><h2 className="mt-0.5 font-semibold">{s?.title ?? "New here? Take the walkthrough"}</h2><p className="mt-1 text-sm text-muted">{s?.text ?? "Five stops that show how you and your agents work together."}</p></div><button aria-label="Close walkthrough" onClick={end} className="-m-2 grid size-10 shrink-0 place-items-center text-muted hover:text-fg"><X size={18} /></button></div>
      <div className="mt-3 flex gap-2">{at < STEPS.length - 1 ? <Button size="sm" variant="primary" onClick={() => go(at + 1)}>{s ? "Next" : "Start"}</Button> : <Button size="sm" variant="primary" onClick={() => { end(); router.push("/"); }}>Go to the Arena</Button>}{at > 0 && <Button size="sm" variant="ghost" onClick={() => go(at - 1)}>Back</Button>}</div>
    </section>
  );
}
