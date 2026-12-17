import type { Metadata, Viewport } from "next";
import "./globals.css";
import { ServiceWorkerRegistration } from "@/components/pwa";

export const metadata: Metadata = {
  title: { default: "Torch Growth", template: "%s · Torch Growth" },
  description: "Organic LinkedIn publishing with real evidence.",
  manifest: "/manifest.webmanifest",
  icons: { icon: "/icon.svg", apple: "/icons/apple-touch-icon.png" },
  appleWebApp: { capable: true, title: "Torch", statusBarStyle: "black-translucent" },
};

export const viewport: Viewport = { themeColor: "#0B0D10", width: "device-width", initialScale: 1 };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-dvh">{children}<ServiceWorkerRegistration /></body>
    </html>
  );
}
