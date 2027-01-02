import { requireWs } from "@/lib/page";
import { AttributionView } from "./view";

export const metadata = { title: "Campaign Intelligence" };
export default async function Attribution({ searchParams }: { searchParams: Promise<{ model?: string; days?: string }> }) { const { ws } = await requireWs(); return <AttributionView ws={ws} sp={await searchParams} base="/attribution" />; }
