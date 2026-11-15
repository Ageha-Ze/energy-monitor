import type { Metadata, Viewport } from "next";
import { AppShell } from "@/components/AppShell";
import { LiveProvider } from "@/components/LiveProvider";
import "./globals.css";

export const metadata: Metadata = {
  title: {
    default: "Monitor Daya DC 12 V",
    template: "%s | Monitor Daya DC 12 V",
  },
  description: "Dashboard monitoring sistem distribusi daya dan cadangan baterai DC 12 V, hanya baca.",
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
