import { NextResponse } from "next/server";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { and, eq, gte, inArray, ne, sql } from "drizzle-orm";
import { db } from "@/db";
import { billPayments, menuItems, orderItems, orders, stores, tables } from "@/db/schema";
import { AccessError, apiError, pgErrorCode, requireStoreAccess } from "@/lib/auth";
import { BANGKOK_OFFSET_MS, bangkokDateKey } from "@/lib/bangkok-time";
import { billIdentity } from "@/lib/bills-server";
import { CUSTOMER_QR_LIFETIME_MS } from "@/lib/customer-qr";
import { PRIVATE_HEADERS, UUID_RE, UUID_V4_RE } from "@/lib/http";
import {
  MAX_OPTION_ID_LENGTH,
  MAX_SELECTED_OPTION_IDS,
  normalizeMenuOptionGroups,
  normalizeSelectedOptions,
  optionSelectionKey,
  resolveSelectedOptions,
} from "@/lib/menu-options";
import { bahtToCents } from "@/lib/money";
import { createRequestContext, logAuditEvent } from "@/lib/observability";
import { MAX_PAYMENT_CENTS } from "@/lib/payments";
import { ORDER_BODY_BYTES, readLimitedJson } from "@/lib/request-body";
import { assertSameOrigin } from "@/lib/request-origin";
import { assertStoreAllowsOperations, assertTableWithinPlanQuota } from "@/lib/store-governance";
import { MAX_LEGACY_TABLE_NUMBER } from "@/lib/table-settings";

type StaffOrderItemInput = {
  menuItemId: string;
  quantity: number;
  specialInstruction?: string | null;
  selectedOptionIds?: string[] | null;
};

type ParsedPayNow = {
  method: "cash" | "transfer";
  receivedCents: number | null;
  transferRef: string | null;
};

function isValidRequestedOptionIds(value: unknown): value is string[] | undefined | null {
  if (value === undefined || value === null) return true;
  if (!Array.isArray(value) || value.length > MAX_SELECTED_OPTION_IDS) return false;
  return value.every(
    (id) => typeof id === "string" && id.trim().length > 0 && id.length <= MAX_OPTION_ID_LENGTH
  );
}

function parseTransferRef(raw: unknown, method: string): string | null {
  if (raw === undefined || raw === null || raw === "") return null;
  if (method !== "transfer") {
    throw new AccessError("เลขอ้างอิงการโอนใช้ได้เฉพาะช่องทางโอน/พร้อมเพย์", 400);
  }
  if (typeof raw !== "string") {
    throw new AccessError("เลขอ้างอิงการโอนไม่ถูกต้อง", 400);
  }
  const cleaned = raw.trim().toUpperCase();
  if (!cleaned) return null;
  if (cleaned.length > 80 || !/^[A-Z0-9._:/#-]+$/.test(cleaned)) {
    throw new AccessError("เลขอ้างอิงการโอนต้องเป็นตัวอักษรหรือตัวเลขไม่เกิน 80 ตัวอักษร", 400);
  }
  return cleaned;
}

function parsePayNow(raw: unknown, channel: "takeaway" | "dine_in"): ParsedPayNow | null {
  if (raw === undefined || raw === null) return null;
  if (channel !== "takeaway") {
    throw new AccessError("รับเงินทันทีใช้ได้เฉพาะออเดอร์สั่งกลับบ้าน กรุณารับเงินจากหน้าบิลของโต๊ะ", 400);
  }
  if (typeof raw !== "object" || Array.isArray(raw)) {
    throw new AccessError("ข้อมูลการรับเงินไม่ถูกต้อง", 400);
  }
  const record = raw as Record<string, unknown>;
  if (record.method !== "cash" && record.method !== "transfer") {
    throw new AccessError("กรุณาเลือกช่องทางรับเงินเป็นเงินสดหรือโอน", 400);
  }
  const method = record.method;
  const transferRef = parseTransferRef(record.transferRef, method);

  let receivedCents: number | null = null;
  if (method === "cash") {
    if (
      typeof record.receivedCents !== "number" ||
      !Number.isSafeInteger(record.receivedCents) ||
      record.receivedCents < 0 ||
      record.receivedCents > MAX_PAYMENT_CENTS
    ) {
      throw new AccessError("กรุณาระบุยอดรับเงินสดให้ถูกต้อง", 400);
    }
    receivedCents = record.receivedCents;
  } else if (record.receivedCents !== undefined && record.receivedCents !== null) {
    if (
      typeof record.receivedCents !== "number" ||
      !Number.isSafeInteger(record.receivedCents) ||
      record.receivedCents < 0 ||
      record.receivedCents > MAX_PAYMENT_CENTS
    ) {
      throw new AccessError("ยอดโอนไม่ถูกต้อง", 400);
    }
    receivedCents = record.receivedCents;
  }

  return { method, receivedCents, transferRef };
}

export async function POST(req: Request) {
  const ctx = createRequestContext(req, "/api/staff/orders");
  try {
    assertSameOrigin(req);
    const { store, user } = await requireStoreAccess(["owner", "cashier"]);
    assertStoreAllowsOperations(store);
    const body = await readLimitedJson(req, ORDER_BODY_BYTES);
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      throw new AccessError("ข้อมูลคำขอไม่ถูกต้อง", 400);
    }

    const rawChannel = body.channel === undefined ? "takeaway" : body.channel;
    if (rawChannel !== "takeaway" && rawChannel !== "dine_in") {
      throw new AccessError("ช่องทางการสั่งอาหารไม่ถูกต้อง", 400);
    }
    const channel: "takeaway" | "dine_in" = rawChannel;

    const requestKey = body.requestId;
    if (requestKey !== undefined && (typeof requestKey !== "string" || !UUID_V4_RE.test(requestKey))) {
      throw new AccessError("รหัสส่งออเดอร์ไม่ถูกต้อง", 400);
    }

    const items = body.items;
    if (
      !Array.isArray(items) ||
      items.length === 0 ||
      items.length > 50 ||
      items.some(
        (item) =>
          !item ||
          typeof item !== "object" ||
          typeof item.menuItemId !== "string" ||
          !UUID_RE.test(item.menuItemId) ||
          !Number.isInteger(item.quantity) ||
          item.quantity < 1 ||
          item.quantity > 99 ||
          (item.specialInstruction != null &&
            (typeof item.specialInstruction !== "string" || item.specialInstruction.length > 300)) ||
          !isValidRequestedOptionIds(item.selectedOptionIds)
      )
    ) {
      throw new AccessError("รายการอาหารหรือจำนวนไม่ถูกต้อง", 400);
    }
    const validatedItems = items as StaffOrderItemInput[];

    if (
      body.customerNote != null &&
      (typeof body.customerNote !== "string" || body.customerNote.length > 500)
    ) {
      throw new AccessError("หมายเหตุยาวเกินไป", 400);
    }
    const customerNote = body.customerNote?.trim() || null;

    const payNow = parsePayNow(body.payNow, channel);

    let tableNumber: number | null = null;
    let autoOpenTable = true;
    if (channel === "dine_in") {
      if (
        !Number.isInteger(body.tableNumber) ||
        body.tableNumber < 1 ||
        body.tableNumber > MAX_LEGACY_TABLE_NUMBER
      ) {
        throw new AccessError("หมายเลขโต๊ะไม่ถูกต้อง", 400);
      }
      if (body.autoOpenTable !== undefined && typeof body.autoOpenTable !== "boolean") {
        throw new AccessError("ตัวเลือกเปิดโต๊ะอัตโนมัติไม่ถูกต้อง", 400);
      }
      tableNumber = body.tableNumber;
      autoOpenTable = body.autoOpenTable !== false;
    }

    const requestHash = requestKey
      ? createHash("sha256")
          .update(
            JSON.stringify({
              channel,
              tableNumber,
              customerNote,
              items: validatedItems.map((item) => {
                const optKey = optionSelectionKey(item.selectedOptionIds);
                return {
                  menuItemId: item.menuItemId.toLowerCase(),
                  quantity: item.quantity,
                  specialInstruction: item.specialInstruction?.trim() || null,
                  ...(optKey ? { selectedOptionIds: optKey } : {}),
                };
              }),
              payNow: payNow
                ? {
                    method: payNow.method,
                    receivedCents: payNow.receivedCents,
                    transferRef: payNow.transferRef,
                  }
                : null,
            })
          )
          .digest("hex")
      : null;

    const data = await db.transaction(async (tx) => {
      const resolveLines = async () => {
        const menuIds = [...new Set(validatedItems.map((item) => item.menuItemId))];
        const menu = await tx
          .select()
          .from(menuItems)
          .where(and(eq(menuItems.storeId, store.id), inArray(menuItems.id, menuIds)));

        const lines = validatedItems.map((item) => {
          const product = menu.find((entry) => entry.id === item.menuItemId);
          if (!product || !product.isAvailable) {
            throw new AccessError("บางเมนูไม่มีในร้านหรือหมดแล้ว กรุณาเลือกใหม่", 400);
          }
          const { selectedOptions, deltaCents } = resolveSelectedOptions(
            normalizeMenuOptionGroups(product.optionGroups),
            item.selectedOptionIds
          );
          const effectiveUnitCents = bahtToCents(product.price) + deltaCents;
          if (
            !Number.isSafeInteger(effectiveUnitCents) ||
            effectiveUnitCents < 0 ||
            effectiveUnitCents > MAX_PAYMENT_CENTS
          ) {
            throw new AccessError("ยอดสั่งอาหารสูงเกินกำหนดที่ระบบรับชำระได้", 400);
          }
          return {
            menuItemId: product.id,
            menuName: product.name,
            unitPrice: (effectiveUnitCents / 100).toFixed(2),
            quantity: item.quantity,
            specialInstruction: item.specialInstruction?.trim() || null,
            selectedOptions,
          };
        });

        const cents = lines.reduce(
          (sum, line) => sum + bahtToCents(line.unitPrice) * line.quantity,
          0
        );
        if (!Number.isSafeInteger(cents) || cents > MAX_PAYMENT_CENTS) {
          throw new AccessError("ยอดสั่งอาหารสูงเกินกำหนดที่ระบบรับชำระได้", 400);
        }
        return { lines, cents };
      };

      if (channel === "takeaway") {
        const now = new Date();
        const bangkokDay = bangkokDateKey(now);
        const bangkokDayStartUtc = new Date(
          Date.parse(bangkokDay + "T00:00:00Z") - BANGKOK_OFFSET_MS
        );
        await tx.execute(
          sql`select pg_advisory_xact_lock(hashtextextended(${"scansip:takeaway-queue:" + store.id + ":" + bangkokDay}, 0))`
        );

        if (requestKey) {
          const existing = await tx.query.orders.findFirst({
            where: and(
              eq(orders.storeId, store.id),
              eq(orders.channel, "takeaway"),
              eq(orders.requestKey, requestKey)
            ),
            with: { items: true },
          });
          if (existing) {
            if (existing.requestHash !== requestHash) {
              throw new AccessError("ข้อมูลการส่งครั้งนี้ไม่ตรงกับออเดอร์เดิม กรุณาตรวจสอบอีกครั้ง", 409);
            }
            const existingBill = billIdentity(existing);
            const existingPayment = existing.paymentId
              ? await tx.query.billPayments.findFirst({
                  where: and(eq(billPayments.id, existing.paymentId), eq(billPayments.storeId, store.id)),
                })
              : null;
            return {
              ...existing,
              billId: existingBill.id,
              billNumber: existingBill.number,
              items: existing.items.map((item) => ({
                ...item,
                selectedOptions: normalizeSelectedOptions(item.selectedOptions),
              })),
              payment: existingPayment ?? null,
              sessionToken: undefined,
              requestKey: undefined,
              requestHash: undefined,
            };
          }
        }

        const { lines, cents } = await resolveLines();

        let receivedCents = 0;
        let changeCents = 0;
        if (payNow) {
          if (payNow.method === "cash") {
            if (
              payNow.receivedCents === null ||
              payNow.receivedCents < cents ||
              payNow.receivedCents > MAX_PAYMENT_CENTS
            ) {
              throw new AccessError("เงินสดต้องไม่น้อยกว่ายอดบิล", 400);
            }
            receivedCents = payNow.receivedCents;
            changeCents = receivedCents - cents;
          } else {
            if (payNow.receivedCents !== null && payNow.receivedCents !== cents) {
              throw new AccessError("ยอดโอนต้องตรงกับยอดบิล", 400);
            }
            receivedCents = cents;
            changeCents = 0;
          }

          if (payNow.transferRef) {
            const duplicate = await tx.query.billPayments.findFirst({
              where: and(
                eq(billPayments.storeId, store.id),
                eq(billPayments.transferRef, payNow.transferRef)
              ),
            });
            if (duplicate) {
              throw new AccessError(
                "เลขอ้างอิงการโอนนี้ถูกใช้ปิดบิลอื่นในร้านแล้ว กรุณาตรวจสอบสลิปอีกครั้ง",
                409
              );
            }
          }
        }

        const todayCount = await tx.$count(
          orders,
          and(
            eq(orders.storeId, store.id),
            eq(orders.channel, "takeaway"),
            gte(orders.createdAt, bangkokDayStartUtc)
          )
        );
        const queueLabel = "T" + String(todayCount + 1).padStart(2, "0");
        const sessionToken = "tw_" + randomBytes(12).toString("hex");

        const [order] = await tx
          .insert(orders)
          .values({
            storeId: store.id,
            tableId: null,
            tableNumber: null,
            channel: "takeaway",
            queueLabel,
            sessionToken,
            servingRequired: true,
            orderNumber: "#" + randomUUID().slice(0, 8).toUpperCase(),
            requestKey: requestKey ?? null,
            requestHash,
            status: "pending",
            paymentStatus: payNow ? "paid" : "unpaid",
            totalAmount: (cents / 100).toFixed(2),
            customerNote,
            createdAt: now,
            updatedAt: now,
          })
          .returning();

        const bill = billIdentity({
          id: order.id,
          storeId: store.id,
          tableNumber: null,
          sessionToken,
          channel: "takeaway",
          queueLabel,
        });

        let receipt: typeof billPayments.$inferSelect | null = null;
        if (payNow) {
          const [createdReceipt] = await tx
            .insert(billPayments)
            .values({
              storeId: store.id,
              billId: bill.id,
              method: payNow.method,
              amountCents: cents,
              receivedCents,
              changeCents,
              transferRef: payNow.transferRef,
              receivedBy: user.id,
            })
            .returning();
          receipt = createdReceipt;
          await tx
            .update(orders)
            .set({ paymentId: createdReceipt.id, updatedAt: new Date() })
            .where(and(eq(orders.id, order.id), eq(orders.storeId, store.id)));
        }

        const savedItems = await tx
          .insert(orderItems)
          .values(lines.map((line) => ({ ...line, orderId: order.id })))
          .returning();

        return {
          ...order,
          paymentId: receipt?.id ?? order.paymentId ?? null,
          billId: bill.id,
          billNumber: bill.number,
          items: savedItems.map((item) => ({
            ...item,
            selectedOptions: normalizeSelectedOptions(item.selectedOptions),
          })),
          payment: receipt,
          sessionToken: undefined,
          requestKey: undefined,
          requestHash: undefined,
        };
      }

      // Dine-in counter order: follow the exact store -> table lock hierarchy.
      const [lockedStore] = await tx
        .select()
        .from(stores)
        .where(eq(stores.id, store.id))
        .for("share");
      if (!lockedStore) {
        throw new AccessError("ไม่พบร้านค้า", 404);
      }
      let [table] = await tx
        .select()
        .from(tables)
        .where(and(eq(tables.storeId, store.id), eq(tables.tableNumber, tableNumber!)))
        .for("update");
      if (!table) {
        throw new AccessError("ไม่พบโต๊ะนี้ กรุณาโหลดผังโต๊ะใหม่", 404);
      }

      if (table.status !== "occupied" || !table.currentSessionToken) {
        if (autoOpenTable) {
          assertTableWithinPlanQuota(lockedStore, table.tableNumber);
          const [opened] = await tx
            .update(tables)
            .set({
              status: "occupied",
              currentSessionToken: "tk_" + randomBytes(16).toString("hex"),
              sessionStartedAt: new Date(),
              currentQrToken: "qr_" + randomBytes(32).toString("hex"),
              qrExpiresAt: new Date(Date.now() + CUSTOMER_QR_LIFETIME_MS),
            })
            .where(eq(tables.id, table.id))
            .returning();
          table = opened;
        } else {
          throw new AccessError("กรุณาเปิดโต๊ะก่อนสั่งอาหารให้โต๊ะนี้", 409);
        }
      }

      const roundToken = table.currentSessionToken!;
      if (requestKey) {
        const existing = await tx.query.orders.findFirst({
          where: and(
            eq(orders.storeId, store.id),
            eq(orders.tableNumber, tableNumber!),
            eq(orders.sessionToken, roundToken),
            eq(orders.requestKey, requestKey)
          ),
          with: { items: true },
        });
        if (existing) {
          if (existing.requestHash !== requestHash) {
            throw new AccessError("ข้อมูลการส่งครั้งนี้ไม่ตรงกับออเดอร์เดิม กรุณาตรวจสอบอีกครั้ง", 409);
          }
          const existingBill = billIdentity(existing);
          return {
            ...existing,
            billId: existingBill.id,
            billNumber: existingBill.number,
            items: existing.items.map((item) => ({
              ...item,
              selectedOptions: normalizeSelectedOptions(item.selectedOptions),
            })),
            sessionToken: undefined,
            requestKey: undefined,
            requestHash: undefined,
          };
        }
      }

      const { lines, cents } = await resolveLines();
      const roundUnpaid = await tx
        .select({ totalAmount: orders.totalAmount })
        .from(orders)
        .where(
          and(
            eq(orders.storeId, store.id),
            eq(orders.tableNumber, tableNumber!),
            eq(orders.sessionToken, roundToken),
            ne(orders.status, "cancelled"),
            eq(orders.paymentStatus, "unpaid")
          )
        );
      const existingUnpaidCents = roundUnpaid.reduce(
        (sum, row) => sum + bahtToCents(row.totalAmount),
        0
      );
      if (existingUnpaidCents + cents > MAX_PAYMENT_CENTS) {
        throw new AccessError(
          "ยอดค้างชำระของรอบโต๊ะเกินเพดานที่ระบบรับชำระได้ กรุณาชำระบิลก่อนสั่งเพิ่ม",
          400
        );
      }

      const [order] = await tx
        .insert(orders)
        .values({
          storeId: store.id,
          tableId: table.id,
          tableNumber: tableNumber!,
          channel: "dine_in",
          queueLabel: null,
          sessionToken: roundToken,
          servingRequired: true,
          orderNumber: "#" + randomUUID().slice(0, 8).toUpperCase(),
          requestKey: requestKey ?? null,
          requestHash,
          status: "pending",
          paymentStatus: "unpaid",
          totalAmount: (cents / 100).toFixed(2),
          customerNote,
        })
        .returning();

      const savedItems = await tx
        .insert(orderItems)
        .values(lines.map((line) => ({ ...line, orderId: order.id })))
        .returning();
      const bill = billIdentity(order);

      return {
        ...order,
        billId: bill.id,
        billNumber: bill.number,
        items: savedItems.map((item) => ({
          ...item,
          selectedOptions: normalizeSelectedOptions(item.selectedOptions),
        })),
        sessionToken: undefined,
        requestKey: undefined,
        requestHash: undefined,
      };
    });

    logAuditEvent("order.staff_created", {
      requestId: ctx.requestId,
      storeId: store.id,
      actorId: user.id,
      targetId: data.id,
      detail: {
        channel,
        tableNumber: data.tableNumber,
        queueLabel: data.queueLabel ?? null,
        paidNow: Boolean(payNow),
        itemCount: data.items.length,
      },
    });

    return NextResponse.json({ success: true, data }, { status: 201, headers: PRIVATE_HEADERS });
  } catch (error) {
    if (pgErrorCode(error) === "23505") {
      return NextResponse.json(
        {
          success: false,
          error: "เลขอ้างอิงการโอนนี้ถูกใช้ปิดบิลอื่นในร้านแล้ว กรุณาตรวจสอบสลิปอีกครั้ง",
        },
        { status: 409, headers: { ...PRIVATE_HEADERS, "X-Request-Id": ctx.requestId } }
      );
    }
    return apiError(error, ctx);
  }
}
