import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

function resolvePublicSiteUrl(): string {
  const explicit = process.env.NEXT_PUBLIC_SITE_URL?.trim();
  if (explicit) return explicit.replace(/\/+$/, "");

  const prodHost = process.env.VERCEL_PROJECT_PRODUCTION_URL?.trim();
  if (prodHost) return `https://${prodHost.replace(/^https?:\/\//, "")}`;

  if (process.env.NODE_ENV === "development") {
    return "http://localhost:3000";
  }
  return "https://sigap-magma.vercel.app";
}

export const metadata: Metadata = {
  metadataBase: new URL(resolvePublicSiteUrl()),
  title: "SIGAP MAGMA — Peta Kebencanaan & Analisis Zona Aman",
  description:
    "Sistem informasi geospasial kebencanaan real-time untuk analisis jarak bahaya, poligon KRB PVMBG, dan navigasi titik aman terdekat.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="id"
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col">{children}</body>
    </html>
  );
}
