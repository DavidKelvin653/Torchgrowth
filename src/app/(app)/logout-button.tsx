"use client";
import { useSignOut } from "@/components/drafts";

export function LogoutButton() {
  const out = useSignOut();
  return <button className="mt-1 min-h-9 text-ember hover:underline" onClick={() => void out()}>Sign out</button>;
}
