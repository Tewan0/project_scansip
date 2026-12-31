import { NextResponse } from "next/server";
import { desc, inArray } from "drizzle-orm";
import { db } from "@/db";
import { platformAuditLogs, stores } from "@/db/schema";
import { apiError } from "@/lib/auth";
import { PRIVATE_HEADERS } from "@/lib/http";
import { createRequestContext } from "@/lib/observability";
import { requirePlatformAdmin } from "@/lib/platform-admin";

const MAX_AUDIT_LOGS = 50;

export async function GET(req: Request) {
  const ctx = createRequestContext(req, "/api/admin/audit-logs");
  try {
    await requirePlatformAdmin();
    const logs = await db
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
      .orderBy(desc(platformAuditLogs.createdAt))
      .limit(MAX_AUDIT_LOGS);

    const storeIds = [
      ...new Set(
        logs
          .map((row) => row.targetStoreId)
          .filter((value): value is string => typeof value === "string" && value.length > 0)
      ),
    ];
    const storeRows =
      storeIds.length > 0
        ? await db
            .select({ id: stores.id, name: stores.name, slug: stores.slug })
            .from(stores)
            .where(inArray(stores.id, storeIds))
        : [];
    const storeById = new Map(storeRows.map((store) => [store.id, store]));

    const data = logs.map((row) => ({
      ...row,
      targetStoreName: row.targetStoreId ? storeById.get(row.targetStoreId)?.name ?? null : null,
      targetStoreSlug: row.targetStoreId ? storeById.get(row.targetStoreId)?.slug ?? null : null,
    }));

    return NextResponse.json({ success: true, data }, { headers: PRIVATE_HEADERS });
  } catch (error) {
    return apiError(error, ctx);
  }
}
