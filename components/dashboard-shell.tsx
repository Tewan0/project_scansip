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
  Settings,
  Coffee,
  LogOut,
  Armchair,
  ChefHat,
} from "lucide-react";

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
  { name: "ช่วยงานหน้าร้าน", href: "/frontdesk", icon: Armchair },
  { name: "ช่วยงานครัว", href: "/kitchen", icon: ChefHat },
  { name: "ตั้งค่าร้านค้า", href: "/dashboard/settings", icon: Settings },
];

export interface DashboardShellProps {
  children: React.ReactNode;
  initialStore?: { name: string; logoUrl: string | null };
  initialUser?: { name: string; email: string; avatarUrl?: string };
}

export default function DashboardLayout({
  children,
  initialStore,
  initialUser,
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
      <Sidebar collapsible="icon" className="border-r border-border font-sans">
        <SidebarHeader className="border-b border-border p-3">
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
        </SidebarContent>

        <SidebarFooter className="border-t border-border p-2">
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
                  className="size-11 text-muted-foreground hover:text-destructive hover:bg-destructive/10 rounded-lg transition-colors cursor-pointer"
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
        <header className="flex h-14 shrink-0 items-center gap-2 border-b border-border px-4 bg-background sticky top-0 z-30">
          <SidebarTrigger className="-ml-1 size-10" aria-label="เปิดหรือปิดเมนู" />
          <Separator orientation="vertical" className="mr-2 h-4" />
          <p className="min-w-0 flex-1 truncate text-sm font-bold text-foreground tracking-tight">
            {pageTitle}
          </p>
          <ThemeToggle />
        </header>

        <div className="flex-1 overflow-y-auto [--shell-header:3.5rem]">
          {children}
        </div>
      </SidebarInset>
    </SidebarProvider>
  );
}
