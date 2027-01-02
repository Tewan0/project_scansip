"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { startVisiblePolling } from "@/lib/visible-polling";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { type Bill, formatBaht } from "@/lib/billing";
import { parseBaht, type PaymentMethod } from "@/lib/payments";

export type CancelTarget = { id: string; number: string; billNumber: string };
export type QuickTenderOption = { label: string; value: string; cents: number };

const STANDARD_TENDER_CENTS = [100_00, 500_00, 1000_00] as const;

export function quickTenderOptions(unpaidCents: number): QuickTenderOption[] {
  const safeUnpaid = Math.max(0, Math.round(unpaidCents));
  const options: QuickTenderOption[] = [
    { label: "พอดี", value: formatBaht(safeUnpaid), cents: safeUnpaid },
  ];
  const candidateCents = new Set<number>();
  for (const amount of STANDARD_TENDER_CENTS) {
    if (amount > safeUnpaid) candidateCents.add(amount);
  }
  for (const step of [100_00, 500_00, 1000_00]) {
    const rounded = Math.ceil(safeUnpaid / step) * step;
    if (rounded > safeUnpaid) candidateCents.add(rounded);
  }
  const extra = [...candidateCents]
    .sort((a, b) => a - b)
    .slice(0, 4)
    .map((cents) => ({
      label: `฿${(cents / 100).toLocaleString("en-US")}`,
      value: formatBaht(cents),
      cents,
    }));
  return [...options, ...extra];
}

const time = (value: string | null) => value ? new Date(value).toLocaleString("th-TH", { timeZone: "Asia/Bangkok", dateStyle: "short", timeStyle: "short" }) : "ไม่ทราบเวลา";

// Bill reads (every 8 s) with filters, plus serve / take payment / cancel and their dialogs.
// `stale` stays true until a read after the last change succeeds, so payment is never taken
// against an outdated total; each mutation bumps the request version to drop in-flight reads.
export function useBills({ initialView = "current", activeOnly = false }: { initialView?: "current" | "history"; activeOnly?: boolean } = {}) {
  const [cancelTarget, setCancelTarget] = useState<{ id: string; number: string; billNumber: string } | null>(null);
  const [cancellationReason, setCancellationReason] = useState("");
  const router = useRouter();
  const [updatedAt, setUpdatedAt] = useState<number | null>(null);
  const [bills, setBills] = useState<Bill[]>([]);
  const [view, setView] = useState<string>(initialView);
  const [table, setTable] = useState("");
  const [date, setDate] = useState("");
  const [page, setPage] = useState(1);
  const [counts, setCounts] = useState({ current: 0, history: 0, pages: 1 });
  const [loading, setLoading] = useState(true);
  const [stale, setStale] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [lastPaidBillId, setLastPaidBillId] = useState<string | null>(null);
  const [storeInfo, setStoreInfo] = useState<{ name: string; address: string | null; contactPhone: string | null }>({
    name: "",
    address: null,
    contactPhone: null,
  });
  const [paymentBill, setPaymentBill] = useState<Bill | null>(null);
  const [method, setMethod] = useState<PaymentMethod>("cash");
  const [cash, setCash] = useState("");
  const [transferChecked, setTransferChecked] = useState(false);
  const [transferRef, setTransferRef] = useState("");
  const receivedCents = method === "transfer" ? paymentBill?.unpaidCents ?? 0 : parseBaht(cash);
  const paymentValid = paymentBill && receivedCents !== null && receivedCents >= paymentBill.unpaidCents && (method === "cash" || transferChecked);
  const requestState = useRef({ mounted: false, version: 0, working: false });
  const pendingRead = useRef<number | null>(null);
  const load = useCallback(async (afterMutation = false) => {
    const state = requestState.current;
    // Polls share a pending read; filter changes and completed mutations can replace it.
    if (!afterMutation && pendingRead.current === state.version) return;
    const version = ++state.version;
    pendingRead.current = version;
    try {
      const search = new URLSearchParams({
        view,
        page: String(page),
        ...(activeOnly && view === "current" ? { scope: "active" } : {}),
        ...(table ? { table } : {}),
        ...(date ? { date } : {}),
      });
      const response = await fetch(`/api/bills?${search}`, { cache: "no-store" });
      const result = await response.json();
      if (!state.mounted || version !== state.version) return;
      if (response.status === 401 || response.status === 403) { setBills([]); router.replace("/workspace"); return; }
      if (!response.ok || !result.success) throw new Error(result.error || "โหลดบิลไม่สำเร็จ");
      setUpdatedAt(Date.now());
      setBills(result.data); setStale(false); setError(""); setCounts({ current: result.currentCount, history: result.historyCount, pages: result.pageCount });
      if (result.store && typeof result.store === "object") {
        setStoreInfo({
          name: typeof result.store.name === "string" ? result.store.name : "",
          address: typeof result.store.address === "string" ? result.store.address : null,
          contactPhone: typeof result.store.contactPhone === "string" ? result.store.contactPhone : null,
        });
      }
      if (page > result.pageCount) setPage(result.pageCount);
    } catch (error) { if (state.mounted && version === state.version) { setStale(true); setError(error instanceof Error ? error.message : "เชื่อมต่อไม่ได้ กรุณาลองใหม่"); } }
    finally {
      if (pendingRead.current === version) pendingRead.current = null;
      if (state.mounted && version === state.version) setLoading(false);
    }
  }, [view, page, table, date, activeOnly, router]);
  useEffect(() => {
    const state = requestState.current; state.mounted = true;
    const initial = setTimeout(() => { setLoading(true); setError(""); setNotice(""); setBills([]); void load(); }, 0);
    const stopPolling = startVisiblePolling(() => { if (!state.working) void load(); }, 8000);
    return () => { state.mounted = false; ++state.version; clearTimeout(initial); stopPolling(); };
  }, [load]);

  async function pay() {
    if (!paymentBill || !paymentValid || requestState.current.working) return;
    const state = requestState.current; state.working = true; ++state.version; setBusy(true); setError(""); setNotice("");
    try {
      const response = await fetch(`/api/bills/${paymentBill.id}/payment`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({
        anchorOrderId: paymentBill.anchorOrderId, expectedOrderIds: paymentBill.unpaidOrderIds, expectedTotalCents: paymentBill.unpaidCents,
        method, receivedCents,
        ...(method === "transfer" && transferRef.trim() ? { transferRef: transferRef.trim() } : {}),
      }) });
      const result = await response.json();
      if (!state.mounted) return;
      if (!response.ok || !result.success) {
        if (response.status === 409) { setPaymentBill(null); await load(true); }
        throw new Error(result.error || "บันทึกรับเงินไม่สำเร็จ");
      }
      const paidId = paymentBill.id;
      setLastPaidBillId(paidId);
      setNotice(`บันทึก${method === "cash" ? "เงินสด" : "เงินโอน"}บิล ${paymentBill.number} ฿${formatBaht(result.data.paidCents)} แล้ว${method === "cash" ? ` · เงินทอน ฿${formatBaht(result.data.changeCents)}` : ""}`);
      setPaymentBill(null); await load(true);
    } catch (error) { if (state.mounted) setError(error instanceof Error ? error.message : "ยืนยันผลรับเงินไม่ได้ กรุณาอัปเดตข้อมูลเพื่อตรวจสอบก่อนทำซ้ำ"); }
    finally { state.working = false; if (state.mounted) setBusy(false); }
  }
  async function deliver(id: string) {
    if (requestState.current.working) return;
    const state = requestState.current; state.working = true; ++state.version; setBusy(true); setError(""); setNotice("");
    try {
      const response = await fetch(`/api/orders/${id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ delivered: true }) });
      const result = await response.json();
      if (!response.ok || !result.success) throw new Error(result.error || "ยืนยันเสิร์ฟไม่สำเร็จ");
      await load(true);
      if (state.mounted) setNotice("บันทึกว่าเสิร์ฟครบออเดอร์แล้ว");
    } catch (error) { if (state.mounted) setError(error instanceof Error ? error.message : "เชื่อมต่อไม่ได้ กรุณาอัปเดตสถานะก่อนลองใหม่"); }
    finally { state.working = false; if (state.mounted) setBusy(false); }
  }
  async function cancelOrder() {
    if (!cancelTarget || !cancellationReason.trim() || cancellationReason.length > 300 || requestState.current.working) return;
    const id = cancelTarget.id;
    const state = requestState.current; state.working = true; ++state.version; setBusy(true); setError(""); setNotice("");
    try {
      const response = await fetch(`/api/orders/${id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ status: "cancelled", cancellationReason }) });
      const result = await response.json();
      if (!response.ok || !result.success) throw new Error(result.error || "ยกเลิกไม่สำเร็จ");
      if (state.mounted) { setCancelTarget(null); setCancellationReason(""); await load(true); }
    } catch (error) { if (state.mounted) setError(error instanceof Error ? error.message : "ยกเลิกไม่สำเร็จ"); }
    finally { state.working = false; if (state.mounted) setBusy(false); }
  }

  function openPayment(bill: Bill) { setError(""); setLastPaidBillId(null); setMethod("cash"); setCash(""); setTransferChecked(false); setTransferRef(""); setPaymentBill(bill); }
  function clearLastPaidBill() { setLastPaidBillId(null); }
  function startCancel(target: CancelTarget) { setError(""); setCancellationReason(""); setCancelTarget(target); }

  const dialogs = <>
    {cancelTarget && <Dialog open onOpenChange={open => { if (!open && !busy) setCancelTarget(null); }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle className="break-words">ยกเลิกออเดอร์ {cancelTarget.number}</DialogTitle>
          <DialogDescription className="break-words">บิล {cancelTarget.billNumber} · กรุณาระบุเหตุผลก่อนยืนยัน ระบบจะบันทึกผู้ดำเนินการและเวลายกเลิก</DialogDescription>
        </DialogHeader>
        <label className="space-y-2 text-sm">
          <span>เหตุผลการยกเลิก</span>
          <textarea aria-label="เหตุผลการยกเลิก" maxLength={300} rows={3} value={cancellationReason}
            disabled={busy} onChange={event => setCancellationReason(event.target.value)}
            className="w-full rounded-md border bg-background p-3" placeholder="เช่น ลูกค้าเปลี่ยนใจ หรือวัตถุดิบหมด" />
        </label>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="outline" className="min-h-11" disabled={busy} onClick={() => setCancelTarget(null)}>กลับ</Button>
          <Button variant="destructive" className="min-h-11" disabled={busy || !cancellationReason.trim()} onClick={() => void cancelOrder()}>
            {busy ? "กำลังยกเลิก…" : "ยืนยันยกเลิกออเดอร์"}
          </Button>
        </div>
      </DialogContent>
    </Dialog>}
    <Dialog open={!!paymentBill} onOpenChange={(open) => { if (!open && !busy) setPaymentBill(null); }}>
      <DialogContent showCloseButton={!busy}>
        <DialogHeader><DialogTitle>ยืนยันรับเงินรวมทั้งบิล</DialogTitle><DialogDescription>ยืนยันหลังรับเงินสดหรือตรวจยอดโอนแล้ว ระบบจะบันทึกรับเงินของรายการที่ค้างในบิลนี้</DialogDescription></DialogHeader>
        {paymentBill && <div className="min-w-0 space-y-3 text-sm">
          <p className="break-words font-semibold">
            {paymentBill.channel === "takeaway"
              ? `สั่งกลับบ้าน · คิว ${paymentBill.queueLabel || "-"}`
              : `โต๊ะ ${paymentBill.tableNumber ?? "—"}`} · <span className="break-all">{paymentBill.number}</span>
          </p>
          <p>{paymentBill.openedAt ? "เปิดโต๊ะ" : "สั่งครั้งแรก"} {time(paymentBill.openedAt || paymentBill.firstOrderedAt)}</p>
          <p>รับเงินสำหรับ {paymentBill.unpaidOrderIds.length} ออเดอร์ · รวม <strong className="text-xl">฿{formatBaht(paymentBill.unpaidCents)}</strong></p>
          <fieldset disabled={busy} className="min-w-0 space-y-3"><legend className="mb-2 font-medium">ช่องทางรับเงิน</legend>
            <div className="grid grid-cols-1 gap-2 min-[360px]:grid-cols-2">{(["cash", "transfer"] as const).map((value) => <label key={value} className="flex min-h-11 items-center gap-2 rounded-lg border px-3"><input type="radio" name="payment-method" value={value} checked={method === value} onChange={() => { setMethod(value); setTransferChecked(false); setTransferRef(""); }} />{value === "cash" ? "เงินสด" : "โอน / พร้อมเพย์"}</label>)}</div>
            {method === "cash" ? <>
              <div className="space-y-1.5">
                <p className="text-xs text-muted-foreground">เลือกยอดรับเงินด่วน</p>
                <div className="flex flex-wrap gap-2" role="group" aria-label="ปุ่มเลือกยอดเงินสดด่วน">
                  {quickTenderOptions(paymentBill.unpaidCents).map((option) => (
                    <Button
                      key={option.label}
                      type="button"
                      variant={cash === option.value ? "default" : "outline"}
                      className="min-h-11 px-3 tabular-nums"
                      disabled={busy}
                      onClick={() => setCash(option.value)}
                    >
                      {option.label}
                    </Button>
                  ))}
                </div>
              </div>
              <label className="block">รับเงินสด (บาท)<input aria-label="รับเงินสด (บาท)" inputMode="decimal" value={cash} onChange={(event) => setCash(event.target.value)} placeholder="เช่น 500.00" className="mt-1 min-h-11 w-full rounded-lg border bg-background px-3" /></label>
              <p aria-live="polite">{receivedCents === null ? "กรอกจำนวนเงินไม่เกิน 2 ตำแหน่งทศนิยม" : receivedCents < paymentBill.unpaidCents ? `ยังขาด ฿${formatBaht(paymentBill.unpaidCents - receivedCents)}` : `เงินทอน ฿${formatBaht(receivedCents - paymentBill.unpaidCents)}`}</p></> :
              <div className="space-y-3">
                <label className="block">เลขอ้างอิงสลิป / ธุรกรรม (ไม่บังคับ — ช่วยกันสลิปซ้ำ)<input aria-label="เลขอ้างอิงการโอน" value={transferRef} maxLength={80} onChange={(event) => setTransferRef(event.target.value)} placeholder="เช่น เลขท้ายสลิปหรือรหัสอ้างอิงธนาคาร" className="mt-1 min-h-11 w-full rounded-lg border bg-background px-3" /></label>
                <label className="flex min-h-11 items-center gap-2"><input type="checkbox" checked={transferChecked} onChange={(event) => setTransferChecked(event.target.checked)} />ตรวจสอบเงินเข้าบัญชีร้านตรงตามยอดแล้ว</label>
              </div>}
          </fieldset>
          <p className="text-xs text-muted-foreground">ยอดนี้หักรายการที่รับเงินแล้วและยกเลิกแล้ว หากมีการเปลี่ยนรายการ ระบบจะให้ตรวจยอดใหม่</p>
          {error && <p role="alert" className="text-destructive">{error}</p>}
          <div className="flex flex-col-reverse gap-2 sm:flex-row"><Button variant="outline" className="min-h-11 w-full sm:w-auto" disabled={busy} onClick={() => setPaymentBill(null)}>ย้อนกลับ</Button><Button className="min-h-11 w-full sm:flex-1" disabled={busy || !paymentValid} onClick={() => void pay()}>{busy ? "กำลังบันทึก…" : "ยืนยันว่าได้รับเงินแล้ว"}</Button></div>
        </div>}
      </DialogContent>
    </Dialog>
  </>;


  return {
    bills, counts, loading, stale, updatedAt, view, setView, page, setPage, table, setTable, date, setDate,
    busy, error, setError, notice, lastPaidBillId, clearLastPaidBill, storeInfo, load, openPayment, deliver, startCancel, dialogs,
  };
}
