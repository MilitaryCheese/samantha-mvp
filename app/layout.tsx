import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";
import { cn } from "@/lib/utils";

const geistSans = Geist({ variable: "--font-sans", subsets: ["latin"] });
const geistMono = Geist_Mono({ variable: "--font-geist-mono", subsets: ["latin"] });

export const metadata: Metadata = {
  title: { default: "Samantha", template: "%s · Samantha" },
  description: "Medical document filing for Australian general practice.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en-AU" className={cn("h-full antialiased font-sans", geistSans.variable, geistMono.variable)}>
      <body className="flex min-h-full flex-col">{children}</body>
    </html>
  );
}
