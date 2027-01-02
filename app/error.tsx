"use client";

import { useEffect } from "react";
import Link from "next/link";
import { AlertTriangle, RotateCw, Home } from "lucide-react";
import { Button } from "@/components/ui/button";
import { notoSerifThai } from "@/app/fonts/serif-thai";

export default function AppError({
  error,
  retry,
  reset,
}: {
  error: unknown;
  retry?: () => void;
  reset?: () => void;
}) {
  useEffect(() => {
    console.error("Unhandled route error:", error);
  }, [error]);

  const handleRetry = () => {
    const recover = retry ?? reset;
    if (recover) recover();
    else window.location.reload();
  };

  return (
    <div className={`landing ${notoSerifThai.variable} flex min-h-dvh flex-col items-center justify-center p-4`}>
      <main id="main-content" className="landing-card w-full max-w-md space-y-5 p-5 text-center sm:p-7">
        <span className="mx-auto flex size-12 items-center justify-center rounded-xl bg-destructive/10 text-destructive">
          <AlertTriangle className="size-6" aria-hidden="true" />
        </span>
        <div className="space-y-2">
          <h1 className="font-display text-2xl font-bold">เกิดข้อผิดพลาดระหว่างแสดงหน้านี้</h1>
          <p className="text-sm leading-relaxed text-muted-foreground">
            ระบบไม่สามารถแสดงข้อมูลได้ชั่วคราว ข้อมูลที่บันทึกไว้ก่อนหน้านี้ยังคงอยู่ ลองโหลดใหม่อีกครั้ง
          </p>
        </div>
        <div className="flex flex-col gap-2.5 sm:flex-row sm:justify-center">
          <Button type="button" onClick={handleRetry} className="min-h-11 gap-2">
            <RotateCw className="size-4" aria-hidden="true" />
            ลองอีกครั้ง
          </Button>
          <Button variant="outline" className="min-h-11 gap-2" render={<Link href="/" />}>
            <Home className="size-4" aria-hidden="true" />
            กลับหน้าหลัก
          </Button>
        </div>
      </main>
    </div>
  );
}
