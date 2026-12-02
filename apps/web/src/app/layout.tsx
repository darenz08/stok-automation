import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "HOME DIGITAL — Portal Klaim Produk Digital",
  description:
    "Portal HOME DIGITAL untuk mengambil produk digital dengan token atau tautan klaim.",
  robots: {
    index: false,
    follow: false,
  },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="id" suppressHydrationWarning>
      <body className="min-h-screen antialiased">{children}</body>
    </html>
  );
}
