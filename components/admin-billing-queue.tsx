"use client";

import { useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  AlertTriangle,
  Calendar,
  CheckCircle2,
  Clock,
  CreditCard,
  ExternalLink,
  Eye,
  Mail,
  Receipt,
  RotateCw,
  XCircle,
} from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardHeader,
} from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import {
  PLAN_QUOTA_PRESETS,
  SUBSCRIPTION_REQUEST_STATUS_LABELS,
  type BillingCycleMonths,
  type PaidStorePlan,
  type StorePlan,
  type SubscriptionInfo,
  type SubscriptionRequestStatus,
} from "@/lib/plans";
import {
  STORE_PLAN_LABELS,
  type StoreStatus,
} from "@/lib/store-governance";

export type AdminBillingCounts = Record<"all" | SubscriptionRequestStatus, number>;

export interface AdminBillingRequestRow {
  id: string;
  storeId: string;
  requestedPlan: PaidStorePlan;
  months: BillingCycleMonths;
  amountCents: number;
  provider: "manual_promptpay" | "stripe" | "omise";
  providerRef: string | null;
  slipPath: string | null;
  slipUrl: string | null;
  transferRef: string | null;
  transferredAt: string | null;
  note: string | null;
  status: SubscriptionRequestStatus;
  reviewedBy: string | null;
  reviewedAt: string | null;
  reviewNote: string | null;
  appliedStartsAt: string | null;
  appliedEndsAt: string | null;
  createdAt: string;
  updatedAt: string;
  store: {
    id: string;
    name: string;
    slug: string | null;
    status: StoreStatus;
    plan: StorePlan;
    effectivePlan: StorePlan;
    maxTables: number;
    dailyAiLimit: number;
    subscriptionEndsAt: string | null;
    subscription: SubscriptionInfo;
    ownerEmail: string | null;
  } | null;
}

export interface AdminBillingQueueProps {
  onCountsChange?: (counts: AdminBillingCounts) => void;
  onActionComplete?: (message: string) => void;
  onError?: (message: string) => void;
}

type BillingStatusFilter = "pending" | "approved" | "rejected" | "cancelled" | "all";

const EMPTY_COUNTS: AdminBillingCounts = {
  all: 0,
  pending: 0,
  approved: 0,
  rejected: 0,
  cancelled: 0,
};

const BILLING_FILTER_OPTIONS: { key: BillingStatusFilter; label: string }[] = [
  { key: "pending", label: SUBSCRIPTION_REQUEST_STATUS_LABELS.pending },
  { key: "approved", label: SUBSCRIPTION_REQUEST_STATUS_LABELS.approved },
  { key: "rejected", label: SUBSCRIPTION_REQUEST_STATUS_LABELS.rejected },
  { key: "cancelled", label: SUBSCRIPTION_REQUEST_STATUS_LABELS.cancelled },
  { key: "all", label: "ทั้งหมด" },
];

function safeHttpsUrl(value: string | null | undefined): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed || !trimmed.startsWith("https://")) return null;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "https:" && parsed.hostname ? parsed.href : null;
  } catch {
    return null;
  }
}

function formatBahtExact(cents: number): string {
  return `฿${(cents / 100).toLocaleString("th-TH", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function formatBangkokDate(value: string | null | undefined): string {
  if (!value) return "-";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "-";
  return new Intl.DateTimeFormat("th-TH", {
    timeZone: "Asia/Bangkok",
    dateStyle: "medium",
  }).format(date);
}

function formatBangkokDateTime(value: string | null | undefined): string {
  if (!value) return "-";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "-";
  return new Intl.DateTimeFormat("th-TH", {
    timeZone: "Asia/Bangkok",
    dateStyle: "medium",
    timeStyle: "short",
  }).format(date);
}

function statusBadgeClass(status: SubscriptionRequestStatus): string {
  switch (status) {
    case "pending":
      return "border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-700 dark:bg-amber-950/50 dark:text-amber-200";
    case "approved":
      return "border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300";
    case "rejected":
      return "border-destructive/40 bg-destructive/10 text-destructive";
    case "cancelled":
      return "border-border bg-muted text-muted-foreground";
  }
}

export function AdminBillingQueue({
  onCountsChange,
  onActionComplete,
}: AdminBillingQueueProps) {
  const [statusFilter, setStatusFilter] = useState<BillingStatusFilter>("pending");
  const [requests, setRequests] = useState<AdminBillingRequestRow[]>([]);
  const [counts, setCounts] = useState<AdminBillingCounts>(EMPTY_COUNTS);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [refreshTick, setRefreshTick] = useState(0);
  const [busyRequestId, setBusyRequestId] = useState<string | null>(null);

  // Slip Lightbox Dialog
  const [slipLightbox, setSlipLightbox] = useState<{
    url: string;
    storeName: string;
    planLabel: string;
    amountLabel: string;
    transferRef: string | null;
  } | null>(null);

  // Approve Dialog
  const [approveTarget, setApproveTarget] = useState<AdminBillingRequestRow | null>(null);
  const [approveNote, setApproveNote] = useState("");
  const [approveError, setApproveError] = useState<string | null>(null);

  // Reject Dialog
  const [rejectTarget, setRejectTarget] = useState<AdminBillingRequestRow | null>(null);
  const [rejectNote, setRejectNote] = useState("");
  const [rejectError, setRejectError] = useState<string | null>(null);

  const fetchSeqRef = useRef(0);
  const onCountsChangeRef = useRef(onCountsChange);

  useEffect(() => {
    onCountsChangeRef.current = onCountsChange;
  }, [onCountsChange]);

  useEffect(() => {
    const seq = ++fetchSeqRef.current;
    const controller = new AbortController();
    let cancelled = false;

    const loadQueue = async () => {
      setLoading(true);
      setError(null);
      try {
        const res = await fetch(
          `/api/admin/billing?status=${encodeURIComponent(statusFilter)}`,
          { cache: "no-store", signal: controller.signal }
        );
        const json = await res.json().catch(() => null);
        if (cancelled || controller.signal.aborted || seq !== fetchSeqRef.current) return;
        if (!res.ok || !json?.success) {
          throw new Error(json?.error || "ไม่สามารถโหลดรายการคำขอต่ออายุและสลิปได้");
        }
        setRequests(Array.isArray(json.data) ? (json.data as AdminBillingRequestRow[]) : []);
        if (json.counts) {
          setCounts(json.counts as AdminBillingCounts);
          onCountsChangeRef.current?.(json.counts as AdminBillingCounts);
        }
      } catch (err) {
        if (cancelled || controller.signal.aborted || seq !== fetchSeqRef.current) return;
        const message =
          err instanceof Error && err.message
            ? err.message
            : "ไม่สามารถโหลดรายการคำขอต่ออายุและสลิปได้";
        setError(message);
      } finally {
        if (!cancelled && !controller.signal.aborted && seq === fetchSeqRef.current) {
          setLoading(false);
        }
      }
    };

    void loadQueue();
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [statusFilter, refreshTick]);

  const openApproveDialog = (reqItem: AdminBillingRequestRow) => {
    setApproveTarget(reqItem);
    setApproveNote("");
    setApproveError(null);
  };

  const openRejectDialog = (reqItem: AdminBillingRequestRow) => {
    setRejectTarget(reqItem);
    setRejectNote("");
    setRejectError(null);
  };

  const handleApproveSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!approveTarget || busyRequestId) return;
    const trimmedNote = approveNote.trim();
    if (trimmedNote.length > 500) {
      setApproveError("หมายเหตุการตรวจสอบต้องยาวไม่เกิน 500 ตัวอักษร");
      return;
    }

    setBusyRequestId(approveTarget.id);
    setApproveError(null);

    try {
      const res = await fetch(
        `/api/admin/billing/${encodeURIComponent(approveTarget.id)}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "approve",
            reviewNote: trimmedNote || null,
          }),
        }
      );
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.success) {
        const msg = json?.error || "ไม่สามารถอนุมัติคำขอได้ กรุณาลองใหม่";
        setApproveError(msg);
        return;
      }

      const storeLabel = approveTarget.store?.name || "ร้านค้า";
      const planLabel = STORE_PLAN_LABELS[approveTarget.requestedPlan];
      const months = approveTarget.months;
      setApproveTarget(null);
      setApproveNote("");
      setRefreshTick((n) => n + 1);
      onActionComplete?.(
        `อนุมัติแพ็กเกจ ${planLabel} (+${months} เดือน) ให้ร้าน "${storeLabel}" เรียบร้อยแล้ว`
      );
    } catch {
      const msg = "ไม่สามารถเชื่อมต่อเซิร์ฟเวอร์ได้ กรุณาลองใหม่อีกครั้ง";
      setApproveError(msg);
    } finally {
      setBusyRequestId(null);
    }
  };

  const handleRejectSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rejectTarget || busyRequestId) return;
    const trimmedNote = rejectNote.trim();
    if (!trimmedNote || trimmedNote.length > 500) {
      setRejectError("กรุณาระบุเหตุผลในการปฏิเสธ 1–500 ตัวอักษร");
      return;
    }

    setBusyRequestId(rejectTarget.id);
    setRejectError(null);

    try {
      const res = await fetch(
        `/api/admin/billing/${encodeURIComponent(rejectTarget.id)}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "reject",
            reviewNote: trimmedNote,
          }),
        }
      );
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.success) {
        const msg = json?.error || "ไม่สามารถปฏิเสธคำขอได้ กรุณาลองใหม่";
        setRejectError(msg);
        return;
      }

      const storeLabel = rejectTarget.store?.name || "ร้านค้า";
      setRejectTarget(null);
      setRejectNote("");
      setRefreshTick((n) => n + 1);
      onActionComplete?.(
        `ปฏิเสธคำขอต่ออายุ/อัปเกรดของร้าน "${storeLabel}" เรียบร้อยแล้ว`
      );
    } catch {
      const msg = "ไม่สามารถเชื่อมต่อเซิร์ฟเวอร์ได้ กรุณาลองใหม่อีกครั้ง";
      setRejectError(msg);
    } finally {
      setBusyRequestId(null);
    }
  };

  const approvePreset = approveTarget
    ? PLAN_QUOTA_PRESETS[approveTarget.requestedPlan]
    : null;

  return (
    <div className="space-y-4">
      {/* Filter Pills & Refresh */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div
          className="flex flex-wrap items-center gap-2"
          role="group"
          aria-label="กรองตามสถานะคำขอต่ออายุและสลิป"
        >
          {BILLING_FILTER_OPTIONS.map((option) => {
            const active = statusFilter === option.key;
            return (
              <Button
                key={option.key}
                type="button"
                variant={active ? "default" : "outline"}
                aria-pressed={active}
                onClick={() => setStatusFilter(option.key)}
                className="min-h-11 rounded-full px-3.5 text-xs sm:text-sm"
              >
                <span>{option.label}</span>
                <span className="ml-1 tabular-nums opacity-80">
                  ({counts[option.key]})
                </span>
              </Button>
            );
          })}
        </div>

        <Button
          type="button"
          variant="outline"
          disabled={loading}
          onClick={() => setRefreshTick((n) => n + 1)}
          className="min-h-11 shrink-0 px-3.5 text-sm"
        >
          <RotateCw
            className={`size-4 ${loading ? "animate-spin" : ""}`}
            aria-hidden="true"
          />
          <span>รีเฟรช</span>
        </Button>
      </div>

      {statusFilter === "pending" && (
        <p className="text-xs text-muted-foreground">
          แสดงคำขอรอตรวจสอบเรียงตามลำดับที่ส่งก่อน (FIFO) · ตรวจสอบยอดเงินและชื่อบัญชีก่อนกดอนุมัติ
        </p>
      )}

      {error && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-destructive/30 bg-destructive/10 p-4 text-sm text-destructive"
        >
          <span className="flex items-center gap-2">
            <AlertCircle className="size-4 shrink-0" aria-hidden="true" />
            {error}
          </span>
          <Button
            type="button"
            variant="outline"
            onClick={() => setRefreshTick((n) => n + 1)}
            className="min-h-11"
          >
            ลองใหม่อีกครั้ง
          </Button>
        </div>
      )}

      {loading && requests.length === 0 ? (
        <div role="status" className="space-y-3">
          <span className="sr-only">กำลังโหลดคำขอต่ออายุและสลิป</span>
          {[1, 2, 3].map((idx) => (
            <Card key={idx}>
              <CardContent className="space-y-3 py-4">
                <div className="flex items-center justify-between gap-3">
                  <Skeleton className="h-5 w-48" />
                  <Skeleton className="h-5 w-24 rounded-full" />
                </div>
                <Skeleton className="h-4 w-full max-w-72" />
                <div className="flex gap-2">
                  <Skeleton className="h-11 w-28" />
                  <Skeleton className="h-11 w-28" />
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      ) : requests.length === 0 ? (
        <Card className="border-dashed">
          <CardContent className="py-12 text-center">
            <CreditCard
              className="mx-auto mb-3 size-8 text-muted-foreground"
              aria-hidden="true"
            />
            <p className="text-sm font-medium text-foreground">
              {statusFilter === "pending"
                ? "ไม่มีคำขอต่ออายุหรือสลิปที่รอตรวจสอบในขณะนี้"
                : "ไม่พบคำขอต่ออายุ/อัปเกรดในสถานะที่เลือก"}
            </p>
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-3">
          {requests.map((reqItem) => {
            const safeSlip = safeHttpsUrl(reqItem.slipUrl);
            const isBusy = busyRequestId === reqItem.id;
            const storeName = reqItem.store?.name || "ไม่พบข้อมูลร้านค้า";
            const storeSlug = reqItem.store?.slug || "-";
            const reqPlanLabel = STORE_PLAN_LABELS[reqItem.requestedPlan];

            return (
              <Card key={reqItem.id} className="transition-colors">
                <CardHeader className="pb-2">
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h2 className="break-words text-base font-bold text-foreground sm:text-lg">
                          {storeName}
                        </h2>
                        <Badge
                          variant="outline"
                          className={statusBadgeClass(reqItem.status)}
                        >
                          {SUBSCRIPTION_REQUEST_STATUS_LABELS[reqItem.status]}
                        </Badge>
                        {reqItem.store?.subscription?.isDowngraded && (
                          <Badge
                            variant="outline"
                            className="border-destructive/40 bg-destructive/10 text-destructive"
                          >
                            <AlertTriangle className="size-3" aria-hidden="true" />
                            <span>ลดระดับชั่วคราว (Soft Downgrade)</span>
                          </Badge>
                        )}
                      </div>
                      <p className="break-all font-mono text-xs text-muted-foreground">
                        /r/{storeSlug}
                      </p>
                    </div>

                    <div className="flex shrink-0 items-center gap-1.5 text-xs tabular-nums text-muted-foreground">
                      <Clock className="size-3.5 shrink-0" aria-hidden="true" />
                      <span>ส่งเมื่อ {formatBangkokDateTime(reqItem.createdAt)}</span>
                    </div>
                  </div>
                </CardHeader>

                <CardContent className="space-y-4">
                  <div className="flex flex-col gap-4 sm:flex-row sm:items-start">
                    {/* Slip Thumbnail */}
                    <div className="flex shrink-0 flex-col items-start gap-2 sm:w-44">
                      {safeSlip ? (
                        <div className="w-full overflow-hidden rounded-xl border border-border bg-muted/40">
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src={safeSlip}
                            alt={`สลิปการโอนของร้าน ${storeName}`}
                            loading="lazy"
                            className="h-36 w-full bg-muted/40 object-contain"
                          />
                        </div>
                      ) : (
                        <div className="flex h-36 w-full flex-col items-center justify-center gap-1 rounded-xl border border-dashed border-border bg-muted/20 text-xs text-muted-foreground">
                          <Receipt className="size-5 opacity-60" aria-hidden="true" />
                          <span>ไม่มีรูปสลิป</span>
                        </div>
                      )}

                      {safeSlip && (
                        <Button
                          type="button"
                          variant="outline"
                          onClick={() =>
                            setSlipLightbox({
                              url: safeSlip,
                              storeName,
                              planLabel: `${reqPlanLabel} · ${reqItem.months} เดือน`,
                              amountLabel: formatBahtExact(reqItem.amountCents),
                              transferRef: reqItem.transferRef,
                            })
                          }
                          className="min-h-11 w-full text-xs"
                        >
                          <Eye className="size-4" aria-hidden="true" />
                          <span>ดูสลิปขนาดเต็ม</span>
                        </Button>
                      )}
                    </div>

                    {/* Request & Store Details */}
                    <div className="min-w-0 flex-1 space-y-3">
                      {/* Requested Plan & Exact Server Amount */}
                      <div className="flex flex-wrap items-center gap-2 rounded-xl border border-border bg-muted/30 px-3.5 py-2.5 text-xs sm:text-sm">
                        <Badge variant="secondary" className="text-xs font-bold">
                          ขออัปเกรด/ต่ออายุ: {reqPlanLabel}
                        </Badge>
                        <span className="font-semibold tabular-nums text-foreground">
                          {reqItem.months} เดือน
                        </span>
                        <span className="text-muted-foreground">·</span>
                        <span className="text-base font-extrabold tabular-nums text-primary">
                          {formatBahtExact(reqItem.amountCents)}
                        </span>
                      </div>

                      <dl className="grid grid-cols-1 gap-2 text-xs text-muted-foreground sm:grid-cols-2">
                        <div className="flex items-start gap-1.5 min-w-0">
                          <Mail className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
                          <span className="min-w-0 break-all">
                            เจ้าของร้าน:{" "}
                            <strong className="font-medium text-foreground">
                              {reqItem.store?.ownerEmail || "ไม่ระบุอีเมล"}
                            </strong>
                          </span>
                        </div>

                        <div className="flex items-start gap-1.5 min-w-0">
                          <Calendar className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
                          <span className="min-w-0 break-words">
                            แพ็กเกจปัจจุบัน:{" "}
                            <strong className="font-medium text-foreground">
                              {reqItem.store
                                ? STORE_PLAN_LABELS[reqItem.store.plan]
                                : "-"}
                            </strong>
                            {reqItem.store?.subscriptionEndsAt
                              ? ` (หมดอายุ ${formatBangkokDate(reqItem.store.subscriptionEndsAt)})`
                              : ""}
                          </span>
                        </div>

                        {reqItem.transferRef && (
                          <div className="min-w-0 break-all">
                            เลขอ้างอิงสลิป:{" "}
                            <strong className="break-all font-mono font-medium text-foreground">
                              {reqItem.transferRef}
                            </strong>
                          </div>
                        )}

                        {reqItem.transferredAt && (
                          <div className="min-w-0 tabular-nums">
                            วันเวลาโอน:{" "}
                            <strong className="font-medium text-foreground">
                              {formatBangkokDateTime(reqItem.transferredAt)}
                            </strong>
                          </div>
                        )}
                      </dl>

                      {reqItem.note && (
                        <div className="break-words rounded-lg border border-border bg-background px-3 py-2 text-xs text-foreground">
                          <span className="font-semibold text-muted-foreground">
                            หมายเหตุจากร้าน:{" "}
                          </span>
                          <span>{reqItem.note}</span>
                        </div>
                      )}

                      {reqItem.status === "approved" &&
                        reqItem.appliedStartsAt &&
                        reqItem.appliedEndsAt && (
                          <div className="break-words rounded-lg border border-emerald-300/60 bg-emerald-50/70 px-3 py-2 text-xs text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950/30 dark:text-emerald-200">
                            <span className="font-semibold">อนุมัติแล้ว: </span>
                            <span className="tabular-nums">
                              รอบใช้งาน {formatBangkokDate(reqItem.appliedStartsAt)} –{" "}
                              {formatBangkokDate(reqItem.appliedEndsAt)}
                            </span>
                            {reqItem.reviewNote ? ` · หมายเหตุ: ${reqItem.reviewNote}` : ""}
                          </div>
                        )}

                      {reqItem.status === "rejected" && reqItem.reviewNote && (
                        <div className="break-words rounded-lg border border-destructive/25 bg-destructive/5 px-3 py-2 text-xs text-destructive">
                          <span className="font-semibold">เหตุผลที่ปฏิเสธ: </span>
                          <span>{reqItem.reviewNote}</span>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Pending Actions */}
                  {reqItem.status === "pending" && (
                    <div className="flex flex-wrap items-center gap-2 border-t border-border pt-3">
                      <Button
                        type="button"
                        disabled={isBusy}
                        onClick={() => openApproveDialog(reqItem)}
                        className="min-h-11 px-4 text-xs sm:text-sm"
                      >
                        {isBusy ? (
                          <RotateCw className="size-4 animate-spin" aria-hidden="true" />
                        ) : (
                          <CheckCircle2 className="size-4" aria-hidden="true" />
                        )}
                        <span>อนุมัติ</span>
                      </Button>

                      <Button
                        type="button"
                        variant="destructive"
                        disabled={isBusy}
                        onClick={() => openRejectDialog(reqItem)}
                        className="min-h-11 px-4 text-xs sm:text-sm"
                      >
                        <XCircle className="size-4" aria-hidden="true" />
                        <span>ปฏิเสธ</span>
                      </Button>
                    </div>
                  )}
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      {/* Slip Full-Size Lightbox Dialog */}
      <Dialog
        open={Boolean(slipLightbox)}
        onOpenChange={(open) => {
          if (!open) setSlipLightbox(null);
        }}
      >
        <DialogContent className="sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>
              สลิปการโอน — {slipLightbox?.storeName ?? ""}
            </DialogTitle>
            <DialogDescription>
              {slipLightbox
                ? `${slipLightbox.planLabel} · ยอด ${slipLightbox.amountLabel}${
                    slipLightbox.transferRef ? ` · อ้างอิง ${slipLightbox.transferRef}` : ""
                  }`
                : ""}
            </DialogDescription>
          </DialogHeader>

          {slipLightbox && safeHttpsUrl(slipLightbox.url) && (
            <div className="space-y-3">
              <div className="overflow-hidden rounded-xl border border-border bg-muted/30">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={safeHttpsUrl(slipLightbox.url)!}
                  alt={`สลิปขนาดเต็มของร้าน ${slipLightbox.storeName}`}
                  className="max-h-[55dvh] w-full object-contain"
                />
              </div>
              <div className="flex justify-end">
                <a
                  href={safeHttpsUrl(slipLightbox.url)!}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex min-h-11 items-center gap-1.5 text-xs font-medium text-primary underline underline-offset-4 hover:opacity-80"
                >
                  <ExternalLink className="size-3.5" aria-hidden="true" />
                  <span>เปิดรูปเต็มในแท็บใหม่</span>
                </a>
              </div>
            </div>
          )}

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => setSlipLightbox(null)}
              className="min-h-11"
            >
              ปิดหน้าต่าง
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Approve Confirmation Dialog */}
      <Dialog
        open={Boolean(approveTarget)}
        onOpenChange={(open) => {
          if (!open && !busyRequestId) {
            setApproveTarget(null);
            setApproveError(null);
          }
        }}
      >
        <DialogContent showCloseButton={!busyRequestId} className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>ยืนยันอนุมัติคำขอต่ออายุ / อัปเกรด</DialogTitle>
            <DialogDescription>
              ระบบจะปรับแพ็กเกจ โควตา และขยายวันหมดอายุของร้านค้าโดยอัตโนมัติพร้อมบันทึก Audit Log
            </DialogDescription>
          </DialogHeader>

          {approveTarget && approvePreset && (
            <form onSubmit={handleApproveSubmit} className="space-y-4">
              <div className="space-y-2 rounded-xl border border-border bg-muted/40 p-3.5 text-xs">
                <div className="flex items-start justify-between gap-2">
                  <span className="shrink-0 text-muted-foreground">ร้านค้า</span>
                  <span className="min-w-0 text-right break-words font-bold text-foreground">
                    {approveTarget.store?.name || "-"}
                  </span>
                </div>
                <div className="flex items-start justify-between gap-2">
                  <span className="shrink-0 text-muted-foreground">แพ็กเกจใหม่</span>
                  <span className="min-w-0 text-right break-words font-bold text-primary">
                    {STORE_PLAN_LABELS[approveTarget.requestedPlan]} (+{approveTarget.months} เดือน)
                  </span>
                </div>
                <div className="flex items-start justify-between gap-2">
                  <span className="shrink-0 text-muted-foreground">โควตาที่จะได้รับ</span>
                  <span className="min-w-0 text-right break-words font-semibold tabular-nums text-foreground">
                    {approvePreset.maxTables} โต๊ะ · AI {approvePreset.dailyAiLimit}/วัน
                  </span>
                </div>
                <div className="flex items-start justify-between gap-2">
                  <span className="shrink-0 text-muted-foreground">ยอดชำระที่ตรวจสอบ</span>
                  <span className="min-w-0 text-right break-words font-bold tabular-nums text-foreground">
                    {formatBahtExact(approveTarget.amountCents)}
                  </span>
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <Label
                    htmlFor="admin-billing-approve-note"
                    className="text-xs font-semibold"
                  >
                    หมายเหตุการอนุมัติ (ตัวเลือก)
                  </Label>
                  <span className="shrink-0 text-[11px] tabular-nums text-muted-foreground">
                    {approveNote.trim().length}/500
                  </span>
                </div>
                <Input
                  id="admin-billing-approve-note"
                  maxLength={500}
                  value={approveNote}
                  onChange={(e) => setApproveNote(e.target.value)}
                  placeholder="เช่น ตรวจยอดเงินเข้าบัญชีเรียบร้อย"
                  className="h-11 text-base md:text-sm"
                />
              </div>

              {approveError && (
                <p role="alert" className="text-xs text-destructive">
                  {approveError}
                </p>
              )}

              <DialogFooter>
                <Button
                  type="button"
                  variant="outline"
                  disabled={Boolean(busyRequestId)}
                  onClick={() => {
                    setApproveTarget(null);
                    setApproveError(null);
                  }}
                  className="min-h-11"
                >
                  ยกเลิก
                </Button>
                <Button
                  type="submit"
                  disabled={Boolean(busyRequestId)}
                  className="min-h-11"
                >
                  {busyRequestId ? (
                    <RotateCw className="size-4 animate-spin" aria-hidden="true" />
                  ) : (
                    <CheckCircle2 className="size-4" aria-hidden="true" />
                  )}
                  <span>ยืนยันอนุมัติ</span>
                </Button>
              </DialogFooter>
            </form>
          )}
        </DialogContent>
      </Dialog>

      {/* Reject Reason Dialog */}
      <Dialog
        open={Boolean(rejectTarget)}
        onOpenChange={(open) => {
          if (!open && !busyRequestId) {
            setRejectTarget(null);
            setRejectError(null);
          }
        }}
      >
        <DialogContent showCloseButton={!busyRequestId} className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>ปฏิเสธคำขอต่ออายุ / อัปเกรด</DialogTitle>
            <DialogDescription>
              {rejectTarget
                ? `ปฏิเสธคำขอ ${STORE_PLAN_LABELS[rejectTarget.requestedPlan]} (${rejectTarget.months} เดือน · ${formatBahtExact(rejectTarget.amountCents)}) ของร้าน "${rejectTarget.store?.name || "-"}" — แพ็กเกจปัจจุบันของร้านจะไม่เปลี่ยนแปลง`
                : ""}
            </DialogDescription>
          </DialogHeader>

          {rejectTarget && (
            <form onSubmit={handleRejectSubmit} className="space-y-4">
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <Label
                    htmlFor="admin-billing-reject-note"
                    className="text-xs font-semibold"
                  >
                    เหตุผลในการปฏิเสธ (แสดงให้เจ้าของร้านเห็น){" "}
                    <span className="text-destructive">*</span>
                  </Label>
                  <span className="shrink-0 text-[11px] tabular-nums text-muted-foreground">
                    {rejectNote.trim().length}/500
                  </span>
                </div>
                <textarea
                  id="admin-billing-reject-note"
                  required
                  rows={4}
                  maxLength={500}
                  value={rejectNote}
                  onChange={(e) => setRejectNote(e.target.value)}
                  placeholder="เช่น ยอดโอนไม่ตรงกับแพ็กเกจ หรือภาพสลิปไม่ชัดเจน กรุณาส่งใหม่"
                  className="w-full rounded-lg border border-input bg-transparent px-3 py-2 text-base md:text-sm text-foreground outline-none transition-colors placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 dark:bg-input/30"
                />
              </div>

              {rejectError && (
                <p role="alert" className="text-xs text-destructive">
                  {rejectError}
                </p>
              )}

              <DialogFooter>
                <Button
                  type="button"
                  variant="outline"
                  disabled={Boolean(busyRequestId)}
                  onClick={() => {
                    setRejectTarget(null);
                    setRejectError(null);
                  }}
                  className="min-h-11"
                >
                  ยกเลิก
                </Button>
                <Button
                  type="submit"
                  variant="destructive"
                  disabled={Boolean(busyRequestId) || rejectNote.trim().length === 0}
                  className="min-h-11"
                >
                  {busyRequestId ? (
                    <RotateCw className="size-4 animate-spin" aria-hidden="true" />
                  ) : (
                    <XCircle className="size-4" aria-hidden="true" />
                  )}
                  <span>ยืนยันปฏิเสธคำขอ</span>
                </Button>
              </DialogFooter>
            </form>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
