import { requireWs } from "@/lib/page";
import { CalendarView } from "./view";

export const metadata = { title: "Calendar" };
export default async function CalendarPage({ searchParams }: { searchParams: Promise<{ m?: string }> }) { const { ws } = await requireWs(); return <CalendarView ws={ws} m={(await searchParams).m} base="/calendar" />; }
