import { requireWs } from "@/lib/page";
import { q } from "@/lib/db";
import { periodStats, primaryCurrency, readMetric } from "@/domain/metrics";
import type { Range, SimResult } from "@/domain/simulator";
import { Simulator } from "./simulator";

export const metadata = { title: "Simulator" };

export default async function SimulatorPage() {
  const { ws } = await requireWs();
  const currency = await primaryCurrency(ws.id);
  const p = await periodStats(ws.id, new Date(Date.now() - 90 * 86400_000), new Date(), currency);
  const conv = readMetric(p, "conversion_rate"), avg = readMetric(p, "average_order");
  // Only offered when the sample is large enough to mean something.
  const history: Record<string, { value: number; from: string }> = {};
  if (avg.value && avg.sample >= 10) history.price = { value: Math.round(avg.value * 100) / 100, from: `${avg.sample} sales in 90 days` };
  if (conv.value && conv.sample >= 200) history.conversion = { value: Math.round(conv.value * 1000) / 10, from: `${conv.sample} clicks in 90 days` };
  if (p.sales >= 10) history.sales = { value: Math.round(p.sales / 3), from: `${p.sales} sales in 90 days` };
  const saved = await q<{ id: string; name: string; template: string; inputs: Record<string, Range>; result: SimResult; created_at: Date }>(`SELECT id, name, template, inputs, result, created_at FROM simulations WHERE workspace_id=$1 ORDER BY created_at DESC LIMIT 20`, [ws.id]);
  return <Simulator currency={currency} history={history} saved={saved.map((s) => ({ id: s.id, name: s.name, template: s.template, inputs: s.inputs, mid: s.result.scenarios[1]!.profit, chance: s.result.chanceOfProfit }))} />;
}
