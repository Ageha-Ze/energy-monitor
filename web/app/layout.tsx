import type { Metadata, Viewport } from "next";
import { AppShell } from "@/components/AppShell";
import { LiveProvider } from "@/components/LiveProvider";
import "./globals.css";

const SITE_NAME = "Panel Datacenter";
const DESCRIPTION = "Dashboard monitoring panel simulasi datacenter: suhu, kelembaban, kipas, MCB, dan power meter. Hanya baca.";
const DEFAULT_SITE_URL = "https://energy-monitor-delta.vercel.app";

/** Absolute base for link previews. The image itself comes from the app/opengraph-image.png file convention. */
function siteUrl(): URL {
  try {
    return new URL(process.env.NEXT_PUBLIC_SITE_URL || DEFAULT_SITE_URL);
  } catch {
    return new URL(DEFAULT_SITE_URL);
  }
}

export const metadata: Metadata = {
  metadataBase: siteUrl(),
  title: {
    default: SITE_NAME,
    template: `%s | ${SITE_NAME}`,
  },
  description: DESCRIPTION,
  openGraph: {
    title: SITE_NAME,
    description: DESCRIPTION,
    siteName: SITE_NAME,
    locale: "id_ID",
    type: "website",
    url: "/",
  },
  twitter: {
    card: "summary_large_image",
    title: SITE_NAME,
    description: DESCRIPTION,
  },
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#1572ae" },
    { media: "(prefers-color-scheme: dark)", color: "#0c1b29" },
  ],
};

// Applies the saved or system theme and the sidebar state before first paint to avoid a flash.
const bootScript = `(function(){try{var d=document.documentElement;var t=localStorage.getItem('emon-theme');var k=t?t==='dark':window.matchMedia('(prefers-color-scheme: dark)').matches;d.classList.toggle('dark',k);if(localStorage.getItem('emon-nav')==='collapsed')d.dataset.nav='collapsed';}catch(e){}})();`;

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="id" className="h-full antialiased" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: bootScript }} />
      </head>
      <body className="min-h-full bg-bg font-sans text-ink">
        <LiveProvider>
          <AppShell>{children}</AppShell>
        </LiveProvider>
      </body>
    </html>
  );
}
