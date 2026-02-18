import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Leftover Loop",
  description: "Neighborhood leftover exchange with serving-based credits.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
