import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "ตั้งค่าร้านค้าใหม่",
  description: "ลงทะเบียนร้านค้าและกำหนดลิงก์สั่งอาหารผ่าน QR Code",
  robots: { index: false, follow: false },
};

export default function OwnerOnboardingLayout({ children }: { children: React.ReactNode }) {
  return children;
}
