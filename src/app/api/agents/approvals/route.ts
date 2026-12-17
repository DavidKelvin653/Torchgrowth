import { authed, wsOf } from "@/lib/api";
import { listApprovals } from "@/agents/guardian";

export const GET = authed(async ({ req, user }) => ({ approvals: await listApprovals((await wsOf(req, user)).id, req.nextUrl.searchParams.get("status") === "all" ? "all" : "pending") }));
