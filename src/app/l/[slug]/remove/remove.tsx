"use client";
import { useState } from "react";
import { Button } from "@/components/ui";

export function RemoveButton({ slug, token }: { slug: string; token: string }) {
  const [state, setState] = useState<"idle" | "busy" | "removed" | "missing">("idle");
  if (state === "removed") return <p role="status" className="text-ok">Done. You have been removed.</p>;
  if (state === "missing") return <p role="status">Nothing to remove: this sign-up was already deleted or the link is invalid.</p>;
  return <Button variant="primary" disabled={state === "busy"} onClick={() => { setState("busy"); void fetch(`/api/public/launch/${slug}/remove`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ token }) })
    .then((r) => r.json() as Promise<{ removed?: boolean }>).then((j) => setState(j.removed ? "removed" : "missing")).catch(() => setState("idle")); }}>Remove me</Button>;
}
