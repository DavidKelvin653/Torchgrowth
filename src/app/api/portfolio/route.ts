import { authed } from "@/lib/api";
import { portfolio } from "@/domain/brands";

// Only brands (workspaces) this user is a member of.
export const GET = authed(async ({ user }) => portfolio(user.id));
