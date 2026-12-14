"use client";
import { useApi } from "@/components/client";

export function LogoutButton() {
  const api = useApi();
  return (
    <button className="mt-1 min-h-9 text-ember hover:underline" onClick={async () => { await api("/api/auth/logout", { method: "POST" }); window.location.href = "/login"; }}>
      Sign out
    </button>
  );
}
