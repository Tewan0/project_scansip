import { BANGKOK_OFFSET_MS } from "@/lib/bangkok-time";

export type StorePlan = "free" | "starter" | "pro";
export type PaidStorePlan = "starter" | "pro";
export type BillingCycleMonths = 1 | 3 | 12;
export type SubscriptionState =
  | "free"
  | "active"
  | "expiring_soon"
  | "grace"
  | "expired_downgraded";
export type SubscriptionRequestStatus =
  | "pending"
  | "approved"
  | "rejected"
  | "cancelled";
export type BillingProvider = "manual_promptpay" | "stripe" | "omise";

export type SubscriptionInfo = {
  storedPlan: StorePlan;
  effectivePlan: StorePlan;
  state: SubscriptionState;
  subscriptionEndsAt: string | null;
  daysRemaining: number | null;
  daysOverdue: number;
  graceDaysRemaining: number | null;
  graceEndsAt: string | null;
  isDowngraded: boolean;
};

export type PlanDefinition = {
  id: StorePlan;
  name: string;
  tagline: string;
  monthlyPriceCents: number;
  yearlyPriceCents: number;
  maxTables: number;
  dailyAiLimit: number;
  reportAccess: "basic" | "12m";
  features: string[];
};

export const DAY_MS = 86_400_000;
export const BILLING_CYCLES: readonly BillingCycleMonths[] = [1, 3, 12];
export const SUBSCRIPTION_EXPIRING_SOON_DAYS = 7;
export const SUBSCRIPTION_GRACE_DAYS = 3;

export const PLAN_QUOTA_PRESETS: Record<
  StorePlan,
  { maxTables: number; dailyAiLimit: number }
> = {
  free: { maxTables: 5, dailyAiLimit: 0 },
  starter: { maxTables: 15, dailyAiLimit: 50 },
  pro: { maxTables: 50, dailyAiLimit: 200 },
};

export const PLAN_DEFINITIONS: readonly PlanDefinition[] = [
  {
    id: "free",
    name: "Free",
    tagline: "เริ่มต้นใช้งานฟรีสำหรับร้านขนาดเล็ก",
    monthlyPriceCents: 0,
    yearlyPriceCents: 0,
    maxTables: PLAN_QUOTA_PRESETS.free.maxTables,
    dailyAiLimit: PLAN_QUOTA_PRESETS.free.dailyAiLimit,
    reportAccess: "basic",
    features: [
      "รองรับสูงสุด 5 โต๊ะ",
      "ระบบสั่งอาหาร QR Code และจอครัวเรียลไทม์",
      "รับออเดอร์กลับบ้านและคิดเงินพร้อมเพย์",
      "ดูรายงานยอดขายวันนี้และย้อนหลัง 7 วัน",
      "ไม่รวมผู้ช่วย AI แนะนำเมนู",
    ],
  },
  {
    id: "starter",
    name: "Starter",
    tagline: "เหมาะสำหรับคาเฟ่และร้านอาหารขนาดกลาง",
    monthlyPriceCents: 49_000,
    yearlyPriceCents: 490_000,
    maxTables: PLAN_QUOTA_PRESETS.starter.maxTables,
    dailyAiLimit: PLAN_QUOTA_PRESETS.starter.dailyAiLimit,
    reportAccess: "12m",
    features: [
      "รองรับสูงสุด 15 โต๊ะ",
      "ผู้ช่วย AI แนะนำเมนู 50 ครั้ง/วัน",
      "ดูและส่งออกรายงาน Excel/CSV ย้อนหลัง 12 เดือน",
      "เลือกดูรายเดือนย้อนหลังได้ทุกเดือน",
      "รายปีจ่าย 10 เดือน ใช้ได้ 12 เดือน (ประหยัด 2 เดือน)",
    ],
  },
  {
    id: "pro",
    name: "Pro",
    tagline: "สำหรับร้านขนาดใหญ่และร้านที่มีลูกค้าหนาแน่น",
    monthlyPriceCents: 99_000,
    yearlyPriceCents: 990_000,
    maxTables: PLAN_QUOTA_PRESETS.pro.maxTables,
    dailyAiLimit: PLAN_QUOTA_PRESETS.pro.dailyAiLimit,
    reportAccess: "12m",
    features: [
      "รองรับสูงสุด 50 โต๊ะ",
      "ผู้ช่วย AI แนะนำเมนู 200 ครั้ง/วัน",
      "ดูและส่งออกรายงาน Excel/CSV ย้อนหลัง 12 เดือน",
      "เลือกดูรายเดือนย้อนหลังได้ทุกเดือน",
      "รายปีจ่าย 10 เดือน ใช้ได้ 12 เดือน (ประหยัด 2 เดือน)",
    ],
  },
];

export const PLAN_DEFINITION_MAP: Record<StorePlan, PlanDefinition> = {
  free: PLAN_DEFINITIONS[0],
  starter: PLAN_DEFINITIONS[1],
  pro: PLAN_DEFINITIONS[2],
};

export const SUBSCRIPTION_REQUEST_STATUS_LABELS: Record<
  SubscriptionRequestStatus,
  string
> = {
  pending: "รอตรวจสอบ",
  approved: "อนุมัติแล้ว",
  rejected: "ปฏิเสธ",
  cancelled: "ยกเลิก",
};

export const SUBSCRIPTION_STATE_LABELS: Record<SubscriptionState, string> = {
  free: "แพ็กเกจฟรี",
  active: "ใช้งานปกติ",
  expiring_soon: "ใกล้หมดอายุ",
  grace: "ช่วงผ่อนผัน",
  expired_downgraded: "หมดอายุ (ลดระดับเป็น Free)",
};

export function isStorePlan(v: unknown): v is StorePlan {
  return v === "free" || v === "starter" || v === "pro";
}

export function isPaidStorePlan(v: unknown): v is PaidStorePlan {
  return v === "starter" || v === "pro";
}

export function isBillingCycleMonths(v: unknown): v is BillingCycleMonths {
  return v === 1 || v === 3 || v === 12;
}

export function calculatePlanAmountCents(
  plan: PaidStorePlan,
  months: BillingCycleMonths
): number {
  const def = PLAN_DEFINITION_MAP[plan];
  if (months === 12) return def.yearlyPriceCents;
  return def.monthlyPriceCents * months;
}

/**
 * Adds calendar months in Bangkok wall-clock time (UTC+7) with end-of-month clamping
 * (e.g., Jan 31 + 1 month -> Feb 28 or Feb 29 in leap years).
 */
export function addCalendarMonths(base: Date, months: number): Date {
  const bkk = new Date(base.getTime() + BANGKOK_OFFSET_MS);
  const totalMonths = bkk.getUTCFullYear() * 12 + bkk.getUTCMonth() + months;
  const targetYear = Math.floor(totalMonths / 12);
  const targetMonth = ((totalMonths % 12) + 12) % 12;
  const maxDay = new Date(Date.UTC(targetYear, targetMonth + 1, 0)).getUTCDate();
  const targetDay = Math.min(bkk.getUTCDate(), maxDay);
  const shifted = new Date(
    Date.UTC(
      targetYear,
      targetMonth,
      targetDay,
      bkk.getUTCHours(),
      bkk.getUTCMinutes(),
      bkk.getUTCSeconds(),
      bkk.getUTCMilliseconds()
    )
  );
  return new Date(shifted.getTime() - BANGKOK_OFFSET_MS);
}

function parseValidDate(value: Date | string | null | undefined): Date | null {
  if (value === null || value === undefined) return null;
  if (
    value instanceof Date ||
    (typeof value === "object" && typeof (value as { getTime?: unknown }).getTime === "function")
  ) {
    const ms = (value as Date).getTime();
    return typeof ms === "number" && Number.isFinite(ms) ? new Date(ms) : null;
  }
  if (typeof value === "string" && value.trim()) {
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }
  return null;
}

export function computeNextSubscriptionPeriod(
  currentEndsAt: Date | string | null | undefined,
  months: BillingCycleMonths,
  now = new Date()
): { startsAt: Date; endsAt: Date } {
  const existing = parseValidDate(currentEndsAt);
  const startsAt =
    existing && existing.getTime() > now.getTime()
      ? new Date(existing.getTime())
      : new Date(now.getTime());
  const endsAt = addCalendarMonths(startsAt, months);
  return { startsAt, endsAt };
}

export function computeSubscriptionState(
  store: {
    plan?: StorePlan | string | null;
    subscriptionEndsAt?: Date | string | null;
  },
  now = new Date()
): SubscriptionInfo {
  const storedPlan: StorePlan = isStorePlan(store.plan) ? store.plan : "free";

  if (storedPlan === "free") {
    return {
      storedPlan: "free",
      effectivePlan: "free",
      state: "free",
      subscriptionEndsAt: null,
      daysRemaining: null,
      daysOverdue: 0,
      graceDaysRemaining: null,
      graceEndsAt: null,
      isDowngraded: false,
    };
  }

  const endsAt = parseValidDate(store.subscriptionEndsAt);
  if (!endsAt) {
    return {
      storedPlan,
      effectivePlan: storedPlan,
      state: "active",
      subscriptionEndsAt: null,
      daysRemaining: null,
      daysOverdue: 0,
      graceDaysRemaining: null,
      graceEndsAt: null,
      isDowngraded: false,
    };
  }

  const endsAtMs = endsAt.getTime();
  const nowMs = now.getTime();
  const graceMs = SUBSCRIPTION_GRACE_DAYS * DAY_MS;
  const endsAtIso = endsAt.toISOString();
  const graceEndsAtIso = new Date(endsAtMs + graceMs).toISOString();

  if (nowMs <= endsAtMs) {
    const remainingMs = endsAtMs - nowMs;
    const daysRemaining = Math.max(0, Math.ceil(remainingMs / DAY_MS));
    const state: SubscriptionState =
      remainingMs <= SUBSCRIPTION_EXPIRING_SOON_DAYS * DAY_MS
        ? "expiring_soon"
        : "active";
    return {
      storedPlan,
      effectivePlan: storedPlan,
      state,
      subscriptionEndsAt: endsAtIso,
      daysRemaining,
      daysOverdue: 0,
      graceDaysRemaining: null,
      graceEndsAt: graceEndsAtIso,
      isDowngraded: false,
    };
  }

  const overdueMs = nowMs - endsAtMs;
  const daysOverdue = Math.max(1, Math.ceil(overdueMs / DAY_MS));

  if (overdueMs <= graceMs) {
    const graceDaysRemaining = Math.max(
      0,
      Math.ceil((graceMs - overdueMs) / DAY_MS)
    );
    return {
      storedPlan,
      effectivePlan: storedPlan,
      state: "grace",
      subscriptionEndsAt: endsAtIso,
      daysRemaining: 0,
      daysOverdue,
      graceDaysRemaining,
      graceEndsAt: graceEndsAtIso,
      isDowngraded: false,
    };
  }

  return {
    storedPlan,
    effectivePlan: "free",
    state: "expired_downgraded",
    subscriptionEndsAt: endsAtIso,
    daysRemaining: 0,
    daysOverdue,
    graceDaysRemaining: 0,
    graceEndsAt: graceEndsAtIso,
    isDowngraded: true,
  };
}

export function resolveEffectivePlan(
  store: {
    plan?: StorePlan | string | null;
    subscriptionEndsAt?: Date | string | null;
  },
  now = new Date()
): StorePlan {
  return computeSubscriptionState(store, now).effectivePlan;
}

export function canAccessExtendedReports(
  store: {
    plan?: StorePlan | string | null;
    subscriptionEndsAt?: Date | string | null;
  },
  now = new Date()
): boolean {
  return resolveEffectivePlan(store, now) !== "free";
}
