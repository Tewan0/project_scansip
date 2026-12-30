import type { Metadata } from "next";
import Link from "next/link";
import { ShieldAlert, ArrowLeft, LogOut } from "lucide-react";
import { Button } from "@/components/ui/button";
import { LogoutButton } from "@/components/logout-button";
import { Card, CardHeader, CardDescription, CardContent } from "@/components/ui/card";
import { ThemeToggle } from "@/components/theme-toggle";
import { notoSerifThai } from "@/app/fonts/serif-thai";

export const metadata: Metadata = {
  title: "ไม่มีสิทธิ์เข้าถึง",
  robots: { index: false, follow: false },
};

export default function AccessDeniedPage() {
  return (
    <div className={`landing ${notoSerifThai.variable} relative min-h-screen flex flex-col items-center justify-center p-4 overflow-hidden`}>

      <div className="w-full max-w-md mb-4 flex justify-end">
        <ThemeToggle />
      </div>

      <main id="main-content" className="w-full max-w-md">
      <Card className="landing-card w-full rounded-none animate-cardEnter">
        <CardHeader className="text-center pb-4 pt-6">
          <div className="flex justify-center mb-3">
            <div className="w-12 h-12 rounded-xl bg-amber-500/10 text-amber-700 dark:text-amber-400 flex items-center justify-center">
              <ShieldAlert className="w-6 h-6" aria-hidden="true" />
            </div>
          </div>
          <h1 className="font-display text-xl font-bold tracking-normal">
            ยังเข้าใช้งานหน้านี้ไม่ได้
          </h1>
          <CardDescription className="text-xs sm:text-sm text-muted-foreground pt-1">
            กรุณาตรวจว่าล็อกอินด้วยอีเมลที่เจ้าของร้านเพิ่มไว้ หากมีรายชื่อซ้ำหรือบทบาทเดิม ให้เจ้าของร้านแก้ไขในหน้าจัดการพนักงาน
          </CardDescription>
        </CardHeader>

        <CardContent className="space-y-3 pt-2">
          <Button variant="outline" className="w-full justify-center" render={<Link href="/workspace" />}>
            <ArrowLeft className="w-4 h-4" data-icon="inline-start" />
            กลับหน้าทำงานของฉัน
          </Button>

          <LogoutButton
            variant="ghost"
            formClassName="w-full"
            confirmTitle="ยืนยันการออกจากระบบ"
            confirmDescription="คุณต้องการออกจากระบบเพื่อเปลี่ยนบัญชีใช่หรือไม่?"
            confirmLabel="ออกจากระบบ"
            className="w-full text-destructive hover:text-destructive hover:bg-destructive/10 justify-center"
          >
            <LogOut className="w-4 h-4" data-icon="inline-start" />
            ออกจากระบบเพื่อเปลี่ยนบัญชี
          </LogoutButton>
        </CardContent>
      </Card>
      </main>
    </div>
  );
}
