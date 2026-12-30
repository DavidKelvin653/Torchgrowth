import { AGENTS, type AgentKey } from "./registry";
import { executeTool } from "./guardian";
import type { AgentRunCtx, ToolEvent } from "./run";

/**
 * Questions whose whole answer stands in the records. Ordinary software reads and writes them down: at once, for nothing, and also
 * when no model works. Only a short message that is nothing but the question counts; everything else goes to the agent as before.
 */
type Rows = Record<string, unknown>[];
type Quick = { asks: RegExp; agent: AgentKey; tool: string; input: object; say: (data: unknown) => string };
const more = (n: number, max: number) => (n > max ? `\n- and ${n - max} more` : ""), lines = (l: Rows, max: number, f: (r: Rows[number]) => string) => l.slice(0, max).map((r) => `- ${f(r)}`).join("\n") + more(l.length, max), days = (n: unknown) => `${n} day${n === 1 ? "" : "s"}`;
/** The same ready lists for a workflow that tells the owner something each day. */
export const REPORTS: Record<"who_owes_me" | "low_stock" | "customers_waiting" | "bills_to_pay" | "best_sellers" | "open_orders", Omit<Quick, "asks" | "agent">> = {
  get who_owes_me() { return QUICK[0]!; }, get low_stock() { return QUICK[1]!; }, get customers_waiting() { return QUICK[2]!; }, get bills_to_pay() { return QUICK[3]!; }, get best_sellers() { return QUICK[4]!; }, get open_orders() { return QUICK[5]!; },
};
const QUICK: Quick[] = [
  { asks: /^(who|which customers?|who all) (owes?|is owing|dey owe|still owes?) (me|us)( money)?( and how much)?$|^(show |list )?(my |all )?(unpaid|late|overdue|open) invoices$|^who (has not|hasn't|never) (paid|pay)( me| us)?$/, agent: "sales", tool: "invoice_list", input: { view: "open" },
    say: (d) => { const l = (d as Rows).filter((r) => r.kind !== "quote"); return l.length ? `${l.length === 1 ? "One invoice is" : `${l.length} invoices are`} still open:\n${lines(l, 15, (r) => `**${r.customer}** owes ${r.owed} (${r.number}${Number(r.daysLate) > 0 ? `, ${days(r.daysLate)} late` : ""})`)}\n\nSee [Money](/money).` : "Nobody owes you money right now. No invoice is open."; } },
  { asks: /^(what|which items?|which goods|what items?|what goods|which products?) (is|are|dey) (running low|low|finishing|finished|sold out|out of stock|almost finished)( in stock)?$|^(what|which items?) (should|must|do) (i|we) (reorder|restock|buy again)$|^low stock$/, agent: "commerce", tool: "stock_to_reorder", input: {},
    say: (d) => { const l = d as Rows; return l.length ? `Look at these:\n${lines(l, 15, (r) => `**${r.item}**: ${Number(r.canSell) > 0 ? `${r.canSell} left` : "sold out"}, ${r.soldIn30Days} sold in 30 days${r.suggestedQuantity ? `, buy about ${r.suggestedQuantity}` : ""}`)}\n\nSee [Stock](/orders?view=stock).` : "Nothing is running low at the pace of the last 30 days."; } },
  { asks: /^(who|which customers?) (is|are|dey) waiting( for (a |my |our )?(reply|answer|response|me|us))?$|^who (should|must|do) i reply( to)?( first)?$/, agent: "support", tool: "customers_waiting", input: {},
    say: (d) => { const l = d as Rows; return l.length ? `${l.length === 1 ? "One customer waits" : `${l.length} customers wait`} for your reply, longest first:\n${lines(l, 15, (r) => `**${r.customer}** on ${r.channel === "whatsapp" ? "WhatsApp" : "email"}, ${r.waitedOpeningHours} opening hours${r.simulated ? " (practice)" : ""}`)}\n\nOpen the [inbox](/inbox).` : "No customer is waiting for a reply."; } },
  { asks: /^(what|which) (bills?|payments?) (must|should|do|are) (i|we|due)( have to)?( pay)?( now| this week)?$|^(what|who) do (i|we) owe( money)?$|^bills? to pay$/, agent: "commander", tool: "bills_overview", input: {},
    say: (d) => { const l = (d as { toPay: Rows }).toPay; return l.length ? `${l.length === 1 ? "One bill is" : `${l.length} bills are`} not paid yet:\n${lines(l, 15, (r) => `**${r.to}**: ${r.left} for ${r.for}${r.daysLate ? `, ${days(r.daysLate)} late` : r.due ? `, due ${String(r.due).slice(0, 10)}` : ""}`)}\n\nSee [Bills and expenses](/money?view=expenses).` : "No bill is waiting to be paid."; } },
  { asks: /^(what|which (items?|products?|goods)) (sells?|sold|is selling|dey sell) (best|most|well)( this month)?$|^(my |our )?best ?sellers?$/, agent: "commerce", tool: "sales_by_item", input: {},
    say: (d) => { const l = (d as { best: Rows }).best; return l.length ? `Sold most in the last 30 days:\n${lines(l, 10, (r) => `**${r.item}**: ${r.sold} sold, ${r.sales}`)}\n\nSee [Orders](/orders).` : "Nothing was sold through Torch in the last 30 days."; } },
  { asks: /^(show |list )?(my |the |all )?open orders$|^(what|which) orders are open$/, agent: "commerce", tool: "orders_list", input: { view: "open" },
    say: (d) => { const l = d as Rows; return l.length ? `${l.length === 1 ? "One order is" : `${l.length} orders are`} open:\n${lines(l, 15, (r) => `**${r.number}** for ${r.customer}, ${r.total}, ${String(r.status)}`)}\n\nSee [Orders](/orders).` : "No order is open."; } },
];
const tidy = (t: string) => t.toLowerCase().replace(/[’]/g, "'").replace(/[?.!,]+/g, " ").replace(/\b(please|pls|abeg|biko|jowo|hi|hello|hey|torch|now|today)\b/g, " ").replace(/\s+/g, " ").trim();
export const quickFor = (text: string) => (text.length > 90 ? undefined : QUICK.find((x) => x.asks.test(tidy(text))));
/** Null when it is not such a question, or the look-up did not work: then the agent answers. It goes through the Guardian like any tool. */
export async function quickAnswer(ctx: AgentRunCtx, text: string): Promise<{ agent: AgentKey; text: string; events: ToolEvent[] } | null> {
  const x = quickFor(text); if (!x || !AGENTS[x.agent].tools.includes(x.tool)) return null;
  const outcome = await executeTool({ ...ctx, agent: x.agent }, x.tool, x.input); if (outcome.status !== "ok") return null;
  return { agent: x.agent, text: x.say(outcome.result.data), events: [{ tool: x.tool, input: x.input, outcome }] };
}
