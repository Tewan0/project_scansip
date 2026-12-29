import { NextResponse } from "next/server";
import { db } from "@/db";
import { billPayments, orders } from "@/db/schema";
import { and, eq, desc, gte, lt } from "drizzle-orm";
import { requireStoreAccess, apiError } from "@/lib/auth";
import { summarizeReceipts } from "@/lib/receipt-report";

export async function GET(req: Request) {
  try {
    const { searchParams } = new URL(req.url);
    const requestedRange = searchParams.get("range") || "7d";
    const range = ["7d", "month", "month-1", "month-2", "month-3", "3m"].includes(requestedRange) ? requestedRange : "7d";

    const { store } = await requireStoreAccess(["owner"]);

    // Shift to Bangkok calendar time; use UTC accessors so server timezone cannot change the day.
    const now = new Date(Date.now() + 7 * 60 * 60 * 1000);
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
      // 7 วันล่าสุด
      startDate = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - 6, 0, 0, 0, 0));
      endDate = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 23, 59, 59, 999));

      for (let i = 6; i >= 0; i--) {
        const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - i));
        const yyyy = d.getUTCFullYear();
        const mm = String(d.getUTCMonth() + 1).padStart(2, "0");
        const dd = String(d.getUTCDate()).padStart(2, "0");
        const key = `${yyyy}-${mm}-${dd}`;
        mapBuckets.set(key, { dayLabel: thaiDays[d.getUTCDay()], dateStr: key, amountCents: 0 });
      }
    } else if (range === "month") {
      // เดือนนี้: ตั้งแต่วันที่ 1 ถึงวันนี้
      startDate = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1, 0, 0, 0, 0));
      const lastDay = now.getUTCDate();
      endDate = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), lastDay, 23, 59, 59, 999));

      for (let day = 1; day <= lastDay; day++) {
        const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), day));
        const yyyy = d.getUTCFullYear();
        const mm = String(d.getUTCMonth() + 1).padStart(2, "0");
        const dd = String(d.getUTCDate()).padStart(2, "0");
        const key = `${yyyy}-${mm}-${dd}`;
        mapBuckets.set(key, { dayLabel: `${day}`, dateStr: key, amountCents: 0 });
      }
    } else if (range === "month-1" || range === "month-2" || range === "month-3") {
      // ย้อนหลัง 1, 2, 3 เดือน (เต็มเดือนนั้นๆ)
      const offset = range === "month-1" ? 1 : range === "month-2" ? 2 : 3;
      const targetYear = now.getUTCMonth() - offset < 0 ? now.getUTCFullYear() - 1 : now.getUTCFullYear();
      const targetMonth = (now.getUTCMonth() - offset + 12) % 12;
      const daysInTargetMonth = new Date(Date.UTC(targetYear, targetMonth + 1, 0)).getUTCDate();

      startDate = new Date(Date.UTC(targetYear, targetMonth, 1, 0, 0, 0, 0));
      endDate = new Date(Date.UTC(targetYear, targetMonth, daysInTargetMonth, 23, 59, 59, 999));

      for (let day = 1; day <= daysInTargetMonth; day++) {
        const d = new Date(Date.UTC(targetYear, targetMonth, day));
        const yyyy = d.getUTCFullYear();
        const mm = String(d.getUTCMonth() + 1).padStart(2, "0");
        const dd = String(d.getUTCDate()).padStart(2, "0");
        const key = `${yyyy}-${mm}-${dd}`;
        mapBuckets.set(key, { dayLabel: `${day}`, dateStr: key, amountCents: 0 });
      }
    } else if (range === "3m") {
      // ภาพรวม 3 เดือนล่าสุด: แสดงแท่งรายเดือนของ 3 เดือนล่าสุด
      const startY = now.getUTCMonth() - 2 < 0 ? now.getUTCFullYear() - 1 : now.getUTCFullYear();
      const startM = (now.getUTCMonth() - 2 + 12) % 12;
      startDate = new Date(Date.UTC(startY, startM, 1, 0, 0, 0, 0));
      endDate = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 23, 59, 59, 999));

      for (let offset = 2; offset >= 0; offset--) {
        const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - offset, 1));
        const yyyy = d.getUTCFullYear();
        const mm = String(d.getUTCMonth() + 1).padStart(2, "0");
        const key = `${yyyy}-${mm}`;
        const monthLabel = `${thaiMonths[d.getUTCMonth()]} ${yyyy}`;
        mapBuckets.set(key, {
          dayLabel: monthLabel,
          dateStr: `${thaiFullMonths[d.getUTCMonth()]} ${yyyy}`,
          amountCents: 0,
        });
      }
    } else {
      // Fallback 7d
      startDate = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - 6, 0, 0, 0, 0));
      endDate = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 23, 59, 59, 999));
      for (let i = 6; i >= 0; i--) {
        const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - i));
        const yyyy = d.getUTCFullYear();
        const mm = String(d.getUTCMonth() + 1).padStart(2, "0");
        const dd = String(d.getUTCDate()).padStart(2, "0");
        const key = `${yyyy}-${mm}-${dd}`;
        mapBuckets.set(key, { dayLabel: thaiDays[d.getUTCDay()], dateStr: key, amountCents: 0 });
      }
    }

    // Range dates above represent Bangkok wall-clock time. Convert to actual UTC
    // instants and use an exclusive end so sub-millisecond timestamps are included.
    const offset = 7 * 60 * 60 * 1000;
    const payments = await db.query.billPayments.findMany({
      columns: { method: true, amountCents: true, createdAt: true },
      where: and(eq(billPayments.storeId, store.id),
        gte(billPayments.createdAt, new Date(startDate.getTime() - offset)),
        lt(billPayments.createdAt, new Date(endDate.getTime() + 1 - offset))),
    });
    const receipts = summarizeReceipts(payments,
      Array.from(mapBuckets, ([key, bucket]) => ({ key, dateStr: bucket.dateStr })), range === "3m");

    const allOrders = await db.query.orders.findMany({
      where: and(eq(orders.storeId, store.id),
        gte(orders.createdAt, new Date(startDate.getTime() - offset)),
        lt(orders.createdAt, new Date(endDate.getTime() + 1 - offset))),
      with: { items: true }, orderBy: [desc(orders.createdAt)],
    });

    const itemAgg: Record<string, { name: string; qty: number; revenueCents: number }> = Object.create(null);
    let totalRevenueCents = 0;
    let totalOrdersCount = 0;

    for (const o of allOrders) {
      if (o.status === "cancelled" || o.paymentStatus === "refunded") continue;
      const orderDate = new Date(new Date(o.createdAt).getTime() + 7 * 60 * 60 * 1000);
      if (orderDate < startDate || orderDate > endDate) continue;

      totalOrdersCount++;
      const amtCents = Math.round((Number(o.totalAmount) || 0) * 100);
      totalRevenueCents += amtCents;

      let key: string;
      if (range === "3m") {
        const yyyy = orderDate.getUTCFullYear();
        const mm = String(orderDate.getUTCMonth() + 1).padStart(2, "0");
        key = `${yyyy}-${mm}`;
      } else {
        const yyyy = orderDate.getUTCFullYear();
        const mm = String(orderDate.getUTCMonth() + 1).padStart(2, "0");
        const dd = String(orderDate.getUTCDate()).padStart(2, "0");
        key = `${yyyy}-${mm}-${dd}`;
      }

      const entry = mapBuckets.get(key);
      if (entry) {
        entry.amountCents += amtCents;
      }

      if (o.items && Array.isArray(o.items)) {
        for (const it of o.items) {
          const qty = Number(it.quantity) || 1;
          const unitCents = Math.round((Number(it.unitPrice) || 0) * 100);
          const revCents = unitCents * qty;
          if (!itemAgg[it.menuName]) {
            itemAgg[it.menuName] = { name: it.menuName, qty: 0, revenueCents: 0 };
          }
          itemAgg[it.menuName].qty += qty;
          itemAgg[it.menuName].revenueCents += revCents;
        }
      }
    }

    const totalRevenue = Number((totalRevenueCents / 100).toFixed(2));
    const salesArray = Array.from(mapBuckets.values());
    const maxAmountCents = Math.max(...salesArray.map((d) => d.amountCents), 100);

    const salesFormatted = salesArray.map((d) => {
      const rawAmount = Number((d.amountCents / 100).toFixed(2));
      return {
        day: d.dayLabel,
        dateStr: d.dateStr,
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
        revenue: `฿${(it.revenueCents / 100).toLocaleString("th-TH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
      }));

    return NextResponse.json({
      success: true,
      data: {
        range,
        totalRevenue,
        totalOrdersCount,
        dailySales: salesFormatted,
        topItems,
        receipts,
      },
    }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) { return apiError(error); }
}
