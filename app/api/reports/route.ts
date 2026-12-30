import { NextResponse } from "next/server";
import { db } from "@/db";
import { billPayments, orders } from "@/db/schema";
import { and, eq, desc, gte, lt } from "drizzle-orm";
import { requireStoreAccess, AccessError, apiError } from "@/lib/auth";
import { createRequestContext } from "@/lib/observability";
import { BANGKOK_OFFSET_MS, bangkokDateKey, bangkokMonthKey, toBangkokDate } from "@/lib/bangkok-time";
import { PRIVATE_HEADERS } from "@/lib/http";
import { bahtToCents, centsToBahtNumber } from "@/lib/money";
import { summarizeReceipts } from "@/lib/receipt-report";

const MAX_REPORT_ORDERS = 20_000;
const VALID_RANGES = ["7d", "month", "month-1", "month-2", "month-3", "3m"] as const;

export async function GET(req: Request) {
  const ctx = createRequestContext(req, "/api/reports");
  try {
    const { store } = await requireStoreAccess(["owner"]);
    const { searchParams } = new URL(req.url);
    const rawRange = searchParams.get("range");
    const range = rawRange ? rawRange : "7d";
    if (!(VALID_RANGES as readonly string[]).includes(range)) {
      throw new AccessError("ช่วงเวลารายงานไม่ถูกต้อง", 400);
    }

    // Shift to Bangkok calendar time; use UTC accessors so server timezone cannot change the day.
    const now = toBangkokDate(Date.now());
    const thaiDays = ["อา.", "จ.", "อ.", "พ.", "พฤ.", "ศ.", "ส."];
    const thaiMonths = [
      "ม.ค.", "ก.พ.", "มี.ค.", "เม.ย.", "พ.ค.", "มิ.ย.",
      "ก.ค.", "ส.ค.", "ก.ย.", "ต.ค.", "พ.ย.", "ธ.ค."
    ];
    const thaiFullMonths = [
      "มกราคม", "กุมภาพันธ์", "มีนาคม", "เมษายน", "พฤษภาคม", "มิถุนายน",
      "กรกฎาคม", "สิงหาคม", "กันยายน", "ตุลาคม", "พฤศจิกายน", "ธันวาคม"
    ];

    const mapBuckets = new Map<string, { dayLabel: string; dateStr: string; amountCents: number }>();
    let startDate: Date;
    let endDate: Date;

    if (range === "7d") {
      startDate = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - 6, 0, 0, 0, 0));
      endDate = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 23, 59, 59, 999));

      for (let i = 6; i >= 0; i--) {
        const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - i));
        const key = d.toISOString().slice(0, 10);
        mapBuckets.set(key, { dayLabel: thaiDays[d.getUTCDay()], dateStr: key, amountCents: 0 });
      }
    } else if (range === "month") {
      startDate = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1, 0, 0, 0, 0));
      const lastDay = now.getUTCDate();
      endDate = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), lastDay, 23, 59, 59, 999));

      for (let day = 1; day <= lastDay; day++) {
        const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), day));
        const key = d.toISOString().slice(0, 10);
        mapBuckets.set(key, { dayLabel: `${day}`, dateStr: key, amountCents: 0 });
      }
    } else if (range === "month-1" || range === "month-2" || range === "month-3") {
      const monthOffset = range === "month-1" ? 1 : range === "month-2" ? 2 : 3;
      const targetYear = now.getUTCMonth() - monthOffset < 0 ? now.getUTCFullYear() - 1 : now.getUTCFullYear();
      const targetMonth = (now.getUTCMonth() - monthOffset + 12) % 12;
      const daysInTargetMonth = new Date(Date.UTC(targetYear, targetMonth + 1, 0)).getUTCDate();

      startDate = new Date(Date.UTC(targetYear, targetMonth, 1, 0, 0, 0, 0));
      endDate = new Date(Date.UTC(targetYear, targetMonth, daysInTargetMonth, 23, 59, 59, 999));

      for (let day = 1; day <= daysInTargetMonth; day++) {
        const d = new Date(Date.UTC(targetYear, targetMonth, day));
        const key = d.toISOString().slice(0, 10);
        mapBuckets.set(key, { dayLabel: `${day}`, dateStr: key, amountCents: 0 });
      }
    } else if (range === "3m") {
      const startY = now.getUTCMonth() - 2 < 0 ? now.getUTCFullYear() - 1 : now.getUTCFullYear();
      const startM = (now.getUTCMonth() - 2 + 12) % 12;
      startDate = new Date(Date.UTC(startY, startM, 1, 0, 0, 0, 0));
      endDate = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 23, 59, 59, 999));

      for (let monthOffset = 2; monthOffset >= 0; monthOffset--) {
        const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - monthOffset, 1));
        const yyyy = d.getUTCFullYear();
        const key = d.toISOString().slice(0, 7);
        mapBuckets.set(key, {
          dayLabel: `${thaiMonths[d.getUTCMonth()]} ${yyyy}`,
          dateStr: `${thaiFullMonths[d.getUTCMonth()]} ${yyyy}`,
          amountCents: 0,
        });
      }
    } else {
      startDate = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - 6, 0, 0, 0, 0));
      endDate = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 23, 59, 59, 999));
      for (let i = 6; i >= 0; i--) {
        const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - i));
        const key = d.toISOString().slice(0, 10);
        mapBuckets.set(key, { dayLabel: thaiDays[d.getUTCDay()], dateStr: key, amountCents: 0 });
      }
    }

    // Range dates above represent Bangkok wall-clock time. Convert to actual UTC
    // instants and use an exclusive end so sub-millisecond timestamps are included.
    const rangeStart = new Date(startDate.getTime() - BANGKOK_OFFSET_MS);
    const rangeEndExclusive = new Date(endDate.getTime() + 1 - BANGKOK_OFFSET_MS);
    const [payments, allOrders] = await Promise.all([
      db.query.billPayments.findMany({
        columns: { method: true, amountCents: true, createdAt: true },
        where: and(
          eq(billPayments.storeId, store.id),
          gte(billPayments.createdAt, rangeStart),
          lt(billPayments.createdAt, rangeEndExclusive),
        ),
      }),
      db.query.orders.findMany({
        columns: { id: true, status: true, paymentStatus: true, totalAmount: true, createdAt: true },
        where: and(
          eq(orders.storeId, store.id),
          gte(orders.createdAt, rangeStart),
          lt(orders.createdAt, rangeEndExclusive),
        ),
        with: { items: { columns: { menuName: true, quantity: true, unitPrice: true } } },
        orderBy: [desc(orders.createdAt)],
        limit: MAX_REPORT_ORDERS,
      }),
    ]);
    const receipts = summarizeReceipts(
      payments,
      Array.from(mapBuckets, ([key, bucket]) => ({ key, dateStr: bucket.dateStr })),
      range === "3m"
    );

    const itemAgg: Record<string, { name: string; qty: number; revenueCents: number }> = Object.create(null);
    let totalRevenueCents = 0;
    let totalOrdersCount = 0;

    for (const o of allOrders) {
      if (o.status === "cancelled" || o.paymentStatus === "refunded") continue;
      const orderDate = toBangkokDate(o.createdAt);
      if (orderDate < startDate || orderDate > endDate) continue;

      totalOrdersCount++;
      const amtCents = bahtToCents(o.totalAmount);
      totalRevenueCents += amtCents;

      const key = range === "3m" ? bangkokMonthKey(o.createdAt) : bangkokDateKey(o.createdAt);
      const entry = mapBuckets.get(key);
      if (entry) entry.amountCents += amtCents;

      if (o.items && Array.isArray(o.items)) {
        for (const it of o.items) {
          const qty = Number(it.quantity) || 1;
          const revCents = bahtToCents(it.unitPrice) * qty;
          if (!itemAgg[it.menuName]) {
            itemAgg[it.menuName] = { name: it.menuName, qty: 0, revenueCents: 0 };
          }
          itemAgg[it.menuName].qty += qty;
          itemAgg[it.menuName].revenueCents += revCents;
        }
      }
    }

    const totalRevenue = centsToBahtNumber(totalRevenueCents);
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
        heightPct: Math.round((d.amountCents / maxAmountCents) * 100),
        highlight: d.amountCents === maxAmountCents && d.amountCents > 0,
      };
    });

    const topItems = Object.values(itemAgg)
      .sort((a, b) => b.qty - a.qty)
      .slice(0, 10)
      .map((it) => ({
        name: it.name,
        qty: it.qty,
        revenueCents: it.revenueCents,
        revenue: `฿${(it.revenueCents / 100).toLocaleString("th-TH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
      }));

    return NextResponse.json({
      success: true,
      data: {
        range,
        totalRevenueCents,
        totalRevenue,
        totalOrdersCount,
        dailySales: salesFormatted,
        topItems,
        receipts,
        truncated: allOrders.length >= MAX_REPORT_ORDERS,
      },
    }, { headers: PRIVATE_HEADERS });
  } catch (error) { return apiError(error, ctx); }
}
