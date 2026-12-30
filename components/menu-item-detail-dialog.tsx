"use client";

import { Coffee, Minus, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { SafeImage } from "@/components/safe-image";
import { MAX_CART_QUANTITY } from "@/lib/customer-cart";

export interface MenuItemDetail {
  id: string;
  name: string;
  description: string | null;
  price: string | number;
  imageUrl: string | null;
  isAvailable: boolean;
}

interface MenuItemDetailDialogProps {
  item: MenuItemDetail | null;
  quantity: number;
  note: string;
  cartError: string;
  canEditCart: boolean;
  onClose: () => void;
  onQuantityChange: (next: number) => void;
  onNoteChange: (note: string) => void;
  onAdd: () => void;
}

export function MenuItemDetailDialog({
  item,
  quantity,
  note,
  cartError,
  canEditCart,
  onClose,
  onQuantityChange,
  onNoteChange,
  onAdd,
}: MenuItemDetailDialogProps) {
  return (
    <Dialog open={!!item} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="landing max-w-sm rounded-2xl p-0 overflow-hidden bg-card border-border">
        {item && (
          <div>
            <div className="relative aspect-video w-full bg-muted flex items-center justify-center overflow-hidden border-b border-border">
              {item.imageUrl ? (
                <SafeImage
                  src={item.imageUrl}
                  alt={item.name}
                  sizes="(max-width: 640px) 100vw, 384px"
                  fallback={<Coffee className="size-12 text-muted-foreground" aria-hidden="true" />}
                />
              ) : (
                <Coffee className="size-12 text-muted-foreground" aria-hidden="true" />
              )}
            </div>

            <div className="p-4 space-y-4">
              <div>
                <div className="flex items-start justify-between gap-2 pr-8">
                  <DialogTitle className="font-bold text-lg text-foreground leading-tight">
                    {item.name}
                  </DialogTitle>
                  <span className="font-bold text-lg text-primary shrink-0">
                    ฿{Number(item.price).toFixed(2)}
                  </span>
                </div>
                <DialogDescription className={item.description ? "text-xs text-muted-foreground mt-1 leading-relaxed" : "sr-only"}>
                  {item.description || `เลือกระบุจำนวนและหมายเหตุสำหรับ ${item.name}`}
                </DialogDescription>
              </div>

              <div className="space-y-1.5">
                <label htmlFor="item-detail-note" className="text-xs font-semibold text-foreground flex items-center justify-between">
                  <span>หมายเหตุถึงครัว (ไม่บังคับ)</span>
                  <span className="text-[10px] text-muted-foreground">{note.length}/300</span>
                </label>
                <textarea
                  id="item-detail-note"
                  rows={2}
                  maxLength={300}
                  placeholder="เช่น หวานน้อย, แยกน้ำแข็ง, ไม่ใส่ผักชี..."
                  value={note}
                  onChange={(e) => onNoteChange(e.target.value)}
                  className="w-full rounded-xl border border-border bg-muted/30 p-2.5 text-base sm:text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-primary resize-none"
                />
              </div>

              {cartError && <p role="alert" className="text-sm text-destructive">{cartError}</p>}

              <div className="space-y-3 pt-1">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-foreground">จำนวน</span>
                  <div className="flex items-center gap-3">
                    <Button
                      type="button"
                      variant="outline"
                      size="icon"
                      className="size-11 rounded-lg cursor-pointer"
                      disabled={quantity <= 1}
                      onClick={() => onQuantityChange(Math.max(1, quantity - 1))}
                      aria-label="ลดจำนวน"
                    >
                      <Minus className="size-3.5" aria-hidden="true" />
                    </Button>
                    <span className="font-bold text-sm min-w-5 text-center">{quantity}</span>
                    <Button
                      type="button"
                      variant="outline"
                      size="icon"
                      className="size-11 rounded-lg cursor-pointer"
                      disabled={quantity >= MAX_CART_QUANTITY}
                      onClick={() => onQuantityChange(Math.min(MAX_CART_QUANTITY, quantity + 1))}
                      aria-label="เพิ่มจำนวน"
                    >
                      <Plus className="size-3.5" aria-hidden="true" />
                    </Button>
                  </div>
                </div>

                <Button
                  type="button"
                  className="w-full h-11 rounded-xl text-sm font-semibold justify-center cursor-pointer shadow-xs"
                  disabled={!canEditCart}
                  onClick={onAdd}
                >
                  <span>เพิ่มลงตะกร้า</span>
                  <span className="ml-1.5 opacity-90">· ฿{(Number(item.price) * quantity).toFixed(2)}</span>
                </Button>
              </div>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
