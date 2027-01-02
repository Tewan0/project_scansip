"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { QRCodeSVG } from "qrcode.react";
import {
  AlertCircle,
  AlertTriangle,
  Armchair,
  BarChart3,
  Calendar,
  Check,
  CheckCircle2,
  Clock,
  CreditCard,
  ExternalLink,
  Eye,
  Receipt,
  RotateCw,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
  X,
  XCircle,
} from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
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
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useConfirmation } from "@/hooks/use-confirmation";
import {
  IMAGE_ACCEPT,
  IMAGE_UPLOAD_HINT,
  imageUploadProblem,
} from "@/lib/image-upload";
import {
  BILLING_CYCLES,
  PLAN_DEFINITIONS,
  SUBSCRIPTION_REQUEST_STATUS_LABELS,
  SUBSCRIPTION_STATE_LABELS,
  calculatePlanAmountCents,
  type BillingCycleMonths,
  type PaidStorePlan,
  type PlanDefinition,
  type StorePlan,
  type SubscriptionInfo,
  type SubscriptionRequestStatus,
  type SubscriptionState,
} from "@/lib/plans";
import { STORE_PLAN_LABELS, type StoreStatus } from "@/lib/store-governance";

export interface OwnerSubscriptionRequest {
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
  reviewedAt: string | null;
  reviewNote: string | null;
  appliedStartsAt: string | null;
  appliedEndsAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface BillingOverviewData {
  store: {
    id: string;
    name: string;
    slug: string | null;
    status: StoreStatus;
    plan: StorePlan;
    effectivePlan: StorePlan;
    maxTables: number;
    dailyAiLimit: number;
    effectiveMaxTables: number;
    effectiveDailyAiLimit: number;
    subscription: SubscriptionInfo;
    subscriptionEndsAt: string | null;
  };
  subscription: SubscriptionInfo;
  usage: {
    tablesUsed: number;
    maxTables: number;
    aiUsedToday: number;
    dailyAiLimit: number;
    extendedReportsAllowed: boolean;
  };
  plans: PlanDefinition[];
  payment: {
    promptPayConfigured: boolean;
    accountName: string | null;
    promptPayDisplay: string | null;
    qrPayloads: Record<string, string>;
  };
  pendingRequest: OwnerSubscriptionRequest | null;
  requests: OwnerSubscriptionRequest[];
}

const CYCLE_LABELS: Record<BillingCycleMonths, string> = {
  1: "รายเดือน (1 เดือน)",
  3: "3 เดือน",
  12: "รายปี — จ่าย 10 ได้ 12 เดือน (ประหยัด 2 เดือน)",
};

const CYCLE_SHORT_LABELS: Record<BillingCycleMonths, string> = {
  1: "1 เดือน",
  3: "3 เดือน",
  12: "12 เดือน (ประหยัด 2 เดือน)",
};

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

function formatBahtCompact(cents: number): string {
  const baht = cents / 100;
  if (cents % 100 === 0) {
    return `฿${baht.toLocaleString("th-TH")}`;
  }
  return `฿${baht.toLocaleString("th-TH", {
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

/**
 * Converts a browser `<input type="datetime-local">` value into an explicit-timezone
 * ISO-8601 string in Asia/Bangkok (+07:00), matching `POST /api/billing` strict validation.
 */
export function formatTransferredAtBangkok(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (/(?:Z|[+-]\d{2}:\d{2})$/.test(trimmed)) return trimmed;
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(trimmed)) {
    return `${trimmed}:00+07:00`;
  }
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?$/.test(trimmed)) {
    return `${trimmed}+07:00`;
  }
  return trimmed;
}

function subscriptionStateBadgeClass(state: SubscriptionState): string {
  switch (state) {
    case "active":
      return "border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300";
    case "expiring_soon":
      return "border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-700 dark:bg-amber-950/50 dark:text-amber-200";
    case "grace":
      return "border-orange-400 bg-orange-50 text-orange-950 dark:border-orange-700 dark:bg-orange-950/50 dark:text-orange-200";
    case "expired_downgraded":
      return "border-destructive/40 bg-destructive/10 text-destructive";
    case "free":
      return "border-border bg-muted text-muted-foreground";
  }
}

function requestStatusBadgeClass(status: SubscriptionRequestStatus): string {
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

function meterFillClass(used: number, limit: number): string {
  if (limit <= 0 || used >= limit) return "bg-destructive";
  const ratio = used / limit;
  if (ratio >= 0.8) return "bg-amber-500";
  return "bg-primary";
}

export function BillingPortal() {
  const router = useRouter();
  const { confirm, confirmationDialog } = useConfirmation();

  const [data, setData] = useState<BillingOverviewData | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [notice, setNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [cancellingId, setCancellingId] = useState<string | null>(null);

  // Plan comparison billing cycle selector
  const [selectedCycle, setSelectedCycle] = useState<BillingCycleMonths>(1);

  // Checkout Modal state
  const [checkoutOpen, setCheckoutOpen] = useState(false);
  const [checkoutPlan, setCheckoutPlan] = useState<PaidStorePlan>("starter");
  const [checkoutMonths, setCheckoutMonths] = useState<BillingCycleMonths>(1);
  const [slipPath, setSlipPath] = useState<string | null>(null);
  const [slipPreviewUrl, setSlipPreviewUrl] = useState<string | null>(null);
  const [isUploadingSlip, setIsUploadingSlip] = useState(false);
  const [isRemovingSlip, setIsRemovingSlip] = useState(false);
  const [slipError, setSlipError] = useState<string | null>(null);
  const [transferRef, setTransferRef] = useState("");
  const [transferredAtInput, setTransferredAtInput] = useState("");
  const [note, setNote] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);

  // Slip Lightbox Preview state
  const [slipLightbox, setSlipLightbox] = useState<{
    url: string;
    title: string;
    subtitle: string;
  } | null>(null);

  const slipInputRef = useRef<HTMLInputElement>(null);
  const activeFetchRef = useRef<AbortController | null>(null);
  const uploadAbortRef = useRef<AbortController | null>(null);
  const fetchSeqRef = useRef(0);
  const mountedRef = useRef(true);
  const hasDataRef = useRef(false);
  const checkoutOpenRef = useRef(false);
  const unsubmittedSlipRef = useRef<string | null>(null);

  const deleteUnsubmittedSlip = useCallback(async (pathToRemove: string, keepalive = false) => {
    try {
      await fetch("/api/upload", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ bucket: "billing-slips", path: pathToRemove }),
        ...(keepalive ? { keepalive: true } : {}),
      });
    } catch {
      // Best-effort cleanup; scheduled storage reconciliation also sweeps unreferenced slips.
    }
  }, []);

  const loadBilling = useCallback(async (isRefreshCall = false) => {
    activeFetchRef.current?.abort();
    const controller = new AbortController();
    activeFetchRef.current = controller;
    const seq = ++fetchSeqRef.current;

    if (isRefreshCall && hasDataRef.current) {
      setIsRefreshing(true);
    } else {
      setIsLoading(true);
      setLoadError(null);
    }

    try {
      const res = await fetch("/api/billing", {
        cache: "no-store",
        signal: controller.signal,
      });
      const json = await res.json().catch(() => null);
      if (!mountedRef.current || controller.signal.aborted || seq !== fetchSeqRef.current) return;
      if (!res.ok || !json?.success || !json?.data) {
        throw new Error(json?.error || "ไม่สามารถโหลดข้อมูลแพ็กเกจและบิลได้");
      }
      hasDataRef.current = true;
      setLoadError(null);
      setData(json.data as BillingOverviewData);
    } catch (err) {
      if (!mountedRef.current || controller.signal.aborted || seq !== fetchSeqRef.current) return;
      const message =
        err instanceof Error && err.message
          ? err.message
          : "ไม่สามารถโหลดข้อมูลแพ็กเกจและบิลได้ กรุณาลองอีกครั้ง";
      if (isRefreshCall && hasDataRef.current) {
        setActionError(message);
      } else {
        setLoadError(message);
      }
    } finally {
      if (mountedRef.current && !controller.signal.aborted && seq === fetchSeqRef.current) {
        setIsLoading(false);
        setIsRefreshing(false);
      }
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    const timer = setTimeout(() => void loadBilling(false), 0);
    return () => {
      mountedRef.current = false;
      clearTimeout(timer);
      activeFetchRef.current?.abort();
      uploadAbortRef.current?.abort();
      const orphanPath = unsubmittedSlipRef.current;
      if (orphanPath) {
        unsubmittedSlipRef.current = null;
        void deleteUnsubmittedSlip(orphanPath, true);
      }
    };
  }, [loadBilling, deleteUnsubmittedSlip]);

  const resetCheckoutForm = () => {
    unsubmittedSlipRef.current = null;
    setSlipPath(null);
    setSlipPreviewUrl(null);
    setSlipError(null);
    setTransferRef("");
    setTransferredAtInput("");
    setNote("");
    setModalError(null);
    if (slipInputRef.current) {
      slipInputRef.current.value = "";
    }
  };

  const openCheckout = (plan: PaidStorePlan, months: BillingCycleMonths) => {
    setCheckoutPlan(plan);
    setCheckoutMonths(months);
    resetCheckoutForm();
    checkoutOpenRef.current = true;
    setCheckoutOpen(true);
  };

  const closeCheckout = () => {
    if (isSubmitting || isUploadingSlip || isRemovingSlip) return;
    checkoutOpenRef.current = false;
    const orphanPath = unsubmittedSlipRef.current ?? slipPath;
    unsubmittedSlipRef.current = null;
    if (orphanPath) {
      void deleteUnsubmittedSlip(orphanPath);
    }
    setCheckoutOpen(false);
    resetCheckoutForm();
  };

  const handleSlipFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (isUploadingSlip || isRemovingSlip || isSubmitting) return;
    const file = e.target.files?.[0];
    if (!file) return;

    const problem = imageUploadProblem(file);
    if (problem) {
      setSlipError(problem);
      e.target.value = "";
      return;
    }

    const previousSlipPath = unsubmittedSlipRef.current ?? slipPath;
    uploadAbortRef.current?.abort();
    const controller = new AbortController();
    uploadAbortRef.current = controller;

    setIsUploadingSlip(true);
    setSlipError(null);
    setModalError(null);

    try {
      const formData = new FormData();
      formData.append("bucket", "billing-slips");
      formData.append("file", file);

      const res = await fetch("/api/upload", {
        method: "POST",
        body: formData,
        signal: controller.signal,
      });
      const json = await res.json().catch(() => null);
      if (!mountedRef.current || !checkoutOpenRef.current || controller.signal.aborted) {
        if (res.ok && json?.success && json?.path) {
          void deleteUnsubmittedSlip(String(json.path), true);
        }
        return;
      }

      if (!res.ok || !json?.success || !json?.path) {
        setSlipError(json?.error || "อัปโหลดสลิปไม่สำเร็จ กรุณาลองอีกครั้ง");
        return;
      }

      const uploadedPath = String(json.path);
      if (previousSlipPath && previousSlipPath !== uploadedPath) {
        void deleteUnsubmittedSlip(previousSlipPath);
      }

      unsubmittedSlipRef.current = uploadedPath;
      setSlipPath(uploadedPath);
      setSlipPreviewUrl(safeHttpsUrl(json.signedUrl || json.url));
    } catch {
      if (!mountedRef.current || controller.signal.aborted) return;
      setSlipError("ไม่สามารถเชื่อมต่อเพื่ออัปโหลดสลิปได้ กรุณาลองใหม่อีกครั้ง");
    } finally {
      if (uploadAbortRef.current === controller) {
        uploadAbortRef.current = null;
      }
      if (mountedRef.current) {
        setIsUploadingSlip(false);
        e.target.value = "";
      }
    }
  };

  const handleRemoveSlip = async () => {
    if (!slipPath || isRemovingSlip || isUploadingSlip || isSubmitting) return;
    const targetPath = slipPath;
    setIsRemovingSlip(true);
    setSlipError(null);
    try {
      const res = await fetch("/api/upload", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ bucket: "billing-slips", path: targetPath }),
      });
      const json = await res.json().catch(() => null);
      if (!mountedRef.current) return;
      if ((!res.ok && res.status !== 404) || (res.ok && json?.success === false)) {
        setSlipError(json?.error || "ลบสลิปไม่สำเร็จ กรุณาลองอีกครั้ง");
        return;
      }
      unsubmittedSlipRef.current = null;
      setSlipPath(null);
      setSlipPreviewUrl(null);
      if (slipInputRef.current) {
        slipInputRef.current.value = "";
      }
    } catch {
      if (!mountedRef.current) return;
      setSlipError("ไม่สามารถลบสลิปได้ กรุณาลองใหม่อีกครั้ง");
    } finally {
      if (mountedRef.current) {
        setIsRemovingSlip(false);
      }
    }
  };

  const handleSubmitCheckout = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting || isUploadingSlip || isRemovingSlip || !data) return;

    const currentQrPayload = data.payment.qrPayloads[`${checkoutPlan}:${checkoutMonths}`] || null;
    if (!data.payment.promptPayConfigured || !currentQrPayload) {
      setModalError("ระบบยังไม่ตั้งค่าบัญชี PromptPay ของแพลตฟอร์ม กรุณาติดต่อผู้ดูแลระบบ");
      return;
    }
    if (!slipPath) {
      setModalError("กรุณาอัปโหลดรูปสลิปการโอนเงินก่อนส่งคำขอ");
      return;
    }

    setIsSubmitting(true);
    setModalError(null);
    setActionError(null);
    setNotice(null);

    try {
      const res = await fetch("/api/billing", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          requestedPlan: checkoutPlan,
          months: checkoutMonths,
          slipPath,
          transferRef: transferRef.trim() || null,
          transferredAt: formatTransferredAtBangkok(transferredAtInput),
          note: note.trim() || null,
        }),
      });
      const json = await res.json().catch(() => null);
      if (!mountedRef.current) return;
      if (!res.ok || !json?.success) {
        setModalError(json?.error || "ส่งคำขอไม่สำเร็จ กรุณาตรวจสอบข้อมูลแล้วลองใหม่");
        return;
      }

      // Clear local slip state first so modal closure/unmount does NOT delete the submitted slip.
      unsubmittedSlipRef.current = null;
      checkoutOpenRef.current = false;
      setCheckoutOpen(false);
      resetCheckoutForm();
      setNotice(
        `ส่งคำขอแพ็กเกจ ${STORE_PLAN_LABELS[checkoutPlan]} (${checkoutMonths} เดือน) เรียบร้อยแล้ว ทีมงานจะตรวจสอบสลิปและอนุมัติโดยเร็ว`
      );
      await loadBilling(true);
      if (!mountedRef.current) return;
      router.refresh();
    } catch {
      if (!mountedRef.current) return;
      setModalError("ไม่สามารถเชื่อมต่อเซิร์ฟเวอร์ได้ กรุณาลองใหม่อีกครั้ง");
    } finally {
      if (mountedRef.current) {
        setIsSubmitting(false);
      }
    }
  };

  const handleCancelRequest = async (reqItem: OwnerSubscriptionRequest) => {
    if (cancellingId) return;
    const confirmed = await confirm({
      title: "ยกเลิกคำขออัปเกรด / ต่ออายุ",
      description: `ต้องการยกเลิกคำขอแพ็กเกจ ${STORE_PLAN_LABELS[reqItem.requestedPlan]} (${reqItem.months} เดือน · ${formatBahtExact(reqItem.amountCents)}) ใช่ไหม?\nรูปสลิปที่แนบมากับคำขอนี้จะถูกลบออกจากระบบ และคุณสามารถยื่นคำขอใหม่ได้ทันที`,
      confirmLabel: "ยืนยันยกเลิกคำขอ",
    });
    if (!confirmed || !mountedRef.current) return;

    setCancellingId(reqItem.id);
    setActionError(null);
    setNotice(null);

    try {
      const res = await fetch(`/api/billing/${encodeURIComponent(reqItem.id)}`, {
        method: "DELETE",
      });
      const json = await res.json().catch(() => null);
      if (!mountedRef.current) return;
      if (!res.ok || !json?.success) {
        setActionError(json?.error || "ไม่สามารถยกเลิกคำขอได้ กรุณาลองใหม่");
        return;
      }
      setNotice("ยกเลิกคำขออัปเกรด / ต่ออายุเรียบร้อยแล้ว");
      await loadBilling(true);
      if (!mountedRef.current) return;
      router.refresh();
    } catch {
      if (!mountedRef.current) return;
      setActionError("ไม่สามารถเชื่อมต่อเซิร์ฟเวอร์ได้ กรุณาลองใหม่อีกครั้ง");
    } finally {
      if (mountedRef.current) {
        setCancellingId(null);
      }
    }
  };

  if (isLoading) {
    return (
      <div role="status" className="mx-auto max-w-6xl space-y-6 p-4 font-sans sm:p-6 lg:p-8">
        <span className="sr-only">กำลังโหลดข้อมูลแพ็กเกจและบิล</span>
        <div className="space-y-2">
          <Skeleton className="h-8 w-48" />
          <Skeleton className="h-4 w-full max-w-80" />
        </div>
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <Card className="p-5">
            <Skeleton className="h-5 w-40" />
            <Skeleton className="mt-3 h-10 w-32" />
            <Skeleton className="mt-3 h-4 w-full max-w-64" />
          </Card>
          <Card className="p-5">
            <Skeleton className="h-5 w-40" />
            <Skeleton className="mt-4 h-3 w-full" />
            <Skeleton className="mt-4 h-3 w-full" />
          </Card>
        </div>
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
          {[1, 2, 3].map((i) => (
            <Card key={i} className="p-5">
              <Skeleton className="h-6 w-24" />
              <Skeleton className="mt-3 h-9 w-36" />
              <div className="mt-4 space-y-2">
                <Skeleton className="h-4 w-full" />
                <Skeleton className="h-4 w-5/6" />
                <Skeleton className="h-4 w-4/5" />
              </div>
              <Skeleton className="mt-6 h-11 w-full" />
            </Card>
          ))}
        </div>
      </div>
    );
  }

  if (!data) {
    return (
      <div className="mx-auto max-w-6xl space-y-4 p-4 font-sans sm:p-6 lg:p-8">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-foreground">
            แพ็กเกจและบิล
          </h1>
        </div>
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-destructive/30 bg-destructive/10 p-4 text-sm text-destructive"
        >
          <div className="flex items-center gap-2">
            <AlertCircle className="size-4 shrink-0" aria-hidden="true" />
            <span>{loadError || "ไม่พบข้อมูลแพ็กเกจและบิล"}</span>
          </div>
          <Button
            type="button"
            variant="outline"
            onClick={() => void loadBilling(false)}
            className="min-h-11"
          >
            <RotateCw className="size-4" aria-hidden="true" />
            <span>ลองใหม่อีกครั้ง</span>
          </Button>
        </div>
      </div>
    );
  }

  const { store, subscription, usage, payment, pendingRequest, requests } = data;
  const plans = data.plans?.length ? data.plans : PLAN_DEFINITIONS;
  const storeWriteBlocked = store.status === "suspended" || store.status === "rejected";

  const tableRatio = usage.maxTables > 0 ? usage.tablesUsed / usage.maxTables : 1;
  const aiRatio = usage.dailyAiLimit > 0 ? usage.aiUsedToday / usage.dailyAiLimit : 0;
  const tablePct = Math.min(100, Math.floor(tableRatio * 100));
  const aiPct = Math.min(100, Math.floor(aiRatio * 100));
  const tablesOverLimit = usage.tablesUsed > usage.maxTables;
  const tablesNearLimit = !tablesOverLimit && tableRatio >= 0.8;
  const aiAtLimit = usage.dailyAiLimit > 0 && usage.aiUsedToday >= usage.dailyAiLimit;
  const aiNearLimit = usage.dailyAiLimit > 0 && !aiAtLimit && aiRatio >= 0.8;

  const checkoutAmountCents = calculatePlanAmountCents(checkoutPlan, checkoutMonths);
  const checkoutQrPayload = payment.qrPayloads[`${checkoutPlan}:${checkoutMonths}`] || null;
  const canSubmitCheckout =
    payment.promptPayConfigured &&
    Boolean(checkoutQrPayload) &&
    Boolean(slipPath) &&
    !isSubmitting &&
    !isUploadingSlip &&
    !isRemovingSlip;

  return (
    <div className="mx-auto max-w-6xl space-y-6 p-4 font-sans sm:p-6 lg:p-8">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-foreground">
            แพ็กเกจและบิล
          </h1>
          <p className="mt-1 text-xs text-muted-foreground sm:text-sm">
            ตรวจสอบโควตาการใช้งาน เปรียบเทียบแพ็กเกจ อัปเกรดหรือต่ออายุผ่านพร้อมเพย์ และติดตามประวัติสลิป
          </p>
        </div>

        <Button
          type="button"
          variant="outline"
          disabled={isRefreshing}
          onClick={() => void loadBilling(true)}
          className="min-h-11 px-3.5 text-sm"
        >
          <RotateCw
            className={`size-4 ${isRefreshing ? "animate-spin" : ""}`}
            aria-hidden="true"
          />
          <span>รีเฟรช</span>
        </Button>
      </div>

      {/* Live Feedback Regions */}
      {notice && (
        <div
          role="status"
          className="flex items-center justify-between gap-3 rounded-xl border border-emerald-300 bg-emerald-50 px-4 py-3 text-xs text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300 sm:text-sm"
        >
          <div className="flex items-center gap-2">
            <CheckCircle2 className="size-4 shrink-0" aria-hidden="true" />
            <span>{notice}</span>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            onClick={() => setNotice(null)}
            aria-label="ปิดการแจ้งเตือน"
            className="size-9 text-current"
          >
            <X className="size-4" aria-hidden="true" />
          </Button>
        </div>
      )}

      {actionError && (
        <div
          role="alert"
          className="flex items-center justify-between gap-3 rounded-xl border border-destructive/30 bg-destructive/10 px-4 py-3 text-xs text-destructive sm:text-sm"
        >
          <div className="flex items-center gap-2">
            <AlertCircle className="size-4 shrink-0" aria-hidden="true" />
            <span>{actionError}</span>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            onClick={() => setActionError(null)}
            aria-label="ปิดข้อความแจ้งข้อผิดพลาด"
            className="size-9 text-current"
          >
            <X className="size-4" aria-hidden="true" />
          </Button>
        </div>
      )}

      {/* Top Grid: Section A (Current Plan) & Section B (Usage Quotas) */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        {/* Section A — Current Plan & Subscription Summary */}
        <Card className="border-border">
          <CardHeader className="pb-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <CardTitle className="flex items-center gap-2 text-base font-bold">
                <ShieldCheck className="size-4 text-muted-foreground" aria-hidden="true" />
                <span>แพ็กเกจปัจจุบัน</span>
              </CardTitle>
              <Badge
                variant="outline"
                className={subscriptionStateBadgeClass(subscription.state)}
              >
                {SUBSCRIPTION_STATE_LABELS[subscription.state]}
              </Badge>
            </div>
            <CardDescription className="text-xs">
              {store.name}
              {store.slug ? ` (/r/${store.slug})` : ""}
            </CardDescription>
          </CardHeader>

          <CardContent className="space-y-4">
            <div className="flex flex-wrap items-baseline justify-between gap-3">
              <div>
                <p className="text-xs font-medium text-muted-foreground">แพ็กเกจที่ใช้งานอยู่</p>
                <p className="mt-0.5 font-display text-3xl font-bold tracking-tight text-foreground">
                  {STORE_PLAN_LABELS[subscription.effectivePlan]}
                </p>
              </div>

              {subscription.subscriptionEndsAt && (
                <div className="text-left sm:text-right">
                  <p className="flex items-center gap-1 text-xs text-muted-foreground sm:justify-end">
                    <Calendar className="size-3.5" aria-hidden="true" />
                    <span>วันหมดอายุแพ็กเกจ</span>
                  </p>
                  <p className="mt-0.5 text-sm font-semibold tabular-nums text-foreground">
                    {formatBangkokDate(subscription.subscriptionEndsAt)}
                  </p>
                  {subscription.daysRemaining !== null && subscription.daysRemaining > 0 && (
                    <p className="text-xs tabular-nums text-muted-foreground">
                      เหลืออีก {subscription.daysRemaining} วัน
                    </p>
                  )}
                  {subscription.state === "grace" && subscription.graceDaysRemaining !== null && (
                    <p className="text-xs font-semibold tabular-nums text-orange-800 dark:text-orange-300">
                      ช่วงผ่อนผัน เหลืออีก {subscription.graceDaysRemaining} วัน
                    </p>
                  )}
                </div>
              )}
            </div>

            {subscription.isDowngraded && (
              <div
                role="alert"
                className="flex items-start gap-2.5 rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-xs leading-relaxed text-destructive"
              >
                <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                <div className="space-y-1">
                  <p className="font-semibold">
                    แพ็กเกจ {STORE_PLAN_LABELS[subscription.storedPlan]} หมดอายุแล้ว — ปรับลดระดับเป็น Free ชั่วคราว
                  </p>
                  <p>
                    ข้อมูลร้าน เมนู และประวัติยอดขาย 12 เดือนยังคงอยู่ครบถ้วน โต๊ะเดิมใช้งานต่อได้ตามปกติ แต่ผู้ช่วย AI หยุดทำงานชั่วคราวและรายงานแสดงเฉพาะวันนี้/7 วัน ต่ออายุเพื่อเปิดใช้งานครบทุกฟีเจอร์ได้ทันที
                  </p>
                </div>
              </div>
            )}

            {pendingRequest && (
              <div
                role="status"
                className="space-y-2.5 rounded-lg border border-amber-300/70 bg-amber-50 p-3 text-xs text-amber-950 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200"
              >
                <div className="flex items-start gap-2">
                  <Clock className="mt-0.5 size-4 shrink-0 text-amber-800 dark:text-amber-300" aria-hidden="true" />
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <p className="font-semibold">
                      มีคำขอรอตรวจสอบ: {STORE_PLAN_LABELS[pendingRequest.requestedPlan]} · {pendingRequest.months} เดือน ({formatBahtExact(pendingRequest.amountCents)})
                    </p>
                    <p className="tabular-nums opacity-90">
                      ยื่นคำขอเมื่อ {formatBangkokDateTime(pendingRequest.createdAt)}
                      {pendingRequest.transferRef ? ` · อ้างอิง ${pendingRequest.transferRef}` : ""}
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {safeHttpsUrl(pendingRequest.slipUrl) && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        const safeUrl = safeHttpsUrl(pendingRequest.slipUrl);
                        if (!safeUrl) return;
                        setSlipLightbox({
                          url: safeUrl,
                          title: `สลิปคำขอ ${STORE_PLAN_LABELS[pendingRequest.requestedPlan]} (${pendingRequest.months} เดือน)`,
                          subtitle: `ยอดชำระ ${formatBahtExact(pendingRequest.amountCents)} · ยื่นเมื่อ ${formatBangkokDateTime(pendingRequest.createdAt)}`,
                        });
                      }}
                      className="min-h-11 sm:min-h-9 bg-background text-xs"
                    >
                      <Eye className="size-3.5" aria-hidden="true" />
                      <span>ดูสลิป</span>
                    </Button>
                  )}
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={storeWriteBlocked || cancellingId === pendingRequest.id}
                    onClick={() => void handleCancelRequest(pendingRequest)}
                    className="min-h-11 sm:min-h-9 border-destructive/40 bg-background text-xs text-destructive hover:bg-destructive/10"
                  >
                    {cancellingId === pendingRequest.id ? (
                      <RotateCw className="size-3.5 animate-spin" aria-hidden="true" />
                    ) : (
                      <XCircle className="size-3.5" aria-hidden="true" />
                    )}
                    <span>ยกเลิกคำขอ</span>
                  </Button>
                </div>
              </div>
            )}

            {storeWriteBlocked && (
              <div
                role="alert"
                className="rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-xs text-destructive"
              >
                ร้านค้าถูกระงับหรือไม่ผ่านการอนุมัติ จึงไม่สามารถยื่นคำขออัปเกรดในขณะนี้ได้ กรุณาติดต่อผู้ดูแลระบบ
              </div>
            )}
          </CardContent>
        </Card>

        {/* Section B — Usage Quotas */}
        <Card className="border-border">
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-base font-bold">
              <BarChart3 className="size-4 text-muted-foreground" aria-hidden="true" />
              <span>การใช้งานและโควตาปัจจุบัน</span>
            </CardTitle>
            <CardDescription className="text-xs">
              อัปเดตตามโควตาแพ็กเกจที่มีผลอยู่ในขณะนี้
            </CardDescription>
          </CardHeader>

          <CardContent className="space-y-4">
            {/* Tables Usage */}
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2 text-sm">
                <span className="flex items-center gap-1.5 font-medium text-foreground">
                  <Armchair className="size-4 text-muted-foreground" aria-hidden="true" />
                  <span>จำนวนโต๊ะ</span>
                </span>
                <span className="font-semibold tabular-nums text-foreground">
                  {usage.tablesUsed} / {usage.maxTables} โต๊ะ
                </span>
              </div>
              <div
                role="progressbar"
                aria-label="การใช้งานจำนวนโต๊ะ"
                aria-valuenow={Math.min(usage.tablesUsed, usage.maxTables)}
                aria-valuemin={0}
                aria-valuemax={usage.maxTables}
                aria-valuetext={`${usage.tablesUsed} จาก ${usage.maxTables} โต๊ะ`}
                className="h-2.5 w-full overflow-hidden rounded-full bg-muted"
              >
                <div
                  className={`h-full rounded-full transition-all ${meterFillClass(usage.tablesUsed, usage.maxTables)}`}
                  style={{ width: `${Math.min(100, tablePct)}%` }}
                />
              </div>
              {tablesOverLimit ? (
                <p className="text-xs leading-relaxed text-amber-900 dark:text-amber-300">
                  ร้านมีโต๊ะเดิม {usage.tablesUsed} โต๊ะ ซึ่งเกินโควตาแพ็กเกจปัจจุบัน ({usage.maxTables} โต๊ะ) — โต๊ะที่เปิดค้างอยู่ยังรับออเดอร์และเช็กบิลได้จนปิดโต๊ะ ส่วนโต๊ะว่างหมายเลขเกิน {usage.maxTables} จะถูกล็อกไม่ให้เปิดรอบใหม่จนกว่าจะต่ออายุหรืออัปเกรดแพ็กเกจ
                </p>
              ) : tablesNearLimit ? (
                <p className="text-xs text-amber-900 dark:text-amber-300">
                  {usage.tablesUsed >= usage.maxTables
                    ? "ใช้งานโต๊ะครบตามโควตาแพ็กเกจปัจจุบันแล้ว"
                    : `ใช้งานโต๊ะไปแล้ว ${tablePct}% ของโควตา`}
                </p>
              ) : null}
            </div>

            {/* AI Daily Usage */}
            <div className="space-y-2 border-t border-border pt-4">
              <div className="flex items-center justify-between gap-2 text-sm">
                <span className="flex items-center gap-1.5 font-medium text-foreground">
                  <Sparkles className="size-4 text-muted-foreground" aria-hidden="true" />
                  <span>ผู้ช่วย AI แชตวันนี้</span>
                </span>
                {usage.dailyAiLimit === 0 ? (
                  <Badge variant="outline" className="text-muted-foreground">
                    ปิดใช้งาน
                  </Badge>
                ) : (
                  <span className="font-semibold tabular-nums text-foreground">
                    {usage.aiUsedToday.toLocaleString("th-TH")} / {usage.dailyAiLimit.toLocaleString("th-TH")} ครั้ง/วัน
                  </span>
                )}
              </div>

              {usage.dailyAiLimit === 0 ? (
                <p className="text-xs leading-relaxed text-muted-foreground">
                  แพ็กเกจ Free ไม่รวมผู้ช่วย AI แนะนำเมนู · อัปเกรดเป็น Starter (50 ครั้ง/วัน) หรือ Pro (200 ครั้ง/วัน)
                </p>
              ) : (
                <>
                  <div
                    role="progressbar"
                    aria-label="การใช้งานผู้ช่วย AI วันนี้"
                    aria-valuenow={Math.min(usage.aiUsedToday, usage.dailyAiLimit)}
                    aria-valuemin={0}
                    aria-valuemax={usage.dailyAiLimit}
                    aria-valuetext={`${usage.aiUsedToday} จาก ${usage.dailyAiLimit} ครั้ง/วัน`}
                    className="h-2.5 w-full overflow-hidden rounded-full bg-muted"
                  >
                    <div
                      className={`h-full rounded-full transition-all ${meterFillClass(usage.aiUsedToday, usage.dailyAiLimit)}`}
                      style={{ width: `${Math.min(100, aiPct)}%` }}
                    />
                  </div>
                  {aiAtLimit ? (
                    <p role="status" className="text-xs font-medium text-destructive">
                      ใช้โควตา AI ครบ 100% สำหรับวันนี้แล้ว (รีเซ็ตเที่ยงคืนเวลาไทย) — อัปเกรดแพ็กเกจเพื่อเพิ่มโควตารายวัน
                    </p>
                  ) : aiNearLimit ? (
                    <p role="status" className="text-xs font-medium text-amber-900 dark:text-amber-300">
                      ใช้โควตา AI วันนี้ไปแล้ว {aiPct}% ใกล้ถึงขีดจำกัดรายวันแล้ว
                    </p>
                  ) : null}
                </>
              )}
            </div>

            {/* Report Retention */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-4 text-sm">
              <span className="flex items-center gap-1.5 font-medium text-foreground">
                <Receipt className="size-4 text-muted-foreground" aria-hidden="true" />
                <span>รายงานยอดขายย้อนหลัง</span>
              </span>
              {usage.extendedReportsAllowed ? (
                <Badge
                  variant="outline"
                  className="border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300"
                >
                  สูงสุด 12 เดือน + Excel/CSV
                </Badge>
              ) : (
                <Badge variant="outline" className="text-muted-foreground">
                  วันนี้และ 7 วันล่าสุด
                </Badge>
              )}
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Section C — Plan Comparison Cards */}
      <section aria-labelledby="plan-comparison-heading" className="space-y-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h2
              id="plan-comparison-heading"
              className="font-display text-xl font-bold tracking-tight text-foreground"
            >
              เปรียบเทียบแพ็กเกจ
            </h2>
            <p className="mt-0.5 text-xs text-muted-foreground sm:text-sm">
              เลือกรอบบิลที่ต้องการ รายปีจ่ายเพียง 10 เดือน ใช้ได้ครบ 12 เดือน
            </p>
          </div>

          <div
            role="group"
            aria-label="เลือกรอบการชำระเงิน"
            className="flex flex-wrap items-center gap-2"
          >
            {BILLING_CYCLES.map((cycle) => {
              const active = selectedCycle === cycle;
              return (
                <Button
                  key={cycle}
                  type="button"
                  variant={active ? "default" : "outline"}
                  aria-pressed={active}
                  onClick={() => setSelectedCycle(cycle)}
                  className="h-auto min-h-11 whitespace-normal px-3.5 py-2 text-left text-xs leading-snug sm:text-sm"
                >
                  {CYCLE_LABELS[cycle]}
                </Button>
              );
            })}
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
          {plans.map((plan) => {
            const isCurrentEffective = subscription.effectivePlan === plan.id;
            const isPaid = plan.id === "starter" || plan.id === "pro";
            const paidPlanId = isPaid ? (plan.id as PaidStorePlan) : null;
            const priceCents = paidPlanId
              ? calculatePlanAmountCents(paidPlanId, selectedCycle)
              : 0;
            const isRenewal =
              isPaid &&
              subscription.storedPlan === plan.id &&
              subscription.state !== "free";
            const isDowngradeChoice =
              plan.id === "starter" && subscription.effectivePlan === "pro";
            const ctaLabel = isRenewal
              ? `ต่ออายุ ${plan.name}`
              : isDowngradeChoice
                ? `เปลี่ยนเป็น ${plan.name}`
                : `อัปเกรดเป็น ${plan.name}`;
            const disableCta = Boolean(pendingRequest) || storeWriteBlocked;

            return (
              <Card
                key={plan.id}
                className={
                  isCurrentEffective
                    ? "flex flex-col border-primary/60 ring-1 ring-primary/30"
                    : "flex flex-col border-border"
                }
              >
                <CardHeader className="pb-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <CardTitle className="text-lg font-bold text-foreground">
                      {plan.name}
                    </CardTitle>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {isCurrentEffective && (
                        <Badge variant="secondary">แพ็กเกจปัจจุบัน</Badge>
                      )}
                      {isPaid && selectedCycle === 12 && (
                        <Badge
                          variant="outline"
                          className="border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300"
                        >
                          ประหยัด 2 เดือน
                        </Badge>
                      )}
                    </div>
                  </div>
                  <CardDescription className="text-xs leading-relaxed">
                    {plan.tagline}
                  </CardDescription>
                </CardHeader>

                <CardContent className="flex-1 space-y-4">
                  <div>
                    <div className="flex items-baseline gap-1.5">
                      <span className="text-3xl font-extrabold tracking-tight tabular-nums text-foreground">
                        {formatBahtCompact(priceCents)}
                      </span>
                      <span className="text-xs text-muted-foreground">
                        {isPaid ? `/ ${selectedCycle} เดือน` : "/ ตลอดชีพ"}
                      </span>
                    </div>
                    {isPaid && selectedCycle === 12 && (
                      <p className="mt-1 text-xs tabular-nums text-muted-foreground">
                        เฉลี่ย {formatBahtExact(Math.round(priceCents / 12))} / เดือน (ปกติ{" "}
                        {formatBahtCompact(plan.monthlyPriceCents * 12)})
                      </p>
                    )}
                  </div>

                  <div className="space-y-1.5 rounded-lg border border-border bg-muted/30 p-3 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-muted-foreground">จำนวนโต๊ะสูงสุด</span>
                      <span className="font-semibold tabular-nums text-foreground">
                        {plan.maxTables} โต๊ะ
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-muted-foreground">ผู้ช่วย AI แนะนำเมนู</span>
                      <span className="font-semibold tabular-nums text-foreground">
                        {plan.dailyAiLimit === 0
                          ? "ปิดใช้งาน"
                          : `${plan.dailyAiLimit.toLocaleString("th-TH")} ครั้ง/วัน`}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-muted-foreground">รายงานยอดขาย</span>
                      <span className="font-semibold text-foreground">
                        {plan.reportAccess === "12m"
                          ? "12 เดือน + Excel/CSV"
                          : "วันนี้และ 7 วันล่าสุด"}
                      </span>
                    </div>
                  </div>

                  <ul className="space-y-2 text-xs text-foreground">
                    {plan.features.map((feature) => (
                      <li key={feature} className="flex items-start gap-2">
                        <Check
                          className="mt-0.5 size-3.5 shrink-0 text-primary"
                          aria-hidden="true"
                        />
                        <span>{feature}</span>
                      </li>
                    ))}
                  </ul>
                </CardContent>

                <CardFooter className="flex-col items-stretch gap-2 border-t border-border pt-4">
                  {paidPlanId ? (
                    <>
                      <Button
                        type="button"
                        variant={plan.id === "starter" ? "default" : "outline"}
                        disabled={disableCta}
                        onClick={() => openCheckout(paidPlanId, selectedCycle)}
                        className="h-auto min-h-11 w-full whitespace-normal py-2 text-center text-sm font-semibold"
                      >
                        <CreditCard className="size-4 shrink-0" aria-hidden="true" />
                        <span>{ctaLabel}</span>
                      </Button>
                      {pendingRequest && (
                        <p className="text-center text-[11px] text-amber-800 dark:text-amber-300">
                          มีคำขอรอตรวจสอบอยู่แล้ว
                        </p>
                      )}
                    </>
                  ) : (
                    <Button
                      type="button"
                      variant="outline"
                      disabled
                      className="h-auto min-h-11 w-full whitespace-normal py-2 text-center text-sm"
                    >
                      {isCurrentEffective ? "ใช้งานแพ็กเกจฟรีอยู่" : "แพ็กเกจเริ่มต้น"}
                    </Button>
                  )}
                </CardFooter>
              </Card>
            );
          })}
        </div>
      </section>

      {/* Section E — Billing Request History */}
      <section aria-labelledby="billing-history-heading" className="space-y-3">
        <Card className="border-border overflow-hidden">
          <CardHeader className="border-b border-border pb-3">
            <CardTitle
              id="billing-history-heading"
              className="flex items-center gap-2 text-base font-bold"
            >
              <Receipt className="size-4 text-muted-foreground" aria-hidden="true" />
              <span>ประวัติคำขออัปเกรดและสลิปการโอน</span>
            </CardTitle>
            <CardDescription className="text-xs">
              แสดงรายการล่าสุดสูงสุด 20 รายการ (เวลาประเทศไทย Asia/Bangkok)
            </CardDescription>
          </CardHeader>

          <CardContent className="p-0">
            {requests.length === 0 ? (
              <div className="py-12 text-center text-sm text-muted-foreground">
                ยังไม่มีประวัติคำขออัปเกรดหรือต่ออายุแพ็กเกจ
              </div>
            ) : (
              <>
                <p className="border-b border-border/60 px-4 py-1.5 text-[11px] text-muted-foreground lg:hidden">
                  เลื่อนตารางแนวนอนเพื่อดูรายละเอียดเพิ่มเติม
                </p>
                <Table aria-label="ประวัติคำขออัปเกรดและต่ออายุแพ็กเกจ">
                  <TableHeader className="bg-muted/40">
                    <TableRow>
                      <TableHead className="text-xs">แพ็กเกจ / รอบบิล</TableHead>
                      <TableHead className="text-right text-xs">ยอดชำระ</TableHead>
                      <TableHead className="text-xs">สถานะ</TableHead>
                      <TableHead className="text-xs">วันที่ยื่นคำขอ</TableHead>
                      <TableHead className="text-xs">รายละเอียด / ผลตรวจสอบ</TableHead>
                      <TableHead className="text-right text-xs">จัดการ</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {requests.map((reqItem) => {
                      const safeSlip = safeHttpsUrl(reqItem.slipUrl);
                      const isCancelling = cancellingId === reqItem.id;
                      return (
                        <TableRow key={reqItem.id} className="hover:bg-muted/30">
                          <TableCell className="text-xs font-semibold text-foreground">
                            <div>
                              {STORE_PLAN_LABELS[reqItem.requestedPlan]} · {reqItem.months} เดือน
                            </div>
                            {reqItem.transferRef && (
                              <div className="mt-0.5 break-all font-mono text-[11px] font-normal text-muted-foreground">
                                อ้างอิง: {reqItem.transferRef}
                              </div>
                            )}
                          </TableCell>

                          <TableCell className="whitespace-nowrap text-right text-xs font-bold tabular-nums text-foreground">
                            {formatBahtExact(reqItem.amountCents)}
                          </TableCell>

                          <TableCell className="whitespace-nowrap">
                            <Badge
                              variant="outline"
                              className={requestStatusBadgeClass(reqItem.status)}
                            >
                              {SUBSCRIPTION_REQUEST_STATUS_LABELS[reqItem.status]}
                            </Badge>
                          </TableCell>

                          <TableCell className="whitespace-nowrap text-xs tabular-nums text-muted-foreground">
                            {formatBangkokDateTime(reqItem.createdAt)}
                          </TableCell>

                          <TableCell className="max-w-xs whitespace-normal text-xs text-muted-foreground">
                            {reqItem.status === "approved" &&
                            reqItem.appliedStartsAt &&
                            reqItem.appliedEndsAt ? (
                              <span className="tabular-nums text-emerald-800 dark:text-emerald-300">
                                รอบใช้งาน: {formatBangkokDate(reqItem.appliedStartsAt)} –{" "}
                                {formatBangkokDate(reqItem.appliedEndsAt)}
                              </span>
                            ) : reqItem.status === "rejected" && reqItem.reviewNote ? (
                              <span className="text-destructive">
                                เหตุผลที่ปฏิเสธ: {reqItem.reviewNote}
                              </span>
                            ) : reqItem.reviewNote ? (
                              <span>{reqItem.reviewNote}</span>
                            ) : (
                              <span>-</span>
                            )}
                          </TableCell>

                          <TableCell className="whitespace-nowrap text-right">
                            <div className="flex items-center justify-end gap-1.5">
                              {safeSlip && (
                                <Button
                                  type="button"
                                  variant="outline"
                                  size="sm"
                                  onClick={() =>
                                    setSlipLightbox({
                                      url: safeSlip,
                                      title: `สลิปคำขอ ${STORE_PLAN_LABELS[reqItem.requestedPlan]} (${reqItem.months} เดือน)`,
                                      subtitle: `ยอดชำระ ${formatBahtExact(reqItem.amountCents)} · ยื่นเมื่อ ${formatBangkokDateTime(reqItem.createdAt)}`,
                                    })
                                  }
                                  className="min-h-11 sm:min-h-9 text-xs"
                                >
                                  <Eye className="size-3.5" aria-hidden="true" />
                                  <span>ดูสลิป</span>
                                </Button>
                              )}

                              {reqItem.status === "pending" && (
                                <Button
                                  type="button"
                                  variant="outline"
                                  size="sm"
                                  disabled={storeWriteBlocked || isCancelling}
                                  onClick={() => void handleCancelRequest(reqItem)}
                                  className="min-h-11 sm:min-h-9 border-destructive/40 text-xs text-destructive hover:bg-destructive/10"
                                >
                                  {isCancelling ? (
                                    <RotateCw className="size-3.5 animate-spin" aria-hidden="true" />
                                  ) : (
                                    <XCircle className="size-3.5" aria-hidden="true" />
                                  )}
                                  <span>ยกเลิกคำขอ</span>
                                </Button>
                              )}
                            </div>
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </>
            )}
          </CardContent>
        </Card>
      </section>

      {/* Section D — PromptPay Checkout & Slip Upload Dialog */}
      <Dialog
        open={checkoutOpen}
        onOpenChange={(open) => {
          if (!open) closeCheckout();
        }}
      >
        <DialogContent
          showCloseButton={!isSubmitting && !isUploadingSlip && !isRemovingSlip}
          className="sm:max-w-lg"
        >
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <CreditCard className="size-5 text-primary" aria-hidden="true" />
              <span>ชำระเงินและส่งสลิปอัปเกรด / ต่ออายุ</span>
            </DialogTitle>
            <DialogDescription>
              สแกน QR พร้อมเพย์ด้านล่าง แล้วอัปโหลดรูปสลิปเพื่อส่งให้ทีมงานตรวจสอบและเปิดใช้งานแพ็กเกจ
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleSubmitCheckout} className="space-y-4">
            {/* Plan & Cycle Selection inside Modal */}
            <div className="space-y-2">
              <Label className="text-xs font-semibold">เลือกแพ็กเกจ</Label>
              <div className="grid grid-cols-2 gap-2">
                {(["starter", "pro"] as const).map((planKey) => {
                  const selected = checkoutPlan === planKey;
                  return (
                    <Button
                      key={planKey}
                      type="button"
                      variant={selected ? "default" : "outline"}
                      aria-pressed={selected}
                      onClick={() => setCheckoutPlan(planKey)}
                      className="min-h-11 text-sm font-semibold"
                    >
                      {STORE_PLAN_LABELS[planKey]}
                    </Button>
                  );
                })}
              </div>
            </div>

            <div className="space-y-2">
              <Label className="text-xs font-semibold">เลือกระยะเวลา</Label>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                {BILLING_CYCLES.map((m) => {
                  const selected = checkoutMonths === m;
                  return (
                    <Button
                      key={m}
                      type="button"
                      variant={selected ? "default" : "outline"}
                      aria-pressed={selected}
                      onClick={() => setCheckoutMonths(m)}
                      className="h-auto min-h-11 flex-col gap-0.5 whitespace-normal px-2 py-2 text-center text-xs leading-tight"
                    >
                      {CYCLE_SHORT_LABELS[m]}
                    </Button>
                  );
                })}
              </div>
            </div>

            {/* PromptPay QR Code Card */}
            {!payment.promptPayConfigured || !checkoutQrPayload ? (
              <div
                role="alert"
                className="flex items-start gap-2.5 rounded-xl border border-amber-300 bg-amber-50 p-4 text-xs leading-relaxed text-amber-950 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200"
              >
                <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                <span>
                  ระบบยังไม่ตั้งค่าบัญชี PromptPay ของแพลตฟอร์ม กรุณาติดต่อผู้ดูแลระบบ
                </span>
              </div>
            ) : (
              <div className="flex flex-col items-center gap-2.5 rounded-xl border border-border bg-white p-4 text-center text-slate-950 shadow-2xs">
                <Badge
                  variant="secondary"
                  className="bg-slate-100 text-base font-extrabold tabular-nums text-slate-950"
                >
                  {formatBahtExact(checkoutAmountCents)}
                </Badge>
                <QRCodeSVG
                  value={checkoutQrPayload}
                  size={196}
                  level="M"
                  includeMargin
                  bgColor="#ffffff"
                  fgColor="#000000"
                />
                <div className="space-y-0.5 text-xs">
                  {payment.accountName && (
                    <p className="font-semibold text-slate-900">
                      ชื่อบัญชี: {payment.accountName}
                    </p>
                  )}
                  {payment.promptPayDisplay && (
                    <p className="font-mono text-slate-700">
                      พร้อมเพย์: {payment.promptPayDisplay}
                    </p>
                  )}
                  <p className="text-[11px] text-slate-600">
                    กรุณาตรวจสอบชื่อบัญชีและยอดเงินให้ตรงก่อนยืนยันการโอน
                  </p>
                </div>
              </div>
            )}

            {/* Slip Upload Control */}
            <div className="space-y-2">
              <Label htmlFor="billing-slip-file" className="text-xs font-semibold">
                อัปโหลดรูปสลิปการโอนเงิน <span className="text-destructive">*</span>
              </Label>

              <input
                ref={slipInputRef}
                id="billing-slip-file"
                type="file"
                accept={IMAGE_ACCEPT}
                disabled={isUploadingSlip || isRemovingSlip || isSubmitting}
                onChange={handleSlipFileChange}
                className="sr-only"
              />

              {slipPath ? (
                <div className="flex items-center gap-3 rounded-xl border border-border bg-muted/20 p-3">
                  <div className="flex size-16 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-border bg-background">
                    {safeHttpsUrl(slipPreviewUrl) ? (
                      /* eslint-disable-next-line @next/next/no-img-element */
                      <img
                        src={safeHttpsUrl(slipPreviewUrl)!}
                        alt="ตัวอย่างสลิปการโอนเงิน"
                        className="size-full object-cover"
                      />
                    ) : (
                      <Receipt className="size-5 text-muted-foreground" aria-hidden="true" />
                    )}
                  </div>
                  <div className="min-w-0 flex-1 space-y-1">
                    <p className="text-xs font-semibold text-emerald-800 dark:text-emerald-300">
                      อัปโหลดสลิปเรียบร้อยแล้ว
                    </p>
                    <div className="flex flex-wrap items-center gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={isRemovingSlip || isUploadingSlip || isSubmitting}
                        onClick={() => void handleRemoveSlip()}
                        className="min-h-11 sm:min-h-9 border-destructive/40 text-xs text-destructive hover:bg-destructive/10"
                      >
                        {isRemovingSlip ? (
                          <RotateCw className="size-3.5 animate-spin" aria-hidden="true" />
                        ) : (
                          <Trash2 className="size-3.5" aria-hidden="true" />
                        )}
                        <span>เปลี่ยน/ลบสลิป</span>
                      </Button>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="space-y-1.5">
                  <Button
                    type="button"
                    variant="outline"
                    disabled={isUploadingSlip || isSubmitting}
                    onClick={() => slipInputRef.current?.click()}
                    className="min-h-11 w-full border-dashed text-sm"
                  >
                    {isUploadingSlip ? (
                      <RotateCw className="size-4 animate-spin" aria-hidden="true" />
                    ) : (
                      <Upload className="size-4" aria-hidden="true" />
                    )}
                    <span>{isUploadingSlip ? "กำลังอัปโหลดสลิป..." : "เลือกรูปสลิปการโอนเงิน"}</span>
                  </Button>
                  <p className="text-[11px] text-muted-foreground">
                    {IMAGE_UPLOAD_HINT} · เก็บเป็นส่วนตัว เห็นเฉพาะเจ้าของร้านและผู้ดูแลระบบ
                  </p>
                </div>
              )}

              {slipError && (
                <p role="alert" className="text-xs text-destructive">
                  {slipError}
                </p>
              )}
            </div>

            {/* Optional Transfer Metadata */}
            <div className="grid grid-cols-1 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="billing-transfer-ref" className="text-xs font-semibold">
                  เลขอ้างอิงสลิป (ตัวเลือก)
                </Label>
                <Input
                  id="billing-transfer-ref"
                  maxLength={100}
                  value={transferRef}
                  onChange={(e) => setTransferRef(e.target.value)}
                  placeholder="เช่น 014123456789"
                  className="h-11 text-sm"
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="billing-transferred-at" className="text-xs font-semibold">
                  วันเวลาที่โอน (ตัวเลือก · เวลาไทย)
                </Label>
                <Input
                  id="billing-transferred-at"
                  type="datetime-local"
                  value={transferredAtInput}
                  onChange={(e) => setTransferredAtInput(e.target.value)}
                  className="h-11 text-sm"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <Label htmlFor="billing-note" className="text-xs font-semibold">
                  หมายเหตุถึงผู้ดูแล (ตัวเลือก)
                </Label>
                <span className="text-[11px] tabular-nums text-muted-foreground">
                  {note.length}/500
                </span>
              </div>
              <textarea
                id="billing-note"
                rows={2}
                maxLength={500}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="เช่น โอนจากบัญชีร้านชื่อ..."
                className="w-full rounded-lg border border-input bg-transparent px-3 py-2 text-sm text-foreground outline-none transition-colors placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 dark:bg-input/30"
              />
            </div>

            {modalError && (
              <p role="alert" className="text-xs text-destructive">
                {modalError}
              </p>
            )}

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                disabled={isSubmitting || isUploadingSlip || isRemovingSlip}
                onClick={closeCheckout}
                className="min-h-11"
              >
                ยกเลิก
              </Button>
              <Button
                type="submit"
                disabled={!canSubmitCheckout}
                className="h-auto min-h-11 whitespace-normal py-2 text-center font-semibold"
              >
                {isSubmitting ? (
                  <RotateCw className="size-4 animate-spin" aria-hidden="true" />
                ) : (
                  <CheckCircle2 className="size-4" aria-hidden="true" />
                )}
                <span>
                  {isSubmitting
                    ? "กำลังส่งคำขอ..."
                    : `ยืนยันส่งสลิป (${formatBahtExact(checkoutAmountCents)})`}
                </span>
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Slip Lightbox Dialog */}
      <Dialog
        open={Boolean(slipLightbox)}
        onOpenChange={(open) => {
          if (!open) setSlipLightbox(null);
        }}
      >
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{slipLightbox?.title || "รูปสลิปการโอนเงิน"}</DialogTitle>
            {slipLightbox?.subtitle && (
              <DialogDescription>{slipLightbox.subtitle}</DialogDescription>
            )}
          </DialogHeader>
          {slipLightbox && safeHttpsUrl(slipLightbox.url) && (
            <div className="space-y-3">
              <div className="overflow-hidden rounded-xl border border-border bg-muted/30">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={safeHttpsUrl(slipLightbox.url)!}
                  alt={slipLightbox.title}
                  className="max-h-[65vh] w-full object-contain"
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

      {confirmationDialog}
    </div>
  );
}
