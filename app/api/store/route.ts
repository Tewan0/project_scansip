import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { stores } from "@/db/schema";
import { AccessError } from "@/lib/access-error";
import { requireStoreAccess, requireUser, apiError, safeErrorMeta, pgErrorCode } from "@/lib/auth";
import { PRIVATE_HEADERS } from "@/lib/http";
import { createRequestContext, logAuditEvent } from "@/lib/observability";
import { validateStoreSettings } from "@/lib/store-validation";
import {
  PLAN_QUOTA_PRESETS,
  assertStoreAllowsCustomerAccess,
  assertStoreAllowsOwnerDashboardWrite,
  effectiveDailyAiLimit,
  resolveEffectivePlan,
} from "@/lib/store-governance";
import { createStoreForUser, ownerStoreView } from "@/lib/services/store";
import { writeErrorResponse } from "@/lib/write-rate-limit";
import {
  createSignedStorageUrl,
  deleteStorageFile,
  isValidPrivateStoragePath,
  removeStoragePaths,
  resolveStorefrontPhotoPaths,
  validateImageUrl,
  validatePrivateStoragePath,
  validatePrivateStoragePaths,
} from "@/utils/supabase/storage";
import { getStoreBySlugOrId } from "@/utils/store";
import { assertSameOrigin } from "@/lib/request-origin";
import { readLimitedJson, STORE_BODY_BYTES } from "@/lib/request-body";

async function signStorefrontPhotos(paths: readonly string[]) {
  if (paths.length === 0) {
    return { storefrontPhotoUrls: [] as string[], storefrontPhotoUrl: null as string | null };
  }
  const signed = await Promise.all(
    paths.map((filePath) => createSignedStorageUrl("store-verifications", filePath, 300))
  );
  const storefrontPhotoUrls = signed.filter(
    (url): url is string => typeof url === "string" && url.length > 0
  );
  return {
    storefrontPhotoUrls,
    storefrontPhotoUrl: storefrontPhotoUrls[0] ?? null,
  };
}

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
      const effectivePlan = resolveEffectivePlan(foundStore);
      const aiEnabled =
        effectiveDailyAiLimit(
          foundStore,
          PLAN_QUOTA_PRESETS[effectivePlan].dailyAiLimit
        ) > 0;
      // Keep payment identifiers (promptPayNumber) and billing details off the unauthenticated store lookup;
      // active tables receive PromptPay from the QR-authenticated /api/customer/session endpoint.
      return NextResponse.json(
        {
          success: true,
          data: {
            id: foundStore.id,
            name: foundStore.name,
            slug: foundStore.slug,
            logoUrl: foundStore.logoUrl,
            openingTime: foundStore.openingTime,
            closingTime: foundStore.closingTime,
            currency: foundStore.currency,
            aiEnabled,
          },
        },
        { headers: PRIVATE_HEADERS }
      );
    }

    const { store } = await requireStoreAccess(["owner"]);
    const view = ownerStoreView(store);
    const { storefrontPhotoUrls, storefrontPhotoUrl } = await signStorefrontPhotos(view.storefrontPhotoPaths);
    return NextResponse.json(
      { success: true, data: { ...view, storefrontPhotoUrls, storefrontPhotoUrl } },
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
    const previousStorefrontPaths = resolveStorefrontPhotoPaths(store);
    let nextStorefrontPaths: string[] | undefined;
    if (body.storefrontPhotoPaths !== undefined) {
      nextStorefrontPaths = validatePrivateStoragePaths(
        body.storefrontPhotoPaths,
        user.id,
        previousStorefrontPaths
      );
      if (body.storefrontPhotoPath !== undefined) {
        const existingMatch =
          typeof body.storefrontPhotoPath === "string" &&
          previousStorefrontPaths.includes(body.storefrontPhotoPath)
            ? body.storefrontPhotoPath
            : store.storefrontPhotoPath;
        validatePrivateStoragePath(body.storefrontPhotoPath, user.id, existingMatch);
      }
    } else if (body.storefrontPhotoPath !== undefined) {
      const single = validatePrivateStoragePath(
        body.storefrontPhotoPath,
        user.id,
        store.storefrontPhotoPath
      );
      nextStorefrontPaths = single ? [single] : [];
    }
    if (values.slug !== undefined && values.slug !== store.slug) {
      const existing = await db.query.stores.findFirst({ where: eq(stores.slug, values.slug) });
      if (existing && existing.id !== store.id) throw new AccessError("URL ร้านนี้มีผู้ใช้งานแล้ว กรุณาเลือกชื่อใหม่", 409);
    }
    // Patch supplied fields only, so saving one setting does not restore stale values.
    const [updatedStore] = await db.update(stores).set({
      ...values,
      ...(logoUrl !== undefined ? { logoUrl } : {}),
      ...(nextStorefrontPaths !== undefined
        ? {
            storefrontPhotoPaths: nextStorefrontPaths,
            storefrontPhotoPath: nextStorefrontPaths[0] ?? null,
          }
        : {}),
      updatedAt: new Date(),
    }).where(eq(stores.id, store.id)).returning();
    if (!updatedStore) throw new AccessError("ไม่พบร้านค้า", 404);

    // The saved record must point to the replacement before removing the old file.
    // Cleanup failure must not turn a successful settings save into a failed response.
    if (logoUrl !== undefined && store.logoUrl && store.logoUrl !== logoUrl) {
      try { await deleteStorageFile(store.logoUrl, "restaurant-logos", user.id); }
      catch (error) { console.error("Store logo cleanup failed:", safeErrorMeta(error)); }
    }
    if (nextStorefrontPaths !== undefined) {
      const nextSet = new Set(nextStorefrontPaths);
      const removedPaths = previousStorefrontPaths.filter(
        (path) => !nextSet.has(path) && isValidPrivateStoragePath(path, user.id)
      );
      if (removedPaths.length > 0) {
        try { await removeStoragePaths("store-verifications", removedPaths); }
        catch (error) { console.error("Storefront photo cleanup failed:", safeErrorMeta(error)); }
      }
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
          ...(nextStorefrontPaths !== undefined ? ["storefrontPhotoPaths", "storefrontPhotoPath"] : []),
        ],
      },
    });

    const view = ownerStoreView(updatedStore);
    const { storefrontPhotoUrls, storefrontPhotoUrl } = await signStorefrontPhotos(view.storefrontPhotoPaths);

    return NextResponse.json(
      { success: true, data: { ...view, storefrontPhotoUrls, storefrontPhotoUrl } },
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
