import { NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { serviceRequests } from "@/db/schema";
import { requireStoreAccess, AccessError, apiError } from "@/lib/auth";
import { createRequestContext } from "@/lib/observability";
import { PRIVATE_HEADERS, UUID_RE } from "@/lib/http";
import { assertSameOrigin } from "@/lib/request-origin";
import { readLimitedJson, SERVICE_REQUEST_BODY_BYTES } from "@/lib/request-body";
import { assertStoreAllowsOperations } from "@/lib/store-governance";

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const ctx = createRequestContext(req, "/api/service-requests/[id]");
  try {
    assertSameOrigin(req);
    const { store } = await requireStoreAccess(["owner", "cashier"]);
    assertStoreAllowsOperations(store);
    const { id } = await params;
    const body = await readLimitedJson(req, SERVICE_REQUEST_BODY_BYTES);
    if (!UUID_RE.test(id) || body?.status !== "resolved") throw new AccessError("ข้อมูลคำขอไม่ถูกต้อง", 400);
    const [updated] = await db.update(serviceRequests).set({ status: "resolved", resolvedAt: new Date() })
      .where(and(eq(serviceRequests.id, id), eq(serviceRequests.storeId, store.id), eq(serviceRequests.status, "pending"))).returning({ id: serviceRequests.id });
    if (!updated) throw new AccessError("คำขอนี้ถูกดำเนินการแล้วหรือไม่พบในร้านนี้ กรุณาอัปเดตข้อมูล", 409);
    return NextResponse.json({ success: true, data: updated }, { headers: PRIVATE_HEADERS });
  } catch (error) { return apiError(error, ctx); }
}
