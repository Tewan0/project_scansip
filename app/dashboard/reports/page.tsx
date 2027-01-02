"use client";

import { RefreshStatus } from "@/components/refresh-status";
import { useState, useEffect, useRef, useCallback } from "react";
import Link from "next/link";

// Shadcn UI Components
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardHeader,
  CardTitle,
  CardDescription,
  CardContent,
} from "@/components/ui/card";
import {
  Table,
  TableHeader,
  TableBody,
  TableHead,
  TableRow,
  TableCell,
} from "@/components/ui/table";
import { ReceiptSummary } from "@/components/receipt-summary";
import { toBangkokDate } from "@/lib/bangkok-time";
import type { StorePlan } from "@/lib/plans";
import type { ReceiptReport } from "@/lib/receipt-report";
import {
  ordersDetailCsv,
  reportCsv,
  reportExportFilename,
  type CategoryBreakdownEntry,
  type DailySaleEntry,
  type MenuSalesItem,
  type ReportPeriodInfo,
  type ReportStoreInfo,
  type ReportSummary,
  type SalesReportExportInput,
  type TopItemEntry,
} from "@/lib/report-export";
import { buildSalesReportXlsx } from "@/lib/xlsx-export";
import { Skeleton } from "@/components/ui/skeleton";

// Lucide Icons
import {
  AlertTriangle,
  Banknote,
  BarChart3,
  Calendar,
  CalendarDays,
  CreditCard,
  Download,
  FileSpreadsheet,
  Layers,
  Loader2,
  Lock,
  RefreshCw,
  TrendingUp,
  Trophy,
} from "lucide-react";

interface ReportAccessInfo {
  effectivePlan: StorePlan;
  extendedReportsAllowed: boolean;
}

interface ReportData extends SalesReportExportInput {
  receipts: ReceiptReport;
  range: string;
  ym?: string;
  access?: ReportAccessInfo;
  store?: ReportStoreInfo;
  period?: ReportPeriodInfo;
  summary?: ReportSummary;
  totalRevenueCents: number;
  totalRevenue: number;
  totalOrdersCount: number;
  dailySales: (DailySaleEntry & { amount: string; heightPct: number; highlight: boolean })[];
  topItems: TopItemEntry[];
  categoryBreakdown?: CategoryBreakdownEntry[];
  allMenuItems?: MenuSalesItem[];
  truncated?: boolean;
}

interface BangkokMonthOption {
  ym: string;
  value: string;
  shortLabel: string;
  fullLabel: string;
}

const THAI_SHORT_MONTHS = [
  "ม.ค.", "ก.พ.", "มี.ค.", "เม.ย.", "พ.ค.", "มิ.ย.",
  "ก.ค.", "ส.ค.", "ก.ย.", "ต.ค.", "พ.ย.", "ธ.ค.",
];

const THAI_FULL_MONTHS = [
  "มกราคม", "กุมภาพันธ์", "มีนาคม", "เมษายน", "พฤษภาคม", "มิถุนายน",
  "กรกฎาคม", "สิงหาคม", "กันยายน", "ตุลาคม", "พฤศจิกายน", "ธันวาคม",
];

const DEFAULT_LOCKED_MESSAGE =
  "แพ็กเกจ Free ดูและดาวน์โหลดรายงานได้เฉพาะวันนี้และ 7 วันล่าสุด กรุณาอัปเกรดเป็น Starter หรือ Pro เพื่อดูรายงานย้อนหลัง 12 เดือน";

function buildLast12BangkokMonths(now = new Date()): BangkokMonthOption[] {
  const bkk = toBangkokDate(now);
  const months: BangkokMonthOption[] = [];
  for (let offset = 0; offset < 12; offset++) {
    const d = new Date(Date.UTC(bkk.getUTCFullYear(), bkk.getUTCMonth() - offset, 1));
    const yyyy = d.getUTCFullYear();
    const mIdx = d.getUTCMonth();
    const mm = String(mIdx + 1).padStart(2, "0");
    const ym = `${yyyy}-${mm}`;
    months.push({
      ym,
      value: `ym:${ym}`,
      shortLabel: `${THAI_SHORT_MONTHS[mIdx]} ${yyyy}`,
      fullLabel: `${THAI_FULL_MONTHS[mIdx]} ${yyyy}`,
    });
  }
  return months;
}

function buildReportUrl(rangeKey: string, includeOrders = false): string {
  const suffix = includeOrders ? "&includeOrders=1" : "";
  if (rangeKey.startsWith("ym:")) {
    return `/api/reports?ym=${encodeURIComponent(rangeKey.slice(3))}${suffix}`;
  }
  return `/api/reports?range=${encodeURIComponent(rangeKey)}${suffix}`;
}

function isExtendedReportRange(rangeKey: string): boolean {
  return rangeKey !== "today" && rangeKey !== "7d";
}

function getRangeLabel(rangeKey: string, monthsList: BangkokMonthOption[]): string {
  switch (rangeKey) {
    case "today":
      return "วันนี้";
    case "7d":
      return "7 วันล่าสุด";
    case "month":
      return "เดือนนี้";
    case "3m":
      return "3 เดือนล่าสุด";
    case "12m":
      return "รวม 12 เดือนล่าสุด";
    default:
      if (rangeKey.startsWith("ym:")) {
        const ym = rangeKey.slice(3);
        const found = monthsList.find((m) => m.ym === ym);
        return found ? `เดือน ${found.fullLabel}` : `เดือน ${ym}`;
      }
      return rangeKey;
  }
}

const formatBahtDisplay = (cents: number) =>
  (cents / 100).toLocaleString("th-TH", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

function triggerDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default function SalesReportsPage() {
  const [updatedAt, setUpdatedAt] = useState<number | null>(null);
  const [dateRange, setDateRange] = useState("7d");
  const [reportData, setReportData] = useState<ReportData | null>(null);
  const [extendedReportsAllowed, setExtendedReportsAllowed] = useState<boolean | null>(null);
  const [lockedMessage, setLockedMessage] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);

  const [error, setError] = useState<string | null>(null);
  const [exportingKind, setExportingKind] = useState<"xlsx" | "orders-csv" | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  const activeRequest = useRef<AbortController | null>(null);
  const activeExportRequest = useRef<AbortController | null>(null);

  const [last12Months] = useState<BangkokMonthOption[]>(() => buildLast12BangkokMonths());

  const fetchReports = useCallback(async (rangeKey: string) => {
    activeRequest.current?.abort();
    const controller = new AbortController();
    activeRequest.current = controller;
    try {
      const res = await fetch(buildReportUrl(rangeKey, false), {
        signal: controller.signal,
        cache: "no-store",
      });
      const json = await res.json().catch(() => null);
      if (controller.signal.aborted) return;

      if (res.status === 403) {
        if (isExtendedReportRange(rangeKey)) {
          setExtendedReportsAllowed(false);
          setLockedMessage(
            typeof json?.error === "string" && json.error.trim()
              ? json.error.trim()
              : DEFAULT_LOCKED_MESSAGE
          );
          setError(null);
        } else {
          setLockedMessage(null);
          setError(
            typeof json?.error === "string" && json.error.trim()
              ? json.error.trim()
              : "ไม่มีสิทธิ์เข้าถึงรายงานนี้"
          );
        }
        return;
      }

      if (!res.ok || !json?.success) {
        throw new Error(json?.error || "โหลดรายงานไม่สำเร็จ กรุณาลองอีกครั้ง");
      }

      const payload = json.data as ReportData;
      setUpdatedAt(Date.now());
      setLockedMessage(null);
      setError(null);
      setReportData(payload);
      if (typeof payload.access?.extendedReportsAllowed === "boolean") {
        setExtendedReportsAllowed(payload.access.extendedReportsAllowed);
      }
    } catch {
      if (!controller.signal.aborted) {
        setLockedMessage(null);
        setError("โหลดรายงานไม่สำเร็จ กรุณาตรวจสอบการเชื่อมต่อแล้วลองอีกครั้ง");
      }
    } finally {
      if (!controller.signal.aborted) {
        setIsLoading(false);
        setIsRefreshing(false);
      }
    }
  }, []);

  useEffect(() => {
    const initial = setTimeout(() => void fetchReports(dateRange), 0);
    return () => {
      clearTimeout(initial);
      activeRequest.current?.abort();
      activeExportRequest.current?.abort();
    };
  }, [dateRange, fetchReports]);

  const changeRange = (rangeKey: string) => {
    if (rangeKey === dateRange) return;
    activeRequest.current?.abort();
    activeExportRequest.current?.abort();
    activeExportRequest.current = null;
    setError(null);
    setExportError(null);
    setExportingKind(null);
    setLockedMessage(null);
    setIsLoading(true);
    setIsRefreshing(false);
    setDateRange(rangeKey);
  };

  const refreshReports = () => {
    activeExportRequest.current?.abort();
    activeExportRequest.current = null;
    setError(null);
    setExportError(null);
    setExportingKind(null);
    setLockedMessage(null);
    setIsRefreshing(true);
    return fetchReports(dateRange);
  };

  const canExport =
    !isLoading &&
    !isRefreshing &&
    !error &&
    !lockedMessage &&
    Boolean(reportData) &&
    reportData?.range === dateRange &&
    exportingKind === null;

  const fetchFullReportForExport = async (
    rangeKey: string,
    signal: AbortSignal
  ): Promise<SalesReportExportInput> => {
    const res = await fetch(buildReportUrl(rangeKey, true), {
      cache: "no-store",
      signal,
    });
    const json = await res.json().catch(() => null);
    if (res.status === 403) {
      if (isExtendedReportRange(rangeKey)) {
        setExtendedReportsAllowed(false);
      }
      throw new Error(json?.error || DEFAULT_LOCKED_MESSAGE);
    }
    if (!res.ok || !json?.success || !json?.data) {
      throw new Error(json?.error || "ส่งออกรายงานไม่สำเร็จ กรุณาลองใหม่อีกครั้ง");
    }
    return json.data as SalesReportExportInput;
  };

  const handleExportXlsx = async () => {
    if (!canExport) return;
    activeExportRequest.current?.abort();
    const controller = new AbortController();
    activeExportRequest.current = controller;
    setExportError(null);
    setExportingKind("xlsx");
    try {
      const fullData = await fetchFullReportForExport(dateRange, controller.signal);
      if (controller.signal.aborted) return;
      const bytes = buildSalesReportXlsx(fullData);
      const blob = new Blob([new Uint8Array(bytes)], {
        type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      });
      triggerDownload(blob, reportExportFilename("xlsx", fullData));
    } catch (err) {
      if (controller.signal.aborted) return;
      setExportError(
        err instanceof Error && err.message
          ? err.message
          : "ไม่สามารถสร้างไฟล์ Excel ได้ กรุณาตรวจสอบการเชื่อมต่อแล้วลองอีกครั้ง"
      );
    } finally {
      if (activeExportRequest.current === controller) {
        activeExportRequest.current = null;
        setExportingKind(null);
      }
    }
  };

  const handleExportSummaryCsv = () => {
    if (!canExport || !reportData) return;
    setExportError(null);
    const blob = new Blob([reportCsv(reportData)], { type: "text/csv;charset=utf-8" });
    triggerDownload(blob, reportExportFilename("summary-csv", reportData));
  };

  const handleExportOrdersCsv = async () => {
    if (!canExport) return;
    activeExportRequest.current?.abort();
    const controller = new AbortController();
    activeExportRequest.current = controller;
    setExportError(null);
    setExportingKind("orders-csv");
    try {
      const fullData = await fetchFullReportForExport(dateRange, controller.signal);
      if (controller.signal.aborted) return;
      const blob = new Blob([ordersDetailCsv(fullData)], { type: "text/csv;charset=utf-8" });
      triggerDownload(blob, reportExportFilename("orders-csv", fullData));
    } catch (err) {
      if (controller.signal.aborted) return;
      setExportError(
        err instanceof Error && err.message
          ? err.message
          : "ไม่สามารถส่งออก CSV รายออเดอร์ได้ กรุณาลองใหม่อีกครั้ง"
      );
    } finally {
      if (activeExportRequest.current === controller) {
        activeExportRequest.current = null;
        setExportingKind(null);
      }
    }
  };

  const isFreeLimited = extendedReportsAllowed === false;
  const lockSuffix = isFreeLimited ? " 🔒" : "";
  const activeRangeLabel = getRangeLabel(dateRange, last12Months);
  const isMonthly =
    dateRange === "3m" || dateRange === "12m" || Boolean(reportData?.period?.monthly);

  const dailySales = reportData?.dailySales || [];
  const topItems = reportData?.topItems || [];
  const allMenuItemsCount = reportData?.allMenuItems?.length ?? topItems.length;
  const categoryBreakdown = reportData?.categoryBreakdown || [];
  const summary = reportData?.summary;
  const maxSaleAmount = Math.max(...dailySales.map((d) => d.rawAmount), 100);

  return (
    <div className="p-4 sm:p-6 lg:p-8 space-y-6 max-w-7xl mx-auto font-sans">
      <div>
        <h1 className="text-2xl font-bold">รายงานยอดขายและรับเงิน</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          แยกยอดขายตามวันที่สั่ง และยอดรับเงินจริงตามวันที่ชำระ · เวลาไทย
        </p>
      </div>

      {/* Controls & Export Bar */}
      <div className="flex flex-col lg:flex-row justify-between items-stretch lg:items-center gap-3">
        <div className="flex flex-wrap sm:flex-nowrap items-center gap-2">
          {/* Date Range Selector */}
          <div className="flex min-w-0 flex-1 items-center gap-2 bg-card border border-border rounded-lg px-3 min-h-11 sm:min-h-9 shadow-2xs focus-within:ring-2 focus-within:ring-ring">
            <Calendar className="size-4 text-muted-foreground shrink-0" aria-hidden="true" />
            <select
              className="bg-card border-none text-xs text-card-foreground cursor-pointer outline-none min-w-0 w-full min-h-11 sm:min-h-9"
              aria-label="ช่วงเวลาของรายงาน"
              value={dateRange}
              onChange={(e) => changeRange(e.target.value)}
            >
              <option value="today">วันนี้</option>
              <option value="7d">7 วันล่าสุด</option>
              <option value="month">เดือนนี้{lockSuffix}</option>
              <optgroup label="เลือกเดือนย้อนหลัง 12 เดือน">
                {last12Months.map((m) => (
                  <option key={m.value} value={m.value}>
                    {m.shortLabel}
                    {lockSuffix}
                  </option>
                ))}
              </optgroup>
              <option value="3m">3 เดือนล่าสุด{lockSuffix}</option>
              <option value="12m">รวม 12 เดือนล่าสุด{lockSuffix}</option>
            </select>
          </div>

          <Button
            type="button"
            onClick={() => refreshReports()}
            disabled={isRefreshing || isLoading}
            variant="outline"
            size="sm"
            className="h-11 sm:h-9 shrink-0 text-xs"
          >
            <RefreshCw className={isRefreshing ? "animate-spin" : ""} data-icon="inline-start" />
            <span>รีเฟรช</span>
          </Button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            onClick={() => void handleExportXlsx()}
            disabled={!canExport}
            size="sm"
            className="h-11 sm:h-9 text-xs"
          >
            {exportingKind === "xlsx" ? (
              <Loader2 className="animate-spin" data-icon="inline-start" />
            ) : (
              <FileSpreadsheet data-icon="inline-start" />
            )}
            <span>{exportingKind === "xlsx" ? "กำลังสร้าง Excel..." : "ดาวน์โหลด Excel (.xlsx)"}</span>
          </Button>

          <Button
            type="button"
            onClick={handleExportSummaryCsv}
            disabled={!canExport}
            variant="outline"
            size="sm"
            className="h-11 sm:h-9 text-xs"
          >
            <Download data-icon="inline-start" />
            <span>CSV สรุปยอด</span>
          </Button>

          <Button
            type="button"
            onClick={() => void handleExportOrdersCsv()}
            disabled={!canExport}
            variant="outline"
            size="sm"
            className="h-11 sm:h-9 text-xs"
          >
            {exportingKind === "orders-csv" ? (
              <Loader2 className="animate-spin" data-icon="inline-start" />
            ) : (
              <Download data-icon="inline-start" />
            )}
            <span>{exportingKind === "orders-csv" ? "กำลังส่งออก..." : "CSV รายออเดอร์"}</span>
          </Button>
        </div>
      </div>

      {/* Free Plan Inline Callout Strip */}
      {isFreeLimited && !lockedMessage && (
        <div
          role="status"
          className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl border border-amber-300/70 bg-amber-50 px-4 py-3 text-xs text-amber-950 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200 sm:text-sm"
        >
          <div className="flex min-w-0 flex-1 items-start gap-2">
            <Lock className="mt-0.5 size-4 shrink-0 text-amber-800 dark:text-amber-300" aria-hidden="true" />
            <p className="min-w-0 flex-1">
              แพ็กเกจ Free ดูรายงานได้เฉพาะวันนี้และ 7 วันล่าสุด — อัปเกรดเป็น Starter หรือ Pro เพื่อปลดล็อกรายงานย้อนหลัง 12 เดือน เลือกดูรายเดือน และส่งออก Excel/CSV
            </p>
          </div>
          <Button
            variant="outline"
            size="sm"
            render={<Link href="/dashboard/billing" />}
            className="min-h-11 sm:min-h-9 shrink-0 self-start sm:self-center border-amber-400/70 bg-background text-xs font-semibold text-amber-950 hover:bg-amber-100 dark:border-amber-700 dark:bg-amber-950/60 dark:text-amber-100"
          >
            ดูแพ็กเกจ / อัปเกรด
          </Button>
        </div>
      )}

      <RefreshStatus updatedAt={updatedAt} failed={Boolean(error)} />

      {error && (
        <div
          role="alert"
          className="rounded-lg border border-destructive/30 bg-destructive/5 p-4 text-sm text-destructive"
        >
          {error}
        </div>
      )}

      {exportError && (
        <div
          role="alert"
          className="rounded-lg border border-destructive/30 bg-destructive/5 p-3.5 text-sm text-destructive"
        >
          {exportError}
        </div>
      )}

      {isLoading ? (
        <div role="status" className="space-y-6">
          <span className="sr-only">กำลังโหลดรายงานยอดขายและรับเงิน</span>
          <div className="grid grid-cols-1 gap-3 lg:grid-cols-3">
            {[0, 1, 2].map((item) => (
              <Card key={item} className="h-28 justify-between p-4">
                <Skeleton className="h-4 w-24" />
                <Skeleton className="h-8 w-36" />
              </Card>
            ))}
          </div>
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <Card className="p-5 h-28 justify-between">
              <Skeleton className="h-4 w-32" />
              <Skeleton className="h-8 w-44" />
            </Card>
            <Card className="p-5 h-28 justify-between">
              <Skeleton className="h-4 w-32" />
              <Skeleton className="h-8 w-44" />
            </Card>
          </div>
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
            <Card className="xl:col-span-8 p-5 h-80 justify-between">
              <Skeleton className="h-5 w-48" />
              <Skeleton className="h-56 w-full rounded-lg" />
            </Card>
            <Card className="xl:col-span-4 p-5 h-80 justify-between">
              <Skeleton className="h-5 w-36" />
              <div className="space-y-2 mt-4">
                {[1, 2, 3, 4].map((i) => (
                  <Skeleton key={i} className="h-10 w-full" />
                ))}
              </div>
            </Card>
          </div>
        </div>
      ) : lockedMessage ? (
        <Card className="border-amber-300/70 bg-amber-50/40 dark:border-amber-800 dark:bg-amber-950/20">
          <CardContent className="flex flex-col items-center gap-4 px-6 py-10 text-center">
            <div className="flex size-12 items-center justify-center rounded-2xl border border-amber-300 bg-amber-100/80 text-amber-900 dark:border-amber-800 dark:bg-amber-950/60 dark:text-amber-200">
              <Lock className="size-6" aria-hidden="true" />
            </div>
            <div className="max-w-lg space-y-1.5">
              <h2 className="text-lg font-bold text-foreground">
                รายงานช่วง “{activeRangeLabel}” สำหรับแพ็กเกจ Starter และ Pro
              </h2>
              <p className="text-sm leading-relaxed text-muted-foreground">
                {lockedMessage}
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
              <Button
                type="button"
                variant="outline"
                onClick={() => changeRange("7d")}
                className="min-h-11 px-4 text-sm"
              >
                กลับไปดู 7 วันล่าสุด
              </Button>
              <Button
                render={<Link href="/dashboard/billing" />}
                className="min-h-11 px-4 text-sm font-semibold"
              >
                <CreditCard className="size-4" aria-hidden="true" />
                <span>อัปเกรดเป็น Starter / Pro</span>
              </Button>
            </div>
          </CardContent>
        </Card>
      ) : reportData?.range === dateRange ? (
        <>
          {reportData.truncated && (
            <div
              role="status"
              className="flex items-start gap-2.5 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3.5 text-sm text-amber-900 dark:text-amber-200"
            >
              <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
              <span>ข้อมูลในช่วงเวลานี้เกิน 20,000 ออเดอร์ รายงานแสดงเฉพาะ 20,000 รายการล่าสุด</span>
            </div>
          )}

          {reportData.receipts && (
            <ReceiptSummary receipts={reportData.receipts} monthly={isMonthly} />
          )}

          <div>
            <h2 className="text-lg font-semibold">ยอดขายตามวันที่สั่ง</h2>
            <p className="mt-1 text-sm text-muted-foreground">
              รวมออเดอร์ที่ยังไม่ชำระเงิน ไม่นับออเดอร์ที่ยกเลิก
            </p>
          </div>

          {/* Top Quick KPI Summary Cards */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <Card className="border-border">
              <CardHeader className="p-5 flex flex-wrap flex-row items-center justify-between gap-3 pb-2">
                <div className="min-w-0 flex-1">
                  <CardDescription className="text-xs uppercase font-semibold tracking-wider">
                    ยอดขายรวม · {activeRangeLabel}
                  </CardDescription>
                  <CardTitle className="text-2xl lg:text-3xl font-extrabold tracking-tight mt-1 text-foreground tabular-nums">
                    ฿
                    {(reportData?.totalRevenue || 0).toLocaleString("th-TH", {
                      minimumFractionDigits: 2,
                      maximumFractionDigits: 2,
                    })}
                  </CardTitle>
                </div>
                <div className="size-10 shrink-0 rounded-lg bg-muted border border-border flex items-center justify-center text-foreground">
                  <Banknote className="size-5" />
                </div>
              </CardHeader>
              {summary && (
                <CardContent className="px-5 pb-4 pt-0 text-xs text-muted-foreground flex flex-wrap gap-x-3 gap-y-1">
                  <span>เฉลี่ย ฿{formatBahtDisplay(summary.averageOrderCents)} / ออเดอร์</span>
                  {summary.unpaidOrdersCount > 0 && (
                    <span>
                      · ค้างชำระ {summary.unpaidOrdersCount.toLocaleString("th-TH")} ออเดอร์ (฿
                      {formatBahtDisplay(summary.unpaidAmountCents)})
                    </span>
                  )}
                </CardContent>
              )}
            </Card>

            <Card className="border-border">
              <CardHeader className="p-5 flex flex-wrap flex-row items-center justify-between gap-3 pb-2">
                <div className="min-w-0 flex-1">
                  <CardDescription className="text-xs uppercase font-semibold tracking-wider">
                    จำนวนออเดอร์ทั้งหมด · {activeRangeLabel}
                  </CardDescription>
                  <CardTitle className="text-2xl lg:text-3xl font-extrabold tracking-tight mt-1 text-foreground tabular-nums">
                    {(reportData?.totalOrdersCount || 0).toLocaleString("th-TH")} ออเดอร์
                  </CardTitle>
                </div>
                <div className="size-10 shrink-0 rounded-lg bg-muted border border-border flex items-center justify-center text-foreground">
                  <TrendingUp className="size-5" />
                </div>
              </CardHeader>
              {summary && (
                <CardContent className="px-5 pb-4 pt-0 text-xs text-muted-foreground flex flex-wrap gap-x-3 gap-y-1">
                  <span>รวม {summary.totalItemQty.toLocaleString("th-TH")} ชิ้น/รายการ</span>
                  {summary.cancelledOrdersCount > 0 && (
                    <span>
                      · ยกเลิก {summary.cancelledOrdersCount.toLocaleString("th-TH")} ออเดอร์ (฿
                      {formatBahtDisplay(summary.cancelledAmountCents)})
                    </span>
                  )}
                </CardContent>
              )}
            </Card>
          </div>

          {/* Main Reports Bento Grid */}
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
            {/* Sales Bar Chart Card */}
            <Card className="xl:col-span-8 border-border flex flex-col">
              <CardHeader className="flex flex-wrap flex-row items-center justify-between gap-3 pb-3 border-b border-border bg-card">
                <div className="flex items-center gap-2">
                  <BarChart3 className="size-4 text-foreground" />
                  <CardTitle className="text-base font-bold">
                    {isMonthly ? "ยอดขายรายเดือน" : "ยอดขายรายวัน"}
                  </CardTitle>
                </div>
                <Badge variant="outline" className="text-xs gap-1.5">
                  <CalendarDays className="size-3" />
                  <span>{activeRangeLabel}</span>
                </Badge>
              </CardHeader>

              <CardContent className="pt-2">
                <p className="mb-3 text-xs text-muted-foreground">
                  หน่วย: บาท · เลื่อนแนวนอนเพื่อดูครบทุกช่วงเวลา
                </p>
                <div className="flex min-w-0 gap-2">
                  <div
                    aria-hidden="true"
                    className="flex h-[200px] w-12 sm:w-16 shrink-0 flex-col justify-between text-right text-xs tabular-nums text-muted-foreground"
                  >
                    <span>{maxSaleAmount.toLocaleString("th-TH", { maximumFractionDigits: 0 })}</span>
                    <span>{(maxSaleAmount / 2).toLocaleString("th-TH", { maximumFractionDigits: 0 })}</span>
                    <span>0</span>
                  </div>
                  <div
                    className="min-w-0 flex-1 overflow-x-auto pb-2"
                    tabIndex={0}
                    role="region"
                    aria-label={isMonthly ? "กราฟยอดขาย เลื่อนเพื่อดูแต่ละเดือน" : "กราฟยอดขาย เลื่อนเพื่อดูแต่ละวัน"}
                  >
                    <div
                      className="relative"
                      style={{ minWidth: dailySales.length * (isMonthly ? 84 : 44) }}
                    >
                      <div
                        aria-hidden="true"
                        className="pointer-events-none absolute inset-x-0 top-0 flex h-[200px] flex-col justify-between"
                      >
                        {[0, 1, 2].map((line) => (
                          <div key={line} className="border-t border-dashed border-border" />
                        ))}
                      </div>
                      <div
                        className="relative grid gap-2"
                        style={{
                          gridTemplateColumns: `repeat(${Math.max(dailySales.length, 1)}, minmax(0, 1fr))`,
                        }}
                      >
                        {dailySales.map((item, idx) => {
                          const barTooltipAlign =
                            idx === 0
                              ? "left-0 translate-x-0"
                              : idx === dailySales.length - 1
                                ? "right-0 left-auto translate-x-0"
                                : "left-1/2 -translate-x-1/2";
                          return (
                            <div key={item.dateStr} className="min-w-0 text-center">
                              <div
                                className="group relative flex h-[200px] items-end justify-center focus-visible:outline-2 focus-visible:outline-ring"
                                tabIndex={0}
                                aria-label={`${item.dateStr}: ${item.amount}`}
                                title={`${item.dateStr}: ${item.amount}`}
                              >
                                <div
                                  className={`w-full max-w-12 rounded-t-sm ${item.highlight ? "bg-primary" : "bg-primary/50"}`}
                                  style={{ height: `${(item.rawAmount / maxSaleAmount) * 200}px` }}
                                />
                                <span className={`pointer-events-none absolute top-1 ${barTooltipAlign} z-10 whitespace-nowrap rounded bg-foreground px-1.5 py-1 text-[10px] text-background opacity-0 group-hover:opacity-100 group-focus:opacity-100 tabular-nums`}>
                                  {item.amount}
                                </span>
                              </div>
                              <div className="mt-2 text-[11px] text-muted-foreground">{item.day}</div>
                              {(dateRange === "7d" || dateRange === "today") && (
                                <div className="text-[10px] text-muted-foreground">
                                  {item.dateStr.slice(8)}/{item.dateStr.slice(5, 7)}
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                </div>
                {dailySales.every((item) => item.rawAmount === 0) && (
                  <p className="mt-3 text-center text-sm text-muted-foreground">
                    ยังไม่มียอดขายในช่วงเวลานี้
                  </p>
                )}
              </CardContent>
            </Card>

            {/* Top Items Table Card */}
            <Card className="xl:col-span-4 border-border flex flex-col overflow-hidden">
              <CardHeader className="flex flex-wrap flex-row items-center justify-between gap-3 pb-3 border-b border-border bg-card">
                <div className="flex items-center gap-2">
                  <Trophy className="size-4 text-foreground" />
                  <CardTitle className="text-base font-bold">เมนูขายดีสูงสุด</CardTitle>
                </div>
                <Badge variant="outline" className="text-[11px]">
                  {allMenuItemsCount > topItems.length
                    ? `${topItems.length} จาก ${allMenuItemsCount} เมนู`
                    : `${topItems.length} อันดับแรก`}
                </Badge>
              </CardHeader>

              <CardContent className="p-0 flex-1">
                {topItems.length === 0 ? (
                  <div className="py-12 text-center text-muted-foreground text-xs">
                    ยังไม่มีข้อมูลการขายในช่วงเวลานี้
                  </div>
                ) : (
                  <Table containerClassName="max-h-[340px] overflow-y-auto">
                    <TableHeader className="bg-muted/40">
                      <TableRow>
                        <TableHead className="text-xs">รายการ</TableHead>
                        <TableHead className="text-right text-xs">จำนวน</TableHead>
                        <TableHead className="text-right text-xs">ยอดขาย</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {topItems.map((item) => (
                        <TableRow key={item.name} className="hover:bg-muted/30">
                          <TableCell className="font-semibold text-xs text-foreground whitespace-normal break-words max-w-[180px]">
                            {item.name}
                          </TableCell>
                          <TableCell className="whitespace-nowrap text-right text-xs text-muted-foreground tabular-nums">
                            {item.qty}
                          </TableCell>
                          <TableCell className="whitespace-nowrap text-right text-xs font-bold text-foreground tabular-nums">
                            {item.revenue}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                )}
              </CardContent>
              {allMenuItemsCount > topItems.length && (
                <div className="border-t border-border bg-muted/20 px-4 py-2 text-[11px] text-muted-foreground">
                  ดาวน์โหลด Excel หรือ CSV สรุปยอด เพื่อดูครบทั้ง {allMenuItemsCount} เมนู
                </div>
              )}
            </Card>
          </div>

          {/* Category Breakdown Card */}
          {categoryBreakdown.length > 0 && (
            <Card className="border-border overflow-hidden">
              <CardHeader className="flex flex-wrap flex-row items-center justify-between gap-3 pb-3 border-b border-border bg-card">
                <div className="flex items-center gap-2">
                  <Layers className="size-4 text-foreground" />
                  <CardTitle className="text-base font-bold">ยอดขายแยกตามหมวดหมู่</CardTitle>
                </div>
                <Badge variant="outline" className="text-xs">
                  {categoryBreakdown.length} หมวดหมู่
                </Badge>
              </CardHeader>
              <CardContent className="p-0">
                <Table aria-label="ยอดขายแยกตามหมวดหมู่">
                  <TableHeader className="bg-muted/40">
                    <TableRow>
                      <TableHead className="text-xs">หมวดหมู่</TableHead>
                      <TableHead className="text-right text-xs">จำนวนขายได้</TableHead>
                      <TableHead className="text-right text-xs">ยอดขายรวม</TableHead>
                      <TableHead className="text-right text-xs">สัดส่วน</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {categoryBreakdown.map((cat) => (
                      <TableRow key={cat.name} className="hover:bg-muted/30">
                        <TableCell className="font-medium text-xs text-foreground whitespace-normal break-words max-w-[160px] sm:max-w-none">
                          {cat.name}
                        </TableCell>
                        <TableCell className="whitespace-nowrap text-right text-xs text-muted-foreground tabular-nums">
                          {cat.qty.toLocaleString("th-TH")}
                        </TableCell>
                        <TableCell className="whitespace-nowrap text-right text-xs font-semibold text-foreground tabular-nums">
                          ฿{formatBahtDisplay(cat.revenueCents)}
                        </TableCell>
                        <TableCell className="whitespace-nowrap text-right text-xs text-muted-foreground tabular-nums">
                          {cat.sharePct.toFixed(1)}%
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
          )}
        </>
      ) : null}
    </div>
  );
}
