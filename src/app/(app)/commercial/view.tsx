import Link from "next/link";
import { Film } from "lucide-react";
import { q } from "@/lib/db";
import { getProject, listProjects, TEMPLATES } from "@/domain/commercial";
import { PRESETS } from "@/media/commercial";
import { Badge, Empty, fmtDate } from "@/components/ui";
import { Panel } from "@/components/screen";
import { Editor, NewFromTemplate } from "./editor";

/** Video commercials made of scenes, rendered on this server. */
export async function CommercialView({ ws, p }: { ws: { id: string; timezone: string }; p?: string }) {
  const projects = await listProjects(ws.id), current = p && projects.some((x) => x.id === p) ? await getProject(ws.id, p) : null;
  const media = await q<{ id: string; kind: string; original_name: string | null; width: number | null; height: number | null; duration_ms: number | null }>(
    `SELECT id, kind, original_name, width, height, duration_ms FROM assets WHERE workspace_id=$1 AND validation_status='VALID' AND rights_confirmed AND deleted_at IS NULL AND kind IN ('image','rendered_image','video','rendered_video','audio') ORDER BY created_at DESC LIMIT 120`, [ws.id]);
  const products = await q<{ id: string; name: string }>(`SELECT id, name FROM products WHERE workspace_id=$1 AND status='ACTIVE' ORDER BY name`, [ws.id]);
  return <div className="grid grid-cols-1 gap-4 xl:grid-cols-[320px_minmax(0,1fr)]">
    <div className="min-w-0 space-y-4">
      <Panel icon={<Film size={20} />} title="New commercial" sub="Scenes, sound and subtitles, made on your server without a paid service."><NewFromTemplate templates={Object.entries(TEMPLATES).map(([id, label]) => ({ id, label }))} products={products} videos={media.filter((m) => m.kind.includes("video"))} /></Panel>
      <Panel title="Projects">{projects.length ? <ul className="space-y-1.5">{projects.map((x) => <li key={x.id}><Link href={`/commercial?p=${x.id}`} aria-current={x.id === p ? "page" : undefined} className={`block rounded-[10px] border p-2.5 text-sm hover:border-ember/50 ${x.id === p ? "border-ember/60 bg-elevated" : "border-line"}`}>
        <span className="block truncate font-semibold">{x.name}</span><span className="mt-0.5 flex flex-wrap gap-1.5 text-xs text-muted"><Badge>{PRESETS[x.timeline.preset]?.label.split(" (")[0]}</Badge>{x.timeline.scenes.length} scenes · {x.renders} renders · {fmtDate(x.updated_at, ws.timezone, false)}</span></Link></li>)}</ul> : <Empty title="No commercials yet">Start from a template.</Empty>}</Panel>
    </div>
    {current ? <Editor key={`${current.project.id}-${current.project.version}`} project={{ id: current.project.id, name: current.project.name, version: current.project.version, timeline: current.project.timeline }}
      renders={current.renders.map((r) => ({ id: r.id, language: r.language, preset: r.preset, status: r.status, error: r.error, assetId: r.asset_id, stale: r.project_version !== current.project.version, createdAt: r.created_at.toISOString(), hasSrt: Boolean(r.srt) }))}
      media={media} presets={Object.entries(PRESETS).map(([id, x]) => ({ id, label: x.label }))} /> : <Panel className="hidden h-fit xl:block"><Empty title="Choose or create a commercial">The editor shows its scenes, layers, audio, subtitles and translations here.</Empty></Panel>}
  </div>;
}
