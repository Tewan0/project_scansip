import { NextResponse } from "next/server";
import { and, eq, ne } from "drizzle-orm";
import { db } from "@/db";
import { stores, subscriptionRequests } from "@/db/schema";
import { AccessError } from "@/lib/access-error";
import { apiError, requireStoreAccess } from "@/lib/auth";
import { PRIVATE_HEADERS, UUID_RE } from "@/lib/http";
import { createRequestContext, logAuditEvent } from "@/lib/observability";
import { assertSameOrigin } from "@/lib/request-origin";
import { assertStoreAllowsOwnerDashboardWrite } from "@/lib/store-governance";
import { deletePrivateStorageFile } from "@/utils/supabase/storage";

type Params = { params: Promise<{ id: string }> };

export async function DELETE(req: Request, { params }: Params) {
  const ctx = createRequestContext(req, "/api/billing/[id]");
  try {
    assertSameOrigin(req);
    const { store, user } = await requireStoreAccess(["owner"]);
    assertStoreAllowsOwnerDashboardWrite(store);

    const { id } = await params;
    if (!UUID_RE.test(id)) {
      throw new AccessError("รหัสคำขอไม่ถูกต้อง", 400);
    }

    const { updated, oldSlipPath, canDeleteSlip } = await db.transaction(async (tx) => {
      // Unified lock order across all billing transactions: stores -> subscription_requests.
      const [lockedStore] = await tx
        .select()
        .from(stores)
        .where(eq(stores.id, store.id))
        .for("share");
      if (!lockedStore) {
        throw new AccessError("ไม่พบร้านค้า", 404);
      }
      assertStoreAllowsOwnerDashboardWrite(lockedStore);

      const [existing] = await tx
        .select()
        .from(subscriptionRequests)
        .where(
          and(
            eq(subscriptionRequests.id, id),
            eq(subscriptionRequests.storeId, lockedStore.id)
          )
        )
        .for("update");
      if (!existing) {
        throw new AccessError("ไม่พบคำขออัปเกรด", 404);
      }
      if (existing.status !== "pending") {
        throw new AccessError("ยกเลิกได้เฉพาะคำขอที่ยังรอตรวจสอบเท่านั้น", 409);
      }

      const [saved] = await tx
        .update(subscriptionRequests)
        .set({
          status: "cancelled",
          slipPath: null,
          updatedAt: new Date(),
        })
        .where(eq(subscriptionRequests.id, existing.id))
        .returning();

      let safeToDelete = false;
      if (existing.slipPath) {
        const otherRefs = await tx
          .select({ id: subscriptionRequests.id })
          .from(subscriptionRequests)
          .where(
            and(
              eq(subscriptionRequests.slipPath, existing.slipPath),
              ne(subscriptionRequests.id, existing.id)
            )
          )
          .limit(1);
        safeToDelete = otherRefs.length === 0;
      }

      return {
        updated: saved,
        oldSlipPath: existing.slipPath,
        canDeleteSlip: safeToDelete,
      };
    });

    if (oldSlipPath && canDeleteSlip) {
      await deletePrivateStorageFile(oldSlipPath, "billing-slips", user.id);
    }

    logAuditEvent("billing.request_cancelled", {
      requestId: ctx.requestId,
      storeId: store.id,
      actorId: user.id,
      targetId: updated.id,
      detail: {
        requestedPlan: updated.requestedPlan,
        months: updated.months,
        amountCents: updated.amountCents,
      },
    });

    return NextResponse.json(
      {
        success: true,
        data: {
          id: updated.id,
          storeId: updated.storeId,
          requestedPlan: updated.requestedPlan,
          months: updated.months,
          amountCents: updated.amountCents,
          provider: updated.provider,
          providerRef: updated.providerRef ?? null,
          slipPath: updated.slipPath ?? null,
          slipUrl: null,
          transferRef: updated.transferRef ?? null,
          transferredAt: updated.transferredAt ?? null,
          note: updated.note ?? null,
          status: updated.status,
          reviewedAt: updated.reviewedAt ?? null,
          reviewNote: updated.reviewNote ?? null,
          appliedStartsAt: updated.appliedStartsAt ?? null,
          appliedEndsAt: updated.appliedEndsAt ?? null,
          createdAt: updated.createdAt,
          updatedAt: updated.updatedAt,
        },
      },
      { headers: PRIVATE_HEADERS }
    );
  } catch (error) {
    return apiError(error, ctx);
  }
}
