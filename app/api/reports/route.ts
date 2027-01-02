import { NextResponse } from "next/server";
import { db } from "@/db";
import { billPayments, categories, menuItems, orders } from "@/db/schema";
import { and, eq, desc, gte, lt } from "drizzle-orm";
import { requireStoreAccess, AccessError, apiError } from "@/lib/auth";
import { createRequestContext } from "@/lib/observability";
import { BANGKOK_OFFSET_MS, bangkokDateKey, bangkokMonthKey, toBangkokDate } from "@/lib/bangkok-time";
import { PRIVATE_HEADERS } from "@/lib/http";
import { bahtToCents, centsToBahtNumber } from "@/lib/money";
import { summarizeReceipts } from "@/lib/receipt-report";
import type { OrderDetailEntry } from "@/lib/report-export";
import { resolveEffectivePlan } from "@/lib/store-governance";

const MAX_REPORT_ORDERS = 20_000;
const MAX_EXPORT_ORDER_DETAILS = 5_000;
const VALID_RANGES = ["today", "7d", "month", "month-1", "month-2", "month-3", "3m", "12m"] as const;
const YM_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const UNCATEGORIZED_LABEL = "ไม่ระบุหมวดหมู่";

const ORDER_STATUS_LABELS: Record<string, string> = {
  pending: "รอดำเนินการ",
  preparing: "กำลังเตรียม",
  served: "เสิร์ฟแล้ว",
  completed: "เสร็จสิ้น",
  cancelled: "ยกเลิก",
};

const PAYMENT_STATUS_LABELS: Record<string, string> = {
  unpaid: "ยังไม่ชำระ",
  paid: "ชำระแล้ว",
  refunded: "คืนเงินแล้ว",
};

const PAYMENT_METHOD_LABELS: Record<"cash" | "transfer", string> = {
  cash: "เงินสด",
  transfer: "เงินโอน",
};

type Bucket = {
  dayLabel: string;
  dateStr: string;
  amountCents: number;
  orderCount: number;
  itemQty: number;
};

type ReportOrderRow = {
  id: string;
  status: string;
  paymentStatus: string;
  totalAmount: string;
  createdAt: Date | string;
  orderNumber?: string | null;
  tableNumber?: number | null;
  channel?: "dine_in" | "takeaway" | null;
  queueLabel?: string | null;
  paymentId?: string | null;
  customerNote?: string | null;
  cancellationReason?: string | null;
  items?: {
    menuItemId?: string | null;
    menuName: string;
    quantity: number;
    unitPrice: string;
  }[];
};

type ReportPaymentRow = {
  id?: string;
  method: "cash" | "transfer";
  amountCents: number;
  createdAt: Date;
  transferRef?: string | null;
};

export async function GET(req: Request) {
  const ctx = createRequestContext(req, "/api/reports");
  try {
    const { store } = await requireStoreAccess(["owner"]);
    const { searchParams } = new URL(req.url);
    const rawRange = searchParams.get("range");
    const rawYm = searchParams.get("ym");
    const includeOrders = searchParams.get("includeOrders") === "1";

    // Shift to Bangkok calendar time; use UTC accessors so server timezone cannot change the day.
    const nowInstant = new Date();
    const now = toBangkokDate(nowInstant.getTime());

    // Validate syntax and rolling 12-month window FIRST (400) before plan entitlement check (403).
    let ym: string | null = null;
    let responseRange: string;
    if (rawYm !== null) {
      if (rawRange !== null && rawRange !== "" && rawRange !== "ym") {
        throw new AccessError("ช่วงเวลารายงานไม่ถูกต้อง", 400);
      }
      if (!YM_RE.test(rawYm)) {
        throw new AccessError("รูปแบบเดือนไม่ถูกต้อง (ต้องเป็น YYYY-MM)", 400);
      }
      const targetY = Number(rawYm.slice(0, 4));
      const targetM = Number(rawYm.slice(5, 7));
      const monthDiff = (now.getUTCFullYear() - targetY) * 12 + (now.getUTCMonth() + 1 - targetM);
      if (monthDiff < 0 || monthDiff > 11) {
        throw new AccessError("ดูรายงานย้อนหลังได้สูงสุด 12 เดือนล่าสุดเท่านั้น", 400);
      }
      ym = rawYm;
      responseRange = `ym:${rawYm}`;
    } else {
      const range = rawRange ? rawRange : "7d";
      if (!(VALID_RANGES as readonly string[]).includes(range)) {
        throw new AccessError("ช่วงเวลารายงานไม่ถูกต้อง", 400);
      }
      responseRange = range;
    }

    const effectivePlan = resolveEffectivePlan(store, nowInstant);
    const extendedAllowed = effectivePlan !== "free";
    if (!extendedAllowed && (Boolean(ym) || (responseRange !== "today" && responseRange !== "7d"))) {
      throw new AccessError(
        "แพ็กเกจ Free ดูและดาวน์โหลดรายงานได้เฉพาะวันนี้และ 7 วันล่าสุด กรุณาอัปเกรดเป็น Starter หรือ Pro เพื่อดูรายงานย้อนหลัง 12 เดือน",
        403
      );
    }

    const thaiDays = ["อา.", "จ.", "อ.", "พ.", "พฤ.", "ศ.", "ส."];
    const thaiMonths = [
      "ม.ค.", "ก.พ.", "มี.ค.", "เม.ย.", "พ.ค.", "มิ.ย.",
      "ก.ค.", "ส.ค.", "ก.ย.", "ต.ค.", "พ.ย.", "ธ.ค.",
    ];
    const thaiFullMonths = [
      "มกราคม", "กุมภาพันธ์", "มีนาคม", "เมษายน", "พฤษภาคม", "มิถุนายน",
      "กรกฎาคม", "สิงหาคม", "กันยายน", "ตุลาคม", "พฤศจิกายน", "ธันวาคม",
    ];

    const mapBuckets = new Map<string, Bucket>();
    let startDate: Date;
    let endDate: Date;
    const isMonthly = !ym && (responseRange === "3m" || responseRange === "12m");

    if (ym) {
      const targetYear = Number(ym.slice(0, 4));
      const targetMonth = Number(ym.slice(5, 7)) - 1;
      const isCurrentMonth =
        targetYear === now.getUTCFullYear() && targetMonth === now.getUTCMonth();
      const lastDay = isCurrentMonth
        ? now.getUTCDate()
        : new Date(Date.UTC(targetYear, targetMonth + 1, 0)).getUTCDate();

      startDate = new Date(Date.UTC(targetYear, targetMonth, 1, 0, 0, 0, 0));
      endDate = new Date(Date.UTC(targetYear, targetMonth, lastDay, 23, 59, 59, 999));

      for (let day = 1; day <= lastDay; day++) {
        const d = new Date(Date.UTC(targetYear, targetMonth, day));
        const key = d.toISOString().slice(0, 10);
        mapBuckets.set(key, {
          dayLabel: `${day}`,
          dateStr: key,
          amountCents: 0,
          orderCount: 0,
          itemQty: 0,
        });
      }
    } else if (responseRange === "today") {
      startDate = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 0, 0, 0, 0));
      endDate = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 23, 59, 59, 999));
      const key = startDate.toISOString().slice(0, 10);
      mapBuckets.set(key, {
        dayLabel: thaiDays[startDate.getUTCDay()],
        dateStr: key,
        amountCents: 0,
        orderCount: 0,
        itemQty: 0,
      });
    } else if (responseRange === "7d") {
      startDate = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - 6, 0, 0, 0, 0));
      endDate = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 23, 59, 59, 999));

      for (let i = 6; i >= 0; i--) {
        const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - i));
        const key = d.toISOString().slice(0, 10);
        mapBuckets.set(key, {
          dayLabel: thaiDays[d.getUTCDay()],
          dateStr: key,
          amountCents: 0,
          orderCount: 0,
          itemQty: 0,
        });
      }
    } else if (responseRange === "month") {
      startDate = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1, 0, 0, 0, 0));
      const lastDay = now.getUTCDate();
      endDate = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), lastDay, 23, 59, 59, 999));

      for (let day = 1; day <= lastDay; day++) {
        const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), day));
        const key = d.toISOString().slice(0, 10);
        mapBuckets.set(key, {
          dayLabel: `${day}`,
          dateStr: key,
          amountCents: 0,
          orderCount: 0,
          itemQty: 0,
        });
      }
    } else if (responseRange === "month-1" || responseRange === "month-2" || responseRange === "month-3") {
      const monthOffset = responseRange === "month-1" ? 1 : responseRange === "month-2" ? 2 : 3;
      const targetYear = now.getUTCMonth() - monthOffset < 0 ? now.getUTCFullYear() - 1 : now.getUTCFullYear();
      const targetMonth = (now.getUTCMonth() - monthOffset + 12) % 12;
      const daysInTargetMonth = new Date(Date.UTC(targetYear, targetMonth + 1, 0)).getUTCDate();

      startDate = new Date(Date.UTC(targetYear, targetMonth, 1, 0, 0, 0, 0));
      endDate = new Date(Date.UTC(targetYear, targetMonth, daysInTargetMonth, 23, 59, 59, 999));

      for (let day = 1; day <= daysInTargetMonth; day++) {
        const d = new Date(Date.UTC(targetYear, targetMonth, day));
        const key = d.toISOString().slice(0, 10);
        mapBuckets.set(key, {
          dayLabel: `${day}`,
          dateStr: key,
          amountCents: 0,
          orderCount: 0,
          itemQty: 0,
        });
      }
    } else if (responseRange === "3m" || responseRange === "12m") {
      const monthCount = responseRange === "12m" ? 12 : 3;
      const maxOffset = monthCount - 1;
      startDate = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - maxOffset, 1, 0, 0, 0, 0));
      endDate = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 23, 59, 59, 999));

      for (let monthOffset = maxOffset; monthOffset >= 0; monthOffset--) {
        const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - monthOffset, 1));
        const yyyy = d.getUTCFullYear();
        const key = d.toISOString().slice(0, 7);
        mapBuckets.set(key, {
          dayLabel: `${thaiMonths[d.getUTCMonth()]} ${yyyy}`,
          dateStr: `${thaiFullMonths[d.getUTCMonth()]} ${yyyy}`,
          amountCents: 0,
          orderCount: 0,
          itemQty: 0,
        });
      }
    } else {
      startDate = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - 6, 0, 0, 0, 0));
      endDate = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 23, 59, 59, 999));
      for (let i = 6; i >= 0; i--) {
        const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - i));
        const key = d.toISOString().slice(0, 10);
        mapBuckets.set(key, {
          dayLabel: thaiDays[d.getUTCDay()],
          dateStr: key,
          amountCents: 0,
          orderCount: 0,
          itemQty: 0,
        });
      }
    }

    // Range dates above represent Bangkok wall-clock time. Convert to actual UTC
    // instants and use an exclusive end so sub-millisecond timestamps are included.
    const rangeStart = new Date(startDate.getTime() - BANGKOK_OFFSET_MS);
    const rangeEndExclusive = new Date(endDate.getTime() + 1 - BANGKOK_OFFSET_MS);

    const [payments, allOrders, storeMenuItems, storeCategories] = await Promise.all([
      includeOrders
        ? db.query.billPayments.findMany({
            columns: { id: true, method: true, amountCents: true, createdAt: true, transferRef: true },
            where: and(
              eq(billPayments.storeId, store.id),
              gte(billPayments.createdAt, rangeStart),
              lt(billPayments.createdAt, rangeEndExclusive),
            ),
          })
        : db.query.billPayments.findMany({
            columns: { method: true, amountCents: true, createdAt: true },
            where: and(
              eq(billPayments.storeId, store.id),
              gte(billPayments.createdAt, rangeStart),
              lt(billPayments.createdAt, rangeEndExclusive),
            ),
          }),
      includeOrders
        ? db.query.orders.findMany({
            columns: {
              id: true,
              orderNumber: true,
              tableNumber: true,
              channel: true,
              queueLabel: true,
              status: true,
              paymentStatus: true,
              paymentId: true,
              totalAmount: true,
              customerNote: true,
              cancellationReason: true,
              createdAt: true,
            },
            where: and(
              eq(orders.storeId, store.id),
              gte(orders.createdAt, rangeStart),
              lt(orders.createdAt, rangeEndExclusive),
            ),
            with: { items: { columns: { menuItemId: true, menuName: true, quantity: true, unitPrice: true } } },
            orderBy: [desc(orders.createdAt)],
            limit: MAX_REPORT_ORDERS,
          })
        : db.query.orders.findMany({
            columns: { id: true, status: true, paymentStatus: true, totalAmount: true, createdAt: true },
            where: and(
              eq(orders.storeId, store.id),
              gte(orders.createdAt, rangeStart),
              lt(orders.createdAt, rangeEndExclusive),
            ),
            with: { items: { columns: { menuItemId: true, menuName: true, quantity: true, unitPrice: true } } },
            orderBy: [desc(orders.createdAt)],
            limit: MAX_REPORT_ORDERS,
          }),
      db.query.menuItems.findMany({
        columns: { id: true, name: true, categoryId: true },
        where: eq(menuItems.storeId, store.id),
      }),
      db.query.categories.findMany({
        columns: { id: true, name: true },
        where: eq(categories.storeId, store.id),
      }),
    ]);

    const typedPayments = payments as ReportPaymentRow[];
    const typedOrders = allOrders as ReportOrderRow[];

    const receipts = summarizeReceipts(
      typedPayments,
      Array.from(mapBuckets, ([key, bucket]) => ({ key, dateStr: bucket.dateStr })),
      isMonthly
    );

    const categoryNameById = new Map<string, string>();
    for (const cat of storeCategories) {
      categoryNameById.set(cat.id, cat.name);
    }
    const categoryNameByMenuId = new Map<string, string>();
    const categoryNameByMenuName = new Map<string, string>();
    for (const menu of storeMenuItems) {
      const catName = menu.categoryId ? categoryNameById.get(menu.categoryId) : undefined;
      if (catName) {
        categoryNameByMenuId.set(menu.id, catName);
        if (!categoryNameByMenuName.has(menu.name)) {
          categoryNameByMenuName.set(menu.name, catName);
        }
      }
    }
    const resolveCategoryName = (menuItemId: string | null | undefined, menuName: string): string => {
      if (menuItemId) {
        const byId = categoryNameByMenuId.get(menuItemId);
        if (byId) return byId;
      }
      return categoryNameByMenuName.get(menuName) ?? UNCATEGORIZED_LABEL;
    };

    // Lookup map for safe payment metadata when detailed orders are requested.
    const paymentMetaById = new Map<string, { method: "cash" | "transfer"; transferRef: string | null }>();
    if (includeOrders) {
      for (const p of typedPayments) {
        if (p.id) {
          paymentMetaById.set(p.id, {
            method: p.method,
            transferRef: p.transferRef ?? null,
          });
        }
      }
    }

    const itemAgg = new Map<string, { name: string; categoryName: string; qty: number; revenueCents: number }>();
    const categoryAgg = new Map<string, { name: string; qty: number; revenueCents: number }>();

    let totalRevenueCents = 0;
    let totalOrdersCount = 0;
    let totalItemQty = 0;
    let unpaidOrdersCount = 0;
    let unpaidAmountCents = 0;
    let cancelledOrdersCount = 0;
    let cancelledAmountCents = 0;
    let totalMenuRevenueCents = 0;

    const orderDetails: OrderDetailEntry[] = [];
    let orderDetailsTruncated = false;

    for (const o of typedOrders) {
      const orderDate = toBangkokDate(o.createdAt);
      if (orderDate < startDate || orderDate > endDate) continue;

      const amtCents = bahtToCents(o.totalAmount);
      const itemsList = Array.isArray(o.items) ? o.items : [];
      const orderQty = itemsList.reduce((acc, it) => acc + (Number(it.quantity) || 1), 0);

      if (includeOrders) {
        if (orderDetails.length < MAX_EXPORT_ORDER_DETAILS) {
          const paymentMeta = o.paymentId ? paymentMetaById.get(o.paymentId) : undefined;
          const paymentStatus = o.paymentStatus ?? "unpaid";
          const createdIso = new Date(o.createdAt).toISOString();
          const bkkIso = orderDate.toISOString();
          orderDetails.push({
            createdAt: createdIso,
            dateStr: bkkIso.slice(0, 10),
            timeStr: bkkIso.slice(11, 19),
            orderNumber: o.orderNumber ?? "",
            tableNumber: typeof o.tableNumber === "number" ? o.tableNumber : null,
            channel: o.channel === "takeaway" ? "takeaway" : "dine_in",
            queueLabel: o.queueLabel ?? null,
            status: o.status,
            statusLabel: ORDER_STATUS_LABELS[o.status] ?? o.status,
            paymentStatus,
            paymentStatusLabel: PAYMENT_STATUS_LABELS[paymentStatus] ?? paymentStatus,
            paymentMethod: paymentMeta?.method ?? null,
            paymentMethodLabel: paymentMeta ? PAYMENT_METHOD_LABELS[paymentMeta.method] : "",
            transferRef: paymentMeta?.transferRef ?? null,
            itemCount: orderQty,
            itemsSummary: itemsList.map((it) => `${it.menuName} x${Number(it.quantity) || 1}`).join(", "),
            totalAmountCents: amtCents,
            customerNote: o.customerNote ?? null,
            cancellationReason: o.cancellationReason ?? null,
          });
        } else {
          orderDetailsTruncated = true;
        }
      }

      if (o.status === "cancelled") {
        cancelledOrdersCount++;
        cancelledAmountCents += amtCents;
        continue;
      }
      if (o.paymentStatus === "refunded") continue;

      totalOrdersCount++;
      totalRevenueCents += amtCents;
      totalItemQty += orderQty;

      if ((o.paymentStatus ?? "unpaid") === "unpaid") {
        unpaidOrdersCount++;
        unpaidAmountCents += amtCents;
      }

      const key = isMonthly ? bangkokMonthKey(o.createdAt) : bangkokDateKey(o.createdAt);
      const entry = mapBuckets.get(key);
      if (entry) {
        entry.amountCents += amtCents;
        entry.orderCount += 1;
        entry.itemQty += orderQty;
      }

      for (const it of itemsList) {
        const qty = Number(it.quantity) || 1;
        const revCents = bahtToCents(it.unitPrice) * qty;
        const categoryName = resolveCategoryName(it.menuItemId, it.menuName);
        totalMenuRevenueCents += revCents;

        const existingItem = itemAgg.get(it.menuName);
        if (existingItem) {
          existingItem.qty += qty;
          existingItem.revenueCents += revCents;
          if (existingItem.categoryName === UNCATEGORIZED_LABEL && categoryName !== UNCATEGORIZED_LABEL) {
            existingItem.categoryName = categoryName;
          }
        } else {
          itemAgg.set(it.menuName, {
            name: it.menuName,
            categoryName,
            qty,
            revenueCents: revCents,
          });
        }

        const existingCat = categoryAgg.get(categoryName);
        if (existingCat) {
          existingCat.qty += qty;
          existingCat.revenueCents += revCents;
        } else {
          categoryAgg.set(categoryName, {
            name: categoryName,
            qty,
            revenueCents: revCents,
          });
        }
      }
    }

    const totalRevenue = centsToBahtNumber(totalRevenueCents);
    const averageOrderCents = totalOrdersCount > 0 ? Math.round(totalRevenueCents / totalOrdersCount) : 0;
    const salesArray = Array.from(mapBuckets.values());
    const maxAmountCents = Math.max(...salesArray.map((d) => d.amountCents), 100);

    const salesFormatted = salesArray.map((d) => {
      const rawAmount = centsToBahtNumber(d.amountCents);
      return {
        day: d.dayLabel,
        dateStr: d.dateStr,
        amountCents: d.amountCents,
        amount: `฿${rawAmount.toLocaleString("th-TH")}`,
        rawAmount,
        orderCount: d.orderCount,
        itemQty: d.itemQty,
        heightPct: Math.round((d.amountCents / maxAmountCents) * 100),
        highlight: d.amountCents === maxAmountCents && d.amountCents > 0,
      };
    });

    const allItemsList = Array.from(itemAgg.values());
    const topItems = [...allItemsList]
      .sort((a, b) => b.qty - a.qty || b.revenueCents - a.revenueCents)
      .slice(0, 10)
      .map((it) => ({
        name: it.name,
        qty: it.qty,
        revenueCents: it.revenueCents,
        revenue: `฿${(it.revenueCents / 100).toLocaleString("th-TH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
      }));

    const shareDenominator = totalMenuRevenueCents > 0 ? totalMenuRevenueCents : 0;

    const allMenuItems = [...allItemsList]
      .sort((a, b) => b.revenueCents - a.revenueCents || b.qty - a.qty || a.name.localeCompare(b.name, "th"))
      .map((it, idx) => ({
        rank: idx + 1,
        name: it.name,
        categoryName: it.categoryName,
        qty: it.qty,
        avgUnitPriceCents: it.qty > 0 ? Math.round(it.revenueCents / it.qty) : 0,
        revenueCents: it.revenueCents,
        sharePct: shareDenominator > 0 ? Number(((it.revenueCents / shareDenominator) * 100).toFixed(1)) : 0,
      }));

    const categoryBreakdown = Array.from(categoryAgg.values())
      .sort((a, b) => b.revenueCents - a.revenueCents || b.qty - a.qty || a.name.localeCompare(b.name, "th"))
      .map((cat) => ({
        name: cat.name,
        qty: cat.qty,
        revenueCents: cat.revenueCents,
        sharePct: shareDenominator > 0 ? Number(((cat.revenueCents / shareDenominator) * 100).toFixed(1)) : 0,
      }));

    const responseData = {
      range: responseRange,
      ...(ym ? { ym } : {}),
      access: {
        effectivePlan,
        extendedReportsAllowed: extendedAllowed,
      },
      store: {
        name: store.name ?? "",
        slug: store.slug ?? "",
      },
      period: {
        startDate: startDate.toISOString().slice(0, 10),
        endDate: endDate.toISOString().slice(0, 10),
        monthly: isMonthly,
        generatedAt: new Date().toISOString(),
      },
      summary: {
        totalRevenueCents,
        totalOrdersCount,
        totalItemQty,
        averageOrderCents,
        unpaidOrdersCount,
        unpaidAmountCents,
        cancelledOrdersCount,
        cancelledAmountCents,
      },
      totalRevenueCents,
      totalRevenue,
      totalOrdersCount,
      dailySales: salesFormatted,
      topItems,
      categoryBreakdown,
      allMenuItems,
      receipts,
      truncated: typedOrders.length >= MAX_REPORT_ORDERS,
      ...(includeOrders ? { orderDetails, orderDetailsTruncated } : {}),
    };

    return NextResponse.json({
      success: true,
      data: responseData,
    }, { headers: PRIVATE_HEADERS });
  } catch (error) { return apiError(error, ctx); }
}
