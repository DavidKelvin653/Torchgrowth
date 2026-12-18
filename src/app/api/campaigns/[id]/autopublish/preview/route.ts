import { z } from "zod";
import { authed, wsOf } from "@/lib/api";
import { previewAuthorization } from "@/domain/autopublish";

export const POST = authed<{ id: string }>(async ({ req, user, params }) => previewAuthorization((await wsOf(req, user)).id, z.string().uuid().parse(params.id), await req.json().catch(() => null)));
