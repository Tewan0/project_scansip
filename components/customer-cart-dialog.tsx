"use client";

import { ShoppingBag, X, Trash2, Minus, Plus, Loader2, Check } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardHeader, CardContent, CardFooter } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { MAX_CART_QUANTITY } from "@/lib/customer-cart";
import { bahtToCents } from "@/lib/money";
import { formatSelectedOptionsSummary, type SelectedOrderOption } from "@/lib/menu-options";

export interface CustomerCartLineView {
  lineId: string;
  menuItem: {
    id: string;
    name: string;
    price: string | number;
    isAvailable: boolean;
  };
  unitPriceCents?: number;
  selectedOptions?: SelectedOrderOption[];
  unavailableReason?: string;
  quantity: number;
  note: string;
}

interface CustomerCartDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  tableNumber: string;
  cart: CustomerCartLineView[];
  persistent: boolean;
  cartReady: boolean;
  isLoading: boolean;
  menuLoadError: string;
  hasUnavailableItems: boolean;
  draftRequestId?: string;
  customerNote: string;
  onCustomerNoteChange: (note: string) => void;
  onUpdateItemNote: (lineId: string, note: string) => void;
  onRemoveCartLine: (lineId: string) => void;
  onUpdateQuantity: (lineId: string, delta: number) => void;
  canEditCart: boolean;
  canCheckout: boolean;
  isSubmittingOrder: boolean;
  checkoutError: string;
  cartTotalAmount: number;
  onCheckout: () => void;
}

export function CustomerCartDialog({
  open,
  onOpenChange,
  tableNumber,
  cart,
  persistent,
  cartReady,
  isLoading,
  menuLoadError,
  hasUnavailableItems,
  draftRequestId,
  customerNote,
  onCustomerNoteChange,
  onUpdateItemNote,
  onRemoveCartLine,
  onUpdateQuantity,
  canEditCart,
  canCheckout,
  isSubmittingOrder,
  checkoutError,
  cartTotalAmount,
  onCheckout,
}: CustomerCartDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent showCloseButton={false} className="landing bottom-0 top-auto w-full max-w-full translate-y-0 rounded-b-none p-0 flex flex-col gap-0 overflow-hidden max-h-[92dvh] sm:bottom-auto sm:top-1/2 sm:w-[calc(100%-2rem)] sm:max-w-md sm:max-h-[calc(100dvh-1.5rem)] sm:-translate-y-1/2 sm:rounded-xl">
        <Card className="w-full min-h-0 flex-1 max-h-full gap-0 rounded-b-none border-0 py-0 sm:rounded-xl flex flex-col shadow-xl overflow-hidden bg-card">
          <CardHeader className="flex shrink-0 flex-row items-center justify-between gap-2 p-3 sm:p-4 border-b border-border">
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <ShoppingBag className="w-4 h-4 shrink-0 text-primary" aria-hidden="true" />
                <DialogTitle className="text-sm font-bold">
                  ตะกร้าสั่งอาหาร (โต๊ะ {tableNumber.padStart(2, "0")})
                </DialogTitle>
              </div>
              <DialogDescription className="mt-1 text-xs">
                ตรวจรายการและหมายเหตุก่อนส่งให้ครัว
              </DialogDescription>
            </div>
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              onClick={() => onOpenChange(false)}
              aria-label="ปิดตะกร้า"
              className="size-11 shrink-0 cursor-pointer"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </Button>
          </CardHeader>

          <CardContent className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-4 space-y-3">
            {cart.length > 0 && persistent && (
              <p className="text-xs text-muted-foreground">เก็บตะกร้าไว้ในเบราว์เซอร์นี้ รีเฟรชแล้วเลือกต่อได้</p>
            )}
            {cart.length === 0 && (
              <div className="py-8 text-center">
                <ShoppingBag className="mx-auto mb-3 size-10 text-muted-foreground" aria-hidden="true" />
                <p className="font-semibold">ตะกร้ายังว่างอยู่</p>
                <p className="mt-1 text-sm text-muted-foreground">เลือกเมนูที่ชอบแล้วกดปุ่ม + เพื่อเพิ่มได้เลย</p>
                <Button type="button" variant="outline" className="mt-4 min-h-11" onClick={() => onOpenChange(false)}>
                  เลือกเมนู
                </Button>
              </div>
            )}
            {cartReady && !persistent && (
              <p role="alert" className="text-sm text-amber-700 dark:text-amber-300">
                บันทึกตะกร้าในเบราว์เซอร์ไม่ได้ กรุณาอย่ารีเฟรชก่อนส่งออเดอร์
              </p>
            )}
            {isLoading && cart.length > 0 && (
              <p role="status" className="text-sm text-muted-foreground">กำลังตรวจราคาและเมนูปัจจุบัน...</p>
            )}
            {cart.map((c, index) => {
              const unitCents = c.unitPriceCents ?? bahtToCents(c.menuItem.price);
              const optionsSummary = formatSelectedOptionsSummary(c.selectedOptions);
              const lineUnavailable = !c.menuItem.isAvailable || Boolean(c.unavailableReason);
              return (
              <div
                key={c.lineId}
                role="group"
                aria-label={`รายการที่ ${index + 1}: ${c.menuItem.name}`}
                className="p-3 rounded-lg border border-border bg-muted/30 space-y-2"
              >
                <div className="flex justify-between items-start gap-3">
                  <div className="min-w-0">
                    <h3 className="break-words font-semibold text-sm text-foreground">
                      {c.menuItem.name}
                    </h3>
                    {optionsSummary && (
                      <p className="mt-0.5 break-words text-xs font-medium text-foreground/80">
                        {optionsSummary}
                      </p>
                    )}
                    <span className="text-xs text-muted-foreground tabular-nums">
                      ฿{(unitCents / 100).toFixed(2)} / รายการ
                    </span>
                  </div>
                  <span className="shrink-0 font-bold text-sm text-foreground tabular-nums">
                    ฿{((unitCents * c.quantity) / 100).toFixed(2)}
                  </span>
                </div>
                {!draftRequestId && !isLoading && !menuLoadError && lineUnavailable && (
                  <p className="text-sm text-destructive">
                    {c.unavailableReason || "เมนูนี้หมดหรือไม่มีในร้านแล้ว กรุณานำออกก่อนสั่ง"}
                  </p>
                )}

                <input
                  type="text"
                  placeholder="หมายเหตุเพิ่มเติม (เช่น หวานน้อย, แยกน้ำแข็ง)..."
                  value={c.note}
                  aria-label={`หมายเหตุสำหรับ ${c.menuItem.name}`}
                  maxLength={300}
                  disabled={isSubmittingOrder || Boolean(draftRequestId)}
                  onChange={(e) => onUpdateItemNote(c.lineId, e.target.value)}
                  className="min-h-11 w-full text-base sm:text-sm p-2 rounded-md border border-border bg-background outline-none focus:ring-1 focus:ring-primary"
                />

                <div className="flex flex-wrap items-center justify-end gap-2.5">
                  <Button
                    type="button"
                    variant="ghost"
                    className="mr-auto min-h-11"
                    disabled={isSubmittingOrder || Boolean(draftRequestId)}
                    aria-label={`นำ ${c.menuItem.name} ออกจากตะกร้า`}
                    onClick={() => onRemoveCartLine(c.lineId)}
                  >
                    <Trash2 className="size-4" aria-hidden="true" /> นำออก
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="icon-xs"
                    onClick={() => onUpdateQuantity(c.lineId, -1)}
                    aria-label={`ลดจำนวน ${c.menuItem.name}`}
                    disabled={isSubmittingOrder || Boolean(draftRequestId)}
                    className="size-11 rounded-full cursor-pointer"
                  >
                    <Minus className="w-3 h-3" aria-hidden="true" />
                  </Button>
                  <span className="font-semibold text-sm w-6 text-center">
                    {c.quantity}
                  </span>
                  <Button
                    type="button"
                    size="icon-xs"
                    onClick={() => onUpdateQuantity(c.lineId, 1)}
                    aria-label={`เพิ่มจำนวน ${c.menuItem.name}`}
                    disabled={!canEditCart || lineUnavailable || c.quantity >= MAX_CART_QUANTITY}
                    className="size-11 rounded-full cursor-pointer shadow-2xs"
                  >
                    <Plus className="w-3 h-3" aria-hidden="true" />
                  </Button>
                </div>
              </div>
              );
            })}

            {cart.length > 0 && (
              <div className="pt-1">
                <label htmlFor="customer-note" className="block text-xs font-medium text-foreground mb-1">
                  ข้อความถึงครัว / ร้านค้า
                </label>
                <input
                  id="customer-note"
                  type="text"
                  placeholder="เช่น รับของพร้อมกัน, ขอจานแบ่ง..."
                  value={customerNote}
                  maxLength={500}
                  disabled={isSubmittingOrder || Boolean(draftRequestId)}
                  onChange={(e) => onCustomerNoteChange(e.target.value)}
                  className="min-h-11 w-full text-base sm:text-sm p-2 rounded-md border border-border bg-background outline-none focus:ring-1 focus:ring-primary"
                />
              </div>
            )}
          </CardContent>

          <CardFooter className="shrink-0 p-3 sm:p-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:pb-[max(1rem,env(safe-area-inset-bottom))] border-t border-border flex flex-col items-stretch gap-3">
            {draftRequestId && (
              <p role="status" className="text-sm text-muted-foreground">
                มีรายการรอยืนยันผล กรุณาตรวจสอบการส่งเดิมก่อนแก้ตะกร้าหรือสั่งเพิ่ม
              </p>
            )}
            {checkoutError && <p role="alert" className="w-full text-sm text-destructive">{checkoutError}</p>}
            {hasUnavailableItems && !draftRequestId && !isLoading && !menuLoadError && (
              <p className="w-full text-sm text-destructive">กรุณานำเมนูที่สั่งไม่ได้ออกจากตะกร้าก่อน</p>
            )}
            <div className="flex justify-between items-center gap-2 w-full font-bold">
              <span className="min-w-0 text-sm text-foreground">ยอดชำระทั้งหมด</span>
              <span className="shrink-0 text-lg text-primary tabular-nums">฿{cartTotalAmount.toFixed(2)}</span>
            </div>

            <Button
              type="button"
              size="lg"
              onClick={onCheckout}
              disabled={!canCheckout || !cart.length || (hasUnavailableItems && !draftRequestId)}
              className="w-full h-11 text-sm font-semibold cursor-pointer shadow-xs justify-center"
            >
              {isSubmittingOrder ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" data-icon="inline-start" aria-hidden="true" />
                  กำลังส่งคำสั่งซื้อไปยังครัว...
                </>
              ) : (
                <>
                  <Check className="w-4 h-4" data-icon="inline-start" aria-hidden="true" />
                  {draftRequestId ? "ตรวจสอบการส่งอีกครั้ง" : "ยืนยันส่งคำสั่งซื้อ"}
                </>
              )}
            </Button>
          </CardFooter>
        </Card>
      </DialogContent>
    </Dialog>
  );
}
