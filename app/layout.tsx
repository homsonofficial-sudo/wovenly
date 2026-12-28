import type { Metadata } from "next";
import { Geist, JetBrains_Mono } from "next/font/google";
import "./globals.css";

const geistSans = Geist({ variable: "--font-geist-sans", subsets: ["latin"] });
const jetbrainsMono = JetBrains_Mono({
  variable: "--font-jetbrains-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  metadataBase: new URL(
    process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000",
  ),
  title: {
    default: "Wovenly — Weave words into websites",
    template: "%s · Wovenly",
  },
  description:
    "Describe the website you want in plain words. Wovenly plans it, builds real editable code, and lets you refine it by asking — then export everything you own.",
  openGraph: {
    title: "Wovenly — Weave words into websites",
    description:
      "Describe it. Watch it weave. Ship it. A website workspace where your words become a real, editable website you own.",
    type: "website",
    siteName: "Wovenly",
  },
  twitter: {
    card: "summary_large_image",
    title: "Wovenly — Weave words into websites",
    description:
      "Describe the website you want. Get a real, editable website — not a screenshot, not a locked template.",
  },
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html
      lang="en"
      className={`${geistSans.variable} ${jetbrainsMono.variable} h-full antialiased`}
    >
      <body className="flex min-h-full flex-col bg-background text-foreground">
        {children}
      </body>
    </html>
  );
}
