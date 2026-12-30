import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "เข้าสู่ระบบ",
  description: "เข้าสู่ระบบ ScanSip ด้วยบัญชี Google สำหรับเจ้าของร้าน พนักงานหน้าร้าน และครัว",
  robots: { index: false, follow: false },
};

export default function OwnerLoginLayout({ children }: { children: React.ReactNode }) {
  return children;
}
