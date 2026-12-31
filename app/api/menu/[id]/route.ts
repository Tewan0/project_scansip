import { NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { menuItems } from "@/db/schema";
import { AccessError } from "@/lib/access-error";
import { requireStoreAccess, apiError } from "@/lib/auth";
import { createRequestContext } from "@/lib/observability";
import { PRIVATE_HEADERS } from "@/lib/http";
import { assertSameOrigin } from "@/lib/request-origin";
import { readLimitedJson, MENU_BODY_BYTES } from "@/lib/request-body";
import { deleteMenuItemForStore, patchMenuItemForStore } from "@/lib/services/menu";
import { assertStoreAllowsOwnerDashboardWrite } from "@/lib/store-governance";

type Params = { params: Promise<{ id: string }> };

export async function GET(req: Request, { params }: Params) {
  const ctx = createRequestContext(req, "/api/menu/[id]");
  try {
    const { store } = await requireStoreAccess(["owner"]);
    const { id } = await params;
    const item = await db.query.menuItems.findFirst({
      where: and(eq(menuItems.id, id), eq(menuItems.storeId, store.id)),
      with: { category: true },
    });
    if (!item) throw new AccessError("ไม่พบเมนูในร้านนี้", 404);
    return NextResponse.json({ success: true, data: item }, { headers: PRIVATE_HEADERS });
  } catch (error) {
    return apiError(error, ctx);
  }
}

export async function PATCH(req: Request, { params }: Params) {
  const ctx = createRequestContext(req, "/api/menu/[id]");
  try {
    assertSameOrigin(req);
    const { store, user } = await requireStoreAccess(["owner"]);
    assertStoreAllowsOwnerDashboardWrite(store);
    const { id } = await params;
    const body = await readLimitedJson(req, MENU_BODY_BYTES);
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      throw new AccessError("ข้อมูลคำขอไม่ถูกต้อง", 400);
    }
    const updated = await patchMenuItemForStore(store.id, user.id, id, body);
    revalidatePath("/dashboard/menu");
    return NextResponse.json({ success: true, data: updated }, { headers: PRIVATE_HEADERS });
  } catch (error) {
    return apiError(error, ctx);
  }
}

export async function DELETE(req: Request, { params }: Params) {
  const ctx = createRequestContext(req, "/api/menu/[id]");
  try {
    assertSameOrigin(req);
    const { store, user } = await requireStoreAccess(["owner"]);
    assertStoreAllowsOwnerDashboardWrite(store);
    await deleteMenuItemForStore(store.id, user.id, (await params).id);
    revalidatePath("/dashboard/menu");
    return NextResponse.json({ success: true }, { headers: PRIVATE_HEADERS });
  } catch (error) {
    return apiError(error, ctx);
  }
}
