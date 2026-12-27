import type { PoolClient } from "pg";
import { tellPrivately } from "./private-messages";

/** What sellers are told about their commission (rules in private-messages.ts). */
export const COMMISSION_TEMPLATES = {
  approved: { name: "commission_approved", body: "Hello {{first_name|there}}, {{brand}} approved commission of {{amount}} for you." },
  paid: { name: "commission_paid", body: "Hello {{first_name|there}}, {{brand}} wrote down a commission payment of {{amount}} to you. If you did not receive it, please tell them." },
} as const;
export const tellSeller = (c: PoolClient, ws: { id: string; name: string }, sellerId: string, kind: keyof typeof COMMISSION_TEMPLATES, amount: string, about: string) => tellPrivately(c, ws, "sellers", sellerId, { template: COMMISSION_TEMPLATES[kind], subject: `Commission from ${ws.name}`, about, params: { amount } });
