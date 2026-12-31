import { NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { and, desc, eq } from "drizzle-orm";
import { db } from "@/db";
import { menuItems, categories } from "@/db/schema";
import { getStoreBySlugOrId } from "@/utils/store";
import { AccessError } from "@/lib/access-error";
import { requireStoreAccess, apiError } from "@/lib/auth";
import { createRequestContext } from "@/lib/observability";
import { PRIVATE_HEADERS } from "@/lib/http";
import { cleanupFailedMenuUpload } from "@/lib/menu-upload-cleanup";
import { validateCategory, validateDescription, validateName, validatePrice } from "@/lib/menu-validation";
import { normalizeMenuOptionGroups, validateMenuOptionGroups, type MenuOptionGroup } from "@/lib/menu-options";
import { validateImageUrl } from "@/utils/supabase/storage";
import { uploadStorageFile } from "@/utils/supabase/storage-io";
import { readLimitedForm, readLimitedJson, MENU_BODY_BYTES } from "@/lib/request-body";
import { reserveUploadQuota, validateImageUpload } from "@/lib/upload-policy";
import { assertStoreAllowsCustomerAccess, assertStoreAllowsOwnerDashboardWrite } from "@/lib/store-governance";
import { writeErrorResponse } from "@/lib/write-rate-limit";
import { assertSameOrigin } from "@/lib/request-origin";

const MAX_MENU_ITEMS = 500;

export async function GET(req: Request) {
  const ctx = createRequestContext(req, "/api/menu");
  try {
    const storeParam = new URL(req.url).searchParams.get("store");
    const store = storeParam ? await getStoreBySlugOrId(storeParam) : (await requireStoreAccess(["owner", "cashier", "kitchen"])).store;
    if (!store) throw new AccessError("ไม่พบร้านค้า", 404);
    if (storeParam) assertStoreAllowsCustomerAccess(store);
    const items = await db.query.menuItems.findMany({
      where: eq(menuItems.storeId, store.id), with: { category: true }, orderBy: [desc(menuItems.createdAt)], limit: MAX_MENU_ITEMS,
    });
    return NextResponse.json(
      { success: true, data: items.map((item) => ({ ...item, optionGroups: normalizeMenuOptionGroups(item.optionGroups) })) },
      storeParam ? undefined : { headers: PRIVATE_HEADERS }
    );
  } catch (error) { return apiError(error, ctx); }
}

export async function POST(req: Request) {
  const ctx = createRequestContext(req, "/api/menu");
  try {
    assertSameOrigin(req);
    const { store, user } = await requireStoreAccess(["owner"]);
    assertStoreAllowsOwnerDashboardWrite(store);
    let body: Record<string, unknown>;
    let image: FormDataEntryValue | null = null;
    let isMultipart = false;
    if (req.headers.get("content-type")?.toLowerCase().startsWith("multipart/form-data")) {
      isMultipart = true;
      const form = await readLimitedForm(req);
      body = Object.fromEntries(form.entries());
      const available = form.get("isAvailable");
      if (available !== null && available !== "true" && available !== "false") throw new AccessError("สถานะเมนูไม่ถูกต้อง", 400);
      body.isAvailable = available === null ? undefined : available === "true";
      image = form.get("image");
    } else {
      body = await readLimitedJson(req, MENU_BODY_BYTES);
    }
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new AccessError("ข้อมูลเมนูไม่ถูกต้อง", 400);
    const description = validateDescription(body.description);
    const name = validateName(body.name);
    const price = validatePrice(body.price);
    let optionGroups: MenuOptionGroup[] = [];
    if (body.optionGroups !== undefined && body.optionGroups !== null) {
      if (isMultipart) {
        if (typeof body.optionGroups !== "string") throw new AccessError("รูปแบบตัวเลือกเมนูไม่ถูกต้อง", 400);
        if (body.optionGroups.trim() !== "") {
          let parsed: unknown;
          try {
            parsed = JSON.parse(body.optionGroups);
          } catch {
            throw new AccessError("รูปแบบตัวเลือกเมนูไม่ถูกต้อง", 400);
          }
          optionGroups = validateMenuOptionGroups(parsed);
        }
      } else {
        optionGroups = validateMenuOptionGroups(body.optionGroups);
      }
    }
    const categoryId = await validateCategory(body.categoryId, store.id);
    const category = categoryId ? await db.query.categories.findFirst({ where: and(eq(categories.id, categoryId), eq(categories.storeId, store.id)) }) : null;
    if (body.isAvailable !== undefined && typeof body.isAvailable !== "boolean") throw new AccessError("สถานะเมนูไม่ถูกต้อง", 400);
    let imageUrl = validateImageUrl(body.imageUrl, "menu-photos", user.id);
    let uploadedPath: string | null = null;
    if (image !== null) {
      await reserveUploadQuota(user.id);
      const validated = await validateImageUpload(image);
      const path = `${user.id}/${randomUUID()}.${validated.extension}`;
      try {
        imageUrl = await uploadStorageFile("menu-photos", path, validated.bytes, validated.file.type);
      } catch {
        throw new AccessError("อัปโหลดรูปไม่สำเร็จ กรุณาลองอีกครั้ง", 503);
      }
      uploadedPath = path;
    }
    let created;
    try {
      const [item] = await db.insert(menuItems).values({
        storeId: store.id, name, price, categoryId,
        description,
        imageUrl,
        isAvailable: body.isAvailable ?? true,
        optionGroups,
      }).returning();
      created = item;
    } catch (error) {
      if (uploadedPath && imageUrl) await cleanupFailedMenuUpload(uploadedPath, imageUrl, store.id);
      throw error;
    }
    return NextResponse.json(
      { success: true, data: { ...created, optionGroups: normalizeMenuOptionGroups(created.optionGroups), category } },
      { status: 201, headers: PRIVATE_HEADERS }
    );
  } catch (error) { return writeErrorResponse(error, ctx); }
}
