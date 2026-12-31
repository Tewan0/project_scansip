import { AdminConsole } from "@/components/admin-console";
import { getAccessForUser } from "@/lib/auth";
import { homeForRole } from "@/lib/permissions";
import { requirePlatformAdminPage } from "@/lib/platform-admin";

export default async function AdminPage() {
  const admin = await requirePlatformAdminPage();
  const storeAccess = await getAccessForUser(admin.user).catch(() => null);
  return (
    <AdminConsole
      adminEmail={admin.user.email ?? ""}
      adminRole={admin.role}
      ownStoreHome={storeAccess ? homeForRole(storeAccess.role) : null}
    />
  );
}
