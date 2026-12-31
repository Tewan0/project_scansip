import { NextResponse } from "next/server";
import { db } from "@/db";
import { billPayments, orders, orderItems, stores, tables } from "@/db/schema";
import { and, eq, inArray, or } from "drizzle-orm";
import { requireStoreAccess, apiError, AccessError } from "@/lib/auth";
import { createRequestContext, logAuditEvent } from "@/lib/observability";
import { canAdvanceItem, aggregateCookingStatus, type CookingStatus } from "@/lib/permissions";
import { MAX_PAYMENT_CENTS, needsServing } from "@/lib/payments";
import { bahtToCents } from "@/lib/money";
import { PRIVATE_HEADERS } from "@/lib/http";
import { billIdentity } from "@/lib/bills-server";
import { assertCustomerQr, customerError } from "@/lib/customer-session";
import { customerQrProblem } from "@/lib/customer-qr";
import { assertSameOrigin } from "@/lib/request-origin";
import { readLimitedJson, ORDER_PATCH_BODY_BYTES } from "@/lib/request-body";
import { normalizeSelectedOptions } from "@/lib/menu-options";
import { assertStoreAllowsCustomerAccess, assertStoreAllowsOperations } from "@/lib/store-governance";
type Params = { params: Promise<{ id: string }> };

export async function GET(req: Request, { params }: Params) {
  const ctx = createRequestContext(req, "/api/orders/[id]");
  try {
    const { id } = await params;
    const url = new URL(req.url);
    const authToken = req.headers.get("authorization")?.match(/^Bearer\s+(.+)$/i)?.[1]?.trim() ?? null;
    const hasCustomerToken = authToken !== null || url.searchParams.has("token");
    if (hasCustomerToken) {
      const token = authToken ?? url.searchParams.get("token") ?? "";
      if (!token || token.length > 200) throw new AccessError("กรุณาสแกน QR ของโต๊ะที่กำลังใช้งาน", 403);
      // Authenticate the customer QR token against tables BEFORE touching orders,
      // eliminating cross-tenant order ID existence oracles.
      return await db.transaction(async (tx) => {
        const candidates = await tx.select().from(tables)
          .where(or(eq(tables.currentQrToken, token), eq(tables.currentSessionToken, token)))
          .for("share");
        const table = candidates.find((row) => customerQrProblem(row, token) === null) ?? candidates[0];
        assertCustomerQr(table, token);
        const tableStore = await tx.query.stores.findFirst({ where: eq(stores.id, table.storeId) });
        if (tableStore) assertStoreAllowsCustomerAccess(tableStore);
        const current = await tx.query.orders.findFirst({
          where: and(eq(orders.id, id), eq(orders.storeId, table.storeId), eq(orders.tableNumber, table.tableNumber)),
          with: { items: true },
        });
        // Non-existent IDs and foreign-store/other-table IDs produce the same 403 response.
        if (!current) throw new AccessError("กรุณาสแกน QR ของโต๊ะที่กำลังใช้งาน", 403);
        if (current.sessionToken !== table.currentSessionToken) throw new AccessError("ไม่พบออเดอร์ในรอบโต๊ะนี้", 404);
        return NextResponse.json({
          success: true,
          data: {
            ...current,
            items: current.items.map((item) => ({ ...item, selectedOptions: normalizeSelectedOptions(item.selectedOptions) })),
            cancelledBy: undefined,
            cancelledByLabel: undefined,
            cancellationReason: undefined,
            cancelledAt: undefined,
            sessionToken: undefined,
            requestKey: undefined,
            requestHash: undefined,
          },
        }, { headers: PRIVATE_HEADERS });
      });
    }
    const access = await requireStoreAccess(["owner", "cashier"]);
    const order = await db.query.orders.findFirst({
      where: and(eq(orders.id, id), eq(orders.storeId, access.store.id)), with: { items: true },
    });
    if (!order) throw new AccessError("ไม่พบออเดอร์", 404);
    return NextResponse.json({
      success: true,
      data: {
        ...order,
        items: order.items.map((item) => ({ ...item, selectedOptions: normalizeSelectedOptions(item.selectedOptions) })),
        sessionToken: undefined,
        requestKey: undefined,
        requestHash: undefined,
      },
    }, { headers: PRIVATE_HEADERS });
  } catch (error) { return customerError(error, ctx); }
}

export async function PATCH(req: Request, { params }: Params) {
  const ctx = createRequestContext(req, "/api/orders/[id]");
  try {
    assertSameOrigin(req);
    const { store, role, user } = await requireStoreAccess();
    assertStoreAllowsOperations(store);
    const { id } = await params;
    const body = await readLimitedJson(req, ORDER_PATCH_BODY_BYTES);
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new AccessError("ข้อมูลคำขอไม่ถูกต้อง", 400);
    if ("delivered" in body) {
      if (role === "kitchen") {
        throw new AccessError("เฉพาะหน้าร้านและเจ้าของร้านเท่านั้นที่ยืนยันเสิร์ฟได้", 403);
      }
      if (body.delivered !== true || Object.keys(body).some((key) => key !== "delivered")) {
        throw new AccessError("ข้อมูลคำขอไม่ถูกต้อง", 400);
      }
    }
    const isRecall = "recall" in body;
    if (isRecall) {
      if (role === "cashier") {
        throw new AccessError("เฉพาะครัวและเจ้าของร้านเท่านั้นที่ดึงรายการกลับได้", 403);
      }
      if ("paymentStatus" in body && role === "kitchen") {
        throw new AccessError("ครัวไม่มีสิทธิ์รับเงิน", 403);
      }
      if (body.status && role === "kitchen" && !["preparing", "served"].includes(body.status)) {
        throw new AccessError("ครัวไม่มีสิทธิ์ปิดบิลหรือยกเลิกออเดอร์", 403);
      }
      if (
        body.recall !== true ||
        Object.keys(body).some((key) => key !== "recall" && key !== "itemId") ||
        (body.itemId !== undefined && typeof body.itemId !== "string")
      ) {
        throw new AccessError("ข้อมูลคำขอไม่ถูกต้อง", 400);
      }
    }
    const cooking = !isRecall && ("itemId" in body || "itemStatus" in body || "finishAll" in body);
    if (cooking && (role === "cashier" || "paymentStatus" in body || "status" in body)) throw new AccessError("เฉพาะครัวและเจ้าของร้านเท่านั้นที่ปรับสถานะการทำอาหารได้");
    if ("paymentStatus" in body && role === "kitchen") throw new AccessError("ครัวไม่มีสิทธิ์รับเงิน");
    if (body.status && role === "kitchen" && !["preparing", "served"].includes(body.status)) throw new AccessError("ครัวไม่มีสิทธิ์ปิดบิลหรือยกเลิกออเดอร์");
    if (body.status && role === "cashier" && ["pending", "preparing", "served"].includes(body.status)) throw new AccessError("หน้าร้านไม่มีสิทธิ์เปลี่ยนสถานะการทำอาหาร");
    const data = await db.transaction(async (tx) => {
      const [order] = await tx.select().from(orders).where(and(eq(orders.id, id), eq(orders.storeId, store.id))).for("update");
      if (!order) throw new AccessError("ไม่พบออเดอร์ในร้านนี้", 404);
      if (body.delivered === true) {
        if (order.deliveredAt) return { id: order.id, status: order.status, deliveredAt: order.deliveredAt };
        if (order.status !== "served" || !needsServing(order)) throw new AccessError("ต้องรอครัวทำอาหารครบก่อนยืนยันเสิร์ฟ", 409);
        const [updated] = await tx.update(orders).set({ deliveredAt: new Date(),
          status: order.paymentStatus === "paid" ? "completed" : "served", updatedAt: new Date() }).where(eq(orders.id, order.id)).returning();
        return { id: updated.id, status: updated.status, deliveredAt: updated.deliveredAt };
      }
      if (body.recall === true) {
        if (order.status === "cancelled" || order.status === "completed" || order.deliveredAt) {
          throw new AccessError("ไม่สามารถดึงกลับได้เนื่องจากออเดอร์ถูกเสิร์ฟ ปิด หรือยกเลิกแล้ว", 409);
        }
        const lines = await tx.select().from(orderItems).where(eq(orderItems.orderId, order.id));
        if (typeof body.itemId === "string") {
          const target = lines.find((line) => line.id === body.itemId);
          if (!target) throw new AccessError("ไม่พบรายการในออเดอร์นี้", 404);
          if (target.status !== "ready") {
            throw new AccessError("รายการนี้ยังไม่ได้ทำเสร็จ จึงไม่ต้องดึงกลับ", 409);
          }
          await tx
            .update(orderItems)
            .set({ status: "preparing" })
            .where(and(eq(orderItems.orderId, order.id), eq(orderItems.id, target.id)));
          target.status = "preparing";
        } else {
          const readyLines = lines.filter((line) => line.status === "ready");
          if (!readyLines.length) {
            throw new AccessError("ไม่มีรายการที่ทำเสร็จให้ดึงกลับ", 409);
          }
          const readyIds = readyLines.map((line) => line.id);
          await tx
            .update(orderItems)
            .set({ status: "preparing" })
            .where(and(eq(orderItems.orderId, order.id), inArray(orderItems.id, readyIds)));
          for (const line of readyLines) line.status = "preparing";
        }
        const nextStatus = aggregateCookingStatus(lines);
        const [updated] = await tx
          .update(orders)
          .set({ status: nextStatus, updatedAt: new Date() })
          .where(eq(orders.id, order.id))
          .returning();
        return { id: updated.id, status: updated.status };
      }
      if (["cancelled", "completed"].includes(order.status)) throw new AccessError("ออเดอร์สิ้นสุดแล้ว กรุณาโหลดข้อมูลใหม่", 409);
      if (cooking) {
        if (body.finishAll !== true && (!["pending", "preparing", "ready"].includes(body.itemStatus) || typeof body.itemId !== "string")) throw new AccessError("สถานะรายการไม่ถูกต้อง", 400);
        const lines = await tx.select().from(orderItems).where(eq(orderItems.orderId, order.id));
        const targets = body.finishAll === true ? lines : lines.filter((line) => line.id === body.itemId);
        if (!targets.length) throw new AccessError("ไม่พบรายการในออเดอร์นี้", 404);
        const next: CookingStatus = body.finishAll === true ? "ready" : body.itemStatus;
        if (targets.some((line) => !canAdvanceItem(line.status, next))) throw new AccessError("ไม่สามารถย้อนสถานะรายการที่ทำแล้วได้", 409);
        const targetIds = targets.map((line) => line.id);
        await tx.update(orderItems)
          .set({ status: next })
          .where(and(eq(orderItems.orderId, order.id), inArray(orderItems.id, targetIds)));
        for (const line of targets) line.status = next;
        const cookedStatus = aggregateCookingStatus(lines);
        const nextStatus = cookedStatus === "served" && order.paymentStatus === "paid" && !needsServing({ ...order, status: "served" })
          ? "completed"
          : cookedStatus;
        const [updated] = await tx.update(orders).set({ status: nextStatus, updatedAt: new Date() }).where(eq(orders.id, order.id)).returning();
        return { id: updated.id, status: updated.status };
      }
      if (!body.status && !body.paymentStatus) throw new AccessError("ไม่มีรายการที่ต้องการเปลี่ยน", 400);
      if (body.paymentStatus !== undefined && body.paymentStatus !== "paid") throw new AccessError("สถานะการชำระเงินไม่ถูกต้อง", 400);
      if (body.status && !["preparing", "served", "completed", "cancelled"].includes(body.status)) throw new AccessError("สถานะออเดอร์ไม่ถูกต้อง", 400);
      if (body.status === "cancelled" && (order.paymentStatus === "paid" || body.paymentStatus || order.deliveredAt)) throw new AccessError("ยกเลิกออเดอร์ที่รับเงินหรือเสิร์ฟแล้วไม่ได้", 409);
      if (body.status === "cancelled" && (typeof body.cancellationReason !== "string" ||
        !body.cancellationReason.trim() || body.cancellationReason.length > 300)) {
        throw new AccessError("กรุณาระบุเหตุผลการยกเลิก 1–300 ตัวอักษร", 400);
      }
      if (body.paymentStatus && order.servingRequired) throw new AccessError("กรุณารับเงินจากหน้าบิลเพื่อบันทึกช่องทางและเงินทอน", 400);
      if (body.status === "completed" && (order.status !== "served" || needsServing(order) || (order.paymentStatus !== "paid" && body.paymentStatus !== "paid"))) throw new AccessError("ต้องทำอาหารเสร็จ เสิร์ฟ และรับเงินก่อนปิดออเดอร์", 409);
      if (body.status === "preparing" && !["pending", "preparing"].includes(order.status)) throw new AccessError("ไม่สามารถย้อนสถานะได้", 409);
      if (body.status === "preparing" || body.status === "served") {
        const lines = await tx.select().from(orderItems).where(eq(orderItems.orderId, order.id));
        const targetIds = body.status === "served"
          ? lines.map((line) => line.id)
          : lines.filter((line) => line.status === "pending").map((line) => line.id);
        if (targetIds.length) {
          await tx.update(orderItems)
            .set({ status: body.status === "served" ? "ready" : "preparing" })
            .where(and(eq(orderItems.orderId, order.id), inArray(orderItems.id, targetIds)));
        }
      }
      let paymentId: string | undefined;
      if (body.paymentStatus === "paid" && order.paymentStatus !== "paid") {
        // Keep bill_payments ledger reconciled even when settling legacy (servingRequired=false) orders.
        const amountCents = bahtToCents(order.totalAmount);
        if (!Number.isSafeInteger(amountCents) || amountCents < 0 || amountCents > MAX_PAYMENT_CENTS) {
          throw new AccessError("ยอดชำระไม่ถูกต้อง", 400);
        }
        const [receipt] = await tx.insert(billPayments).values({
          storeId: store.id,
          billId: billIdentity(order).id,
          method: body.method === "transfer" ? "transfer" : "cash",
          amountCents,
          receivedCents: amountCents,
          changeCents: 0,
          transferRef: null,
          receivedBy: user.id,
        }).returning();
        paymentId = receipt.id;
      }
      const effectivePaid = order.paymentStatus === "paid" || body.paymentStatus === "paid";
      const nextStatus = body.status === "served" && effectivePaid && !needsServing({ ...order, status: "served" })
        ? "completed"
        : body.status;
      const [updated] = await tx.update(orders).set({
        ...(body.status === "cancelled" ? { cancelledBy: user.id, cancelledByLabel: user.email || user.id,
          cancelledAt: new Date(), cancellationReason: body.cancellationReason.trim() } : {}),
        ...(nextStatus ? { status: nextStatus } : {}),
        ...(body.paymentStatus ? { paymentStatus: body.paymentStatus } : {}),
        ...(paymentId ? { paymentId } : {}),
        updatedAt: new Date(),
      }).where(and(eq(orders.id, order.id), eq(orders.storeId, store.id))).returning();
      return { id: updated.id, status: updated.status };
    });
    if (body.recall === true) {
      logAuditEvent("order.kitchen_recalled", {
        requestId: ctx.requestId,
        storeId: store.id,
        actorId: user.id,
        targetId: data.id,
        detail: { itemId: body.itemId ?? null },
      });
    } else if (body.delivered === true) {
      logAuditEvent("order.delivered", { requestId: ctx.requestId, storeId: store.id, actorId: user.id, targetId: data.id });
    } else if (body.status === "cancelled") {
      logAuditEvent("order.cancelled", { requestId: ctx.requestId, storeId: store.id, actorId: user.id, targetId: data.id });
    }
    return NextResponse.json({ success: true, data }, { headers: PRIVATE_HEADERS });
  } catch (error) { return apiError(error, ctx); }
}
