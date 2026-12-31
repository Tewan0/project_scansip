"use client";

import { RefreshStatus } from "@/components/refresh-status";
import { useState, useEffect, useRef, useCallback } from "react";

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
  Download,
  FileSpreadsheet,
  Layers,
  Loader2,
  RefreshCw,
  TrendingUp,
  Trophy,
} from "lucide-react";

interface ReportData extends SalesReportExportInput {
  receipts: ReceiptReport;
  range: string;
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
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);

  const [error, setError] = useState<string | null>(null);
  const [exportingKind, setExportingKind] = useState<"xlsx" | "orders-csv" | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  const activeRequest = useRef<AbortController | null>(null);

  const fetchReports = useCallback(async (rangeKey: string) => {
    activeRequest.current?.abort();
    const controller = new AbortController();
    activeRequest.current = controller;
    try {
      const res = await fetch(`/api/reports?range=${encodeURIComponent(rangeKey)}`, {
        signal: controller.signal,
        cache: "no-store",
      });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error("โหลดรายงานไม่สำเร็จ กรุณาลองอีกครั้ง");
      if (!controller.signal.aborted) {
        setUpdatedAt(Date.now());
        setReportData(json.data);
      }
    } catch {
      if (!controller.signal.aborted) {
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
    };
  }, [dateRange, fetchReports]);

  const changeRange = (rangeKey: string) => {
    if (rangeKey === dateRange) return;
    activeRequest.current?.abort();
    setError(null);
    setExportError(null);
    setIsLoading(true);
    setIsRefreshing(false);
    setDateRange(rangeKey);
  };

  const refreshReports = () => {
    setError(null);
    setExportError(null);
    setIsRefreshing(true);
    return fetchReports(dateRange);
  };

  const canExport =
    !isLoading &&
    !isRefreshing &&
    !error &&
    Boolean(reportData) &&
    reportData?.range === dateRange &&
    exportingKind === null;

  const fetchFullReportForExport = async (rangeKey: string): Promise<SalesReportExportInput> => {
    const res = await fetch(
      `/api/reports?range=${encodeURIComponent(rangeKey)}&includeOrders=1`,
      { cache: "no-store" }
    );
    const json = await res.json().catch(() => null);
    if (!res.ok || !json?.success || !json?.data) {
      throw new Error(json?.error || "ส่งออกรายงานไม่สำเร็จ กรุณาลองใหม่อีกครั้ง");
    }
    return json.data as SalesReportExportInput;
  };

  const handleExportXlsx = async () => {
    if (!canExport) return;
    setExportError(null);
    setExportingKind("xlsx");
    try {
      const fullData = await fetchFullReportForExport(dateRange);
      const bytes = buildSalesReportXlsx(fullData);
      const blob = new Blob([new Uint8Array(bytes)], {
        type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      });
      triggerDownload(blob, reportExportFilename("xlsx", fullData));
    } catch (err) {
      setExportError(
        err instanceof Error && err.message
          ? err.message
          : "ไม่สามารถสร้างไฟล์ Excel ได้ กรุณาตรวจสอบการเชื่อมต่อแล้วลองอีกครั้ง"
      );
    } finally {
      setExportingKind(null);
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
    setExportError(null);
    setExportingKind("orders-csv");
    try {
      const fullData = await fetchFullReportForExport(dateRange);
      const blob = new Blob([ordersDetailCsv(fullData)], { type: "text/csv;charset=utf-8" });
      triggerDownload(blob, reportExportFilename("orders-csv", fullData));
    } catch (err) {
      setExportError(
        err instanceof Error && err.message
          ? err.message
          : "ไม่สามารถส่งออก CSV รายออเดอร์ได้ กรุณาลองใหม่อีกครั้ง"
      );
    } finally {
      setExportingKind(null);
    }
  };

  const [now] = useState(() => new Date(Date.now() + 7 * 60 * 60 * 1000));
  const prev1 = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
  const prev2 = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 2, 1));
  const prev3 = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 3, 1));

  const thaiMonths = [
    "ม.ค.", "ก.พ.", "มี.ค.", "เม.ย.", "พ.ค.", "มิ.ย.",
    "ก.ค.", "ส.ค.", "ก.ย.", "ต.ค.", "พ.ย.", "ธ.ค.",
  ];

  const rangeLabels: Record<string, string> = {
    today: "วันนี้",
    "7d": "7 วันล่าสุด",
    month: "เดือนนี้",
    "month-1": `เดือนที่แล้ว (${thaiMonths[prev1.getUTCMonth()]})`,
    "month-2": `2 เดือนที่แล้ว (${thaiMonths[prev2.getUTCMonth()]})`,
    "month-3": `3 เดือนที่แล้ว (${thaiMonths[prev3.getUTCMonth()]})`,
    "3m": "3 เดือนล่าสุด",
  };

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
        <div className="flex items-center gap-2">
          {/* Date Range Selector */}
          <div className="flex items-center gap-2 bg-card border border-border rounded-lg px-3 min-h-9 shadow-2xs focus-within:ring-2 focus-within:ring-ring">
            <Calendar className="size-4 text-muted-foreground shrink-0" />
            <select
              className="bg-card border-none text-xs text-card-foreground cursor-pointer outline-none w-full min-h-9"
              aria-label="ช่วงเวลาของรายงาน"
              value={dateRange}
              onChange={(e) => changeRange(e.target.value)}
            >
              <option value="today">วันนี้</option>
              <option value="7d">7 วันล่าสุด</option>
              <option value="month">เดือนนี้</option>
              <option value="month-1">เดือนที่แล้ว ({thaiMonths[prev1.getUTCMonth()]})</option>
              <option value="month-2">2 เดือนที่แล้ว ({thaiMonths[prev2.getUTCMonth()]})</option>
              <option value="month-3">3 เดือนที่แล้ว ({thaiMonths[prev3.getUTCMonth()]})</option>
              <option value="3m">3 เดือนล่าสุด</option>
            </select>
          </div>

          <Button
            type="button"
            onClick={() => refreshReports()}
            disabled={isRefreshing || isLoading}
            variant="outline"
            size="sm"
            className="h-9 text-xs"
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
            className="h-9 text-xs"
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
            className="h-9 text-xs"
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
            className="h-9 text-xs"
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
          <div className="grid gap-3 sm:grid-cols-3">
            {[0, 1, 2].map((item) => (
              <Card key={item} className="h-28 justify-between p-4">
                <Skeleton className="h-4 w-24" />
                <Skeleton className="h-8 w-36" />
              </Card>
            ))}
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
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
            <ReceiptSummary receipts={reportData.receipts} monthly={dateRange === "3m"} />
          )}

          <div>
            <h2 className="text-lg font-semibold">ยอดขายตามวันที่สั่ง</h2>
            <p className="mt-1 text-sm text-muted-foreground">
              รวมออเดอร์ที่ยังไม่ชำระเงิน ไม่นับออเดอร์ที่ยกเลิก
            </p>
          </div>

          {/* Top Quick KPI Summary Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <Card className="border-border">
              <CardHeader className="p-5 flex flex-wrap flex-row items-center justify-between gap-3 pb-2">
                <div>
                  <CardDescription className="text-xs uppercase font-semibold tracking-wider">
                    ยอดขายรวม · {rangeLabels[dateRange]}
                  </CardDescription>
                  <CardTitle className="text-3xl font-extrabold tracking-tight mt-1 text-foreground tabular-nums">
                    ฿
                    {(reportData?.totalRevenue || 0).toLocaleString("th-TH", {
                      minimumFractionDigits: 2,
                      maximumFractionDigits: 2,
                    })}
                  </CardTitle>
                </div>
                <div className="size-10 rounded-lg bg-muted border border-border flex items-center justify-center text-foreground">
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
                <div>
                  <CardDescription className="text-xs uppercase font-semibold tracking-wider">
                    จำนวนออเดอร์ทั้งหมด · {rangeLabels[dateRange]}
                  </CardDescription>
                  <CardTitle className="text-3xl font-extrabold tracking-tight mt-1 text-foreground tabular-nums">
                    {(reportData?.totalOrdersCount || 0).toLocaleString("th-TH")} ออเดอร์
                  </CardTitle>
                </div>
                <div className="size-10 rounded-lg bg-muted border border-border flex items-center justify-center text-foreground">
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
                    {dateRange === "3m" ? "ยอดขายรายเดือน" : "ยอดขายรายวัน"}
                  </CardTitle>
                </div>
                <Badge variant="outline" className="text-xs gap-1.5">
                  <CalendarDays className="size-3" />
                  <span>{rangeLabels[dateRange]}</span>
                </Badge>
              </CardHeader>

              <CardContent className="pt-2">
                <p className="mb-3 text-xs text-muted-foreground">
                  หน่วย: บาท · เลื่อนแนวนอนเพื่อดูครบทุกช่วงเวลา
                </p>
                <div className="flex min-w-0 gap-2">
                  <div
                    aria-hidden="true"
                    className="flex h-[200px] w-20 shrink-0 flex-col justify-between text-right text-xs tabular-nums text-muted-foreground"
                  >
                    <span>{maxSaleAmount.toLocaleString("th-TH")}</span>
                    <span>{(maxSaleAmount / 2).toLocaleString("th-TH")}</span>
                    <span>0</span>
                  </div>
                  <div
                    className="min-w-0 flex-1 overflow-x-auto pb-2"
                    tabIndex={0}
                    role="region"
                    aria-label="กราฟยอดขาย เลื่อนเพื่อดูแต่ละวัน"
                  >
                    <div
                      className="relative"
                      style={{ minWidth: dailySales.length * (dateRange === "3m" ? 100 : 44) }}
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
                        {dailySales.map((item) => (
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
                              <span className="pointer-events-none absolute inset-x-0 top-1 rounded bg-foreground px-0.5 py-1 text-[10px] text-background opacity-0 group-hover:opacity-100 group-focus:opacity-100">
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
                        ))}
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

              <CardContent className="p-0 flex-1 overflow-x-auto max-h-[340px]">
                {topItems.length === 0 ? (
                  <div className="py-12 text-center text-muted-foreground text-xs">
                    ยังไม่มีข้อมูลการขายในช่วงเวลานี้
                  </div>
                ) : (
                  <Table>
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
                          <TableCell className="text-right text-xs text-muted-foreground tabular-nums">
                            {item.qty}
                          </TableCell>
                          <TableCell className="text-right text-xs font-bold text-foreground tabular-nums">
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
              <CardContent className="p-0 overflow-x-auto">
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
                        <TableCell className="font-medium text-xs text-foreground">
                          {cat.name}
                        </TableCell>
                        <TableCell className="text-right text-xs text-muted-foreground tabular-nums">
                          {cat.qty.toLocaleString("th-TH")}
                        </TableCell>
                        <TableCell className="text-right text-xs font-semibold text-foreground tabular-nums">
                          ฿{formatBahtDisplay(cat.revenueCents)}
                        </TableCell>
                        <TableCell className="text-right text-xs text-muted-foreground tabular-nums">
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
