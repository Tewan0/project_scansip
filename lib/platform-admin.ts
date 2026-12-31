import "server-only";
import type { User } from "@supabase/supabase-js";
import { redirect } from "next/navigation";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { platformAdmins } from "@/db/schema";
import { AccessError } from "@/lib/access-error";
import { requireUser } from "@/lib/auth";

export type PlatformAdminRole = "super_admin" | "ops_reviewer";

export type PlatformAdminAccess = {
  user: User;
  role: PlatformAdminRole;
  source: "db" | "env";
};

function allowedEnvAdminEmails(): Set<string> {
  const raw = process.env.PLATFORM_ADMIN_EMAILS;
  if (!raw) return new Set();
  return new Set(
    raw
      .split(",")
      .map((entry) => entry.trim().toLowerCase())
      .filter(Boolean)
  );
}

export async function getPlatformAdmin(
  user: User | null | undefined,
  database: Pick<typeof db, "query"> = db
): Promise<PlatformAdminAccess | null> {
  if (!user || user.is_anonymous) return null;

  const dbRow = await database.query.platformAdmins.findFirst({
    where: eq(platformAdmins.userId, user.id),
  });
  if (dbRow) {
    // Explicit DB disable always overrides environment allowlist.
    if (dbRow.disabledAt != null) return null;
    return { user, role: dbRow.role, source: "db" };
  }

  const email = user.email?.trim().toLowerCase();
  if (!email) return null;

  // Never trust user_metadata; require confirmed email or Google provider in app_metadata.
  const trustedEmail = Boolean(user.email_confirmed_at) || user.app_metadata?.provider === "google";
  if (!trustedEmail) return null;

  if (allowedEnvAdminEmails().has(email)) {
    return { user, role: "super_admin", source: "env" };
  }

  return null;
}

export async function isPlatformAdmin(
  user: User | null | undefined,
  database: Pick<typeof db, "query"> = db
): Promise<boolean> {
  return Boolean(await getPlatformAdmin(user, database));
}

export async function requirePlatformAdmin(): Promise<PlatformAdminAccess> {
  const user = await requireUser();
  const admin = await getPlatformAdmin(user);
  if (!admin) throw new AccessError("คุณไม่มีสิทธิ์ผู้ดูแลระบบแพลตฟอร์ม", 403);
  return admin;
}

export async function requirePlatformAdminPage(): Promise<PlatformAdminAccess> {
  let user: User;
  try {
    user = await requireUser();
  } catch (error) {
    if (error instanceof AccessError) {
      redirect(error.status === 401 ? "/owner/login" : "/access-denied");
    }
    throw error;
  }
  const admin = await getPlatformAdmin(user);
  if (!admin) redirect("/access-denied");
  return admin;
}
