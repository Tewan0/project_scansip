import { NextResponse } from "next/server";
import { db } from "@/db";
import { categories } from "@/db/schema";
import { asc, eq } from "drizzle-orm";
import { getStoreBySlugOrId } from "@/utils/store";
import { requireStoreAccess, apiError, AccessError } from "@/lib/auth";
import { createRequestContext } from "@/lib/observability";
import { PRIVATE_HEADERS } from "@/lib/http";
import { validateName } from "@/lib/menu-validation";
import { assertSameOrigin } from "@/lib/request-origin";
import { readLimitedJson, CATEGORY_BODY_BYTES } from "@/lib/request-body";
import { assertStoreAllowsCustomerAccess, assertStoreAllowsOwnerDashboardWrite } from "@/lib/store-governance";
import { consumeWriteQuota, CATEGORY_WRITE_LIMITS, writeErrorResponse } from "@/lib/write-rate-limit";

const MAX_CATEGORIES = 200;

export async function GET(req: Request) {
  const ctx = createRequestContext(req, "/api/categories");
  try {
    const storeParam = new URL(req.url).searchParams.get("store");
    const store = storeParam ? await getStoreBySlugOrId(storeParam) : (await requireStoreAccess(["owner", "cashier", "kitchen"])).store;
    if (!store) throw new AccessError("ไม่พบร้านค้า", 404);
    if (storeParam) assertStoreAllowsCustomerAccess(store);
    const data = await db.select().from(categories).where(eq(categories.storeId, store.id)).orderBy(asc(categories.sortOrder)).limit(MAX_CATEGORIES);
    return NextResponse.json({ success: true, data }, storeParam ? undefined : { headers: PRIVATE_HEADERS });
  } catch (error) { return apiError(error, ctx); }
}
export async function POST(req: Request) {
  const ctx = createRequestContext(req, "/api/categories");
  try {
    assertSameOrigin(req);
    const { store } = await requireStoreAccess(["owner"]);
    assertStoreAllowsOwnerDashboardWrite(store);
    const body = await readLimitedJson(req, CATEGORY_BODY_BYTES);
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new AccessError("ข้อมูลคำขอไม่ถูกต้อง", 400);
    const name = validateName(body.name);
    const sortOrder = Number.isInteger(body.sortOrder) ? body.sortOrder : 0;
    const category = await db.transaction(async (tx) => {
      await consumeWriteQuota(tx, "categories:store:" + store.id, CATEGORY_WRITE_LIMITS);
      const [created] = await tx.insert(categories).values({ storeId: store.id, name, sortOrder }).returning();
      return created;
    });
    return NextResponse.json({ success: true, data: category }, { status: 201, headers: PRIVATE_HEADERS });
  } catch (error) { return writeErrorResponse(error, ctx); }
}
