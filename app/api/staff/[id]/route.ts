import { NextResponse } from "next/server";
import { db } from "@/db";
import { staff } from "@/db/schema";
import { and, eq, ne, isNull, or } from "drizzle-orm";
import { requireStoreAccess, apiError, AccessError } from "@/lib/auth";
import { assertSameOrigin } from "@/lib/request-origin";
import { readLimitedJson, STAFF_BODY_BYTES } from "@/lib/request-body";
type Params = { params: Promise<{ id: string }> };

const PRIVATE_HEADERS = { "Cache-Control": "private, no-store" };

export async function DELETE(req: Request, { params }: Params) {
  try {
    assertSameOrigin(req);
    const { store } = await requireStoreAccess(["owner"]);
    const { id } = await params;
    const [deleted] = await db.delete(staff).where(and(
      eq(staff.id, id), eq(staff.storeId, store.id), ne(staff.role, "owner"),
      or(isNull(staff.userId), ne(staff.userId, store.ownerId)),
    )).returning();
    if (!deleted) throw new AccessError("ไม่พบพนักงาน หรือบัญชีนี้เป็นเจ้าของร้าน", 404);
    return NextResponse.json({ success: true }, { headers: PRIVATE_HEADERS });
  } catch (error) { return apiError(error); }
}
export async function PATCH(req: Request, { params }: Params) {
  try {
    assertSameOrigin(req);
    const { store } = await requireStoreAccess(["owner"]);
    const { id } = await params;
    const body = await readLimitedJson(req, STAFF_BODY_BYTES);
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new AccessError("ข้อมูลคำขอไม่ถูกต้อง", 400);
    if (!["cashier", "kitchen"].includes(body.role)) throw new AccessError("เลือกบทบาทหน้าร้านหรือครัวเท่านั้น", 400);
    const [updated] = await db.update(staff).set({ role: body.role }).where(and(
      eq(staff.id, id), eq(staff.storeId, store.id), ne(staff.role, "owner"),
      or(isNull(staff.userId), ne(staff.userId, store.ownerId)),
    )).returning();
    if (!updated) throw new AccessError("ไม่พบพนักงาน หรือบัญชีนี้เป็นเจ้าของร้าน", 404);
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
  } catch (error) { return apiError(error); }
}
