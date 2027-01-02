"use client";

import { useCallback, useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { Printer } from "lucide-react";
import { QRCodeSVG } from "qrcode.react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useStoredPreference } from "@/hooks/use-stored-preference";
import { type Bill, formatBaht } from "@/lib/billing";
import { formatSelectedOptionsSummary, type SelectedOrderOption } from "@/lib/menu-options";
import { bahtToCents } from "@/lib/money";
import { cn } from "@/lib/utils";

const PRINT_WIDTH_OPTIONS = ["58", "80"] as const;
export type PrintPaperWidth = (typeof PRINT_WIDTH_OPTIONS)[number];

export type PrintableKitchenOrder = {
  id: string;
  orderNumber: string;
  billNumber?: string | null;
  tableNumber: number | null;
  channel?: "dine_in" | "takeaway";
  queueLabel?: string | null;
  createdAt: string;
  customerNote: string | null;
  items: {
    id: string;
    menuName: string;
    quantity: number;
    specialInstruction: string | null;
    selectedOptions?: SelectedOrderOption[];
    status?: string;
  }[];
};

export type PrintJob =
  | {
      kind: "receipt";
      storeName: string;
      storeAddress?: string | null;
      storeContactPhone?: string | null;
      bill: Bill;
    }
  | {
      kind: "kitchen";
      storeName?: string;
      order: PrintableKitchenOrder;
    }
  | {
      kind: "qr";
      storeName: string;
      tableNumber: number;
      orderingUrl: string;
      expiryText: string;
    };

function formatBangkokTimestamp(value: string | null | undefined) {
  if (!value) return "ไม่ทราบเวลา";
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return "ไม่ทราบเวลา";
  return parsed.toLocaleString("th-TH", {
    timeZone: "Asia/Bangkok",
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function dialogTitleForJob(job: PrintJob) {
  if (job.kind === "receipt") return `พิมพ์ใบเสร็จ · บิล ${job.bill.number}`;
  if (job.kind === "kitchen") {
    return job.order.channel === "takeaway"
      ? `พิมพ์ใบครัว · สั่งกลับบ้าน · คิว ${job.order.queueLabel || "-"}`
      : `พิมพ์ใบครัว · โต๊ะ ${job.order.tableNumber ?? "—"}`;
  }
  return `พิมพ์ป้าย QR · โต๊ะ ${job.tableNumber}`;
}

function PrintSheetContent({
  job,
  paperWidth,
}: {
  job: PrintJob;
  paperWidth: PrintPaperWidth;
}) {
  const widthClass =
    paperWidth === "58" ? "scansip-paper-58" : "scansip-paper-80";

  if (job.kind === "receipt") {
    const activeOrders = job.bill.orders.filter((order) => order.status !== "cancelled");
    const activeItems = activeOrders.flatMap((order) => order.items);
    const timestamp = formatBangkokTimestamp(
      job.bill.openedAt || job.bill.firstOrderedAt || job.bill.lastOrderedAt
    );

    return (
      <div
        data-print-kind="receipt"
        className={cn(
          "scansip-print-sheet mx-auto bg-white p-3 font-mono text-black tabular-nums",
          widthClass
        )}
      >
        <div className="space-y-0.5 border-b border-dashed border-black pb-2 text-center">
          <p className="text-base font-bold break-words">{job.storeName || "ScanSip"}</p>
          {job.storeAddress && (
            <p className="text-[11px] leading-snug break-words">{job.storeAddress}</p>
          )}
          {job.storeContactPhone && (
            <p className="text-[11px] leading-snug break-words">โทร. {job.storeContactPhone}</p>
          )}
          <p className="pt-1 text-sm font-bold">ใบเสร็จรับเงิน</p>
        </div>

        <div className="space-y-0.5 border-b border-dashed border-black py-2 text-xs">
          <div className="flex justify-between gap-2">
            <span className="shrink-0">บิล</span>
            <span className="min-w-0 break-all text-right font-semibold">{job.bill.number}</span>
          </div>
          {job.bill.channel === "takeaway" ? (
            <div className="flex justify-between gap-2">
              <span className="shrink-0">ประเภท</span>
              <span className="min-w-0 break-words text-right font-semibold">
                สั่งกลับบ้าน · คิว {job.bill.queueLabel || "-"}
              </span>
            </div>
          ) : (
            <div className="flex justify-between gap-2">
              <span className="shrink-0">โต๊ะ</span>
              <span className="min-w-0 break-words text-right font-semibold">{job.bill.tableNumber ?? "—"}</span>
            </div>
          )}
          <div className="flex justify-between gap-2">
            <span className="shrink-0">เวลา</span>
            <span className="min-w-0 break-words text-right">{timestamp}</span>
          </div>
        </div>

        <div className="border-b border-dashed border-black py-2">
          {activeItems.length === 0 ? (
            <p className="py-2 text-center text-xs">ไม่มีรายการอาหาร</p>
          ) : (
            <ul className="space-y-1.5 text-xs">
              {activeItems.map((item) => {
                const lineCents = bahtToCents(item.unitPrice) * item.quantity;
                const optionsSummary = formatSelectedOptionsSummary(item.selectedOptions);
                return (
                  <li key={item.id} className="space-y-0.5">
                    <div className="flex items-start justify-between gap-2">
                      <span className="min-w-0 flex-1 break-words">
                        {item.quantity} × {item.menuName}
                      </span>
                      <span className="shrink-0 font-semibold tabular-nums">
                        ฿{formatBaht(lineCents)}
                      </span>
                    </div>
                    {optionsSummary && (
                      <p className="pl-3 text-[11px] break-words">
                        + {optionsSummary}
                      </p>
                    )}
                    {item.specialInstruction && (
                      <p className="pl-3 text-[11px] break-words">
                        - {item.specialInstruction}
                      </p>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <div className="space-y-1 border-b border-dashed border-black py-2">
          <div className="flex items-baseline justify-between gap-2 text-sm font-bold">
            <span>รวมทั้งสิ้น</span>
            <span className="tabular-nums">฿{formatBaht(job.bill.totalCents)}</span>
          </div>
          {job.bill.refundedCents > 0 && (
            <div className="flex justify-between gap-2 text-xs">
              <span>คืนเงินแล้ว</span>
              <span className="tabular-nums">฿{formatBaht(job.bill.refundedCents)}</span>
            </div>
          )}
          {job.bill.unpaidCents > 0 && (
            <div className="flex justify-between gap-2 text-xs font-semibold">
              <span>ยอดค้างชำระ</span>
              <span className="tabular-nums">฿{formatBaht(job.bill.unpaidCents)}</span>
            </div>
          )}
        </div>

        {job.bill.payments.length > 0 && (
          <div className="space-y-1.5 border-b border-dashed border-black py-2 text-xs">
            <p className="font-bold">การชำระเงิน</p>
            {job.bill.payments.map((payment) => (
              <div key={payment.id} className="space-y-0.5">
                <div className="flex justify-between gap-2">
                  <span>{payment.method === "cash" ? "เงินสด" : "โอน"}</span>
                  <span className="font-semibold tabular-nums">
                    ฿{formatBaht(payment.amountCents)}
                  </span>
                </div>
                {payment.method === "cash" && (
                  <>
                    <div className="flex justify-between gap-2 text-[11px]">
                      <span>รับเงิน</span>
                      <span className="tabular-nums">฿{formatBaht(payment.receivedCents)}</span>
                    </div>
                    <div className="flex justify-between gap-2 text-[11px]">
                      <span>เงินทอน</span>
                      <span className="tabular-nums">฿{formatBaht(payment.changeCents)}</span>
                    </div>
                  </>
                )}
                {payment.method === "transfer" && payment.transferRef && (
                  <p className="text-[11px] break-all">
                    อ้างอิง: {payment.transferRef}
                  </p>
                )}
              </div>
            ))}
          </div>
        )}

        <p className="pt-3 text-center text-xs font-semibold">ขอบคุณที่ใช้บริการ</p>
      </div>
    );
  }

  if (job.kind === "kitchen") {
    const { order } = job;
    const timestamp = formatBangkokTimestamp(order.createdAt);

    return (
      <div
        data-print-kind="kitchen"
        className={cn(
          "scansip-print-sheet mx-auto bg-white p-3 font-mono text-black tabular-nums",
          widthClass
        )}
      >
        <div className="space-y-1 border-b-2 border-black pb-2 text-center">
          {job.storeName && (
            <p className="text-xs font-medium break-words">{job.storeName}</p>
          )}
          <p className="text-sm font-extrabold tracking-wide">ใบออเดอร์ครัว / บาร์</p>
          <p className="text-2xl font-extrabold leading-tight">
            {order.channel === "takeaway"
              ? `สั่งกลับบ้าน · คิว ${order.queueLabel || "-"}`
              : `โต๊ะ ${order.tableNumber ?? "—"}`}
          </p>
          <p className="text-xs font-semibold break-words">
            {order.orderNumber}
            {order.billNumber ? ` · บิล ${order.billNumber}` : ""}
          </p>
          <p className="text-[11px]">{timestamp}</p>
        </div>

        <ul className="divide-y divide-dashed divide-black py-2">
          {order.items.map((item) => {
            const optionsSummary = formatSelectedOptionsSummary(item.selectedOptions);
            return (
              <li key={item.id} className="py-1.5">
                <p className="text-sm font-bold leading-snug break-words">
                  {item.quantity} × {item.menuName}
                </p>
                {optionsSummary && (
                  <p className="mt-0.5 pl-4 text-xs font-bold break-words">
                    • {optionsSummary}
                  </p>
                )}
                {item.specialInstruction && (
                  <p className="mt-0.5 pl-4 text-xs font-semibold break-words">
                    ▸ {item.specialInstruction}
                  </p>
                )}
              </li>
            );
          })}
        </ul>

        {order.customerNote && (
          <div className="mt-2 border-2 border-black p-2 text-xs">
            <p className="font-bold">หมายเหตุลูกค้า:</p>
            <p className="mt-0.5 font-semibold break-words">{order.customerNote}</p>
          </div>
        )}
      </div>
    );
  }

  return (
    <div
      data-print-kind="qr"
      className="scansip-print-sheet scansip-paper-qr mx-auto bg-white p-4 text-center text-black tabular-nums"
    >
      <div className="space-y-2 border-2 border-black p-3">
        <p className="text-sm font-bold break-words">{job.storeName || "ScanSip"}</p>
        <p className="text-3xl font-extrabold leading-none">โต๊ะ {job.tableNumber}</p>
        <div className="flex justify-center py-2">
          <div className="w-full max-w-[216px] bg-white p-2">
            <QRCodeSVG
              value={job.orderingUrl}
              size={200}
              level="M"
              fgColor="#000000"
              bgColor="#ffffff"
              className="mx-auto h-auto w-full max-w-[200px]"
              title={`QR สั่งอาหาร โต๊ะ ${job.tableNumber}`}
            />
          </div>
        </div>
        <p className="text-sm font-bold">สแกน QR เพื่อดูเมนูและสั่งอาหาร</p>
        <p className="text-xs break-words">{job.expiryText}</p>
      </div>
    </div>
  );
}

export function PrintSheetDialog({
  job,
  onClose,
}: {
  job: PrintJob | null;
  onClose: () => void;
}) {
  const [paperWidth, setPaperWidth] = useStoredPreference(
    "scansip_print_width",
    "80",
    PRINT_WIDTH_OPTIONS
  );
  const cleanupRef = useRef<(() => void) | null>(null);

  const cleanupPrinting = useCallback(() => {
    cleanupRef.current?.();
    cleanupRef.current = null;
    if (typeof document !== "undefined") {
      document.body?.classList?.remove("scansip-printing");
    }
  }, []);

  useEffect(() => {
    if (!job) cleanupPrinting();
    return () => {
      cleanupPrinting();
    };
  }, [job, cleanupPrinting]);

  const handlePrint = useCallback(() => {
    if (typeof window === "undefined" || typeof document === "undefined") return;
    cleanupPrinting();
    document.body.classList.add("scansip-printing");
    let finished = false;
    let fallbackTimer: ReturnType<typeof setTimeout> | null = null;

    const finish = () => {
      if (finished) return;
      finished = true;
      if (fallbackTimer !== null) {
        clearTimeout(fallbackTimer);
        fallbackTimer = null;
      }
      window.removeEventListener("afterprint", finish);
      document.body?.classList?.remove("scansip-printing");
      cleanupRef.current = null;
    };

    cleanupRef.current = finish;
    window.addEventListener("afterprint", finish);
    fallbackTimer = setTimeout(finish, 60_000);
    try {
      window.print();
    } catch {
      finish();
    }
  }, [cleanupPrinting]);

  if (!job) return null;

  const portalTarget =
    typeof document !== "undefined" && document.body ? document.body : null;

  return (
    <>
      <Dialog
        open
        onOpenChange={(open) => {
          if (!open) {
            cleanupPrinting();
            onClose();
          }
        }}
      >
        <DialogContent className="no-print max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{dialogTitleForJob(job)}</DialogTitle>
            <DialogDescription>
              {job.kind === "qr"
                ? "ตรวจสอบป้าย QR โต๊ะ (ขนาดมาตรฐาน 80mm) แล้วกดพิมพ์เลย"
                : "เลือกขนาดกระดาษพิมพ์ความร้อน (58mm / 80mm) แล้วกดพิมพ์เลย"}
            </DialogDescription>
          </DialogHeader>

          {job.kind !== "qr" && (
            <div
              className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-muted/40 p-1.5"
              role="group"
              aria-label="ขนาดกระดาษพิมพ์"
            >
              {(
                [
                  ["58", "กระดาษ 58mm"],
                  ["80", "กระดาษ 80mm"],
                ] as const
              ).map(([value, label]) => (
                <Button
                  key={value}
                  type="button"
                  variant={paperWidth === value ? "default" : "ghost"}
                  className="min-h-11 min-w-0 flex-1 px-2 text-xs sm:px-3 sm:text-sm"
                  aria-pressed={paperWidth === value}
                  onClick={() => setPaperWidth(value)}
                >
                  {label}
                </Button>
              ))}
            </div>
          )}

          <div className="min-w-0 overflow-x-auto rounded-xl border bg-muted/60 p-3">
            <div
              className={cn(
                "mx-auto w-full border border-border bg-white shadow-sm",
                job.kind === "qr"
                  ? "max-w-[320px]"
                  : paperWidth === "58"
                    ? "max-w-[240px] overflow-hidden"
                    : "max-w-[320px] overflow-hidden"
              )}
            >
              <PrintSheetContent job={job} paperWidth={paperWidth} />
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              className="min-h-11 flex-1 gap-2 text-base"
              onClick={handlePrint}
            >
              <Printer className="size-4" aria-hidden="true" />
              พิมพ์เลย
            </Button>
            <Button
              type="button"
              variant="outline"
              className="min-h-11"
              onClick={() => {
                cleanupPrinting();
                onClose();
              }}
            >
              ปิดหน้าต่าง
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {portalTarget &&
        createPortal(
          <div className="scansip-print-portal" aria-hidden="true">
            <PrintSheetContent job={job} paperWidth={paperWidth} />
          </div>,
          portalTarget
        )}
    </>
  );
}
