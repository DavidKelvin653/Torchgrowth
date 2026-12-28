import { z } from "zod";
import { authed, body, limit } from "@/lib/api";
import { remember } from "@/ops/errors";

/** A page that broke in the browser of someone signed in. The text is cleaned before it is kept. */
export const POST = authed(async ({ req, user }) => {
  await limit(user, "problem report", 20, 3600);
  const b = await body(req, z.object({ page: z.string().max(200), message: z.string().max(1000) }).strict());
  await remember(`screen ${b.page}`, b.message);
});
