import { redirect } from "next/navigation";
import { PageHeader } from "@/components/ui";
import { requireWs } from "@/lib/page";
import { studiosOn } from "@/domain/studios";
import { choices, glance } from "@/glance/glance";
import { Glance } from "./glance";

export const metadata = { title: "At a glance" };

export default async function GlancePage() {
  const { user } = await requireWs(); if (!(await studiosOn())) redirect("/");
  const [now, pick] = await Promise.all([glance(user.id), choices(user.id)]);
  return <><PageHeader title="At a glance" subtitle="What matters now, from any of your businesses. Only you see this page." /><Glance first={now} pick={pick} /></>;
}
