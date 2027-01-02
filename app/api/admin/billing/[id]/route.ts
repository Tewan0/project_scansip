import { NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { platformAuditLogs, stores, subscriptionRequests } from "@/db/schema";
import { AccessError } from "@/lib/access-error";
import { apiError } from "@/lib/auth";
import { PRIVATE_HEADERS, UUID_RE } from "@/lib/http";
import { createRequestContext, logAuditEvent } from "@/lib/observability";
import {
  PLAN_QUOTA_PRESETS,
  computeNextSubscriptionPeriod,
  isBillingCycleMonths,
  isPaidStorePlan,
} from "@/lib/plans";
import { requirePlatformAdmin } from "@/lib/platform-admin";
import { ADMIN_BODY_BYTES, readLimitedJson } from "@/lib/request-body";
import { assertSameOrigin } from "@/lib/request-origin";
import { ownerStoreView } from "@/lib/services/store";

type Params = { params: Promise<{ id: string }> };
type AdminBillingAction = "approve" | "reject";

function parseReviewNote(raw: unknown, required: boolean): string | null {
  if (raw === undefined || raw === null || raw === "") {
    if (required) {
      throw new AccessError("กรุณาระบุเหตุผลในการปฏิเสธ 1–500 ตัวอักษร", 400);
    }
    return null;
  }
  if (typeof raw !== "string") {
    throw new AccessError("หมายเหตุการตรวจสอบต้องเป็นข้อความไม่เกิน 500 ตัวอักษร", 400);
  }
  const trimmed = raw.trim();
  if (required && !trimmed) {
    throw new AccessError("กรุณาระบุเหตุผลในการปฏิเสธ 1–500 ตัวอักษร", 400);
  }
  if (trimmed.length > 500) {
    throw new AccessError("หมายเหตุการตรวจสอบต้องยาวไม่เกิน 500 ตัวอักษร", 400);
  }
  return trimmed || null;
}

export async function PATCH(req: Request, { params }: Params) {
  const ctx = createRequestContext(req, "/api/admin/billing/[id]");
  try {
    assertSameOrigin(req);
    const admin = await requirePlatformAdmin();
    const { id } = await params;
    if (!UUID_RE.test(id)) {
      throw new AccessError("รหัสคำขอไม่ถูกต้อง", 400);
    }

    const body = await readLimitedJson(req, ADMIN_BODY_BYTES);
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      throw new AccessError("ข้อมูลคำขอไม่ถูกต้อง", 400);
    }
    const payload = body as Record<string, unknown>;
    if (payload.action !== "approve" && payload.action !== "reject") {
      throw new AccessError("คำสั่งจัดการคำขอไม่ถูกต้อง (approve หรือ reject)", 400);
    }
    const action: AdminBillingAction = payload.action;
    const reviewNote = parseReviewNote(payload.reviewNote, action === "reject");

    const [reqMeta] = await db
      .select({ storeId: subscriptionRequests.storeId })
      .from(subscriptionRequests)
      .where(eq(subscriptionRequests.id, id))
      .limit(1);
    if (!reqMeta) {
      throw new AccessError("ไม่พบคำขออัปเกรด", 404);
    }

    const { updatedRequest, updatedStore, detailObj, reviewedAt } = await db.transaction(async (tx) => {
      // Unified lock order across all billing transactions: stores -> subscription_requests.
      const [store] = await tx
        .select()
        .from(stores)
        .where(eq(stores.id, reqMeta.storeId))
        .for("update");
      if (!store) {
        throw new AccessError("ไม่พบร้านค้า", 404);
      }

      const [reqRow] = await tx
        .select()
        .from(subscriptionRequests)
        .where(
          and(
            eq(subscriptionRequests.id, id),
            eq(subscriptionRequests.storeId, store.id)
          )
        )
        .for("update");
      if (!reqRow) {
        throw new AccessError("ไม่พบคำขออัปเกรด", 404);
      }
      if (reqRow.status !== "pending") {
        throw new AccessError("คำขอนี้ได้รับการดำเนินการไปแล้ว", 409);
      }

      const now = new Date();

      if (action === "approve") {
        if (
          !isPaidStorePlan(reqRow.requestedPlan) ||
          !isBillingCycleMonths(reqRow.months)
        ) {
          throw new AccessError("ข้อมูลแพ็กเกจหรือระยะเวลาในคำขอไม่ถูกต้อง", 400);
        }

        // Ignore any stale subscriptionEndsAt left over on a free store.
        const activeEndsAt = isPaidStorePlan(store.plan) ? store.subscriptionEndsAt : null;
        const { startsAt, endsAt } = computeNextSubscriptionPeriod(
          activeEndsAt,
          reqRow.months,
          now
        );
        const preset = PLAN_QUOTA_PRESETS[reqRow.requestedPlan];

        const [savedStore] = await tx
          .update(stores)
          .set({
            plan: reqRow.requestedPlan,
            maxTables: preset.maxTables,
            dailyAiLimit: preset.dailyAiLimit,
            subscriptionEndsAt: endsAt,
            updatedAt: now,
          })
          .where(eq(stores.id, store.id))
          .returning();

        const [savedRequest] = await tx
          .update(subscriptionRequests)
          .set({
            status: "approved",
            reviewedBy: admin.user.id,
            reviewedAt: now,
            reviewNote,
            appliedStartsAt: startsAt,
            appliedEndsAt: endsAt,
            updatedAt: now,
          })
          .where(eq(subscriptionRequests.id, reqRow.id))
          .returning();

        const detail = {
          requestId: reqRow.id,
          previousPlan: store.plan ?? "free",
          requestedPlan: reqRow.requestedPlan,
          months: reqRow.months,
          amountCents: reqRow.amountCents,
          maxTables: preset.maxTables,
          dailyAiLimit: preset.dailyAiLimit,
          appliedStartsAt: startsAt.toISOString(),
          appliedEndsAt: endsAt.toISOString(),
          ...(reviewNote ? { reviewNote } : {}),
        };

        await tx.insert(platformAuditLogs).values({
          actorUserId: admin.user.id,
          actorEmail: admin.user.email ?? admin.user.id,
          action: "admin.billing_approve",
          targetStoreId: store.id,
          detail: JSON.stringify(detail),
        });

        return {
          updatedRequest: savedRequest,
          updatedStore: savedStore,
          detailObj: detail,
          reviewedAt: now,
        };
      }

      const [savedRequest] = await tx
        .update(subscriptionRequests)
        .set({
          status: "rejected",
          reviewedBy: admin.user.id,
          reviewedAt: now,
          reviewNote: reviewNote!,
          updatedAt: now,
        })
        .where(eq(subscriptionRequests.id, reqRow.id))
        .returning();

      const detail = {
        requestId: reqRow.id,
        requestedPlan: reqRow.requestedPlan,
        months: reqRow.months,
        amountCents: reqRow.amountCents,
        reviewNote: reviewNote!,
      };

      await tx.insert(platformAuditLogs).values({
        actorUserId: admin.user.id,
        actorEmail: admin.user.email ?? admin.user.id,
        action: "admin.billing_reject",
        targetStoreId: store.id,
        detail: JSON.stringify(detail),
      });

      return {
        updatedRequest: savedRequest,
        updatedStore: store,
        detailObj: detail,
        reviewedAt: now,
      };
    });

    logAuditEvent("admin.billing_" + action, {
      requestId: ctx.requestId,
      storeId: updatedStore.id,
      actorId: admin.user.id,
      targetId: updatedRequest.id,
      detail: detailObj,
    });

    return NextResponse.json(
      {
        success: true,
        data: {
          request: updatedRequest,
          store: ownerStoreView(updatedStore, reviewedAt),
        },
      },
      { headers: PRIVATE_HEADERS }
    );
  } catch (error) {
    return apiError(error, ctx);
  }
}
