import { q } from "@/lib/db";
import { env } from "@/lib/env";
import { Card, CardTitle, Empty, PageHeader } from "@/components/ui";
import { AssetCard, ProductEditor, UploadForm } from "./library";


/** What is sold, and the pictures, videos and sounds that may be used. */
export async function LibraryView({ ws, head = true }: { ws: { id: string }; head?: boolean }) {
  const products = await q<{ id: string; name: string; kind: string; approved_description: string; approved_facts: string[]; purchase_url: string | null; url_confirmed_at: Date | null; price: string | null; currency: string | null; cover_asset_id: string | null; facts_version: number }>(
    `SELECT * FROM products WHERE workspace_id=$1 AND status='ACTIVE' ORDER BY created_at`, [ws.id]);
  const assets = await q<{ id: string; kind: string; original_name: string | null; mime: string; width: number | null; height: number | null; duration_ms: number | null; byte_size: string; validation_status: string; validation_error: string | null; rights_confirmed: boolean; template_id: string | null }>(
    `SELECT id, kind, original_name, mime, width, height, duration_ms, byte_size, validation_status, validation_error, rights_confirmed, template_id FROM assets WHERE workspace_id=$1 AND deleted_at IS NULL AND COALESCE(template_id,'') <> 'carousel-slide' ORDER BY created_at DESC LIMIT 120`, [ws.id]);
  const images = assets.filter((a) => a.kind === "image" && a.validation_status === "VALID").map((a) => ({ id: a.id, name: a.original_name ?? "image" }));
  const e = env();
  return (
    <>
      {head && <PageHeader title="Products & Media" subtitle="Approved product facts and media are the only material automated content may use." />}
      <div className="grid gap-4 xl:grid-cols-2">
        <section aria-labelledby="products-h" className="space-y-4">
          <h2 id="products-h" className="text-lg font-bold">Products</h2>
          {products.map((p) => (
            <ProductEditor key={p.id} images={images} product={{ id: p.id, name: p.name, kind: p.kind, description: p.approved_description, facts: p.approved_facts, url: p.purchase_url, urlConfirmed: Boolean(p.url_confirmed_at), price: p.price, currency: p.currency, coverAssetId: p.cover_asset_id }} />
          ))}
          <ProductEditor images={images} product={null} />
        </section>
        <section aria-labelledby="media-h" className="space-y-4">
          <h2 id="media-h" className="text-lg font-bold">Media</h2>
          <Card>
            <CardTitle title="Upload" subtitle={`Images: PNG/JPEG/WebP up to ${Math.round(e.MAX_IMAGE_BYTES / 1048576)} MB. Video: MP4/MOV up to ${Math.round(e.MAX_VIDEO_BYTES / 1048576)} MB, 3s–10min (converted to H.264/AAC MP4 if needed). Music for template videos: MP3/WAV/M4A up to 20 MB, only if you own or license it.`} />
            <UploadForm />
          </Card>
          {assets.length ? <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">{assets.map((a) => <AssetCard key={a.id} a={a} />)}</div> : <Empty title="No media yet">Upload book covers, promotional images or videos.</Empty>}
        </section>
      </div>
    </>
  );
}
