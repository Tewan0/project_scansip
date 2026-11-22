import type { Bill } from "@/lib/billing";

// What a table needs from staff right now, derived from the floor row and its current bill.
// "checking" = occupied but the bill read has not succeeded yet, so nothing about it is known.
export type TableKind = "free" | "open" | "cooking" | "ready" | "unpaid" | "done" | "checking";

export const TABLE_KIND_LABELS: Record<TableKind, string> = {
  free: "ว่าง",
  open: "เปิดแล้ว ยังไม่สั่ง",
  cooking: "สั่งแล้ว รอครัว",
  ready: "พร้อมเสิร์ฟ",
  unpaid: "รอจ่ายเงิน",
  done: "ปิดโต๊ะได้",
  checking: "กำลังตรวจบิล",
};

type BillSummary = Pick<Bill, "orders" | "unfinishedCount" | "unservedCount" | "unpaidOrderIds">;

export function tableKind(table: { status: string }, bill: BillSummary | null): TableKind {
  if (table.status !== "occupied") return "free";
  if (!bill || bill.orders.every((order) => order.status === "cancelled")) return "open";
  if (bill.unfinishedCount > 0) return "cooking";
  if (bill.unservedCount > 0) return "ready";
  // By order, not amount: a ฿0 order that is still unpaid also blocks closing the table.
  if (bill.unpaidOrderIds.length > 0) return "unpaid";
  return "done";
}

export function pickDefaultTable(entries: { tableNumber: number; kind: TableKind; hasRequest: boolean }[]): number | null {
  if (!entries.length) return null;
  const byNumber = [...entries].sort((a, b) => a.tableNumber - b.tableNumber);
  const first = (match: (entry: (typeof entries)[number]) => boolean) => byNumber.find(match)?.tableNumber;
  return first((e) => e.kind === "ready") ?? first((e) => e.hasRequest) ?? first((e) => e.kind === "unpaid") ?? byNumber[0].tableNumber;
}

export const KITCHEN_WAIT_MINUTES = { warn: 5, late: 10 };

export function waitTone(minutes: number): "new" | "warn" | "late" {
  if (minutes > KITCHEN_WAIT_MINUTES.late) return "late";
  return minutes >= KITCHEN_WAIT_MINUTES.warn ? "warn" : "new";
}
