import { AppError } from "@/lib/errors";
import { normalizeCaption, normalizeHashtags } from "./validate";
import type { Angle, BrandKit, GeneratedContent, ProductFacts } from "./types";

/**
 * Deterministic, no-model copywriter. It only recombines owner-approved text (product name,
 * approved description, approved facts, approved tips, CTA). It never invents claims, prices,
 * testimonials or quotes. `variant` selects which approved fact/tip to feature.
 */
export function templateContent(product: ProductFacts, brand: BrandKit, angle: Angle, variant = 0): GeneratedContent {
  const facts = product.approvedFacts.map((f) => f.trim()).filter(Boolean);
  const desc = product.approvedDescription.trim();
  if (!facts.length && !desc) throw new AppError("MISSING_FACTS", `Add an approved description or facts for "${product.name}" before generating content`, 422);
  const pick = <T,>(arr: T[]) => arr[((variant % arr.length) + arr.length) % arr.length]!;
  const fact = facts.length ? pick(facts) : desc;
  const tips = (brand.approvedTips ?? []).filter(Boolean);
  const cta = (brand.defaultCta || (product.kind === "book" ? "Get the book" : product.kind === "course" ? "Join the masterclass" : "Learn more")).slice(0, 40);
  const noun = product.kind === "book" ? "book" : product.kind === "course" ? "masterclass" : "offer";
  const link = product.purchaseUrl && product.urlConfirmed ? "Details here:" : "";
  const hashtags = normalizeHashtags(brand.defaultHashtags ?? []);
  const firstSentence = (s: string) => (s.match(/^[^.!?]+[.!?]?/)?.[0] ?? s).trim();
  const short = (s: string, n: number) => (s.length <= n ? s : s.slice(0, s.lastIndexOf(" ", n - 1) > 20 ? s.lastIndexOf(" ", n - 1) : n - 1) + "…");

  let c: Omit<GeneratedContent, "hashtags" | "benefits"> & { benefits?: string[] };
  switch (angle) {
    case "educational-insight":
      c = {
        caption: `${fact}\n\n${desc && desc !== fact ? desc + "\n\n" : ""}This is one of the ideas covered in ${product.name}. ${link}`,
        headline: short(firstSentence(fact), 90),
        subheadline: `From ${product.name}`,
        cta,
        templateId: "educational-tip",
      };
      break;
    case "practical-tip": {
      const tip = tips.length ? pick(tips) : fact;
      c = {
        caption: `Practical tip: ${tip}\n\nSmall habits like this compound. ${product.name} goes deeper. ${link}`,
        headline: short(firstSentence(tip), 90),
        subheadline: tips.length && facts.length ? short(pick(facts), 200) : "",
        cta,
        templateId: "educational-tip",
      };
      break;
    }
    case "problem-solution":
      c = {
        caption: `${desc || fact}\n\nWhat ${product.name} helps with:\n${facts.slice(0, 3).map((f) => `• ${f}`).join("\n")}\n\n${link}`,
        headline: short(product.name, 80),
        subheadline: short(firstSentence(desc || fact), 200),
        benefits: facts.slice(0, 3).map((f) => short(f, 85)),
        cta,
        templateId: product.hasCover ? "product-offer" : "educational-tip",
      };
      break;
    case "book-feature":
      c = {
        caption: `Featured ${noun}: ${product.name}\n\n${desc || fact}\n\n${link}`,
        headline: short(product.name, 80),
        subheadline: short(firstSentence(desc || fact), 200),
        cta,
        templateId: product.hasCover ? "book-spotlight" : "educational-tip",
      };
      break;
    case "factual-offer": {
      const priceLine = product.price && product.currency ? `\n\nPrice: ${product.currency} ${product.price}` : "";
      c = {
        caption: `${product.name}\n\n${desc || fact}${priceLine}\n\n${link}`,
        headline: short(product.name, 80),
        subheadline: short(firstSentence(desc || fact), 200),
        benefits: facts.slice(0, 3).map((f) => short(f, 85)),
        cta,
        templateId: "product-offer",
      };
      break;
    }
    case "professional-cta":
      c = {
        caption: `If you are working on this area, ${product.name} may be useful.\n\n${fact}\n\n${cta}. ${link}`,
        headline: short(firstSentence(fact), 90),
        subheadline: `${product.name}`,
        cta,
        templateId: product.hasCover ? "book-spotlight" : "educational-tip",
      };
      break;
    case "product-benefit":
    default:
      c = {
        caption: `Why ${product.name}?\n\n${fact}\n\n${desc && desc !== fact ? desc + "\n\n" : ""}${link}`,
        headline: short(firstSentence(fact), 90),
        subheadline: `${product.name}`,
        cta,
        templateId: product.hasCover ? "book-spotlight" : "educational-tip",
      };
  }
  if (c.templateId === "product-offer" && !(c.benefits?.length)) c.templateId = "educational-tip";
  return { ...c, caption: normalizeCaption(c.caption), hashtags, benefits: c.benefits ?? [], subheadline: c.subheadline ?? "", cta: c.cta ?? cta };
}
