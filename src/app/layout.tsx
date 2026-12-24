import type { Metadata, Viewport } from "next";
import { cookies } from "next/headers";
import "./globals.css";
import { ServiceWorkerRegistration } from "@/components/pwa";

export const metadata: Metadata = {
  title: { default: "Torch Growth", template: "%s · Torch Growth" },
  description: "The CEO's Dream Engine: an AI team that researches, prepares, executes with your approval, and measures.",
  manifest: "/manifest.webmanifest",
  icons: { icon: "/icon.svg", apple: "/icons/apple-touch-icon.png" },
  appleWebApp: { capable: true, title: "Torch", statusBarStyle: "black-translucent" },
};

export const viewport: Viewport = { themeColor: [{ media: "(prefers-color-scheme: light)", color: "#f7f6f4" }, { media: "(prefers-color-scheme: dark)", color: "#0B0D10" }], width: "device-width", initialScale: 1 };

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const theme = (await cookies()).get("tg_theme")?.value;
  return (
    <html lang="en" data-theme={theme === "light" || theme === "system" ? theme : "dark"} suppressHydrationWarning>
      <body className="min-h-dvh">{children}<ServiceWorkerRegistration /></body>
    </html>
  );
}
