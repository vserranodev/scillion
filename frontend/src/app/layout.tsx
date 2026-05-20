import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";
import "@assistant-ui/react-ui/styles/markdown.css";
import "@/lib/utils";
import { OnboardingProvider } from "@/lib/components/onboarding";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "Scillion — Causal Dynamics Engine",
  description: "Causal dynamics engine for building, simulating, and optimizing complex models — vectorized and autodifferentiable",
  keywords: ["causal dynamics", "causal modeling", "simulation", "optimization"],
  authors: [{ name: "Scillion Team" }],
  openGraph: {
    title: "Scillion",
    description: "Causal dynamics engine for modeling, simulation, and optimization",
    url: "https://scillion.com",
    siteName: "Scillion",
    images: [
      {
        url: "/favicon.png",
        width: 512,
        height: 512,
        alt: "Scillion - Causal Dynamics Engine",
      },
    ],
    type: "website",
  },
  twitter: {
    card: "summary_large_image",
    title: "Scillion",
    description: "Causal dynamics engine — modeling & optimization",
    images: ["/favicon.png"],
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" data-theme="dark" suppressHydrationWarning className="overflow-x-hidden">
      <head>
        {/* eslint-disable-next-line @next/next/no-before-interactive-script-outside-document */}
        <script dangerouslySetInnerHTML={{ __html: `(function(){var t=localStorage.getItem('scillion_theme')||'dark';document.documentElement.setAttribute('data-theme',t);})();` }} />
      </head>
      <body
        className={`${geistSans.variable} ${geistMono.variable} antialiased overflow-x-hidden`}
      >
        <OnboardingProvider>{children}</OnboardingProvider>
      </body>
    </html>
  );
}
