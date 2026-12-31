import { NextResponse } from "next/server";
import { db } from "@/db";
import { tables } from "@/db/schema";
import { eq, and } from "drizzle-orm";
import { getStoreBySlugOrId } from "@/utils/store";
import { customerQrProblem, customerQrExpiresAt, QR_PROBLEM_MESSAGES } from "@/lib/customer-qr";
import { MAX_LEGACY_TABLE_NUMBER } from "@/lib/table-settings";
import { AccessError, safeErrorMeta } from "@/lib/auth";
import { assertStoreAllowsCustomerAccess, effectiveStoreStatus } from "@/lib/store-governance";
import { createRequestContext, logStructured } from "@/lib/observability";

const headers = { "Cache-Control": "private, no-store" };
export async function GET(req: Request) {
  const ctx = createRequestContext(req, "/api/tables/validate");
  try {
    const { searchParams } = new URL(req.url);
    const storeSlug = searchParams.get("store");
    const authToken = req.headers.get("authorization")?.match(/^Bearer\s+(.+)$/i)?.[1]?.trim() ?? null;
    const token = authToken || searchParams.get("token");
    const tableNumber = Number(searchParams.get("table"));
    if (!storeSlug || storeSlug.length > 200 || !token || token.length > 200 || !Number.isInteger(tableNumber) || tableNumber < 1 || tableNumber > MAX_LEGACY_TABLE_NUMBER) {
      return NextResponse.json({ success: false, valid: false, error: "กรุณาสแกน QR Code ประจำโต๊ะ" }, { status: 400, headers });
    }
    const store = await getStoreBySlugOrId(storeSlug);
    if (!store) return NextResponse.json({ success: false, valid: false, error: "ไม่พบร้านค้า" }, { status: 404, headers });
    if (effectiveStoreStatus(store) !== "active") {
      try {
        assertStoreAllowsCustomerAccess(store);
      } catch (err) {
        const message = err instanceof AccessError ? err.message : "ร้านนี้ยังไม่เปิดให้บริการ";
        return NextResponse.json(
          { success: false, valid: false, reason: "store_inactive", error: message },
          { status: 403, headers }
        );
      }
    }
    const [table] = await db.select().from(tables)
      .where(and(eq(tables.storeId, store.id), eq(tables.tableNumber, tableNumber))).limit(1);
    const problem = customerQrProblem(table, token);
    if (problem) return NextResponse.json({ success: true, valid: false, reason: problem, message: QR_PROBLEM_MESSAGES[problem] }, { headers });
    return NextResponse.json({ success: true, valid: true, table: {
      id: table.id, tableNumber: table.tableNumber, sessionStartedAt: table.sessionStartedAt,
      qrExpiresAt: new Date(customerQrExpiresAt(table)!).toISOString(),
    } }, { headers });
  } catch (error) {
    logStructured("error", "api.request_failed", {
      requestId: ctx.requestId,
      route: ctx.route,
      method: ctx.method,
      status: 500,
      elapsedMs: Math.max(0, Date.now() - ctx.startedAt),
      ...safeErrorMeta(error),
    });
    return NextResponse.json({ success: false, valid: false, error: "ตรวจสอบ QR ไม่สำเร็จ กรุณาลองใหม่" }, { status: 500, headers: { ...headers, "X-Request-Id": ctx.requestId } });
  }
}
