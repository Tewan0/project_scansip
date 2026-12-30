import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "สั่งอาหารผ่าน QR",
  description: "เลือกเมนู เพิ่มลงตะกร้า และติดตามสถานะออเดอร์ของโต๊ะแบบเรียลไทม์",
  robots: { index: false, follow: false },
};

export default function CustomerTableLayout({ children }: { children: React.ReactNode }) {
  return children;
}
