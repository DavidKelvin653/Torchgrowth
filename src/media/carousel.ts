import { renderGraphic, type GraphicInput } from "./graphics";

export const CAROUSEL_VERSION = 1;
export const MAX_SLIDES = 10;

export type CarouselInput = {
  brandName: string;
  accentColor?: string;
  title: string;
  subtitle?: string;
  points: string[];
  cta?: string;
  footerUrl?: string;
  coverPath?: string | null;
};

/** Slide plan: cover, one slide per approved point (numbered), closing call to action. */
export function carouselSlides(i: CarouselInput): GraphicInput[] {
  const base = { brandName: i.brandName, accentColor: i.accentColor, footerUrl: i.footerUrl };
  const points = i.points.map((p) => p.trim()).filter(Boolean).slice(0, MAX_SLIDES - 2);
  if (points.length < 1) throw new Error("A carousel needs at least one point");
  return [
    i.coverPath
      ? { ...base, templateId: "book-spotlight", headline: i.title, subheadline: i.subtitle, cta: "Swipe →", coverPath: i.coverPath }
      : { ...base, templateId: "educational-tip", valign: "center", label: "Swipe →", headline: i.title, subheadline: i.subtitle },
    ...points.map((p, k): GraphicInput => ({ ...base, templateId: "educational-tip", valign: "center", label: `${k + 1} / ${points.length}`, headline: p })),
    { ...base, templateId: "educational-tip", valign: "center", label: "Next step", headline: i.cta?.trim() || "Learn more", subheadline: i.title },
  ];
}

/** Renders every slide (text overflow is rejected, covers never distorted) and assembles a PDF. */
export async function renderCarousel(i: CarouselInput): Promise<{ pdf: Buffer; slides: Buffer[]; pages: number }> {
  const slides: Buffer[] = [];
  for (const s of carouselSlides(i)) slides.push((await renderGraphic(s)).png);
  // Loaded on demand: pdfkit reads its font metrics from disk at import time.
  const { default: PDFDocument } = await import("pdfkit");
  const doc = new PDFDocument({ size: [1080, 1080], margin: 0, autoFirstPage: false, info: { Title: i.title.slice(0, 200), Author: i.brandName.slice(0, 100), Creator: "Torch Growth" } });
  const chunks: Buffer[] = [];
  const done = new Promise<Buffer>((resolve, reject) => {
    doc.on("data", (c: Buffer) => chunks.push(c));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
  });
  for (const png of slides) {
    doc.addPage();
    doc.image(png, 0, 0, { width: 1080, height: 1080 });
  }
  doc.end();
  return { pdf: await done, slides, pages: slides.length };
}
