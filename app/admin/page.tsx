import { eq } from "drizzle-orm";
import { AdminConsole } from "@/components/admin-console";
import { db } from "@/db";
import { subscriptionRequests } from "@/db/schema";
import { getAccessForUser } from "@/lib/auth";
import { homeForRole } from "@/lib/permissions";
import { requirePlatformAdminPage } from "@/lib/platform-admin";

export default async function AdminPage() {
  const admin = await requirePlatformAdminPage();
  const [storeAccess, pendingBillingCount] = await Promise.all([
    getAccessForUser(admin.user).catch(() => null),
    db.$count(subscriptionRequests, eq(subscriptionRequests.status, "pending")).catch(() => 0),
  ]);
  return (
    <AdminConsole
      adminEmail={admin.user.email ?? ""}
      adminRole={admin.role}
      ownStoreHome={storeAccess ? homeForRole(storeAccess.role) : null}
      initialPendingBillingCount={pendingBillingCount}
    />
  );
}
