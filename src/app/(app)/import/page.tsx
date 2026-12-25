import { requireWs } from "@/lib/page";
import { atLeast } from "@/lib/roles";
import { setupOf } from "@/domain/setup";
import { PageHeader } from "@/components/ui";
import { ItemsImport, PeopleImport } from "./ui";

export const metadata = { title: "Bring in your lists" };
export default async function Import() {
  const { ws } = await requireWs(), s = await setupOf(ws.id);
  return <><PageHeader title="Bring in your lists" subtitle="Paste them, or choose an Excel, CSV or phone contacts file" />
    {atLeast(ws.role, "manager") ? <div className="mt-8 grid max-w-3xl gap-14"><section><h2 className="mb-4 text-lg font-semibold">What you sell</h2><ItemsImport currency={s.currency} stock={s.business !== "services"} /></section>
      <section><h2 className="text-lg font-semibold">Your customers</h2><p className="mb-4 mt-1 text-sm text-muted">Torch sends them nothing because of this. For offers, a customer must first agree to receive them.</p><PeopleImport currency={s.currency} /></section></div> : <p className="mt-6 text-muted">A manager can bring in lists.</p>}</>;
}
