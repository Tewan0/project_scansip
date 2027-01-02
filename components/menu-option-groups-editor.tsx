"use client";

import { Plus, SlidersHorizontal, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  CAFE_OPTION_PRESETS,
  MAX_OPTION_GROUPS,
  MAX_OPTION_NAME_LENGTH,
  MAX_OPTION_PRICE_DELTA_CENTS,
  MAX_OPTIONS_PER_GROUP,
  createOptionId,
  type MenuOptionChoice,
  type MenuOptionGroup,
} from "@/lib/menu-options";

export interface MenuOptionGroupsEditorProps {
  value: MenuOptionGroup[];
  onChange: (next: MenuOptionGroup[]) => void;
  disabled?: boolean;
}

const PRESET_BUTTONS = [
  { key: "drink_type", label: "+ ประเภท ร้อน/เย็น/ปั่น" },
  { key: "sweetness", label: "+ ระดับความหวาน" },
  { key: "toppings", label: "+ ท็อปปิ้ง" },
] as const;

function parsePriceDeltaToCents(raw: string): number {
  if (!raw.trim()) return 0;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed <= 0) return 0;
  return Math.min(MAX_OPTION_PRICE_DELTA_CENTS, Math.round(parsed * 100));
}

export function MenuOptionGroupsEditor({
  value,
  onChange,
  disabled = false,
}: MenuOptionGroupsEditorProps) {
  const atMaxGroups = value.length >= MAX_OPTION_GROUPS;

  const appendGroup = (group: MenuOptionGroup) => {
    if (disabled || value.length >= MAX_OPTION_GROUPS) return;
    onChange([...value, group]);
  };

  const addCustomGroup = () => {
    appendGroup({
      id: createOptionId(),
      name: "",
      selectionMode: "single",
      required: false,
      maxSelect: 1,
      options: [
        {
          id: createOptionId(),
          name: "",
          priceDeltaCents: 0,
          isAvailable: true,
        },
      ],
    });
  };

  const updateGroup = (groupId: string, updater: (group: MenuOptionGroup) => MenuOptionGroup) => {
    if (disabled) return;
    onChange(value.map((group) => (group.id === groupId ? updater(group) : group)));
  };

  const removeGroup = (groupId: string) => {
    if (disabled) return;
    onChange(value.filter((group) => group.id !== groupId));
  };

  const addOption = (groupId: string) => {
    updateGroup(groupId, (group) => {
      if (group.options.length >= MAX_OPTIONS_PER_GROUP) return group;
      return {
        ...group,
        options: [
          ...group.options,
          {
            id: createOptionId(),
            name: "",
            priceDeltaCents: 0,
            isAvailable: true,
          },
        ],
      };
    });
  };

  const updateOption = (
    groupId: string,
    optionId: string,
    updater: (option: MenuOptionChoice) => MenuOptionChoice
  ) => {
    updateGroup(groupId, (group) => ({
      ...group,
      options: group.options.map((opt) => (opt.id === optionId ? updater(opt) : opt)),
    }));
  };

  const removeOption = (groupId: string, optionId: string) => {
    updateGroup(groupId, (group) => {
      if (group.options.length <= 1) return group;
      return {
        ...group,
        options: group.options.filter((opt) => opt.id !== optionId),
      };
    });
  };

  return (
    <div className="space-y-3 rounded-xl border border-border bg-muted/20 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <SlidersHorizontal className="size-3.5 text-muted-foreground" aria-hidden="true" />
          <span className="text-xs font-semibold text-foreground">
            ตัวเลือกและท็อปปิ้งเพิ่มเติม
          </span>
          <Badge variant="outline" className="text-[10px]">
            {value.length}/{MAX_OPTION_GROUPS} กลุ่ม
          </Badge>
        </div>
        <Button
          type="button"
          variant="outline"
          size="xs"
          disabled={disabled || atMaxGroups}
          onClick={addCustomGroup}
          className="h-8 gap-1 text-xs"
        >
          <Plus className="size-3" aria-hidden="true" />
          <span>เพิ่มกลุ่มตัวเลือกเอง</span>
        </Button>
      </div>

      {/* 1-click Thai cafe presets */}
      <div className="space-y-1.5">
        <p className="text-[11px] text-muted-foreground">
          เพิ่มชุดตัวเลือกสำเร็จรูปสำหรับร้านกาแฟ (แตะเพื่อเพิ่ม):
        </p>
        <div className="flex flex-wrap gap-1.5">
          {PRESET_BUTTONS.map((preset) => (
            <Button
              key={preset.key}
              type="button"
              variant="secondary"
              size="xs"
              disabled={disabled || atMaxGroups}
              onClick={() => appendGroup(CAFE_OPTION_PRESETS[preset.key]())}
              className="h-8 text-xs"
            >
              {preset.label}
            </Button>
          ))}
        </div>
        {atMaxGroups && (
          <p className="text-[11px] text-amber-700 dark:text-amber-400">
            เพิ่มกลุ่มตัวเลือกครบสูงสุด {MAX_OPTION_GROUPS} กลุ่มแล้ว
          </p>
        )}
      </div>

      {value.length === 0 ? (
        <p className="rounded-lg border border-dashed border-border bg-background/60 p-3 text-center text-xs text-muted-foreground">
          ยังไม่มีกลุ่มตัวเลือก — ลูกค้าสามารถกดเพิ่มเมนูลงตะกร้าได้ทันที หรือเลือกเพิ่มชุดตัวเลือกด้านบน
        </p>
      ) : (
        <div className="space-y-3">
          {value.map((group, groupIndex) => {
            const hasAvailableOption = group.options.some((opt) => opt.isAvailable);
            return (
              <div
                key={group.id}
                className="space-y-2.5 rounded-lg border border-border bg-background p-3"
              >
                <div className="flex items-start gap-2">
                  <div className="flex-1 space-y-1">
                    <Label
                      htmlFor={`option-group-name-${group.id}`}
                      className="text-[11px] text-muted-foreground"
                    >
                      ชื่อกลุ่มตัวเลือกที่ {groupIndex + 1} *
                    </Label>
                    <Input
                      id={`option-group-name-${group.id}`}
                      required
                      maxLength={MAX_OPTION_NAME_LENGTH}
                      placeholder="เช่น ประเภทเครื่องดื่ม, ระดับความหวาน, ท็อปปิ้ง"
                      value={group.name}
                      disabled={disabled}
                      onChange={(e) =>
                        updateGroup(group.id, (prev) => ({ ...prev, name: e.target.value }))
                      }
                      className="h-8 text-xs"
                    />
                  </div>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-xs"
                    disabled={disabled}
                    aria-label={`ลบกลุ่มตัวเลือกที่ ${groupIndex + 1}`}
                    title="ลบกลุ่มตัวเลือก"
                    onClick={() => removeGroup(group.id)}
                    className="mt-5 size-8 text-muted-foreground hover:text-destructive"
                  >
                    <Trash2 className="size-3.5" aria-hidden="true" />
                  </Button>
                </div>

                {/* Selection mode + required + maxSelect */}
                <div className="flex flex-wrap items-center gap-2 pt-0.5">
                  <div
                    role="group"
                    aria-label={`รูปแบบการเลือกกลุ่ม ${group.name || groupIndex + 1}`}
                    className="flex w-full rounded-lg border border-border bg-muted/40 p-0.5 sm:inline-flex sm:w-auto"
                  >
                    <Button
                      type="button"
                      size="xs"
                      variant={group.selectionMode === "single" ? "default" : "ghost"}
                      disabled={disabled}
                      onClick={() =>
                        updateGroup(group.id, (prev) => ({
                          ...prev,
                          selectionMode: "single",
                          maxSelect: 1,
                        }))
                      }
                      className="h-auto min-h-8 flex-1 whitespace-normal px-2.5 py-1 text-center text-[11px] leading-tight sm:min-h-7"
                    >
                      เลือกได้ 1 อย่าง
                    </Button>
                    <Button
                      type="button"
                      size="xs"
                      variant={group.selectionMode === "multiple" ? "default" : "ghost"}
                      disabled={disabled}
                      onClick={() =>
                        updateGroup(group.id, (prev) => ({
                          ...prev,
                          selectionMode: "multiple",
                          maxSelect: prev.maxSelect > 1 ? prev.maxSelect : Math.min(5, Math.max(2, prev.options.length)),
                        }))
                      }
                      className="h-auto min-h-8 flex-1 whitespace-normal px-2.5 py-1 text-center text-[11px] leading-tight sm:min-h-7"
                    >
                      เลือกได้หลายอย่าง
                    </Button>
                  </div>

                  <label className="inline-flex min-h-11 sm:min-h-9 items-center gap-1.5 px-1 text-xs text-foreground cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={group.required}
                      disabled={disabled}
                      onChange={(e) =>
                        updateGroup(group.id, (prev) => ({ ...prev, required: e.target.checked }))
                      }
                      className="size-4 rounded border-border accent-primary"
                    />
                    <span>บังคับเลือก</span>
                  </label>

                  {group.selectionMode === "multiple" && (
                    <label className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
                      <span>เลือกได้สูงสุด</span>
                      <Input
                        type="number"
                        min={1}
                        max={MAX_OPTIONS_PER_GROUP}
                        aria-label={`เลือกได้สูงสุดของกลุ่ม ${group.name || groupIndex + 1}`}
                        value={group.maxSelect}
                        disabled={disabled}
                        onChange={(e) => {
                          const parsed = Number.parseInt(e.target.value, 10);
                          const clamped = Number.isFinite(parsed)
                            ? Math.max(1, Math.min(MAX_OPTIONS_PER_GROUP, parsed))
                            : 1;
                          updateGroup(group.id, (prev) => ({ ...prev, maxSelect: clamped }));
                        }}
                        className="h-7 w-16 px-2 text-center text-xs"
                      />
                    </label>
                  )}
                </div>

                {group.required && !hasAvailableOption && (
                  <p role="alert" className="text-[11px] text-destructive">
                    กลุ่มบังคับเลือกต้องมีตัวเลือกที่พร้อมขายอย่างน้อย 1 รายการ
                  </p>
                )}

                {/* Choices list */}
                <div className="space-y-1.5 border-t border-border/60 pt-2">
                  <div className="hidden sm:grid sm:grid-cols-[1fr_6rem_4rem_2.75rem] items-center gap-1.5 text-[10px] font-medium text-muted-foreground">
                    <span>ชื่อตัวเลือก *</span>
                    <span>ราคาเพิ่ม (+฿)</span>
                    <span className="text-center">พร้อมขาย</span>
                    <span className="sr-only">ลบ</span>
                  </div>
                  {group.options.map((opt, optIndex) => (
                    <div
                      key={opt.id}
                      className="grid grid-cols-1 gap-2 rounded-lg border border-border/60 bg-muted/20 p-2 sm:grid-cols-[1fr_6rem_4rem_2.75rem] sm:items-center sm:gap-1.5 sm:rounded-none sm:border-0 sm:bg-transparent sm:p-0"
                    >
                      <Input
                        required
                        maxLength={MAX_OPTION_NAME_LENGTH}
                        placeholder="เช่น เย็น, นมโอ๊ต"
                        aria-label={`ชื่อตัวเลือกที่ ${optIndex + 1} ของกลุ่ม ${group.name || groupIndex + 1}`}
                        value={opt.name}
                        disabled={disabled}
                        onChange={(e) =>
                          updateOption(group.id, opt.id, (prev) => ({ ...prev, name: e.target.value }))
                        }
                        className="h-9 sm:h-8 text-xs"
                      />
                      <div className="flex items-center gap-2 sm:contents">
                        <div className="relative flex-1 sm:flex-none">
                          <span
                            aria-hidden="true"
                            className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 text-[11px] text-muted-foreground"
                          >
                            +฿
                          </span>
                          <Input
                            type="number"
                            min="0"
                            step="0.01"
                            placeholder="0"
                            aria-label={`ราคาเพิ่ม (บาท) ของตัวเลือกที่ ${optIndex + 1} กลุ่ม ${group.name || groupIndex + 1}`}
                            value={opt.priceDeltaCents === 0 ? "" : String(opt.priceDeltaCents / 100)}
                            disabled={disabled}
                            onChange={(e) =>
                              updateOption(group.id, opt.id, (prev) => ({
                                ...prev,
                                priceDeltaCents: parsePriceDeltaToCents(e.target.value),
                              }))
                            }
                            className="h-9 sm:h-8 pl-7 pr-2 text-xs tabular-nums"
                          />
                        </div>
                        <label className="inline-flex min-h-11 sm:min-h-9 shrink-0 items-center justify-center gap-1.5 px-2 text-xs text-foreground cursor-pointer select-none sm:px-1">
                          <input
                            type="checkbox"
                            checked={opt.isAvailable}
                            disabled={disabled}
                            aria-label={`พร้อมขายตัวเลือก ${opt.name || optIndex + 1}`}
                            onChange={(e) =>
                              updateOption(group.id, opt.id, (prev) => ({
                                ...prev,
                                isAvailable: e.target.checked,
                              }))
                            }
                            className="size-4 rounded border-border accent-emerald-700"
                          />
                          <span className="text-[11px] text-muted-foreground sm:hidden">พร้อมขาย</span>
                        </label>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-xs"
                          disabled={disabled || group.options.length <= 1}
                          aria-label={`ลบตัวเลือกที่ ${optIndex + 1} ของกลุ่ม ${group.name || groupIndex + 1}`}
                          title="ลบตัวเลือก"
                          onClick={() => removeOption(group.id, opt.id)}
                          className="size-11 sm:size-8 shrink-0 text-muted-foreground hover:text-destructive sm:justify-self-center"
                        >
                          <Trash2 className="size-3.5" aria-hidden="true" />
                        </Button>
                      </div>
                    </div>
                  ))}
                  <Button
                    type="button"
                    variant="ghost"
                    size="xs"
                    disabled={disabled || group.options.length >= MAX_OPTIONS_PER_GROUP}
                    onClick={() => addOption(group.id)}
                    className="h-7 gap-1 px-2 text-xs text-primary"
                  >
                    <Plus className="size-3" aria-hidden="true" />
                    <span>เพิ่มตัวเลือก</span>
                  </Button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
