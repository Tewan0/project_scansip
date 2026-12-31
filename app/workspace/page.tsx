import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { AccessError, getAccessForUser, requireUser } from "@/lib/auth";
import { homeForRole } from "@/lib/permissions";
import { isPlatformAdmin } from "@/lib/platform-admin";
import { listStaffInvitations } from "@/lib/staff-invitations";
import { StaffInvitations } from "@/components/staff-invitations";

export const metadata: Metadata = {
  title: "พื้นที่ทำงาน",
  robots: { index: false, follow: false },
};

export default async function WorkspacePage() {
  let user, access;
  try {
    user = await requireUser();
    access = await getAccessForUser(user);
  } catch (error) {
    if (error instanceof AccessError) redirect(error.status === 401 ? "/owner/login" : "/access-denied");
    throw error;
  }
  if (access) redirect(homeForRole(access.role));
  if (await isPlatformAdmin(user)) redirect("/admin");
  const invitations = await listStaffInvitations(user);
  return <StaffInvitations email={user.email ?? ""} invitations={invitations} />;
}
