import { NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { categories, menuItems } from "@/db/schema";
import { requireStoreAccess, AccessError } from "@/lib/auth";
import { createRequestContext, logAuditEvent } from "@/lib/observability";
import { PRIVATE_HEADERS, UUID_RE } from "@/lib/http";
import { validateName } from "@/lib/menu-validation";
import { assertSameOrigin } from "@/lib/request-origin";
import { readLimitedJson, CATEGORY_BODY_BYTES } from "@/lib/request-body";
import { assertStoreAllowsOwnerDashboardWrite } from "@/lib/store-governance";
import { consumeWriteQuota, CATEGORY_WRITE_LIMITS, writeErrorResponse } from "@/lib/write-rate-limit";

type Params = { params: Promise<{ id: string }> };

const MIN_SORT_ORDER = -1000;
const MAX_SORT_ORDER = 10000;

export async function PATCH(req: Request, { params }: Params) {
  const ctx = createRequestContext(req, "/api/categories/[id]");
  try {
    assertSameOrigin(req);
    const { store, user } = await requireStoreAccess(["owner"]);
    assertStoreAllowsOwnerDashboardWrite(store);
    const { id } = await params;
    if (!UUID_RE.test(id)) throw new AccessError("รหัสหมวดหมู่ไม่ถูกต้อง", 400);
    const body = await readLimitedJson(req, CATEGORY_BODY_BYTES);
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      throw new AccessError("ข้อมูลคำขอไม่ถูกต้อง", 400);
    }

    const values: Partial<typeof categories.$inferInsert> = {};
    if ("name" in body && body.name !== undefined) {
      values.name = validateName(body.name);
    }
    if ("sortOrder" in body && body.sortOrder !== undefined) {
      if (
        typeof body.sortOrder !== "number" ||
        !Number.isInteger(body.sortOrder) ||
        body.sortOrder < MIN_SORT_ORDER ||
        body.sortOrder > MAX_SORT_ORDER
      ) {
        throw new AccessError("ลำดับหมวดหมู่ต้องเป็นจำนวนเต็มระหว่าง -1000 ถึง 10000", 400);
      }
      values.sortOrder = body.sortOrder;
    }
    if (values.name === undefined && values.sortOrder === undefined) {
      throw new AccessError("กรุณาระบุชื่อหมวดหมู่หรือลำดับที่ต้องการแก้ไข", 400);
    }

    const data = await db.transaction(async (tx) => {
      await consumeWriteQuota(tx, "categories:store:" + store.id, CATEGORY_WRITE_LIMITS);
      const [updated] = await tx
        .update(categories)
        .set(values)
        .where(and(eq(categories.id, id), eq(categories.storeId, store.id)))
        .returning();
      if (!updated) throw new AccessError("ไม่พบหมวดหมู่ในร้านนี้", 404);
      return updated;
    });

    logAuditEvent("category.updated", {
      requestId: ctx.requestId,
      storeId: store.id,
      actorId: user.id,
      targetId: data.id,
      detail: {
        nameChanged: values.name !== undefined,
        sortOrder: values.sortOrder,
      },
    });
    return NextResponse.json({ success: true, data }, { headers: PRIVATE_HEADERS });
  } catch (error) {
    return writeErrorResponse(error, ctx);
  }
}

export async function DELETE(req: Request, { params }: Params) {
  const ctx = createRequestContext(req, "/api/categories/[id]");
  try {
    assertSameOrigin(req);
    const { store, user } = await requireStoreAccess(["owner"]);
    assertStoreAllowsOwnerDashboardWrite(store);
    const { id } = await params;
    if (!UUID_RE.test(id)) throw new AccessError("รหัสหมวดหมู่ไม่ถูกต้อง", 400);

    const deleted = await db.transaction(async (tx) => {
      await consumeWriteQuota(tx, "categories:store:" + store.id, CATEGORY_WRITE_LIMITS);
      const [existing] = await tx
        .select()
        .from(categories)
        .where(and(eq(categories.id, id), eq(categories.storeId, store.id)))
        .for("update");
      if (!existing) throw new AccessError("ไม่พบหมวดหมู่ในร้านนี้", 404);
      await tx
        .update(menuItems)
        .set({ categoryId: null, updatedAt: new Date() })
        .where(and(eq(menuItems.storeId, store.id), eq(menuItems.categoryId, id)));
      await tx
        .delete(categories)
        .where(and(eq(categories.id, id), eq(categories.storeId, store.id)));
      return existing;
    });

    logAuditEvent("category.deleted", {
      requestId: ctx.requestId,
      storeId: store.id,
      actorId: user.id,
      targetId: deleted.id,
    });
    return NextResponse.json({ success: true, data: { id: deleted.id } }, { headers: PRIVATE_HEADERS });
  } catch (error) {
    return writeErrorResponse(error, ctx);
  }
}
