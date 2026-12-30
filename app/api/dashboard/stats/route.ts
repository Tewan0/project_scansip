import { NextResponse } from "next/server";
import { db } from "@/db";
import { orders } from "@/db/schema";
import { and, eq, desc, gte, lt } from "drizzle-orm";
import { requireStoreAccess, apiError } from "@/lib/auth";
import { createRequestContext } from "@/lib/observability";
import { BANGKOK_OFFSET_MS, bangkokDateKey, toBangkokDate } from "@/lib/bangkok-time";
import { PRIVATE_HEADERS } from "@/lib/http";
import { bahtToCents, centsToBahtNumber } from "@/lib/money";
import { needsServing } from "@/lib/payments";

export async function GET(req: Request) {
  const ctx = createRequestContext(req, "/api/dashboard/stats");
  try {
    const { store } = await requireStoreAccess(["owner"]);

    // Shift to Bangkok calendar time; use UTC accessors so server timezone cannot change the day.
    const now = toBangkokDate(Date.now());
    const startOfToday = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
    const startOfYesterday = new Date(startOfToday.getTime() - 24 * 60 * 60 * 1000);

    const [allOrders, latestOrders, totalOrdersCount] = await Promise.all([
      db.query.orders.findMany({
        where: and(
          eq(orders.storeId, store.id),
          gte(orders.createdAt, new Date(startOfToday.getTime() - 6 * 86400000 - BANGKOK_OFFSET_MS)),
          lt(orders.createdAt, new Date(startOfToday.getTime() + 86400000 - BANGKOK_OFFSET_MS)),
        ),
        with: { items: true },
      }),
      db.query.orders.findMany({ where: eq(orders.storeId, store.id), orderBy: [desc(orders.createdAt), desc(orders.id)], limit: 5 }),
      db.$count(orders, eq(orders.storeId, store.id)),
    ]);

    let todaySalesCents = 0;
    let yesterdaySalesCents = 0;
    let todayOrdersCount = 0;
    let completedOrdersCount = 0;

    const itemCounts: Record<string, number> = Object.create(null);

    const daysTh = ["อา.", "จ.", "อ.", "พ.", "พฤ.", "ศ.", "ส."];
    const last7DaysData: { dateStr: string; dayLabel: string; salesCents: number }[] = [];

    for (let i = 6; i >= 0; i--) {
      const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - i));
      last7DaysData.push({
        dateStr: d.toISOString().slice(0, 10),
        dayLabel: daysTh[d.getUTCDay()],
        salesCents: 0,
      });
    }

    for (const o of allOrders) {
      const orderDate = toBangkokDate(o.createdAt);
      const amountCents = bahtToCents(o.totalAmount);
      const isCountable = o.status !== "cancelled" && o.paymentStatus !== "refunded";

      if (orderDate >= startOfToday && orderDate.getTime() < startOfToday.getTime() + 24 * 60 * 60 * 1000) {
        todayOrdersCount++;
        if (o.status === "completed") completedOrdersCount++;
        if (isCountable) {
          todaySalesCents += amountCents;
          if (o.items && Array.isArray(o.items)) {
            for (const it of o.items) {
              itemCounts[it.menuName] = (itemCounts[it.menuName] || 0) + (it.quantity || 1);
            }
          }
        }
      } else if (orderDate >= startOfYesterday && orderDate < startOfToday) {
        if (isCountable) yesterdaySalesCents += amountCents;
      }

      if (isCountable) {
        const oDateStr = bangkokDateKey(o.createdAt);
        const dayEntry = last7DaysData.find((d) => d.dateStr === oDateStr);
        if (dayEntry) dayEntry.salesCents += amountCents;
      }
    }

    const todaySales = centsToBahtNumber(todaySalesCents);
    const yesterdaySales = centsToBahtNumber(yesterdaySalesCents);

    let topMenuName = "ยังไม่มีข้อมูล";
    let topMenuCount = 0;
    const sortedItems = Object.entries(itemCounts).sort((a, b) => b[1] - a[1]);
    if (sortedItems.length > 0) {
      topMenuName = sortedItems[0][0];
      topMenuCount = sortedItems[0][1];
    }

    let growthPercent: number | null = 0;
    if (yesterdaySalesCents > 0) {
      growthPercent = ((todaySalesCents - yesterdaySalesCents) / yesterdaySalesCents) * 100;
    } else if (todaySalesCents > 0) {
      growthPercent = null;
    }

    const chartData = last7DaysData.map(({ dateStr, dayLabel, salesCents }) => ({
      dateStr,
      dayLabel,
      salesCents,
      sales: centsToBahtNumber(salesCents),
    }));

    const recentOrders = latestOrders.map((o) => {
      const diffMs = Date.now() - new Date(o.createdAt).getTime();
      const diffMins = Math.floor(diffMs / 60000);
      let timeStr = "เมื่อสักครู่";
      if (diffMins >= 60) {
        const diffHours = Math.floor(diffMins / 60);
        timeStr = diffHours >= 24 ? `${Math.floor(diffHours / 24)} วันที่แล้ว` : `${diffHours} ชั่วโมงที่แล้ว`;
      } else if (diffMins > 0) {
        timeStr = `${diffMins} นาทีที่แล้ว`;
      }

      const pendingServe = needsServing(o);
      const statusLabels: Record<string, string> = {
        pending: "รอดำเนินการ",
        preparing: "กำลังเตรียม",
        served: pendingServe ? "รอเสิร์ฟ" : "เสิร์ฟแล้ว",
        completed: "เสร็จสิ้น",
        cancelled: "ยกเลิก",
      };
      const totalCents = bahtToCents(o.totalAmount);

      return {
        id: o.orderNumber,
        tableNumber: o.tableNumber,
        time: timeStr,
        totalCents,
        total: `฿${(totalCents / 100).toLocaleString("th-TH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
        status: statusLabels[o.status] || o.status,
        statusKey: o.status,
        needsServing: pendingServe,
        createdAt: o.createdAt,
      };
    });

    return NextResponse.json({
      success: true,
      data: {
        todaySalesCents,
        todaySales,
        yesterdaySalesCents,
        yesterdaySales,
        growthPercent: growthPercent === null ? null : Number(growthPercent.toFixed(1)),
        totalOrdersCount,
        todayOrdersCount,
        completedOrdersCount,
        topMenu: {
          name: topMenuName,
          count: topMenuCount,
        },
        chartData,
        recentOrders,
      },
    }, { headers: PRIVATE_HEADERS });
  } catch (error) { return apiError(error, ctx); }
}
