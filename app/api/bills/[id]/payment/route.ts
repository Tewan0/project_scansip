import { NextResponse } from "next/server";
import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import { db } from "@/db";
import { billPayments, orders, stores, tables } from "@/db/schema";
import { requireStoreAccess, AccessError, apiError, pgErrorCode } from "@/lib/auth";
import { createRequestContext, logAuditEvent } from "@/lib/observability";
import { billIdentity } from "@/lib/bills-server";
import { MAX_PAYMENT_CENTS, needsServing } from "@/lib/payments";
import { bahtToCents } from "@/lib/money";
import { PRIVATE_HEADERS, UUID_RE } from "@/lib/http";
import { assertSameOrigin } from "@/lib/request-origin";
import { readLimitedJson, PAYMENT_BODY_BYTES } from "@/lib/request-body";
import { assertStoreAllowsOperations } from "@/lib/store-governance";

function parseTransferRef(raw: unknown, method: string): string | null {
  if (raw === undefined || raw === null || raw === "") return null;
  if (method !== "transfer") throw new AccessError("เลขอ้างอิงการโอนใช้ได้เฉพาะช่องทางโอน/พร้อมเพย์", 400);
  if (typeof raw !== "string") throw new AccessError("เลขอ้างอิงการโอนไม่ถูกต้อง", 400);
  const cleaned = raw.trim().toUpperCase();
  if (!cleaned) return null;
  if (cleaned.length > 80 || !/^[A-Z0-9._:/#-]+$/.test(cleaned)) {
    throw new AccessError("เลขอ้างอิงการโอนต้องเป็นตัวอักษรหรือตัวเลขไม่เกิน 80 ตัวอักษร", 400);
  }
  return cleaned;
}

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const ctx = createRequestContext(req, "/api/bills/[id]/payment");
  try {
    assertSameOrigin(req);
    const { store, user } = await requireStoreAccess(["owner", "cashier"]);
    assertStoreAllowsOperations(store);
    const { id } = await params;
    const body = await readLimitedJson(req, PAYMENT_BODY_BYTES);
    if (!/^[0-9a-f]{64}$/.test(id) || !body || typeof body.anchorOrderId !== "string" || !UUID_RE.test(body.anchorOrderId) ||
      !Number.isSafeInteger(body.expectedTotalCents) || body.expectedTotalCents < 0 ||
      !Array.isArray(body.expectedOrderIds) || !body.expectedOrderIds.length || body.expectedOrderIds.length > 10000 ||
      body.expectedOrderIds.some((value: unknown) => typeof value !== "string") || new Set(body.expectedOrderIds).size !== body.expectedOrderIds.length) {
      throw new AccessError("ข้อมูลยืนยันยอดไม่ถูกต้อง กรุณาโหลดบิลใหม่", 400);
    }
    if (!["cash", "transfer"].includes(body.method) || !Number.isSafeInteger(body.receivedCents) ||
      body.receivedCents < 0 || body.receivedCents > MAX_PAYMENT_CENTS) {
      throw new AccessError("กรุณาเลือกเงินสดหรือโอน และระบุยอดรับเงินให้ถูกต้อง", 400);
    }
    const transferRef = parseTransferRef(body.transferRef, body.method);
    const data = await db.transaction(async (tx) => {
      // Share-lock the store so concurrent tables do not block each other while still
      // serializing with sync_tables; table and order row locks serialize this bill.
      await tx.select({ id: stores.id }).from(stores).where(eq(stores.id, store.id)).for("share");
      if (transferRef) {
        const duplicate = await tx.query.billPayments.findFirst({
          where: and(eq(billPayments.storeId, store.id), eq(billPayments.transferRef, transferRef)),
        });
        if (duplicate) {
          throw new AccessError("เลขอ้างอิงการโอนนี้ถูกใช้ปิดบิลอื่นในร้านแล้ว กรุณาตรวจสอบสลิปอีกครั้ง", 409);
        }
      }
      const anchor = await tx.query.orders.findFirst({ where: and(eq(orders.id, body.anchorOrderId), eq(orders.storeId, store.id)) });
      if (!anchor || billIdentity(anchor).id !== id) throw new AccessError("ไม่พบบิลในร้านนี้", 404);
      if (anchor.tableNumber !== null) await tx.select({ id: tables.id }).from(tables).where(and(eq(tables.storeId, store.id), eq(tables.tableNumber, anchor.tableNumber))).for("update");
      const round = anchor.sessionToken ? and(eq(orders.sessionToken, anchor.sessionToken), anchor.tableNumber === null ? isNull(orders.tableNumber) : eq(orders.tableNumber, anchor.tableNumber)) : eq(orders.id, anchor.id);
      const tickets = await tx.select().from(orders).where(and(eq(orders.storeId, store.id), round)).orderBy(asc(orders.id)).for("update");
      const unpaid = tickets.filter((order) => order.status !== "cancelled" && order.paymentStatus === "unpaid");
      const amount = unpaid.reduce((sum, order) => sum + bahtToCents(order.totalAmount), 0);
      const expected = new Set<string>(body.expectedOrderIds);
      if (!unpaid.length || unpaid.length !== expected.size || unpaid.some((order) => !expected.has(order.id)) || amount !== body.expectedTotalCents) {
        throw new AccessError("รายการหรือยอดบิลเปลี่ยนแล้ว กรุณาตรวจยอดล่าสุดและยืนยันรับเงินอีกครั้ง", 409);
      }
      if (amount > MAX_PAYMENT_CENTS || body.receivedCents < amount || (body.method === "transfer" && body.receivedCents !== amount)) {
        throw new AccessError("เงินสดต้องไม่น้อยกว่ายอดบิล และยอดโอนต้องตรงกับยอดบิล", 400);
      }
      const changeCents = body.receivedCents - amount;
      const [receipt] = await tx.insert(billPayments).values({
        storeId: store.id, billId: id, method: body.method,
        amountCents: amount, receivedCents: body.receivedCents, changeCents,
        transferRef, receivedBy: user.id,
      }).returning();
      const now = new Date();
      const completingIds: string[] = [];
      const remainingIds: string[] = [];
      for (const order of unpaid) {
        if (order.status === "served" && !needsServing(order)) completingIds.push(order.id);
        else remainingIds.push(order.id);
      }
      if (completingIds.length) {
        await tx.update(orders)
          .set({ paymentStatus: "paid", paymentId: receipt.id, status: "completed" as const, updatedAt: now })
          .where(and(eq(orders.storeId, store.id), inArray(orders.id, completingIds)));
      }
      if (remainingIds.length) {
        await tx.update(orders)
          .set({ paymentStatus: "paid", paymentId: receipt.id, updatedAt: now })
          .where(and(eq(orders.storeId, store.id), inArray(orders.id, remainingIds)));
      }
      return { billId: id, paidOrderCount: unpaid.length, paidCents: amount, method: body.method, receivedCents: body.receivedCents, changeCents, transferRef };
    });
    logAuditEvent("bill.payment_recorded", {
      requestId: ctx.requestId,
      storeId: store.id,
      actorId: user.id,
      targetId: data.billId,
      detail: { method: data.method, paidCents: data.paidCents, paidOrderCount: data.paidOrderCount },
    });
    return NextResponse.json({ success: true, data }, { headers: PRIVATE_HEADERS });
  } catch (error) {
    if (pgErrorCode(error) === "23505") {
      return NextResponse.json({ success: false, error: "เลขอ้างอิงการโอนนี้ถูกใช้ปิดบิลอื่นในร้านแล้ว กรุณาตรวจสอบสลิปอีกครั้ง" }, { status: 409, headers: { ...PRIVATE_HEADERS, "X-Request-Id": ctx.requestId } });
    }
    return apiError(error, ctx);
  }
}
