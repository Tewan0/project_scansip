import { toBangkokDate } from "@/lib/bangkok-time";
import { centsToBahtNumber, formatBaht } from "@/lib/money";
import type { ReceiptReport } from "@/lib/receipt-report";

export type ReportRange =
  | "today"
  | "7d"
  | "month"
  | "month-1"
  | "month-2"
  | "month-3"
  | "3m"
  | "12m"
  | `ym:${string}`;

export type ReportStoreInfo = {
  name: string;
  slug: string;
};

export type ReportPeriodInfo = {
  startDate: string;
  endDate: string;
  monthly: boolean;
  generatedAt: string;
};

export type ReportSummary = {
  totalRevenueCents: number;
  totalOrdersCount: number;
  totalItemQty: number;
  averageOrderCents: number;
  unpaidOrdersCount: number;
  unpaidAmountCents: number;
  cancelledOrdersCount: number;
  cancelledAmountCents: number;
};

export type DailySaleEntry = {
  day: string;
  dateStr: string;
  amountCents?: number;
  amount?: string;
  rawAmount: number;
  orderCount?: number;
  itemQty?: number;
  heightPct?: number;
  highlight?: boolean;
};

export type TopItemEntry = {
  name: string;
  qty: number;
  revenueCents?: number;
  revenue: string;
};

export type CategoryBreakdownEntry = {
  name: string;
  qty: number;
  revenueCents: number;
  sharePct: number;
};

export type MenuSalesItem = {
  rank: number;
  name: string;
  categoryName: string;
  qty: number;
  avgUnitPriceCents: number;
  revenueCents: number;
  sharePct: number;
};

export type OrderDetailEntry = {
  createdAt: string;
  dateStr: string;
  timeStr: string;
  orderNumber: string;
  tableNumber: number | null;
  channel?: "dine_in" | "takeaway";
  queueLabel?: string | null;
  status: string;
  statusLabel: string;
  paymentStatus: string;
  paymentStatusLabel: string;
  paymentMethod: "cash" | "transfer" | null;
  paymentMethodLabel: string;
  transferRef: string | null;
  itemCount: number;
  itemsSummary: string;
  totalAmountCents: number;
  customerNote: string | null;
  cancellationReason: string | null;
};

export type SalesReportExportInput = {
  range: string;
  store?: ReportStoreInfo;
  period?: ReportPeriodInfo;
  summary?: ReportSummary;
  totalRevenueCents?: number;
  totalRevenue?: number;
  totalOrdersCount?: number;
  dailySales: DailySaleEntry[];
  topItems: TopItemEntry[];
  categoryBreakdown?: CategoryBreakdownEntry[];
  allMenuItems?: MenuSalesItem[];
  receipts?: ReceiptReport;
  truncated?: boolean;
  orderDetails?: OrderDetailEntry[];
  orderDetailsTruncated?: boolean;
};

export function formatBangkokTimestamp(input: string | Date | number): string {
  const bkk = toBangkokDate(input);
  if (Number.isNaN(bkk.getTime())) return "";
  return `${bkk.toISOString().replace("T", " ").slice(0, 19)} (UTC+7)`;
}

export function csvCell(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return '""';
  let text = String(value);
  // Spreadsheet programs must treat text cells as literals, even if they start with a formula.
  if (typeof value === "string" && /^[\s]*[=+@-]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

function toCsvDocument(rows: (string | number | null | undefined)[][]): string {
  return "\uFEFF" + rows.map((row) => row.map(csvCell).join(",")).join("\r\n");
}

function pctLabel(part: number, whole: number): string {
  if (whole <= 0) return "0.0";
  return ((part / whole) * 100).toFixed(1);
}

export function reportCsv(data: SalesReportExportInput): string {
  const monthly = data.period?.monthly ?? (data.range === "3m" || data.range === "12m");
  const rows: (string | number)[][] = [];

  // Report header metadata when available
  if (data.store || data.period || data.truncated) {
    rows.push(["รายงานยอดขายและการรับเงิน ScanSip"]);
    if (data.store?.name) rows.push(["ชื่อร้าน", data.store.name]);
    if (data.store?.slug) rows.push(["ลิงก์ร้าน", data.store.slug]);
    if (data.period) {
      rows.push(["ช่วงวันที่", `${data.period.startDate} ถึง ${data.period.endDate}`]);
      const exportedAt = formatBangkokTimestamp(data.period.generatedAt);
      if (exportedAt) rows.push(["เวลาที่ส่งออก (เวลาไทย)", exportedAt]);
    }
    rows.push(["สกุลเงิน", "THB"]);
    if (data.truncated) {
      rows.push(["คำเตือน", "ข้อมูลในช่วงเวลานี้เกิน 20,000 ออเดอร์ รายงานแสดงเฉพาะ 20,000 รายการล่าสุด"]);
    }
    rows.push([]);
  }

  // [ส่วนที่ 1] KPI Summary
  if (data.summary || data.receipts) {
    rows.push(["[ส่วนที่ 1] สรุปภาพรวม (KPI)"]);
    rows.push(["ตัวชี้วัด", "ค่า", "รายละเอียด"]);
    if (data.summary) {
      rows.push(["ยอดขายตามวันที่สั่ง (บาท)", formatBaht(data.summary.totalRevenueCents), "รวมออเดอร์ที่ยังไม่ชำระ ไม่นับออเดอร์ยกเลิก"]);
      rows.push(["จำนวนออเดอร์", data.summary.totalOrdersCount, "ออเดอร์"]);
      rows.push(["จำนวนรายการสินค้า", data.summary.totalItemQty, "ชิ้น"]);
      rows.push(["ยอดเฉลี่ยต่อออเดอร์ (บาท)", formatBaht(data.summary.averageOrderCents), "บาท/ออเดอร์"]);
    }
    if (data.receipts) {
      rows.push(["ยอดรับเงินจริงรวม (บาท)", formatBaht(data.receipts.totalCents), `${data.receipts.paymentCount} รายการรับเงิน`]);
      rows.push([
        "เงินสดหลังหักเงินทอน (บาท)",
        formatBaht(data.receipts.cashCents),
        `${pctLabel(data.receipts.cashCents, data.receipts.totalCents)}%`,
      ]);
      rows.push([
        "เงินโอน (บาท)",
        formatBaht(data.receipts.transferCents),
        `${pctLabel(data.receipts.transferCents, data.receipts.totalCents)}%`,
      ]);
    }
    if (data.summary) {
      rows.push([
        "ออเดอร์ค้างชำระ",
        data.summary.unpaidOrdersCount,
        `มูลค่า ${formatBaht(data.summary.unpaidAmountCents)} บาท`,
      ]);
      rows.push([
        "ออเดอร์ยกเลิก",
        data.summary.cancelledOrdersCount,
        `มูลค่า ${formatBaht(data.summary.cancelledAmountCents)} บาท (ไม่นับในยอดขาย)`,
      ]);
    }
    rows.push([]);
  }

  // [ส่วนที่ 2] Daily / Monthly Order Sales
  const hasDailyStats = data.dailySales.some(
    (d) => typeof d.orderCount === "number" || typeof d.itemQty === "number"
  );
  rows.push(["[ส่วนที่ 2] ยอดขายตามวันที่สั่ง (รวมที่ยังไม่ชำระ)"]);
  if (hasDailyStats) {
    rows.push(
      monthly
        ? ["เดือนที่สั่ง", "ยอดขายตามวันที่สั่ง (รวมที่ยังไม่ชำระ)", "จำนวนออเดอร์", "จำนวนชิ้น", "เฉลี่ย/ออเดอร์ (บาท)"]
        : ["วันที่สั่ง", "วัน", "ยอดขายตามวันที่สั่ง (รวมที่ยังไม่ชำระ)", "จำนวนออเดอร์", "จำนวนชิ้น", "เฉลี่ย/ออเดอร์ (บาท)"]
    );
  } else {
    rows.push(
      monthly
        ? ["เดือนที่สั่ง", "ยอดขายตามวันที่สั่ง (รวมที่ยังไม่ชำระ)"]
        : ["วันที่สั่ง", "วัน", "ยอดขายตามวันที่สั่ง (รวมที่ยังไม่ชำระ)"]
    );
  }

  let dailyTotalCents = 0;
  let dailyTotalOrders = 0;
  let dailyTotalQty = 0;
  for (const d of data.dailySales) {
    const cents = typeof d.amountCents === "number" ? d.amountCents : Math.round((Number(d.rawAmount) || 0) * 100);
    dailyTotalCents += cents;
    const orderCount = d.orderCount ?? 0;
    const itemQty = d.itemQty ?? 0;
    dailyTotalOrders += orderCount;
    dailyTotalQty += itemQty;

    const amountCell: string | number = typeof d.amountCents === "number" ? formatBaht(d.amountCents) : d.rawAmount;
    if (hasDailyStats) {
      const avgCents = orderCount > 0 ? Math.round(cents / orderCount) : 0;
      rows.push(
        monthly
          ? [d.dateStr, amountCell, orderCount, itemQty, formatBaht(avgCents)]
          : [d.dateStr, d.day, amountCell, orderCount, itemQty, formatBaht(avgCents)]
      );
    } else {
      rows.push(monthly ? [d.dateStr, amountCell] : [d.dateStr, d.day, amountCell]);
    }
  }
  if (data.dailySales.length > 0) {
    if (hasDailyStats) {
      const totalAvgCents = dailyTotalOrders > 0 ? Math.round(dailyTotalCents / dailyTotalOrders) : 0;
      rows.push(
        monthly
          ? ["รวมทั้งหมด", formatBaht(dailyTotalCents), dailyTotalOrders, dailyTotalQty, formatBaht(totalAvgCents)]
          : ["รวมทั้งหมด", "", formatBaht(dailyTotalCents), dailyTotalOrders, dailyTotalQty, formatBaht(totalAvgCents)]
      );
    } else {
      rows.push(
        monthly
          ? ["รวมทั้งหมด", formatBaht(dailyTotalCents)]
          : ["รวมทั้งหมด", "", formatBaht(dailyTotalCents)]
      );
    }
  }

  // [ส่วนที่ 3] Actual Receipts
  if (data.receipts) {
    const amounts = (value: ReceiptReport | ReceiptReport["periods"][number]): (string | number)[] => [
      formatBaht(value.cashCents),
      formatBaht(value.transferCents),
      formatBaht(value.totalCents),
      value.paymentCount,
    ];
    rows.push(
      [],
      ["[ส่วนที่ 3] ยอดรับเงินจริงตามวันที่รับเงิน (เวลาไทย)"],
      [
        monthly ? "เดือนที่รับเงิน" : "วันที่รับเงิน",
        "เงินสดหลังหักเงินทอน (บาท)",
        "เงินโอน (บาท)",
        "รวม (บาท)",
        "รายการรับเงิน",
      ],
      ...data.receipts.periods.map((period) => [period.dateStr, ...amounts(period)]),
      ["รวม", ...amounts(data.receipts)],
      ["อ้างอิงประวัติรับเงินที่บันทึกในระบบ ไม่รวมออเดอร์เก่าที่ไม่มีประวัติรับเงิน"]
    );
  }

  // [ส่วนที่ 4] Category Breakdown
  if (data.categoryBreakdown && data.categoryBreakdown.length > 0) {
    let catTotalQty = 0;
    let catTotalRevCents = 0;
    rows.push([], ["[ส่วนที่ 4] ยอดขายแยกตามหมวดหมู่"], ["หมวดหมู่", "จำนวนขายได้", "ยอดขายรวม (บาท)", "สัดส่วน (%)"]);
    for (const c of data.categoryBreakdown) {
      catTotalQty += c.qty;
      catTotalRevCents += c.revenueCents;
      rows.push([c.name, c.qty, formatBaht(c.revenueCents), c.sharePct.toFixed(1)]);
    }
    rows.push(["รวมทั้งหมด", catTotalQty, formatBaht(catTotalRevCents), catTotalRevCents > 0 ? "100.0" : "0.0"]);
  }

  // [ส่วนที่ 5] Menu Items Sales (allMenuItems preferred; falls back to topItems)
  rows.push([], ["[ส่วนที่ 5] สรุปยอดขายรายเมนู"]);
  if (data.allMenuItems && data.allMenuItems.length > 0) {
    let menuTotalQty = 0;
    let menuTotalRevCents = 0;
    rows.push(["อันดับ", "เมนู", "หมวดหมู่", "จำนวนขายได้", "ราคาเฉลี่ย/หน่วย (บาท)", "รายได้รวม (บาท)", "สัดส่วน (%)"]);
    for (const item of data.allMenuItems) {
      menuTotalQty += item.qty;
      menuTotalRevCents += item.revenueCents;
      rows.push([
        item.rank,
        item.name,
        item.categoryName,
        item.qty,
        formatBaht(item.avgUnitPriceCents),
        formatBaht(item.revenueCents),
        item.sharePct.toFixed(1),
      ]);
    }
    rows.push([
      "รวมทั้งหมด",
      `${data.allMenuItems.length} เมนู`,
      "",
      menuTotalQty,
      "",
      formatBaht(menuTotalRevCents),
      menuTotalRevCents > 0 ? "100.0" : "0.0",
    ]);
  } else {
    rows.push(["เมนูยอดนิยม", "จำนวนขายได้", "รายได้รวม"]);
    let topTotalQty = 0;
    let topTotalCents = 0;
    for (const item of data.topItems) {
      const revenueNum =
        typeof item.revenueCents === "number"
          ? centsToBahtNumber(item.revenueCents)
          : Number(item.revenue.replace(/[฿,]/g, ""));
      const itemCents =
        typeof item.revenueCents === "number" ? item.revenueCents : Math.round((revenueNum || 0) * 100);
      topTotalQty += item.qty;
      topTotalCents += itemCents;
      rows.push([item.name, item.qty, revenueNum]);
    }
    if (data.topItems.length > 0) {
      rows.push(["รวมทั้งหมด", topTotalQty, formatBaht(topTotalCents)]);
    }
  }

  return toCsvDocument(rows);
}

export function ordersDetailCsv(data: Pick<SalesReportExportInput, "orderDetails">): string {
  const rows: (string | number | null | undefined)[][] = [
    [
      "วันที่สั่ง",
      "เวลา (ไทย)",
      "เลขออเดอร์",
      "โต๊ะ",
      "สถานะออเดอร์",
      "สถานะชำระเงิน",
      "ช่องทางรับเงิน",
      "เลขอ้างอิงสลิป",
      "จำนวนชิ้น",
      "รายการที่สั่ง",
      "ยอดรวม (บาท)",
      "หมายเหตุลูกค้า",
      "เหตุผลยกเลิก",
    ],
  ];

  for (const order of data.orderDetails ?? []) {
    const channelOrTable =
      order.channel === "takeaway"
        ? `กลับบ้าน (${order.queueLabel || "-"})`
        : (order.tableNumber ?? "");
    rows.push([
      order.dateStr,
      order.timeStr,
      order.orderNumber,
      channelOrTable,
      order.statusLabel,
      order.paymentStatusLabel,
      order.paymentMethodLabel,
      order.transferRef ?? "",
      order.itemCount,
      order.itemsSummary,
      formatBaht(order.totalAmountCents),
      order.customerNote ?? "",
      order.cancellationReason ?? "",
    ]);
  }

  return toCsvDocument(rows);
}

export function reportExportFilename(
  kind: "xlsx" | "summary-csv" | "orders-csv",
  data: Pick<SalesReportExportInput, "range" | "store" | "period">
): string {
  const rawSlug = (data.store?.slug || data.store?.name || "store").toLowerCase().trim();
  const safeSlug =
    rawSlug
      .replace(/[^a-z0-9_-]+/g, "-")
      .replace(/-+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 40) || "store";

  const cleanDate = (value: string) => value.replace(/[^0-9-]/g, "");
  const start = data.period?.startDate ? cleanDate(data.period.startDate) : "";
  const end = data.period?.endDate ? cleanDate(data.period.endDate) : "";
  const periodPart =
    start && end
      ? start === end
        ? start
        : `${start}_to_${end}`
      : (data.range || "report").replace(/[^a-z0-9_-]+/gi, "-").replace(/^-|-$/g, "") || "report";

  if (kind === "xlsx") return `scansip-report-${safeSlug}-${periodPart}.xlsx`;
  if (kind === "summary-csv") return `scansip-report-${safeSlug}-${periodPart}-summary.csv`;
  return `scansip-report-${safeSlug}-${periodPart}-orders.csv`;
}
