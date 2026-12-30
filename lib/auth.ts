import "server-only";
import { randomUUID } from "node:crypto";
import type { User } from "@supabase/supabase-js";
import { NextResponse } from "next/server";
import { redirect } from "next/navigation";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { staff, stores } from "@/db/schema";
import { createClient } from "@/utils/supabase/server";
import { homeForRole, type StaffRole } from "@/lib/permissions";
import { AccessError } from "@/lib/access-error";
import { PRIVATE_HEADERS } from "@/lib/http";
import { logStructured, type ApiLogContext } from "@/lib/observability";
export { AccessError };

export type StoreAccess = { user: User; store: typeof stores.$inferSelect; role: StaffRole };

export async function requireUser() {
  const client = await createClient();
  const { data: { user }, error } = await client.auth.getUser();
  if (error || !user || user.is_anonymous) throw new AccessError("กรุณาเข้าสู่ระบบก่อนทำรายการ", 401);
  return user;
}

// Resolve against current DB records on every request. Never trust a requested role,
// user_metadata or email invitations. Only explicitly accepted membership grants access.
export async function getAccessForUser(user: User, database: Pick<typeof db, "query"> = db): Promise<StoreAccess | null> {
  if (user.is_anonymous) throw new AccessError("กรุณาเข้าสู่ระบบด้วยบัญชี Google", 401);
  const owned = await database.query.stores.findFirst({ where: eq(stores.ownerId, user.id) });
  if (owned) return { user, store: owned, role: "owner" };
  const members = await database.query.staff.findMany({
    where: eq(staff.userId, user.id),
    limit: 2,
  });
  if (!members.length) return null;
  if (members.length !== 1) throw new AccessError("บัญชีนี้มีสิทธิ์พนักงานซ้ำ กรุณาให้เจ้าของร้านตรวจรายชื่อพนักงาน");
  const member = members[0];
  if (member.role !== "cashier" && member.role !== "kitchen") {
    throw new AccessError("กรุณาให้เจ้าของร้านกำหนดบทบาทเป็นหน้าร้านหรือครัวใหม่");
  }
  const store = await database.query.stores.findFirst({ where: eq(stores.id, member.storeId) });
  if (!store) throw new AccessError("ไม่พบร้านค้าที่คุณมีสิทธิ์เข้าใช้งาน");
  return { user, store, role: member.role };
}

export async function requireStoreAccess(allowed: readonly StaffRole[] = ["owner", "cashier", "kitchen"]) {
  const access = await getAccessForUser(await requireUser());
  if (!access) throw new AccessError("บัญชีนี้ยังไม่มีร้านหรือสิทธิ์พนักงาน");
  if (!allowed.includes(access.role)) throw new AccessError("คุณไม่มีสิทธิ์ทำรายการนี้");
  return access;
}

export async function requirePageAccess(allowed: readonly StaffRole[]) {
  let access: StoreAccess | null;
  try { access = await getAccessForUser(await requireUser()); }
  catch (error) {
    if (error instanceof AccessError) redirect(error.status === 401 ? "/owner/login" : "/access-denied");
    throw error;
  }
  if (!access) redirect("/workspace");
  if (!allowed.includes(access.role)) redirect(homeForRole(access.role));
  return access;
}

export function pgErrorCode(error: unknown): string | undefined {
  if (!error || typeof error !== "object") return undefined;
  const direct = (error as { code?: unknown }).code;
  if (typeof direct === "string") return direct;
  const cause = (error as { cause?: unknown }).cause;
  if (cause && typeof cause === "object" && typeof (cause as { code?: unknown }).code === "string") {
    return (cause as { code: string }).code;
  }
  return undefined;
}

export function safeErrorMeta(error: unknown) {
  const code = pgErrorCode(error);
  const name = error instanceof Error ? error.name : typeof error;
  return code ? { name, code } : { name };
}

export function apiError(error: unknown, ctx?: Partial<ApiLogContext>) {
  const requestId = ctx?.requestId ?? randomUUID();
  const headers = { ...PRIVATE_HEADERS, "X-Request-Id": requestId };
  if (error instanceof AccessError) {
    return NextResponse.json({ success: false, error: error.message }, { status: error.status, headers });
  }
  if (error instanceof SyntaxError) {
    return NextResponse.json({ success: false, error: "ข้อมูลคำขอไม่ถูกต้อง" }, { status: 400, headers });
  }
  if (pgErrorCode(error) === "22P02") {
    return NextResponse.json({ success: false, error: "รหัสอ้างอิงไม่ถูกต้อง" }, { status: 400, headers });
  }
  logStructured("error", "api.request_failed", {
    requestId,
    route: ctx?.route ?? "unknown",
    method: ctx?.method ?? "unknown",
    status: 500,
    elapsedMs: typeof ctx?.startedAt === "number" ? Math.max(0, Date.now() - ctx.startedAt) : undefined,
    ...safeErrorMeta(error),
  });
  return NextResponse.json({ success: false, error: "ไม่สามารถทำรายการได้ กรุณาลองใหม่" }, { status: 500, headers });
}
