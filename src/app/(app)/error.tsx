"use client";
import Link from "next/link";
import { useEffect } from "react";
import { useApi } from "@/components/client";
import { Button } from "@/components/ui";

/** The menu stays, so a broken page is never a dead end. The owner of this installation hears about it. */
export default function Broken({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const api = useApi();
  // With a digest the server already knows it.
  useEffect(() => { if (!error.digest) void api("/api/errors", { body: { page: location.pathname.slice(0, 200), message: String(error.message).slice(0, 1000) } }).catch(() => undefined); }, [api, error]);
  return <div className="max-w-xl py-10"><h1 className="text-2xl font-bold">This page did not open</h1><p className="mt-2 text-muted">What you saved before is still there. Torch has reported the problem by itself.</p>
    <div className="mt-6 flex flex-wrap items-center gap-4"><Button variant="primary" onClick={() => reset()}>Try again</Button><Link className="inline-flex min-h-11 items-center underline underline-offset-2" href="/help">Ask for help</Link><a className="inline-flex min-h-11 items-center underline underline-offset-2" href="/status">See if Torch works</a></div>
    {error.digest && <p className="mt-6 text-sm text-muted">Reference {error.digest}</p>}</div>;
}
