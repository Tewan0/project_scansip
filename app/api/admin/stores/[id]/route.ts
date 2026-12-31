import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { platformAuditLogs, stores } from "@/db/schema";
import { AccessError } from "@/lib/access-error";
import { apiError, pgErrorCode } from "@/lib/auth";
import { PRIVATE_HEADERS, UUID_RE } from "@/lib/http";
import { createRequestContext, logAuditEvent } from "@/lib/observability";
import { requirePlatformAdmin } from "@/lib/platform-admin";
import { ADMIN_BODY_BYTES, readLimitedJson } from "@/lib/request-body";
import { assertSameOrigin } from "@/lib/request-origin";
import { ownerStoreView } from "@/lib/services/store";
import {
  buildRejectedSlug,
  effectiveStoreStatus,
  type StorePlan,
} from "@/lib/store-governance";

type Params = { params: Promise<{ id: string }> };
type AdminStoreAction = "approve" | "reject" | "suspend" | "reactivate" | "update_quota";

const VALID_ACTIONS = new Set<AdminStoreAction>([
  "approve",
  "reject",
  "suspend",
  "reactivate",
  "update_quota",
]);
const VALID_PLANS = new Set<StorePlan>(["free", "starter", "pro"]);
const ISO_TIMESTAMP_RE =
  /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,6})?)?(?:Z|[+-]\d{2}:\d{2})?)?$/;

function parseRequiredReason(raw: unknown): string {
  if (typeof raw !== "string") {
    throw new AccessError("กรุณาระบุเหตุผล 1–500 ตัวอักษร", 400);
  }
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 500) {
    throw new AccessError("กรุณาระบุเหตุผล 1–500 ตัวอักษร", 400);
  }
  return trimmed;
}

function parseSubscriptionEndsAt(raw: unknown): Date | null | undefined {
  if (raw === undefined) return undefined;
  if (raw === null || raw === "") return null;
  if (typeof raw !== "string" || !ISO_TIMESTAMP_RE.test(raw.trim())) {
    throw new AccessError("รูปแบบวันหมดอายุแพ็กเกจไม่ถูกต้อง (ต้องเป็น ISO timestamp)", 400);
  }
  const parsed = new Date(raw.trim());
  if (Number.isNaN(parsed.getTime())) {
    throw new AccessError("รูปแบบวันหมดอายุแพ็กเกจไม่ถูกต้อง (ต้องเป็น ISO timestamp)", 400);
  }
  return parsed;
}

export async function PATCH(req: Request, { params }: Params) {
  const ctx = createRequestContext(req, "/api/admin/stores/[id]");
  try {
    assertSameOrigin(req);
    const admin = await requirePlatformAdmin();
    const { id } = await params;
    if (!UUID_RE.test(id)) {
      throw new AccessError("รหัสร้านค้าไม่ถูกต้อง", 400);
    }

    const body = await readLimitedJson(req, ADMIN_BODY_BYTES);
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      throw new AccessError("ข้อมูลคำขอไม่ถูกต้อง", 400);
    }
    const payload = body as Record<string, unknown>;
    if (typeof payload.action !== "string" || !VALID_ACTIONS.has(payload.action as AdminStoreAction)) {
      throw new AccessError("คำสั่งจัดการร้านค้าไม่ถูกต้อง", 400);
    }
    const action = payload.action as AdminStoreAction;

    let reason: string | undefined;
    let quotaUpdate:
      | { plan: StorePlan; maxTables: number; dailyAiLimit: number; subscriptionEndsAt: Date | null | undefined }
      | undefined;

    if (action === "reject" || action === "suspend") {
      reason = parseRequiredReason(payload.reason);
    } else if (action === "update_quota") {
      if (typeof payload.plan !== "string" || !VALID_PLANS.has(payload.plan as StorePlan)) {
        throw new AccessError("แพ็กเกจร้านค้าไม่ถูกต้อง (free, starter หรือ pro)", 400);
      }
      if (
        typeof payload.maxTables !== "number" ||
        !Number.isInteger(payload.maxTables) ||
        payload.maxTables < 1 ||
        payload.maxTables > 50
      ) {
        throw new AccessError("จำนวนโต๊ะสูงสุดต้องเป็นจำนวนเต็ม 1–50", 400);
      }
      if (
        typeof payload.dailyAiLimit !== "number" ||
        !Number.isInteger(payload.dailyAiLimit) ||
        payload.dailyAiLimit < 0 ||
        payload.dailyAiLimit > 100000
      ) {
        throw new AccessError("โควตา AI รายวันต้องเป็นจำนวนเต็ม 0–100000", 400);
      }
      quotaUpdate = {
        plan: payload.plan as StorePlan,
        maxTables: payload.maxTables,
        dailyAiLimit: payload.dailyAiLimit,
        subscriptionEndsAt: parseSubscriptionEndsAt(payload.subscriptionEndsAt),
      };
    }

    const { updated, auditMeta } = await db.transaction(async (tx) => {
      const [existing] = await tx.select().from(stores).where(eq(stores.id, id)).for("update");
      if (!existing) throw new AccessError("ไม่พบร้านค้า", 404);

      const now = new Date();
      const previousStatus = effectiveStoreStatus(existing);
      let updateValues: Partial<typeof stores.$inferInsert>;
      let detailObj: Record<string, unknown>;

      if (action === "approve") {
        updateValues = {
          status: "active",
          statusReason: null,
          reviewedBy: admin.user.id,
          reviewedAt: now,
          updatedAt: now,
        };
        detailObj = { previousStatus, nextStatus: "active" };
      } else if (action === "reject") {
        const nextSlug = buildRejectedSlug(existing.id, existing.slug);
        updateValues = {
          status: "rejected",
          statusReason: reason!,
          slug: nextSlug,
          reviewedBy: admin.user.id,
          reviewedAt: now,
          updatedAt: now,
        };
        detailObj = {
          previousStatus,
          nextStatus: "rejected",
          reason: reason!,
          previousSlug: existing.slug,
          nextSlug,
        };
      } else if (action === "suspend") {
        updateValues = {
          status: "suspended",
          statusReason: reason!,
          reviewedBy: admin.user.id,
          reviewedAt: now,
          updatedAt: now,
        };
        detailObj = { previousStatus, nextStatus: "suspended", reason: reason! };
      } else if (action === "reactivate") {
        updateValues = {
          status: "active",
          statusReason: null,
          reviewedBy: admin.user.id,
          reviewedAt: now,
          updatedAt: now,
        };
        detailObj = { previousStatus, nextStatus: "active" };
      } else {
        const q = quotaUpdate!;
        updateValues = {
          plan: q.plan,
          maxTables: q.maxTables,
          dailyAiLimit: q.dailyAiLimit,
          ...(q.subscriptionEndsAt !== undefined ? { subscriptionEndsAt: q.subscriptionEndsAt } : {}),
          updatedAt: now,
        };
        detailObj = {
          previousPlan: existing.plan ?? "free",
          plan: q.plan,
          maxTables: q.maxTables,
          dailyAiLimit: q.dailyAiLimit,
          ...(q.subscriptionEndsAt !== undefined
            ? { subscriptionEndsAt: q.subscriptionEndsAt ? q.subscriptionEndsAt.toISOString() : null }
            : {}),
        };
      }

      const [saved] = await tx
        .update(stores)
        .set(updateValues)
        .where(eq(stores.id, existing.id))
        .returning();
      if (!saved) throw new AccessError("ไม่พบร้านค้า", 404);

      await tx.insert(platformAuditLogs).values({
        actorUserId: admin.user.id,
        actorEmail: admin.user.email ?? admin.user.id,
        action: `admin.${action}`,
        targetStoreId: existing.id,
        detail: JSON.stringify(detailObj),
      });

      return { updated: saved, auditMeta: detailObj };
    });

    logAuditEvent("admin." + action, {
      requestId: ctx.requestId,
      storeId: updated.id,
      actorId: admin.user.id,
      targetId: updated.id,
      detail: auditMeta,
    });

    return NextResponse.json(
      { success: true, data: ownerStoreView(updated) },
      { headers: PRIVATE_HEADERS }
    );
  } catch (error) {
    if (pgErrorCode(error) === "23505") {
      return NextResponse.json(
        { success: false, error: "ไม่สามารถเปลี่ยน URL ร้านได้เนื่องจากซ้ำกับร้านอื่น" },
        { status: 409, headers: { ...PRIVATE_HEADERS, "X-Request-Id": ctx.requestId } }
      );
    }
    return apiError(error, ctx);
  }
}
