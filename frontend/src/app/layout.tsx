import type { Metadata, Viewport } from "next";
import { Figtree } from "next/font/google";

import "./globals.css";

const figtree = Figtree({ subsets: ["latin"], variable: "--font-figtree" });

const title = "TrailSight: one stop for hike planning";
const description =
  "Summit, middle and base forecasts, warnings, closures and trail conditions from official sources, on one map. Free, with no account.";

/**
 * Messaging apps show a picture next to a shared link, but only from a full address. The site can
 * move to another domain, so that address is set when it is built.
 */
const siteUrl = process.env.NEXT_PUBLIC_SITE_URL?.replace(/\/$/, "");
const preview = siteUrl && {
  url: `${siteUrl}/preview.png`,
  width: 1200,
  height: 630,
  alt: "TrailSight",
};

export const metadata: Metadata = {
  title,
  description,
  openGraph: {
    title,
    description,
    siteName: "TrailSight",
    type: "website",
    ...(preview && { images: [preview] }),
  },
  twitter: { card: "summary_large_image", ...(preview && { images: [preview] }) },
};
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#0b121b",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={figtree.variable} suppressHydrationWarning>
      <body className="font-sans">{children}</body>
    </html>
  );
}
