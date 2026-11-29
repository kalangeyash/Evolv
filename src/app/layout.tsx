import type { Metadata, Viewport } from "next";
import { Bricolage_Grotesque, Hanken_Grotesk } from "next/font/google";
import "./globals.css";
import { Providers, themeBootScript } from "@/components/providers";
import { AppFrame } from "@/components/auth/app-frame";
import { contentSecurityPolicy } from "@/lib/security/csp";

// Production only: the dev server needs eval for hot reload.
const CSP = process.env.NODE_ENV === "production" ? contentSecurityPolicy(process.env.NEXT_PUBLIC_SUPABASE_URL) : null;

const bricolage = Bricolage_Grotesque({ subsets: ["latin"], variable: "--font-bricolage", display: "swap" });
const hanken = Hanken_Grotesk({ subsets: ["latin"], variable: "--font-hanken", display: "swap" });

const BASE = process.env.NEXT_PUBLIC_BASE_PATH ?? "";

export const metadata: Metadata = {
  title: { default: "EVOLV — Your Body. Your Data. Your Evolution.", template: "%s — EVOLV" },
  description: "EVOLV is a private, cloud-synced personal fitness and nutrition intelligence platform.",
  applicationName: "EVOLV",
  manifest: `${BASE}/manifest.webmanifest`,
  appleWebApp: { capable: true, title: "EVOLV", statusBarStyle: "black-translucent" },
  formatDetection: { telephone: false },
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  themeColor: "#0b0c0b",
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en-IN" className={`dark ${bricolage.variable} ${hanken.variable}`} suppressHydrationWarning>
      <head>
        {CSP ? <meta httpEquiv="Content-Security-Policy" content={CSP} /> : null}
        <meta name="referrer" content="strict-origin-when-cross-origin" />
        <script dangerouslySetInnerHTML={{ __html: themeBootScript }} />
      </head>
      <body>
        <Providers>
          <AppFrame>{children}</AppFrame>
        </Providers>
      </body>
    </html>
  );
}
