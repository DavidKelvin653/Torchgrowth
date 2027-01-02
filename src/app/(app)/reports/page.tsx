import { requireWs } from "@/lib/page";
import { ReportsView } from "./view";

export const metadata = { title: "Daily Growth Reports" };
export default async function ReportsPage({ searchParams }: { searchParams: Promise<{ date?: string }> }) { const { ws } = await requireWs(); return <ReportsView ws={ws} date={(await searchParams).date} base="/reports" />; }
