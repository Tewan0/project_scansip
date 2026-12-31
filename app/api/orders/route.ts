import { NextResponse } from "next/server";
import { createHash, randomUUID } from "node:crypto";
import { db } from "@/db";
import { orders, orderItems, tables, stores, menuItems } from "@/db/schema";
import { and, desc, eq, inArray, ne } from "drizzle-orm";
import { requireStoreAccess, apiError, AccessError } from "@/lib/auth";
import { createRequestContext, logAuditEvent } from "@/lib/observability";
import { getStoreById, getStoreBySlugOrId } from "@/utils/store";
import { billIdentity } from "@/lib/bills-server";
import { assertCustomerQr } from "@/lib/customer-session";
import { readLimitedJson, ORDER_BODY_BYTES } from "@/lib/request-body";
import { consumeWriteQuota, ORDER_LIMITS, writeErrorResponse } from "@/lib/write-rate-limit";
import { MAX_PAYMENT_CENTS } from "@/lib/payments";
import { bahtToCents } from "@/lib/money";
import { PRIVATE_HEADERS, UUID_V4_RE, UUID_RE } from "@/lib/http";
import { assertStoreAllowsCustomerAccess } from "@/lib/store-governance";
import { MAX_LEGACY_TABLE_NUMBER } from "@/lib/table-settings";
import {
  MAX_OPTION_ID_LENGTH,
  MAX_SELECTED_OPTION_IDS,
  normalizeMenuOptionGroups,
  normalizeSelectedOptions,
  optionSelectionKey,
  resolveSelectedOptions,
} from "@/lib/menu-options";

function isValidRequestedOptionIds(value: unknown): value is string[] | undefined | null {
  if (value === undefined || value === null) return true;
  if (!Array.isArray(value) || value.length > MAX_SELECTED_OPTION_IDS) return false;
  return value.every((id) => typeof id === "string" && id.trim().length > 0 && id.length <= MAX_OPTION_ID_LENGTH);
}

export async function GET(req: Request) {
  const ctx = createRequestContext(req, "/api/orders");
  try {
    const { store, role } = await requireStoreAccess();
    // Never drop unfinished tickets just because newer orders filled the history limit.
    const [active, history] = await Promise.all([
      db.query.orders.findMany({
        where: and(eq(orders.storeId, store.id), inArray(orders.status, ["pending", "preparing", "served"])),
        with: { items: true }, orderBy: [desc(orders.createdAt)],
      }),
      role === "kitchen" ? Promise.resolve([]) : db.query.orders.findMany({
        where: and(eq(orders.storeId, store.id), inArray(orders.status, ["completed", "cancelled"])),
        with: { items: true }, orderBy: [desc(orders.createdAt)], limit: 200,
      }),
    ]);
    const data = [...active, ...history].sort((a, b) => (b.createdAt?.getTime() ?? 0) - (a.createdAt?.getTime() ?? 0));
    return NextResponse.json({
      success: true,
      store: { name: store.name },
      data: data.map((order) => role === "kitchen" ? {
        id: order.id,
        orderNumber: order.orderNumber,
        billNumber: billIdentity(order).number,
        tableNumber: order.tableNumber,
        channel: order.channel ?? "dine_in",
        queueLabel: order.queueLabel ?? null,
        status: order.status,
        deliveredAt: order.deliveredAt,
        customerNote: order.customerNote, createdAt: order.createdAt,
        items: order.items.map(({ id, menuName, quantity, specialInstruction, selectedOptions, status }) => ({
          id,
          menuName,
          quantity,
          specialInstruction,
          selectedOptions: normalizeSelectedOptions(selectedOptions),
          status,
        })),
      } : {
        ...order,
        channel: order.channel ?? "dine_in",
        queueLabel: order.queueLabel ?? null,
        items: order.items.map((item) => ({ ...item, selectedOptions: normalizeSelectedOptions(item.selectedOptions) })),
        billNumber: billIdentity(order).number,
        sessionToken: undefined,
        requestKey: undefined,
        requestHash: undefined,
      }),
    }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) { return apiError(error, ctx); }
}

export async function POST(req: Request) {
  const ctx = createRequestContext(req, "/api/orders");
  try {
    const body = await readLimitedJson(req, ORDER_BODY_BYTES);
    if (!body || typeof body !== "object") throw new AccessError("ข้อมูลคำขอไม่ถูกต้อง", 400);
    const { tableNumber, sessionToken, items } = body;
    const requestKey = body.requestId;
    if (requestKey !== undefined && (typeof requestKey !== "string" || !UUID_V4_RE.test(requestKey))) throw new AccessError("รหัสส่งออเดอร์ไม่ถูกต้อง", 400);
    if (!Number.isInteger(tableNumber) || tableNumber < 1 || tableNumber > MAX_LEGACY_TABLE_NUMBER ||
      typeof sessionToken !== "string" || !sessionToken || typeof (body.storeSlug || body.storeId) !== "string") {
      throw new AccessError("กรุณาสแกน QR Code ของรอบโต๊ะปัจจุบันก่อนสั่งอาหาร", 403);
    }
    if (!Array.isArray(items) || !items.length || items.length > 50 || items.some((item) =>
      !item || typeof item.menuItemId !== "string" || !UUID_RE.test(item.menuItemId) ||
      !Number.isInteger(item.quantity) || item.quantity < 1 || item.quantity > 99 ||
      (item.specialInstruction != null && (typeof item.specialInstruction !== "string" || item.specialInstruction.length > 300)) ||
      !isValidRequestedOptionIds(item.selectedOptionIds)
    )) throw new AccessError("รายการอาหารหรือจำนวนไม่ถูกต้อง", 400);
    if (body.customerNote != null && (typeof body.customerNote !== "string" || body.customerNote.length > 500)) throw new AccessError("หมายเหตุยาวเกินไป", 400);
    const requestHash = requestKey ? createHash("sha256").update(JSON.stringify({
      customerNote: body.customerNote?.trim() || null,
      items: items.map((item) => {
        const optKey = optionSelectionKey(item.selectedOptionIds);
        return {
          menuItemId: item.menuItemId.toLowerCase(),
          quantity: item.quantity,
          specialInstruction: item.specialInstruction?.trim() || null,
          ...(optKey ? { selectedOptionIds: optKey } : {}),
        };
      }),
    })).digest("hex") : null;
    const store = body.storeSlug
      ? await getStoreBySlugOrId(body.storeSlug)
      : await getStoreById(body.storeId);
    if (!store) throw new AccessError("ไม่พบร้านค้า", 404);
    assertStoreAllowsCustomerAccess(store);
    const data = await db.transaction(async (tx) => {
      // Share-lock the store so concurrent tables do not block each other, while still
      // serializing with sync_tables (which locks stores FOR UPDATE).
      await tx.select({ id: stores.id }).from(stores).where(eq(stores.id, store.id)).for("share");
      const [table] = await tx.select().from(tables).where(and(eq(tables.storeId, store.id), eq(tables.tableNumber, tableNumber))).for("update");
      assertCustomerQr(table, sessionToken);
      const roundToken = table.currentSessionToken!;
      // The table lock serializes concurrent retries. Replay before checking today's menu:
      // a committed order is still valid if its food subsequently sells out or changes price.
      if (requestKey) {
        const existing = await tx.query.orders.findFirst({ where: and(eq(orders.storeId, store.id), eq(orders.tableNumber, tableNumber), eq(orders.sessionToken, roundToken), eq(orders.requestKey, requestKey)), with: { items: true } });
        if (existing) {
          if (existing.requestHash !== requestHash) throw new AccessError("ข้อมูลการส่งครั้งนี้ไม่ตรงกับออเดอร์เดิม กรุณาตรวจสอบกับพนักงาน", 409);
          return {
            ...existing,
            items: existing.items.map((item) => ({ ...item, selectedOptions: normalizeSelectedOptions(item.selectedOptions) })),
            cancelledBy: undefined,
            cancelledByLabel: undefined,
            cancelledAt: undefined,
            cancellationReason: undefined,
            sessionToken: undefined,
            requestKey: undefined,
            requestHash: undefined,
          };
        }
      }
      const menu = await tx.select().from(menuItems).where(and(eq(menuItems.storeId, store.id), inArray(menuItems.id, items.map((item) => item.menuItemId))));
      const lines = items.map((item) => {
        const product = menu.find((product) => product.id === item.menuItemId);
        if (!product || !product.isAvailable) throw new AccessError("บางเมนูไม่มีในร้านหรือหมดแล้ว กรุณาเลือกใหม่", 400);
        const { selectedOptions, deltaCents } = resolveSelectedOptions(
          normalizeMenuOptionGroups(product.optionGroups),
          item.selectedOptionIds
        );
        const effectiveUnitCents = bahtToCents(product.price) + deltaCents;
        if (!Number.isSafeInteger(effectiveUnitCents) || effectiveUnitCents < 0 || effectiveUnitCents > MAX_PAYMENT_CENTS) {
          throw new AccessError("ยอดสั่งอาหารสูงเกินกำหนดที่ระบบรับชำระได้", 400);
        }
        return {
          menuItemId: product.id,
          menuName: product.name,
          unitPrice: (effectiveUnitCents / 100).toFixed(2),
          quantity: item.quantity as number,
          specialInstruction: item.specialInstruction?.trim() || null,
          selectedOptions,
        };
      });
      const cents = lines.reduce((sum, line) => sum + bahtToCents(line.unitPrice) * line.quantity, 0);
      if (!Number.isSafeInteger(cents) || cents > MAX_PAYMENT_CENTS) throw new AccessError("ยอดสั่งอาหารสูงเกินกำหนดที่ระบบรับชำระได้", 400);
      // Keep cumulative unpaid balance for this table round within MAX_PAYMENT_CENTS
      // so the bill can always be settled and the table closed.
      const roundUnpaid = await tx.select({ totalAmount: orders.totalAmount }).from(orders).where(and(
        eq(orders.storeId, store.id),
        eq(orders.tableNumber, tableNumber),
        eq(orders.sessionToken, roundToken),
        ne(orders.status, "cancelled"),
        eq(orders.paymentStatus, "unpaid"),
      ));
      const existingUnpaidCents = roundUnpaid.reduce((sum, row) => sum + bahtToCents(row.totalAmount), 0);
      if (existingUnpaidCents + cents > MAX_PAYMENT_CENTS) {
        throw new AccessError("ยอดค้างชำระของรอบโต๊ะเกินเพดานที่ระบบรับชำระได้ กรุณาชำระบิลก่อนสั่งเพิ่ม", 400);
      }
      await consumeWriteQuota(tx, "orders:table:" + table.id, ORDER_LIMITS);
      const [order] = await tx.insert(orders).values({
        storeId: store.id, tableId: table.id, tableNumber, sessionToken: roundToken, servingRequired: true, orderNumber: "#" + randomUUID().slice(0, 8).toUpperCase(),
        requestKey: requestKey ?? null, requestHash,
        totalAmount: (cents / 100).toFixed(2), customerNote: body.customerNote?.trim() || null,
      }).returning();
      const saved = await tx.insert(orderItems).values(lines.map((line) => ({ ...line, orderId: order.id }))).returning();
      return { ...order, cancelledBy: undefined, cancelledByLabel: undefined, cancelledAt: undefined, cancellationReason: undefined, items: saved, sessionToken: undefined, requestKey: undefined, requestHash: undefined };
    });
    logAuditEvent("order.created", { requestId: ctx.requestId, storeId: store.id, targetId: data.id, detail: { tableNumber, itemCount: data.items.length } });
    return NextResponse.json({ success: true, data }, { status: 201, headers: PRIVATE_HEADERS });
  } catch (error) {
    if (error instanceof AccessError && error.status === 403) return NextResponse.json({ success: false, error: error.message, sessionExpired: true }, { status: 403, headers: { ...PRIVATE_HEADERS, "X-Request-Id": ctx.requestId } });
    return writeErrorResponse(error, ctx);
  }
}
