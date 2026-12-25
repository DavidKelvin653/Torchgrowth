import type { NextRequest } from "next/server";
import { publicForm } from "@/lib/public-form";
import { createAccount } from "@/domain/signup";

/** Works only with a link made by the owner of this installation. */
export const POST = (req: NextRequest) => publicForm(req, "signup", async (b) => ({ ...(await createAccount(b)), to: "/start" }));
