"use client";

import { useState, useEffect } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { createClient } from "@/utils/supabase/client";
import {
  LayoutDashboard,
  UtensilsCrossed,
  Receipt,
  Users,
  BarChart3,
  CreditCard,
  Settings,
  Coffee,
  LogOut,
  Armchair,
  ShieldCheck,
  Clock,
  AlertTriangle,
} from "lucide-react";
import {
  STORE_PLAN_LABELS,
  computeSubscriptionState,
  effectiveStoreStatus,
  type StorePlan,
  type StoreStatus,
  type SubscriptionInfo,
} from "@/lib/store-governance";

import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuItem,
  SidebarMenuButton,
  SidebarProvider,
  SidebarTrigger,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  useSidebar,
} from "@/components/ui/sidebar";
import { Separator } from "@/components/ui/separator";
import { ThemeToggle } from "@/components/theme-toggle";
import { notoSerifThai } from "@/app/fonts/serif-thai";
import { LogoutButton } from "@/components/logout-button";
import { SafeImage } from "@/components/safe-image";

const navItems = [
  { name: "แดชบอร์ด", href: "/dashboard", icon: LayoutDashboard },
  { name: "ผังโต๊ะอาหาร", href: "/dashboard/tables", icon: Armchair },
  { name: "เมนูอาหาร", href: "/dashboard/menu", icon: UtensilsCrossed },
  { name: "ประวัติบิล", href: "/dashboard/orders", icon: Receipt },
  { name: "จัดการพนักงาน", href: "/dashboard/staff", icon: Users },
  { name: "รายงานยอดขาย", href: "/dashboard/reports", icon: BarChart3 },
  { name: "แพ็กเกจและบิล", href: "/dashboard/billing", icon: CreditCard },
  { name: "ตั้งค่าร้านค้า", href: "/dashboard/settings", icon: Settings },
];

function formatBangkokDate(value: string | null | undefined): string | null {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return new Intl.DateTimeFormat("th-TH", {
    timeZone: "Asia/Bangkok",
    dateStyle: "medium",
  }).format(date);
}

function SidebarRouteCloserInner({ pathname }: { pathname: string }) {
  const { setOpenMobile } = useSidebar();
  useEffect(() => {
    setOpenMobile(false);
  }, [pathname, setOpenMobile]);
  return null;
}

function SidebarRouteCloser({ pathname }: { pathname: string }) {
  if (typeof useSidebar !== "function") {
    return null;
  }
  return <SidebarRouteCloserInner pathname={pathname} />;
}

export interface DashboardShellProps {
  children: React.ReactNode;
  initialStore?: {
    name: string;
    logoUrl: string | null;
    status?: StoreStatus;
    statusReason?: string | null;
    plan?: StorePlan;
    maxTables?: number;
    dailyAiLimit?: number;
    subscriptionEndsAt?: string | null;
    subscription?: SubscriptionInfo | null;
  };
  initialUser?: { name: string; email: string; avatarUrl?: string };
  isPlatformAdmin?: boolean;
}

export default function DashboardLayout({
  children,
  initialStore,
  initialUser,
  isPlatformAdmin = false,
}: DashboardShellProps) {
  const pathname = usePathname();
  const router = useRouter();
  const [fetchedUser, setFetchedUser] = useState<{
    name: string;
    email: string;
    avatarUrl?: string;
  } | null>(null);

  useEffect(() => {
    if (initialUser) return;
    let cancelled = false;
    const supabase = createClient();
    supabase.auth.getUser().then(({ data }) => {
      if (cancelled || !data?.user) return;
      setFetchedUser({
        name:
          data.user.user_metadata?.full_name ||
          data.user.user_metadata?.name ||
          data.user.email?.split("@")[0] ||
          "เจ้าของร้าน",
        email: data.user.email || "",
        avatarUrl:
          data.user.user_metadata?.avatar_url ||
          data.user.user_metadata?.picture,
      });
    });
    return () => {
      cancelled = true;
    };
  }, [initialUser]);

  const [fetchedStore, setFetchedStore] = useState<{
    name: string;
    logoUrl: string | null;
    status?: StoreStatus;
    statusReason?: string | null;
    plan?: StorePlan;
    subscriptionEndsAt?: string | null;
    subscription?: SubscriptionInfo | null;
  } | null>(null);

  useEffect(() => {
    if (initialStore) return;
    let cancelled = false;
    fetch("/api/store", { cache: "no-store" })
      .then(async (res) => {
        if (cancelled) return;
        if (res.status === 404) {
          router.push("/onboarding");
          return;
        }
        if (!res.ok) return;
        const json = await res.json();
        if (cancelled) return;
        if (json.success && json.data?.name) {
          setFetchedStore({
            name: json.data.name,
            logoUrl: json.data.logoUrl || null,
            status: json.data.status,
            statusReason: json.data.statusReason ?? null,
            plan: json.data.plan,
            subscriptionEndsAt: json.data.subscriptionEndsAt ?? null,
            subscription: json.data.subscription ?? null,
          });
        } else if (json.success && !json.data) {
          router.push("/onboarding");
        }
      })
      .catch((err) => {
        console.error("Failed to load store summary:", err);
      });
    return () => {
      cancelled = true;
    };
  }, [initialStore, router]);

  // Prefer server-provided props so router.refresh() after /dashboard/settings immediately syncs.
  const currentUser = initialUser ?? fetchedUser;
  const storeName = initialStore?.name ?? fetchedStore?.name ?? "แดชบอร์ดเจ้าของร้าน";
  const storeLogoUrl = initialStore ? initialStore.logoUrl : fetchedStore?.logoUrl ?? null;
  const storeStatus: StoreStatus = effectiveStoreStatus({
    status: initialStore?.status ?? fetchedStore?.status,
  });
  const storeStatusReason =
    (initialStore ? initialStore.statusReason : fetchedStore?.statusReason)?.trim() || null;
  const subscription: SubscriptionInfo | null =
    initialStore?.subscription ??
    fetchedStore?.subscription ??
    (initialStore?.plan
      ? computeSubscriptionState({
          plan: initialStore.plan,
          subscriptionEndsAt: initialStore.subscriptionEndsAt ?? null,
        })
      : fetchedStore?.plan
        ? computeSubscriptionState({
            plan: fetchedStore.plan,
            subscriptionEndsAt: fetchedStore.subscriptionEndsAt ?? null,
          })
        : null);
  const showSubscriptionBanner =
    storeStatus !== "suspended" && storeStatus !== "rejected" && Boolean(subscription);
  const subscriptionExpiryText = formatBangkokDate(subscription?.subscriptionEndsAt);

  const currentItem = navItems.find((item) => {
    if (item.href === "/dashboard") {
      return pathname === "/dashboard";
    }
    if (item.href === "/dashboard/tables" && pathname.startsWith("/owner/tables")) {
      return true;
    }
    return pathname.startsWith(item.href);
  });
  const pageTitle = currentItem ? currentItem.name : "แดชบอร์ด";

  return (
    <SidebarProvider className={`paper-soft ${notoSerifThai.variable}`}>
      <SidebarRouteCloser pathname={pathname} />
      <Sidebar collapsible="icon" className="border-r border-border font-sans">
        <SidebarHeader className="border-b border-border p-3 group-data-[collapsible=icon]:p-1.5">
          <SidebarMenu>
            <SidebarMenuItem>
              <SidebarMenuButton
                size="lg"
                render={<Link href="/dashboard" />}
                className="hover:bg-sidebar-accent"
              >
                <div className="relative size-8 rounded-lg overflow-hidden bg-primary flex items-center justify-center text-primary-foreground shadow-2xs shrink-0">
                  {storeLogoUrl ? (
                    <SafeImage
                      src={storeLogoUrl}
                      alt={storeName}
                      sizes="32px"
                      fallback={<Coffee className="size-4" aria-hidden="true" />}
                    />
                  ) : (
                    <Coffee className="size-4" aria-hidden="true" />
                  )}
                </div>
                <div className="grid flex-1 text-left text-sm leading-tight">
                  <span className="truncate font-bold text-foreground">ScanSip</span>
                  <span className="truncate text-xs text-muted-foreground">{storeName}</span>
                </div>
              </SidebarMenuButton>
            </SidebarMenuItem>
          </SidebarMenu>
        </SidebarHeader>

        <SidebarContent>
          <SidebarGroup>
            <SidebarGroupLabel className="text-xs font-semibold text-muted-foreground">
              เมนูการจัดการ
            </SidebarGroupLabel>
            <SidebarGroupContent>
              <SidebarMenu>
                {navItems.map((item) => {
                  const isActive =
                    item.href === "/dashboard"
                      ? pathname === "/dashboard"
                      : pathname.startsWith(item.href) ||
                        (item.href === "/dashboard/tables" && pathname.startsWith("/owner/tables"));
                  const IconComponent = item.icon;

                  return (
                    <SidebarMenuItem key={item.name}>
                      <SidebarMenuButton
                        render={<Link href={item.href} aria-current={isActive ? "page" : undefined} />}
                        isActive={isActive}
                        tooltip={item.name}
                        className={
                          isActive
                            ? "bg-primary/10 text-primary font-semibold hover:bg-primary/15 hover:text-primary"
                            : "text-muted-foreground hover:text-foreground"
                        }
                      >
                        <IconComponent />
                        <span>{item.name}</span>
                      </SidebarMenuButton>
                    </SidebarMenuItem>
                  );
                })}
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>

          {isPlatformAdmin && (
            <SidebarGroup>
              <SidebarGroupLabel className="text-xs font-semibold text-muted-foreground">
                แพลตฟอร์ม
              </SidebarGroupLabel>
              <SidebarGroupContent>
                <SidebarMenu>
                  <SidebarMenuItem>
                    <SidebarMenuButton
                      render={<Link href="/admin" />}
                      tooltip="ผู้ดูแลแพลตฟอร์ม"
                      className="text-muted-foreground hover:text-foreground"
                    >
                      <ShieldCheck aria-hidden="true" />
                      <span>ผู้ดูแลแพลตฟอร์ม</span>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                </SidebarMenu>
              </SidebarGroupContent>
            </SidebarGroup>
          )}
        </SidebarContent>

        <SidebarFooter className="border-t border-border p-2 group-data-[collapsible=icon]:p-1.5">
          <SidebarMenu>
            <SidebarMenuItem>
              <div className="flex items-center justify-between gap-2 p-2 rounded-lg hover:bg-sidebar-accent transition-colors group-data-[collapsible=icon]:flex-col group-data-[collapsible=icon]:px-0">
                <div className="flex items-center gap-2 min-w-0 flex-1">
                  <div className="relative size-8 rounded-full border border-border overflow-hidden bg-primary/10 text-primary flex items-center justify-center font-bold text-xs shrink-0">
                    {currentUser?.avatarUrl ? (
                      <SafeImage
                        src={currentUser.avatarUrl}
                        alt={currentUser.name}
                        sizes="32px"
                        fallback={
                          <span>
                            {currentUser.name ? currentUser.name.slice(0, 2).toUpperCase() : "OW"}
                          </span>
                        }
                      />
                    ) : (
                      <span>{currentUser?.name ? currentUser.name.slice(0, 2).toUpperCase() : "OW"}</span>
                    )}
                  </div>
                  <div className="grid flex-1 text-left text-xs leading-tight min-w-0 group-data-[collapsible=icon]:hidden">
                    <span className="truncate font-medium text-foreground">
                      {currentUser?.name || "เจ้าของร้าน"}
                    </span>
                    <span className="truncate text-[11px] text-muted-foreground">
                      {currentUser?.email || ""}
                    </span>
                  </div>
                </div>

                <LogoutButton
                  variant="ghost"
                  size="icon"
                  title="ออกจากระบบ"
                  aria-label="ออกจากระบบ"
                  formClassName="shrink-0"
                  className="size-11 md:size-9 group-data-[collapsible=icon]:size-9 text-muted-foreground hover:text-destructive hover:bg-destructive/10 rounded-lg transition-colors cursor-pointer"
                >
                  <LogOut className="size-4" aria-hidden="true" />
                </LogoutButton>
              </div>
            </SidebarMenuItem>
          </SidebarMenu>
        </SidebarFooter>
      </Sidebar>

      {/* SidebarInset already renders <main>; keep a single <main> landmark and avoid duplicate <h1>. */}
      <SidebarInset id="main-content" className="min-w-0 bg-background">
        <header className="sticky top-0 z-30 shrink-0 border-b border-border bg-background pt-[env(safe-area-inset-top)]">
          <div className="flex min-h-14 items-center gap-2 px-4">
            <SidebarTrigger className="-ml-1 size-10" aria-label="เปิดหรือปิดเมนู" />
            <Separator orientation="vertical" className="mr-2 h-4" />
            <p className="min-w-0 flex-1 truncate text-sm font-bold text-foreground tracking-tight">
              {pageTitle}
            </p>
            <ThemeToggle />
          </div>
        </header>

        {storeStatus === "pending_review" && (
          <div
            role="status"
            className="flex items-start gap-2.5 border-b border-amber-300/70 bg-amber-50 px-4 py-3 text-xs leading-relaxed text-amber-950 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200 sm:text-sm"
          >
            <Clock className="mt-0.5 size-4 shrink-0 text-amber-800 dark:text-amber-300" aria-hidden="true" />
            <p className="min-w-0 flex-1">
              ร้านค้าอยู่ระหว่างรอการตรวจสอบจากผู้ดูแลระบบ — คุณสามารถเพิ่มเมนู ตั้งค่าร้าน และจัดผังโต๊ะล่วงหน้าได้ แต่หน้าสั่งอาหาร QR สำหรับลูกค้าและผู้ช่วย AI จะเปิดใช้งานทันทีหลังได้รับการอนุมัติ
            </p>
          </div>
        )}

        {storeStatus === "suspended" && (
          <div
            role="alert"
            className="flex items-start gap-2.5 border-b border-destructive/30 bg-destructive/10 px-4 py-3 text-xs leading-relaxed text-destructive sm:text-sm"
          >
            <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            <p className="min-w-0 flex-1">
              <strong className="font-semibold">ร้านค้าถูกระงับการใช้งานชั่วคราว</strong>
              {storeStatusReason ? ` — เหตุผล: ${storeStatusReason}` : ""}
              {" — การแก้ไขข้อมูลและรับออเดอร์ถูกปิดชั่วคราว กรุณาติดต่อผู้ดูแลระบบ"}
            </p>
          </div>
        )}

        {storeStatus === "rejected" && (
          <div
            role="alert"
            className="flex items-start gap-2.5 border-b border-destructive/30 bg-destructive/10 px-4 py-3 text-xs leading-relaxed text-destructive sm:text-sm"
          >
            <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            <p className="min-w-0 flex-1">
              <strong className="font-semibold">คำขอเปิดร้านยังไม่ผ่านการอนุมัติ</strong>
              {storeStatusReason ? ` — เหตุผล: ${storeStatusReason}` : ""}
              {" — ลิงก์ร้านเดิมถูกคืนกลับสู่ระบบแล้ว กรุณาติดต่อผู้ดูแลระบบ"}
            </p>
          </div>
        )}

        {showSubscriptionBanner && subscription?.state === "expiring_soon" && (
          <div
            role="status"
            className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 border-b border-amber-300/70 bg-amber-50 px-4 py-3 text-xs leading-relaxed text-amber-950 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200 sm:text-sm"
          >
            <div className="flex min-w-0 flex-1 items-start gap-2.5">
              <Clock className="mt-0.5 size-4 shrink-0 text-amber-800 dark:text-amber-300" aria-hidden="true" />
              <p className="min-w-0 flex-1">
                <strong className="font-semibold">
                  แพ็กเกจ {STORE_PLAN_LABELS[subscription.storedPlan]} ใกล้หมดอายุ
                </strong>
                {" "}
                <span className="tabular-nums">
                  (เหลืออีก {subscription.daysRemaining ?? 0} วัน
                  {subscriptionExpiryText ? ` · หมดอายุ ${subscriptionExpiryText}` : ""})
                </span>
                {" — ต่ออายุล่วงหน้าเพื่อให้ผู้ช่วย AI และรายงาน 12 เดือนใช้งานได้ต่อเนื่อง"}
              </p>
            </div>
            <Link
              href="/dashboard/billing"
              className="inline-flex min-h-11 sm:min-h-9 shrink-0 self-start sm:self-center items-center justify-center rounded-lg border border-amber-400/70 bg-background px-3 py-1.5 text-xs font-semibold text-amber-950 transition-colors hover:bg-amber-100 dark:border-amber-700 dark:bg-amber-950/60 dark:text-amber-100 dark:hover:bg-amber-900/60"
            >
              ต่ออายุแพ็กเกจ
            </Link>
          </div>
        )}

        {showSubscriptionBanner && subscription?.state === "grace" && (
          <div
            role="alert"
            className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 border-b border-orange-400/70 bg-orange-50 px-4 py-3 text-xs leading-relaxed text-orange-950 dark:border-orange-800 dark:bg-orange-950/40 dark:text-orange-200 sm:text-sm"
          >
            <div className="flex min-w-0 flex-1 items-start gap-2.5">
              <AlertTriangle className="mt-0.5 size-4 shrink-0 text-orange-800 dark:text-orange-300" aria-hidden="true" />
              <p className="min-w-0 flex-1">
                <strong className="font-semibold">
                  แพ็กเกจ {STORE_PLAN_LABELS[subscription.storedPlan]} หมดอายุแล้ว (ช่วงผ่อนผัน 3 วัน)
                </strong>
                {" — "}
                <span className="tabular-nums">
                  เหลือเวลาผ่อนผันอีก {subscription.graceDaysRemaining ?? 0} วัน
                </span>
                {" ฟีเจอร์ของแพ็กเกจเดิมยังใช้งานได้ชั่วคราว กรุณาต่ออายุก่อนระบบลดระดับเป็น Free"}
              </p>
            </div>
            <Link
              href="/dashboard/billing"
              className="inline-flex min-h-11 sm:min-h-9 shrink-0 self-start sm:self-center items-center justify-center rounded-lg border border-orange-400/70 bg-background px-3 py-1.5 text-xs font-semibold text-orange-950 transition-colors hover:bg-orange-100 dark:border-orange-700 dark:bg-orange-950/60 dark:text-orange-100 dark:hover:bg-orange-900/60"
            >
              ต่ออายุทันที
            </Link>
          </div>
        )}

        {showSubscriptionBanner && subscription?.state === "expired_downgraded" && (
          <div
            role="alert"
            className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 border-b border-destructive/30 bg-destructive/10 px-4 py-3 text-xs leading-relaxed text-destructive sm:text-sm"
          >
            <div className="flex min-w-0 flex-1 items-start gap-2.5">
              <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
              <p className="min-w-0 flex-1">
                <strong className="font-semibold">
                  แพ็กเกจ {STORE_PLAN_LABELS[subscription.storedPlan]} หมดอายุแล้ว (ปรับลดเป็น Free ชั่วคราว)
                </strong>
                {" — ข้อมูลร้านและประวัติยอดขาย 12 เดือนยังปลอดภัย โต๊ะที่เปิดค้างอยู่ยังเช็กบิลได้ตามปกติ แต่โต๊ะว่างเกิน 5 โต๊ะจะเปิดรอบใหม่ไม่ได้ ผู้ช่วย AI หยุดทำงานชั่วคราว และรายงานดูได้เฉพาะวันนี้/7 วัน"}
              </p>
            </div>
            <Link
              href="/dashboard/billing"
              className="inline-flex min-h-11 sm:min-h-9 shrink-0 self-start sm:self-center items-center justify-center rounded-lg border border-destructive/40 bg-background px-3 py-1.5 text-xs font-semibold text-destructive transition-colors hover:bg-destructive/10"
            >
              ต่ออายุแพ็กเกจ
            </Link>
          </div>
        )}

        <div className="flex-1 overflow-y-auto [--shell-header:3.5rem]">
          {children}
        </div>
      </SidebarInset>
    </SidebarProvider>
  );
}
