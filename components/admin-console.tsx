"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  AlertCircle,
  AlertTriangle,
  Armchair,
  Ban,
  Calendar,
  Camera,
  CheckCircle2,
  ClipboardList,
  Clock,
  CreditCard,
  ExternalLink,
  Eye,
  Link2,
  LogOut,
  Mail,
  MapPin,
  Phone,
  Receipt,
  RefreshCw,
  RotateCw,
  Save,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  StickyNote,
  Store,
  Trash2,
  Users,
  UtensilsCrossed,
  X,
  XCircle,
} from "lucide-react";

import { notoSerifThai } from "@/app/fonts/serif-thai";
import { AdminBillingQueue } from "@/components/admin-billing-queue";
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
  address: string | null;
  socialUrl: string | null;
  storefrontPhotoCount?: number;
  hasStorefrontPhoto: boolean;
  hasAdminNotes: boolean;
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
  billPaymentCount: number;
}

export type AdminStore = AdminStoreRow;

export interface AdminStoreDetail {
  store: {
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
    address: string | null;
    socialUrl: string | null;
    storefrontPhotoPaths?: string[];
    storefrontPhotoUrls?: string[];
    storefrontPhotoPath: string | null;
    storefrontPhotoUrl: string | null;
    storefrontPhotoCount?: number;
    hasStorefrontPhoto: boolean;
    adminNotes: string | null;
    statusReason: string | null;
    reviewedBy: string | null;
    reviewedAt: string | null;
    subscriptionEndsAt: string | null;
    createdAt: string;
    updatedAt: string;
    ownerEmail: string | null;
    hasPromptPay: boolean;
    maskedPromptPay: string | null;
  };
  counts: {
    tableCount: number;
    menuCount: number;
    orderCount: number;
    billPaymentCount: number;
  };
  staff: Array<{
    id: string;
    name: string;
    email: string;
    role: string;
    accepted: boolean;
    createdAt: string;
  }>;
  sampleMenuItems: Array<{
    id: string;
    name: string;
    price: string | number;
    imageUrl: string | null;
    isAvailable: boolean;
    createdAt: string;
  }>;
  recentAuditLogs: Array<{
    id: string;
    actorUserId: string;
    actorEmail: string;
    action: string;
    targetStoreId: string | null;
    detail: string | null;
    createdAt: string;
  }>;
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
  initialPendingBillingCount?: number;
}

type StatusFilter = "all" | StoreStatus;
type ActiveTab = "stores" | "billing" | "audit";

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
  "admin.update_notes": "บันทึกโน้ตแอดมิน",
  "admin.delete_store": "ลบร้านค้าถาวร",
  "admin.billing_approve": "อนุมัติคำขอต่ออายุ/อัปเกรด",
  "admin.billing_reject": "ปฏิเสธคำขอต่ออายุ/อัปเกรด",
};

const STAFF_ROLE_LABELS: Record<string, string> = {
  owner: "เจ้าของร้าน",
  cashier: "แคชเชียร์",
  kitchen: "ครัว",
};

const PLANS: StorePlan[] = ["free", "starter", "pro"];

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

function extractDeletedStoreSummary(raw: string | null): { name: string | null; slug: string | null } {
  if (!raw) return { name: null, slug: null };
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return { name: null, slug: null };
    return {
      name: typeof parsed.name === "string" && parsed.name.trim() ? parsed.name.trim() : null,
      slug: typeof parsed.slug === "string" && parsed.slug.trim() ? parsed.slug.trim() : null,
    };
  } catch {
    return { name: null, slug: null };
  }
}

function storeRowFromDetail(detail: AdminStoreDetail): AdminStoreRow {
  return {
    id: detail.store.id,
    name: detail.store.name,
    slug: detail.store.slug,
    logoUrl: detail.store.logoUrl,
    openingTime: detail.store.openingTime,
    closingTime: detail.store.closingTime,
    currency: detail.store.currency,
    status: detail.store.status,
    plan: detail.store.plan,
    maxTables: detail.store.maxTables,
    dailyAiLimit: detail.store.dailyAiLimit,
    contactPhone: detail.store.contactPhone,
    address: detail.store.address,
    socialUrl: detail.store.socialUrl,
    storefrontPhotoCount:
      detail.store.storefrontPhotoCount ??
      detail.store.storefrontPhotoPaths?.length ??
      (detail.store.hasStorefrontPhoto ? 1 : 0),
    hasStorefrontPhoto: detail.store.hasStorefrontPhoto,
    hasAdminNotes: Boolean(detail.store.adminNotes?.trim()),
    statusReason: detail.store.statusReason,
    reviewedBy: detail.store.reviewedBy,
    reviewedAt: detail.store.reviewedAt,
    subscriptionEndsAt: detail.store.subscriptionEndsAt,
    createdAt: detail.store.createdAt,
    updatedAt: detail.store.updatedAt,
    ownerEmail: detail.store.ownerEmail,
    tableCount: detail.counts.tableCount,
    menuCount: detail.counts.menuCount,
    orderCount: detail.counts.orderCount,
    billPaymentCount: detail.counts.billPaymentCount,
  };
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

    if (typeof parsed.deletedStoreId === "string") {
      if (typeof parsed.name === "string" && parsed.name.trim()) {
        const slugText = typeof parsed.slug === "string" && parsed.slug ? ` (/r/${parsed.slug})` : "";
        parts.push(`ร้าน: ${parsed.name.trim()}${slugText}`);
      }
      if (typeof parsed.orderCount === "number" || typeof parsed.billPaymentCount === "number") {
        const oCount = typeof parsed.orderCount === "number" ? parsed.orderCount : 0;
        const bCount = typeof parsed.billPaymentCount === "number" ? parsed.billPaymentCount : 0;
        parts.push(`ออเดอร์ ${oCount.toLocaleString("th-TH")} · บิลชำระ ${bCount.toLocaleString("th-TH")}`);
      }
    }
    if (typeof parsed.previousStatus === "string" && typeof parsed.nextStatus === "string") {
      const prevLabel = STORE_STATUS_LABELS[parsed.previousStatus as StoreStatus] ?? parsed.previousStatus;
      const nextLabel = STORE_STATUS_LABELS[parsed.nextStatus as StoreStatus] ?? parsed.nextStatus;
      parts.push(`สถานะ: ${prevLabel} → ${nextLabel}`);
    }
    if (typeof parsed.hasNotes === "boolean") {
      if (parsed.hasNotes) {
        const len = typeof parsed.length === "number" ? parsed.length : 0;
        parts.push(`บันทึกโน้ต (${len.toLocaleString("th-TH")} ตัวอักษร)`);
      } else {
        parts.push("ล้างโน้ตแอดมิน");
      }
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
    } else if (typeof parsed.nextPlan === "string" || typeof parsed.requestedPlan === "string") {
      const targetPlan = String(parsed.nextPlan ?? parsed.requestedPlan);
      const planLabel = STORE_PLAN_LABELS[targetPlan as StorePlan] ?? targetPlan;
      const prevPlan =
        typeof parsed.previousPlan === "string"
          ? STORE_PLAN_LABELS[parsed.previousPlan as StorePlan] ?? parsed.previousPlan
          : null;
      parts.push(prevPlan && prevPlan !== planLabel ? `แพ็กเกจ: ${prevPlan} → ${planLabel}` : `แพ็กเกจ: ${planLabel}`);
    }
    if (typeof parsed.months === "number") {
      parts.push(`ระยะเวลา ${parsed.months} เดือน`);
    }
    if (typeof parsed.amountCents === "number") {
      const baht = (parsed.amountCents / 100).toLocaleString("th-TH", {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      });
      parts.push(`ยอดชำระ ฿${baht}`);
    }
    if (typeof parsed.maxTables === "number") {
      parts.push(`โต๊ะสูงสุด ${parsed.maxTables}`);
    }
    if (typeof parsed.dailyAiLimit === "number") {
      parts.push(`AI ${parsed.dailyAiLimit.toLocaleString("th-TH")}/วัน`);
    }
    if (typeof parsed.appliedEndsAt === "string") {
      parts.push(`หมดอายุใหม่: ${formatBangkokDate(parsed.appliedEndsAt)}`);
    } else if (parsed.subscriptionEndsAt !== undefined) {
      parts.push(
        parsed.subscriptionEndsAt
          ? `หมดอายุ: ${formatBangkokDate(String(parsed.subscriptionEndsAt))}`
          : "ล้างวันหมดอายุแพ็กเกจ"
      );
    }
    if (typeof parsed.reviewNote === "string" && parsed.reviewNote.trim()) {
      parts.push(`หมายเหตุ: ${parsed.reviewNote.trim()}`);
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
  initialPendingBillingCount = 0,
}: AdminConsoleProps) {
  const [activeTab, setActiveTab] = useState<ActiveTab>("stores");
  const [pendingBillingCount, setPendingBillingCount] = useState(initialPendingBillingCount);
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

  // Inspector dialog state
  const [inspectorStore, setInspectorStore] = useState<AdminStoreRow | null>(null);
  const [inspectorDetail, setInspectorDetail] = useState<AdminStoreDetail | null>(null);
  const [inspectorLoading, setInspectorLoading] = useState(false);
  const [inspectorError, setInspectorError] = useState<string | null>(null);
  const [inspectorRefreshTick, setInspectorRefreshTick] = useState(0);
  const [notesDraft, setNotesDraft] = useState("");
  const [notesSaving, setNotesSaving] = useState(false);
  const [notesFeedback, setNotesFeedback] = useState<{ kind: "success" | "error"; message: string } | null>(null);

  // 2-Layer Safe Hard-Delete dialog state
  const [deleteStore, setDeleteStore] = useState<AdminStoreRow | null>(null);
  const [deleteReason, setDeleteReason] = useState("");
  const [deleteConfirmSlug, setDeleteConfirmSlug] = useState("");
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const skipInitialStoreFetchRef = useRef(Boolean(initialStores));
  const storeFetchSeqRef = useRef(0);
  const auditFetchSeqRef = useRef(0);
  const inspectorFetchSeqRef = useRef(0);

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

  // Fetch store inspector details when Inspector dialog is open
  const inspectorStoreId = inspectorStore?.id ?? null;
  useEffect(() => {
    if (!inspectorStoreId) return;
    const seq = ++inspectorFetchSeqRef.current;
    let cancelled = false;

    const loadDetail = async () => {
      setInspectorLoading(true);
      setInspectorError(null);
      try {
        const res = await fetch(`/api/admin/stores/${encodeURIComponent(inspectorStoreId)}`, {
          cache: "no-store",
        });
        const json = await res.json();
        if (cancelled || seq !== inspectorFetchSeqRef.current) return;
        if (!res.ok || !json.success || !json.data) {
          throw new Error(json.error || "ไม่สามารถโหลดรายละเอียดร้านค้าได้");
        }
        const detail = json.data as AdminStoreDetail;
        setInspectorDetail(detail);
        setNotesDraft(detail.store.adminNotes ?? "");
      } catch (err) {
        if (cancelled || seq !== inspectorFetchSeqRef.current) return;
        setInspectorError(err instanceof Error ? err.message : "ไม่สามารถโหลดรายละเอียดร้านค้าได้");
      } finally {
        if (!cancelled && seq === inspectorFetchSeqRef.current) {
          setInspectorLoading(false);
        }
      }
    };

    void loadDetail();
    return () => {
      cancelled = true;
    };
  }, [inspectorStoreId, inspectorRefreshTick]);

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
    const ok = await runStorePatch(store.id, { action }, label);
    if (ok && inspectorStore?.id === store.id) {
      setInspectorRefreshTick((n) => n + 1);
    }
  };

  const openInspector = (store: AdminStoreRow) => {
    setInspectorStore(store);
    setInspectorDetail(null);
    setInspectorError(null);
    setNotesDraft("");
    setNotesFeedback(null);
  };

  const closeInspector = () => {
    setInspectorStore(null);
    setInspectorDetail(null);
    setInspectorError(null);
    setNotesFeedback(null);
  };

  const handleSaveNotes = async () => {
    if (!inspectorDetail || notesSaving) return;
    if (notesDraft.trim().length > 2000) {
      setNotesFeedback({ kind: "error", message: "บันทึกผู้ดูแลต้องยาวไม่เกิน 2,000 ตัวอักษร" });
      return;
    }
    setNotesSaving(true);
    setNotesFeedback(null);
    try {
      const res = await fetch(`/api/admin/stores/${encodeURIComponent(inspectorDetail.store.id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "update_notes", notes: notesDraft }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        setNotesFeedback({ kind: "error", message: json.error || "ไม่สามารถบันทึกโน้ตได้" });
        return;
      }
      const savedNotes = typeof json.data?.adminNotes === "string" ? json.data.adminNotes : null;
      setNotesDraft(savedNotes ?? "");
      setInspectorDetail((prev) =>
        prev
          ? {
              ...prev,
              store: {
                ...prev.store,
                adminNotes: savedNotes,
              },
            }
          : prev
      );
      setNotesFeedback({
        kind: "success",
        message: savedNotes ? "บันทึกโน้ตภายในแอดมินเรียบร้อยแล้ว" : "ล้างโน้ตภายในแอดมินเรียบร้อยแล้ว",
      });
      setStoresRefreshTick((n) => n + 1);
      setAuditLoaded(false);
      setInspectorRefreshTick((n) => n + 1);
    } catch {
      setNotesFeedback({ kind: "error", message: "ไม่สามารถเชื่อมต่อเซิร์ฟเวอร์ได้ กรุณาลองใหม่" });
    } finally {
      setNotesSaving(false);
    }
  };

  const openDeleteDialog = (store: AdminStoreRow) => {
    setDeleteStore(store);
    setDeleteReason("");
    setDeleteConfirmSlug("");
    setDeleteError(null);
  };

  const handleDeleteSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!deleteStore || busyStoreId) return;
    const billCount = deleteStore.billPaymentCount ?? 0;
    if ((deleteStore.orderCount > 0 || billCount > 0) && deleteStore.status !== "suspended") {
      setDeleteError("ร้านนี้มีประวัติออเดอร์/การรับเงินแล้ว กรุณากด “ระงับชั่วคราว” ก่อนจึงจะลบถาวรได้");
      return;
    }
    const trimmedReason = deleteReason.trim();
    if (!trimmedReason || trimmedReason.length > 500) {
      setDeleteError("กรุณาระบุเหตุผลในการลบถาวร 1–500 ตัวอักษร");
      return;
    }
    if (!deleteStore.slug || deleteConfirmSlug !== deleteStore.slug) {
      setDeleteError("กรุณาพิมพ์ลิงก์ร้าน (slug) ให้ตรงทุกตัวอักษรเพื่อยืนยัน");
      return;
    }

    setBusyStoreId(deleteStore.id);
    setDeleteError(null);
    setActionError(null);
    setActionNotice(null);
    try {
      const res = await fetch(`/api/admin/stores/${encodeURIComponent(deleteStore.id)}`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          reason: trimmedReason,
          confirmSlug: deleteConfirmSlug,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        const msg = json.error || "ไม่สามารถลบร้านค้าได้ กรุณาลองใหม่";
        setDeleteError(msg);
        return;
      }
      const removedCount = typeof json.data?.storageRemovedCount === "number" ? json.data.storageRemovedCount : 0;
      const cleanupFailed = Boolean(json.data?.storageCleanupFailed);
      setActionNotice(
        `ลบร้าน "${deleteStore.name}" (/r/${deleteStore.slug}) ถาวรเรียบร้อยแล้ว (ลบไฟล์รูปภาพใน Storage ${removedCount} ไฟล์)`
      );
      if (cleanupFailed) {
        setActionError(
          `คำเตือน: ลบร้าน "${deleteStore.name}" ออกจากฐานข้อมูลแล้ว แต่ลบไฟล์รูปภาพบางส่วนใน Storage ไม่สำเร็จ กรุณาตรวจสอบภายหลัง`
        );
      }
      const deletedId = deleteStore.id;
      setDeleteStore(null);
      setDeleteReason("");
      setDeleteConfirmSlug("");
      if (inspectorStore?.id === deletedId) {
        closeInspector();
      }
      setStoresRefreshTick((n) => n + 1);
      setAuditLoaded(false);
      setAuditRefreshTick((n) => n + 1);
    } catch {
      setDeleteError("ไม่สามารถเชื่อมต่อเซิร์ฟเวอร์ได้ กรุณาลองใหม่อีกครั้ง");
    } finally {
      setBusyStoreId(null);
    }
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
    <div className={`paper-soft ${notoSerifThai.variable} min-h-dvh bg-background text-foreground font-sans`}>
      {/* Sticky Top Bar */}
      <header className="sticky top-0 z-30 border-b border-border bg-background/95 pt-[env(safe-area-inset-top)] backdrop-blur-md">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-2 px-4 py-3 sm:gap-3 sm:px-6 lg:px-8">
          <div className="flex min-w-0 items-center gap-2.5 sm:gap-3">
            <div className="flex size-8 shrink-0 items-center justify-center rounded-xl bg-primary text-primary-foreground shadow-2xs sm:size-10">
              <ShieldCheck className="size-4 sm:size-5" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-bold tracking-tight text-foreground">ScanSip Admin</span>
                <Badge variant="secondary" className="hidden text-[11px] sm:inline-flex">
                  {ROLE_LABELS[adminRole]}
                </Badge>
              </div>
              {adminEmail && (
                <p className="hidden truncate text-xs text-muted-foreground sm:block">{adminEmail}</p>
              )}
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
            {ownStoreHome && (
              <Button
                variant="outline"
                render={<Link href={ownStoreHome} />}
                aria-label="ไปหน้าร้านของฉัน"
                title="ไปหน้าร้านของฉัน"
                className="size-11 px-0 text-xs sm:w-auto sm:min-h-11 sm:px-3 sm:text-sm"
              >
                <Store className="size-4" aria-hidden="true" />
                <span className="sr-only sm:not-sr-only">ไปหน้าร้านของฉัน</span>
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
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="font-display text-2xl font-bold tracking-tight text-foreground sm:text-3xl">
              คอนโซลผู้ดูแลระบบแพลตฟอร์ม
            </h1>
            <Badge variant="secondary" className="text-[11px] sm:hidden">
              {ROLE_LABELS[adminRole]}
            </Badge>
          </div>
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
            <div className="flex min-w-0 flex-1 items-center gap-2">
              <CheckCircle2 className="size-4 shrink-0" aria-hidden="true" />
              <span className="min-w-0 break-words">{actionNotice}</span>
            </div>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              onClick={() => setActionNotice(null)}
              aria-label="ปิดการแจ้งเตือน"
              className="size-9 shrink-0 text-current"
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
            <div className="flex min-w-0 flex-1 items-center gap-2">
              <AlertCircle className="size-4 shrink-0" aria-hidden="true" />
              <span className="min-w-0 break-words">{actionError}</span>
            </div>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              onClick={() => setActionError(null)}
              aria-label="ปิดข้อความแจ้งข้อผิดพลาด"
              className="size-9 shrink-0 text-current"
            >
              <X className="size-4" aria-hidden="true" />
            </Button>
          </div>
        )}

        {/* KPI Summary Strip */}
        <section aria-label="สรุปสถานะร้านค้าบนแพลตฟอร์ม" className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-5">
          <Card size="sm" className={counts.pending_review > 0 ? "ring-amber-400/70 dark:ring-amber-700/70" : undefined}>
            <CardHeader className="pb-1">
              <CardDescription className="flex items-center gap-1.5 text-xs">
                <Clock className="size-3.5 shrink-0 text-amber-800 dark:text-amber-300" aria-hidden="true" />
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
                <CheckCircle2 className="size-3.5 shrink-0 text-emerald-800 dark:text-emerald-300" aria-hidden="true" />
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
                <Ban className="size-3.5 shrink-0 text-destructive" aria-hidden="true" />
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
                <XCircle className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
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
                <Store className="size-3.5 shrink-0 text-foreground" aria-hidden="true" />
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
          className="flex flex-nowrap items-center gap-2 overflow-x-auto scrollbar-none overscroll-x-contain border-b border-border pb-3 sm:flex-wrap sm:overflow-visible"
        >
          <Button
            type="button"
            role="tab"
            id="tab-stores"
            aria-selected={activeTab === "stores"}
            aria-controls="panel-stores"
            variant={activeTab === "stores" ? "default" : "outline"}
            onClick={() => setActiveTab("stores")}
            className="min-h-11 shrink-0 px-3 text-xs sm:px-4 sm:text-sm"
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
            id="tab-billing"
            aria-selected={activeTab === "billing"}
            aria-controls="panel-billing"
            variant={activeTab === "billing" ? "default" : "outline"}
            onClick={() => setActiveTab("billing")}
            className="min-h-11 shrink-0 px-3 text-xs sm:px-4 sm:text-sm"
          >
            <CreditCard className="size-4" aria-hidden="true" />
            <span>คำขอต่ออายุ / สลิป</span>
            <Badge
              variant={activeTab === "billing" ? "secondary" : "outline"}
              className={
                pendingBillingCount > 0 && activeTab !== "billing"
                  ? "ml-1 tabular-nums border-amber-400 bg-amber-50 text-amber-900 dark:border-amber-700 dark:bg-amber-950/60 dark:text-amber-200"
                  : "ml-1 tabular-nums"
              }
            >
              {pendingBillingCount}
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
            className="min-h-11 shrink-0 px-3 text-xs sm:px-4 sm:text-sm"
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

              <div className="flex items-center gap-2 lg:shrink-0">
                <div className="relative min-w-0 flex-1 lg:flex-none lg:w-72">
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
                    className="h-11 pl-9 pr-11 text-base md:text-sm [&::-webkit-search-cancel-button]:hidden"
                  />
                  {searchInput && (
                    <button
                      type="button"
                      onClick={() => setSearchInput("")}
                      aria-label="ล้างคำค้นหา"
                      className="absolute right-0 top-1/2 flex size-11 -translate-y-1/2 items-center justify-center rounded-md text-muted-foreground hover:text-foreground"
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
                      <Skeleton className="h-4 w-full max-w-72" />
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
                              {(() => {
                                const photoCount =
                                  store.storefrontPhotoCount ?? (store.hasStorefrontPhoto ? 1 : 0);
                                return photoCount > 0 ? (
                                  <Badge
                                    variant="outline"
                                    className="border-sky-300 bg-sky-50 text-sky-900 dark:border-sky-700 dark:bg-sky-950/50 dark:text-sky-200"
                                  >
                                    <Camera className="size-3" aria-hidden="true" />
                                    <span>มีรูปหน้าร้าน ({photoCount} รูป)</span>
                                  </Badge>
                                ) : null;
                              })()}
                              {safeHttpsUrl(store.socialUrl) && (
                                <Badge
                                  variant="outline"
                                  className="border-violet-300 bg-violet-50 text-violet-900 dark:border-violet-700 dark:bg-violet-950/50 dark:text-violet-200"
                                >
                                  <Link2 className="size-3" aria-hidden="true" />
                                  <span>มีลิงก์เพจ/แผนที่</span>
                                </Badge>
                              )}
                              {store.hasAdminNotes && (
                                <Badge
                                  variant="outline"
                                  className="border-amber-300 bg-amber-50/70 text-amber-900 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-200"
                                >
                                  <StickyNote className="size-3" aria-hidden="true" />
                                  <span>มีโน้ตแอดมิน</span>
                                </Badge>
                              )}
                            </div>
                            <p className="break-all font-mono text-xs text-muted-foreground">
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
                          <div className="flex items-start gap-1.5 min-w-0">
                            <Mail className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
                            <span className="min-w-0 break-all">
                              เจ้าของร้าน:{" "}
                              <strong className="font-medium text-foreground">
                                {store.ownerEmail || "ไม่ระบุอีเมล"}
                              </strong>
                            </span>
                          </div>
                          <div className="flex items-start gap-1.5 min-w-0">
                            <Phone className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
                            <span className="min-w-0 break-words">
                              ติดต่อ:{" "}
                              <strong className="font-medium text-foreground">
                                {store.contactPhone || "ยังไม่ระบุ"}
                              </strong>
                            </span>
                          </div>
                          {store.address && (
                            <div className="flex items-start gap-1.5 min-w-0">
                              <MapPin className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
                              <span className="min-w-0 break-words">
                                ที่อยู่:{" "}
                                <strong className="font-medium text-foreground">
                                  {store.address}
                                </strong>
                              </span>
                            </div>
                          )}
                          {store.subscriptionEndsAt && (
                            <div className="flex items-start gap-1.5 min-w-0">
                              <Calendar className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
                              <span className="min-w-0 break-words">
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
                            <CreditCard className="size-3.5 text-muted-foreground" aria-hidden="true" />
                            {store.billPaymentCount ?? 0} บิลชำระ
                          </span>
                          <span className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-muted/40 px-2.5 py-1.5 tabular-nums text-foreground">
                            <Sparkles className="size-3.5 text-muted-foreground" aria-hidden="true" />
                            AI {store.dailyAiLimit.toLocaleString("th-TH")}/วัน
                            {store.dailyAiLimit === 0 ? " (ปิดใช้งาน)" : ""}
                          </span>
                        </div>

                        {/* Status Reason */}
                        {store.statusReason && (
                          <div className="break-words rounded-lg border border-destructive/25 bg-destructive/5 px-3 py-2 text-xs text-destructive">
                            <span className="font-semibold">เหตุผลสถานะล่าสุด: </span>
                            <span>{store.statusReason}</span>
                          </div>
                        )}

                        {/* Actions */}
                        <div className="grid grid-cols-2 gap-2 border-t border-border pt-3 sm:flex sm:flex-wrap sm:items-center">
                          <Button
                            type="button"
                            variant="outline"
                            disabled={isBusy}
                            onClick={() => openInspector(store)}
                            className="h-auto min-h-11 whitespace-normal px-2.5 py-2 text-center text-xs sm:px-4 sm:text-sm"
                          >
                            <Eye className="size-4 shrink-0" aria-hidden="true" />
                            <span>ตรวจสอบรายละเอียด</span>
                          </Button>

                          {store.status === "pending_review" && (
                            <>
                              <Button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleQuickAction(store, "approve")}
                                className="h-auto min-h-11 whitespace-normal px-2.5 py-2 text-center text-xs sm:px-4 sm:text-sm"
                              >
                                {isBusy ? (
                                  <RotateCw className="size-4 shrink-0 animate-spin" aria-hidden="true" />
                                ) : (
                                  <CheckCircle2 className="size-4 shrink-0" aria-hidden="true" />
                                )}
                                <span>อนุมัติเปิดร้าน</span>
                              </Button>

                              <Button
                                type="button"
                                variant="destructive"
                                disabled={isBusy}
                                onClick={() => openReasonDialog("reject", store)}
                                className="h-auto min-h-11 whitespace-normal px-2.5 py-2 text-center text-xs sm:px-4 sm:text-sm"
                              >
                                <XCircle className="size-4 shrink-0" aria-hidden="true" />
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
                              className="h-auto min-h-11 whitespace-normal px-2.5 py-2 text-center text-xs sm:px-4 sm:text-sm"
                            >
                              <Ban className="size-4 shrink-0" aria-hidden="true" />
                              <span>ระงับชั่วคราว</span>
                            </Button>
                          )}

                          {(store.status === "suspended" || store.status === "rejected") && (
                            <Button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleQuickAction(store, "reactivate")}
                              className="h-auto min-h-11 whitespace-normal px-2.5 py-2 text-center text-xs sm:px-4 sm:text-sm"
                            >
                              {isBusy ? (
                                <RotateCw className="size-4 shrink-0 animate-spin" aria-hidden="true" />
                              ) : (
                                <RefreshCw className="size-4 shrink-0" aria-hidden="true" />
                              )}
                              <span>เปิดใช้งานอีกครั้ง</span>
                            </Button>
                          )}

                          <Button
                            type="button"
                            variant="outline"
                            disabled={isBusy}
                            onClick={() => openQuotaDialog(store)}
                            className="h-auto min-h-11 whitespace-normal px-2.5 py-2 text-center text-xs sm:px-4 sm:text-sm"
                          >
                            <SlidersHorizontal className="size-4 shrink-0" aria-hidden="true" />
                            <span>แพ็กเกจ / โควตา</span>
                          </Button>

                          <Button
                            type="button"
                            variant="outline"
                            disabled={isBusy}
                            onClick={() => openDeleteDialog(store)}
                            className="h-auto min-h-11 whitespace-normal border-destructive/40 px-2.5 py-2 text-center text-xs text-destructive hover:bg-destructive/10 hover:text-destructive sm:px-4 sm:text-sm"
                          >
                            <Trash2 className="size-4 shrink-0" aria-hidden="true" />
                            <span>ลบร้านถาวร</span>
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

        {/* Tab 2: Billing Slip Queue */}
        {activeTab === "billing" && (
          <section id="panel-billing" role="tabpanel" aria-labelledby="tab-billing">
            <AdminBillingQueue
              onCountsChange={(nextCounts) => setPendingBillingCount(nextCounts.pending)}
              onActionComplete={(message) => {
                setActionError(null);
                setActionNotice(message);
                setStoresRefreshTick((n) => n + 1);
                setAuditLoaded(false);
                setAuditRefreshTick((n) => n + 1);
              }}
              onError={(message) => setActionError(message)}
            />
          </section>
        )}

        {/* Tab 3: Audit Logs */}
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
                      <Skeleton className="h-3.5 w-full max-w-80" />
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
                {auditLogs.map((log) => {
                  const deletedMeta =
                    !log.targetStoreName && log.action === "admin.delete_store"
                      ? extractDeletedStoreSummary(log.detail)
                      : { name: null, slug: null };
                  const displayStoreName =
                    log.targetStoreName ||
                    (deletedMeta.name ? `${deletedMeta.name} (ถูกลบแล้ว)` : "ร้านค้าที่ถูกลบ");
                  const displayStoreSlug = log.targetStoreSlug || deletedMeta.slug;
                  return (
                    <Card key={log.id} size="sm">
                      <CardContent className="space-y-1.5 py-3">
                        <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
                          <div className="flex flex-wrap items-center gap-2">
                            <Badge variant="secondary">
                              {AUDIT_ACTION_LABELS[log.action] ?? log.action}
                            </Badge>
                            <span className="break-words text-sm font-semibold text-foreground">
                              {displayStoreName}
                            </span>
                            {displayStoreSlug && (
                              <span className="break-all font-mono text-xs text-muted-foreground">
                                /r/{displayStoreSlug}
                              </span>
                            )}
                          </div>
                          <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
                            {formatBangkokDateTime(log.createdAt)}
                          </span>
                        </div>

                        <p className="break-words text-xs text-foreground">{formatAuditDetail(log.detail)}</p>
                        <p className="break-all text-[11px] text-muted-foreground">
                          ผู้ดำเนินการ: {log.actorEmail}
                        </p>
                      </CardContent>
                    </Card>
                  );
                })}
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
        <DialogContent showCloseButton={!busyStoreId} className="sm:max-w-md">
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
                <span className="shrink-0 text-[11px] tabular-nums text-muted-foreground">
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
                className="w-full rounded-lg border border-input bg-transparent px-3 py-2 text-base md:text-sm text-foreground outline-none transition-colors placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 dark:bg-input/30"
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
        <DialogContent showCloseButton={!busyStoreId} className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>จัดการแพ็กเกจและโควตา</DialogTitle>
            <DialogDescription className="break-all">
              {quotaStore ? `${quotaStore.name} (/r/${quotaStore.slug || "-"})` : ""}
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleQuotaSubmit} className="space-y-4">
            <div className="space-y-2">
              <Label className="text-xs font-semibold">เลือกแพ็กเกจ (กดเพื่อเติมค่าแนะนำอัตโนมัติ)</Label>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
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
                      className="h-auto min-h-14 min-w-0 flex-col gap-0.5 whitespace-normal py-2 text-center text-xs leading-tight"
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
                  className="h-11 text-base md:text-sm tabular-nums"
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
                  className="h-11 text-base md:text-sm tabular-nums"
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
                    className="inline-flex min-h-11 shrink-0 items-center px-1 text-xs text-destructive hover:underline sm:min-h-0"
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
                className="h-11 text-base md:text-sm"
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

      {/* Store Inspector Dialog */}
      <Dialog
        open={Boolean(inspectorStore)}
        onOpenChange={(open) => {
          if (!open && !notesSaving && !busyStoreId) {
            closeInspector();
          }
        }}
      >
        <DialogContent showCloseButton={!notesSaving && !busyStoreId} className="flex flex-col overflow-hidden sm:max-w-3xl">
          <DialogHeader className="shrink-0">
            <DialogTitle className="flex flex-wrap items-center gap-2">
              <span>{inspectorDetail?.store.name ?? inspectorStore?.name ?? "รายละเอียดร้านค้า"}</span>
              {(inspectorDetail?.store.status ?? inspectorStore?.status) && (
                <Badge
                  variant="outline"
                  className={statusBadgeClass((inspectorDetail?.store.status ?? inspectorStore?.status)!)}
                >
                  {STORE_STATUS_LABELS[(inspectorDetail?.store.status ?? inspectorStore?.status)!]}
                </Badge>
              )}
            </DialogTitle>
            <DialogDescription className="break-all font-mono text-xs">
              /r/{inspectorDetail?.store.slug ?? inspectorStore?.slug ?? "-"}
            </DialogDescription>
          </DialogHeader>

          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain pr-1">
          {inspectorLoading && !inspectorDetail ? (
            <div role="status" className="space-y-4 py-2">
              <span className="sr-only">กำลังโหลดรายละเอียดร้านค้า</span>
              <Skeleton className="h-44 w-full rounded-xl" />
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <Skeleton className="h-10 w-full" />
                <Skeleton className="h-10 w-full" />
                <Skeleton className="h-10 w-full" />
                <Skeleton className="h-10 w-full" />
              </div>
              <Skeleton className="h-24 w-full rounded-xl" />
            </div>
          ) : inspectorError && !inspectorDetail ? (
            <div
              role="alert"
              className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-destructive/30 bg-destructive/10 p-4 text-sm text-destructive"
            >
              <span className="flex items-center gap-2">
                <AlertCircle className="size-4 shrink-0" aria-hidden="true" />
                {inspectorError}
              </span>
              <Button
                type="button"
                variant="outline"
                onClick={() => setInspectorRefreshTick((n) => n + 1)}
                className="min-h-11"
              >
                ลองใหม่อีกครั้ง
              </Button>
            </div>
          ) : inspectorDetail ? (
            (() => {
              const dStore = inspectorDetail.store;
              const dCounts = inspectorDetail.counts;
              const rawPhotoUrls =
                Array.isArray(dStore.storefrontPhotoUrls) && dStore.storefrontPhotoUrls.length > 0
                  ? dStore.storefrontPhotoUrls
                  : dStore.storefrontPhotoUrl
                    ? [dStore.storefrontPhotoUrl]
                    : [];
              const safePhotoUrls = rawPhotoUrls
                .map((url) => safeHttpsUrl(url))
                .filter((url): url is string => Boolean(url));
              const totalPhotoCount =
                dStore.storefrontPhotoCount ??
                dStore.storefrontPhotoPaths?.length ??
                (safePhotoUrls.length > 0 ? safePhotoUrls.length : dStore.hasStorefrontPhoto ? 1 : 0);
              const safeSocialUrl = safeHttpsUrl(dStore.socialUrl);
              const detailRow = storeRowFromDetail(inspectorDetail);
              const isInspectorBusy = busyStoreId === dStore.id;
              return (
                <div className="space-y-4 sm:space-y-5">
                  {inspectorError && (
                    <div
                      role="alert"
                      className="flex items-center justify-between gap-2 rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive"
                    >
                      <span>{inspectorError}</span>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => setInspectorRefreshTick((n) => n + 1)}
                      >
                        รีเฟรช
                      </Button>
                    </div>
                  )}

                  {/* Section 1: Store Verification Details */}
                  <section className="space-y-3 rounded-xl border border-border bg-muted/20 p-3 sm:p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="text-sm font-bold text-foreground">
                        1. ข้อมูลยืนยันตัวตนร้าน
                      </h3>
                      <span className="text-[11px] text-muted-foreground">
                        สมัครเมื่อ {formatBangkokDateTime(dStore.createdAt)}
                      </span>
                    </div>

                    {/* Storefront Photos Gallery */}
                    <div className="space-y-2">
                      {safePhotoUrls.length > 0 ? (
                        <div className="space-y-2">
                          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                            <span>
                              รูปหน้าร้านจริง ({safePhotoUrls.length} รูป · ลิงก์ส่วนตัวอายุ 5 นาที)
                            </span>
                          </div>
                          <div
                            className={`grid gap-3 ${
                              safePhotoUrls.length === 1 ? "grid-cols-1" : "grid-cols-2"
                            }`}
                          >
                            {safePhotoUrls.map((photoUrl, idx) => (
                              <div
                                key={`${photoUrl}-${idx}`}
                                className="overflow-hidden rounded-lg border border-border bg-background"
                              >
                                <div className="relative bg-muted/30">
                                  {/* eslint-disable-next-line @next/next/no-img-element */}
                                  <img
                                    src={photoUrl}
                                    alt={`รูปหน้าร้านจริงของ ${dStore.name} รูปที่ ${idx + 1}`}
                                    loading="lazy"
                                    className={
                                      safePhotoUrls.length === 1
                                        ? "max-h-64 w-full object-cover"
                                        : "h-32 w-full object-cover sm:h-44"
                                    }
                                  />
                                  <Badge
                                    variant="secondary"
                                    className="absolute left-2 top-2 bg-background/90 text-[11px] tabular-nums text-foreground shadow-xs"
                                  >
                                    รูปที่ {idx + 1}/{safePhotoUrls.length}
                                  </Badge>
                                </div>
                                <div className="flex items-center justify-end gap-2 px-2.5 py-1 text-xs">
                                  <a
                                    href={photoUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="inline-flex min-h-11 items-center gap-1 font-medium text-primary underline underline-offset-4 hover:opacity-80"
                                  >
                                    <ExternalLink className="size-3.5 shrink-0" aria-hidden="true" />
                                    <span>เปิดรูปเต็ม</span>
                                  </a>
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>
                      ) : totalPhotoCount > 0 ? (
                        <div className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2.5 text-xs text-amber-900 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-200">
                          มีไฟล์รูปหน้าร้านในระบบ ({totalPhotoCount} รูป) แต่ไม่สามารถสร้างลิงก์ชั่วคราวได้ในขณะนี้ กรุณาลองรีเฟรช
                        </div>
                      ) : (
                        <div className="flex items-center gap-2 rounded-lg border border-dashed border-border bg-background px-3 py-3 text-xs text-muted-foreground">
                          <Camera className="size-4 shrink-0" aria-hidden="true" />
                          <Badge variant="outline" className="text-muted-foreground">
                            ยังไม่ได้อัปโหลดรูปหน้าร้าน
                          </Badge>
                        </div>
                      )}
                    </div>

                    {/* Store Details Grid */}
                    <dl className="grid grid-cols-1 gap-2.5 text-xs sm:grid-cols-2">
                      <div className="rounded-lg border border-border bg-background p-2.5">
                        <dt className="text-muted-foreground">ลิงก์เพจร้าน / Google Maps</dt>
                        <dd className="mt-0.5 break-all font-medium text-foreground">
                          {safeSocialUrl ? (
                            <a
                              href={safeSocialUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 text-primary underline underline-offset-4 hover:opacity-80"
                            >
                              <span className="break-all">{safeSocialUrl}</span>
                              <ExternalLink className="size-3.5 shrink-0" aria-hidden="true" />
                            </a>
                          ) : (
                            <span className="text-muted-foreground">ยังไม่ระบุ</span>
                          )}
                        </dd>
                      </div>

                      <div className="rounded-lg border border-border bg-background p-2.5">
                        <dt className="text-muted-foreground">ที่อยู่ร้าน / ย่านที่ตั้ง</dt>
                        <dd className="mt-0.5 break-words font-medium text-foreground">
                          {dStore.address || <span className="text-muted-foreground">ยังไม่ระบุ</span>}
                        </dd>
                      </div>

                      <div className="rounded-lg border border-border bg-background p-2.5">
                        <dt className="text-muted-foreground">เบอร์ติดต่อ / LINE</dt>
                        <dd className="mt-0.5 break-words font-medium text-foreground">
                          {dStore.contactPhone || <span className="text-muted-foreground">ยังไม่ระบุ</span>}
                        </dd>
                      </div>

                      <div className="rounded-lg border border-border bg-background p-2.5">
                        <dt className="text-muted-foreground">อีเมลเจ้าของร้าน</dt>
                        <dd className="mt-0.5 break-all font-medium text-foreground">
                          {dStore.ownerEmail || <span className="text-muted-foreground">ไม่ระบุอีเมล</span>}
                        </dd>
                      </div>

                      <div className="rounded-lg border border-border bg-background p-2.5">
                        <dt className="text-muted-foreground">พร้อมเพย์ (ปกปิดบางส่วน)</dt>
                        <dd className="mt-0.5 font-mono font-medium text-foreground">
                          {dStore.maskedPromptPay || <span className="font-sans text-muted-foreground">ยังไม่ตั้งค่า</span>}
                        </dd>
                      </div>

                      <div className="rounded-lg border border-border bg-background p-2.5">
                        <dt className="text-muted-foreground">เวลาเปิด-ปิด</dt>
                        <dd className="mt-0.5 font-medium text-foreground tabular-nums">
                          {dStore.openingTime || "-"} – {dStore.closingTime || "-"}
                        </dd>
                      </div>
                    </dl>

                    {/* Plan & Quota Summary */}
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <Badge variant="secondary">แพ็กเกจ {STORE_PLAN_LABELS[dStore.plan]}</Badge>
                      <span className="rounded-md border border-border bg-background px-2 py-1 tabular-nums">
                        {dCounts.tableCount} / {dStore.maxTables} โต๊ะ
                      </span>
                      <span className="rounded-md border border-border bg-background px-2 py-1 tabular-nums">
                        {dCounts.menuCount} เมนู
                      </span>
                      <span className="rounded-md border border-border bg-background px-2 py-1 tabular-nums">
                        {dCounts.orderCount} ออเดอร์
                      </span>
                      <span className="rounded-md border border-border bg-background px-2 py-1 tabular-nums">
                        {dCounts.billPaymentCount} บิลชำระ
                      </span>
                      <span className="rounded-md border border-border bg-background px-2 py-1 tabular-nums">
                        AI {dStore.dailyAiLimit.toLocaleString("th-TH")}/วัน
                      </span>
                      {dStore.subscriptionEndsAt && (
                        <span className="rounded-md border border-border bg-background px-2 py-1 tabular-nums">
                          หมดอายุ {formatBangkokDate(dStore.subscriptionEndsAt)}
                        </span>
                      )}
                    </div>

                    {dStore.statusReason && (
                      <div className="break-words rounded-lg border border-destructive/25 bg-destructive/5 px-3 py-2 text-xs text-destructive">
                        <span className="font-semibold">เหตุผลสถานะล่าสุด: </span>
                        <span>{dStore.statusReason}</span>
                      </div>
                    )}

                    {/* Quick Actions inside Inspector */}
                    <div className="flex flex-wrap items-center gap-2 border-t border-border pt-3">
                      {dStore.status === "pending_review" && (
                        <>
                          <Button
                            type="button"
                            disabled={isInspectorBusy}
                            onClick={() => void handleQuickAction(detailRow, "approve")}
                            className="min-h-11 px-3.5 text-xs"
                          >
                            {isInspectorBusy ? (
                              <RotateCw className="size-4 animate-spin" aria-hidden="true" />
                            ) : (
                              <CheckCircle2 className="size-4" aria-hidden="true" />
                            )}
                            <span>อนุมัติเปิดร้าน</span>
                          </Button>
                          <Button
                            type="button"
                            variant="destructive"
                            disabled={isInspectorBusy}
                            onClick={() => {
                              closeInspector();
                              openReasonDialog("reject", detailRow);
                            }}
                            className="min-h-11 px-3.5 text-xs"
                          >
                            <XCircle className="size-4" aria-hidden="true" />
                            <span>ปฏิเสธ &amp; คืนลิงก์</span>
                          </Button>
                        </>
                      )}

                      {dStore.status === "active" && (
                        <Button
                          type="button"
                          variant="destructive"
                          disabled={isInspectorBusy}
                          onClick={() => {
                            closeInspector();
                            openReasonDialog("suspend", detailRow);
                          }}
                          className="min-h-11 px-3.5 text-xs"
                        >
                          <Ban className="size-4" aria-hidden="true" />
                          <span>ระงับชั่วคราว</span>
                        </Button>
                      )}

                      {(dStore.status === "suspended" || dStore.status === "rejected") && (
                        <Button
                          type="button"
                          disabled={isInspectorBusy}
                          onClick={() => void handleQuickAction(detailRow, "reactivate")}
                          className="min-h-11 px-3.5 text-xs"
                        >
                          {isInspectorBusy ? (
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
                        disabled={isInspectorBusy}
                        onClick={() => {
                          closeInspector();
                          openQuotaDialog(detailRow);
                        }}
                        className="min-h-11 px-3.5 text-xs"
                      >
                        <SlidersHorizontal className="size-4" aria-hidden="true" />
                        <span>แพ็กเกจ / โควตา</span>
                      </Button>

                      <Button
                        type="button"
                        variant="outline"
                        disabled={isInspectorBusy}
                        onClick={() => {
                          closeInspector();
                          openDeleteDialog(detailRow);
                        }}
                        className="min-h-11 px-3.5 text-xs border-destructive/40 text-destructive hover:bg-destructive/10 hover:text-destructive"
                      >
                        <Trash2 className="size-4" aria-hidden="true" />
                        <span>ลบร้านถาวร</span>
                      </Button>
                    </div>
                  </section>

                  {/* Section 2: Internal Admin Notes */}
                  <section className="space-y-2.5 rounded-xl border border-border bg-muted/20 p-3 sm:p-4">
                    <div className="flex items-center justify-between gap-2">
                      <Label htmlFor="admin-inspector-notes" className="text-sm font-bold text-foreground">
                        2. โน้ตภายในแอดมิน
                      </Label>
                      <span className="shrink-0 text-[11px] tabular-nums text-muted-foreground">
                        {notesDraft.length}/2000
                      </span>
                    </div>
                    <textarea
                      id="admin-inspector-notes"
                      rows={3}
                      maxLength={2000}
                      value={notesDraft}
                      onChange={(e) => setNotesDraft(e.target.value)}
                      placeholder="บันทึกช่วยจำเฉพาะผู้ดูแลระบบ (เจ้าของร้านมองไม่เห็น)"
                      className="w-full rounded-lg border border-input bg-background px-3 py-2 text-base md:text-sm text-foreground outline-none transition-colors placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
                    />
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        {notesFeedback && (
                          <p
                            role={notesFeedback.kind === "error" ? "alert" : "status"}
                            className={`text-xs ${
                              notesFeedback.kind === "error"
                                ? "text-destructive"
                                : "text-emerald-700 dark:text-emerald-400"
                            }`}
                          >
                            {notesFeedback.message}
                          </p>
                        )}
                      </div>
                      <Button
                        type="button"
                        disabled={notesSaving}
                        onClick={() => void handleSaveNotes()}
                        className="min-h-11 px-4 text-xs"
                      >
                        {notesSaving ? (
                          <RotateCw className="size-4 animate-spin" aria-hidden="true" />
                        ) : (
                          <Save className="size-4" aria-hidden="true" />
                        )}
                        <span>บันทึกโน้ต</span>
                      </Button>
                    </div>
                  </section>

                  {/* Section 3: Sample Menu Items & Staff */}
                  <section className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                    <div className="space-y-2.5 rounded-xl border border-border bg-muted/20 p-3 sm:p-4">
                      <div className="flex items-center justify-between gap-2">
                        <h3 className="flex items-center gap-1.5 text-sm font-bold text-foreground">
                          <UtensilsCrossed className="size-4 text-muted-foreground" aria-hidden="true" />
                          <span>3. ตัวอย่างเมนูของร้าน</span>
                        </h3>
                        <span className="shrink-0 text-[11px] tabular-nums text-muted-foreground">
                          ล่าสุด {inspectorDetail.sampleMenuItems.length} / {dCounts.menuCount}
                        </span>
                      </div>

                      {inspectorDetail.sampleMenuItems.length === 0 ? (
                        <p className="py-4 text-center text-xs text-muted-foreground">
                          ยังไม่มีรายการเมนู
                        </p>
                      ) : (
                        <ul className="space-y-2 lg:max-h-64 lg:overflow-y-auto lg:pr-1">
                          {inspectorDetail.sampleMenuItems.map((item) => {
                            const thumbUrl = safeHttpsUrl(item.imageUrl);
                            return (
                              <li
                                key={item.id}
                                className="flex flex-wrap items-center justify-between gap-2.5 rounded-lg border border-border bg-background p-2 text-xs sm:flex-nowrap"
                              >
                                <div className="flex min-w-0 flex-1 items-center gap-2.5">
                                  <div className="flex size-10 shrink-0 items-center justify-center overflow-hidden rounded-md border border-border bg-muted">
                                    {thumbUrl ? (
                                      /* eslint-disable-next-line @next/next/no-img-element */
                                      <img
                                        src={thumbUrl}
                                        alt={item.name}
                                        loading="lazy"
                                        className="size-full object-cover"
                                      />
                                    ) : (
                                      <UtensilsCrossed className="size-4 text-muted-foreground" aria-hidden="true" />
                                    )}
                                  </div>
                                  <div className="min-w-0 flex-1">
                                    <p className="break-words font-medium text-foreground sm:truncate">{item.name}</p>
                                    <p className="tabular-nums text-muted-foreground">
                                      ฿{Number(item.price).toLocaleString("th-TH")}
                                    </p>
                                  </div>
                                </div>
                                <Badge
                                  variant="outline"
                                  className={
                                    item.isAvailable
                                      ? "shrink-0 border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300"
                                      : "shrink-0 text-muted-foreground"
                                  }
                                >
                                  {item.isAvailable ? "พร้อมขาย" : "หมดชั่วคราว"}
                                </Badge>
                              </li>
                            );
                          })}
                        </ul>
                      )}
                    </div>

                    <div className="space-y-2.5 rounded-xl border border-border bg-muted/20 p-3 sm:p-4">
                      <div className="flex items-center justify-between gap-2">
                        <h3 className="flex items-center gap-1.5 text-sm font-bold text-foreground">
                          <Users className="size-4 text-muted-foreground" aria-hidden="true" />
                          <span>รายชื่อพนักงาน</span>
                        </h3>
                        <span className="shrink-0 text-[11px] tabular-nums text-muted-foreground">
                          {inspectorDetail.staff.length} คน
                        </span>
                      </div>

                      {inspectorDetail.staff.length === 0 ? (
                        <p className="py-4 text-center text-xs text-muted-foreground">
                          ยังไม่มีข้อมูลพนักงาน
                        </p>
                      ) : (
                        <ul className="space-y-2 lg:max-h-64 lg:overflow-y-auto lg:pr-1">
                          {inspectorDetail.staff.map((member) => (
                            <li
                              key={member.id}
                              className="flex flex-col items-start gap-2 rounded-lg border border-border bg-background p-2.5 text-xs sm:flex-row sm:items-center sm:justify-between"
                            >
                              <div className="min-w-0 w-full sm:w-auto sm:flex-1">
                                <p className="break-words font-medium text-foreground sm:truncate">{member.name}</p>
                                <p className="break-all text-[11px] text-muted-foreground">{member.email}</p>
                              </div>
                              <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                                <Badge variant="secondary">
                                  {STAFF_ROLE_LABELS[member.role] ?? member.role}
                                </Badge>
                                <Badge
                                  variant="outline"
                                  className={
                                    member.accepted
                                      ? "border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300"
                                      : "border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-700 dark:bg-amber-950/50 dark:text-amber-200"
                                  }
                                >
                                  {member.accepted ? "ยืนยันแล้ว" : "รอรับคำเชิญ"}
                                </Badge>
                              </div>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  </section>

                  {/* Section 4: Per-Store Audit Logs */}
                  <section className="space-y-2.5 rounded-xl border border-border bg-muted/20 p-3 sm:p-4">
                    <h3 className="flex items-center gap-1.5 text-sm font-bold text-foreground">
                      <ClipboardList className="size-4 text-muted-foreground" aria-hidden="true" />
                      <span>4. ประวัติ Audit Log เฉพาะร้านนี้</span>
                    </h3>

                    {inspectorDetail.recentAuditLogs.length === 0 ? (
                      <p className="py-3 text-center text-xs text-muted-foreground">
                        ยังไม่มีประวัติการดำเนินการของร้านนี้
                      </p>
                    ) : (
                      <ul className="space-y-2 lg:max-h-56 lg:overflow-y-auto lg:pr-1">
                        {inspectorDetail.recentAuditLogs.map((log) => (
                          <li
                            key={log.id}
                            className="space-y-1 rounded-lg border border-border bg-background p-2.5 text-xs"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <Badge variant="secondary">
                                {AUDIT_ACTION_LABELS[log.action] ?? log.action}
                              </Badge>
                              <span className="text-[11px] tabular-nums text-muted-foreground">
                                {formatBangkokDateTime(log.createdAt)}
                              </span>
                            </div>
                            <p className="break-words text-foreground">{formatAuditDetail(log.detail)}</p>
                            <p className="break-all text-[11px] text-muted-foreground">
                              ผู้ดำเนินการ: {log.actorEmail}
                            </p>
                          </li>
                        ))}
                      </ul>
                    )}
                  </section>
                </div>
              );
            })()
          ) : null}
          </div>

          <DialogFooter className="shrink-0">
            <Button
              type="button"
              variant="outline"
              disabled={notesSaving || Boolean(busyStoreId)}
              onClick={closeInspector}
              className="min-h-11"
            >
              ปิดหน้าต่าง
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* 2-Layer Safe Hard-Delete Dialog */}
      <Dialog
        open={Boolean(deleteStore)}
        onOpenChange={(open) => {
          if (!open && !busyStoreId) {
            setDeleteStore(null);
            setDeleteError(null);
          }
        }}
      >
        <DialogContent showCloseButton={!busyStoreId} className="sm:max-w-md">
          {(() => {
            const billCount = deleteStore?.billPaymentCount ?? 0;
            const requiresSuspendFirst = Boolean(
              deleteStore &&
                (deleteStore.orderCount > 0 || billCount > 0) &&
                deleteStore.status !== "suspended"
            );
            const slugMatches = Boolean(deleteStore?.slug && deleteConfirmSlug === deleteStore.slug);
            const canSubmitDelete =
              !busyStoreId &&
              !requiresSuspendFirst &&
              deleteReason.trim().length >= 1 &&
              deleteReason.trim().length <= 500 &&
              slugMatches;

            return (
              <>
                <DialogHeader>
                  <DialogTitle className="flex items-center gap-2 text-destructive">
                    <AlertTriangle className="size-5 shrink-0" aria-hidden="true" />
                    <span>ลบร้านค้าถาวร</span>
                  </DialogTitle>
                  <DialogDescription>
                    การลบถาวรจะลบข้อมูลร้าน เมนู โต๊ะ พนักงาน ออเดอร์ และไฟล์รูปภาพทั้งหมดออกจากระบบ ไม่สามารถกู้คืนได้ (ประวัติการลบจะถูกเก็บไว้ใน Audit Log)
                  </DialogDescription>
                </DialogHeader>

                {deleteStore && (
                  <form onSubmit={handleDeleteSubmit} className="space-y-4">
                    {/* Store Summary Box */}
                    <div className="space-y-2 rounded-xl border border-border bg-muted/40 p-3 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-bold text-foreground">{deleteStore.name}</span>
                        <Badge variant="outline" className={statusBadgeClass(deleteStore.status)}>
                          {STORE_STATUS_LABELS[deleteStore.status]}
                        </Badge>
                      </div>
                      <p className="break-all font-mono text-muted-foreground">
                        ลิงก์ร้าน (slug): <strong className="text-foreground">{deleteStore.slug || "-"}</strong>
                      </p>
                      <div className="flex flex-wrap items-center gap-2 pt-0.5 tabular-nums">
                        <span className="rounded-md border border-border bg-background px-2 py-1 text-foreground">
                          {deleteStore.orderCount} ออเดอร์
                        </span>
                        <span className="rounded-md border border-border bg-background px-2 py-1 text-foreground">
                          {billCount} บิลชำระ
                        </span>
                      </div>
                    </div>

                    {/* Layer-1 Guardrail Banner */}
                    {requiresSuspendFirst && (
                      <div
                        role="alert"
                        className="space-y-2.5 rounded-xl border border-amber-400 bg-amber-50 p-3.5 text-xs text-amber-950 dark:border-amber-700 dark:bg-amber-950/50 dark:text-amber-200"
                      >
                        <div className="flex items-start gap-2">
                          <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                          <p className="font-medium leading-relaxed">
                            ร้านนี้มีประวัติออเดอร์/การรับเงินแล้ว กรุณากด “ระงับชั่วคราว” ก่อนจึงจะลบถาวรได้
                          </p>
                        </div>
                        <Button
                          type="button"
                          variant="outline"
                          onClick={() => {
                            const target = deleteStore;
                            setDeleteStore(null);
                            setDeleteError(null);
                            openReasonDialog("suspend", target);
                          }}
                          className="min-h-10 w-full border-amber-500/60 bg-background text-xs text-foreground hover:bg-amber-100/60 dark:hover:bg-amber-900/40"
                        >
                          <Ban className="size-3.5" aria-hidden="true" />
                          <span>ไประงับร้านชั่วคราวก่อน</span>
                        </Button>
                      </div>
                    )}

                    {/* Step 1: Reason */}
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <Label htmlFor="admin-delete-reason" className="text-xs font-semibold">
                          1. เหตุผลในการลบถาวร <span className="text-destructive">*</span>
                        </Label>
                        <span className="shrink-0 text-[11px] tabular-nums text-muted-foreground">
                          {deleteReason.trim().length}/500
                        </span>
                      </div>
                      <textarea
                        id="admin-delete-reason"
                        required
                        rows={3}
                        maxLength={500}
                        disabled={requiresSuspendFirst || Boolean(busyStoreId)}
                        value={deleteReason}
                        onChange={(e) => setDeleteReason(e.target.value)}
                        placeholder="เช่น ร้านสแปม / ร้านทดสอบที่ไม่มีการใช้งานจริง / เจ้าของร้านขอลบบัญชี"
                        className="w-full rounded-lg border border-input bg-transparent px-3 py-2 text-base md:text-sm text-foreground outline-none transition-colors placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-60 dark:bg-input/30"
                      />
                    </div>

                    {/* Step 2: Confirm Slug */}
                    <div className="space-y-1.5">
                      <Label htmlFor="admin-delete-confirm-slug" className="text-xs font-semibold">
                        2. พิมพ์ลิงก์ร้าน (<code className="break-all font-mono">{deleteStore.slug || "-"}</code>) เพื่อยืนยัน{" "}
                        <span className="text-destructive">*</span>
                      </Label>
                      <Input
                        id="admin-delete-confirm-slug"
                        type="text"
                        required
                        autoComplete="off"
                        disabled={requiresSuspendFirst || Boolean(busyStoreId)}
                        value={deleteConfirmSlug}
                        onChange={(e) => setDeleteConfirmSlug(e.target.value)}
                        placeholder={deleteStore.slug || ""}
                        className="h-11 font-mono text-base md:text-sm"
                      />
                      {deleteConfirmSlug && !slugMatches && (
                        <p className="text-[11px] text-destructive">
                          ลิงก์ร้านที่พิมพ์ยังไม่ตรงกับ {deleteStore.slug}
                        </p>
                      )}
                    </div>

                    {deleteError && (
                      <p role="alert" className="text-xs text-destructive">
                        {deleteError}
                      </p>
                    )}

                    <DialogFooter>
                      <Button
                        type="button"
                        variant="outline"
                        disabled={Boolean(busyStoreId)}
                        onClick={() => {
                          setDeleteStore(null);
                          setDeleteError(null);
                        }}
                        className="min-h-11"
                      >
                        ยกเลิก
                      </Button>
                      <Button
                        type="submit"
                        variant="destructive"
                        disabled={!canSubmitDelete}
                        className="min-h-11"
                      >
                        {busyStoreId ? (
                          <RotateCw className="size-4 animate-spin" aria-hidden="true" />
                        ) : (
                          <Trash2 className="size-4" aria-hidden="true" />
                        )}
                        <span>ยืนยันลบร้านถาวร</span>
                      </Button>
                    </DialogFooter>
                  </form>
                )}
              </>
            );
          })()}
        </DialogContent>
      </Dialog>
    </div>
  );
}
