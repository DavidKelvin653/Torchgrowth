import type { NextRequest } from "next/server";
import { z } from "zod";
import { publicForm } from "@/lib/public-form";
import { landing, setPassword } from "@/domain/signup";

export const POST = (req: NextRequest) => publicForm(req, "password", async (raw) => {
  const b = z.object({ token: z.string().min(20).max(200), password: z.string().max(500) }).strict().parse(raw), r = await setPassword(b.token, b.password);
  return { ...r, to: await landing(r.userId) };
});
