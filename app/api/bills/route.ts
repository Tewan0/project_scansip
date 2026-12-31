import { NextResponse } from "next/server";
import { and, desc, eq, inArray, isNull, ne, or } from "drizzle-orm";
import { db } from "@/db";
import { orders, orderItems, tables, billPayments } from "@/db/schema";
import { requireStoreAccess, AccessError, apiError } from "@/lib/auth";
import { createRequestContext } from "@/lib/observability";
import { billIdentity, buildBills, buildBillIndex } from "@/lib/bills-server";
import { normalizeSelectedOptions } from "@/lib/menu-options";
import { MAX_LEGACY_TABLE_NUMBER } from "@/lib/table-settings";

const MAX_BILL_INDEX_ORDERS = 10_000;

function isValidIsoDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

export async function GET(req: Request) {
  const ctx = createRequestContext(req, "/api/bills");
  try {
    const { store } = await requireStoreAccess(["owner", "cashier"]);
    const search = new URL(req.url).searchParams;
    const view = search.get("view") || "current", table = search.get("table"), date = search.get("date");
    const scope = search.get("scope") || "all";
    const page = Number(search.get("page") || 1);
    if (!["current", "history"].includes(view) || !["all", "active"].includes(scope) || !Number.isInteger(page) || page < 1 || page > 100000 ||
      (table && (!/^\d+$/.test(table) || Number(table) < 1 || Number(table) > MAX_LEGACY_TABLE_NUMBER)) ||
      (date && !isValidIsoDate(date))) throw new AccessError("ตัวกรองบิลไม่ถูกต้อง", 400);
    const indexColumns = {
      id: true,
      storeId: true,
      tableNumber: true,
      sessionToken: true,
      channel: true,
      queueLabel: true,
      status: true,
      paymentStatus: true,
      servingRequired: true,
      deliveredAt: true,
      createdAt: true,
    } as const;
    // Frontdesk polling passes scope=active to read only occupied-table rounds
    // and active takeaway orders instead of scanning closed bill history every few seconds.
    const activeOnly = scope === "active" && view === "current";
    let floor: (typeof tables.$inferSelect)[];
    let tickets: Pick<
      typeof orders.$inferSelect,
      | "id"
      | "storeId"
      | "tableNumber"
      | "sessionToken"
      | "channel"
      | "queueLabel"
      | "status"
      | "paymentStatus"
      | "servingRequired"
      | "deliveredAt"
      | "createdAt"
    >[];
    if (activeOnly) {
      floor = await db.query.tables.findMany({ where: eq(tables.storeId, store.id) });
      const activeTokens = floor
        .filter((row) => row.status === "occupied" && Boolean(row.currentSessionToken))
        .map((row) => row.currentSessionToken!);
      const occupiedPredicate = activeTokens.length
        ? and(
            inArray(orders.sessionToken, activeTokens),
            table ? eq(orders.tableNumber, Number(table)) : undefined,
          )
        : undefined;
      const activeTakeawayPredicate = !table
        ? and(
            eq(orders.channel, "takeaway"),
            ne(orders.status, "cancelled"),
            or(
              eq(orders.paymentStatus, "unpaid"),
              inArray(orders.status, ["pending", "preparing"]),
              and(eq(orders.servingRequired, true), isNull(orders.deliveredAt)),
            ),
          )
        : undefined;
      const activePredicates = [occupiedPredicate, activeTakeawayPredicate].filter(Boolean);
      tickets = activePredicates.length
        ? await db.query.orders.findMany({
            columns: indexColumns,
            where: and(
              eq(orders.storeId, store.id),
              activePredicates.length === 1 ? activePredicates[0] : or(...activePredicates),
            ),
            limit: MAX_BILL_INDEX_ORDERS,
          })
        : [];
    } else {
      // Read round metadata before pagination with an upper safety bound so
      // unbounded historical growth cannot exhaust memory.
      [tickets, floor] = await Promise.all([
        db.query.orders.findMany({
          columns: indexColumns,
          where: and(eq(orders.storeId, store.id), table ? eq(orders.tableNumber, Number(table)) : undefined),
          orderBy: [desc(orders.createdAt)],
          limit: MAX_BILL_INDEX_ORDERS,
        }),
        db.query.tables.findMany({ where: eq(tables.storeId, store.id) }),
      ]);
    }
    const bills = buildBillIndex(tickets, floor).filter((bill) => {
      if (table && bill.tableNumber !== Number(table)) return false;
      const timestamp = bill.openedAt || bill.firstOrderedAt;
      return !date || (timestamp && new Date(timestamp).toLocaleDateString("en-CA", { timeZone: "Asia/Bangkok" }) === date);
    });
    const currentCount = bills.filter((bill) => bill.current).length;
    const historyCount = bills.length - currentCount;
    const filtered = bills.filter((bill) => bill.current === (view === "current"));
    const pageCount = Math.max(1, Math.ceil(filtered.length / 20));
    const selected = filtered.slice((page - 1) * 20, page * 20);
    const selectedIds = new Set(selected.map((bill) => bill.id));
    // Fetch complete orders for every selected round (not just order IDs within the
    // 10k index window) so a bill sitting on the index boundary is never truncated mid-bill.
    const roundKeys = new Map<string, { tableNumber: number | null; sessionToken: string }>();
    const legacyOrderIds: string[] = [];
    for (const row of tickets) {
      const billId = billIdentity(row).id;
      if (!selectedIds.has(billId)) continue;
      if (row.sessionToken) roundKeys.set(billId, { tableNumber: row.tableNumber, sessionToken: row.sessionToken });
      else legacyOrderIds.push(row.id);
    }
    const roundConditions = [...roundKeys.values()].map(({ tableNumber, sessionToken }) =>
      and(
        tableNumber === null ? isNull(orders.tableNumber) : eq(orders.tableNumber, tableNumber),
        eq(orders.sessionToken, sessionToken),
      )
    );
    const detailPredicates = [
      ...(legacyOrderIds.length ? [inArray(orders.id, legacyOrderIds)] : []),
      ...roundConditions,
    ];
    const detailed = detailPredicates.length ? await db.query.orders.findMany({
      where: and(eq(orders.storeId, store.id), detailPredicates.length === 1 ? detailPredicates[0] : or(...detailPredicates)),
    }) : [];
    const data = buildBills(detailed, floor).filter((bill) => selectedIds.has(bill.id));
    const detailOrderIds = detailed.map((order) => order.id);
    const [payments, items] = await Promise.all([
      data.length
        ? db.query.billPayments.findMany({ where: and(eq(billPayments.storeId, store.id), inArray(billPayments.billId, data.map((bill) => bill.id))) })
        : Promise.resolve([] as (typeof billPayments.$inferSelect)[]),
      detailOrderIds.length
        ? db.query.orderItems.findMany({ where: inArray(orderItems.orderId, detailOrderIds) })
        : Promise.resolve([] as (typeof orderItems.$inferSelect)[]),
    ]);
    const paymentsByBill = new Map<string, (typeof billPayments.$inferSelect)[]>();
    for (const payment of payments) {
      const list = paymentsByBill.get(payment.billId);
      if (list) list.push(payment);
      else paymentsByBill.set(payment.billId, [payment]);
    }
    for (const bill of data) {
      bill.payments = (paymentsByBill.get(bill.id) ?? [])
        .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
        .map(({ id, method, amountCents, receivedCents, changeCents, transferRef, createdAt }) => ({
          id, method, amountCents, receivedCents, changeCents,
          transferRef: transferRef ?? null,
          createdAt: createdAt.toISOString(),
        }));
    }
    const itemsByOrder = new Map<string, (typeof orderItems.$inferSelect)[]>();
    for (const item of items) {
      const list = itemsByOrder.get(item.orderId);
      if (list) list.push(item);
      else itemsByOrder.set(item.orderId, [item]);
    }
    for (const bill of data) {
      for (const order of bill.orders) {
        order.items = (itemsByOrder.get(order.id) ?? [])
          .map(({ id, menuName, quantity, unitPrice, specialInstruction, selectedOptions, status }) => ({
            id,
            menuName,
            quantity,
            unitPrice,
            specialInstruction,
            selectedOptions: normalizeSelectedOptions(selectedOptions),
            status,
          }));
      }
    }
    const truncated = !activeOnly && tickets.length >= MAX_BILL_INDEX_ORDERS;
    return NextResponse.json({
      success: true,
      data,
      store: {
        name: store.name,
        address: store.address ?? null,
        contactPhone: store.contactPhone ?? null,
      },
      currentCount,
      historyCount,
      totalCount: filtered.length,
      page,
      pageCount,
      truncated,
    }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) { return apiError(error, ctx); }
}
