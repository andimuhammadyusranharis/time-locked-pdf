import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Time-Locked PDF",
  description: "Share PDFs behind time-based rotating access codes.",
  robots: { index: false, follow: false },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen">{children}</body>
    </html>
  );
}
