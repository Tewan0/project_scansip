"use client";

import { useState, useTransition, use } from "react";
import Link from "next/link";
import { ArrowLeft, ArrowRight } from "lucide-react";
import { ThemeToggle } from "@/components/theme-toggle";
import { signInWithGoogleOwner } from "@/app/actions/owner-auth";
import { notoSerifThai } from "@/app/fonts/serif-thai";

interface LoginPageProps {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}

function GoogleMark() {
  return (
    <svg className="size-4 shrink-0" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
      <path d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" fill="#4285F4" />
      <path d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" fill="#34A853" />
      <path d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z" fill="#FBBC05" />
      <path d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" fill="#EA4335" />
    </svg>
  );
}

export default function OwnerLoginPage({ searchParams }: LoginPageProps) {
  const resolvedParams = use(searchParams);
  const errorParam = typeof resolvedParams.error === "string" ? resolvedParams.error : null;
  const [errorMessage, setErrorMessage] = useState<string | null>(errorParam);
  const [isPending, startTransition] = useTransition();

  const handleGoogleLogin = () => {
    setErrorMessage(null);
    startTransition(async () => {
      try {
        const result = await signInWithGoogleOwner();
        if (result && !result.success && result.error) {
          setErrorMessage(result.error);
        }
      } catch (err: unknown) {
        // Next.js redirect() throws an error with digest 'NEXT_REDIRECT', which is expected
        if (err instanceof Error && "digest" in err && typeof err.digest === "string" && err.digest.startsWith("NEXT_REDIRECT")) {
          throw err;
        }
        console.error("Owner login error:", err);
        setErrorMessage("เกิดข้อผิดพลาดในการเชื่อมต่อ กรุณาลองใหม่อีกครั้ง");
      }
    });
  };

  return (
    <div className={`landing ${notoSerifThai.variable} flex min-h-dvh flex-col items-center justify-center px-5 py-10`}>
      <div className="w-full max-w-md">
        <div className="mb-5 flex items-center justify-between">
          <Link
            href="/"
            className="inline-flex min-h-11 items-center gap-1.5 text-sm text-[var(--l-muted)] underline-offset-4 hover:text-[var(--l-ink)] hover:underline"
          >
            <ArrowLeft className="size-4" aria-hidden="true" />
            กลับหน้าหลัก
          </Link>
          <ThemeToggle />
        </div>

        <main id="main-content" className="border border-[var(--l-card-rule)] bg-[var(--l-card)] px-5 pb-7 pt-9 shadow-[6px_8px_0_var(--l-card-shadow)] sm:px-9">
          <h1 className="font-display text-center text-3xl font-bold">เข้าสู่ ScanSip</h1>
          <p className="mt-2 text-center text-sm text-[var(--l-muted)]">สำหรับเจ้าของร้าน พนักงานหน้าร้าน และครัว</p>

          <div className="my-7 border-t border-dashed border-[var(--l-rule)]" aria-hidden="true" />

          {errorMessage && (
            <div role="alert" className="mb-5 border-l-2 border-destructive bg-destructive/10 px-4 py-3 text-sm text-destructive">
              <p className="font-semibold">เข้าสู่ระบบไม่สำเร็จ</p>
              <p className="mt-0.5">{errorMessage}</p>
            </div>
          )}

          <button
            type="button"
            onClick={handleGoogleLogin}
            disabled={isPending}
            aria-busy={isPending}
            className="flex h-auto min-h-12 w-full cursor-pointer items-center gap-3 rounded-md bg-[var(--l-btn)] px-4 py-2.5 text-left text-[15px] font-semibold text-[var(--l-btn-ink)] transition-opacity hover:opacity-90 disabled:cursor-wait disabled:opacity-70"
          >
            <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-white">
              {isPending ? (
                <span className="size-3.5 animate-spin rounded-full border-2 border-[#2b1d12] border-t-transparent" aria-hidden="true" />
              ) : (
                <GoogleMark />
              )}
            </span>
            <span className="min-w-0 flex-1">{isPending ? "กำลังเชื่อมต่อไปยัง Google..." : "ดำเนินการต่อด้วย Google"}</span>
            <ArrowRight className="ml-auto size-4 shrink-0 opacity-70" aria-hidden="true" />
          </button>

          <p className="mt-5 text-center text-sm leading-relaxed text-[var(--l-muted)]">
            พนักงานใช้บัญชี Google ที่เจ้าของร้านเพิ่มไว้
            <br />
            ถ้ายังไม่มีร้าน สร้างร้านใหม่ได้หลังเข้าสู่ระบบ
          </p>
        </main>
      </div>
    </div>
  );
}
