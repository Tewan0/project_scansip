import "server-only";
import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { categories, menuItems } from "@/db/schema";
import { AccessError } from "@/lib/access-error";
import { safeErrorMeta } from "@/lib/auth";
import { cleanupFailedMenuUpload } from "@/lib/menu-upload-cleanup";
import { validateCategory, validateDescription, validateName, validatePrice } from "@/lib/menu-validation";
import { normalizeMenuOptionGroups, validateMenuOptionGroups, type MenuOptionGroup } from "@/lib/menu-options";
import { checkFormSize } from "@/lib/request-body";
import { reserveUploadQuota, validateImageUpload } from "@/lib/upload-policy";
import { deleteStorageFile, validateImageUrl } from "@/utils/supabase/storage";
import { uploadStorageFile } from "@/utils/supabase/storage-io";

async function findCategory(categoryId: string | null, storeId: string) {
  if (!categoryId) return null;
  return (await db.query.categories.findFirst({
    where: and(eq(categories.id, categoryId), eq(categories.storeId, storeId)),
  })) ?? null;
}

export async function deleteMenuItemForStore(storeId: string, userId: string, menuItemId: string) {
  const [item] = await db
    .delete(menuItems)
    .where(and(eq(menuItems.id, menuItemId), eq(menuItems.storeId, storeId)))
    .returning();
  if (!item) throw new AccessError("ไม่พบเมนูในร้านนี้", 404);
  await deleteStorageFile(item.imageUrl, "menu-photos", userId).catch((error) => {
    console.error("Menu image cleanup failed:", safeErrorMeta(error));
  });
  return item;
}

export async function patchMenuItemForStore(
  storeId: string,
  userId: string,
  menuItemId: string,
  body: Record<string, unknown>
) {
  const item = await db.query.menuItems.findFirst({
    where: and(eq(menuItems.id, menuItemId), eq(menuItems.storeId, storeId)),
  });
  if (!item) throw new AccessError("ไม่พบเมนูในร้านนี้", 404);

  const values: Partial<typeof menuItems.$inferInsert> = { updatedAt: new Date() };
  if (body.name !== undefined) values.name = validateName(body.name);
  if (body.price !== undefined) values.price = validatePrice(body.price);
  if (body.categoryId !== undefined) values.categoryId = await validateCategory(body.categoryId, storeId);
  if (body.description !== undefined) values.description = validateDescription(body.description);
  if (body.imageUrl !== undefined) values.imageUrl = validateImageUrl(body.imageUrl, "menu-photos", userId, item.imageUrl);
  if (body.isAvailable !== undefined) {
    if (typeof body.isAvailable !== "boolean") throw new AccessError("สถานะเมนูไม่ถูกต้อง", 400);
    values.isAvailable = body.isAvailable;
  }
  if (body.optionGroups !== undefined) {
    values.optionGroups = validateMenuOptionGroups(body.optionGroups);
  }

  const [updated] = await db
    .update(menuItems)
    .set(values)
    .where(and(eq(menuItems.id, menuItemId), eq(menuItems.storeId, storeId)))
    .returning();
  if (!updated) throw new AccessError("ไม่พบเมนูในร้านนี้ กรุณาโหลดรายการใหม่", 404);

  if (body.imageUrl !== undefined && updated.imageUrl !== item.imageUrl) {
    await deleteStorageFile(item.imageUrl, "menu-photos", userId).catch((error) => {
      console.error("Menu image cleanup failed:", safeErrorMeta(error));
    });
  }
  const category = await findCategory(updated.categoryId, storeId);
  return { ...updated, optionGroups: normalizeMenuOptionGroups(updated.optionGroups), category };
}

export async function updateMenuItemFromFormForStore(
  storeId: string,
  userId: string,
  menuItemId: string,
  form: FormData
) {
  const item = await db.query.menuItems.findFirst({
    where: and(eq(menuItems.id, menuItemId), eq(menuItems.storeId, storeId)),
  });
  if (!item) throw new AccessError("ไม่พบเมนูในร้านนี้", 404);

  checkFormSize(form);
  const description = validateDescription(form.get("description"));
  const name = validateName(form.get("name"));
  const price = validatePrice(form.get("unitPrice") ?? form.get("price"));
  const rawOptionGroups = form.get("optionGroups");
  let optionGroups: MenuOptionGroup[] | undefined;
  if (rawOptionGroups !== null) {
    if (typeof rawOptionGroups !== "string") {
      throw new AccessError("รูปแบบตัวเลือกเมนูไม่ถูกต้อง", 400);
    }
    if (rawOptionGroups.trim() === "") {
      optionGroups = [];
    } else {
      let parsed: unknown;
      try {
        parsed = JSON.parse(rawOptionGroups);
      } catch {
        throw new AccessError("รูปแบบตัวเลือกเมนูไม่ถูกต้อง", 400);
      }
      optionGroups = validateMenuOptionGroups(parsed);
    }
  }
  const categoryId = await validateCategory(form.get("categoryId") === "none" ? null : form.get("categoryId"), storeId);
  const category = await findCategory(categoryId, storeId);

  let imageUrl = form.get("removeImage") === "true" ? null : item.imageUrl;
  let uploadedPath: string | null = null;
  const file = form.get("image") || form.get("file") || form.get("photo");
  // An empty unnamed file is the browser's unselected file input.
  if (file !== null && !(file instanceof File && !file.size && !file.name)) {
    await reserveUploadQuota(userId);
    const validated = await validateImageUpload(file);
    const path = `${userId}/${randomUUID()}.${validated.extension}`;
    try {
      imageUrl = await uploadStorageFile("menu-photos", path, validated.bytes, validated.file.type);
    } catch {
      throw new AccessError("อัปโหลดรูปไม่สำเร็จ กรุณาลองอีกครั้ง", 503);
    }
    uploadedPath = path;
  }

  let updated: typeof menuItems.$inferSelect;
  try {
    const [saved] = await db
      .update(menuItems)
      .set({
        name,
        price,
        categoryId,
        imageUrl,
        description,
        isAvailable: ["true", "on", "1"].includes(String(form.get("isAvailable"))),
        ...(optionGroups !== undefined ? { optionGroups } : {}),
        updatedAt: new Date(),
      })
      .where(and(eq(menuItems.id, item.id), eq(menuItems.storeId, storeId)))
      .returning();
    if (!saved) throw new AccessError("ไม่พบเมนูในร้านนี้ กรุณาโหลดรายการใหม่", 404);
    updated = saved;
  } catch (error) {
    if (uploadedPath && imageUrl) await cleanupFailedMenuUpload(uploadedPath, imageUrl, storeId);
    throw error;
  }

  if (imageUrl !== item.imageUrl) {
    await deleteStorageFile(item.imageUrl, "menu-photos", userId).catch((error) => {
      console.error("Menu image cleanup failed:", safeErrorMeta(error));
    });
  }
  return { ...updated, optionGroups: normalizeMenuOptionGroups(updated.optionGroups), category };
}
