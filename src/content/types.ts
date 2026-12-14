import { z } from "zod";
import { TEMPLATES } from "@/media/graphics";

export const ANGLES = ["educational-insight", "product-benefit", "practical-tip", "problem-solution", "book-feature", "factual-offer", "professional-cta"] as const;
export type Angle = (typeof ANGLES)[number];

export type ProductFacts = {
  id: string;
  name: string;
  kind: string;
  approvedDescription: string;
  approvedFacts: string[];
  purchaseUrl: string | null;
  urlConfirmed: boolean;
  price: string | null;
  currency: string | null;
  hasCover: boolean;
  factsVersion: number;
};

export type BrandKit = {
  brandName: string;
  audience?: string;
  tone?: string;
  defaultCta?: string;
  defaultHashtags?: string[];
  forbiddenClaims?: string[];
  approvedTips?: string[];
  accentColor?: string;
};

/** Structured content. Destination URL, author, workspace, schedule and spend are NOT part of it. */
export const GeneratedContent = z.object({
  caption: z.string().min(1).max(2600),
  hashtags: z.array(z.string().max(40)).max(8).default([]),
  headline: z.string().min(1).max(120),
  subheadline: z.string().max(220).optional().default(""),
  benefits: z.array(z.string().max(90)).max(3).optional().default([]),
  cta: z.string().max(40).optional().default("Learn more"),
  templateId: z.enum(TEMPLATES),
});
export type GeneratedContent = z.infer<typeof GeneratedContent>;
