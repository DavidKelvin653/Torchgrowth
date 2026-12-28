import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PrivacyNotice } from "@/components/privacy-notice";
import { fmtDate } from "@/components/ui";
import { publicNotice } from "@/domain/privacy";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: { absolute: "Privacy" }, robots: { index: false }, other: { "torch-public": "1" } };
/** The notice of one business for its customers. */
export default async function BusinessPrivacy({ params }: { params: Promise<{ id: string }> }) {
  const n = await publicNotice((await params).id); if (!n) notFound();
  return <main className="min-h-dvh bg-[#f5f4f1] text-[#17181b]"><PrivacyNotice title={`Privacy at ${n.name}`} body={n.body} date={fmtDate(n.published_at, "Africa/Lagos", false)} /></main>;
}
