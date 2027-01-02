import { requireWs } from "@/lib/page";
import { LibraryView } from "./view";

export const metadata = { title: "Products & Media" };
export default async function LibraryPage() { const { ws } = await requireWs(); return <LibraryView ws={ws} />; }
