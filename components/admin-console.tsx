"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  AlertCircle,
  Armchair,
  Ban,
  Calendar,
  CheckCircle2,
  ClipboardList,
  Clock,
  LogOut,
  Mail,
  Phone,
  Receipt,
  RefreshCw,
  RotateCw,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Store,
  UtensilsCrossed,
  X,
  XCircle,
} from "lucide-react";

import { notoSerifThai } from "@/app/fonts/serif-thai";
import { LogoutButton } from "@/components/logout-button";
import { ThemeToggle } from "@/components/theme-toggle";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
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
  STORE_PLAN_LABELS,
  STORE_STATUS_LABELS,
  type StorePlan,
  type StoreStatus,
} from "@/lib/store-governance";

export type AdminRole = "super_admin" | "ops_reviewer";

export interface AdminStoreRow {
  id: string;
  name: string;
  slug: string | null;
  logoUrl: string | null;
  openingTime: string | null;
  closingTime: string | null;
  currency: string | null;
  status: StoreStatus;
  plan: StorePlan;
  maxTables: number;
  dailyAiLimit: number;
  contactPhone: string | null;
  statusReason: string | null;
  reviewedBy: string | null;
  reviewedAt: string | null;
  subscriptionEndsAt: string | null;
  createdAt: string;
  updatedAt: string;
  ownerEmail: string | null;
  tableCount: number;
  menuCount: number;
  orderCount: number;
}

export type AdminStoreCounts = Record<"all" | StoreStatus, number>;

export interface AdminAuditLogRow {
  id: string;
  actorUserId: string;
  actorEmail: string;
  action: string;
  targetStoreId: string | null;
  targetStoreName: string | null;
  targetStoreSlug: string | null;
  detail: string | null;
  createdAt: string;
}

export interface AdminConsoleProps {
  adminEmail: string;
  adminRole: AdminRole;
  ownStoreHome: string | null;
  initialStores?: AdminStoreRow[];
  initialCounts?: AdminStoreCounts;
  initialAuditLogs?: AdminAuditLogRow[];
}

type StatusFilter = "all" | StoreStatus;
type ActiveTab = "stores" | "audit";

const EMPTY_COUNTS: AdminStoreCounts = {
  all: 0,
  pending_review: 0,
  active: 0,
  suspended: 0,
  rejected: 0,
};

const ROLE_LABELS: Record<AdminRole, string> = {
  super_admin: "ผู้ดูแลสูงสุด",
  ops_reviewer: "ผู้ตรวจสอบร้านค้า",
};

const FILTER_OPTIONS: { key: StatusFilter; label: string }[] = [
  { key: "all", label: "ทั้งหมด" },
  { key: "pending_review", label: STORE_STATUS_LABELS.pending_review },
  { key: "active", label: STORE_STATUS_LABELS.active },
  { key: "suspended", label: STORE_STATUS_LABELS.suspended },
  { key: "rejected", label: STORE_STATUS_LABELS.rejected },
];

const AUDIT_ACTION_LABELS: Record<string, string> = {
  "admin.approve": "อนุมัติเปิดร้าน",
  "admin.reject": "ปฏิเสธคำขอเปิดร้าน",
  "admin.suspend": "ระงับร้านชั่วคราว",
  "admin.reactivate": "เปิดใช้งานอีกครั้ง",
  "admin.update_quota": "ปรับแพ็กเกจ / โควตา",
};

const PLANS: StorePlan[] = ["free", "starter", "pro"];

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

function formatBangkokDate(value: string | null | undefined): string {
  if (!value) return "-";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "-";
  return new Intl.DateTimeFormat("th-TH", {
    timeZone: "Asia/Bangkok",
    dateStyle: "medium",
  }).format(date);
}

function toBangkokDateInput(value: string | null | undefined): string {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Bangkok",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

function statusBadgeClass(status: StoreStatus): string {
  switch (status) {
    case "pending_review":
      return "border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-700 dark:bg-amber-950/50 dark:text-amber-200";
    case "active":
      return "border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300";
    case "suspended":
      return "border-destructive/40 bg-destructive/10 text-destructive";
    case "rejected":
      return "border-border bg-muted text-muted-foreground";
  }
}

function formatAuditDetail(raw: string | null): string {
  if (!raw) return "-";
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return raw;
    const parts: string[] = [];

    if (typeof parsed.previousStatus === "string" && typeof parsed.nextStatus === "string") {
      const prevLabel = STORE_STATUS_LABELS[parsed.previousStatus as StoreStatus] ?? parsed.previousStatus;
      const nextLabel = STORE_STATUS_LABELS[parsed.nextStatus as StoreStatus] ?? parsed.nextStatus;
      parts.push(`สถานะ: ${prevLabel} → ${nextLabel}`);
    }
    if (typeof parsed.reason === "string" && parsed.reason.trim()) {
      parts.push(`เหตุผล: ${parsed.reason.trim()}`);
    }
    if (typeof parsed.previousSlug === "string" && typeof parsed.nextSlug === "string") {
      parts.push(`คืนลิงก์: /r/${parsed.previousSlug} → /r/${parsed.nextSlug}`);
    }
    if (typeof parsed.plan === "string") {
      const planLabel = STORE_PLAN_LABELS[parsed.plan as StorePlan] ?? parsed.plan;
      const prevPlan =
        typeof parsed.previousPlan === "string"
          ? STORE_PLAN_LABELS[parsed.previousPlan as StorePlan] ?? parsed.previousPlan
          : null;
      parts.push(prevPlan && prevPlan !== planLabel ? `แพ็กเกจ: ${prevPlan} → ${planLabel}` : `แพ็กเกจ: ${planLabel}`);
    }
    if (typeof parsed.maxTables === "number") {
      parts.push(`โต๊ะสูงสุด ${parsed.maxTables}`);
    }
    if (typeof parsed.dailyAiLimit === "number") {
      parts.push(`AI ${parsed.dailyAiLimit.toLocaleString("th-TH")}/วัน`);
    }
    if (parsed.subscriptionEndsAt !== undefined) {
      parts.push(
        parsed.subscriptionEndsAt
          ? `หมดอายุ: ${formatBangkokDate(String(parsed.subscriptionEndsAt))}`
          : "ล้างวันหมดอายุแพ็กเกจ"
      );
    }

    return parts.length > 0 ? parts.join(" · ") : raw;
  } catch {
    return raw;
  }
}

export function AdminConsole({
  adminEmail,
  adminRole,
  ownStoreHome,
  initialStores,
  initialCounts,
  initialAuditLogs,
}: AdminConsoleProps) {
  const [activeTab, setActiveTab] = useState<ActiveTab>("stores");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [searchInput, setSearchInput] = useState("");
  const [appliedSearch, setAppliedSearch] = useState("");

  const [stores, setStores] = useState<AdminStoreRow[]>(initialStores ?? []);
  const [counts, setCounts] = useState<AdminStoreCounts>(initialCounts ?? EMPTY_COUNTS);
  const [storesLoading, setStoresLoading] = useState(!initialStores);
  const [storesError, setStoresError] = useState<string | null>(null);
  const [storesRefreshTick, setStoresRefreshTick] = useState(0);

  const [auditLogs, setAuditLogs] = useState<AdminAuditLogRow[]>(initialAuditLogs ?? []);
  const [auditLoaded, setAuditLoaded] = useState(Boolean(initialAuditLogs));
  const [auditLoading, setAuditLoading] = useState(false);
  const [auditError, setAuditError] = useState<string | null>(null);
  const [auditRefreshTick, setAuditRefreshTick] = useState(0);

  const [actionNotice, setActionNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busyStoreId, setBusyStoreId] = useState<string | null>(null);

  // Reject / Suspend dialog state
  const [reasonDialog, setReasonDialog] = useState<{
    kind: "reject" | "suspend";
    store: AdminStoreRow;
  } | null>(null);
  const [reasonText, setReasonText] = useState("");
  const [dialogError, setDialogError] = useState<string | null>(null);

  // Quota dialog state
  const [quotaStore, setQuotaStore] = useState<AdminStoreRow | null>(null);
  const [quotaPlan, setQuotaPlan] = useState<StorePlan>("free");
  const [quotaMaxTables, setQuotaMaxTables] = useState("15");
  const [quotaDailyAi, setQuotaDailyAi] = useState("100");
  const [quotaSubEnd, setQuotaSubEnd] = useState("");
  const [quotaError, setQuotaError] = useState<string | null>(null);

  const skipInitialStoreFetchRef = useRef(Boolean(initialStores));
  const storeFetchSeqRef = useRef(0);
  const auditFetchSeqRef = useRef(0);

  // Debounce search query changes
  useEffect(() => {
    const trimmed = searchInput.trim();
    if (trimmed === appliedSearch) return;
    if (!trimmed) {
      const id = setTimeout(() => setAppliedSearch(""), 0);
      return () => clearTimeout(id);
    }
    const timer = setTimeout(() => {
      setAppliedSearch(trimmed);
    }, 250);
    return () => clearTimeout(timer);
  }, [searchInput, appliedSearch]);

  // Fetch stores list
  useEffect(() => {
    if (skipInitialStoreFetchRef.current && storesRefreshTick === 0 && statusFilter === "all" && !appliedSearch) {
      skipInitialStoreFetchRef.current = false;
      return;
    }
    const seq = ++storeFetchSeqRef.current;
    let cancelled = false;

    const loadStores = async () => {
      setStoresLoading(true);
      setStoresError(null);
      try {
        const params = new URLSearchParams();
        if (statusFilter !== "all") params.set("status", statusFilter);
        if (appliedSearch) params.set("q", appliedSearch);
        const qs = params.toString();
        const res = await fetch(qs ? `/api/admin/stores?${qs}` : "/api/admin/stores", {
          cache: "no-store",
        });
        const json = await res.json();
        if (cancelled || seq !== storeFetchSeqRef.current) return;
        if (!res.ok || !json.success) {
          throw new Error(json.error || "ไม่สามารถโหลดรายการร้านค้าได้");
        }
        setStores(Array.isArray(json.data) ? json.data : []);
        if (json.counts) setCounts(json.counts);
      } catch (err) {
        if (cancelled || seq !== storeFetchSeqRef.current) return;
        setStoresError(err instanceof Error ? err.message : "ไม่สามารถโหลดรายการร้านค้าได้");
      } finally {
        if (!cancelled && seq === storeFetchSeqRef.current) {
          setStoresLoading(false);
        }
      }
    };

    void loadStores();
    return () => {
      cancelled = true;
    };
  }, [statusFilter, appliedSearch, storesRefreshTick]);

  // Fetch audit logs when Audit tab is active
  useEffect(() => {
    if (activeTab !== "audit") return;
    if (auditLoaded && auditRefreshTick === 0) return;
    const seq = ++auditFetchSeqRef.current;
    let cancelled = false;

    const loadAudit = async () => {
      setAuditLoading(true);
      setAuditError(null);
      try {
        const res = await fetch("/api/admin/audit-logs", { cache: "no-store" });
        const json = await res.json();
        if (cancelled || seq !== auditFetchSeqRef.current) return;
        if (!res.ok || !json.success) {
          throw new Error(json.error || "ไม่สามารถโหลดประวัติการดำเนินการได้");
        }
        setAuditLogs(Array.isArray(json.data) ? json.data : []);
        setAuditLoaded(true);
      } catch (err) {
        if (cancelled || seq !== auditFetchSeqRef.current) return;
        setAuditError(err instanceof Error ? err.message : "ไม่สามารถโหลดประวัติการดำเนินการได้");
      } finally {
        if (!cancelled && seq === auditFetchSeqRef.current) {
          setAuditLoading(false);
        }
      }
    };

    void loadAudit();
    return () => {
      cancelled = true;
    };
  }, [activeTab, auditLoaded, auditRefreshTick]);

  const runStorePatch = async (
    storeId: string,
    payload: Record<string, unknown>,
    successMessage: string
  ): Promise<boolean> => {
    setBusyStoreId(storeId);
    setActionError(null);
    setActionNotice(null);
    try {
      const res = await fetch(`/api/admin/stores/${encodeURIComponent(storeId)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        const msg = json.error || "ไม่สามารถดำเนินการได้ กรุณาลองใหม่";
        setActionError(msg);
        return false;
      }
      setActionNotice(successMessage);
      setStoresRefreshTick((n) => n + 1);
      setAuditLoaded(false);
      return true;
    } catch {
      setActionError("ไม่สามารถเชื่อมต่อเซิร์ฟเวอร์ได้ กรุณาลองใหม่อีกครั้ง");
      return false;
    } finally {
      setBusyStoreId(null);
    }
  };

  const handleQuickAction = async (store: AdminStoreRow, action: "approve" | "reactivate") => {
    const label =
      action === "approve"
        ? `อนุมัติเปิดร้าน "${store.name}" เรียบร้อยแล้ว`
        : `เปิดใช้งานร้าน "${store.name}" อีกครั้งเรียบร้อยแล้ว`;
    await runStorePatch(store.id, { action }, label);
  };

  const openReasonDialog = (kind: "reject" | "suspend", store: AdminStoreRow) => {
    setReasonDialog({ kind, store });
    setReasonText("");
    setDialogError(null);
  };

  const handleReasonSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reasonDialog) return;
    const trimmed = reasonText.trim();
    if (!trimmed || trimmed.length > 500) {
      setDialogError("กรุณาระบุเหตุผล 1–500 ตัวอักษร");
      return;
    }
    setDialogError(null);
    const { kind, store } = reasonDialog;
    const successMessage =
      kind === "reject"
        ? `ปฏิเสธคำขอร้าน "${store.name}" และคืนลิงก์เดิมเรียบร้อยแล้ว`
        : `ระงับการใช้งานร้าน "${store.name}" ชั่วคราวเรียบร้อยแล้ว`;
    const ok = await runStorePatch(store.id, { action: kind, reason: trimmed }, successMessage);
    if (ok) {
      setReasonDialog(null);
      setReasonText("");
    } else {
      setDialogError("ไม่สามารถบันทึกคำสั่งได้ กรุณาตรวจสอบข้อความแจ้งเตือน");
    }
  };

  const openQuotaDialog = (store: AdminStoreRow) => {
    setQuotaStore(store);
    setQuotaPlan(store.plan);
    setQuotaMaxTables(String(store.maxTables));
    setQuotaDailyAi(String(store.dailyAiLimit));
    setQuotaSubEnd(toBangkokDateInput(store.subscriptionEndsAt));
    setQuotaError(null);
  };

  const handleSelectPlanPreset = (plan: StorePlan) => {
    setQuotaPlan(plan);
    const preset = PLAN_QUOTA_PRESETS[plan];
    setQuotaMaxTables(String(preset.maxTables));
    setQuotaDailyAi(String(preset.dailyAiLimit));
  };

  const handleQuotaSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!quotaStore) return;
    const maxTables = Number(quotaMaxTables);
    const dailyAiLimit = Number(quotaDailyAi);

    if (!Number.isInteger(maxTables) || maxTables < 1 || maxTables > 50) {
      setQuotaError("จำนวนโต๊ะสูงสุดต้องเป็นจำนวนเต็ม 1–50");
      return;
    }
    if (!Number.isInteger(dailyAiLimit) || dailyAiLimit < 0 || dailyAiLimit > 100000) {
      setQuotaError("โควตา AI รายวันต้องเป็นจำนวนเต็ม 0–100000");
      return;
    }

    const trimmedSubEnd = quotaSubEnd.trim();
    const subscriptionEndsAt = trimmedSubEnd ? `${trimmedSubEnd}T23:59:59+07:00` : null;

    setQuotaError(null);
    const ok = await runStorePatch(
      quotaStore.id,
      {
        action: "update_quota",
        plan: quotaPlan,
        maxTables,
        dailyAiLimit,
        subscriptionEndsAt,
      },
      `อัปเดตแพ็กเกจและโควตาของร้าน "${quotaStore.name}" เรียบร้อยแล้ว`
    );
    if (ok) {
      setQuotaStore(null);
    } else {
      setQuotaError("ไม่สามารถอัปเดตโควตาได้ กรุณาตรวจสอบข้อมูลแล้วลองใหม่");
    }
  };

  return (
    <div className={`paper-soft ${notoSerifThai.variable} min-h-screen bg-background text-foreground font-sans`}>
      {/* Sticky Top Bar */}
      <header className="sticky top-0 z-30 border-b border-border bg-background/95 backdrop-blur-md">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-3 sm:px-6 lg:px-8">
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-primary text-primary-foreground shadow-2xs">
              <ShieldCheck className="size-5" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-bold tracking-tight text-foreground">ScanSip Admin</span>
                <Badge variant="secondary" className="text-[11px]">
                  {ROLE_LABELS[adminRole]}
                </Badge>
              </div>
              {adminEmail && (
                <p className="truncate text-xs text-muted-foreground">{adminEmail}</p>
              )}
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            {ownStoreHome && (
              <Button
                variant="outline"
                render={<Link href={ownStoreHome} />}
                className="min-h-11 px-3 text-xs sm:text-sm"
              >
                <Store className="size-4" aria-hidden="true" />
                <span className="hidden sm:inline">ไปหน้าร้านของฉัน</span>
                <span className="sm:hidden">ร้านของฉัน</span>
              </Button>
            )}
            <ThemeToggle />
            <LogoutButton
              variant="outline"
              aria-label="ออกจากระบบ"
              className="min-h-11 px-3 text-xs text-muted-foreground hover:border-destructive/40 hover:bg-destructive/10 hover:text-destructive sm:text-sm"
            >
              <LogOut className="size-4" aria-hidden="true" />
              <span className="hidden sm:inline">ออกจากระบบ</span>
            </LogoutButton>
          </div>
        </div>
      </header>

      <main id="main-content" className="mx-auto max-w-6xl space-y-6 px-4 py-6 sm:px-6 lg:px-8">
        {/* Heading */}
        <div className="flex flex-col gap-1">
          <h1 className="font-display text-2xl font-bold tracking-tight text-foreground sm:text-3xl">
            คอนโซลผู้ดูแลระบบแพลตฟอร์ม
          </h1>
          <p className="text-xs text-muted-foreground sm:text-sm">
            ตรวจสอบคำขอเปิดร้าน อนุมัติหรือระงับร้านค้า จัดการแพ็กเกจและโควตา AI พร้อมติดตามประวัติการดำเนินการ
          </p>
        </div>

        {/* Live Feedback Regions */}
        {actionNotice && (
          <div
            role="status"
            className="flex items-center justify-between gap-3 rounded-xl border border-emerald-300 bg-emerald-50 px-4 py-3 text-xs text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300 sm:text-sm"
          >
            <div className="flex items-center gap-2">
              <CheckCircle2 className="size-4 shrink-0" aria-hidden="true" />
              <span>{actionNotice}</span>
            </div>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              onClick={() => setActionNotice(null)}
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

        {/* KPI Summary Strip */}
        <section aria-label="สรุปสถานะร้านค้าบนแพลตฟอร์ม" className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
          <Card size="sm" className={counts.pending_review > 0 ? "ring-amber-400/70 dark:ring-amber-700/70" : undefined}>
            <CardHeader className="pb-1">
              <CardDescription className="flex items-center gap-1.5 text-xs">
                <Clock className="size-3.5 text-amber-800 dark:text-amber-300" aria-hidden="true" />
                <span>รอตรวจสอบ</span>
              </CardDescription>
              <CardTitle className="text-2xl font-bold tabular-nums text-amber-900 dark:text-amber-200">
                {counts.pending_review}
              </CardTitle>
            </CardHeader>
          </Card>

          <Card size="sm">
            <CardHeader className="pb-1">
              <CardDescription className="flex items-center gap-1.5 text-xs">
                <CheckCircle2 className="size-3.5 text-emerald-800 dark:text-emerald-300" aria-hidden="true" />
                <span>เปิดใช้งาน</span>
              </CardDescription>
              <CardTitle className="text-2xl font-bold tabular-nums text-emerald-800 dark:text-emerald-300">
                {counts.active}
              </CardTitle>
            </CardHeader>
          </Card>

          <Card size="sm">
            <CardHeader className="pb-1">
              <CardDescription className="flex items-center gap-1.5 text-xs">
                <Ban className="size-3.5 text-destructive" aria-hidden="true" />
                <span>ถูกระงับชั่วคราว</span>
              </CardDescription>
              <CardTitle className="text-2xl font-bold tabular-nums text-destructive">
                {counts.suspended}
              </CardTitle>
            </CardHeader>
          </Card>

          <Card size="sm">
            <CardHeader className="pb-1">
              <CardDescription className="flex items-center gap-1.5 text-xs">
                <XCircle className="size-3.5 text-muted-foreground" aria-hidden="true" />
                <span>ไม่ผ่านการอนุมัติ</span>
              </CardDescription>
              <CardTitle className="text-2xl font-bold tabular-nums text-muted-foreground">
                {counts.rejected}
              </CardTitle>
            </CardHeader>
          </Card>

          <Card size="sm" className="col-span-2 sm:col-span-1">
            <CardHeader className="pb-1">
              <CardDescription className="flex items-center gap-1.5 text-xs">
                <Store className="size-3.5 text-foreground" aria-hidden="true" />
                <span>ร้านทั้งหมด</span>
              </CardDescription>
              <CardTitle className="text-2xl font-bold tabular-nums text-foreground">
                {counts.all}
              </CardTitle>
            </CardHeader>
          </Card>
        </section>

        {/* Primary Tabs */}
        <div
          role="tablist"
          aria-label="หมวดหมู่การจัดการแพลตฟอร์ม"
          className="flex flex-wrap items-center gap-2 border-b border-border pb-3"
        >
          <Button
            type="button"
            role="tab"
            id="tab-stores"
            aria-selected={activeTab === "stores"}
            aria-controls="panel-stores"
            variant={activeTab === "stores" ? "default" : "outline"}
            onClick={() => setActiveTab("stores")}
            className="min-h-11 px-4 text-sm"
          >
            <Store className="size-4" aria-hidden="true" />
            <span>จัดการร้านค้า</span>
            <Badge
              variant={activeTab === "stores" ? "secondary" : "outline"}
              className="ml-1 tabular-nums"
            >
              {counts.all}
            </Badge>
          </Button>

          <Button
            type="button"
            role="tab"
            id="tab-audit"
            aria-selected={activeTab === "audit"}
            aria-controls="panel-audit"
            variant={activeTab === "audit" ? "default" : "outline"}
            onClick={() => setActiveTab("audit")}
            className="min-h-11 px-4 text-sm"
          >
            <ClipboardList className="size-4" aria-hidden="true" />
            <span>ประวัติการดำเนินการ</span>
          </Button>
        </div>

        {/* Tab 1: Stores */}
        {activeTab === "stores" && (
          <section id="panel-stores" role="tabpanel" aria-labelledby="tab-stores" className="space-y-4">
            {/* Filter Pills + Search + Refresh */}
            <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
              <div className="flex flex-wrap items-center gap-2" role="group" aria-label="กรองตามสถานะร้านค้า">
                {FILTER_OPTIONS.map((option) => {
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
                      <span className="ml-1 tabular-nums opacity-80">({counts[option.key]})</span>
                    </Button>
                  );
                })}
              </div>

              <div className="flex items-center gap-2">
                <div className="relative flex-1 lg:w-72">
                  <Label htmlFor="admin-store-search" className="sr-only">
                    ค้นหาร้านค้า ชื่อร้าน ลิงก์ หรือเบอร์ติดต่อ
                  </Label>
                  <Search
                    className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
                    aria-hidden="true"
                  />
                  <Input
                    id="admin-store-search"
                    type="search"
                    value={searchInput}
                    onChange={(e) => setSearchInput(e.target.value)}
                    placeholder="ชื่อร้าน / ลิงก์ / เบอร์ติดต่อ"
                    className="h-11 pl-9 pr-10 text-sm"
                  />
                  {searchInput && (
                    <button
                      type="button"
                      onClick={() => setSearchInput("")}
                      aria-label="ล้างคำค้นหา"
                      className="absolute right-1 top-1/2 flex size-9 -translate-y-1/2 items-center justify-center rounded-md text-muted-foreground hover:text-foreground"
                    >
                      <X className="size-4" aria-hidden="true" />
                    </button>
                  )}
                </div>

                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setStoresRefreshTick((n) => n + 1)}
                  disabled={storesLoading}
                  className="min-h-11 shrink-0 px-3.5 text-sm"
                >
                  <RotateCw
                    className={`size-4 ${storesLoading ? "animate-spin" : ""}`}
                    aria-hidden="true"
                  />
                  <span>รีเฟรช</span>
                </Button>
              </div>
            </div>

            {storesError && (
              <div
                role="alert"
                className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-destructive/30 bg-destructive/10 p-4 text-sm text-destructive"
              >
                <span className="flex items-center gap-2">
                  <AlertCircle className="size-4 shrink-0" aria-hidden="true" />
                  {storesError}
                </span>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setStoresRefreshTick((n) => n + 1)}
                  className="min-h-11"
                >
                  ลองใหม่อีกครั้ง
                </Button>
              </div>
            )}

            {storesLoading && stores.length === 0 ? (
              <div role="status" className="space-y-3">
                <span className="sr-only">กำลังโหลดรายการร้านค้า</span>
                {[1, 2, 3].map((idx) => (
                  <Card key={idx}>
                    <CardContent className="space-y-3 py-4">
                      <div className="flex items-center justify-between gap-3">
                        <Skeleton className="h-5 w-48" />
                        <Skeleton className="h-5 w-24 rounded-full" />
                      </div>
                      <Skeleton className="h-4 w-72" />
                      <div className="flex gap-2">
                        <Skeleton className="h-11 w-32" />
                        <Skeleton className="h-11 w-32" />
                      </div>
                    </CardContent>
                  </Card>
                ))}
              </div>
            ) : stores.length === 0 ? (
              <Card className="border-dashed">
                <CardContent className="py-12 text-center">
                  <Store className="mx-auto mb-3 size-8 text-muted-foreground" aria-hidden="true" />
                  <p className="text-sm font-medium text-foreground">
                    {appliedSearch || statusFilter !== "all"
                      ? "ไม่พบร้านค้าที่ตรงกับเงื่อนไขที่เลือก"
                      : "ยังไม่มีร้านค้าในระบบ"}
                  </p>
                  {(appliedSearch || statusFilter !== "all") && (
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => {
                        setStatusFilter("all");
                        setSearchInput("");
                      }}
                      className="mt-4 min-h-11"
                    >
                      แสดงร้านทั้งหมด
                    </Button>
                  )}
                </CardContent>
              </Card>
            ) : (
              <div className="space-y-3">
                {stores.map((store) => {
                  const isBusy = busyStoreId === store.id;
                  return (
                    <Card key={store.id} className="transition-colors">
                      <CardHeader className="pb-2">
                        <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                          <div className="min-w-0 space-y-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <h2 className="break-words text-base font-bold text-foreground sm:text-lg">
                                {store.name}
                              </h2>
                              <Badge variant="outline" className={statusBadgeClass(store.status)}>
                                {STORE_STATUS_LABELS[store.status]}
                              </Badge>
                              <Badge variant="secondary">
                                แพ็กเกจ {STORE_PLAN_LABELS[store.plan]}
                              </Badge>
                            </div>
                            <p className="font-mono text-xs text-muted-foreground">
                              /r/{store.slug || "-"}
                            </p>
                          </div>

                          <div className="flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
                            <Calendar className="size-3.5 shrink-0" aria-hidden="true" />
                            <span>สมัครเมื่อ {formatBangkokDateTime(store.createdAt)}</span>
                          </div>
                        </div>
                      </CardHeader>

                      <CardContent className="space-y-3">
                        {/* Owner & Contact Info */}
                        <div className="grid grid-cols-1 gap-2 text-xs text-muted-foreground sm:grid-cols-2 lg:grid-cols-3">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <Mail className="size-3.5 shrink-0" aria-hidden="true" />
                            <span className="truncate">
                              เจ้าของร้าน:{" "}
                              <strong className="font-medium text-foreground">
                                {store.ownerEmail || "ไม่ระบุอีเมล"}
                              </strong>
                            </span>
                          </div>
                          <div className="flex items-center gap-1.5 min-w-0">
                            <Phone className="size-3.5 shrink-0" aria-hidden="true" />
                            <span className="truncate">
                              ติดต่อ:{" "}
                              <strong className="font-medium text-foreground">
                                {store.contactPhone || "ยังไม่ระบุ"}
                              </strong>
                            </span>
                          </div>
                          {store.subscriptionEndsAt && (
                            <div className="flex items-center gap-1.5 min-w-0">
                              <Calendar className="size-3.5 shrink-0" aria-hidden="true" />
                              <span className="truncate">
                                หมดอายุแพ็กเกจ:{" "}
                                <strong className="font-medium text-foreground">
                                  {formatBangkokDate(store.subscriptionEndsAt)}
                                </strong>
                              </span>
                            </div>
                          )}
                        </div>

                        {/* Usage Metrics */}
                        <div className="flex flex-wrap items-center gap-2 text-xs">
                          <span className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-muted/40 px-2.5 py-1.5 tabular-nums text-foreground">
                            <Armchair className="size-3.5 text-muted-foreground" aria-hidden="true" />
                            {store.tableCount} / {store.maxTables} โต๊ะ
                          </span>
                          <span className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-muted/40 px-2.5 py-1.5 tabular-nums text-foreground">
                            <UtensilsCrossed className="size-3.5 text-muted-foreground" aria-hidden="true" />
                            {store.menuCount} เมนู
                          </span>
                          <span className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-muted/40 px-2.5 py-1.5 tabular-nums text-foreground">
                            <Receipt className="size-3.5 text-muted-foreground" aria-hidden="true" />
                            {store.orderCount} ออเดอร์
                          </span>
                          <span className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-muted/40 px-2.5 py-1.5 tabular-nums text-foreground">
                            <Sparkles className="size-3.5 text-muted-foreground" aria-hidden="true" />
                            AI {store.dailyAiLimit.toLocaleString("th-TH")}/วัน
                            {store.dailyAiLimit === 0 ? " (ปิดใช้งาน)" : ""}
                          </span>
                        </div>

                        {/* Status Reason */}
                        {store.statusReason && (
                          <div className="rounded-lg border border-destructive/25 bg-destructive/5 px-3 py-2 text-xs text-destructive">
                            <span className="font-semibold">เหตุผลสถานะล่าสุด: </span>
                            <span>{store.statusReason}</span>
                          </div>
                        )}

                        {/* Actions */}
                        <div className="flex flex-wrap items-center gap-2 border-t border-border pt-3">
                          {store.status === "pending_review" && (
                            <>
                              <Button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleQuickAction(store, "approve")}
                                className="min-h-11 px-4 text-xs sm:text-sm"
                              >
                                {isBusy ? (
                                  <RotateCw className="size-4 animate-spin" aria-hidden="true" />
                                ) : (
                                  <CheckCircle2 className="size-4" aria-hidden="true" />
                                )}
                                <span>อนุมัติเปิดร้าน</span>
                              </Button>

                              <Button
                                type="button"
                                variant="destructive"
                                disabled={isBusy}
                                onClick={() => openReasonDialog("reject", store)}
                                className="min-h-11 px-4 text-xs sm:text-sm"
                              >
                                <XCircle className="size-4" aria-hidden="true" />
                                <span>ปฏิเสธ &amp; คืนลิงก์</span>
                              </Button>
                            </>
                          )}

                          {store.status === "active" && (
                            <Button
                              type="button"
                              variant="destructive"
                              disabled={isBusy}
                              onClick={() => openReasonDialog("suspend", store)}
                              className="min-h-11 px-4 text-xs sm:text-sm"
                            >
                              <Ban className="size-4" aria-hidden="true" />
                              <span>ระงับชั่วคราว</span>
                            </Button>
                          )}

                          {(store.status === "suspended" || store.status === "rejected") && (
                            <Button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleQuickAction(store, "reactivate")}
                              className="min-h-11 px-4 text-xs sm:text-sm"
                            >
                              {isBusy ? (
                                <RotateCw className="size-4 animate-spin" aria-hidden="true" />
                              ) : (
                                <RefreshCw className="size-4" aria-hidden="true" />
                              )}
                              <span>เปิดใช้งานอีกครั้ง</span>
                            </Button>
                          )}

                          <Button
                            type="button"
                            variant="outline"
                            disabled={isBusy}
                            onClick={() => openQuotaDialog(store)}
                            className="min-h-11 px-4 text-xs sm:text-sm"
                          >
                            <SlidersHorizontal className="size-4" aria-hidden="true" />
                            <span>แพ็กเกจ / โควตา</span>
                          </Button>
                        </div>
                      </CardContent>
                    </Card>
                  );
                })}
              </div>
            )}
          </section>
        )}

        {/* Tab 2: Audit Logs */}
        {activeTab === "audit" && (
          <section id="panel-audit" role="tabpanel" aria-labelledby="tab-audit" className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs text-muted-foreground sm:text-sm">
                แสดงประวัติการดำเนินการล่าสุด 50 รายการ (เวลาประเทศไทย Asia/Bangkok)
              </p>
              <Button
                type="button"
                variant="outline"
                disabled={auditLoading}
                onClick={() => setAuditRefreshTick((n) => n + 1)}
                className="min-h-11 px-3.5 text-sm"
              >
                <RotateCw
                  className={`size-4 ${auditLoading ? "animate-spin" : ""}`}
                  aria-hidden="true"
                />
                <span>รีเฟรช</span>
              </Button>
            </div>

            {auditError && (
              <div
                role="alert"
                className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-destructive/30 bg-destructive/10 p-4 text-sm text-destructive"
              >
                <span>{auditError}</span>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setAuditRefreshTick((n) => n + 1)}
                  className="min-h-11"
                >
                  ลองใหม่อีกครั้ง
                </Button>
              </div>
            )}

            {auditLoading && auditLogs.length === 0 ? (
              <div role="status" className="space-y-2.5">
                <span className="sr-only">กำลังโหลดประวัติการดำเนินการ</span>
                {[1, 2, 3, 4].map((i) => (
                  <Card key={i}>
                    <CardContent className="space-y-2 py-3.5">
                      <Skeleton className="h-4 w-44" />
                      <Skeleton className="h-3.5 w-80" />
                    </CardContent>
                  </Card>
                ))}
              </div>
            ) : auditLogs.length === 0 ? (
              <Card className="border-dashed">
                <CardContent className="py-12 text-center">
                  <ClipboardList className="mx-auto mb-3 size-8 text-muted-foreground" aria-hidden="true" />
                  <p className="text-sm font-medium text-foreground">ยังไม่มีประวัติการดำเนินการ</p>
                </CardContent>
              </Card>
            ) : (
              <div className="space-y-2.5">
                {auditLogs.map((log) => (
                  <Card key={log.id} size="sm">
                    <CardContent className="space-y-1.5 py-3">
                      <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
                        <div className="flex flex-wrap items-center gap-2">
                          <Badge variant="secondary">
                            {AUDIT_ACTION_LABELS[log.action] ?? log.action}
                          </Badge>
                          <span className="text-sm font-semibold text-foreground">
                            {log.targetStoreName || "ร้านค้าที่ถูกลบ"}
                          </span>
                          {log.targetStoreSlug && (
                            <span className="font-mono text-xs text-muted-foreground">
                              /r/{log.targetStoreSlug}
                            </span>
                          )}
                        </div>
                        <span className="text-xs tabular-nums text-muted-foreground">
                          {formatBangkokDateTime(log.createdAt)}
                        </span>
                      </div>

                      <p className="text-xs text-foreground">{formatAuditDetail(log.detail)}</p>
                      <p className="text-[11px] text-muted-foreground">
                        ผู้ดำเนินการ: {log.actorEmail}
                      </p>
                    </CardContent>
                  </Card>
                ))}
              </div>
            )}
          </section>
        )}
      </main>

      {/* Reject / Suspend Reason Dialog */}
      <Dialog
        open={Boolean(reasonDialog)}
        onOpenChange={(open) => {
          if (!open && !busyStoreId) {
            setReasonDialog(null);
            setDialogError(null);
          }
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              {reasonDialog?.kind === "reject"
                ? "ปฏิเสธคำขอเปิดร้าน & คืนลิงก์"
                : "ระงับการใช้งานร้านค้าชั่วคราว"}
            </DialogTitle>
            <DialogDescription>
              {reasonDialog?.kind === "reject"
                ? `ร้าน "${reasonDialog.store.name}" จะไม่ผ่านการอนุมัติ และลิงก์ร้านเดิม (/r/${reasonDialog.store.slug || "-"}) จะถูกคืนกลับสู่ระบบเพื่อให้ร้านอื่นใช้งานได้`
                : `ร้าน "${reasonDialog?.store.name ?? ""}" จะถูกปิดการแก้ไขข้อมูลบนแดชบอร์ด หน้าสั่งอาหาร QR สำหรับลูกค้า และผู้ช่วย AI ชั่วคราวทันที`}
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleReasonSubmit} className="space-y-4">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <Label htmlFor="admin-action-reason" className="text-xs font-semibold">
                  ระบุเหตุผล (แสดงให้เจ้าของร้านเห็น) <span className="text-destructive">*</span>
                </Label>
                <span className="text-[11px] tabular-nums text-muted-foreground">
                  {reasonText.trim().length}/500
                </span>
              </div>
              <textarea
                id="admin-action-reason"
                required
                rows={4}
                maxLength={500}
                value={reasonText}
                onChange={(e) => setReasonText(e.target.value)}
                placeholder={
                  reasonDialog?.kind === "reject"
                    ? "เช่น ข้อมูลร้านและเบอร์ติดต่อยังไม่ครบถ้วน"
                    : "เช่น ค้างชำระค่าบริการ หรือตรวจพบการใช้งานผิดเงื่อนไข"
                }
                className="w-full rounded-lg border border-input bg-transparent px-3 py-2 text-sm text-foreground outline-none transition-colors placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 dark:bg-input/30"
              />
            </div>

            {dialogError && (
              <p role="alert" className="text-xs text-destructive">
                {dialogError}
              </p>
            )}

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                disabled={Boolean(busyStoreId)}
                onClick={() => {
                  setReasonDialog(null);
                  setDialogError(null);
                }}
                className="min-h-11"
              >
                ยกเลิก
              </Button>
              <Button
                type="submit"
                variant="destructive"
                disabled={Boolean(busyStoreId) || reasonText.trim().length === 0}
                className="min-h-11"
              >
                {busyStoreId ? (
                  <RotateCw className="size-4 animate-spin" aria-hidden="true" />
                ) : null}
                <span>
                  {reasonDialog?.kind === "reject"
                    ? "ยืนยันปฏิเสธ & คืนลิงก์"
                    : "ยืนยันระงับชั่วคราว"}
                </span>
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Plan & Quota Dialog */}
      <Dialog
        open={Boolean(quotaStore)}
        onOpenChange={(open) => {
          if (!open && !busyStoreId) {
            setQuotaStore(null);
            setQuotaError(null);
          }
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>จัดการแพ็กเกจและโควตา</DialogTitle>
            <DialogDescription>
              {quotaStore ? `${quotaStore.name} (/r/${quotaStore.slug || "-"})` : ""}
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleQuotaSubmit} className="space-y-4">
            <div className="space-y-2">
              <Label className="text-xs font-semibold">เลือกแพ็กเกจ (กดเพื่อเติมค่าแนะนำอัตโนมัติ)</Label>
              <div className="grid grid-cols-3 gap-2">
                {PLANS.map((plan) => {
                  const preset = PLAN_QUOTA_PRESETS[plan];
                  const selected = quotaPlan === plan;
                  return (
                    <Button
                      key={plan}
                      type="button"
                      variant={selected ? "default" : "outline"}
                      aria-pressed={selected}
                      onClick={() => handleSelectPlanPreset(plan)}
                      className="min-h-14 flex-col gap-0.5 py-2 text-xs"
                    >
                      <span className="font-bold">{STORE_PLAN_LABELS[plan]}</span>
                      <span className="text-[10px] opacity-80">
                        {preset.maxTables} โต๊ะ · AI {preset.dailyAiLimit}
                      </span>
                    </Button>
                  );
                })}
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="admin-quota-max-tables" className="text-xs font-semibold">
                  จำนวนโต๊ะสูงสุด (1–50)
                </Label>
                <Input
                  id="admin-quota-max-tables"
                  type="number"
                  inputMode="numeric"
                  required
                  min={1}
                  max={50}
                  step={1}
                  value={quotaMaxTables}
                  onChange={(e) => setQuotaMaxTables(e.target.value)}
                  className="h-11 text-sm tabular-nums"
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="admin-quota-ai-limit" className="text-xs font-semibold">
                  โควตา AI รายวัน (0–100,000)
                </Label>
                <Input
                  id="admin-quota-ai-limit"
                  type="number"
                  inputMode="numeric"
                  required
                  min={0}
                  max={100000}
                  step={1}
                  value={quotaDailyAi}
                  onChange={(e) => setQuotaDailyAi(e.target.value)}
                  className="h-11 text-sm tabular-nums"
                />
              </div>
            </div>
            <p className="text-xs text-muted-foreground">
              ใส่ 0 เพื่อปิดผู้ช่วย AI ของร้านนี้
            </p>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <Label htmlFor="admin-quota-sub-end" className="text-xs font-semibold">
                  วันหมดอายุแพ็กเกจ (ตัวเลือก)
                </Label>
                {quotaSubEnd && (
                  <button
                    type="button"
                    onClick={() => setQuotaSubEnd("")}
                    className="text-xs text-destructive hover:underline"
                  >
                    ล้างวันหมดอายุ
                  </button>
                )}
              </div>
              <Input
                id="admin-quota-sub-end"
                type="date"
                value={quotaSubEnd}
                onChange={(e) => setQuotaSubEnd(e.target.value)}
                className="h-11 text-sm"
              />
            </div>

            {quotaError && (
              <p role="alert" className="text-xs text-destructive">
                {quotaError}
              </p>
            )}

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                disabled={Boolean(busyStoreId)}
                onClick={() => {
                  setQuotaStore(null);
                  setQuotaError(null);
                }}
                className="min-h-11"
              >
                ยกเลิก
              </Button>
              <Button type="submit" disabled={Boolean(busyStoreId)} className="min-h-11">
                {busyStoreId ? (
                  <RotateCw className="size-4 animate-spin" aria-hidden="true" />
                ) : null}
                <span>บันทึกโควตา</span>
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
