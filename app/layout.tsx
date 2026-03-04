import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "CloseReader",
  description: "PDF highlight to ask or explain, with chat context attachments.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body className="antialiased">{children}</body>
    </html>
  );
}
