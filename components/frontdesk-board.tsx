// @refresh reset
"use client";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { QRCodeSVG } from "qrcode.react";
import {
  ArrowLeft,
  Ban,
  Bell,
  Check,
  Copy,
  ExternalLink,
  Lock,
  Printer,
  QrCode,
  RefreshCw,
  ShoppingBag,
  Volume2,
  VolumeX,
  WifiOff,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { CounterPosDialog, type CounterPosOrderCreated } from "@/components/counter-pos-dialog";
import { MenuAvailabilityDrawer } from "@/components/menu-availability-drawer";
import { PrintSheetDialog, type PrintJob } from "@/components/print-sheet";
import { useConfirmation } from "@/hooks/use-confirmation";
import { useFloor, type TableItem } from "@/hooks/use-floor";
import { useBills } from "@/hooks/use-bills";
import { useServiceRequests, type StaffRequest } from "@/hooks/use-service-requests";
import { useOnlineStatus } from "@/hooks/use-online-status";
import { useWakeLock } from "@/hooks/use-wake-lock";
import { type Bill, type OrderChannel, ORDER_STATUS_LABELS, formatBaht } from "@/lib/billing";
import { formatSelectedOptionsSummary } from "@/lib/menu-options";
import { customerQrToken } from "@/lib/customer-qr";
import { COOKING_LABELS } from "@/lib/permissions";
import { REQUEST_LABELS } from "@/lib/customer-session-view";
import {
  getAudioUnlockState,
  playWebAudioNotes,
  subscribeAudioUnlockState,
  unlockAudio,
} from "@/lib/sound-effects";
import { TABLE_KIND_LABELS, pickDefaultTable, tableKind, type TableKind } from "@/lib/table-board";
import { cn } from "@/lib/utils";

const KIND_STYLES: Record<TableKind, { tile: string; label: string; dot: string }> = {
  free: { tile: "border-border bg-card", label: "text-muted-foreground", dot: "bg-muted-foreground/40" },
  open: { tile: "border-dashed border-muted-foreground/50 bg-muted/40", label: "text-foreground", dot: "bg-muted-foreground" },
  cooking: { tile: "border-sky-300 bg-sky-50 dark:border-sky-800 dark:bg-sky-950/40", label: "text-sky-700 dark:text-sky-300", dot: "bg-sky-500" },
  ready: { tile: "border-orange-400 bg-orange-50 dark:border-orange-700 dark:bg-orange-950/40", label: "text-orange-700 dark:text-orange-300", dot: "bg-orange-500" },
  unpaid: { tile: "border-emerald-300 bg-emerald-50 dark:border-emerald-800 dark:bg-emerald-950/30", label: "text-emerald-700 dark:text-emerald-300", dot: "bg-emerald-400" },
  done: { tile: "border-emerald-600 bg-emerald-100 dark:border-emerald-500 dark:bg-emerald-900/50", label: "text-emerald-800 dark:text-emerald-200", dot: "bg-emerald-600" },
  checking: { tile: "border-border bg-muted/60 animate-pulse", label: "text-muted-foreground", dot: "bg-muted-foreground/60" },
};
const KIND_ORDER: TableKind[] = ["free", "open", "cooking", "ready", "unpaid", "done", "checking"];
const SHORT_REQUEST: Record<StaffRequest["kind"], string> = { assistance: "เรียก", bill: "ขอบิล" };

const READY_CHIME_NOTES = [
  { freq: 880, offset: 0, duration: 0.25, gain: 0.24, type: "triangle" as const },
  { freq: 1174.66, offset: 0.16, duration: 0.45, gain: 0.28, type: "triangle" as const },
] as const;

const getServerAudioState = () => "unsupported" as const;

const pad = (n: number) => String(n).padStart(2, "0");
const clock = (value: string | null) => value ? new Date(value).toLocaleTimeString("th-TH", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Bangkok" }) : "";

type Entry = { table: TableItem; bill: Bill | null; kind: TableKind; requests: StaffRequest[] };

// One screen for the counter iPad: floor grid on the left, the selected table's bill on the right.
// Container queries ensure /dashboard/tables stays spacious even when the desktop sidebar is expanded.
export function FrontdeskBoard() {
  const isOnline = useOnlineStatus();
  useWakeLock(true);
  const audioState = useSyncExternalStore(
    subscribeAudioUnlockState,
    getAudioUnlockState,
    getServerAudioState
  );
  const floor = useFloor();
  const bills = useBills({ activeOnly: true });
  const service = useServiceRequests();
  const { confirm, confirmationDialog } = useConfirmation();
  const [selected, setSelected] = useState<number | null>(null);
  const [panelOpen, setPanelOpen] = useState(false);
  const [isOverlay, setIsOverlay] = useState(false);
  const [menuOrder, setMenuOrder] = useState<string | null>(null);
  const [showRequests, setShowRequests] = useState(false);
  const [menuDrawerOpen, setMenuDrawerOpen] = useState(false);
  const [posOpen, setPosOpen] = useState(false);
  const [posChannel, setPosChannel] = useState<OrderChannel>("takeaway");
  const [posTableNumber, setPosTableNumber] = useState<number | null>(null);
  const [posNotice, setPosNotice] = useState<{ text: string; billId: string } | null>(null);
  const [printJob, setPrintJob] = useState<PrintJob | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const panelCloseRef = useRef<HTMLButtonElement | null>(null);
  const lastFocusedTable = useRef<number | null>(null);
  const previousReadyItemsRef = useRef<Set<string> | null>(null);
  const soundEnabledRef = useRef(service.soundEnabled);

  useEffect(() => {
    soundEnabledRef.current = service.soundEnabled;
  }, [service.soundEnabled]);

  const billByTable = new Map(bills.bills.filter((bill) => bill.current && bill.channel !== "takeaway" && bill.tableNumber !== null).map((bill) => [bill.tableNumber as number, bill]));
  const takeawayBills = bills.bills.filter((bill) => bill.channel === "takeaway");
  const entries: Entry[] = floor.tables.map((table) => {
    const bill = table.status === "occupied" ? billByTable.get(table.tableNumber) ?? null : null;
    // Until a bill read succeeds an occupied table's state is unknown; never guess "open" from no data.
    const kind = table.status === "occupied" && bills.stale ? "checking" : tableKind(table, bill);
    return { table, bill, kind, requests: service.requests.filter((request) => request.tableNumber === table.tableNumber) };
  });
  const fallback = pickDefaultTable(entries.map((e) => ({ tableNumber: e.table.tableNumber, kind: e.kind, hasRequest: e.requests.length > 0 })));
  const dataReady = !floor.isLoading && !bills.stale;

  // Chime gently when a new table or takeaway queue transitions into "ready" (skip initial page load).
  const readyKey = [
    ...entries
      .filter((entry) => entry.kind === "ready")
      .map((entry) => `table:${entry.table.tableNumber}`),
    ...takeawayBills
      .filter((bill) =>
        bill.orders.some((order) => order.servingRequired && !order.deliveredAt && order.status === "served")
      )
      .map((bill) => `tw:${bill.id}`),
  ]
    .sort()
    .join(",");

  useEffect(() => {
    if (!dataReady) return;
    const nextReady = new Set(readyKey ? readyKey.split(",") : []);
    if (previousReadyItemsRef.current !== null && soundEnabledRef.current) {
      const hasNewReady = [...nextReady].some((key) => !previousReadyItemsRef.current!.has(key));
      if (hasNewReady) {
        playWebAudioNotes(READY_CHIME_NOTES);
      }
    }
    previousReadyItemsRef.current = nextReady;
  }, [dataReady, readyKey]);

  // Pin the automatic default once real data is loaded (via async timer in effect so neither
  // render nor synchronous effect triggers cascading renders) so polls never jump selection.
  useEffect(() => {
    if (selected !== null || fallback === null || !dataReady) return;
    const timer = setTimeout(() => setSelected((prev) => prev ?? fallback), 0);
    return () => clearTimeout(timer);
  }, [selected, fallback, dataReady]);

  const current = entries.find((e) => e.table.tableNumber === selected) ?? entries.find((e) => e.table.tableNumber === fallback) ?? null;
  const strayRequests = service.requests.filter((request) => !entries.some((e) => e.table.tableNumber === request.tableNumber));
  // Only failed reads mean stale data; refused actions are shown as their own alerts.
  const failed = Boolean(floor.readError || (bills.stale && !bills.loading) || service.error);
  const counts = KIND_ORDER.map((kind) => [kind, entries.filter((e) => e.kind === kind).length] as const).filter(([, count]) => count > 0);
  const lastPaidBill = bills.lastPaidBillId ? bills.bills.find((b) => b.id === bills.lastPaidBillId) ?? null : null;
  const posCreatedBill = posNotice ? bills.bills.find((b) => b.id === posNotice.billId) ?? null : null;

  function openCounterPos(channel: OrderChannel, tableNumber: number | null = null) {
    setPosChannel(channel);
    setPosTableNumber(tableNumber);
    setPosOpen(true);
  }

  function handlePosOrderCreated(result: CounterPosOrderCreated) {
    const label =
      result.channel === "takeaway"
        ? `สร้างออเดอร์กลับบ้าน คิว ${result.queueLabel || "-"} (${result.billNumber}) แล้ว${result.paidNow ? " · รับเงินแล้ว" : " · รอรับเงิน"}`
        : `ส่งออเดอร์ให้โต๊ะ ${result.tableNumber ?? "—"} (${result.billNumber}) แล้ว`;
    setPosNotice({ text: label, billId: result.billId });
    if (result.channel === "dine_in" && result.tableNumber !== null) {
      setSelected(result.tableNumber);
    }
    void bills.load(true);
    void floor.fetchTables();
  }

  function openReceiptPrint(bill: Bill) {
    setPrintJob({
      kind: "receipt",
      storeName: floor.storeName || bills.storeInfo?.name || "ScanSip",
      storeAddress: floor.storeAddress ?? bills.storeInfo?.address ?? null,
      storeContactPhone: floor.storeContactPhone ?? bills.storeInfo?.contactPhone ?? null,
      bill,
    });
  }

  // Track whether the board container is narrower than 900px (overlay bill panel mode) so body
  // scroll lock, Escape binding, and dialog ARIA stay strictly in sync across resize/rotation.
  useEffect(() => {
    const el = containerRef.current;
    if (el && typeof ResizeObserver !== "undefined") {
      const observer = new ResizeObserver((entries) => {
        const width = entries[0]?.contentRect.width ?? el.clientWidth;
        setIsOverlay(width < 900);
      });
      observer.observe(el);
      return () => observer.disconnect();
    }
    if (typeof window === "undefined") return;
    const measure = () => {
      const width =
        containerRef.current?.clientWidth ??
        (typeof window.innerWidth === "number" ? window.innerWidth : 1024);
      setIsOverlay(width < 900);
    };
    const timer = setTimeout(measure, 0);
    if (typeof window.addEventListener === "function") {
      window.addEventListener("resize", measure);
      return () => {
        clearTimeout(timer);
        window.removeEventListener("resize", measure);
      };
    }
    return () => clearTimeout(timer);
  }, []);

  // On narrow containers (<900px) the bill panel covers the screen; lock scroll, handle Escape,
  // move focus into the overlay, and restore focus to the selected table tile when closed.
  const panelVisible = panelOpen && current !== null;
  useEffect(() => {
    if (!panelVisible || !isOverlay) return;
    const body = typeof document !== "undefined" ? document.body : null;
    const previousOverflow = body?.style?.overflow ?? "";
    if (body?.style) body.style.overflow = "hidden";
    panelCloseRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setPanelOpen(false);
        const tableNo = lastFocusedTable.current;
        if (tableNo !== null) {
          containerRef.current?.querySelector<HTMLButtonElement>(`button[data-table="${tableNo}"]`)?.focus();
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      if (body?.style) body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [panelVisible, isOverlay]);

  function choose(tableNumber: number) {
    lastFocusedTable.current = tableNumber;
    setSelected(tableNumber);
    setMenuOrder(null);
    setPanelOpen(true);
  }
  function closePanel() {
    setPanelOpen(false);
    const tableNo = lastFocusedTable.current;
    if (tableNo !== null) {
      containerRef.current?.querySelector<HTMLButtonElement>(`button[data-table="${tableNo}"]`)?.focus();
    }
  }
  function retry() { floor.clearError(); bills.setError(""); void floor.fetchTables(); void bills.load(); void service.reload(); }
  async function closeTable(table: TableItem) {
    if (await confirm({ title: `ปิดโต๊ะ ${pad(table.tableNumber)}`, description: "QR รอบนี้จะใช้สั่งต่อไม่ได้ กรุณาตรวจสอบการรับเงินและการเสิร์ฟให้ครบก่อนปิดโต๊ะ", confirmLabel: "ยืนยันปิดโต๊ะ" })) {
      await floor.performAction("close_session", { tableNumber: table.tableNumber, expectedSessionToken: table.currentSessionToken });
    }
  }

  function renderRequest(request: StaffRequest, withTable: boolean) {
    return <div key={request.id} className="flex items-center justify-between gap-3 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-100">
      <span className="min-w-0 flex-1 break-words font-medium">{withTable ? `โต๊ะ ${request.tableNumber} · ` : ""}{REQUEST_LABELS[request.kind]} · {clock(request.createdAt)}</span>
      <Button className="min-h-11 shrink-0" disabled={service.busy.includes(request.id)} onClick={() => service.resolve(request.id)}>
        {service.busy.includes(request.id) ? "กำลังบันทึก…" : "ช่วยแล้ว"}
      </Button>
    </div>;
  }

  const isPlanLocked = (table: TableItem) =>
    floor.storeMaxTables !== null &&
    table.tableNumber > floor.storeMaxTables &&
    table.status !== "occupied";
  const lockedTablesCount = entries.filter((entry) => isPlanLocked(entry.table)).length;

  function renderTile(entry: Entry) {
    const { table, bill, kind, requests } = entry;
    const locked = isPlanLocked(table);
    const style = KIND_STYLES[kind];
    const isSelected = current?.table.tableNumber === table.tableNumber;
    return <button key={table.id} type="button" data-table={table.tableNumber} data-plan-locked={locked ? "true" : undefined} aria-pressed={isSelected}
      onClick={() => choose(table.tableNumber)}
      className={cn("relative flex min-h-28 flex-col rounded-2xl border-2 p-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50",
        locked ? "border-dashed border-border/80 bg-muted/40 opacity-80" : style.tile,
        isSelected && "outline outline-[3px] outline-offset-2 outline-foreground")}>
      <span className="flex w-full items-start justify-between gap-1">
        <span className="text-3xl font-bold leading-none tabular-nums">{pad(table.tableNumber)}</span>
        {requests.length > 0 ? <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-amber-700 px-2 py-0.5 text-xs font-semibold text-white">
          <Bell className="size-3" aria-hidden="true" />{SHORT_REQUEST[requests[0].kind]}{requests.length > 1 ? ` ${requests.length}` : ""}
        </span> : locked ? <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
          <Lock className="size-3" aria-hidden="true" />ล็อก
        </span> : null}
      </span>
      <span className={cn("mt-1.5 text-sm font-semibold", locked ? "text-muted-foreground" : style.label)}>{locked ? "ล็อกตามแพ็กเกจ" : TABLE_KIND_LABELS[kind]}</span>
      <span className="mt-auto flex w-full flex-wrap items-end justify-between gap-x-2 gap-y-0.5 pt-2 text-xs text-muted-foreground">
        {locked ? <span>เกินโควตาแพ็กเกจ</span> : kind === "free" ? <span>แตะเพื่อเปิดโต๊ะ</span> : <>
          <span className="whitespace-nowrap">เปิด {clock(table.sessionStartedAt)}</span>
          {bill && bill.totalCents > 0 && <strong className="whitespace-nowrap text-sm text-foreground tabular-nums">฿{formatBaht(bill.totalCents)}</strong>}
        </>}
      </span>
    </button>;
  }

  function renderOrders(bill: Bill) {
    return bill.orders.map((order, index) => {
      const cancellable = !["completed", "cancelled"].includes(order.status) && !order.deliveredAt && order.paymentStatus === "unpaid";
      const servable = order.servingRequired && !order.deliveredAt && order.status === "served";
      return <div key={order.id} className="space-y-2 border-t border-border/60 py-3 first:border-t-0">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
          <span className="min-w-0 flex-1 break-words">ครั้งที่ {index + 1} · <span className="break-all">{order.orderNumber}</span> · {clock(order.createdAt)}</span>
          <span className="flex shrink-0 items-center gap-1 whitespace-nowrap">
            <span className={cn("rounded-full px-2 py-0.5", servable ? "bg-orange-100 text-orange-800 dark:bg-orange-950 dark:text-orange-200" : "bg-muted text-foreground")}>
              {order.deliveredAt ? "เสิร์ฟแล้ว" : ORDER_STATUS_LABELS[order.status]}
            </span>
            {cancellable && <Button variant="ghost" size="icon" className="size-9" aria-label={`ตัวเลือกครั้งที่ ${index + 1}`}
              onClick={() => setMenuOrder(menuOrder === order.id ? null : order.id)}>⋯</Button>}
          </span>
        </div>
        {menuOrder === order.id && cancellable && <Button variant="destructive" className="min-h-11 w-full" disabled={bills.busy}
          onClick={() => { setMenuOrder(null); bills.startCancel({ id: order.id, number: order.orderNumber, billNumber: bill.number }); }}>ยกเลิกครั้งที่ {index + 1}</Button>}
        <ul className={cn("space-y-1 text-sm", order.status === "cancelled" && "text-muted-foreground line-through")}>
          {order.items.map((item) => {
            const optionsSummary = formatSelectedOptionsSummary(item.selectedOptions);
            return <li key={item.id} className="flex justify-between gap-3">
            <span className="min-w-0 break-words">{item.quantity}× {item.menuName}
              {optionsSummary && <span className="block text-xs font-medium text-foreground/80 no-underline">{optionsSummary}</span>}
              <span className="block text-xs text-muted-foreground no-underline">{order.status === "cancelled" ? "ยกเลิก" : COOKING_LABELS[item.status]}{item.specialInstruction ? ` · ${item.specialInstruction}` : ""}</span>
            </span>
            <span className="shrink-0 tabular-nums">฿{(Number(item.unitPrice) * item.quantity).toFixed(2)}</span>
          </li>;
          })}
        </ul>
        {order.customerNote && <p className="break-words rounded-md bg-muted p-2 text-xs">ข้อความถึงครัว: {order.customerNote}</p>}
        {order.status === "cancelled" && order.cancellationReason && <p className="break-words text-xs text-muted-foreground">เหตุผลที่ยกเลิก: {order.cancellationReason}</p>}
        {bill.current && servable && <Button className="min-h-12 w-full bg-orange-700 text-white hover:bg-orange-800" disabled={bills.busy || bills.stale}
          onClick={() => bills.deliver(order.id)}>เสิร์ฟแล้ว · ครบออเดอร์นี้</Button>}
      </div>;
    });
  }

  function renderPanel(entry: Entry) {
    const { table, bill, kind, requests } = entry;
    const occupied = table.status === "occupied";
    const locked = isPlanLocked(table);
    const canPay = bill && bill.unpaidOrderIds.length > 0;
    const hasPrintableBill = Boolean(
      bill && (bill.orders.some((order) => order.status !== "cancelled") || bill.payments.length > 0)
    );
    return <>
      <div className="shrink-0 border-b border-border/60 p-4">
        <Button ref={panelCloseRef} variant="ghost" className="mb-2 min-h-11 px-2 @[900px]:hidden" onClick={closePanel}><ArrowLeft aria-hidden="true" /> กลับไปผังโต๊ะ</Button>
        <h2 className="text-2xl font-bold">โต๊ะ {pad(table.tableNumber)}</h2>
        <p className="break-words text-sm text-muted-foreground">{locked ? "ล็อกตามแพ็กเกจ" : TABLE_KIND_LABELS[kind]}{occupied && table.sessionStartedAt ? ` · เปิดรอบ ${clock(table.sessionStartedAt)}` : ""}{bill ? <> · บิล <span className="break-all">{bill.number}</span></> : ""}</p>
      </div>
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4 [@media(max-height:540px)]:flex-none [@media(max-height:540px)]:overflow-visible">
        {requests.map((request) => renderRequest(request, false))}
        {!occupied && locked && (
          <div role="status" className="rounded-xl border border-amber-300/80 bg-amber-50/80 p-4 text-sm text-amber-950 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
            <p className="flex items-center gap-1.5 font-semibold">
              <Lock className="size-4 shrink-0" aria-hidden="true" />
              โต๊ะนี้ถูกล็อกตามโควตาแพ็กเกจ
            </p>
            <p className="mt-1.5 text-xs leading-relaxed">
              แพ็กเกจปัจจุบันเปิดรับลูกค้ารอบใหม่ได้สูงสุด {floor.storeMaxTables} โต๊ะ (โต๊ะ 1–{floor.storeMaxTables}) โต๊ะเดิมและประวัติออเดอร์ยังอยู่ครบ และจะกลับมาเปิดใช้งานได้ทันทีหลังต่ออายุหรืออัปเกรดแพ็กเกจ
            </p>
          </div>
        )}
        {!occupied && !locked && <p className="py-8 text-center text-sm text-muted-foreground">ยังไม่มีลูกค้า</p>}
        {occupied && (!bill || !bill.orders.length) && <p className="py-8 text-center text-sm text-muted-foreground">เปิดโต๊ะแล้ว รอลูกค้าสั่งอาหาร</p>}
        {bill && renderOrders(bill)}
        {bill && bill.payments.length > 0 && <details className="rounded-lg border p-3 text-sm">
          <summary className="min-h-11 cursor-pointer font-medium">ประวัติรับเงิน {bill.payments.length} ครั้ง</summary>
          <ul className="space-y-1 pt-2">{bill.payments.map((payment) => <li key={payment.id} className="break-words">{payment.method === "cash" ? "เงินสด" : "เงินโอน"} ฿{formatBaht(payment.amountCents)} · {clock(payment.createdAt)}{payment.method === "cash" ? ` · ทอน ฿${formatBaht(payment.changeCents)}` : payment.transferRef ? <> · อ้างอิง <span className="break-all">{payment.transferRef}</span></> : ""}</li>)}</ul>
        </details>}
      </div>
      <div className="shrink-0 space-y-2 border-t border-border/60 p-4">
        {bill && <div className="flex items-baseline justify-between text-lg font-bold"><span>รวม</span><span className="tabular-nums">฿{formatBaht(bill.totalCents)}</span></div>}
        {bill && bill.paidCents > 0 && <p className="flex justify-between text-sm text-muted-foreground"><span>รับเงินแล้ว</span><span>฿{formatBaht(bill.paidCents)}</span></p>}
        {!occupied ? (locked ? <>
          <Button className="min-h-12 w-full gap-1.5 text-sm" variant="outline" disabled>
            <Lock className="size-4" aria-hidden="true" />
            ล็อกตามแพ็กเกจ (เกิน {floor.storeMaxTables} โต๊ะ)
          </Button>
          {floor.canManageTables ? (
            <Button className="min-h-11 w-full" render={<Link href="/dashboard/billing" />}>
              ต่ออายุ / อัปเกรดแพ็กเกจ
            </Button>
          ) : (
            <p className="text-center text-xs text-muted-foreground">
              กรุณาแจ้งเจ้าของร้านเพื่อต่ออายุหรืออัปเกรดแพ็กเกจ
            </p>
          )}
        </> : <Button className="min-h-12 w-full text-base" disabled={!!floor.processing}
          onClick={() => floor.performAction("open_session", { tableNumber: table.tableNumber })}>
          {floor.processing === String(table.tableNumber) ? "กำลังเปิดโต๊ะ..." : "เปิดโต๊ะและสร้าง QR"}
        </Button>) : <>
          {canPay && <Button className="min-h-12 w-full text-base" variant={kind === "unpaid" ? "default" : "outline"} disabled={bills.busy || bills.stale}
            onClick={() => bills.openPayment(bill)}>รับเงิน ฿{formatBaht(bill.unpaidCents)}</Button>}
          <div className={cn("grid gap-2", hasPrintableBill && bill ? "grid-cols-2" : "grid-cols-1")}>
            <Button
              variant="outline"
              className="h-auto min-h-11 w-full gap-1.5 whitespace-normal px-2.5 py-2 text-xs leading-tight sm:text-sm"
              onClick={() => openCounterPos("dine_in", table.tableNumber)}
            >
              <ShoppingBag className="size-4 shrink-0" aria-hidden="true" />
              <span>สั่งเพิ่มให้โต๊ะ {table.tableNumber}</span>
            </Button>
            {hasPrintableBill && bill && (
              <Button variant="outline" className="h-auto min-h-11 w-full gap-1.5 whitespace-normal px-2.5 py-2 text-xs leading-tight sm:text-sm" onClick={() => openReceiptPrint(bill)}>
                <Printer className="size-4 shrink-0" aria-hidden="true" />
                <span>พิมพ์ใบเสร็จ</span>
              </Button>
            )}
          </div>
          <div className="grid grid-cols-2 gap-2">
            <Button variant="outline" className="min-h-12" disabled={!table.currentSessionToken || !floor.storeSlug} onClick={() => floor.showQr(table.tableNumber)}>
              <QrCode aria-hidden="true" /> ดู QR
            </Button>
            {(kind === "open" || kind === "done") && <Button variant={kind === "done" ? "default" : "outline"} className="min-h-12" disabled={!!floor.processing}
              onClick={() => closeTable(table)}>ปิดโต๊ะ</Button>}
          </div>
        </>}
      </div>
    </>;
  }

  const qrTable = floor.qrTable;
  return (
    <div ref={containerRef} className="@container flex min-h-[calc(100dvh-var(--shell-header,7.5rem))] flex-col gap-3 p-3 sm:p-4 @[900px]:h-[calc(100dvh-var(--shell-header,7.5rem))] @[900px]:flex-row">
      <section aria-label="ผังโต๊ะ" className="@container/floor flex min-h-0 min-w-0 flex-1 flex-col gap-3 @[900px]:overflow-y-auto">
        <h1 className="sr-only">ผังโต๊ะอาหาร</h1>
        <div className="flex flex-wrap items-center gap-2">
          <span
            className={cn(
              "inline-flex items-center gap-1.5 text-xs",
              !isOnline
                ? "font-semibold text-amber-800 dark:text-amber-300"
                : failed
                  ? "text-destructive"
                  : "text-muted-foreground"
            )}
            role="status"
          >
            <span
              className={cn(
                "size-2 rounded-full",
                !isOnline ? "bg-amber-500" : failed ? "bg-destructive" : "bg-emerald-500"
              )}
            />
            {!isOnline ? "ออฟไลน์" : failed ? "ข้อมูลอาจไม่ล่าสุด" : "ข้อมูลสด"}
          </span>
          {failed && <Button variant="outline" size="sm" className="min-h-9" onClick={retry}>ลองอีกครั้ง</Button>}
          <span className="hidden @[640px]:block @[640px]:flex-1" />
          <Button
            className="min-h-11 gap-1.5"
            onClick={() => openCounterPos("takeaway", null)}
          >
            <ShoppingBag className="size-4" aria-hidden="true" />
            รับออเดอร์หน้าร้าน / กลับบ้าน
          </Button>
          <Button
            variant="outline"
            className="min-h-11 gap-1.5"
            onClick={() => setMenuDrawerOpen(true)}
          >
            <Ban className="size-4" aria-hidden="true" />ปิดเมนูหมด
          </Button>
          <Button variant={service.requests.length ? "default" : "outline"} className={cn("min-h-11 gap-2", service.requests.length > 0 && "bg-amber-700 text-white hover:bg-amber-800")}
            aria-expanded={showRequests} onClick={() => setShowRequests(!showRequests)}>
            <Bell aria-hidden="true" />คำขอลูกค้า {service.requests.length}
          </Button>
        </div>
        {!isOnline && (
          <div
            role="alert"
            className="flex items-center gap-2 rounded-xl border border-amber-400 bg-amber-100 p-3 text-sm font-medium text-amber-950 dark:border-amber-700 dark:bg-amber-950/60 dark:text-amber-100"
          >
            <WifiOff className="size-4 shrink-0" aria-hidden="true" />
            <span>การเชื่อมต่อขาดหาย — กำลังรออินเทอร์เน็ต สถานะโต๊ะและคำขอลูกค้าจะไม่อัปเดตจนกว่าจะกลับมาออนไลน์</span>
          </div>
        )}
        {service.soundEnabled && audioState === "locked" && (
          <Button
            type="button"
            variant="outline"
            className="min-h-11 w-full justify-center gap-2 border-amber-400 bg-amber-100 text-sm font-semibold text-amber-950 hover:bg-amber-200 dark:border-amber-700 dark:bg-amber-950/60 dark:text-amber-100 dark:hover:bg-amber-900/60"
            onClick={() => void unlockAudio()}
          >
            <Volume2 className="size-4" aria-hidden="true" />
            แตะเพื่อเปิดเสียงเตือน
          </Button>
        )}
        {showRequests && <div className="space-y-2 rounded-xl border bg-card p-3">
          <div className="flex items-center justify-between">
            <p className="text-sm font-semibold">คำขอที่รออยู่</p>
            <Button variant="ghost" size="sm" className="min-h-9 gap-1.5" onClick={() => { void unlockAudio(); service.toggleSound(); }}>
              {service.soundEnabled ? <Volume2 aria-hidden="true" /> : <VolumeX aria-hidden="true" />}{service.soundEnabled ? "เสียงเตือนเปิด" : "เสียงเตือนปิด"}
            </Button>
          </div>
          {service.requests.length ? service.requests.map((request) => renderRequest(request, true)) : <p className="text-sm text-muted-foreground">ไม่มีคำขอที่รออยู่</p>}
        </div>}
        {!showRequests && strayRequests.map((request) => renderRequest(request, true))}
        {[floor.error, bills.error, service.error].filter(Boolean).map((message) => <p key={message} role="alert" className="rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-sm">{message}</p>)}
        {floor.notice && <p role="status" className="rounded-lg bg-primary/10 p-3 text-sm">{floor.notice}</p>}
        {posNotice && (
          <div role="status" className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-teal-50 p-3 text-sm text-teal-950 dark:bg-teal-950/50 dark:text-teal-100">
            <span>{posNotice.text}</span>
            <div className="flex items-center gap-2">
              {posCreatedBill && (
                <Button variant="outline" size="sm" className="min-h-11 gap-1.5" onClick={() => openReceiptPrint(posCreatedBill)}>
                  <Printer className="size-4" aria-hidden="true" />พิมพ์ใบเสร็จ
                </Button>
              )}
              <Button variant="ghost" size="sm" className="min-h-11" onClick={() => setPosNotice(null)}>
                ปิด
              </Button>
            </div>
          </div>
        )}
        {bills.notice && (
          <div role="status" className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-primary/10 p-3 text-sm">
            <span>{bills.notice}</span>
            {lastPaidBill && (
              <Button variant="outline" size="sm" className="min-h-11 gap-1.5" onClick={() => openReceiptPrint(lastPaidBill)}>
                <Printer className="size-4" aria-hidden="true" />พิมพ์ใบเสร็จ
              </Button>
            )}
          </div>
        )}
        {lockedTablesCount > 0 && floor.storeMaxTables !== null && (
          <div
            role="status"
            className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-300/80 bg-amber-50/90 px-3.5 py-2.5 text-xs text-amber-950 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200 sm:text-sm"
          >
            <span className="flex items-center gap-2">
              <Lock className="size-4 shrink-0" aria-hidden="true" />
              <span>
                มี {lockedTablesCount} โต๊ะ (หมายเลขเกิน {floor.storeMaxTables}) ถูกล็อกการเปิดรอบใหม่ตามแพ็กเกจปัจจุบัน · โต๊ะที่เปิดค้างอยู่ยังรับออเดอร์และเช็กบิลได้จนปิดโต๊ะ
              </span>
            </span>
            {floor.canManageTables && (
              <Link
                href="/dashboard/billing"
                className="inline-flex min-h-11 sm:min-h-9 shrink-0 items-center justify-center rounded-lg border border-amber-400/80 bg-background px-3 py-1 text-xs font-semibold text-amber-950 hover:bg-amber-100 dark:border-amber-700 dark:bg-amber-950/60 dark:text-amber-100 dark:hover:bg-amber-900/60"
              >
                ต่ออายุ / อัปเกรด
              </Link>
            )}
          </div>
        )}
        {counts.length > 0 && <p className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
          {counts.map(([kind, count]) => <span key={kind} className="inline-flex items-center gap-1.5"><span className={cn("size-2.5 rounded-sm", KIND_STYLES[kind].dot)} />{TABLE_KIND_LABELS[kind]} {count}</span>)}
        </p>}
        {floor.isLoading ? <div className="grid grid-cols-2 gap-2.5 @[440px]/floor:grid-cols-3 @[620px]/floor:grid-cols-4">{Array.from({ length: 8 }, (_, i) => <div key={i} className="min-h-28 animate-pulse rounded-2xl bg-muted" />)}</div>
          : !entries.length ? <div className="rounded-xl border border-dashed p-8 text-center text-muted-foreground">
            <p>ยังไม่มีโต๊ะในร้าน</p>
            {floor.canManageTables ? <Link href="/dashboard/settings" className="mt-3 inline-flex min-h-11 items-center rounded-lg border px-4 text-sm font-medium text-foreground">ตั้งจำนวนโต๊ะในหน้าตั้งค่าร้าน</Link>
              : <p className="mt-1 text-sm">ให้เจ้าของร้านเพิ่มโต๊ะก่อนเริ่มใช้งาน</p>}
          </div>
          : <div className="grid grid-cols-2 gap-2.5 @[440px]/floor:grid-cols-3 @[620px]/floor:grid-cols-4">{entries.map(renderTile)}</div>}
        {takeawayBills.length > 0 && (
          <div aria-label="คิวสั่งกลับบ้าน" className="space-y-2.5 rounded-2xl border bg-card p-3 sm:p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-base font-bold">คิวสั่งกลับบ้าน ({takeawayBills.length})</h2>
              <span className="text-xs text-muted-foreground">ออเดอร์รับหน้าร้าน / กลับบ้าน</span>
            </div>
            <div className="grid grid-cols-1 gap-3 @[580px]/floor:grid-cols-2">
              {takeawayBills.map((bill) => {
                const readyOrders = bill.orders.filter(
                  (order) => order.servingRequired && !order.deliveredAt && order.status === "served"
                );
                const cancellableOrders = bill.orders.filter(
                  (order) => !["completed", "cancelled"].includes(order.status) && !order.deliveredAt && order.paymentStatus === "unpaid"
                );
                const isReady = readyOrders.length > 0;
                const isCooking = !isReady && bill.unfinishedCount > 0;
                return (
                  <article
                    key={bill.id}
                    data-takeaway-queue={bill.queueLabel || bill.id}
                    className={cn(
                      "flex flex-col gap-2.5 rounded-xl border-2 p-3",
                      isReady
                        ? "border-orange-400 bg-orange-50/70 dark:border-orange-700 dark:bg-orange-950/30"
                        : "border-teal-300/80 bg-teal-50/40 dark:border-teal-800 dark:bg-teal-950/20"
                    )}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex min-w-0 flex-wrap items-center gap-2">
                        <span className="rounded-lg bg-teal-600 px-2.5 py-0.5 text-base font-extrabold text-white dark:bg-teal-500 dark:text-teal-950">
                          คิว {bill.queueLabel || "-"}
                        </span>
                        <span className="break-all font-mono text-xs text-muted-foreground">{bill.number}</span>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5 text-xs font-semibold">
                        <span
                          className={cn(
                            "rounded-full px-2 py-0.5",
                            isReady
                              ? "bg-orange-100 text-orange-800 dark:bg-orange-950 dark:text-orange-200"
                              : isCooking
                                ? "bg-sky-100 text-sky-800 dark:bg-sky-950 dark:text-sky-200"
                                : "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200"
                          )}
                        >
                          {isReady ? "พร้อมส่งมอบ" : isCooking ? "กำลังทำ" : "ส่งมอบแล้ว"}
                        </span>
                        <span
                          className={cn(
                            "rounded-full px-2 py-0.5",
                            bill.unpaidCents > 0
                              ? "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-200"
                              : "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200"
                          )}
                        >
                          {bill.unpaidCents > 0 ? "ยังไม่รับเงิน" : "ชำระแล้ว"}
                        </span>
                      </div>
                    </div>

                    <ul className="space-y-1 text-sm">
                      {bill.orders.flatMap((order) =>
                        order.items.map((item) => {
                          const optionsSummary = formatSelectedOptionsSummary(item.selectedOptions);
                          return (
                            <li
                              key={item.id}
                              className={cn(
                                "flex justify-between gap-2",
                                order.status === "cancelled" && "text-muted-foreground line-through"
                              )}
                            >
                              <span className="min-w-0 break-words">
                                {item.quantity}× {item.menuName}
                                {optionsSummary && (
                                  <span className="block text-xs font-medium text-foreground/80">
                                    {optionsSummary}
                                  </span>
                                )}
                                {item.specialInstruction && (
                                  <span className="block text-xs text-muted-foreground">
                                    {item.specialInstruction}
                                  </span>
                                )}
                              </span>
                              <span className="shrink-0 tabular-nums">
                                ฿{(Number(item.unitPrice) * item.quantity).toFixed(2)}
                              </span>
                            </li>
                          );
                        })
                      )}
                    </ul>

                    {bill.orders.some((o) => o.customerNote) && (
                      <p className="rounded-md bg-muted px-2 py-1.5 text-xs break-words">
                        หมายเหตุ: {bill.orders.map((o) => o.customerNote).filter(Boolean).join(" · ")}
                      </p>
                    )}

                    <div className="flex items-center justify-between border-t border-border/60 pt-2 text-sm font-bold">
                      <span>รวม · {clock(bill.firstOrderedAt)}</span>
                      <span className="text-base tabular-nums">฿{formatBaht(bill.totalCents)}</span>
                    </div>

                    <div className="flex flex-wrap gap-2">
                      {readyOrders.map((order) => (
                        <Button
                          key={`deliver-${order.id}`}
                          className="min-h-11 flex-1 bg-orange-700 text-white hover:bg-orange-800"
                          disabled={bills.busy || bills.stale}
                          onClick={() => bills.deliver(order.id)}
                        >
                          ส่งมอบแล้ว
                        </Button>
                      ))}
                      {bill.unpaidOrderIds.length > 0 && (
                        <Button
                          className="min-h-11 flex-1"
                          disabled={bills.busy || bills.stale}
                          onClick={() => bills.openPayment(bill)}
                        >
                          รับเงิน ฿{formatBaht(bill.unpaidCents)}
                        </Button>
                      )}
                      <Button
                        variant="outline"
                        className="min-h-11 gap-1.5"
                        onClick={() => openReceiptPrint(bill)}
                      >
                        <Printer className="size-4" aria-hidden="true" />
                        พิมพ์ใบเสร็จ
                      </Button>
                      {cancellableOrders.map((order) => (
                        <Button
                          key={`cancel-${order.id}`}
                          variant="outline"
                          className="min-h-11 text-destructive"
                          disabled={bills.busy}
                          onClick={() =>
                            bills.startCancel({
                              id: order.id,
                              number: order.orderNumber,
                              billNumber: bill.number,
                            })
                          }
                        >
                          ยกเลิก
                        </Button>
                      ))}
                    </div>
                  </article>
                );
              })}
            </div>
          </div>
        )}
      </section>
      {current && <aside
        role={panelVisible && isOverlay ? "dialog" : undefined}
        aria-modal={panelVisible && isOverlay ? true : undefined}
        aria-label={`บิลโต๊ะ ${pad(current.table.tableNumber)}`}
        className={cn("flex-col bg-card pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] [@media(max-height:540px)]:overflow-y-auto @[900px]:static @[900px]:flex @[900px]:w-[360px] @[900px]:shrink-0 @[900px]:rounded-2xl @[900px]:border @[900px]:p-0",
          panelOpen ? "fixed inset-0 z-40 flex" : "hidden")}>
        {renderPanel(current)}
      </aside>}

      {confirmationDialog}
      {bills.dialogs}
      <Dialog open={!!qrTable} onOpenChange={(open) => { if (!open) floor.setActiveQrTable(null); }}>
        <DialogContent showCloseButton={false} className="max-h-[calc(100dvh-2rem)] overflow-y-auto">
          {qrTable && <>
            <DialogHeader>
              <DialogTitle className="text-lg">QR สั่งอาหาร · โต๊ะ {pad(qrTable.tableNumber)}</DialogTitle>
              <DialogDescription className="break-words">{floor.storeName} · QR ใช้ได้ 24 ชั่วโมง หรือจนกว่าจะปิดโต๊ะ</DialogDescription>
            </DialogHeader>
            {floor.error && <p role="alert" className="text-sm text-destructive">{floor.error}</p>}
            <p role="status" className="text-sm text-muted-foreground">{floor.expiryLabel(qrTable)}</p>
            {floor.qrExpired ? (
              <p className="rounded-lg border border-border bg-muted/40 p-4 text-sm">
                QR หมดอายุแล้ว ออเดอร์และบิลเดิมยังอยู่ครบ สามารถกด “ออก QR ใหม่” เพื่อให้ลูกค้าสแกนสั่งต่อในบิลเดิมได้ทันทีโดยไม่ต้องปิดโต๊ะ
              </p>
            ) : <>
              <div className="mx-auto rounded-xl bg-white p-4">
                <QRCodeSVG value={floor.getOrderingUrl(qrTable)} size={192} level="M" fgColor="#18181b" bgColor="#ffffff" title={"สแกนสั่งอาหาร โต๊ะ " + qrTable.tableNumber} />
              </div>
              <label className="sr-only" htmlFor="ordering-url">ลิงก์สั่งอาหาร</label>
              <div className="flex min-w-0 gap-2">
                <Input id="ordering-url" value={floor.getOrderingUrl(qrTable)} readOnly className="min-w-0 flex-1 text-xs" onFocus={(event) => event.target.select()} />
                <Button variant="outline" aria-label={floor.copied ? "คัดลอกแล้ว" : "คัดลอกลิงก์"} onClick={() => void floor.copyOrderingUrl(qrTable)}>
                  {floor.copied ? <Check /> : <Copy />}
                </Button>
              </div>
              <Button
                variant="outline"
                className="min-h-11 gap-1.5"
                onClick={() => {
                  const target = qrTable;
                  floor.setActiveQrTable(null);
                  setPrintJob({
                    kind: "qr",
                    storeName: floor.storeName || "ScanSip",
                    tableNumber: target.tableNumber,
                    orderingUrl: floor.getOrderingUrl(target),
                    expiryText: floor.expiryLabel(target),
                  });
                }}
              >
                <Printer className="size-4" aria-hidden="true" />พิมพ์ป้าย QR โต๊ะ
              </Button>
              <Button variant="outline" className="min-h-11" render={<a href={floor.getOrderingUrl(qrTable)} target="_blank" rel="noopener noreferrer" />}>
                <ExternalLink /> เปิดหน้าสั่งอาหาร
              </Button>
            </>}
            <Button
              variant={floor.qrExpired ? "default" : "outline"}
              className="min-h-11 w-full gap-1.5"
              disabled={!!floor.processing}
              onClick={() =>
                void floor.performAction("renew_qr", {
                  tableNumber: qrTable.tableNumber,
                  expectedQrToken: customerQrToken(qrTable),
                })
              }
            >
              <RefreshCw className="size-4" aria-hidden="true" />
              {floor.processing === String(qrTable.tableNumber) ? "กำลังออก QR ใหม่..." : "ออก QR ใหม่"}
            </Button>
            <Button className="min-h-11 w-full" variant={floor.qrExpired ? "outline" : "default"} onClick={() => floor.setActiveQrTable(null)}>ปิดหน้าต่าง</Button>
          </>}
        </DialogContent>
      </Dialog>
      <CounterPosDialog
        open={posOpen}
        onOpenChange={setPosOpen}
        tables={floor.tables}
        maxTables={floor.storeMaxTables}
        initialChannel={posChannel}
        initialTableNumber={posTableNumber}
        onOrderCreated={handlePosOrderCreated}
      />
      <MenuAvailabilityDrawer open={menuDrawerOpen} onOpenChange={setMenuDrawerOpen} />
      <PrintSheetDialog job={printJob} onClose={() => setPrintJob(null)} />
    </div>
  );
}
