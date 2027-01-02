import { NextResponse } from "next/server";
import { and, count, desc, eq, ilike, inArray, or, type SQL } from "drizzle-orm";
import { db } from "@/db";
import { billPayments, menuItems, orders, staff, stores, tables } from "@/db/schema";
import { AccessError } from "@/lib/access-error";
import { apiError } from "@/lib/auth";
import { PRIVATE_HEADERS } from "@/lib/http";
import { createRequestContext } from "@/lib/observability";
import { requirePlatformAdmin } from "@/lib/platform-admin";
import {
  PLAN_QUOTA_PRESETS,
  computeSubscriptionState,
  effectiveDailyAiLimit,
  effectiveMaxTables,
  effectiveStoreStatus,
  type StoreStatus,
} from "@/lib/store-governance";
import { resolveStorefrontPhotoPaths } from "@/utils/supabase/storage";

const VALID_STATUS_FILTERS = new Set(["all", "pending_review", "active", "suspended", "rejected"]);
const MAX_ADMIN_STORES = 200;

function escapeLikePattern(value: string) {
  return value.replace(/[\\%_]/g, "\\$&");
}

export async function GET(req: Request) {
  const ctx = createRequestContext(req, "/api/admin/stores");
  try {
    await requirePlatformAdmin();
    const { searchParams } = new URL(req.url);
    const rawStatus = searchParams.get("status")?.trim() || "all";
    if (!VALID_STATUS_FILTERS.has(rawStatus)) {
      throw new AccessError("สถานะตัวกรองไม่ถูกต้อง", 400);
    }
    const statusFilter = rawStatus as "all" | StoreStatus;
    const rawQuery = searchParams.get("q")?.trim() ?? "";
    if (rawQuery.length > 200) {
      throw new AccessError("คำค้นหายาวเกินไป", 400);
    }

    const conditions: SQL[] = [];
    if (statusFilter !== "all") {
      conditions.push(eq(stores.status, statusFilter));
    }
    if (rawQuery) {
      const pattern = `%${escapeLikePattern(rawQuery)}%`;
      const searchExpr = or(
        ilike(stores.name, pattern),
        ilike(stores.slug, pattern),
        ilike(stores.contactPhone, pattern)
      );
      if (searchExpr) conditions.push(searchExpr);
    }
    const whereClause = conditions.length === 1 ? conditions[0] : conditions.length > 1 ? and(...conditions) : undefined;

    const [statusRows, storeRows] = await Promise.all([
      db.select({ status: stores.status, count: count() }).from(stores).groupBy(stores.status),
      whereClause
        ? db.select().from(stores).where(whereClause).orderBy(desc(stores.createdAt)).limit(MAX_ADMIN_STORES)
        : db.select().from(stores).orderBy(desc(stores.createdAt)).limit(MAX_ADMIN_STORES),
    ]);

    const counts: Record<"all" | StoreStatus, number> = {
      all: 0,
      pending_review: 0,
      active: 0,
      suspended: 0,
      rejected: 0,
    };
    for (const row of statusRows) {
      const key = effectiveStoreStatus({ status: row.status });
      const n = Number(row.count) || 0;
      counts[key] += n;
      counts.all += n;
    }

    const storeIds = storeRows.map((store) => store.id);
    const ownerEmailByStore = new Map<string, string>();
    const tableCountByStore = new Map<string, number>();
    const menuCountByStore = new Map<string, number>();
    const orderCountByStore = new Map<string, number>();
    const billPaymentCountByStore = new Map<string, number>();

    if (storeIds.length > 0) {
      const [ownerRows, tableCounts, menuCounts, orderCounts, billPaymentCounts] = await Promise.all([
        db
          .select({ storeId: staff.storeId, email: staff.email })
          .from(staff)
          .where(and(inArray(staff.storeId, storeIds), eq(staff.role, "owner"))),
        db
          .select({ storeId: tables.storeId, count: count() })
          .from(tables)
          .where(inArray(tables.storeId, storeIds))
          .groupBy(tables.storeId),
        db
          .select({ storeId: menuItems.storeId, count: count() })
          .from(menuItems)
          .where(inArray(menuItems.storeId, storeIds))
          .groupBy(menuItems.storeId),
        db
          .select({ storeId: orders.storeId, count: count() })
          .from(orders)
          .where(inArray(orders.storeId, storeIds))
          .groupBy(orders.storeId),
        db
          .select({ storeId: billPayments.storeId, count: count() })
          .from(billPayments)
          .where(inArray(billPayments.storeId, storeIds))
          .groupBy(billPayments.storeId),
      ]);

      for (const row of ownerRows) {
        if (!ownerEmailByStore.has(row.storeId)) ownerEmailByStore.set(row.storeId, row.email);
      }
      for (const row of tableCounts) tableCountByStore.set(row.storeId, Number(row.count) || 0);
      for (const row of menuCounts) menuCountByStore.set(row.storeId, Number(row.count) || 0);
      for (const row of orderCounts) orderCountByStore.set(row.storeId, Number(row.count) || 0);
      for (const row of billPaymentCounts) billPaymentCountByStore.set(row.storeId, Number(row.count) || 0);
    }

    const data = storeRows.map((store) => {
      const storefrontPhotoCount = resolveStorefrontPhotoPaths(store).length;
      const sub = computeSubscriptionState(store);
      const storedMaxTables =
        typeof store.maxTables === "number" && Number.isInteger(store.maxTables)
          ? Math.min(50, Math.max(1, store.maxTables))
          : PLAN_QUOTA_PRESETS.free.maxTables;
      const storedDailyAiLimit =
        typeof store.dailyAiLimit === "number" && Number.isInteger(store.dailyAiLimit)
          ? Math.min(100000, Math.max(0, store.dailyAiLimit))
          : PLAN_QUOTA_PRESETS.free.dailyAiLimit;
      return {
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
        storefrontPhotoCount,
        hasStorefrontPhoto: storefrontPhotoCount > 0,
        hasAdminNotes: Boolean(store.adminNotes?.trim()),
        statusReason: store.statusReason ?? null,
        reviewedBy: store.reviewedBy ?? null,
        reviewedAt: store.reviewedAt ?? null,
        subscriptionEndsAt: store.subscriptionEndsAt ?? null,
        createdAt: store.createdAt,
        updatedAt: store.updatedAt,
        ownerEmail: ownerEmailByStore.get(store.id) ?? null,
        tableCount: tableCountByStore.get(store.id) ?? 0,
        menuCount: menuCountByStore.get(store.id) ?? 0,
        orderCount: orderCountByStore.get(store.id) ?? 0,
        billPaymentCount: billPaymentCountByStore.get(store.id) ?? 0,
      };
    });

    return NextResponse.json({ success: true, data, counts }, { headers: PRIVATE_HEADERS });
  } catch (error) {
    return apiError(error, ctx);
  }
}
