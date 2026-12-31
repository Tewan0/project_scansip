import type { CookingStatus } from "@/lib/permissions";
import type { SelectedOrderOption } from "@/lib/menu-options";
export { formatBaht } from "@/lib/money";

export type OrderChannel = "dine_in" | "takeaway";

export type BillOrder = {
  cancelledBy: string | null; cancelledByLabel: string | null; cancelledAt: string | null; cancellationReason: string | null;
  id: string; orderNumber: string; channel?: OrderChannel; queueLabel?: string | null; status: string; paymentStatus: string; totalAmount: string;
  customerNote: string | null; createdAt: string; servingRequired: boolean; deliveredAt: string | null;
  items: {
    id: string;
    menuName: string;
    quantity: number;
    unitPrice: string;
    specialInstruction: string | null;
    selectedOptions?: SelectedOrderOption[];
    status: CookingStatus;
  }[];
};
export type Bill = {
  id: string; number: string; tableNumber: number | null; channel?: OrderChannel; queueLabel?: string | null; current: boolean;
  openedAt: string | null; firstOrderedAt: string | null; lastOrderedAt: string | null;
  totalCents: number; paidCents: number; unpaidCents: number; refundedCents: number;
  unfinishedCount: number; unservedCount: number; unpaidOrderIds: string[]; anchorOrderId: string | null;
  orders: BillOrder[];
  payments: { id: string; method: "cash" | "transfer"; amountCents: number; receivedCents: number; changeCents: number; transferRef?: string | null; createdAt: string }[];
};
export const ORDER_STATUS_LABELS: Record<string, string> = {
  pending: "รอทำ", preparing: "กำลังทำ", served: "ทำเสร็จแล้ว", completed: "ปิดออเดอร์แล้ว", cancelled: "ยกเลิกแล้ว",
};
