/**
 * Daily actions that are safe to press again after a lost connection: the server does each press once (src/lib/once.ts).
 * Their answers are kept for a day, so never add a route whose answer holds a key, a password or a secret link
 * (/api/work answers with a customer's private link, and an approval there already runs once).
 */
export const ONCE = ["/api/mine", "/api/help", "/api/messaging", "/api/orders", "/api/payments", "/api/stock", "/api/crm/contacts"];
export const isOnce = (path: string) => ONCE.includes(path.replace(/\/+$/, ""));
