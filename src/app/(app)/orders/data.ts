import { q } from "@/lib/db";
import { label, listVariants } from "@/orders/stock";
import type { Pick } from "./ui";

export const TONE = { new: "muted", confirmed: "info", paid: "ok", ready: "info", delivered: "ok", cancelled: "muted" } as const;
export const STATUS = { new: "Not confirmed", confirmed: "Confirmed, not paid", paid: "Paid", ready: "Ready", delivered: "Delivered", cancelled: "Cancelled" } as const;
/** A date without a time, such as a promised date. */
export const dayText = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
export const picksOf = async (ws: string): Promise<Pick[]> => (await listVariants(ws)).map((v) => ({ id: v.id, label: label(v.product, v.name), price: v.price ? Number(v.price) : null, currency: v.currency, free: v.on_hand - v.reserved }));
export const contactsOf = (ws: string) => q<{ id: string; label: string }>(`SELECT id, COALESCE(name, company, phone, email, 'No name') || COALESCE(' (' || COALESCE(phone, email) || ')', '') label FROM contacts WHERE workspace_id=$1 ORDER BY updated_at DESC LIMIT 500`, [ws]);
