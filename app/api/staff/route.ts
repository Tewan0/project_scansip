import { NextResponse } from "next/server";
import { db } from "@/db";
import { staff, stores } from "@/db/schema";
import { eq, desc, and, sql } from "drizzle-orm";
import { requireStoreAccess, apiError, AccessError } from "@/lib/auth";
import { assertSameOrigin } from "@/lib/request-origin";
import { readLimitedJson, STAFF_BODY_BYTES } from "@/lib/request-body";
import { consumeWriteQuota, STAFF_WRITE_LIMITS, writeErrorResponse } from "@/lib/write-rate-limit";

const PRIVATE_HEADERS = { "Cache-Control": "private, no-store" };
const MAX_STAFF_ROWS = 200;

function staffView(row: typeof staff.$inferSelect) {
  return {
    id: row.id,
    storeId: row.storeId,
    name: row.name,
    email: row.email,
    role: row.role,
    accepted: Boolean(row.userId),
    createdAt: row.createdAt,
  };
}

export async function GET() {
  try {
    const { store } = await requireStoreAccess(["owner"]);
    const rows = await db.select().from(staff).where(eq(staff.storeId, store.id)).orderBy(desc(staff.createdAt)).limit(MAX_STAFF_ROWS);
    return NextResponse.json({ success: true, data: rows.map(staffView) }, { headers: PRIVATE_HEADERS });
  } catch (error) { return apiError(error); }
}
export async function POST(req: Request) {
  try {
    assertSameOrigin(req);
    const { store, user } = await requireStoreAccess(["owner"]);
    const body = await readLimitedJson(req, STAFF_BODY_BYTES);
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new AccessError("ข้อมูลคำขอไม่ถูกต้อง", 400);
    if (typeof body.email !== "string" || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(body.email.trim()) || body.email.length > 254) throw new AccessError("อีเมลไม่ถูกต้อง", 400);
    const email = body.email.trim().toLowerCase();
    if (email === user.email?.toLowerCase()) throw new AccessError("บัญชีนี้เป็นเจ้าของร้านอยู่แล้ว", 400);
    if (!["cashier", "kitchen"].includes(body.role)) throw new AccessError("เลือกบทบาทหน้าร้านหรือครัวเท่านั้น", 400);
    const name = typeof body.name === "string" && body.name.trim() ? body.name.trim() : email.split("@")[0];
    if (name.length > 200) throw new AccessError("ชื่อยาวเกินไป", 400);
    const data = await db.transaction(async (tx) => {
      await tx.select({ id: stores.id }).from(stores).where(eq(stores.id, store.id)).for("update");
      const existing = await tx.query.staff.findFirst({ where: and(eq(staff.storeId, store.id), sql`lower(trim(${staff.email})) = ${email}`) });
      if (existing) throw new AccessError("อีเมลนี้อยู่ในรายชื่อร้านแล้ว", 409);
      await consumeWriteQuota(tx, "staff:store:" + store.id, STAFF_WRITE_LIMITS);
      const [created] = await tx.insert(staff).values({ storeId: store.id, email, name, role: body.role, userId: null }).returning();
      return created;
    });
    return NextResponse.json({ success: true, data: { ...staffView(data), userId: null } }, { status: 201, headers: PRIVATE_HEADERS });
  } catch (error) { return writeErrorResponse(error); }
}
