import "server-only";
import { MENU_DESCRIPTION_MAX_LENGTH, MENU_DESCRIPTION_LENGTH_ERROR } from "@/lib/menu-fields";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { categories } from "@/db/schema";
import { AccessError } from "@/lib/auth";
import { UUID_RE } from "@/lib/http";
import { parseBaht } from "@/lib/payments";

export async function validateCategory(categoryId: unknown, storeId: string) {
  if (categoryId === null || categoryId === "" || categoryId === undefined) return null;
  if (typeof categoryId !== "string" || !UUID_RE.test(categoryId)) throw new AccessError("หมวดหมู่ไม่ถูกต้อง", 400);
  const category = await db.query.categories.findFirst({ where: and(eq(categories.id, categoryId), eq(categories.storeId, storeId)) });
  if (!category) throw new AccessError("ไม่พบหมวดหมู่ในร้านนี้", 400);
  return category.id;
}

export function validatePrice(value: unknown) {
  const raw = typeof value === "number"
    ? (Number.isFinite(value) && value >= 0 ? String(value) : "")
    : typeof value === "string"
      ? value
      : "";
  const cents = parseBaht(raw);
  if (cents === null) throw new AccessError("ราคาไม่ถูกต้อง", 400);
  return (cents / 100).toFixed(2);
}

export function validateName(value: unknown) {
  if (typeof value !== "string" || !value.trim() || value.length > 200) throw new AccessError("กรุณาระบุชื่อไม่เกิน 200 ตัวอักษร", 400);
  return value.trim();
}

export function validateDescription(value: unknown) {
  if (value === null || value === undefined) return null;
  if (typeof value !== "string") throw new AccessError("คำอธิบายเมนูต้องเป็นข้อความ", 400);
  if (value.length > MENU_DESCRIPTION_MAX_LENGTH) throw new AccessError(MENU_DESCRIPTION_LENGTH_ERROR, 400);
  return value.trim() || null;
}
