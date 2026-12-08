import type { Metadata } from "next";
import { ORG_NAME } from "@/lib/org";
import "./globals.css";
import { Providers } from "./providers";
import Nav from "@/components/Nav";

export const metadata: Metadata = {
  title: `${ORG_NAME} Timesheets`,
  description:
    "Time and effort reporting compliant with 2 CFR 200.430",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen bg-slate-50 text-slate-900 antialiased">
        <Providers>
          <Nav />
          <main className="mx-auto max-w-7xl px-4 py-6">{children}</main>
        </Providers>
      </body>
    </html>
  );
}
