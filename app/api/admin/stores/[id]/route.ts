import { NextResponse } from "next/server";
import { asc, desc, eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import {
  billPayments,
  chatRateLimits,
  menuItems,
  orders,
  platformAuditLogs,
  staff,
  stores,
  subscriptionRequests,
  tables,
} from "@/db/schema";
import { AccessError } from "@/lib/access-error";
import { apiError, pgErrorCode, safeErrorMeta } from "@/lib/auth";
import { PRIVATE_HEADERS, UUID_RE } from "@/lib/http";
import { createRequestContext, logAuditEvent } from "@/lib/observability";
import { requirePlatformAdmin } from "@/lib/platform-admin";
import { ADMIN_BODY_BYTES, readLimitedJson } from "@/lib/request-body";
import { assertSameOrigin } from "@/lib/request-origin";
import { ownerStoreView } from "@/lib/services/store";
import {
  PLAN_QUOTA_PRESETS,
  buildRejectedSlug,
  computeSubscriptionState,
  effectiveDailyAiLimit,
  effectiveMaxTables,
  effectiveStoreStatus,
  type StorePlan,
} from "@/lib/store-governance";
import {
  BILLING_WRITE_LIMITS,
  CATEGORY_WRITE_LIMITS,
  ORDER_LIMITS,
  STAFF_WRITE_LIMITS,
} from "@/lib/write-rate-limit";
import {
  createSignedStorageUrl,
  extractStoragePath,
  isValidPrivateStoragePath,
  removeStoragePaths,
  resolveStorefrontPhotoPaths,
  type StorageBucket,
} from "@/utils/supabase/storage";

type Params = { params: Promise<{ id: string }> };
type AdminStoreAction =
  | "approve"
  | "reject"
  | "suspend"
  | "reactivate"
  | "update_quota"
  | "update_notes";

const VALID_ACTIONS = new Set<AdminStoreAction>([
  "approve",
  "reject",
  "suspend",
  "reactivate",
  "update_quota",
  "update_notes",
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

function parseAdminNotes(raw: unknown): string | null {
  if (raw === null || raw === "") return null;
  if (typeof raw !== "string") {
    throw new AccessError("บันทึกผู้ดูแลต้องเป็นข้อความไม่เกิน 2,000 ตัวอักษร", 400);
  }
  const trimmed = raw.trim();
  if (trimmed.length > 2000) {
    throw new AccessError("บันทึกผู้ดูแลต้องยาวไม่เกิน 2,000 ตัวอักษร", 400);
  }
  return trimmed || null;
}

function maskPromptPay(raw: string | null | undefined): string | null {
  const clean = raw?.trim();
  if (!clean) return null;
  if (clean.length <= 7) {
    return `${clean.slice(0, 2)}${"*".repeat(Math.max(1, clean.length - 4))}${clean.slice(-2)}`;
  }
  return `${clean.slice(0, 3)}${"*".repeat(clean.length - 7)}${clean.slice(-4)}`;
}

export async function GET(req: Request, { params }: Params) {
  const ctx = createRequestContext(req, "/api/admin/stores/[id]");
  try {
    await requirePlatformAdmin();
    const { id } = await params;
    if (!UUID_RE.test(id)) {
      throw new AccessError("รหัสร้านค้าไม่ถูกต้อง", 400);
    }

    const [store] = await db.select().from(stores).where(eq(stores.id, id)).limit(1);
    if (!store) {
      throw new AccessError("ไม่พบร้านค้า", 404);
    }

    const storefrontPhotoPaths = resolveStorefrontPhotoPaths(store);

    const [
      staffRows,
      sampleMenuItems,
      tableCount,
      menuCount,
      orderCount,
      billPaymentCount,
      recentAuditLogs,
      signedStorefrontUrls,
    ] = await Promise.all([
      db
        .select({
          id: staff.id,
          name: staff.name,
          email: staff.email,
          role: staff.role,
          userId: staff.userId,
          createdAt: staff.createdAt,
        })
        .from(staff)
        .where(eq(staff.storeId, store.id))
        .orderBy(asc(staff.createdAt)),
      db
        .select({
          id: menuItems.id,
          name: menuItems.name,
          price: menuItems.price,
          imageUrl: menuItems.imageUrl,
          isAvailable: menuItems.isAvailable,
          createdAt: menuItems.createdAt,
        })
        .from(menuItems)
        .where(eq(menuItems.storeId, store.id))
        .orderBy(desc(menuItems.createdAt))
        .limit(20),
      db.$count(tables, eq(tables.storeId, store.id)),
      db.$count(menuItems, eq(menuItems.storeId, store.id)),
      db.$count(orders, eq(orders.storeId, store.id)),
      db.$count(billPayments, eq(billPayments.storeId, store.id)),
      db
        .select({
          id: platformAuditLogs.id,
          actorUserId: platformAuditLogs.actorUserId,
          actorEmail: platformAuditLogs.actorEmail,
          action: platformAuditLogs.action,
          targetStoreId: platformAuditLogs.targetStoreId,
          detail: platformAuditLogs.detail,
          createdAt: platformAuditLogs.createdAt,
        })
        .from(platformAuditLogs)
        .where(eq(platformAuditLogs.targetStoreId, store.id))
        .orderBy(desc(platformAuditLogs.createdAt))
        .limit(20),
      Promise.all(
        storefrontPhotoPaths.map((filePath) =>
          createSignedStorageUrl("store-verifications", filePath, 300)
        )
      ),
    ]);

    const storefrontPhotoUrls = signedStorefrontUrls.filter(
      (url): url is string => typeof url === "string" && url.length > 0
    );
    const storefrontPhotoUrl = storefrontPhotoUrls[0] ?? null;
    const ownerEmail = staffRows.find((member) => member.role === "owner")?.email ?? null;
    const maskedPromptPay = maskPromptPay(store.promptPayNumber);
    const sub = computeSubscriptionState(store);
    const storedMaxTables =
      typeof store.maxTables === "number" && Number.isInteger(store.maxTables)
        ? Math.min(50, Math.max(1, store.maxTables))
        : PLAN_QUOTA_PRESETS.free.maxTables;
    const storedDailyAiLimit =
      typeof store.dailyAiLimit === "number" && Number.isInteger(store.dailyAiLimit)
        ? Math.min(100000, Math.max(0, store.dailyAiLimit))
        : PLAN_QUOTA_PRESETS.free.dailyAiLimit;

    return NextResponse.json(
      {
        success: true,
        data: {
          store: {
            id: store.id,
            name: store.name,
            slug: store.slug,
            logoUrl: store.logoUrl,
            openingTime: store.openingTime,
            closingTime: store.closingTime,
            currency: store.currency,
            status: effectiveStoreStatus(store),
            plan: store.plan ?? "free",
            effectivePlan: sub.effectivePlan,
            maxTables: storedMaxTables,
            dailyAiLimit: storedDailyAiLimit,
            effectiveMaxTables: effectiveMaxTables(store),
            effectiveDailyAiLimit: effectiveDailyAiLimit(
              store,
              PLAN_QUOTA_PRESETS[sub.effectivePlan].dailyAiLimit
            ),
            subscription: sub,
            contactPhone: store.contactPhone ?? null,
            address: store.address ?? null,
            socialUrl: store.socialUrl ?? null,
            storefrontPhotoPaths,
            storefrontPhotoUrls,
            storefrontPhotoPath: storefrontPhotoPaths[0] ?? null,
            storefrontPhotoUrl,
            storefrontPhotoCount: storefrontPhotoPaths.length,
            hasStorefrontPhoto: storefrontPhotoPaths.length > 0,
            adminNotes: store.adminNotes ?? null,
            statusReason: store.statusReason ?? null,
            reviewedBy: store.reviewedBy ?? null,
            reviewedAt: store.reviewedAt ?? null,
            subscriptionEndsAt: store.subscriptionEndsAt ?? null,
            createdAt: store.createdAt,
            updatedAt: store.updatedAt,
            ownerEmail,
            hasPromptPay: Boolean(store.promptPayNumber?.trim()),
            maskedPromptPay,
          },
          counts: {
            tableCount,
            menuCount,
            orderCount,
            billPaymentCount,
          },
          staff: staffRows.map((member) => ({
            id: member.id,
            name: member.name,
            email: member.email,
            role: member.role,
            accepted: Boolean(member.userId),
            createdAt: member.createdAt,
          })),
          sampleMenuItems,
          recentAuditLogs,
        },
      },
      { headers: PRIVATE_HEADERS }
    );
  } catch (error) {
    return apiError(error, ctx);
  }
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
    let notesUpdate: string | null | undefined;
    let quotaUpdate:
      | { plan: StorePlan; maxTables: number; dailyAiLimit: number; subscriptionEndsAt: Date | null | undefined }
      | undefined;

    if (action === "reject" || action === "suspend") {
      reason = parseRequiredReason(payload.reason);
    } else if (action === "update_notes") {
      notesUpdate = parseAdminNotes(payload.notes);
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
      } else if (action === "update_notes") {
        updateValues = {
          adminNotes: notesUpdate ?? null,
          updatedAt: now,
        };
        detailObj = {
          hasNotes: Boolean(notesUpdate),
          length: notesUpdate?.length ?? 0,
        };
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
      {
        success: true,
        data: {
          ...ownerStoreView(updated),
          adminNotes: updated.adminNotes ?? null,
        },
      },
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

export async function DELETE(req: Request, { params }: Params) {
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
    const reason = parseRequiredReason(payload.reason);
    if (typeof payload.confirmSlug !== "string" || !payload.confirmSlug) {
      throw new AccessError("กรุณาพิมพ์ลิงก์ร้านให้ตรงเพื่อยืนยันการลบถาวร", 400);
    }
    const confirmSlug = payload.confirmSlug;

    const deleted = await db.transaction(async (tx) => {
      const [existing] = await tx.select().from(stores).where(eq(stores.id, id)).for("update");
      if (!existing) throw new AccessError("ไม่พบร้านค้า", 404);

      if (!existing.slug || confirmSlug !== existing.slug) {
        throw new AccessError("กรุณาพิมพ์ลิงก์ร้านให้ตรงเพื่อยืนยันการลบถาวร", 400);
      }

      const [orderCount, billPaymentCount] = await Promise.all([
        tx.$count(orders, eq(orders.storeId, existing.id)),
        tx.$count(billPayments, eq(billPayments.storeId, existing.id)),
      ]);

      const previousStatus = effectiveStoreStatus(existing);
      if ((orderCount > 0 || billPaymentCount > 0) && previousStatus !== "suspended") {
        throw new AccessError(
          "ร้านนี้มีประวัติออเดอร์หรือการรับเงินแล้ว กรุณากดระงับร้านชั่วคราวก่อนจึงจะลบถาวรได้",
          409
        );
      }

      const [menuRows, tableRows, billingRows] = await Promise.all([
        tx
          .select({ imageUrl: menuItems.imageUrl })
          .from(menuItems)
          .where(eq(menuItems.storeId, existing.id)),
        tx
          .select({ id: tables.id })
          .from(tables)
          .where(eq(tables.storeId, existing.id)),
        tx
          .select({ slipPath: subscriptionRequests.slipPath })
          .from(subscriptionRequests)
          .where(eq(subscriptionRequests.storeId, existing.id)),
      ]);

      const ownerPrefix = `${existing.ownerId}/`;
      const logoPaths: string[] = [];
      const extractedLogo = extractStoragePath(existing.logoUrl, "restaurant-logos");
      if (extractedLogo?.startsWith(ownerPrefix)) {
        logoPaths.push(extractedLogo);
      }

      const menuPhotoPathSet = new Set<string>();
      for (const row of menuRows) {
        const extracted = extractStoragePath(row.imageUrl, "menu-photos");
        if (extracted?.startsWith(ownerPrefix)) {
          menuPhotoPathSet.add(extracted);
        }
      }
      const menuPhotoPaths = [...menuPhotoPathSet];

      const storefrontPathSet = new Set<string>();
      for (const filePath of resolveStorefrontPhotoPaths(existing)) {
        if (isValidPrivateStoragePath(filePath, existing.ownerId)) {
          storefrontPathSet.add(filePath);
        }
      }
      if (
        existing.storefrontPhotoPath &&
        isValidPrivateStoragePath(existing.storefrontPhotoPath, existing.ownerId)
      ) {
        storefrontPathSet.add(existing.storefrontPhotoPath);
      }
      const storefrontPaths = [...storefrontPathSet];

      const billingSlipPathSet = new Set<string>();
      for (const row of billingRows) {
        if (row.slipPath && isValidPrivateStoragePath(row.slipPath, existing.ownerId)) {
          billingSlipPathSet.add(row.slipPath);
        }
      }
      const billingSlipPaths = [...billingSlipPathSet];

      const auditDetail = {
        deletedStoreId: existing.id,
        name: existing.name,
        slug: existing.slug,
        previousStatus,
        orderCount,
        billPaymentCount,
        reason,
      };

      await tx.insert(platformAuditLogs).values({
        actorUserId: admin.user.id,
        actorEmail: admin.user.email ?? admin.user.id,
        action: "admin.delete_store",
        targetStoreId: null,
        detail: JSON.stringify(auditDetail),
      });

      const rateLimitIds: string[] = [
        `store:${existing.id}`,
        `write:categories:store:${existing.id}`,
        ...CATEGORY_WRITE_LIMITS.map((l) => `write:categories:store:${existing.id}:${l.windowMs}`),
        `write:staff:store:${existing.id}`,
        ...STAFF_WRITE_LIMITS.map((l) => `write:staff:store:${existing.id}:${l.windowMs}`),
        `write:billing:store:${existing.id}`,
        ...BILLING_WRITE_LIMITS.map((l) => `write:billing:store:${existing.id}:${l.windowMs}`),
      ];
      for (const table of tableRows) {
        rateLimitIds.push(
          `table:${table.id}`,
          `write:orders:table:${table.id}`,
          ...ORDER_LIMITS.map((l) => `write:orders:table:${table.id}:${l.windowMs}`)
        );
      }
      if (rateLimitIds.length > 0) {
        await tx.delete(chatRateLimits).where(inArray(chatRateLimits.id, rateLimitIds));
      }

      // Remove orders before deleting the store so orders.payment_id -> bill_payments.id
      // (ON DELETE NO ACTION) never blocks cascading deletion of bill_payments.
      if (orderCount > 0) {
        await tx.delete(orders).where(eq(orders.storeId, existing.id));
      }

      await tx.delete(stores).where(eq(stores.id, existing.id));

      return {
        deletedStoreId: existing.id,
        name: existing.name,
        slug: existing.slug,
        orderCount,
        billPaymentCount,
        logoPaths,
        menuPhotoPaths,
        storefrontPaths,
        billingSlipPaths,
        auditDetail,
      };
    });

    let storageRemovedCount = 0;
    let storageCleanupFailed = false;
    const bucketDeletions: Array<{ bucket: StorageBucket; paths: string[] }> = [
      { bucket: "restaurant-logos", paths: deleted.logoPaths },
      { bucket: "menu-photos", paths: deleted.menuPhotoPaths },
      { bucket: "store-verifications", paths: deleted.storefrontPaths },
      { bucket: "billing-slips", paths: deleted.billingSlipPaths },
    ];
    for (const { bucket, paths } of bucketDeletions) {
      if (paths.length === 0) continue;
      try {
        await removeStoragePaths(bucket, paths);
        storageRemovedCount += paths.length;
      } catch (error) {
        storageCleanupFailed = true;
        console.error("Admin store delete storage cleanup failed:", {
          bucket,
          count: paths.length,
          ...safeErrorMeta(error),
        });
      }
    }

    logAuditEvent("admin.delete_store", {
      requestId: ctx.requestId,
      storeId: deleted.deletedStoreId,
      actorId: admin.user.id,
      targetId: deleted.deletedStoreId,
      detail: {
        ...deleted.auditDetail,
        storageRemovedCount,
        storageCleanupFailed,
      },
    });

    return NextResponse.json(
      {
        success: true,
        data: {
          deletedStoreId: deleted.deletedStoreId,
          name: deleted.name,
          slug: deleted.slug,
          orderCount: deleted.orderCount,
          billPaymentCount: deleted.billPaymentCount,
          storageRemovedCount,
          storageCleanupFailed,
        },
      },
      { status: 200, headers: PRIVATE_HEADERS }
    );
  } catch (error) {
    return apiError(error, ctx);
  }
}
