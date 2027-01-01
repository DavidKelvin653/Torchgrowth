"use client";
import { useEffect } from "react";
import { checkLook } from "@/lib/phone";

/** Takes the kept look at "At a glance" off this phone when it is not this person's, or no longer theirs to see. */
export function LookGuard({ user, workspaces }: { user: string | null; workspaces: string[] }) {
  const ids = workspaces.join(); useEffect(() => checkLook(user, ids ? ids.split(",") : []), [user, ids]); return null;
}
