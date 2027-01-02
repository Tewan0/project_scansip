"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Minus, Plus, RotateCw, Search, ShoppingBag, Trash2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { MenuItemDetailDialog, type MenuItemDetail } from "@/components/menu-item-detail-dialog";
import { quickTenderOptions } from "@/hooks/use-bills";
import type { TableItem } from "@/hooks/use-floor";
import { formatBaht, type OrderChannel } from "@/lib/billing";
import type { Category, MenuItem } from "@/lib/menu-fields";
import {
  buildBestEffortSelectedOptions,
  calculateSelectedDeltaCents,
  formatSelectedOptionsSummary,
  hasAnyOptions,
  normalizeMenuOptionGroups,
  optionSelectionKey,
  type SelectedOrderOption,
} from "@/lib/menu-options";
import { bahtToCents } from "@/lib/money";
import { parseBaht, type PaymentMethod } from "@/lib/payments";
import { cn } from "@/lib/utils";

export type CounterPosOrderCreated = {
  orderId: string;
  billId: string;
  billNumber: string;
  channel: OrderChannel;
  queueLabel: string | null;
  tableNumber: number | null;
  paidNow: boolean;
  totalAmount: string;
};

export interface CounterPosDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  tables: TableItem[];
  maxTables?: number | null;
  initialChannel?: OrderChannel;
  initialTableNumber?: number | null;
  onOrderCreated?: (result: CounterPosOrderCreated) => void;
}

type PosCartLine = {
  lineKey: string;
  menuItemId: string;
  menuName: string;
  basePriceCents: number;
  selectedOptionIds: string[];
  selectedOptions: SelectedOrderOption[];
  deltaCents: number;
  specialInstruction: string;
  quantity: number;
};

function createRequestId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  const hex = () => Math.floor(Math.random() * 16).toString(16);
  const seg = (n: number) => Array.from({ length: n }, hex).join("");
  const variant = ["8", "9", "a", "b"][Math.floor(Math.random() * 4)];
  return `${seg(8)}-${seg(4)}-4${seg(3)}-${variant}${seg(3)}-${seg(12)}`;
}

function makeLineKey(menuItemId: string, optionIds: readonly string[], note: string) {
  return `${menuItemId}::${optionSelectionKey(optionIds)}::${note.trim()}`;
}

export function CounterPosDialog({
  open,
  onOpenChange,
  tables,
  maxTables = null,
  initialChannel = "takeaway",
  initialTableNumber = null,
  onOrderCreated,
}: CounterPosDialogProps) {
  const sortedTables = [...tables].sort((a, b) => a.tableNumber - b.tableNumber);
  const isTableLocked = (table: TableItem, limit: number | null) =>
    limit !== null && table.tableNumber > limit && table.status !== "occupied";
  const firstSelectableTable =
    sortedTables.find((t) => !isTableLocked(t, maxTables)) ?? sortedTables[0] ?? null;
  const defaultTableNumber =
    initialTableNumber ?? firstSelectableTable?.tableNumber ?? null;

  const [channel, setChannel] = useState<OrderChannel>(initialChannel);
  const [selectedTableNumber, setSelectedTableNumber] = useState<number | null>(defaultTableNumber);
  const [menuItems, setMenuItems] = useState<MenuItem[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [search, setSearch] = useState("");
  const [activeCategoryId, setActiveCategoryId] = useState<string>("all");
  const [mobileTab, setMobileTab] = useState<"menu" | "cart">("menu");

  const [cart, setCart] = useState<PosCartLine[]>([]);
  const [customerNote, setCustomerNote] = useState("");

  const [payNowEnabled, setPayNowEnabled] = useState(true);
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>("cash");
  const [cashInput, setCashInput] = useState("");
  const [transferRef, setTransferRef] = useState("");
  const [transferChecked, setTransferChecked] = useState(false);

  const [detailItem, setDetailItem] = useState<MenuItemDetail | null>(null);
  const [detailQuantity, setDetailQuantity] = useState(1);
  const [detailNote, setDetailNote] = useState("");
  const [detailOptionIds, setDetailOptionIds] = useState<string[]>([]);

  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState("");

  const requestIdRef = useRef<string>(createRequestId());
  const loadVersionRef = useRef({ value: 0 });
  const mountedRef = useRef(false);
  const submittingRef = useRef(false);
  const tablesRef = useRef(tables);
  const maxTablesRef = useRef(maxTables);

  useEffect(() => {
    tablesRef.current = tables;
    maxTablesRef.current = maxTables;
  }, [tables, maxTables]);

  const resetAttemptId = useCallback(() => {
    requestIdRef.current = createRequestId();
  }, []);

  useEffect(() => {
    const version = loadVersionRef.current;
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      version.value++;
    };
  }, []);

  const loadCatalog = useCallback(async () => {
    const version = ++loadVersionRef.current.value;
    setLoading(true);
    setLoadError("");
    try {
      const [menuRes, catRes] = await Promise.all([
        fetch("/api/menu", { cache: "no-store" }),
        fetch("/api/categories", { cache: "no-store" }).catch(() => null),
      ]);
      const menuJson = await menuRes.json();
      if (!mountedRef.current || version !== loadVersionRef.current.value) return;
      if (!menuRes.ok || !menuJson.success) {
        throw new Error(menuJson.error || "โหลดรายการเมนูไม่สำเร็จ");
      }
      const loadedItems: MenuItem[] = Array.isArray(menuJson.data)
        ? menuJson.data.map((item: MenuItem) => ({
            ...item,
            optionGroups: normalizeMenuOptionGroups(item.optionGroups),
          }))
        : [];
      setMenuItems(loadedItems);

      let loadedCategories: Category[] = [];
      if (catRes && catRes.ok) {
        const catJson = await catRes.json().catch(() => null);
        if (catJson?.success && Array.isArray(catJson.data)) {
          loadedCategories = catJson.data;
        }
      }
      if (!loadedCategories.length) {
        const byId = new Map<string, Category>();
        for (const item of loadedItems) {
          if (item.category && !byId.has(item.category.id)) {
            byId.set(item.category.id, item.category);
          }
        }
        loadedCategories = [...byId.values()].sort(
          (a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0)
        );
      }
      setCategories(loadedCategories);
    } catch (err) {
      if (mountedRef.current && version === loadVersionRef.current.value) {
        setLoadError(err instanceof Error ? err.message : "เชื่อมต่อไม่ได้ กรุณาลองใหม่");
      }
    } finally {
      if (mountedRef.current && version === loadVersionRef.current.value) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    const timer = setTimeout(() => {
      const currentTables = [...tablesRef.current].sort((a, b) => a.tableNumber - b.tableNumber);
      const limit = maxTablesRef.current;
      const firstOpen =
        currentTables.find((t) => limit === null || t.tableNumber <= limit || t.status === "occupied") ??
        currentTables[0] ??
        null;
      setChannel(initialChannel);
      setSelectedTableNumber(initialTableNumber ?? firstOpen?.tableNumber ?? null);
      setSearch("");
      setActiveCategoryId("all");
      setMobileTab("menu");
      setSubmitError("");
      resetAttemptId();
      void loadCatalog();
    }, 0);
    return () => clearTimeout(timer);
  }, [open, initialChannel, initialTableNumber, loadCatalog, resetAttemptId]);

  if (!open) return null;

  const totalCents = cart.reduce(
    (sum, line) => sum + (line.basePriceCents + line.deltaCents) * line.quantity,
    0
  );
  const totalQty = cart.reduce((sum, line) => sum + line.quantity, 0);
  const receivedCents =
    paymentMethod === "transfer" ? totalCents : parseBaht(cashInput);

  const selectedTableObj =
    selectedTableNumber !== null
      ? sortedTables.find((t) => t.tableNumber === selectedTableNumber) ?? null
      : null;
  const selectedTableLocked = Boolean(selectedTableObj && isTableLocked(selectedTableObj, maxTables));

  const payNowValid =
    channel !== "takeaway" ||
    !payNowEnabled ||
    (paymentMethod === "cash"
      ? receivedCents !== null && receivedCents >= totalCents
      : transferChecked);

  const canSubmit =
    !submitting &&
    cart.length > 0 &&
    (channel === "takeaway" || (selectedTableNumber !== null && !selectedTableLocked)) &&
    payNowValid;

  function addLineToCart(
    item: MenuItem | MenuItemDetail,
    quantity: number,
    optionIds: string[],
    note: string
  ) {
    const groups = normalizeMenuOptionGroups(item.optionGroups);
    const selectedOptions = buildBestEffortSelectedOptions(groups, optionIds);
    const deltaCents = calculateSelectedDeltaCents(groups, optionIds);
    const trimmedNote = note.trim();
    const lineKey = makeLineKey(item.id, optionIds, trimmedNote);
    const basePriceCents = bahtToCents(item.price);

    setCart((prev) => {
      const idx = prev.findIndex((line) => line.lineKey === lineKey);
      if (idx >= 0) {
        return prev.map((line, i) =>
          i === idx
            ? { ...line, quantity: Math.min(99, line.quantity + quantity) }
            : line
        );
      }
      return [
        ...prev,
        {
          lineKey,
          menuItemId: item.id,
          menuName: item.name,
          basePriceCents,
          selectedOptionIds: [...optionIds],
          selectedOptions,
          deltaCents,
          specialInstruction: trimmedNote,
          quantity: Math.min(99, Math.max(1, quantity)),
        },
      ];
    });
    setSubmitError("");
    resetAttemptId();
  }

  function handleMenuClick(item: MenuItem) {
    if (!item.isAvailable) return;
    const groups = normalizeMenuOptionGroups(item.optionGroups);
    if (hasAnyOptions(groups)) {
      setDetailItem({
        id: item.id,
        name: item.name,
        description: item.description,
        price: item.price,
        imageUrl: item.imageUrl,
        isAvailable: item.isAvailable,
        optionGroups: groups,
      });
      setDetailQuantity(1);
      setDetailNote("");
      setDetailOptionIds([]);
      return;
    }
    addLineToCart(item, 1, [], "");
  }

  function handleDetailAdd() {
    if (!detailItem) return;
    addLineToCart(detailItem, detailQuantity, detailOptionIds, detailNote);
    setDetailItem(null);
    setDetailQuantity(1);
    setDetailNote("");
    setDetailOptionIds([]);
  }

  function updateLineQty(lineKey: string, delta: number) {
    setCart((prev) =>
      prev
        .map((line) =>
          line.lineKey === lineKey
            ? { ...line, quantity: Math.min(99, line.quantity + delta) }
            : line
        )
        .filter((line) => line.quantity > 0)
    );
    setSubmitError("");
    resetAttemptId();
  }

  function removeLine(lineKey: string) {
    setCart((prev) => prev.filter((line) => line.lineKey !== lineKey));
    setSubmitError("");
    resetAttemptId();
  }

  async function handleSubmit() {
    if (!canSubmit || submittingRef.current) return;
    submittingRef.current = true;
    setSubmitting(true);
    setSubmitError("");

    try {
      const payload: Record<string, unknown> = {
        requestId: requestIdRef.current,
        channel,
        items: cart.map((line) => ({
          menuItemId: line.menuItemId,
          quantity: line.quantity,
          ...(line.specialInstruction ? { specialInstruction: line.specialInstruction } : {}),
          ...(line.selectedOptionIds.length ? { selectedOptionIds: line.selectedOptionIds } : {}),
        })),
        ...(customerNote.trim() ? { customerNote: customerNote.trim() } : {}),
      };

      if (channel === "dine_in") {
        payload.tableNumber = selectedTableNumber;
        payload.autoOpenTable = true;
      } else if (payNowEnabled) {
        payload.payNow =
          paymentMethod === "cash"
            ? { method: "cash", receivedCents }
            : {
                method: "transfer",
                receivedCents: totalCents,
                ...(transferRef.trim() ? { transferRef: transferRef.trim() } : {}),
              };
      }

      const response = await fetch("/api/staff/orders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const result = await response.json();
      if (!mountedRef.current) return;
      if (!response.ok || !result.success) {
        throw new Error(result.error || "สร้างออเดอร์ไม่สำเร็จ");
      }

      const created = result.data;
      setCart([]);
      setCustomerNote("");
      setCashInput("");
      setTransferRef("");
      setTransferChecked(false);
      resetAttemptId();
      onOpenChange(false);
      onOrderCreated?.({
        orderId: created.id,
        billId: created.billId,
        billNumber: created.billNumber,
        channel,
        queueLabel: created.queueLabel ?? null,
        tableNumber: created.tableNumber ?? null,
        paidNow: channel === "takeaway" && payNowEnabled,
        totalAmount: created.totalAmount,
      });
    } catch (err) {
      if (mountedRef.current) {
        setSubmitError(err instanceof Error ? err.message : "ส่งออเดอร์ไม่สำเร็จ กรุณาลองใหม่");
      }
    } finally {
      submittingRef.current = false;
      if (mountedRef.current) setSubmitting(false);
    }
  }

  const query = search.trim().toLowerCase();
  const visibleMenu = menuItems.filter((item) => {
    if (activeCategoryId !== "all" && item.categoryId !== activeCategoryId) return false;
    if (!query) return true;
    const nameMatch = item.name.toLowerCase().includes(query);
    const catMatch = item.category?.name?.toLowerCase().includes(query) ?? false;
    return nameMatch || catMatch;
  });

  return (
    <>
      <Dialog
        open
        onOpenChange={(nextOpen) => {
          if (!nextOpen && !submitting) onOpenChange(false);
        }}
      >
        <DialogContent
          showCloseButton={!submitting}
          className="flex max-h-[calc(100dvh-1.5rem)] flex-col overflow-hidden p-4 sm:max-w-4xl sm:p-5"
        >
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-xl">
              <ShoppingBag className="size-5" aria-hidden="true" />
              รับออเดอร์หน้าร้าน (Counter POS)
            </DialogTitle>
            <DialogDescription>
              เลือกสั่งกลับบ้านพร้อมออกเลขคิวและรับเงินทันที หรือสั่งอาหารให้โต๊ะในร้าน
            </DialogDescription>
          </DialogHeader>

          <div className="flex flex-wrap items-center gap-2 border-b pb-3">
            <div className="flex flex-1 flex-wrap gap-2" role="group" aria-label="ประเภทออเดอร์">
              <Button
                type="button"
                variant={channel === "takeaway" ? "default" : "outline"}
                className="min-h-11 flex-1"
                aria-pressed={channel === "takeaway"}
                disabled={submitting}
                onClick={() => {
                  setChannel("takeaway");
                  setSubmitError("");
                  resetAttemptId();
                }}
              >
                สั่งกลับบ้าน (Takeaway)
              </Button>
              <Button
                type="button"
                variant={channel === "dine_in" ? "default" : "outline"}
                className="min-h-11 flex-1"
                aria-pressed={channel === "dine_in"}
                disabled={submitting}
                onClick={() => {
                  setChannel("dine_in");
                  if (selectedTableNumber === null && firstSelectableTable) {
                    setSelectedTableNumber(firstSelectableTable.tableNumber);
                  }
                  setSubmitError("");
                  resetAttemptId();
                }}
              >
                สั่งให้โต๊ะ (Dine-in)
              </Button>
            </div>

            {channel === "dine_in" && (
              <div className="flex w-full min-w-0 flex-col gap-1 sm:w-auto sm:min-w-48">
                <label htmlFor="counter-pos-table" className="sr-only">
                  เลือกโต๊ะ
                </label>
                <select
                  id="counter-pos-table"
                  aria-label="เลือกโต๊ะ"
                  disabled={submitting || sortedTables.length === 0}
                  value={selectedTableNumber ?? ""}
                  onChange={(event) => {
                    const num = Number(event.target.value);
                    setSelectedTableNumber(Number.isInteger(num) && num > 0 ? num : null);
                    setSubmitError("");
                    resetAttemptId();
                  }}
                  className="min-h-11 w-full rounded-lg border border-input bg-background px-3 text-sm font-medium"
                >
                  {sortedTables.length === 0 ? (
                    <option value="">ยังไม่มีโต๊ะในร้าน</option>
                  ) : (
                    sortedTables.map((table) => {
                      const locked = isTableLocked(table, maxTables);
                      return (
                        <option key={table.id} value={table.tableNumber} disabled={locked}>
                          โต๊ะ {table.tableNumber} ({table.status === "occupied" ? "เปิดอยู่" : locked ? "ล็อกตามแพ็กเกจ" : "ว่าง"})
                        </option>
                      );
                    })
                  )}
                </select>
                {selectedTableLocked ? (
                  <span className="text-[11px] text-destructive">
                    โต๊ะนี้ถูกล็อกตามแพ็กเกจปัจจุบัน (เปิดได้สูงสุด {maxTables} โต๊ะ)
                  </span>
                ) : selectedTableObj && selectedTableObj.status !== "occupied" ? (
                  <span className="text-[11px] text-muted-foreground">
                    โต๊ะว่าง · ระบบจะเปิดโต๊ะอัตโนมัติ
                  </span>
                ) : null}
              </div>
            )}
          </div>

          <div
            className="grid grid-cols-2 gap-1.5 rounded-xl border bg-muted/40 p-1 lg:hidden"
            role="tablist"
            aria-label="มุมมองเลือกเมนูและตะกร้า"
          >
            <button
              type="button"
              role="tab"
              aria-selected={mobileTab === "menu"}
              onClick={() => setMobileTab("menu")}
              className={cn(
                "min-h-11 rounded-lg px-3 py-2 text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                mobileTab === "menu"
                  ? "bg-primary text-primary-foreground shadow-2xs"
                  : "text-muted-foreground hover:bg-muted hover:text-foreground"
              )}
            >
              เลือกเมนู
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mobileTab === "cart"}
              onClick={() => setMobileTab("cart")}
              className={cn(
                "min-h-11 rounded-lg px-3 py-2 text-sm font-semibold tabular-nums transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                mobileTab === "cart"
                  ? "bg-primary text-primary-foreground shadow-2xs"
                  : "text-muted-foreground hover:bg-muted hover:text-foreground"
              )}
            >
              ตะกร้า ({totalQty}) · ฿{formatBaht(totalCents)}
            </button>
          </div>

          <div className="grid min-h-0 flex-1 grid-cols-1 gap-4 overflow-y-auto pt-1 lg:grid-cols-12 [@media(min-height:560px)]:lg:overflow-hidden">
            {/* Left column: Menu picker */}
            <div
              className={cn(
                "min-h-0 flex-col gap-3 lg:col-span-7 [@media(min-height:560px)]:lg:overflow-hidden",
                mobileTab === "menu" ? "flex" : "hidden lg:flex"
              )}
            >
              <div className="flex items-center gap-2">
                <div className="relative min-w-0 flex-1">
                  <Search
                    className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
                    aria-hidden="true"
                  />
                  <Input
                    value={search}
                    onChange={(event) => setSearch(event.target.value)}
                    placeholder="ค้นหาเมนู..."
                    aria-label="ค้นหาเมนู"
                    className="min-h-11 pl-9"
                  />
                </div>
                <Button
                  type="button"
                  variant="outline"
                  className="min-h-11 shrink-0 gap-1.5"
                  disabled={loading}
                  onClick={() => void loadCatalog()}
                >
                  <RotateCw className={cn("size-4", loading && "animate-spin")} aria-hidden="true" />
                  รีเฟรช
                </Button>
              </div>

              {categories.length > 0 && (
                <div
                  className="flex flex-nowrap gap-1.5 overflow-x-auto scrollbar-none overscroll-x-contain pb-1"
                  role="group"
                  aria-label="หมวดหมู่เมนู"
                >
                  <Button
                    type="button"
                    size="sm"
                    variant={activeCategoryId === "all" ? "default" : "outline"}
                    className="min-h-11 shrink-0 px-3"
                    aria-pressed={activeCategoryId === "all"}
                    onClick={() => setActiveCategoryId("all")}
                  >
                    ทั้งหมด
                  </Button>
                  {categories.map((cat) => (
                    <Button
                      key={cat.id}
                      type="button"
                      size="sm"
                      variant={activeCategoryId === cat.id ? "default" : "outline"}
                      className="min-h-11 shrink-0 px-3"
                      aria-pressed={activeCategoryId === cat.id}
                      onClick={() => setActiveCategoryId(cat.id)}
                    >
                      {cat.name}
                    </Button>
                  ))}
                </div>
              )}

              {loadError && (
                <p
                  role="alert"
                  className="rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive"
                >
                  {loadError}
                </p>
              )}

              <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain pr-1">
                {loading && menuItems.length === 0 ? (
                  <p role="status" className="py-10 text-center text-sm text-muted-foreground">
                    กำลังโหลดรายการเมนู...
                  </p>
                ) : visibleMenu.length === 0 ? (
                  <p className="rounded-xl border border-dashed py-10 text-center text-sm text-muted-foreground">
                    ไม่พบเมนูที่ตรงกับเงื่อนไข
                  </p>
                ) : (
                  <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-2 xl:grid-cols-3">
                    {visibleMenu.map((item) => {
                      const hasOpts = hasAnyOptions(item.optionGroups);
                      return (
                        <button
                          key={item.id}
                          type="button"
                          disabled={!item.isAvailable || submitting}
                          onClick={() => handleMenuClick(item)}
                          className={cn(
                            "flex min-h-24 flex-col justify-between rounded-xl border p-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                            item.isAvailable
                              ? "cursor-pointer border-border bg-card hover:border-primary hover:bg-primary/5"
                              : "cursor-not-allowed border-border/60 bg-muted/50 opacity-60"
                          )}
                        >
                          <div className="space-y-1">
                            <p className="text-sm font-semibold leading-snug break-words">
                              {item.name}
                            </p>
                            {item.category?.name && (
                              <p className="text-[11px] text-muted-foreground">
                                {item.category.name}
                              </p>
                            )}
                          </div>
                          <div className="mt-2 flex flex-wrap items-center justify-between gap-1">
                            <span className="text-sm font-bold tabular-nums text-primary">
                              ฿{Number(item.price).toFixed(2)}
                            </span>
                            {!item.isAvailable ? (
                              <Badge variant="destructive" className="text-[10px]">
                                หมด
                              </Badge>
                            ) : hasOpts ? (
                              <Badge variant="secondary" className="text-[10px]">
                                ตัวเลือก
                              </Badge>
                            ) : null}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>

            {/* Right column: Cart & Pay-now */}
            <div
              className={cn(
                "min-h-0 flex-col gap-3 rounded-xl border bg-muted/20 p-3 lg:col-span-5 [@media(min-height:560px)]:lg:overflow-hidden",
                mobileTab === "cart" ? "flex" : "hidden lg:flex"
              )}
            >
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold">
                  รายการที่เลือก ({totalQty} รายการ)
                </h3>
                {cart.length > 0 && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="min-h-9 text-xs text-muted-foreground"
                    disabled={submitting}
                    onClick={() => {
                      setCart([]);
                      resetAttemptId();
                    }}
                  >
                    ล้างทั้งหมด
                  </Button>
                )}
              </div>

              <div className="min-h-0 flex-1 space-y-2 overflow-y-auto overscroll-contain pr-1">
                {cart.length === 0 ? (
                  <p className="py-6 text-center text-sm text-muted-foreground">
                    แตะเมนูด้านซ้ายเพื่อเพิ่มลงออเดอร์
                  </p>
                ) : (
                  <ul className="space-y-2">
                    {cart.map((line) => {
                      const unitCents = line.basePriceCents + line.deltaCents;
                      const lineCents = unitCents * line.quantity;
                      const optionsSummary = formatSelectedOptionsSummary(line.selectedOptions);
                      return (
                        <li
                          key={line.lineKey}
                          className="space-y-2 rounded-lg border bg-card p-2.5 text-sm"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0 flex-1">
                              <p className="font-semibold break-words">{line.menuName}</p>
                              {optionsSummary && (
                                <p className="text-xs font-medium text-foreground/80 break-words">
                                  {optionsSummary}
                                </p>
                              )}
                              {line.specialInstruction && (
                                <p className="text-xs text-muted-foreground break-words">
                                  หมายเหตุ: {line.specialInstruction}
                                </p>
                              )}
                            </div>
                            <span className="shrink-0 font-semibold tabular-nums">
                              ฿{formatBaht(lineCents)}
                            </span>
                          </div>
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-1.5">
                              <Button
                                type="button"
                                variant="outline"
                                size="icon"
                                className="size-11"
                                disabled={submitting}
                                aria-label={`ลดจำนวน ${line.menuName}`}
                                onClick={() => updateLineQty(line.lineKey, -1)}
                              >
                                <Minus className="size-3.5" aria-hidden="true" />
                              </Button>
                              <span className="min-w-7 text-center font-bold tabular-nums">
                                {line.quantity}
                              </span>
                              <Button
                                type="button"
                                variant="outline"
                                size="icon"
                                className="size-11"
                                disabled={submitting || line.quantity >= 99}
                                aria-label={`เพิ่มจำนวน ${line.menuName}`}
                                onClick={() => updateLineQty(line.lineKey, 1)}
                              >
                                <Plus className="size-3.5" aria-hidden="true" />
                              </Button>
                            </div>
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon"
                              className="size-11 text-destructive"
                              disabled={submitting}
                              aria-label={`ลบ ${line.menuName}`}
                              onClick={() => removeLine(line.lineKey)}
                            >
                              <Trash2 className="size-4" aria-hidden="true" />
                            </Button>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                )}

                <label className="block space-y-1 text-xs font-medium">
                  <span>หมายเหตุออเดอร์ (ไม่บังคับ)</span>
                  <Input
                    aria-label="หมายเหตุออเดอร์"
                    maxLength={500}
                    disabled={submitting}
                    value={customerNote}
                    onChange={(event) => {
                      setCustomerNote(event.target.value);
                      resetAttemptId();
                    }}
                    placeholder="เช่น แยกถุง, ใส่หลอด 2 อัน"
                    className="min-h-11 bg-background text-sm"
                  />
                </label>

                {channel === "takeaway" && (
                  <div className="space-y-2.5 rounded-lg border bg-card p-3 text-sm">
                    <label className="flex min-h-11 cursor-pointer items-center gap-2 font-semibold">
                      <input
                        type="checkbox"
                        checked={payNowEnabled}
                        disabled={submitting}
                        onChange={(event) => {
                          setPayNowEnabled(event.target.checked);
                          setSubmitError("");
                          resetAttemptId();
                        }}
                      />
                      รับเงินทันทีที่เคาน์เตอร์
                    </label>

                    {payNowEnabled ? (
                      <fieldset disabled={submitting} className="min-w-0 space-y-2.5">
                        <legend className="sr-only">ช่องทางรับเงิน</legend>
                        <div className="flex flex-wrap gap-2">
                          {(["cash", "transfer"] as const).map((methodOption) => (
                            <label
                              key={methodOption}
                              className="flex min-h-11 flex-1 cursor-pointer items-center gap-2 rounded-lg border px-3 text-xs font-medium"
                            >
                              <input
                                type="radio"
                                name="counter-pos-payment-method"
                                value={methodOption}
                                checked={paymentMethod === methodOption}
                                onChange={() => {
                                  setPaymentMethod(methodOption);
                                  setTransferChecked(false);
                                  setTransferRef("");
                                  setSubmitError("");
                                  resetAttemptId();
                                }}
                              />
                              {methodOption === "cash" ? "เงินสด" : "โอน / พร้อมเพย์"}
                            </label>
                          ))}
                        </div>

                        {paymentMethod === "cash" ? (
                          <div className="space-y-2">
                            <div
                              className="flex flex-wrap gap-1.5"
                              role="group"
                              aria-label="ปุ่มเลือกยอดเงินสดด่วน"
                            >
                              {quickTenderOptions(totalCents).map((option) => (
                                <Button
                                  key={option.label}
                                  type="button"
                                  size="sm"
                                  variant={cashInput === option.value ? "default" : "outline"}
                                  className="min-h-11 px-2.5 tabular-nums"
                                  disabled={submitting || cart.length === 0}
                                  onClick={() => {
                                    setCashInput(option.value);
                                    setSubmitError("");
                                    resetAttemptId();
                                  }}
                                >
                                  {option.label}
                                </Button>
                              ))}
                            </div>
                            <label className="block text-xs">
                              <span>รับเงินสด (บาท)</span>
                              <input
                                aria-label="รับเงินสด (บาท)"
                                inputMode="decimal"
                                value={cashInput}
                                onChange={(event) => {
                                  setCashInput(event.target.value);
                                  setSubmitError("");
                                  resetAttemptId();
                                }}
                                placeholder="เช่น 100.00"
                                className="mt-1 min-h-11 w-full rounded-lg border bg-background px-3 text-sm"
                              />
                            </label>
                            <p aria-live="polite" className="text-xs font-medium">
                              {receivedCents === null
                                ? "กรอกจำนวนเงินไม่เกิน 2 ตำแหน่งทศนิยม"
                                : receivedCents < totalCents
                                  ? `ยังขาด ฿${formatBaht(totalCents - receivedCents)}`
                                  : `เงินทอน ฿${formatBaht(receivedCents - totalCents)}`}
                            </p>
                          </div>
                        ) : (
                          <div className="space-y-2">
                            <label className="block text-xs">
                              <span>เลขอ้างอิงสลิป / ธุรกรรม (ไม่บังคับ)</span>
                              <input
                                aria-label="เลขอ้างอิงการโอน"
                                maxLength={80}
                                value={transferRef}
                                onChange={(event) => {
                                  setTransferRef(event.target.value);
                                  setSubmitError("");
                                  resetAttemptId();
                                }}
                                placeholder="เช่น เลขท้ายสลิปหรือรหัสอ้างอิง"
                                className="mt-1 min-h-11 w-full rounded-lg border bg-background px-3 text-sm"
                              />
                            </label>
                            <label className="flex min-h-11 cursor-pointer items-center gap-2 text-xs">
                              <input
                                type="checkbox"
                                checked={transferChecked}
                                onChange={(event) => {
                                  setTransferChecked(event.target.checked);
                                  setSubmitError("");
                                }}
                              />
                              ตรวจสอบเงินเข้าบัญชีร้านตรงตามยอดแล้ว
                            </label>
                          </div>
                        )}
                      </fieldset>
                    ) : (
                      <p className="text-xs text-muted-foreground">
                        ส่งเข้าครัวก่อน แล้วค่อยรับเงินภายหลังในคิวสั่งกลับบ้าน
                      </p>
                    )}
                  </div>
                )}
              </div>

              <div className="space-y-2 border-t pt-2.5">
                <div className="flex items-baseline justify-between text-base font-bold">
                  <span>ยอดรวม</span>
                  <span className="text-xl tabular-nums">฿{formatBaht(totalCents)}</span>
                </div>
                {submitError && (
                  <p
                    role="alert"
                    className="rounded-lg border border-destructive/30 bg-destructive/10 p-2.5 text-xs text-destructive"
                  >
                    {submitError}
                  </p>
                )}
                <Button
                  type="button"
                  className="h-auto min-h-12 w-full whitespace-normal py-2.5 text-center text-base font-semibold leading-snug"
                  disabled={!canSubmit}
                  onClick={() => void handleSubmit()}
                >
                  {submitting
                    ? "กำลังส่งออเดอร์..."
                    : channel === "takeaway" && payNowEnabled
                      ? `รับเงินและส่งครัว · ฿${formatBaht(totalCents)}`
                      : channel === "takeaway"
                        ? `ส่งเข้าครัว (กลับบ้าน) · ฿${formatBaht(totalCents)}`
                        : `ส่งออเดอร์ให้โต๊ะ ${selectedTableNumber ?? "—"} · ฿${formatBaht(totalCents)}`}
                </Button>
              </div>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      <MenuItemDetailDialog
        item={detailItem}
        quantity={detailQuantity}
        note={detailNote}
        selectedOptionIds={detailOptionIds}
        cartError=""
        canEditCart={!submitting}
        onClose={() => setDetailItem(null)}
        onQuantityChange={setDetailQuantity}
        onNoteChange={setDetailNote}
        onSelectedOptionIdsChange={setDetailOptionIds}
        onAdd={handleDetailAdd}
      />
    </>
  );
}
