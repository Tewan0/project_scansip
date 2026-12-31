import { AccessError } from "@/lib/access-error";

export type StoreStatus = "pending_review" | "active" | "suspended" | "rejected";
export type StorePlan = "free" | "starter" | "pro";

export const STORE_STATUS_LABELS: Record<StoreStatus, string> = {
  pending_review: "รอตรวจสอบ",
  active: "เปิดใช้งาน",
  suspended: "ถูกระงับชั่วคราว",
  rejected: "ไม่ผ่านการอนุมัติ",
};

export const STORE_PLAN_LABELS: Record<StorePlan, string> = {
  free: "Free",
  starter: "Starter",
  pro: "Pro",
};

export const PLAN_QUOTA_PRESETS: Record<StorePlan, { maxTables: number; dailyAiLimit: number }> = {
  free: { maxTables: 15, dailyAiLimit: 100 },
  starter: { maxTables: 25, dailyAiLimit: 200 },
  pro: { maxTables: 50, dailyAiLimit: 500 },
};

type GovernedStore = {
  status?: StoreStatus | string | null;
  maxTables?: number | null;
  dailyAiLimit?: number | null;
  statusReason?: string | null;
};

export function resolveInitialStoreStatus(): StoreStatus {
  return process.env.STORE_SIGNUP_MODE?.trim().toLowerCase() === "auto_active"
    ? "active"
    : "pending_review";
}

export function effectiveStoreStatus(store: Pick<GovernedStore, "status">): StoreStatus {
  const status = store.status;
  if (status === "pending_review" || status === "active" || status === "suspended" || status === "rejected") {
    return status;
  }
  return "active";
}

export function effectiveMaxTables(store: Pick<GovernedStore, "maxTables">): number {
  const maxTables = store.maxTables;
  if (typeof maxTables === "number" && Number.isInteger(maxTables)) {
    return Math.min(50, Math.max(1, maxTables));
  }
  return 15;
}

export function effectiveDailyAiLimit(store: Pick<GovernedStore, "dailyAiLimit">, fallback: number): number {
  const dailyAiLimit = store.dailyAiLimit;
  if (typeof dailyAiLimit === "number" && Number.isInteger(dailyAiLimit)) {
    return Math.min(100000, Math.max(0, dailyAiLimit));
  }
  return fallback;
}

export function assertStoreAllowsCustomerAccess(store: Pick<GovernedStore, "status">): void {
  const status = effectiveStoreStatus(store);
  if (status === "active") return;
  if (status === "pending_review") {
    throw new AccessError("ร้านนี้กำลังอยู่ระหว่างการตรวจสอบจากทีมงาน ยังไม่เปิดให้ลูกค้าสั่งอาหาร", 403);
  }
  if (status === "suspended") {
    throw new AccessError("ร้านนี้ถูกระงับการใช้งานชั่วคราว กรุณาติดต่อพนักงานของร้าน", 403);
  }
  throw new AccessError("ร้านนี้ไม่ได้เปิดให้บริการผ่านระบบนี้", 403);
}

export function assertStoreAllowsOperations(store: Pick<GovernedStore, "status" | "statusReason">): void {
  const status = effectiveStoreStatus(store);
  if (status === "active") return;
  const reasonSuffix = store.statusReason?.trim() ? ` (${store.statusReason.trim()})` : "";
  if (status === "pending_review") {
    throw new AccessError("ร้านของคุณยังรอการอนุมัติจากทีมงาน ยังไม่สามารถเปิดโต๊ะหรือรับออเดอร์หน้าร้านได้", 403);
  }
  if (status === "suspended") {
    throw new AccessError(`ร้านของคุณถูกระงับการใช้งานชั่วคราว${reasonSuffix} กรุณาติดต่อทีมงาน`, 403);
  }
  throw new AccessError(`คำขอเปิดร้านไม่ผ่านการอนุมัติ${reasonSuffix} กรุณาติดต่อทีมงาน`, 403);
}

export function assertStoreAllowsOwnerDashboardWrite(store: Pick<GovernedStore, "status" | "statusReason">): void {
  const status = effectiveStoreStatus(store);
  if (status === "active" || status === "pending_review") return;
  const reasonSuffix = store.statusReason?.trim() ? ` (${store.statusReason.trim()})` : "";
  if (status === "suspended") {
    throw new AccessError(`ร้านของคุณถูกระงับการใช้งานชั่วคราว${reasonSuffix} ไม่สามารถแก้ไขข้อมูลร้านได้`, 403);
  }
  throw new AccessError(`คำขอเปิดร้านไม่ผ่านการอนุมัติ${reasonSuffix} ไม่สามารถแก้ไขข้อมูลร้านได้`, 403);
}

export function buildRejectedSlug(storeId: string, currentSlug: string | null): string {
  return `rejected-${storeId.slice(0, 8)}-${currentSlug || "store"}`.slice(0, 100);
}
