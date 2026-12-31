import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import "./globals.css";
import { cn } from "@/lib/utils";
import { TooltipProvider } from "@/components/ui/tooltip";
import { ThemeController } from "@/components/theme-toggle";
import { themeInitScript } from "@/lib/theme";
import { publicAppOrigin } from "@/lib/public-origin";

const prompt = localFont({
  src: [
    { path: "./fonts/prompt/Prompt-Regular.woff2", weight: "400", style: "normal" },
    { path: "./fonts/prompt/Prompt-Medium.woff2", weight: "500", style: "normal" },
    { path: "./fonts/prompt/Prompt-SemiBold.woff2", weight: "600", style: "normal" },
    { path: "./fonts/prompt/Prompt-Bold.woff2", weight: "700", style: "normal" },
    { path: "./fonts/prompt/Prompt-ExtraBold.woff2", weight: "800", style: "normal" },
  ],
  variable: "--font-prompt",
  preload: true,
  display: "swap",
});

const appOrigin = publicAppOrigin();

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export const metadata: Metadata = {
  metadataBase: new URL(appOrigin),
  title: {
    default: "ScanSip - สั่งอาหารผ่าน QR และจัดการร้าน",
    template: "%s | ScanSip",
  },
  description: "ระบบสั่งอาหารผ่าน QR Code จัดการเมนู โต๊ะ ออเดอร์ และยอดขายของร้าน",
  openGraph: {
    type: "website",
    locale: "th_TH",
    siteName: "ScanSip",
    title: "ScanSip - สั่งอาหารผ่าน QR และจัดการร้าน",
    description: "สั่งอาหารผ่าน QR ตามรอบโต๊ะ ออเดอร์ถึงบาร์ทันที จัดการเมนู บิล และยอดขายในที่เดียว",
    url: "/",
  },
  twitter: {
    card: "summary",
    title: "ScanSip - สั่งอาหารผ่าน QR และจัดการร้าน",
    description: "สั่งอาหารผ่าน QR ตามรอบโต๊ะ ออเดอร์ถึงบาร์ทันที จัดการเมนู บิล และยอดขายในที่เดียว",
  },
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="th" suppressHydrationWarning className={cn("h-full", "antialiased", prompt.variable, "font-sans")}>
      <head>
        <script id="scansip-theme" dangerouslySetInnerHTML={{ __html: themeInitScript }} />
      </head>
      <body className="min-h-full bg-background text-foreground flex flex-col font-sans">
        <a
          href="#main-content"
          className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[100] focus:rounded-md focus:bg-primary focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:text-primary-foreground focus:shadow-lg"
        >
          ข้ามไปยังเนื้อหาหลัก
        </a>
        <ThemeController />
        <TooltipProvider>{children}</TooltipProvider>
      </body>
    </html>
  );
}
