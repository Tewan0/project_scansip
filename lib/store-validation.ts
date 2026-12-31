import "server-only";
import { AccessError } from "@/lib/access-error";
import { UUID_RE } from "@/lib/http";
import { formatStoreSlug, isReservedStoreSlug } from "@/lib/slug";

export function validateStoreSettings(input: unknown) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new AccessError("ข้อมูลตั้งค่าร้านไม่ถูกต้อง", 400);
  const body = input as Record<string, unknown>;
  const values: {
    name?: string;
    slug?: string;
    promptPayNumber?: string | null;
    contactPhone?: string | null;
    address?: string | null;
    socialUrl?: string | null;
    openingTime?: string;
    closingTime?: string;
    currency?: string;
  } = {};
  if (body.name !== undefined) {
    if (typeof body.name !== "string" || !body.name.trim() || body.name.trim().length > 100) throw new AccessError("กรุณาระบุชื่อร้าน 1–100 ตัวอักษร", 400);
    values.name = body.name.trim();
  }
  if (body.slug !== undefined) {
    if (typeof body.slug !== "string" || body.slug.length > 100) throw new AccessError("URL ร้านต้องยาวไม่เกิน 100 ตัวอักษร", 400);
    const slug = formatStoreSlug(body.slug);
    if (!slug) throw new AccessError("กรุณาระบุ URL ร้าน", 400);
    // Reserve the internal store ID namespace, including normalized uppercase input.
    if (UUID_RE.test(slug)) {
      throw new AccessError("URL ร้านไม่สามารถใช้รูปแบบรหัส UUID ได้ กรุณาใช้ชื่อร้านหรือคำอื่น", 400);
    }
    if (isReservedStoreSlug(slug)) {
      throw new AccessError("ชื่อลิงก์นี้ถูกสงวนไว้สำหรับระบบ กรุณาเลือกชื่ออื่น", 400);
    }
    values.slug = slug;
  }
  for (const key of ["openingTime", "closingTime"] as const) {
    if (body[key] === undefined) continue;
    if (typeof body[key] !== "string" || !/^([01]\d|2[0-3]):[0-5]\d$/.test(body[key])) throw new AccessError("กรุณาระบุเวลาเปิดและปิดในรูปแบบ HH:mm", 400);
    values[key] = body[key];
  }
  // Validate the identifier's format only; this does not verify its registered bank account.
  if (body.promptPayNumber !== undefined) {
    if (body.promptPayNumber === null || body.promptPayNumber === "") values.promptPayNumber = null;
    else {
      if (typeof body.promptPayNumber !== "string" || body.promptPayNumber.length > 30) throw new AccessError("หมายเลขพร้อมเพย์ไม่ถูกต้อง", 400);
      const number = body.promptPayNumber.replace(/[\s-]/g, "");
      if (number && !/^(0\d{9}|\d{13}|\d{15})$/.test(number)) throw new AccessError("พร้อมเพย์ต้องเป็นเบอร์โทร 10 หลักขึ้นต้นด้วย 0, เลขประจำตัว 13 หลัก หรือ e-Wallet 15 หลัก", 400);
      values.promptPayNumber = number || null;
    }
  }
  if (body.contactPhone !== undefined) {
    if (body.contactPhone === null || body.contactPhone === "") {
      values.contactPhone = null;
    } else {
      if (typeof body.contactPhone !== "string" || body.contactPhone.length > 100) {
        throw new AccessError("เบอร์ติดต่อร้านไม่ถูกต้อง", 400);
      }
      const trimmed = body.contactPhone.trim();
      if (trimmed.length > 40) {
        throw new AccessError("เบอร์ติดต่อร้านต้องยาวไม่เกิน 40 ตัวอักษร", 400);
      }
      values.contactPhone = trimmed || null;
    }
  }
  if (body.address !== undefined) {
    if (body.address === null || body.address === "") {
      values.address = null;
    } else {
      if (typeof body.address !== "string" || body.address.length > 600) {
        throw new AccessError("ที่อยู่ร้านต้องยาวไม่เกิน 300 ตัวอักษร", 400);
      }
      const trimmed = body.address.trim();
      if (trimmed.length > 300) {
        throw new AccessError("ที่อยู่ร้านต้องยาวไม่เกิน 300 ตัวอักษร", 400);
      }
      values.address = trimmed || null;
    }
  }
  if (body.socialUrl !== undefined) {
    if (body.socialUrl === null || body.socialUrl === "") {
      values.socialUrl = null;
    } else {
      if (typeof body.socialUrl !== "string" || body.socialUrl.length > 600) {
        throw new AccessError("ลิงก์เพจร้านหรือแผนที่ต้องขึ้นต้นด้วย https://", 400);
      }
      const trimmed = body.socialUrl.trim();
      if (!trimmed) {
        values.socialUrl = null;
      } else {
        if (trimmed.length > 300) {
          throw new AccessError("ลิงก์เพจร้านหรือแผนที่ต้องยาวไม่เกิน 300 ตัวอักษร", 400);
        }
        let parsed: URL;
        try {
          parsed = new URL(trimmed);
        } catch {
          throw new AccessError("ลิงก์เพจร้านหรือแผนที่ต้องขึ้นต้นด้วย https://", 400);
        }
        if (parsed.protocol !== "https:" || !parsed.hostname) {
          throw new AccessError("ลิงก์เพจร้านหรือแผนที่ต้องขึ้นต้นด้วย https://", 400);
        }
        values.socialUrl = trimmed;
      }
    }
  }
  if (body.currency !== undefined) {
    if (body.currency !== "THB") throw new AccessError("ระบบรองรับสกุลเงินบาท (THB) เท่านั้น", 400);
    values.currency = "THB";
  }
  return values;
}

// Onboarding uses the same field rules as settings, with required fields and defaults.
export function validateStoreOnboarding(input: unknown) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new AccessError("ข้อมูลร้านไม่ถูกต้อง", 400);
  const body = input as Record<string, unknown>;
  const fields = validateStoreSettings({
    name: body.name ?? "",
    promptPayNumber: body.promptpayNumber,
    contactPhone: body.contactPhone,
    address: body.address,
    socialUrl: body.socialUrl,
    openingTime: body.openingTime === undefined ? "08:00" : body.openingTime,
    closingTime: body.closingTime === undefined ? "18:00" : body.closingTime,
  });
  const name = fields.name!;
  let rawSlug = body.slug;
  if (rawSlug === undefined || (typeof rawSlug === "string" && !rawSlug.trim())) {
    rawSlug = formatStoreSlug(name) || "store-" + Math.random().toString(36).substring(2, 7);
  }
  // Validate after generation as well, so every stored slug fits customer routes.
  const slug = validateStoreSettings({ slug: rawSlug }).slug!;
  return {
    name,
    slug,
    promptPayNumber: fields.promptPayNumber ?? null,
    contactPhone: fields.contactPhone ?? null,
    address: fields.address ?? null,
    socialUrl: fields.socialUrl ?? null,
    openingTime: fields.openingTime!,
    closingTime: fields.closingTime!,
    logoUrl: body.logoUrl,
    storefrontPhotoPath: body.storefrontPhotoPath,
    storefrontPhotoPaths: body.storefrontPhotoPaths,
  };
}
