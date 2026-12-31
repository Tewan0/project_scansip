import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { stores } from "@/db/schema";
import { AccessError } from "@/lib/access-error";
import { requireStoreAccess, requireUser, apiError, safeErrorMeta, pgErrorCode } from "@/lib/auth";
import { PRIVATE_HEADERS } from "@/lib/http";
import { createRequestContext, logAuditEvent } from "@/lib/observability";
import { validateStoreSettings } from "@/lib/store-validation";
import { assertStoreAllowsCustomerAccess, assertStoreAllowsOwnerDashboardWrite } from "@/lib/store-governance";
import { createStoreForUser, ownerStoreView } from "@/lib/services/store";
import { writeErrorResponse } from "@/lib/write-rate-limit";
import {
  createSignedStorageUrl,
  deletePrivateStorageFile,
  deleteStorageFile,
  validateImageUrl,
  validatePrivateStoragePath,
} from "@/utils/supabase/storage";
import { getStoreBySlugOrId } from "@/utils/store";
import { assertSameOrigin } from "@/lib/request-origin";
import { readLimitedJson, STORE_BODY_BYTES } from "@/lib/request-body";

// GET /api/store - ดึงข้อมูลร้านค้าปัจจุบัน หรือค้นหาจาก slug/id
export async function GET(req: Request) {
  const ctx = createRequestContext(req, "/api/store");
  try {
    const { searchParams } = new URL(req.url);
    const storeParam = searchParams.get("store");

    if (storeParam) {
      const foundStore = await getStoreBySlugOrId(storeParam);
      if (!foundStore) {
        return NextResponse.json({ success: false, error: "Store not found" }, { status: 404, headers: PRIVATE_HEADERS });
      }
      assertStoreAllowsCustomerAccess(foundStore);
      // Keep payment identifiers (promptPayNumber) off the unauthenticated store lookup;
      // active tables receive it from the QR-authenticated /api/customer/session endpoint.
      return NextResponse.json({
        success: true,
        data: {
          id: foundStore.id,
          name: foundStore.name,
          slug: foundStore.slug,
          logoUrl: foundStore.logoUrl,
          openingTime: foundStore.openingTime,
          closingTime: foundStore.closingTime,
          currency: foundStore.currency,
        },
      });
    }

    const { store } = await requireStoreAccess(["owner"]);
    const storefrontPhotoUrl = store.storefrontPhotoPath
      ? await createSignedStorageUrl("store-verifications", store.storefrontPhotoPath, 300)
      : null;
    return NextResponse.json(
      { success: true, data: { ...ownerStoreView(store), storefrontPhotoUrl } },
      { headers: PRIVATE_HEADERS }
    );
  } catch (error) { return apiError(error, ctx); }
}

// POST /api/store - สร้างร้านค้าใหม่ (สำหรับ Onboarding ร้านค้าใหม่)
export async function POST(req: Request) {
  const ctx = createRequestContext(req, "/api/store");
  try {
    assertSameOrigin(req);
    const user = await requireUser();
    const body = await readLimitedJson(req, STORE_BODY_BYTES);
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      throw new AccessError("ข้อมูลคำขอไม่ถูกต้อง", 400);
    }
    const created = await createStoreForUser(user, body);
    logAuditEvent("store.created", {
      requestId: ctx.requestId,
      storeId: created.id,
      actorId: user.id,
      targetId: created.id,
    });
    return NextResponse.json({ success: true, data: ownerStoreView(created) }, { status: 201, headers: PRIVATE_HEADERS });
  } catch (error) { return writeErrorResponse(error, ctx); }
}

// PUT /api/store - บันทึกการตั้งค่าร้านค้า (ชื่อร้าน, เบอร์พร้อมเพย์, เวลาเปิด-ปิด, โลโก้, slug)
export async function PUT(req: Request) {
  const ctx = createRequestContext(req, "/api/store");
  try {
    assertSameOrigin(req);
    const { store, user } = await requireStoreAccess(["owner"]);
    assertStoreAllowsOwnerDashboardWrite(store);
    const body = await readLimitedJson(req, STORE_BODY_BYTES);
    const values = validateStoreSettings(body);
    const logoUrl = body.logoUrl === undefined ? undefined
      : validateImageUrl(body.logoUrl, "restaurant-logos", user.id, store.logoUrl);
    const storefrontPhotoPath = body.storefrontPhotoPath === undefined ? undefined
      : validatePrivateStoragePath(body.storefrontPhotoPath, user.id, store.storefrontPhotoPath);
    if (values.slug !== undefined && values.slug !== store.slug) {
      const existing = await db.query.stores.findFirst({ where: eq(stores.slug, values.slug) });
      if (existing && existing.id !== store.id) throw new AccessError("URL ร้านนี้มีผู้ใช้งานแล้ว กรุณาเลือกชื่อใหม่", 409);
    }
    // Patch supplied fields only, so saving one setting does not restore stale values.
    const [updatedStore] = await db.update(stores).set({
      ...values,
      ...(logoUrl !== undefined ? { logoUrl } : {}),
      ...(storefrontPhotoPath !== undefined ? { storefrontPhotoPath } : {}),
      updatedAt: new Date(),
    }).where(eq(stores.id, store.id)).returning();
    if (!updatedStore) throw new AccessError("ไม่พบร้านค้า", 404);

    // The saved record must point to the replacement before removing the old file.
    // Cleanup failure must not turn a successful settings save into a failed response.
    if (logoUrl !== undefined && store.logoUrl && store.logoUrl !== logoUrl) {
      try { await deleteStorageFile(store.logoUrl, "restaurant-logos", user.id); }
      catch (error) { console.error("Store logo cleanup failed:", safeErrorMeta(error)); }
    }
    if (storefrontPhotoPath !== undefined && store.storefrontPhotoPath && store.storefrontPhotoPath !== storefrontPhotoPath) {
      try { await deletePrivateStorageFile(store.storefrontPhotoPath, "store-verifications", user.id); }
      catch (error) { console.error("Storefront photo cleanup failed:", safeErrorMeta(error)); }
    }

    logAuditEvent("store.updated", {
      requestId: ctx.requestId,
      storeId: store.id,
      actorId: user.id,
      targetId: updatedStore.id,
      detail: {
        updatedFields: [
          ...Object.keys(values),
          ...(logoUrl !== undefined ? ["logoUrl"] : []),
          ...(storefrontPhotoPath !== undefined ? ["storefrontPhotoPath"] : []),
        ],
      },
    });

    const storefrontPhotoUrl = updatedStore.storefrontPhotoPath
      ? await createSignedStorageUrl("store-verifications", updatedStore.storefrontPhotoPath, 300)
      : null;

    return NextResponse.json(
      { success: true, data: { ...ownerStoreView(updatedStore), storefrontPhotoUrl } },
      { headers: PRIVATE_HEADERS }
    );
  } catch (error) {
    if (pgErrorCode(error) === "23505") {
      return NextResponse.json(
        { success: false, error: "URL ร้านนี้มีผู้ใช้งานแล้ว กรุณาเลือกชื่อใหม่" },
        { status: 409, headers: { ...PRIVATE_HEADERS, "X-Request-Id": ctx.requestId } }
      );
    }
    return apiError(error, ctx);
  }
}
