import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Demo Cafe — Digital Stamp Card",
  description: "Collect 10 stamps in Google Wallet and get a free coffee at Demo Cafe.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body className="min-h-screen antialiased">{children}</body>
    </html>
  );
}
