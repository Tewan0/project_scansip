import type { Metadata } from "next";
import { QrCode } from "lucide-react";
import { notoSerifThai } from "@/app/fonts/serif-thai";

export const metadata: Metadata = {
  title: "สแกน QR ที่โต๊ะ",
  robots: { index: false, follow: false },
};

interface TablePageProps {
  params: Promise<{ tableNumber: string }>;
}

// Old links without a store cannot be routed to the right shop (it used to send everyone to a
// demo store). Ask the customer to scan the QR on their table, which carries store and round.
export default async function CustomerTableOrderingLegacyPage({ params }: TablePageProps) {
  const { tableNumber } = await params;
  const table = /^\d{1,2}$/.test(tableNumber) ? tableNumber.padStart(2, "0") : null;
  return (
    <main id="main-content" className={`landing ${notoSerifThai.variable} flex min-h-dvh items-center justify-center p-4`}>
      <div className="landing-card w-full max-w-sm space-y-4 p-6 text-center">
        <span className="mx-auto flex size-12 items-center justify-center rounded-xl bg-primary/10 text-primary">
          <QrCode className="size-6" aria-hidden="true" />
        </span>
        <h1 className="font-display text-xl font-bold">{table ? `โต๊ะ ${table} · ` : ""}กรุณาสแกน QR ที่โต๊ะอีกครั้ง</h1>
        <p className="text-sm text-muted-foreground">ลิงก์นี้เป็นลิงก์แบบเก่าที่ไม่ระบุร้าน สแกน QR ที่พนักงานเปิดให้บนโต๊ะเพื่อเริ่มสั่งอาหาร หากไม่มี QR กรุณาติดต่อพนักงาน</p>
      </div>
    </main>
  );
}
