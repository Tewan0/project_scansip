"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { RotateCw, Search } from "lucide-react";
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
import type { MenuItem } from "@/lib/menu-fields";
import { cn } from "@/lib/utils";

type FilterMode = "all" | "sold_out";

export function MenuAvailabilityDrawer({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [items, setItems] = useState<MenuItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<FilterMode>("all");
  const [busyIds, setBusyIds] = useState<string[]>([]);
  const workingRef = useRef(new Set<string>());
  const requestVersionRef = useRef({ value: 0 });
  const mountedRef = useRef(false);

  useEffect(() => {
    const version = requestVersionRef.current;
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      version.value++;
    };
  }, []);

  const loadMenu = useCallback(async () => {
    const reqVersion = ++requestVersionRef.current.value;
    setLoading(true);
    setError("");
    try {
      const response = await fetch("/api/menu", { cache: "no-store" });
      const result = await response.json();
      if (!mountedRef.current || reqVersion !== requestVersionRef.current.value) return;
      if (!response.ok || !result.success) {
        throw new Error(result.error || "โหลดรายการเมนูไม่สำเร็จ");
      }
      setItems(Array.isArray(result.data) ? result.data : []);
    } catch (err) {
      if (mountedRef.current && reqVersion === requestVersionRef.current.value) {
        setError(err instanceof Error ? err.message : "เชื่อมต่อไม่ได้ กรุณาลองใหม่");
      }
    } finally {
      if (mountedRef.current && reqVersion === requestVersionRef.current.value) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    const timer = setTimeout(() => {
      void loadMenu();
    }, 0);
    return () => clearTimeout(timer);
  }, [open, loadMenu]);

  async function toggleItem(item: MenuItem) {
    if (workingRef.current.has(item.id)) return;
    workingRef.current.add(item.id);
    setBusyIds([...workingRef.current]);
    setError("");
    const nextAvailable = !item.isAvailable;
    try {
      const response = await fetch(`/api/menu/${item.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ isAvailable: nextAvailable }),
      });
      const result = await response.json();
      if (!mountedRef.current) return;
      if (!response.ok || !result.success) {
        throw new Error(result.error || "อัปเดตสถานะเมนูไม่สำเร็จ");
      }
      const updatedAvailable =
        typeof result.data?.isAvailable === "boolean"
          ? result.data.isAvailable
          : nextAvailable;
      setItems((prev) =>
        prev.map((row) =>
          row.id === item.id ? { ...row, isAvailable: updatedAvailable } : row
        )
      );
    } catch (err) {
      if (mountedRef.current) {
        setError(err instanceof Error ? err.message : "อัปเดตสถานะเมนูไม่สำเร็จ");
      }
    } finally {
      workingRef.current.delete(item.id);
      if (mountedRef.current) setBusyIds([...workingRef.current]);
    }
  }

  if (!open) return null;

  const query = search.trim().toLowerCase();
  const soldOutCount = items.filter((item) => !item.isAvailable).length;
  const visibleItems = items.filter((item) => {
    if (filter === "sold_out" && item.isAvailable) return false;
    if (!query) return true;
    const nameMatch = item.name.toLowerCase().includes(query);
    const catMatch = item.category?.name?.toLowerCase().includes(query) ?? false;
    return nameMatch || catMatch;
  });

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[calc(100dvh-2rem)] flex-col overflow-hidden sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>ปิดเมนูหมดชั่วคราว</DialogTitle>
          <DialogDescription>
            สลับสถานะมีจำหน่าย / หมดชั่วคราวได้ทันที ลูกค้าจะเห็นผลเมื่อโหลดหรือส่งออเดอร์
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-2.5">
          <div className="flex items-center gap-2">
            <div className="relative min-w-0 flex-1">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
                aria-hidden="true"
              />
              <Input
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="ค้นหาชื่อเมนูหรือหมวดหมู่..."
                aria-label="ค้นหาเมนูที่ต้องการเปิดหรือปิดจำหน่าย"
                className="min-h-11 pl-9"
              />
            </div>
            <Button
              type="button"
              variant="outline"
              className="min-h-11 shrink-0 gap-1.5"
              disabled={loading}
              onClick={() => void loadMenu()}
            >
              <RotateCw className={cn("size-4", loading && "animate-spin")} aria-hidden="true" />
              รีเฟรช
            </Button>
          </div>

          <div className="flex flex-wrap gap-2" role="group" aria-label="กรองสถานะเมนู">
            <Button
              type="button"
              variant={filter === "all" ? "default" : "outline"}
              className="min-h-11 flex-1 px-2 text-xs sm:px-3 sm:text-sm"
              aria-pressed={filter === "all"}
              onClick={() => setFilter("all")}
            >
              ทั้งหมด ({items.length})
            </Button>
            <Button
              type="button"
              variant={filter === "sold_out" ? "default" : "outline"}
              className="min-h-11 flex-1 px-2 text-xs sm:px-3 sm:text-sm"
              aria-pressed={filter === "sold_out"}
              onClick={() => setFilter("sold_out")}
            >
              หมดชั่วคราว ({soldOutCount})
            </Button>
          </div>
        </div>

        {error && (
          <p
            role="alert"
            className="rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive"
          >
            {error}
          </p>
        )}

        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain pr-1">
          {loading && items.length === 0 ? (
            <p role="status" className="py-8 text-center text-sm text-muted-foreground">
              กำลังโหลดรายการเมนู...
            </p>
          ) : visibleItems.length === 0 ? (
            <p className="rounded-xl border border-dashed py-8 text-center text-sm text-muted-foreground">
              {filter === "sold_out"
                ? "ไม่มีเมนูที่ปิดจำหน่ายชั่วคราว"
                : "ไม่พบรายการเมนูที่ตรงกับคำค้นหา"}
            </p>
          ) : (
            <ul className="divide-y rounded-xl border">
              {visibleItems.map((item) => {
                const isBusy = busyIds.includes(item.id);
                return (
                  <li
                    key={item.id}
                    className={cn(
                      "flex items-center justify-between gap-3 p-3",
                      !item.isAvailable && "bg-muted/40"
                    )}
                  >
                    <div className="min-w-0 flex-1 space-y-1">
                      <p className="font-medium leading-snug break-words">{item.name}</p>
                      <div className="flex flex-wrap items-center gap-1.5">
                        {item.category?.name && (
                          <span className="break-words text-xs text-muted-foreground">
                            {item.category.name}
                          </span>
                        )}
                        <Badge
                          variant={item.isAvailable ? "secondary" : "outline"}
                          className={cn(
                            "text-xs",
                            item.isAvailable
                              ? "border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-200"
                              : "border-destructive/30 bg-destructive/10 text-destructive"
                          )}
                        >
                          {item.isAvailable ? "มีจำหน่าย" : "หมดชั่วคราว"}
                        </Badge>
                      </div>
                    </div>

                    <Button
                      type="button"
                      variant={item.isAvailable ? "outline" : "default"}
                      className="min-h-11 shrink-0 px-3"
                      disabled={isBusy}
                      aria-label={
                        item.isAvailable
                          ? `ปิดขายชั่วคราว ${item.name}`
                          : `เปิดขาย ${item.name}`
                      }
                      onClick={() => void toggleItem(item)}
                    >
                      {isBusy
                        ? "กำลังบันทึก…"
                        : item.isAvailable
                          ? "ตั้งเป็นหมด"
                          : "เปิดจำหน่าย"}
                    </Button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
