import type { Metadata } from "next";
import { GeistSans } from "geist/font/sans";
import { GeistMono } from "geist/font/mono";
import "./globals.css";
import { ThemeProvider } from "@/components/ThemeProvider";

export const metadata: Metadata = {
  title: "Twiggy Genie | Food that fits your diet, ordered by chat",
  description:
    "Tell Genie your budget, time and allergies. It builds the cart from 120 demo restaurants across 6 cities and waits for your yes.",
  openGraph: {
    title: "Twiggy Genie",
    description:
      "Tell Genie your budget, time and allergies. It builds the cart and waits for your yes.",
    type: "website",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      className={`${GeistSans.variable} ${GeistMono.variable} dark`}
      suppressHydrationWarning
    >
      <body className="min-h-screen antialiased">
        <a
          href="#main-content"
          className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-lg focus:bg-[var(--bg-accent)] focus:px-3 focus:py-2 focus:text-[var(--text-on-accent)]"
        >
          Skip to content
        </a>
        <ThemeProvider>{children}</ThemeProvider>
      </body>
    </html>
  );
}
