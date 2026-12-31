import type { Metadata } from "next";
import { requirePlatformAdminPage } from "@/lib/platform-admin";

export const metadata: Metadata = {
  title: "ผู้ดูแลระบบแพลตฟอร์ม",
  robots: { index: false, follow: false },
};

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  await requirePlatformAdminPage();
  return <>{children}</>;
}
