import type { Metadata } from "next";
import { PrivacyNotice } from "@/components/privacy-notice";
import { fmtDate } from "@/components/ui";
import { SupportLine } from "@/components/support-line";
import { current } from "@/domain/privacy";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Privacy" };
export default async function TorchPrivacy() {
  const n = await current(null);
  return <main>{n ? <PrivacyNotice title="Privacy in Torch Growth" body={n.body} date={fmtDate(n.published_at, "Africa/Lagos", false)} /> : <div className="mx-auto max-w-2xl px-5 py-12"><h1 className="text-3xl font-bold">Privacy in Torch Growth</h1><p className="mt-3">This notice is being prepared and is not published yet.</p><SupportLine /></div>}</main>;
}
