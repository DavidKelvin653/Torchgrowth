import Link from "next/link";
import { Palette } from "lucide-react";
import { requireWs } from "@/lib/page";
import { q } from "@/lib/db";
import { listAudiences } from "@/domain/brands";
import { Badge, Card, CardTitle, Empty, PageHeader } from "@/components/ui";
import { AudienceForm, DeleteAudience, Guidelines } from "./forms";

export const metadata = { title: "Brand" };

export default async function BrandPage() {
  const { ws } = await requireWs();
  const audiences = await listAudiences(ws.id);
  const products = await q<{ id: string; name: string; facts: number; url: boolean }>(`SELECT id, name, coalesce(array_length(approved_facts,1),0) facts, url_confirmed_at IS NOT NULL url FROM products WHERE workspace_id=$1 AND status='ACTIVE' ORDER BY name`, [ws.id]);
  const b = (ws.brand_settings ?? {}) as { brandName?: string; tone?: string; accentColor?: string; secondaryColor?: string; fontStyle?: string; visualDos?: string[]; visualDonts?: string[]; forbiddenClaims?: string[] };
  return (
    <>
      <PageHeader title={`Brand: ${ws.name}`} subtitle="Identity, visual guidelines, approved claims and target audiences for this brand. Agents receive them as context; nothing here is shared with your other brands." />
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <Card>
          <CardTitle icon={<Palette size={20} />} title="Visual guidelines" />
          <Guidelines workspaceId={ws.id} initial={{ accentColor: b.accentColor ?? "#FF6A27", secondaryColor: b.secondaryColor ?? "#14171C", fontStyle: b.fontStyle ?? "modern", visualDos: (b.visualDos ?? []).join("\n"), visualDonts: (b.visualDonts ?? []).join("\n"), tone: b.tone ?? "" }} />
          <p className="mt-2 text-xs text-muted">Brand name, default call to action and banned claims live in <Link href="/settings" className="text-ember underline">Settings</Link>.</p>
        </Card>
        <Card>
          <CardTitle title="Approved product claims" subtitle="Content may only use these facts." />
          {products.length ? <ul className="space-y-1.5 text-sm">{products.map((p) => <li key={p.id} className="flex items-center gap-2"><span className="min-w-0 flex-1 truncate font-semibold">{p.name}</span><Badge>{p.facts} facts</Badge>{p.url ? <Badge tone="ok">link confirmed</Badge> : <Badge tone="warn">no confirmed link</Badge>}</li>)}</ul>
            : <Empty title="No products yet">Add products and their approved facts in <Link href="/library" className="text-ember underline">Products &amp; Media</Link>.</Empty>}
          {(b.forbiddenClaims ?? []).length > 0 && <p className="mt-2 text-xs text-muted">Never claim: {b.forbiddenClaims!.join("; ")}</p>}
        </Card>
      </div>
      <Card className="mt-4">
        <CardTitle title="Target audiences" subtitle="Used by Scout, Creative and Boost when planning and writing for this brand." />
        {audiences.length ? <ul className="mb-4 grid gap-2 md:grid-cols-2">{audiences.map((a) => (
          <li key={a.id} className="min-w-0 rounded-[12px] border border-line p-3 text-sm">
            <p className="flex flex-wrap items-center gap-2"><b>{a.name}</b>{a.is_primary && <Badge tone="ember">primary</Badge>}{a.age_range && <Badge>{a.age_range}</Badge>}<span className="ml-auto"><DeleteAudience id={a.id} /></span></p>
            {a.description && <p className="mt-1 text-muted">{a.description}</p>}
            <p className="mt-1 text-xs text-muted">{[a.locations.join(", "), a.interests.length ? `Interests: ${a.interests.join(", ")}` : "", a.platforms.length ? `On ${a.platforms.join(", ")}` : ""].filter(Boolean).join(" · ")}</p>
          </li>
        ))}</ul> : <p className="mb-3 text-sm text-muted">No audiences yet.</p>}
        <AudienceForm />
      </Card>
    </>
  );
}
