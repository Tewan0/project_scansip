"use client";

import { Check, Coffee, Minus, Plus, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { SafeImage } from "@/components/safe-image";
import { MAX_CART_QUANTITY } from "@/lib/customer-cart";
import { bahtToCents } from "@/lib/money";
import {
  calculateSelectedDeltaCents,
  formatOptionPriceDelta,
  normalizeMenuOptionGroups,
  type MenuOptionGroup,
} from "@/lib/menu-options";

export interface MenuItemDetail {
  id: string;
  name: string;
  description: string | null;
  price: string | number;
  imageUrl: string | null;
  isAvailable: boolean;
  optionGroups?: MenuOptionGroup[];
}

interface MenuItemDetailDialogProps {
  item: MenuItemDetail | null;
  quantity: number;
  note: string;
  selectedOptionIds?: string[];
  cartError: string;
  canEditCart: boolean;
  onClose: () => void;
  onQuantityChange: (next: number) => void;
  onNoteChange: (note: string) => void;
  onSelectedOptionIdsChange?: (next: string[]) => void;
  onAdd: () => void;
}

export function MenuItemDetailDialog({
  item,
  quantity,
  note,
  selectedOptionIds = [],
  cartError,
  canEditCart,
  onClose,
  onQuantityChange,
  onNoteChange,
  onSelectedOptionIdsChange,
  onAdd,
}: MenuItemDetailDialogProps) {
  const optionGroups = normalizeMenuOptionGroups(item?.optionGroups);
  const selectedSet = new Set(selectedOptionIds);
  const missingRequiredGroups = optionGroups.filter(
    (group) => group.required && !group.options.some((opt) => opt.isAvailable && selectedSet.has(opt.id))
  );
  const baseCents = item ? bahtToCents(item.price) : 0;
  const deltaCents = calculateSelectedDeltaCents(optionGroups, selectedOptionIds);
  const totalCents = (baseCents + deltaCents) * quantity;

  const toggleOption = (group: MenuOptionGroup, optionId: string) => {
    if (!onSelectedOptionIdsChange) return;
    const isSelected = selectedSet.has(optionId);
    if (group.selectionMode === "single") {
      const groupOptionIdSet = new Set(group.options.map((opt) => opt.id));
      const withoutGroup = selectedOptionIds.filter((id) => !groupOptionIdSet.has(id));
      if (isSelected && !group.required) {
        onSelectedOptionIdsChange(withoutGroup);
      } else {
        onSelectedOptionIdsChange([...withoutGroup, optionId]);
      }
      return;
    }

    if (isSelected) {
      onSelectedOptionIdsChange(selectedOptionIds.filter((id) => id !== optionId));
      return;
    }
    const groupSelectedCount = group.options.filter((opt) => selectedSet.has(opt.id)).length;
    if (groupSelectedCount >= group.maxSelect) return;
    onSelectedOptionIdsChange([...selectedOptionIds, optionId]);
  };

  return (
    <Dialog open={!!item} onOpenChange={(open) => !open && onClose()}>
      <DialogContent showCloseButton={false} className="landing sm:max-w-sm max-h-[90dvh] rounded-2xl p-0 overflow-hidden bg-card border-border flex flex-col gap-0">
        <DialogClose
          render={
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              className="absolute top-2 right-2 z-10 size-11 rounded-full bg-background/85 backdrop-blur-xs border border-border/60 shadow-xs"
            />
          }
        >
          <X className="size-4" aria-hidden="true" />
          <span className="sr-only">ปิดหน้าต่าง</span>
        </DialogClose>
        {item && (
          <div className="flex min-h-0 flex-1 flex-col">
            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
              <div className="relative aspect-video max-h-40 sm:max-h-52 w-full bg-muted flex items-center justify-center overflow-hidden border-b border-border">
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
                  <div className="flex items-start justify-between gap-2">
                    <DialogTitle className="font-bold text-lg text-foreground leading-tight">
                      {item.name}
                    </DialogTitle>
                    <span className="font-bold text-lg text-primary shrink-0 tabular-nums">
                      ฿{Number(item.price).toFixed(2)}
                    </span>
                  </div>
                  <DialogDescription className={item.description ? "text-xs text-muted-foreground mt-1 leading-relaxed" : "sr-only"}>
                    {item.description || `เลือกระบุจำนวนและหมายเหตุสำหรับ ${item.name}`}
                  </DialogDescription>
                </div>

                {optionGroups.length > 0 && (
                  <div className="space-y-3">
                    {optionGroups.map((group) => {
                      const groupSelectedCount = group.options.filter((opt) => selectedSet.has(opt.id)).length;
                      const isMissingRequired = group.required && groupSelectedCount === 0;
                      const isMultiple = group.selectionMode === "multiple";

                      return (
                        <div
                          key={group.id}
                          role={isMultiple ? "group" : "radiogroup"}
                          aria-label={group.name}
                          className="space-y-2 rounded-xl border border-border bg-muted/20 p-3"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-1.5">
                            <span className="min-w-0 break-words text-xs font-bold text-foreground">{group.name}</span>
                            <div className="flex items-center gap-1">
                              <Badge
                                variant={group.required ? "secondary" : "outline"}
                                className={
                                  group.required
                                    ? isMissingRequired
                                      ? "border-amber-300 bg-amber-100 text-[10px] text-amber-900 dark:border-amber-800 dark:bg-amber-950/60 dark:text-amber-200"
                                      : "border-emerald-300 bg-emerald-50 text-[10px] text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-200"
                                    : "text-[10px] text-muted-foreground"
                                }
                              >
                                {group.required ? "บังคับเลือก" : "ไม่บังคับ"}
                              </Badge>
                              <Badge variant="outline" className="text-[10px] text-muted-foreground">
                                {isMultiple ? `เลือกได้สูงสุด ${group.maxSelect}` : "เลือก 1 อย่าง"}
                              </Badge>
                            </div>
                          </div>

                          <div className="space-y-1.5">
                            {group.options.map((opt) => {
                              const isChecked = selectedSet.has(opt.id);
                              const reachedMax = isMultiple && !isChecked && groupSelectedCount >= group.maxSelect;
                              const isDisabled = !opt.isAvailable || reachedMax;
                              const priceText = formatOptionPriceDelta(opt.priceDeltaCents);

                              return (
                                <button
                                  key={opt.id}
                                  type="button"
                                  role={isMultiple ? "checkbox" : "radio"}
                                  aria-checked={isChecked}
                                  disabled={isDisabled}
                                  onClick={() => toggleOption(group, opt.id)}
                                  className={`flex min-h-11 w-full items-center justify-between gap-2 rounded-xl border px-3 py-2 text-left text-xs transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring ${
                                    !opt.isAvailable
                                      ? "cursor-not-allowed border-border/60 bg-muted/50 text-muted-foreground opacity-60"
                                      : isChecked
                                        ? "cursor-pointer border-primary bg-primary/10 font-semibold text-foreground"
                                        : reachedMax
                                          ? "cursor-not-allowed border-border/60 bg-background/60 text-muted-foreground opacity-60"
                                          : "cursor-pointer border-border bg-background text-foreground hover:border-primary/40"
                                  }`}
                                >
                                  <span className="flex min-w-0 items-center gap-2.5">
                                    <span
                                      aria-hidden="true"
                                      className={`flex size-4 shrink-0 items-center justify-center border ${
                                        isMultiple ? "rounded-sm" : "rounded-full"
                                      } ${
                                        isChecked
                                          ? "border-primary bg-primary text-primary-foreground"
                                          : "border-muted-foreground/50 bg-background"
                                      }`}
                                    >
                                      {isChecked &&
                                        (isMultiple ? (
                                          <Check className="size-3" />
                                        ) : (
                                          <span className="size-1.5 rounded-full bg-primary-foreground" />
                                        ))}
                                    </span>
                                    <span className={`break-words ${!opt.isAvailable ? "line-through" : ""}`}>
                                      {opt.name}
                                    </span>
                                  </span>
                                  <span className="shrink-0 text-xs tabular-nums">
                                    {!opt.isAvailable ? (
                                      <span className="rounded bg-destructive/10 px-1.5 py-0.5 text-[10px] font-semibold text-destructive">
                                        หมด
                                      </span>
                                    ) : priceText ? (
                                      <span className="font-semibold text-primary">({priceText})</span>
                                    ) : null}
                                  </span>
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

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
              </div>
            </div>

            <div className="shrink-0 space-y-3 border-t border-border bg-card p-4">
              {missingRequiredGroups.length > 0 && (
                <p role="status" className="text-xs font-medium text-amber-800 dark:text-amber-300">
                  กรุณาเลือกตัวเลือกที่บังคับให้ครบ: {missingRequiredGroups.map((g) => g.name).join(", ")}
                </p>
              )}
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
                  <span className="font-bold text-sm min-w-5 text-center tabular-nums">{quantity}</span>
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
                disabled={!canEditCart || missingRequiredGroups.length > 0}
                onClick={onAdd}
              >
                <span>เพิ่มลงตะกร้า</span>
                <span className="ml-1.5 opacity-90 tabular-nums">· ฿{(totalCents / 100).toFixed(2)}</span>
              </Button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
