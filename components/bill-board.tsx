// @refresh reset
"use client";
import { useState } from "react";
import { RefreshStatus } from "@/components/refresh-status";
import { OrderCardsSkeleton } from "@/components/loading-skeletons";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ServiceRequestBoard } from "@/components/service-request-board";
import { PrintSheetDialog, type PrintJob } from "@/components/print-sheet";
import { COOKING_LABELS } from "@/lib/permissions";
import { ChevronDown, Printer, RotateCw } from "lucide-react";
import { type Bill, ORDER_STATUS_LABELS, formatBaht } from "@/lib/billing";
import { formatSelectedOptionsSummary } from "@/lib/menu-options";
import { useBills } from "@/hooks/use-bills";

const time = (value: string | null) => value ? new Date(value).toLocaleString("th-TH", { timeZone: "Asia/Bangkok", dateStyle: "short", timeStyle: "short" }) : "ไม่ทราบเวลา";

// "live": current rounds + history with payment (kept for compatibility).
// "history": the bill history page — past rounds only; live work happens on the frontdesk board.
export function BillBoard({
  mode = "live",
  storeName,
  storeAddress,
  storeContactPhone,
}: {
  mode?: "live" | "history";
  storeName?: string;
  storeAddress?: string | null;
  storeContactPhone?: string | null;
}) {
  const history = mode === "history";
  const [printJob, setPrintJob] = useState<PrintJob | null>(null);
  const {
    bills, counts, loading, stale, updatedAt, view, setView, page, setPage, table, setTable, date, setDate,
    busy, error, setError, notice, lastPaidBillId, storeInfo, load, openPayment, deliver, startCancel, dialogs,
  } = useBills({ initialView: history ? "history" : "current" });

  const resolvedStoreName = storeName || storeInfo?.name || "ScanSip";
  const resolvedStoreAddress = storeAddress ?? storeInfo?.address ?? null;
  const resolvedStorePhone = storeContactPhone ?? storeInfo?.contactPhone ?? null;
  const lastPaidBill = lastPaidBillId ? bills.find((b) => b.id === lastPaidBillId) ?? null : null;

  function openReceiptPrint(bill: Bill) {
    setPrintJob({
      kind: "receipt",
      storeName: resolvedStoreName,
      storeAddress: resolvedStoreAddress,
      storeContactPhone: resolvedStorePhone,
      bill,
    });
  }
  return <section className="space-y-5 p-4 sm:p-6">
    {history ? <div>
      <h1 className="text-2xl font-bold">ประวัติบิล</h1>
      <p className="mt-1 text-sm text-muted-foreground">{counts.history} รอบที่ปิดแล้ว · ค้นหาด้วยเลขโต๊ะหรือวันที่</p>
    </div> : <>
    <ServiceRequestBoard />
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div>
        <h1 className="text-2xl font-bold">บิลหน้าร้าน</h1>
        <p className="mt-1 text-sm text-muted-foreground">หนึ่งรอบเปิดโต๊ะต่อหนึ่งบิล · สั่งเพิ่มรวมในบิลเดิม · อัปเดตทุก 8 วินาที</p>
      </div>
      <div className="flex items-center gap-2">
        <Link href="/frontdesk" className="inline-flex min-h-10 items-center rounded-lg border bg-card px-4 text-sm font-medium hover:bg-muted transition-colors">ผังโต๊ะ / ปิดโต๊ะ</Link>
        <Button
          type="button"
          variant="outline"
          size="icon"
          className="size-10 rounded-lg cursor-pointer transition-colors"
          disabled={busy}
          onClick={() => { setError(""); void load(); }}
          title="อัปเดตบิล"
          aria-label="อัปเดตบิล"
        >
          <RotateCw className="size-4" />
        </Button>
      </div>
    </div>
    <div className="flex flex-wrap gap-2" aria-label="ประเภทบิล">
      <Button variant={view === "current" ? "default" : "outline"} disabled={busy} onClick={() => { setView("current"); setPage(1); }}>รอบปัจจุบัน ({counts.current})</Button>
      <Button variant={view === "history" ? "default" : "outline"} disabled={busy} onClick={() => { setView("history"); setPage(1); }}>ประวัติบิล ({counts.history})</Button>
    </div>
    </>}
    <div className="flex flex-wrap items-end gap-3 rounded-xl border border-border/70 bg-card p-3 shadow-2xs">
      <label className="min-w-0 max-w-full space-y-1 text-sm">
        <span className="block font-medium text-xs text-muted-foreground">เลขโต๊ะ (1–15)</span>
        <input type="number" min={1} max={15} placeholder="ทุกโต๊ะ" aria-label="กรองเลขโต๊ะ" value={table} disabled={busy} onChange={(e) => { setTable(e.target.value); setPage(1); }} className="min-h-11 w-28 max-w-full rounded-lg border border-input bg-background px-3 text-sm focus-visible:outline-2 focus-visible:outline-ring" />
      </label>
      <label className="min-w-0 max-w-full space-y-1 text-sm">
        <span className="block font-medium text-xs text-muted-foreground">วันที่เริ่มรอบ / สั่งครั้งแรก</span>
        <input type="date" aria-label="กรองวันที่บิล" value={date} disabled={busy} onChange={(e) => { setDate(e.target.value); setPage(1); }} className="min-h-11 w-full max-w-full rounded-lg border border-input bg-background px-3 text-sm focus-visible:outline-2 focus-visible:outline-ring sm:w-auto" />
      </label>
      {(table || date) && <Button variant="ghost" size="sm" disabled={busy} onClick={() => { setTable(""); setDate(""); setPage(1); }}>ล้างตัวกรอง</Button>}
    </div>
    {!history && <RefreshStatus updatedAt={updatedAt} failed={Boolean(error)} />}
    {error && <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-sm">{error}</p>}
    {notice && (
      <div role="status" className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-primary/10 p-3 text-sm">
        <span>{notice}</span>
        {lastPaidBill && (
          <Button variant="outline" size="sm" className="min-h-11 gap-1.5" onClick={() => openReceiptPrint(lastPaidBill)}>
            <Printer className="size-4" aria-hidden="true" />พิมพ์ใบเสร็จ
          </Button>
        )}
      </div>
    )}
    {loading ? <OrderCardsSkeleton billing /> : !bills.length ? <p className="rounded-xl border p-6 text-center text-muted-foreground">{view === "current" ? "ไม่มีรอบโต๊ะปัจจุบันที่ตรงกับตัวกรอง" : "ไม่มีประวัติบิลที่ตรงกับตัวกรอง"}</p> :
      history ? <ul className="divide-y overflow-hidden rounded-xl border bg-card">{bills.map((bill) => <li key={bill.id}>
        <details className="group">
          <summary className="flex min-h-14 cursor-pointer list-none flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3 hover:bg-muted/40 [&::-webkit-details-marker]:hidden">
            <span className={bill.channel === "takeaway" ? "font-semibold text-teal-700 dark:text-teal-300" : "w-16 font-semibold"}>
              {bill.channel === "takeaway"
                ? `สั่งกลับบ้าน · คิว ${bill.queueLabel || "-"}`
                : `โต๊ะ ${bill.tableNumber === null ? "—" : String(bill.tableNumber).padStart(2, "0")}`}
            </span>
            <span className="text-sm text-muted-foreground">{time(bill.openedAt || bill.firstOrderedAt)}</span>
            <span className="hidden break-all font-mono text-xs text-muted-foreground sm:inline">{bill.number}</span>
            <span className="text-sm text-muted-foreground">{bill.orders.length ? `สั่ง ${bill.orders.length} ครั้ง` : "ไม่มีรายการสั่ง"}</span>
            <span className="ml-auto flex shrink-0 items-center gap-2">
              <span className="font-semibold tabular-nums">฿{formatBaht(bill.totalCents)}</span>
              {bill.unpaidOrderIds.length > 0
                ? <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-800 dark:bg-amber-950 dark:text-amber-200">ค้าง ฿{formatBaht(bill.unpaidCents)}</span>
                : <span className="text-xs text-emerald-700 dark:text-emerald-300">ชำระครบ</span>}
              <ChevronDown className="size-4 text-muted-foreground transition-transform group-open:rotate-180" aria-hidden="true" />
            </span>
          </summary>
          <div className="space-y-3 border-t bg-muted/20 px-4 py-3 text-sm">
            <p className="break-all font-mono text-xs text-muted-foreground sm:hidden">บิล {bill.number}</p>
            {bill.payments?.map((payment) => <p key={payment.id} className="break-words text-muted-foreground">
              รับ{payment.method === "cash" ? "เงินสด" : "เงินโอน"} ฿{formatBaht(payment.amountCents)} · {time(payment.createdAt)}{payment.method === "cash" ? ` · รับมา ฿${formatBaht(payment.receivedCents)} ทอน ฿${formatBaht(payment.changeCents)}` : payment.transferRef ? <> · อ้างอิง <span className="break-all">{payment.transferRef}</span></> : ""}
            </p>)}
            {bill.refundedCents > 0 && <p className="text-muted-foreground">คืนเงินแล้ว ฿{formatBaht(bill.refundedCents)}</p>}
            {/* Old rounds can still hold unpaid orders (e.g. legacy orders without a round); collect them here. */}
            <div className="flex flex-wrap gap-2">
              {bill.unpaidOrderIds.length > 0 && <Button className="min-h-11" disabled={busy || stale} onClick={() => openPayment(bill)}>รับเงิน ฿{formatBaht(bill.unpaidCents)}</Button>}
              <Button variant="outline" className="min-h-11 gap-1.5" onClick={() => openReceiptPrint(bill)}>
                <Printer className="size-4" aria-hidden="true" />พิมพ์ใบเสร็จ
              </Button>
            </div>
            {bill.orders.map((order, index) => {
              const canDeliver = order.servingRequired && !order.deliveredAt && order.status === "served";
              const canCancel = !["completed", "cancelled"].includes(order.status) && !order.deliveredAt && order.paymentStatus === "unpaid";
              return <div key={order.id} className="space-y-1 border-t pt-2 first:border-t-0 first:pt-0">
              <p className="break-words text-xs text-muted-foreground">ครั้งที่ {index + 1} · <span className="break-all">{order.orderNumber}</span> · {time(order.createdAt)}{order.status === "cancelled" ? " · ยกเลิก ไม่นับยอด" : ""}</p>
              {order.items.map((item) => {
                const optionsSummary = formatSelectedOptionsSummary(item.selectedOptions);
                return <div key={item.id} className={order.status === "cancelled" ? "break-words text-muted-foreground line-through" : "break-words"}>
                  <p>
                    {item.quantity}× {item.menuName}{item.specialInstruction ? <span className="text-xs text-muted-foreground"> · {item.specialInstruction}</span> : null}
                  </p>
                  {optionsSummary && <p className="text-xs font-medium text-foreground/80 no-underline">{optionsSummary}</p>}
                </div>;
              })}
              {order.customerNote && <p className="break-words text-xs text-muted-foreground">ข้อความถึงครัว: {order.customerNote}</p>}
              {order.status === "cancelled" && order.cancellationReason && <p className="break-words text-xs text-muted-foreground">เหตุผล: {order.cancellationReason} · โดย {order.cancelledByLabel || "ไม่ทราบบัญชี"}</p>}
              {(canDeliver || canCancel) && (
                <div className="flex flex-wrap gap-2 pt-1">
                  {canDeliver && <Button className="min-h-11" disabled={busy || stale} onClick={() => void deliver(order.id)}>เสิร์ฟแล้ว · ครบออเดอร์นี้</Button>}
                  {canCancel && <Button variant="outline" className="min-h-11 text-destructive" disabled={busy}
                    onClick={() => startCancel({ id: order.id, number: order.orderNumber, billNumber: bill.number })}>ยกเลิกครั้งที่ {index + 1}</Button>}
                </div>
              )}
            </div>;
            })}
          </div>
        </details>
      </li>)}</ul> :
      <div className="grid items-start gap-4 lg:grid-cols-2">{bills.map((bill) => <Card key={bill.id}>
        <CardHeader className="gap-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <CardTitle>
              {bill.channel === "takeaway"
                ? `สั่งกลับบ้าน · คิว ${bill.queueLabel || "-"}`
                : `โต๊ะ ${bill.tableNumber ?? "—"}`}
            </CardTitle>
            <Badge variant={bill.current ? "default" : "secondary"}>{bill.current ? "รอบปัจจุบัน" : "รอบก่อนหน้า"}</Badge>
          </div>
          <p className="break-all font-mono text-sm font-semibold">บิล {bill.number}</p>
          <p className="text-xs text-muted-foreground">{bill.openedAt ? "เปิดโต๊ะ" : "สั่งครั้งแรก"} {time(bill.openedAt || bill.firstOrderedAt)}</p>
          <p className="text-sm">{bill.orders.length ? `สั่ง ${bill.orders.length} ครั้ง` : "เปิดโต๊ะแล้ว ยังไม่มีรายการสั่ง"}{bill.unfinishedCount > 0 ? ` · ยังทำไม่เสร็จ ${bill.unfinishedCount} ออเดอร์` : ""}</p>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="space-y-1.5 rounded-xl border border-border/60 bg-muted/30 p-3.5 text-sm">
            <p className="flex justify-between gap-2 text-muted-foreground"><span>ยอดรวม (ไม่รวมยกเลิก)</span><strong className="text-foreground">฿{formatBaht(bill.totalCents)}</strong></p>
            <p className="flex justify-between gap-2 text-muted-foreground"><span>รับเงินแล้ว</span><span className="text-foreground">฿{formatBaht(bill.paidCents)}</span></p>
            {bill.refundedCents > 0 && <p className="flex justify-between gap-2 text-muted-foreground"><span>คืนเงินแล้ว</span><span className="text-foreground">฿{formatBaht(bill.refundedCents)}</span></p>}
            <p className="flex justify-between items-baseline gap-2 pt-2 border-t border-border/50 font-semibold">
              <span className="text-foreground">ยอดรอรับเงิน</span>
              <span className={bill.unpaidCents > 0 ? "text-lg font-bold text-amber-700 dark:text-amber-400" : "text-emerald-700 dark:text-emerald-400 font-medium"}>
                ฿{formatBaht(bill.unpaidCents)}
              </span>
            </p>
          </div>
          {bill.unservedCount > 0 && <p className="text-sm font-medium">ยังไม่เสิร์ฟครบ {bill.unservedCount} ออเดอร์ · ดูรายการสั่งด้านล่าง</p>}
          {bill.unpaidOrderIds.length > 0 ? <Button className="min-h-11 w-full" disabled={busy || stale} onClick={() => openPayment(bill)}>รับเงินรวมทั้งบิล ฿{formatBaht(bill.unpaidCents)}</Button> : bill.orders.length > 0 && <p className="text-sm text-emerald-700 dark:text-emerald-300">{bill.current ? bill.unfinishedCount || bill.unservedCount ? (bill.channel === "takeaway" ? "ไม่มียอดค้างรับเงิน · รอทำและส่งมอบให้ลูกค้า" : "ไม่มียอดค้างรับเงิน · รอทำอาหารและเสิร์ฟครบก่อนปิดโต๊ะ") : (bill.channel === "takeaway" ? "ไม่มียอดค้างรับเงิน" : "ไม่มียอดค้างรับเงิน · ปิดโต๊ะได้จากผังโต๊ะ") : "ไม่มียอดค้างรับเงิน"}</p>}
          <Button variant="outline" className="min-h-11 w-full gap-1.5" onClick={() => openReceiptPrint(bill)}>
            <Printer className="size-4" aria-hidden="true" />พิมพ์ใบเสร็จ
          </Button>
          {bill.payments?.length > 0 && <details className="rounded-lg border p-3"><summary className="min-h-11 cursor-pointer text-sm font-medium">ประวัติรับเงิน {bill.payments.length} ครั้ง</summary><ul className="space-y-2 text-sm">{bill.payments.map((payment) => <li key={payment.id} className="break-words border-t pt-2"><p>{payment.method === "cash" ? "เงินสด" : "เงินโอน"} · ฿{formatBaht(payment.amountCents)} · {time(payment.createdAt)}{payment.transferRef ? <> · อ้างอิง <span className="break-all">{payment.transferRef}</span></> : ""}</p>{payment.method === "cash" && <p>รับ ฿{formatBaht(payment.receivedCents)} · ทอน ฿{formatBaht(payment.changeCents)}</p>}</li>)}</ul></details>}
          {bill.orders.length > 0 && <details className="rounded-lg border p-3">
            <summary className="min-h-11 cursor-pointer font-medium">ดูรายการสั่ง {bill.orders.length} ครั้ง</summary>
            <div className="space-y-4 pt-2">{bill.orders.map((order, index) => <div key={order.id} className="space-y-2 border-t pt-3">
              <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="min-w-0 flex-1 break-words text-sm font-semibold">สั่งครั้งที่ {index + 1} · <span className="break-all">{order.orderNumber}</span></h3><Badge variant="secondary">{order.deliveredAt ? "เสิร์ฟแล้ว" : ORDER_STATUS_LABELS[order.status]}</Badge></div>
              {order.servingRequired && !order.deliveredAt && order.status === "served" && <Button className="min-h-11" disabled={busy || stale} onClick={() => void deliver(order.id)}>เสิร์ฟแล้ว · ครบออเดอร์นี้</Button>}
              <p className="text-xs text-muted-foreground">{time(order.createdAt)} · {order.status === "cancelled" ? "ยกเลิก / ไม่นับยอด" : order.paymentStatus === "paid" ? "รับเงินแล้ว" : order.paymentStatus === "refunded" ? "คืนเงินแล้ว" : "ยังไม่รับเงิน"} · ฿{order.totalAmount}</p>
              {order.items.map((item) => {
                const optionsSummary = formatSelectedOptionsSummary(item.selectedOptions);
                return <div key={item.id} className="text-sm">
                  <p className="break-words">{item.quantity} × {item.menuName} <span className="text-xs text-muted-foreground">({order.status === "cancelled" ? "ยกเลิก" : COOKING_LABELS[item.status]})</span></p>
                  {optionsSummary && <p className="break-words text-xs font-medium text-foreground/80">{optionsSummary}</p>}
                  {item.specialInstruction && <p className="break-words text-xs text-muted-foreground">{item.specialInstruction}</p>}
                </div>;
              })}
              {order.status === "cancelled" && <div className="rounded-md border p-2 text-xs text-muted-foreground">
                {order.cancellationReason ? <><p className="break-words">เหตุผล: {order.cancellationReason}</p>
                  <p className="break-words">ยกเลิกโดย {order.cancelledByLabel || "ไม่ทราบบัญชี"} · {time(order.cancelledAt)}</p></>
                  : <p>ไม่มีรายละเอียดการยกเลิกย้อนหลัง</p>}
              </div>}
              {order.customerNote && <p className="break-words rounded-md bg-muted p-2 text-xs">ข้อความถึงครัว: {order.customerNote}</p>}
              {!["completed", "cancelled"].includes(order.status) && !order.deliveredAt && order.paymentStatus === "unpaid" && <Button variant="destructive" className="min-h-11" disabled={busy} onClick={() => startCancel({ id: order.id, number: order.orderNumber, billNumber: bill.number })}>ยกเลิกครั้งที่ {index + 1}</Button>}
            </div>)}</div>
          </details>}
        </CardContent>
      </Card>)}</div>}
    {counts.pages > 1 && <div className="flex items-center justify-center gap-3"><Button variant="outline" disabled={busy || page <= 1} onClick={() => setPage((value) => value - 1)}>ก่อนหน้า</Button><span className="text-sm">หน้า {page} / {counts.pages}</span><Button variant="outline" disabled={busy || page >= counts.pages} onClick={() => setPage((value) => value + 1)}>ถัดไป</Button></div>}
    {dialogs}
    <PrintSheetDialog job={printJob} onClose={() => setPrintJob(null)} />
  </section>;
}
