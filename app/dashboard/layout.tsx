import type { Metadata } from "next";
import DashboardShell from "@/components/dashboard-shell";
import { requirePageAccess } from "@/lib/auth";
import { isPlatformAdmin } from "@/lib/platform-admin";
import {
  computeSubscriptionState,
  effectiveDailyAiLimit,
  effectiveMaxTables,
  effectiveStoreStatus,
  type StorePlan,
} from "@/lib/store-governance";

export const metadata: Metadata = {
  title: "แดชบอร์ดเจ้าของร้าน",
  robots: { index: false, follow: false },
};

export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  const { user, store } = await requirePageAccess(["owner"]);
  const adminAccess = await isPlatformAdmin(user);
  const subscription = computeSubscriptionState(store);
  const initialUser = {
    name:
      (typeof user.user_metadata?.full_name === "string" && user.user_metadata.full_name) ||
      (typeof user.user_metadata?.name === "string" && user.user_metadata.name) ||
      user.email?.split("@")[0] ||
      "เจ้าของร้าน",
    email: user.email || "",
    avatarUrl:
      (typeof user.user_metadata?.avatar_url === "string" && user.user_metadata.avatar_url) ||
      (typeof user.user_metadata?.picture === "string" && user.user_metadata.picture) ||
      undefined,
  };
  return (
    <DashboardShell
      initialStore={{
        name: store.name,
        logoUrl: store.logoUrl,
        status: effectiveStoreStatus(store),
        statusReason: store.statusReason ?? null,
        plan: (store.plan ?? "free") as StorePlan,
        maxTables: effectiveMaxTables(store),
        dailyAiLimit: effectiveDailyAiLimit(store, 0),
        subscriptionEndsAt: store.subscriptionEndsAt ? store.subscriptionEndsAt.toISOString() : null,
        subscription,
      }}
      initialUser={initialUser}
      isPlatformAdmin={adminAccess}
    >
      {children}
    </DashboardShell>
  );
}
