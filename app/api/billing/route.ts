import { NextResponse } from "next/server";
import { and, desc, eq } from "drizzle-orm";
import { db } from "@/db";
import { chatRateLimits, stores, subscriptionRequests, tables } from "@/db/schema";
import { AccessError } from "@/lib/access-error";
import { notifyAdminBillingRequest } from "@/lib/admin-notify";
import { apiError, pgErrorCode, requireStoreAccess } from "@/lib/auth";
import { bangkokDateKey } from "@/lib/bangkok-time";
import { PRIVATE_HEADERS } from "@/lib/http";
import { createRequestContext, logAuditEvent } from "@/lib/observability";
import {
  BILLING_CYCLES,
  DAY_MS,
  PLAN_DEFINITIONS,
  PLAN_QUOTA_PRESETS,
  calculatePlanAmountCents,
  canAccessExtendedReports,
  computeSubscriptionState,
  isBillingCycleMonths,
  isPaidStorePlan,
} from "@/lib/plans";
import { generatePromptPayPayload } from "@/lib/promptpay";
import { BILLING_BODY_BYTES, readLimitedJson } from "@/lib/request-body";
import { assertSameOrigin } from "@/lib/request-origin";
import { ownerStoreView } from "@/lib/services/store";
import {
  assertStoreAllowsOwnerDashboardWrite,
  effectiveDailyAiLimit,
  effectiveMaxTables,
} from "@/lib/store-governance";
import {
  BILLING_WRITE_LIMITS,
  consumeWriteQuota,
  writeErrorResponse,
} from "@/lib/write-rate-limit";
import {
  createSignedStorageUrl,
  isValidPrivateStoragePath,
} from "@/utils/supabase/storage";

const MAX_RECENT_REQUESTS = 20;
const ISO_DATE_ONLY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const ISO_DATETIME_TZ_RE =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,6}))?)?(Z|[+-](\d{2}):(\d{2}))$/;

function formatPromptPayDisplay(raw: string): string {
  const digits = raw.replace(/[\s-]/g, "");
  if (/^0\d{9}$/.test(digits)) {
    return `${digits.slice(0, 3)}-${digits.slice(3, 6)}-${digits.slice(6)}`;
  }
  if (/^\d{13}$/.test(digits)) {
    return `${digits.slice(0, 1)}-${digits.slice(1, 5)}-${digits.slice(5, 10)}-${digits.slice(10, 12)}-${digits.slice(12)}`;
  }
  return digits;
}

function buildPlatformPaymentInfo() {
  const rawPromptPay = process.env.PLATFORM_PROMPTPAY_NUMBER?.trim() || "";
  const accountName = process.env.PLATFORM_PROMPTPAY_NAME?.trim() || null;
  const qrPayloads: Record<string, string> = {};

  if (rawPromptPay) {
    for (const plan of ["starter", "pro"] as const) {
      for (const months of BILLING_CYCLES) {
        const amountCents = calculatePlanAmountCents(plan, months);
        const payload = generatePromptPayPayload(rawPromptPay, amountCents / 100);
        if (payload) {
          qrPayloads[`${plan}:${months}`] = payload;
        }
      }
    }
  }

  const promptPayConfigured = Boolean(rawPromptPay && qrPayloads["starter:1"]);
  return {
    promptPayConfigured,
    accountName,
    promptPayDisplay: promptPayConfigured ? formatPromptPayDisplay(rawPromptPay) : null,
    qrPayloads,
  };
}

function parseOptionalText(
  raw: unknown,
  maxLength: number,
  label: string
): string | null {
  if (raw === undefined || raw === null || raw === "") return null;
  if (typeof raw !== "string") {
    throw new AccessError(`${label}ต้องเป็นข้อความไม่เกิน ${maxLength} ตัวอักษร`, 400);
  }
  const trimmed = raw.trim();
  if (trimmed.length > maxLength) {
    throw new AccessError(`${label}ต้องยาวไม่เกิน ${maxLength} ตัวอักษร`, 400);
  }
  return trimmed || null;
}

function isValidCalendarDate(year: number, month: number, day: number): boolean {
  if (month < 1 || month > 12) return false;
  const maxDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return day >= 1 && day <= maxDay;
}

function parseOptionalTransferredAt(raw: unknown, nowMs: number): Date | null {
  if (raw === undefined || raw === null || raw === "") return null;
  if (typeof raw !== "string") {
    throw new AccessError(
      "รูปแบบวันเวลาโอนเงินไม่ถูกต้อง (ต้องเป็น YYYY-MM-DD หรือ ISO timestamp ที่ระบุ timezone)",
      400
    );
  }
  const trimmed = raw.trim();
  let parsed: Date;

  const dateOnlyMatch = ISO_DATE_ONLY_RE.exec(trimmed);
  if (dateOnlyMatch) {
    const year = Number(dateOnlyMatch[1]);
    const month = Number(dateOnlyMatch[2]);
    const day = Number(dateOnlyMatch[3]);
    if (!isValidCalendarDate(year, month, day)) {
      throw new AccessError("วันที่โอนเงินไม่ถูกต้อง", 400);
    }
    parsed = new Date(`${trimmed}T00:00:00+07:00`);
  } else {
    const dtMatch = ISO_DATETIME_TZ_RE.exec(trimmed);
    if (!dtMatch) {
      throw new AccessError(
        "รูปแบบวันเวลาโอนเงินไม่ถูกต้อง (ต้องเป็น YYYY-MM-DD หรือ ISO timestamp ที่ระบุ timezone เช่น +07:00 หรือ Z)",
        400
      );
    }
    const year = Number(dtMatch[1]);
    const month = Number(dtMatch[2]);
    const day = Number(dtMatch[3]);
    const hour = Number(dtMatch[4]);
    const minute = Number(dtMatch[5]);
    const second = dtMatch[6] ? Number(dtMatch[6]) : 0;
    const tz = dtMatch[8];
    const tzHour = dtMatch[9] ? Number(dtMatch[9]) : 0;
    const tzMin = dtMatch[10] ? Number(dtMatch[10]) : 0;

    if (
      !isValidCalendarDate(year, month, day) ||
      hour > 23 ||
      minute > 59 ||
      second > 59 ||
      (tz !== "Z" && (tzHour > 23 || tzMin > 59))
    ) {
      throw new AccessError("วันเวลาโอนเงินไม่ถูกต้อง", 400);
    }

    parsed = new Date(trimmed);
    if (Number.isNaN(parsed.getTime())) {
      throw new AccessError("รูปแบบวันเวลาโอนเงินไม่ถูกต้อง", 400);
    }

    const offsetMinutes =
      tz === "Z" ? 0 : (tz.startsWith("-") ? -1 : 1) * (tzHour * 60 + tzMin);
    const localAtOffset = new Date(parsed.getTime() + offsetMinutes * 60_000);
    if (
      localAtOffset.getUTCFullYear() !== year ||
      localAtOffset.getUTCMonth() + 1 !== month ||
      localAtOffset.getUTCDate() !== day
    ) {
      throw new AccessError("วันที่โอนเงินไม่ถูกต้อง", 400);
    }
  }

  if (Number.isNaN(parsed.getTime())) {
    throw new AccessError("รูปแบบวันเวลาโอนเงินไม่ถูกต้อง", 400);
  }
  if (parsed.getTime() > nowMs + DAY_MS || parsed.getTime() < nowMs - 366 * DAY_MS) {
    throw new AccessError("วันเวลาโอนเงินไม่อยู่ในช่วงที่รองรับ", 400);
  }
  return parsed;
}

function formatOwnerRequest(
  row: typeof subscriptionRequests.$inferSelect,
  slipUrl: string | null
) {
  return {
    id: row.id,
    storeId: row.storeId,
    requestedPlan: row.requestedPlan,
    months: row.months,
    amountCents: row.amountCents,
    provider: row.provider,
    providerRef: row.providerRef ?? null,
    slipPath: row.slipPath ?? null,
    slipUrl,
    transferRef: row.transferRef ?? null,
    transferredAt: row.transferredAt ?? null,
    note: row.note ?? null,
    status: row.status,
    reviewedAt: row.reviewedAt ?? null,
    reviewNote: row.reviewNote ?? null,
    appliedStartsAt: row.appliedStartsAt ?? null,
    appliedEndsAt: row.appliedEndsAt ?? null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export async function GET(req: Request) {
  const ctx = createRequestContext(req, "/api/billing");
  try {
    const { store } = await requireStoreAccess(["owner"]);
    const now = new Date();
    const todayKey = bangkokDateKey(now);
    const subscription = computeSubscriptionState(store, now);
    const maxTables = effectiveMaxTables(store, now);
    const dailyAiLimit = effectiveDailyAiLimit(
      store,
      PLAN_QUOTA_PRESETS[subscription.effectivePlan].dailyAiLimit,
      now
    );

    const [tablesUsed, aiRows, requestRows] = await Promise.all([
      db.$count(tables, eq(tables.storeId, store.id)),
      db
        .select({
          windowKey: chatRateLimits.windowKey,
          count: chatRateLimits.count,
        })
        .from(chatRateLimits)
        .where(eq(chatRateLimits.id, "store:" + store.id))
        .limit(1),
      db
        .select()
        .from(subscriptionRequests)
        .where(eq(subscriptionRequests.storeId, store.id))
        .orderBy(desc(subscriptionRequests.createdAt))
        .limit(MAX_RECENT_REQUESTS),
    ]);

    const aiUsedToday = aiRows[0]?.windowKey === todayKey ? aiRows[0].count : 0;

    const requests = await Promise.all(
      requestRows.map(async (row) => {
        const slipUrl = row.slipPath
          ? await createSignedStorageUrl("billing-slips", row.slipPath, 300)
          : null;
        return formatOwnerRequest(row, slipUrl);
      })
    );
    const pendingRequest = requests.find((item) => item.status === "pending") ?? null;

    return NextResponse.json(
      {
        success: true,
        data: {
          store: ownerStoreView(store, now),
          subscription,
          usage: {
            tablesUsed,
            maxTables,
            aiUsedToday,
            dailyAiLimit,
            extendedReportsAllowed: canAccessExtendedReports(store, now),
          },
          plans: PLAN_DEFINITIONS,
          payment: buildPlatformPaymentInfo(),
          pendingRequest,
          requests,
        },
      },
      { headers: PRIVATE_HEADERS }
    );
  } catch (error) {
    return apiError(error, ctx);
  }
}

export async function POST(req: Request) {
  const ctx = createRequestContext(req, "/api/billing");
  try {
    assertSameOrigin(req);
    const { store, user } = await requireStoreAccess(["owner"]);
    assertStoreAllowsOwnerDashboardWrite(store);

    const body = await readLimitedJson(req, BILLING_BODY_BYTES);
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      throw new AccessError("ข้อมูลคำขอไม่ถูกต้อง", 400);
    }
    const payload = body as Record<string, unknown>;

    if (!isPaidStorePlan(payload.requestedPlan)) {
      throw new AccessError("กรุณาเลือกแพ็กเกจ Starter หรือ Pro", 400);
    }
    const requestedPlan = payload.requestedPlan;

    if (
      typeof payload.months !== "number" ||
      !Number.isInteger(payload.months) ||
      !isBillingCycleMonths(payload.months)
    ) {
      throw new AccessError("กรุณาเลือกระยะเวลา 1, 3 หรือ 12 เดือน", 400);
    }
    const months = payload.months;

    if (
      typeof payload.slipPath !== "string" ||
      !isValidPrivateStoragePath(payload.slipPath, user.id)
    ) {
      throw new AccessError("กรุณาอัปโหลดรูปสลิปการโอนเงินด้วยบัญชีของร้านนี้", 400);
    }
    const slipPath = payload.slipPath;

    const transferRef = parseOptionalText(payload.transferRef, 100, "เลขอ้างอิงการโอน");
    const transferredAt = parseOptionalTransferredAt(payload.transferredAt, Date.now());
    const note = parseOptionalText(payload.note, 500, "หมายเหตุ");

    // Server-authoritative pricing: never trust client-supplied amounts or status.
    const amountCents = calculatePlanAmountCents(requestedPlan, months);

    const created = await db.transaction(async (tx) => {
      // Unified lock order across all billing transactions: stores -> subscription_requests.
      const [lockedStore] = await tx
        .select()
        .from(stores)
        .where(eq(stores.id, store.id))
        .for("update");
      if (!lockedStore) {
        throw new AccessError("ไม่พบร้านค้า", 404);
      }
      assertStoreAllowsOwnerDashboardWrite(lockedStore);

      await consumeWriteQuota(tx, "billing:store:" + lockedStore.id, BILLING_WRITE_LIMITS);

      const existingPending = await tx
        .select({ id: subscriptionRequests.id })
        .from(subscriptionRequests)
        .where(
          and(
            eq(subscriptionRequests.storeId, lockedStore.id),
            eq(subscriptionRequests.status, "pending")
          )
        )
        .limit(1);
      if (existingPending.length > 0) {
        throw new AccessError(
          "ร้านของคุณมีคำขออัปเกรดที่รอตรวจสอบอยู่แล้ว กรุณารอทีมงานตรวจสอบหรือยกเลิกคำขอเดิมก่อน",
          409
        );
      }

      const reusedSlip = await tx
        .select({ id: subscriptionRequests.id })
        .from(subscriptionRequests)
        .where(
          and(
            eq(subscriptionRequests.storeId, lockedStore.id),
            eq(subscriptionRequests.slipPath, slipPath)
          )
        )
        .limit(1);
      if (reusedSlip.length > 0) {
        throw new AccessError(
          "สลิปนี้ถูกใช้ยื่นคำขอไปแล้ว กรุณาอัปโหลดรูปสลิปใหม่",
          409
        );
      }

      const [inserted] = await tx
        .insert(subscriptionRequests)
        .values({
          storeId: lockedStore.id,
          requestedBy: user.id,
          requestedPlan,
          months,
          amountCents,
          provider: "manual_promptpay",
          providerRef: null,
          slipPath,
          transferRef,
          transferredAt,
          note,
          status: "pending",
        })
        .returning();

      return inserted;
    });

    const slipUrl = created.slipPath
      ? await createSignedStorageUrl("billing-slips", created.slipPath, 300)
      : null;

    logAuditEvent("billing.request_created", {
      requestId: ctx.requestId,
      storeId: store.id,
      actorId: user.id,
      targetId: created.id,
      detail: {
        requestedPlan,
        months,
        amountCents,
        provider: "manual_promptpay",
      },
    });

    void notifyAdminBillingRequest({
      id: created.id,
      storeId: store.id,
      storeName: store.name,
      storeSlug: store.slug,
      requestedPlan,
      months,
      amountCents,
      transferRef,
      ownerEmail: user.email ?? null,
    });

    return NextResponse.json(
      { success: true, data: formatOwnerRequest(created, slipUrl) },
      { status: 201, headers: PRIVATE_HEADERS }
    );
  } catch (error) {
    if (pgErrorCode(error) === "23505") {
      return NextResponse.json(
        {
          success: false,
          error:
            "ร้านของคุณมีคำขออัปเกรดที่รอตรวจสอบอยู่แล้ว กรุณารอทีมงานตรวจสอบหรือยกเลิกคำขอเดิมก่อน",
        },
        { status: 409, headers: { ...PRIVATE_HEADERS, "X-Request-Id": ctx.requestId } }
      );
    }
    return writeErrorResponse(error, ctx);
  }
}
