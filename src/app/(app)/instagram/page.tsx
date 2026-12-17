import { Camera } from "lucide-react";
import { requireWs } from "@/lib/page";
import { Card, CardTitle, CapabilityBadge, PageHeader } from "@/components/ui";

export const metadata = { title: "Instagram Studio" };

/** Honest status page until the Instagram integration is verified against Meta's documentation. */
export default async function InstagramStudio() {
  await requireWs();
  return (
    <>
      <PageHeader title="Instagram Studio" subtitle="Images, Reels and carousels for an Instagram professional account through Meta's official Instagram API." />
      <Card className="mb-4">
        <CardTitle icon={<Camera size={20} />} title="Integration status" action={<CapabilityBadge status="unavailable" label="Not available yet" />} />
        <p className="text-sm text-muted">Publishing to Instagram is not enabled in this build. It will be turned on only after the integration has been checked against Meta&apos;s current documentation and tested. Nothing here posts anything.</p>
      </Card>
      <Card>
        <CardTitle title="What you will need" />
        <ul className="list-disc space-y-1.5 pl-5 text-sm text-muted">
          <li>An Instagram <b className="text-fg">professional</b> account (Business or Creator).</li>
          <li>A Meta developer app with the Instagram product (Instagram API with Instagram Login) and the permissions <code>instagram_business_basic</code>, <code>instagram_business_content_publish</code> and, for analytics, <code>instagram_business_manage_insights</code>. Using them with other people&apos;s accounts requires Meta App Review.</li>
          <li>The always-on HTTPS server: Instagram downloads each image or video from a public URL, which Torch Growth provides as a signed link that expires within an hour.</li>
        </ul>
      </Card>
    </>
  );
}
