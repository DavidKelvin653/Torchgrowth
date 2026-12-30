import { z } from "zod";
import { notify } from "@/lib/audit";
import { executeTool } from "./guardian";
import { REPORTS } from "./quick";
import { def, fail, guarded, ok } from "./tools-kit";

const KINDS = ["who_owes_me", "low_stock", "customers_waiting", "bills_to_pay", "best_sellers", "open_orders"] as const;
def({
  id: "tell_owner", title: "Tell the owner", permission: "draft", gives: ["sent"],
  input: z.object({ title: z.string().trim().min(2).max(100), text: z.string().trim().max(2000).default(""), reports: z.array(z.enum(KINDS)).max(5).default([]) }).strict() as unknown as z.ZodType<{ title: string; text: string; reports: (typeof KINDS)[number][] }>,
  description: `Shows the owner a notice inside Torch. reports adds ready lists from the records, up to date and without AI or a look-up step: ${KINDS.join(", ")}. text is for other words. For "tell me every morning who has not paid" this one step is enough. It never goes to a customer.`,
  run: (ctx, i) => guarded(async () => {
    if (!i.text && !i.reports.length) return fail("EMPTY", "Give a text or a report"); const parts = i.text ? [i.text] : [];
    // Each look-up goes through the Guardian as this agent, so a report never shows what the agent itself may not see.
    for (const k of [...new Set(i.reports)]) { const r = REPORTS[k], o = await executeTool(ctx, r.tool, r.input); if (o.status !== "ok") return fail("REPORT", `This agent cannot make the report "${k.replace(/_/g, " ")}": ${"error" in o ? o.error : "not allowed"}`); parts.push(r.say(o.result.data).replace(/\n\n[^\n]*\]\(\/[^)]*\)\.$/, "").replace(/\*\*/g, "")); }
    await notify({ workspaceId: ctx.workspaceId, severity: "info", kind: "workflow", message: `${i.title}\n${parts.join("\n\n")}`.slice(0, 4000) }); return ok({ sent: true }, `The owner was told: ${i.title}`);
  }),
});
