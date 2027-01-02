import { NextResponse } from "next/server";
import { and, asc, count, desc, eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import { staff, stores, subscriptionRequests } from "@/db/schema";
import { AccessError } from "@/lib/access-error";
import { apiError } from "@/lib/auth";
import { PRIVATE_HEADERS } from "@/lib/http";
import { createRequestContext } from "@/lib/observability";
import {
  PLAN_QUOTA_PRESETS,
  computeSubscriptionState,
  type SubscriptionRequestStatus,
} from "@/lib/plans";
import { requirePlatformAdmin } from "@/lib/platform-admin";
import { effectiveStoreStatus } from "@/lib/store-governance";
import { createSignedStorageUrl } from "@/utils/supabase/storage";

const VALID_STATUS_FILTERS = new Set<string>([
  "all",
  "pending",
  "approved",
  "rejected",
  "cancelled",
]);
const MAX_ADMIN_BILLING_REQUESTS = 100;

export async function GET(req: Request) {
  const ctx = createRequestContext(req, "/api/admin/billing");
  try {
    await requirePlatformAdmin();
    const { searchParams } = new URL(req.url);
    const rawStatus = searchParams.get("status")?.trim() || "pending";
    if (!VALID_STATUS_FILTERS.has(rawStatus)) {
      throw new AccessError("สถานะตัวกรองคำขอไม่ถูกต้อง", 400);
    }
    const statusFilter = rawStatus as "all" | SubscriptionRequestStatus;

    const [statusRows, requestRows] = await Promise.all([
      db
        .select({
          status: subscriptionRequests.status,
          count: count(),
        })
        .from(subscriptionRequests)
        .groupBy(subscriptionRequests.status),
      statusFilter === "all"
        ? db
            .select()
            .from(subscriptionRequests)
            .orderBy(desc(subscriptionRequests.createdAt))
            .limit(MAX_ADMIN_BILLING_REQUESTS)
        : db
            .select()
            .from(subscriptionRequests)
            .where(eq(subscriptionRequests.status, statusFilter))
            .orderBy(
              statusFilter === "pending"
                ? asc(subscriptionRequests.createdAt)
                : desc(subscriptionRequests.createdAt)
            )
            .limit(MAX_ADMIN_BILLING_REQUESTS),
    ]);

    const counts: Record<"all" | SubscriptionRequestStatus, number> = {
      all: 0,
      pending: 0,
      approved: 0,
      rejected: 0,
      cancelled: 0,
    };
    for (const row of statusRows) {
      const key = row.status as SubscriptionRequestStatus;
      if (key in counts) {
        const n = Number(row.count) || 0;
        counts[key] += n;
        counts.all += n;
      }
    }

    const storeIds = [...new Set(requestRows.map((row) => row.storeId))];
    const storeById = new Map<string, typeof stores.$inferSelect>();
    const ownerEmailByStore = new Map<string, string>();

    if (storeIds.length > 0) {
      const [storeRows, ownerRows] = await Promise.all([
        db.select().from(stores).where(inArray(stores.id, storeIds)),
        db
          .select({ storeId: staff.storeId, email: staff.email })
          .from(staff)
          .where(and(inArray(staff.storeId, storeIds), eq(staff.role, "owner"))),
      ]);
      for (const s of storeRows) storeById.set(s.id, s);
      for (const o of ownerRows) {
        if (!ownerEmailByStore.has(o.storeId)) {
          ownerEmailByStore.set(o.storeId, o.email);
        }
      }
    }

    const now = new Date();
    const data = await Promise.all(
      requestRows.map(async (row) => {
        const st = storeById.get(row.storeId);
        const slipUrl = row.slipPath
          ? await createSignedStorageUrl("billing-slips", row.slipPath, 300)
          : null;
        const sub = st ? computeSubscriptionState(st, now) : null;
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
          reviewedBy: row.reviewedBy ?? null,
          reviewedAt: row.reviewedAt ?? null,
          reviewNote: row.reviewNote ?? null,
          appliedStartsAt: row.appliedStartsAt ?? null,
          appliedEndsAt: row.appliedEndsAt ?? null,
          createdAt: row.createdAt,
          updatedAt: row.updatedAt,
          store: st && sub
            ? {
                id: st.id,
                name: st.name,
                slug: st.slug,
                status: effectiveStoreStatus(st),
                plan: st.plan ?? "free",
                effectivePlan: sub.effectivePlan,
                maxTables:
                  typeof st.maxTables === "number" && Number.isInteger(st.maxTables)
                    ? Math.min(50, Math.max(1, st.maxTables))
                    : PLAN_QUOTA_PRESETS.free.maxTables,
                dailyAiLimit:
                  typeof st.dailyAiLimit === "number" && Number.isInteger(st.dailyAiLimit)
                    ? Math.min(100000, Math.max(0, st.dailyAiLimit))
                    : PLAN_QUOTA_PRESETS.free.dailyAiLimit,
                subscriptionEndsAt: st.subscriptionEndsAt ?? null,
                subscription: sub,
                ownerEmail: ownerEmailByStore.get(st.id) ?? null,
              }
            : null,
        };
      })
    );

    return NextResponse.json({ success: true, data, counts }, { headers: PRIVATE_HEADERS });
  } catch (error) {
    return apiError(error, ctx);
  }
}
