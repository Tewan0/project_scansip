import { AccessError } from "@/lib/access-error";
import {
  PLAN_QUOTA_PRESETS,
  canAccessExtendedReports,
  computeSubscriptionState,
  resolveEffectivePlan,
  type StorePlan,
  type SubscriptionInfo,
  type SubscriptionState,
} from "@/lib/plans";

export {
  PLAN_QUOTA_PRESETS,
  canAccessExtendedReports,
  computeSubscriptionState,
  resolveEffectivePlan,
  type StorePlan,
  type SubscriptionInfo,
  type SubscriptionState,
};

export type StoreStatus = "pending_review" | "active" | "suspended" | "rejected";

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

type GovernedStore = {
  status?: StoreStatus | string | null;
  plan?: StorePlan | string | null;
  maxTables?: number | null;
  dailyAiLimit?: number | null;
  statusReason?: string | null;
  subscriptionEndsAt?: Date | string | null;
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

export function effectiveMaxTables(
  store: Pick<GovernedStore, "maxTables" | "plan" | "subscriptionEndsAt">,
  now = new Date()
): number {
  const sub = computeSubscriptionState(store, now);
  const clamped =
    typeof store.maxTables === "number" && Number.isInteger(store.maxTables)
      ? Math.min(50, Math.max(1, store.maxTables))
      : PLAN_QUOTA_PRESETS[sub.effectivePlan].maxTables;
  if (sub.isDowngraded) {
    return Math.min(PLAN_QUOTA_PRESETS.free.maxTables, clamped);
  }
  return clamped;
}

export function effectiveDailyAiLimit(
  store: Pick<GovernedStore, "dailyAiLimit" | "plan" | "subscriptionEndsAt">,
  fallback: number,
  now = new Date()
): number {
  const sub = computeSubscriptionState(store, now);
  if (sub.effectivePlan === "free") {
    return 0;
  }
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

export function assertTableWithinPlanQuota(
  store: Pick<GovernedStore, "maxTables" | "plan" | "subscriptionEndsAt">,
  tableNumber: number,
  now = new Date()
): void {
  const maxTables = effectiveMaxTables(store, now);
  if (tableNumber > maxTables) {
    throw new AccessError(
      `แพ็กเกจปัจจุบันเปิดโต๊ะได้สูงสุด ${maxTables} โต๊ะ (โต๊ะ 1–${maxTables}) กรุณาต่ออายุหรืออัปเกรดแพ็กเกจเพื่อเปิดโต๊ะหมายเลข ${tableNumber}`,
      403
    );
  }
}

export function buildRejectedSlug(storeId: string, currentSlug: string | null): string {
  return `rejected-${storeId.slice(0, 8)}-${currentSlug || "store"}`.slice(0, 100);
}
