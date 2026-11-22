"use client";
import { useState } from "react";
import { Armchair, Minus, Plus, RotateCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { useConfirmation } from "@/hooks/use-confirmation";
import { useFloor } from "@/hooks/use-floor";
import { isValidTableCount, MAX_TABLE_COUNT, MIN_TABLE_COUNT } from "@/lib/table-settings";

// Owner-only table count, moved off the working floor screen. Lowering the count removes the
// highest-numbered tables and is refused while any of them is open.
export function TableCountSettings() {
  const { confirm, confirmationDialog } = useConfirmation();
  const { tables, isLoading, processing, canManageTables, error, readError, notice, performAction, fetchTables, clearError } = useFloor();
  const [draftCount, setDraftCount] = useState<string | null>(null);

  const currentCount = Math.max(0, ...tables.map((table) => table.tableNumber));
  const countValue = draftCount ?? String(currentCount || 8);
  const requestedCount = Number(countValue);
  const validCount = isValidTableCount(requestedCount) && countValue.trim() !== "";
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
          <label htmlFor="table-count" className="block text-sm text-muted-foreground">
            กำหนดได้ {MIN_TABLE_COUNT}–{MAX_TABLE_COUNT} โต๊ะ ปัจจุบันมี {tables.length} โต๊ะ
          </label>
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
            <div className="flex items-center gap-2">
              <Button type="button" variant="outline" className="size-11 shrink-0" aria-label="ลดจำนวนโต๊ะ"
                disabled={!!processing || !validCount || requestedCount <= MIN_TABLE_COUNT}
                onClick={() => setDraftCount(String(requestedCount - 1))}><Minus /></Button>
              <Input id="table-count" type="number" inputMode="numeric" min={MIN_TABLE_COUNT} max={MAX_TABLE_COUNT} step={1}
                value={countValue} onChange={(event) => setDraftCount(event.target.value)}
                disabled={!!processing} aria-describedby="table-count-help" aria-invalid={!validCount}
                className="h-11 w-24 text-center text-base tabular-nums" />
              <Button type="button" variant="outline" className="size-11 shrink-0" aria-label="เพิ่มจำนวนโต๊ะ"
                disabled={!!processing || !validCount || requestedCount >= MAX_TABLE_COUNT}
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
            {!validCount ? `กรุณาระบุจำนวนเต็มตั้งแต่ ${MIN_TABLE_COUNT}–${MAX_TABLE_COUNT}`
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
