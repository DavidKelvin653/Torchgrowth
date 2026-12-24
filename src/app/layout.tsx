import type { Metadata, Viewport } from "next";
import { cookies, headers } from "next/headers";
import { SITE_HEADER } from "@/lib/domain-routing";
import "./globals.css";
import { ServiceWorkerRegistration } from "@/components/pwa";

const torch: Metadata = {
  title: { default: "Torch Growth", template: "%s · Torch Growth" },
  description: "The CEO's Dream Engine: an AI team that researches, prepares, executes with your approval, and measures.",
  manifest: "/manifest.webmanifest",
  icons: { icon: "/icon.svg", apple: "/icons/apple-touch-icon.png" },
  appleWebApp: { capable: true, title: "Torch", statusBarStyle: "black-translucent" },
};

/** On a customer's own domain nothing may mention Torch, including pages that do not exist. */
export async function generateMetadata(): Promise<Metadata> {
  return (await headers()).get(SITE_HEADER) ? { title: "Page not found", other: { "torch-public": "1" } } : torch;
}

export const viewport: Viewport = { themeColor: [{ media: "(prefers-color-scheme: light)", color: "#f7f6f4" }, { media: "(prefers-color-scheme: dark)", color: "#0B0D10" }], width: "device-width", initialScale: 1 };

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const theme = (await cookies()).get("tg_theme")?.value;
  return (
    <html lang="en" data-theme={theme === "light" || theme === "system" ? theme : "dark"} suppressHydrationWarning>
      <body className="min-h-dvh">{children}<ServiceWorkerRegistration /></body>
    </html>
  );
}
