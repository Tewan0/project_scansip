"use client";
import { useState } from "react";
import Link from "next/link";
import { Armchair, Minus, Plus, RotateCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { useConfirmation } from "@/hooks/use-confirmation";
import { useFloor } from "@/hooks/use-floor";
import { MAX_TABLE_COUNT, MIN_TABLE_COUNT } from "@/lib/table-settings";

// Owner-only table count, moved off the working floor screen. Lowering the count removes the
// highest-numbered tables and is refused while any of them is open.
export function TableCountSettings() {
  const { confirm, confirmationDialog } = useConfirmation();
  const {
    tables,
    isLoading,
    processing,
    canManageTables,
    storeMaxTables,
    error,
    readError,
    notice,
    performAction,
    fetchTables,
    clearError,
  } = useFloor();
  const [draftCount, setDraftCount] = useState<string | null>(null);

  const maxAllowedTables = storeMaxTables ?? MAX_TABLE_COUNT;
  const currentCount = Math.max(0, ...tables.map((table) => table.tableNumber));
  const countValue = draftCount ?? String(currentCount || Math.min(8, maxAllowedTables));
  const requestedCount = Number(countValue);
  const validCount =
    countValue.trim() !== "" &&
    Number.isInteger(requestedCount) &&
    requestedCount >= MIN_TABLE_COUNT &&
    requestedCount <= maxAllowedTables;
  const isOverQuota = currentCount > maxAllowedTables;
  const canStepDown =
    Number.isInteger(requestedCount) && countValue.trim() !== "" && requestedCount > MIN_TABLE_COUNT;
  const canStepUp =
    Number.isInteger(requestedCount) && countValue.trim() !== "" && requestedCount < maxAllowedTables;
  const removing = tables.filter((table) => validCount && table.tableNumber > requestedCount);
  const busyRemoving = removing.filter((table) => table.status !== "available" || table.currentSessionToken);

  async function saveTableCount(event: React.FormEvent) {
    event.preventDefault();
    if (!validCount || busyRemoving.length || processing) return;
    if (removing.length && !await confirm({ title: "ลดจำนวนโต๊ะ", description:
      `ลดเหลือ ${requestedCount} โต๊ะใช่ไหม?\nโต๊ะหมายเลข ${removing.map((table) => table.tableNumber).join(", ")} จะถูกนำออกจากผัง ประวัติออเดอร์เดิมยังคงอยู่`,
      confirmLabel: "ยืนยันลดโต๊ะ" })) return;
    if (await performAction("sync_tables", { count: requestedCount })) setDraftCount(null);
  }

  // Permission is only known after a successful read; a failed read must not just hide the card.
  if (!canManageTables) return readError ? (
    <Card>
      <CardHeader><CardTitle className="flex items-center gap-2"><Armchair className="size-4 shrink-0" /> จำนวนโต๊ะในร้าน</CardTitle></CardHeader>
      <CardContent className="space-y-3">
        <p role="alert" className="text-sm text-destructive">{readError}</p>
        <Button type="button" variant="outline" className="min-h-11" onClick={() => { clearError(); void fetchTables(); }}>ลองอีกครั้ง</Button>
      </CardContent>
    </Card>
  ) : null;
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2"><Armchair className="size-4 shrink-0" /> จำนวนโต๊ะในร้าน</CardTitle>
      </CardHeader>
      <CardContent>
        <form onSubmit={saveTableCount} className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label htmlFor="table-count" className="block text-sm text-muted-foreground">
              กำหนดได้ {MIN_TABLE_COUNT}–{maxAllowedTables} โต๊ะ ปัจจุบันมี {tables.length} โต๊ะ
            </label>
            {storeMaxTables !== null && maxAllowedTables < 50 && (
              <Link
                href="/dashboard/billing"
                className="inline-flex min-h-11 items-center text-xs font-medium text-primary underline underline-offset-4 hover:opacity-80 sm:min-h-0"
              >
                อัปเกรดแพ็กเกจเพื่อเพิ่มโต๊ะ
              </Link>
            )}
          </div>
          {isOverQuota && (
            <p
              role="status"
              className="rounded-lg border border-amber-300/70 bg-amber-50 px-3 py-2 text-xs leading-relaxed text-amber-950 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200"
            >
              ร้านมีโต๊ะเดิม {currentCount} โต๊ะ ซึ่งเกินโควตาแพ็กเกจปัจจุบัน ({maxAllowedTables} โต๊ะ) — โต๊ะเดิมทั้งหมดยังรับออเดอร์และเช็กบิลได้ตามปกติ หากต้องการปรับจำนวนโต๊ะ ให้ลดลงไม่เกิน {maxAllowedTables} โต๊ะ หรือ{" "}
              <Link href="/dashboard/billing" className="font-semibold underline underline-offset-4">
                ต่ออายุ/อัปเกรดแพ็กเกจ
              </Link>
            </p>
          )}
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
            <div className="flex items-center gap-2">
              <Button type="button" variant="outline" className="size-11 shrink-0" aria-label="ลดจำนวนโต๊ะ"
                disabled={!!processing || !canStepDown}
                onClick={() =>
                  setDraftCount(String(Math.min(requestedCount - 1, maxAllowedTables)))
                }><Minus /></Button>
              <Input id="table-count" type="number" inputMode="numeric" min={MIN_TABLE_COUNT} max={maxAllowedTables} step={1}
                value={countValue} onChange={(event) => setDraftCount(event.target.value)}
                disabled={!!processing} aria-describedby="table-count-help" aria-invalid={!validCount}
                className="h-11 w-24 text-center text-base tabular-nums" />
              <Button type="button" variant="outline" className="size-11 shrink-0" aria-label="เพิ่มจำนวนโต๊ะ"
                disabled={!!processing || !canStepUp}
                onClick={() => setDraftCount(String(requestedCount + 1))}><Plus /></Button>
              <span className="text-sm text-muted-foreground">โต๊ะ</span>
            </div>
            <Button type="submit" className="h-11 w-full sm:w-auto"
              disabled={!!processing || isLoading || !validCount || !!busyRemoving.length || requestedCount === currentCount}>
              {processing === "count" && <RotateCw className="size-4 animate-spin" />}
              {processing === "count" ? "กำลังบันทึก..." : "บันทึกจำนวนโต๊ะ"}
            </Button>
          </div>
          <p id="table-count-help" className={busyRemoving.length || !validCount ? "text-sm text-destructive" : "text-xs leading-relaxed text-muted-foreground"}>
            {!validCount ? `กรุณาระบุจำนวนเต็มตั้งแต่ ${MIN_TABLE_COUNT}–${maxAllowedTables}`
              : busyRemoving.length ? `ยังลดไม่ได้: โต๊ะ ${busyRemoving.map((table) => table.tableNumber).join(", ")} กำลังใช้งานหรือจองอยู่`
              : removing.length ? `จะนำโต๊ะ ${removing.map((table) => table.tableNumber).join(", ")} ออกจากผัง โดยเก็บประวัติออเดอร์เดิมไว้`
              : "เมื่อลดจำนวน จะนำโต๊ะหมายเลขสูงสุดออกก่อน และต้องไม่มีลูกค้าหรือออเดอร์ค้าง"}
          </p>
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          {notice && <p role="status" className="text-sm text-emerald-700 dark:text-emerald-300">{notice}</p>}
        </form>
      </CardContent>
      {confirmationDialog}
    </Card>
  );
}
