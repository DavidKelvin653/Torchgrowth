import Link from "next/link";
import { requireWs } from "@/lib/page";
import { atLeast } from "@/lib/roles";
import { Empty, PageHeader } from "@/components/ui";
import { picksOf } from "../data";
import { Counter } from "../ui";

export const metadata = { title: "Sell at the counter" };
export default async function Sell() {
  const { ws } = await requireWs(), picks = await picksOf(ws.id);
  return <><PageHeader title="Sell at the counter" subtitle="For someone paying in person now" />{picks.length ? <Counter picks={picks} manage={atLeast(ws.role, "manager")} /> : <div className="mt-6"><Empty title="No items yet">Add what you sell in <Link className="underline" href="/stock">Stock</Link> first.</Empty></div>}</>;
}
