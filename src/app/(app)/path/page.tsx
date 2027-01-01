import { redirect } from "next/navigation";
import { requireWs } from "@/lib/page";
import { currentStudio } from "@/domain/studios";
import { view } from "@/path/path";
import { Discovery } from "./discovery";
import { Path } from "./path";

export const metadata = { title: "Your path" };

/** From no idea to a first customer, one small step a day. It works without an account, money or an AI model. */
export default async function PathPage() {
  const { ws, user } = await requireWs(), { on } = await currentStudio(user.id); if (!on) redirect("/");
  const v = await view({ ws: ws.id, user: user.id, tz: ws.timezone });
  return v.path && !v.asking ? <Path path={v.path} before={v.before} tz={ws.timezone} /> : <Discovery start={v.asking?.answers ?? {}} canKeep={v.asking?.canKeep ?? false} before={v.before} tz={ws.timezone} />;
}
