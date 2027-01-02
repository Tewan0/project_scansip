import Link from "next/link";
import { Compass, Home } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ThemeToggle } from "@/components/theme-toggle";
import { notoSerifThai } from "@/app/fonts/serif-thai";

export const metadata = {
  title: "ไม่พบหน้าที่ต้องการ",
  robots: { index: false, follow: false },
};

export default function NotFound() {
  return (
    <div className={`landing ${notoSerifThai.variable} flex min-h-dvh flex-col items-center justify-center p-4`}>
      <div className="mb-4 flex w-full max-w-md justify-end">
        <ThemeToggle />
      </div>
      <main id="main-content" className="landing-card w-full max-w-md space-y-5 p-5 text-center sm:p-7">
        <span className="mx-auto flex size-12 items-center justify-center rounded-xl bg-primary/10 text-primary">
          <Compass className="size-6" aria-hidden="true" />
        </span>
        <div className="space-y-2">
          <p className="font-mono text-xs font-semibold text-muted-foreground">404</p>
          <h1 className="font-display text-2xl font-bold">ไม่พบหน้าที่คุณกำลังค้นหา</h1>
          <p className="text-sm leading-relaxed text-muted-foreground">
            ลิงก์นี้อาจถูกย้าย เปลี่ยนชื่อร้าน หรือพิมพ์ไม่ถูกต้อง หากต้องการสั่งอาหารให้สแกน QR บนโต๊ะอีกครั้ง
          </p>
        </div>
        <Button className="min-h-11 w-full justify-center gap-2" render={<Link href="/" />}>
          <Home className="size-4" aria-hidden="true" />
          กลับหน้าหลัก ScanSip
        </Button>
      </main>
    </div>
  );
}
