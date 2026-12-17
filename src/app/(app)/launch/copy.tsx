"use client";
import { useState } from "react";
import { Button } from "@/components/ui";

export function CopyText({ text }: { text: string }) {
  const [done, setDone] = useState(false);
  return (
    <span className="flex flex-wrap items-center gap-2">
      <code className="break-all rounded-[8px] bg-black/40 px-2 py-1 text-xs">{text}</code>
      <Button size="sm" onClick={async () => { await navigator.clipboard.writeText(text); setDone(true); setTimeout(() => setDone(false), 2000); }}>{done ? "Copied" : "Copy"}</Button>
    </span>
  );
}
