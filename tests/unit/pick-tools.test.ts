import { describe, expect, it } from "vitest";
import { AGENT_KEYS, AGENTS, routeMessage } from "@/agents/registry";
import { TOOLS } from "@/agents/tools";
import { pickTools, SEND_ALL } from "@/agents/pick-tools";
import { claimNote } from "@/agents/claims";
import "@/agents/tools-ops";

/** What an owner says, and a tool the answer needs. */
const ASKS: [string, string[]][] = [
  ["Who owes me money and how much?", ["invoice_list"]], ["abeg who never pay me", ["invoice_list"]], ["Remind Bisi about her invoice", ["invoice_remind"]], ["Prepare a quote for Bisi for 1 senator wear black L and 2 caps", ["invoice_draft", "stock_levels"]],
  ["Which items are running low and what should I reorder?", ["stock_to_reorder"]], ["How many red gowns are left?", ["stock_levels"]], ["What sells best?", ["sales_by_item"]], ["Which customers are waiting for a reply?", ["customers_waiting"]],
  ["Which bills must I pay this week?", ["bills_overview"]], ["What should I do today to sell more?", ["money_finder"]], ["Every Monday tell me who has not paid", ["plan_work"]], ["Write one Instagram post for the red Ankara gown", ["generate_post_draft", "list_products"]],
  ["Make a flyer for our Christmas sale", ["render_graphic"]], ["Create a short video advert for the gown", ["create_commercial"]], ["How do I add a new staff member?", ["help_guide"]], ["Send an email to customers who have not bought for two months", ["mail_send_group"]],
  ["Send a WhatsApp message to all my customers", ["wa_status"]], ["How did my posts perform last week?", ["post_performance"]], ["What are my competitors doing?", ["bot_findings"]], ["Book a viewing for Mr Ade on Friday", ["booking_prepare"]],
  ["Should I lower the price of the gown by 10%?", ["simulate_decision"]], ["Which orders are late?", ["orders_list"]], ["A customer wants a refund for a torn gown", ["support_inbox"]], ["Draft a landing page for the gown", ["draft_page"]],
  ["Which partner agreements end soon?", ["partner_due"]], ["Check my website for Google", ["seo_audit"]], ["Kedu ndi ji m ugwo", ["invoice_list"]], ["Qui me doit de l'argent ?", ["money_overview"]],
];
describe("choosing the tools for one request", () => {
  it("takes along what the answer needs", () => {
    for (const [ask, need] of ASKS) { const all = [...new Set(AGENT_KEYS.flatMap((k) => AGENTS[k].tools))].filter((t) => TOOLS[t]), agent = AGENTS[routeMessage(ask).agent].tools; for (const n of need) { if (agent.includes(n)) expect(pickTools(agent, ask), `${ask} (${routeMessage(ask).agent})`).toContain(n); expect(pickTools(all, ask), `${ask} (all)`).toContain(n); } }
  });
  it("finds every tool of every agent by its own title, never adds one, and stays small", () => {
    for (const k of AGENT_KEYS) { const ids = AGENTS[k].tools.filter((t) => TOOLS[t]); for (const id of ids) { const got = pickTools(ids, `Please do this: ${TOOLS[id]!.title}`); expect(got, `${k}: ${id}`).toContain(id); expect(got.every((t) => ids.includes(t))).toBe(true); if (ids.length > SEND_ALL) expect(got.length).toBeLessThanOrEqual(9); } }
    expect(pickTools(["list_products"], "x")).toEqual(["list_products"]); expect(pickTools(AGENTS.commander.tools, "Hello").length).toBeGreaterThan(2); expect(pickTools(AGENTS.sales.tools, "yes do it", "Shall I draft the quote for Bisi?")).toContain("invoice_draft");
  });
});
describe("an answer that claims more than was done", () => {
  const did = (tool: string, status: string) => ({ tool, outcome: { status } as never });
  it("gets one plain line, and only then", () => {
    expect(claimNote("I have sent the message to Bisi.", [])).toMatch(/nothing was saved, sent or changed/); expect(claimNote("Your post has been scheduled.", [did("list_posts", "error")])).toMatch(/nothing was/); expect(claimNote("I’ve created the workflow for you!", [did("workflows_list", "ok")])).toMatch(/nothing was/);
    expect(claimNote("I have sent the reminder.", [did("invoice_remind", "needs_approval")])).toMatch(/waits for your yes/);
    for (const [t, e] of [["I have drafted quote QUO-0001. It was not sent.", [did("invoice_draft", "ok")]], ["I have not sent anything.", []], ["Bisi's invoice has been sent and is 10 days late.", [did("invoice_list", "ok")]], ["Once it is approved I will send it.", []], ["Here is a caption:\n> We have added new gowns!", []], ["Has the order been sent?", []], ["You owe nothing this week.", []]] as const) expect(claimNote(t, [...e]), t).toBe("");
  });
});
