import { NextResponse } from "next/server";
import { db } from "@/db";
import { orders, stores, tables, serviceRequests } from "@/db/schema";
import { and, asc, eq, gt, inArray, isNull, ne, or } from "drizzle-orm";
import { needsServing } from "@/lib/payments";
import { bahtToCents } from "@/lib/money";
import { PRIVATE_HEADERS } from "@/lib/http";
import { requireStoreAccess, apiError } from "@/lib/auth";
import { createRequestContext, logAuditEvent, type ApiLogContext } from "@/lib/observability";
import { isValidOperationalTableNumber, MIN_TABLE_COUNT } from "@/lib/table-settings";
import {
  assertStoreAllowsOperations,
  assertStoreAllowsOwnerDashboardWrite,
  assertTableWithinPlanQuota,
  effectiveMaxTables,
  effectiveStoreStatus,
  resolveEffectivePlan,
} from "@/lib/store-governance";
import { randomBytes } from "node:crypto";
import { CUSTOMER_QR_LIFETIME_MS, customerQrToken } from "@/lib/customer-qr";
import { assertSameOrigin } from "@/lib/request-origin";
import { readLimitedJson, TABLE_BODY_BYTES } from "@/lib/request-body";

class TableError extends Error {
  constructor(message: string, public status: number) { super(message); }
}

function assertUniqueTables(data: { tableNumber: number }[]) {
  const seen = new Set<number>();
  for (const table of data) {
    if (seen.has(table.tableNumber)) {
      throw new TableError(`พบข้อมูลโต๊ะ ${table.tableNumber} ซ้ำ กรุณาให้ผู้ดูแลแก้ข้อมูลก่อนเปิดหรือปิดโต๊ะ`, 409);
    }
    seen.add(table.tableNumber);
  }
}

async function getTableAccess() {
  const { store, role, user } = await requireStoreAccess(["owner", "cashier"]);
  return { store, user, canManageTables: role === "owner" };
}

function errorResponse(error: unknown, ctx?: Partial<ApiLogContext>) {
  if (error instanceof TableError) {
    const headers = ctx?.requestId ? { ...PRIVATE_HEADERS, "X-Request-Id": ctx.requestId } : PRIVATE_HEADERS;
    return NextResponse.json({ success: false, error: error.message }, { status: error.status, headers });
  }
  return apiError(error, ctx);
}

export async function GET(req: Request) {
  const ctx = createRequestContext(req, "/api/tables");
  try {
    const { store, canManageTables } = await getTableAccess();
    const data = await db.select().from(tables)
      .where(eq(tables.storeId, store.id)).orderBy(asc(tables.tableNumber));
    assertUniqueTables(data);
    return NextResponse.json({
      success: true, data, canManageTables,
      store: {
        id: store.id,
        name: store.name,
        slug: store.slug,
        address: store.address ?? null,
        contactPhone: store.contactPhone ?? null,
        status: effectiveStoreStatus(store),
        effectivePlan: resolveEffectivePlan(store),
        maxTables: effectiveMaxTables(store),
      },
    }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) { return errorResponse(error, ctx); }
}

export async function POST(req: Request) {
  const ctx = createRequestContext(req, "/api/tables");
  try {
    assertSameOrigin(req);
    const { store, user, canManageTables } = await getTableAccess();
    const body = await readLimitedJson(req, TABLE_BODY_BYTES);
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      throw new TableError("ข้อมูลคำขอไม่ถูกต้อง", 400);
    }
    const { action, tableNumber, count, storeSlug } = body;
    if (storeSlug && storeSlug !== store.slug) throw new TableError("คุณไม่มีสิทธิ์จัดการโต๊ะของร้านนี้", 403);
    if (!["sync_tables", "open_session", "close_session", "renew_qr"].includes(action)) {
      throw new TableError("ไม่พบคำสั่งที่ต้องการ", 400);
    }
    if (action === "sync_tables") {
      if (!canManageTables) throw new TableError("เฉพาะเจ้าของร้านเท่านั้นที่ปรับจำนวนโต๊ะได้", 403);
      assertStoreAllowsOwnerDashboardWrite(store);
      const maxTables = effectiveMaxTables(store);
      if (typeof count !== "number" || !Number.isInteger(count) || count < MIN_TABLE_COUNT || count > maxTables) {
        throw new TableError(`กรุณาระบุจำนวนโต๊ะเป็นจำนวนเต็มตั้งแต่ 1–${maxTables}`, 400);
      }
    } else {
      assertStoreAllowsOperations(store);
      if (!isValidOperationalTableNumber(tableNumber)) {
        throw new TableError("หมายเลขโต๊ะไม่ถูกต้อง", 400);
      }
    }

    const data = await db.transaction(async (tx) => {
      if (action === "sync_tables") {
        // Serialize floor-plan resize against concurrent table operations, including an empty floor plan.
        await tx.select({ id: stores.id }).from(stores)
          .where(eq(stores.id, store.id)).for("update");
        const currentTables = await tx.select().from(tables)
          .where(eq(tables.storeId, store.id)).orderBy(asc(tables.tableNumber)).for("update");
        assertUniqueTables(currentTables);

        const removing = currentTables.filter((table) => table.tableNumber > count);
        const busy = removing.filter((table) => table.status !== "available" || table.currentSessionToken);
        if (busy.length) {
          throw new TableError(`ลดจำนวนโต๊ะไม่ได้: โต๊ะ ${busy.map((t) => t.tableNumber).join(", ")} ยังใช้งานหรือจองอยู่`, 409);
        }
        const outstandingOrders = removing.length ? await tx.select({ tableNumber: orders.tableNumber, tableId: orders.tableId }).from(orders)
          .where(and(
            eq(orders.storeId, store.id),
            or(inArray(orders.tableNumber, removing.map((table) => table.tableNumber)), inArray(orders.tableId, removing.map((table) => table.id))),
            ne(orders.status, "cancelled"),
            or(eq(orders.paymentStatus, "unpaid"), inArray(orders.status, ["pending", "preparing"]), and(eq(orders.servingRequired, true), isNull(orders.deliveredAt))),
          )) : [];
        if (outstandingOrders.length) {
          const numbers = [...new Set(outstandingOrders.map((o) => o.tableNumber ?? removing.find((table) => table.id === o.tableId)?.tableNumber ?? null))]
            .sort((a, b) => (a ?? 0) - (b ?? 0));
          throw new TableError(`ลดจำนวนโต๊ะไม่ได้: โต๊ะ ${numbers.join(", ")} ยังมีออเดอร์หรือยอดค้างชำระ`, 409);
        }
        if (removing.length) {
          // Historical orders retain their table-number snapshot (FK SET NULL).
          await tx.delete(tables).where(and(eq(tables.storeId, store.id), gt(tables.tableNumber, count)));
        }
        const existingNumbers = new Set(currentTables.map((t) => t.tableNumber));
        const adding = Array.from({ length: count }, (_, i) => i + 1)
          .filter((number) => !existingNumbers.has(number))
          .map((number) => ({ storeId: store.id, tableNumber: number, status: "available" as const }));
        if (adding.length) await tx.insert(tables).values(adding);
        return tx.select().from(tables).where(eq(tables.storeId, store.id)).orderBy(asc(tables.tableNumber));
      }

      // Share-lock the store so concurrent tables do not block each other while still
      // serializing with sync_tables (which locks stores FOR UPDATE).
      const [lockedStore] = await tx.select().from(stores)
        .where(eq(stores.id, store.id)).for("share");
      if (!lockedStore) throw new TableError("ไม่พบร้านค้า", 404);
      const matchingTables = await tx.select().from(tables)
        .where(and(eq(tables.storeId, store.id), eq(tables.tableNumber, tableNumber)))
        .orderBy(asc(tables.id)).for("update");
      assertUniqueTables(matchingTables);
      const table = matchingTables[0];
      if (!table) throw new TableError("ไม่พบโต๊ะนี้ กรุณาโหลดผังโต๊ะใหม่", 404);
      if (action === "renew_qr") {
        if (table.status !== "occupied" || !table.currentSessionToken) throw new TableError("ต้องเปิดโต๊ะก่อนออก QR ใหม่", 409);
        // Reject stale screens/repeated requests instead of invalidating a QR just issued.
        if (typeof body.expectedQrToken !== "string" || body.expectedQrToken !== customerQrToken(table)) {
          throw new TableError("QR ของโต๊ะเปลี่ยนแล้ว กรุณาโหลดผังโต๊ะใหม่", 409);
        }
        const [renewed] = await tx.update(tables).set({
          currentQrToken: "qr_" + randomBytes(32).toString("hex"),
          qrExpiresAt: new Date(Date.now() + CUSTOMER_QR_LIFETIME_MS),
        }).where(eq(tables.id, table.id)).returning();
        return renewed;
      }
      if (action === "open_session") {
        // Repeated clicks must not replace the QR of an existing session.
        if (table.status === "occupied" && table.currentSessionToken) return table;
        // Drain-only soft lock: occupied over-quota tables can finish their round,
        // but empty tables above the current effective plan quota cannot start new rounds.
        assertTableWithinPlanQuota(lockedStore, table.tableNumber);
        const [opened] = await tx.update(tables).set({
          status: "occupied", currentSessionToken: "tk_" + randomBytes(16).toString("hex"),
          sessionStartedAt: new Date(),
          currentQrToken: "qr_" + randomBytes(32).toString("hex"),
          qrExpiresAt: new Date(Date.now() + CUSTOMER_QR_LIFETIME_MS),
        }).where(eq(tables.id, table.id)).returning();
        return opened;
      }
      // Match the round shown when closing was requested, after locking the table.
      if (!table.currentSessionToken || typeof body.expectedSessionToken !== "string"
        || body.expectedSessionToken !== table.currentSessionToken) {
        throw new TableError("รอบโต๊ะนี้เปลี่ยนไปแล้ว กรุณาตรวจสอบข้อมูลล่าสุดก่อนปิดโต๊ะอีกครั้ง", 409);
      }
      const outstanding = await tx.select({ id: orders.id, status: orders.status, paymentStatus: orders.paymentStatus, totalAmount: orders.totalAmount, servingRequired: orders.servingRequired, deliveredAt: orders.deliveredAt }).from(orders).where(and(
        eq(orders.storeId, store.id), eq(orders.sessionToken, table.currentSessionToken ?? ""),
        ne(orders.status, "cancelled"),
        or(eq(orders.paymentStatus, "unpaid"), inArray(orders.status, ["pending", "preparing"]), and(eq(orders.servingRequired, true), isNull(orders.deliveredAt))),
      ));
      if (outstanding.length) {
        const unpaid = outstanding.filter((order) => order.paymentStatus === "unpaid");
        const unfinished = outstanding.filter((order) => ["pending", "preparing"].includes(order.status));
        const unserved = outstanding.filter((order) => order.status === "served" && needsServing(order));
        const amount = unpaid.reduce((sum, order) => sum + bahtToCents(order.totalAmount), 0) / 100;
        const reasons = [unpaid.length ? `ยังไม่ได้บันทึกรับเงิน ${unpaid.length} ออเดอร์ รวม ฿${amount.toFixed(2)} กรุณาไปที่ “ตรวจออเดอร์ / รับเงิน”` : "",
          unfinished.length ? `มีอาหารที่ยังทำไม่เสร็จ ${unfinished.length} ออเดอร์ กรุณาให้ครัวอัปเดตสถานะ` : "",
          unserved.length ? `ยังไม่ยืนยันเสิร์ฟ ${unserved.length} ออเดอร์ กรุณากด “เสิร์ฟแล้ว” ในหน้าบิล` : ""].filter(Boolean);
        throw new TableError(`ยังปิดโต๊ะ ${tableNumber} ไม่ได้: ${reasons.join(" · ")}`, 409);
      }
      await tx.update(serviceRequests).set({ status: "resolved", resolvedAt: new Date() }).where(and(
        eq(serviceRequests.storeId, store.id), eq(serviceRequests.tableId, table.id),
        eq(serviceRequests.sessionToken, table.currentSessionToken ?? ""), eq(serviceRequests.status, "pending"),
      ));
      const [closed] = await tx.update(tables).set({
        status: "available", currentSessionToken: null, sessionStartedAt: null, currentQrToken: null, qrExpiresAt: null,
      }).where(eq(tables.id, table.id)).returning();
      return closed;
    });
    if (action === "close_session" || action === "sync_tables") {
      logAuditEvent(action === "close_session" ? "table.session_closed" : "table.floor_synced", {
        requestId: ctx.requestId,
        storeId: store.id,
        actorId: user.id,
        detail: action === "close_session" ? { tableNumber } : { count },
      });
    }
    return NextResponse.json({ success: true, data }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) { return errorResponse(error, ctx); }
}
