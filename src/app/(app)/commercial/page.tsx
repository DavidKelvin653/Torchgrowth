import Link from "next/link";
import { Film } from "lucide-react";
import { requireWs } from "@/lib/page";
import { q } from "@/lib/db";
import { getProject, listProjects, TEMPLATES } from "@/domain/commercial";
import { PRESETS } from "@/media/commercial";
import { Badge, Card, CardTitle, Empty, PageHeader, fmtDate } from "@/components/ui";
import { Editor, NewFromTemplate } from "./editor";

export const metadata = { title: "Commercial Studio" };

export default async function CommercialStudio({ searchParams }: { searchParams: Promise<{ p?: string }> }) {
  const { ws } = await requireWs();
  const sp = await searchParams;
  const projects = await listProjects(ws.id);
  const current = sp.p && projects.some((p) => p.id === sp.p) ? await getProject(ws.id, sp.p) : null;
  const media = await q<{ id: string; kind: string; original_name: string | null; width: number | null; height: number | null; duration_ms: number | null }>(
    `SELECT id, kind, original_name, width, height, duration_ms FROM assets WHERE workspace_id=$1 AND validation_status='VALID' AND rights_confirmed AND deleted_at IS NULL AND kind IN ('image','rendered_image','video','rendered_video','audio') ORDER BY created_at DESC LIMIT 120`, [ws.id]);
  const products = await q<{ id: string; name: string }>(`SELECT id, name FROM products WHERE workspace_id=$1 AND status='ACTIVE' ORDER BY name`, [ws.id]);
  return (
    <>
      <PageHeader title="Commercial Studio" subtitle="Scene-based commercials, explainers and product videos, rendered on your server with FFmpeg (no paid service). Text comes from you or your approved product facts; media from your library." />
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[320px_minmax(0,1fr)]">
        <div className="min-w-0 space-y-4">
          <Card><CardTitle icon={<Film size={20} />} title="New commercial" /><NewFromTemplate templates={Object.entries(TEMPLATES).map(([id, label]) => ({ id, label }))} products={products} videos={media.filter((m) => m.kind.includes("video"))} /></Card>
          <Card>
            <CardTitle title="Projects" />
            {projects.length ? <ul className="space-y-1.5">{projects.map((p) => (
              <li key={p.id}><Link href={`/commercial?p=${p.id}`} aria-current={p.id === sp.p ? "page" : undefined} className={`block rounded-[10px] border p-2.5 text-sm hover:border-ember/50 ${p.id === sp.p ? "border-ember/60 bg-elevated" : "border-line"}`}>
                <span className="block truncate font-semibold">{p.name}</span>
                <span className="mt-0.5 flex flex-wrap gap-1.5 text-xs text-muted"><Badge>{PRESETS[p.timeline.preset]?.label.split(" (")[0]}</Badge>{p.timeline.scenes.length} scenes · {p.renders} renders · {fmtDate(p.updated_at, ws.timezone, false)}</span>
              </Link></li>
            ))}</ul> : <Empty title="No commercials yet">Start from a template.</Empty>}
          </Card>
        </div>
        {current ? (
          <Editor key={`${current.project.id}-${current.project.version}`} project={{ id: current.project.id, name: current.project.name, version: current.project.version, timeline: current.project.timeline }}
            renders={current.renders.map((r) => ({ id: r.id, language: r.language, preset: r.preset, status: r.status, error: r.error, assetId: r.asset_id, stale: r.project_version !== current.project.version, createdAt: r.created_at.toISOString(), hasSrt: Boolean(r.srt) }))}
            media={media} presets={Object.entries(PRESETS).map(([id, p]) => ({ id, label: p.label }))} />
        ) : <Card className="hidden h-fit xl:block"><Empty title="Choose or create a commercial">The editor shows its scenes, layers, audio, subtitles and translations here.</Empty></Card>}
      </div>
    </>
  );
}
