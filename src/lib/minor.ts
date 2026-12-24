/** Money as whole numbers in the smallest unit (kobo, pesewa, cent). Every supported currency has 100 of them. */
export const CURRENCIES = ["NGN", "GHS", "KES", "ZAR", "USD"] as const;
export type Currency = (typeof CURRENCIES)[number];
export const show = (minor: number | string, currency: string) => new Intl.NumberFormat("en-NG", { style: "currency", currency, currencyDisplay: "narrowSymbol", minimumFractionDigits: Number(minor) % 100 ? 2 : 0, maximumFractionDigits: 2 }).format(Number(minor) / 100);
/** Reads what a person types ("25,000", "25000.50") without floating point. Null when it is not an amount. */
export function toMinor(text: string): number | null {
  const m = /^(\d{1,12})(?:\.(\d{1,2}))?$/.exec(text.trim().replace(/[₦$\s]/g, "").replace(/,(?=\d{3}(\D|$))/g, ""));
  return m ? Number(m[1]) * 100 + Number((m[2] ?? "0").padEnd(2, "0")) : null;
}
export const plain = (minor: number | string) => (Number(minor) / 100).toFixed(2);
