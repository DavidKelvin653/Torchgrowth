/** One word for where a document stands. "Late" is worked out from the date, so it is always current. */
export function statusOf(d: { kind: string; status: string; disputed_at: unknown }, daysLate: number | null): { tone: "ok" | "warn" | "bad" | "info" | "muted"; label: string } {
  if (d.disputed_at && (d.status === "sent" || d.status === "part_paid")) return { tone: "bad", label: "Disputed" };
  if (daysLate !== null && daysLate > 0) return { tone: "bad", label: `${daysLate} ${daysLate === 1 ? "day" : "days"} late` };
  return { draft: { tone: "muted" as const, label: "Draft" }, sent: { tone: "info" as const, label: "Sent" }, part_paid: { tone: "warn" as const, label: "Part paid" }, paid: { tone: "ok" as const, label: "Paid" }, cancelled: { tone: "muted" as const, label: "Cancelled" }, refunded: { tone: "muted" as const, label: "Refunded" }, accepted: { tone: "ok" as const, label: "Accepted" }, declined: { tone: "muted" as const, label: "Declined" } }[d.status] ?? { tone: "muted", label: d.status };
}
