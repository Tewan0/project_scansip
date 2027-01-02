"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ThemeToggle } from "@/components/theme-toggle";
import { LogoutButton } from "@/components/logout-button";
import { ROLE_LABELS, type StaffRole } from "@/lib/permissions";
import { Armchair, ChefHat, LogOut, ReceiptText, Store } from "lucide-react";
import { cn } from "@/lib/utils";

export function OperationsShell({ children, role, storeName }: { children: React.ReactNode; role: StaffRole; storeName: string }) {
  const pathname = usePathname();

  const links = [
    ...(role === "owner" ? [{ href: "/dashboard", label: "จัดการร้าน", icon: Store, exact: false }] : []),
    ...(role !== "kitchen"
      ? [
          { href: "/frontdesk", label: "ผังโต๊ะ", icon: Armchair, exact: true },
          { href: "/frontdesk/orders", label: "ประวัติบิล", icon: ReceiptText, exact: false },
        ]
      : []),
    ...(role !== "cashier" ? [{ href: "/kitchen", label: "หน้าครัว", icon: ChefHat, exact: false }] : []),
  ];

  return (
    <div className="min-h-dvh bg-background">
      <header className="sticky top-0 z-30 border-b border-border/80 bg-background/95 pt-[env(safe-area-inset-top)] backdrop-blur-md">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-x-3 gap-y-2 px-4 py-2 lg:flex-nowrap lg:py-1.5">
          <div className="min-w-0 flex-1 lg:flex-initial lg:min-w-44 lg:max-w-52">
            <p className="truncate text-base font-bold leading-tight text-foreground">{storeName}</p>
            <p className="text-xs text-muted-foreground flex items-center gap-1.5">
              <span className="inline-block size-1.5 rounded-full bg-emerald-500" aria-hidden="true" />
              {ROLE_LABELS[role]}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-2 lg:order-last lg:ml-auto">
            <ThemeToggle />
            <LogoutButton
              variant="outline"
              className="inline-flex min-h-11 items-center gap-1.5 rounded-lg border-border bg-card px-3 text-xs font-medium text-muted-foreground hover:bg-muted hover:text-foreground transition-colors cursor-pointer"
            >
              <LogOut className="size-3.5" aria-hidden="true" />
              <span>ออกจากระบบ</span>
            </LogoutButton>
          </div>
          <nav
            aria-label="หน้าทำงาน"
            className="flex w-full flex-nowrap gap-2 overflow-x-auto scrollbar-none overscroll-x-contain border-t border-border/50 pt-1.5 text-sm lg:w-auto lg:shrink-0 lg:overflow-visible lg:border-t-0 lg:pt-0"
          >
            {links.map((link) => {
              const Icon = link.icon;
              const isActive = link.exact
                ? pathname === link.href
                : pathname === link.href || (link.href !== "/frontdesk" && pathname.startsWith(link.href));
              return (
                <Link
                  key={link.href}
                  className={cn(
                    "inline-flex min-h-11 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg px-3.5 py-2 text-sm font-medium transition-colors",
                    isActive
                      ? "bg-primary text-primary-foreground shadow-2xs font-semibold"
                      : "border border-border/70 bg-card text-muted-foreground hover:bg-muted hover:text-foreground"
                  )}
                  href={link.href}
                  aria-current={isActive ? "page" : undefined}
                >
                  <Icon className="size-4 shrink-0" aria-hidden="true" />
                  <span>{link.label}</span>
                </Link>
              );
            })}
          </nav>
        </div>
      </header>
      <main id="main-content" className="mx-auto max-w-7xl [--shell-header:7.5rem] lg:[--shell-header:3.75rem]">{children}</main>
    </div>
  );
}
