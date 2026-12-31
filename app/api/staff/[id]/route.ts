import { NextResponse } from "next/server";
import { db } from "@/db";
import { staff } from "@/db/schema";
import { and, eq, ne, isNull, or } from "drizzle-orm";
import { requireStoreAccess, apiError, AccessError } from "@/lib/auth";
import { createRequestContext, logAuditEvent } from "@/lib/observability";
import { PRIVATE_HEADERS } from "@/lib/http";
import { assertSameOrigin } from "@/lib/request-origin";
import { readLimitedJson, STAFF_BODY_BYTES } from "@/lib/request-body";
import { assertStoreAllowsOwnerDashboardWrite } from "@/lib/store-governance";
type Params = { params: Promise<{ id: string }> };

export async function DELETE(req: Request, { params }: Params) {
  const ctx = createRequestContext(req, "/api/staff/[id]");
  try {
    assertSameOrigin(req);
    const { store, user } = await requireStoreAccess(["owner"]);
    assertStoreAllowsOwnerDashboardWrite(store);
    const { id } = await params;
    const [deleted] = await db.delete(staff).where(and(
      eq(staff.id, id), eq(staff.storeId, store.id), ne(staff.role, "owner"),
      or(isNull(staff.userId), ne(staff.userId, store.ownerId)),
    )).returning();
    if (!deleted) throw new AccessError("ไม่พบพนักงาน หรือบัญชีนี้เป็นเจ้าของร้าน", 404);
    logAuditEvent("staff.removed", { requestId: ctx.requestId, storeId: store.id, actorId: user.id, targetId: deleted.id });
    return NextResponse.json({ success: true }, { headers: PRIVATE_HEADERS });
  } catch (error) { return apiError(error, ctx); }
}
export async function PATCH(req: Request, { params }: Params) {
  const ctx = createRequestContext(req, "/api/staff/[id]");
  try {
    assertSameOrigin(req);
    const { store, user } = await requireStoreAccess(["owner"]);
    assertStoreAllowsOwnerDashboardWrite(store);
    const { id } = await params;
    const body = await readLimitedJson(req, STAFF_BODY_BYTES);
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new AccessError("ข้อมูลคำขอไม่ถูกต้อง", 400);
    if (!["cashier", "kitchen"].includes(body.role)) throw new AccessError("เลือกบทบาทหน้าร้านหรือครัวเท่านั้น", 400);
    const [updated] = await db.update(staff).set({ role: body.role }).where(and(
      eq(staff.id, id), eq(staff.storeId, store.id), ne(staff.role, "owner"),
      or(isNull(staff.userId), ne(staff.userId, store.ownerId)),
    )).returning();
    if (!updated) throw new AccessError("ไม่พบพนักงาน หรือบัญชีนี้เป็นเจ้าของร้าน", 404);
    logAuditEvent("staff.role_updated", { requestId: ctx.requestId, storeId: store.id, actorId: user.id, targetId: updated.id, detail: { role: updated.role } });
    return NextResponse.json({
      success: true,
      data: {
        id: updated.id,
        storeId: updated.storeId,
        name: updated.name,
        email: updated.email,
        role: updated.role,
        accepted: Boolean(updated.userId),
        createdAt: updated.createdAt,
      },
    }, { headers: PRIVATE_HEADERS });
  } catch (error) { return apiError(error, ctx); }
}
