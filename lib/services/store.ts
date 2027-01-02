import "server-only";
import type { User } from "@supabase/supabase-js";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { categories, staff, stores } from "@/db/schema";
import { AccessError } from "@/lib/access-error";
import { lockAccount } from "@/lib/account-lock";
import { notifyAdminNewStore } from "@/lib/admin-notify";
import { verifyTurnstileToken } from "@/lib/anti-bot";
import { getAccessForUser, pgErrorCode } from "@/lib/auth";
import { DEFAULT_STORE_CATEGORIES } from "@/lib/store-defaults";
import {
  PLAN_QUOTA_PRESETS,
  computeSubscriptionState,
  effectiveDailyAiLimit,
  effectiveMaxTables,
  effectiveStoreStatus,
  resolveInitialStoreStatus,
} from "@/lib/store-governance";
import { validateStoreOnboarding } from "@/lib/store-validation";
import { consumeWriteQuota, STORE_CREATE_LIMITS } from "@/lib/write-rate-limit";
import {
  resolveStorefrontPhotoPaths,
  validateImageUrl,
  validatePrivateStoragePath,
  validatePrivateStoragePaths,
} from "@/utils/supabase/storage";

export class AlreadyOwnsStoreError extends AccessError {
  constructor(public store: typeof stores.$inferSelect) {
    super("คุณได้สร้างร้านค้าไปแล้ว กำลังนำทางสู่แดชบอร์ด...", 409);
  }
}

export function ownerStoreView(
  store: typeof stores.$inferSelect,
  now = new Date()
) {
  const storefrontPhotoPaths = resolveStorefrontPhotoPaths(store);
  const sub = computeSubscriptionState(store, now);
  return {
    id: store.id,
    name: store.name,
    slug: store.slug,
    logoUrl: store.logoUrl,
    promptPayNumber: store.promptPayNumber,
    openingTime: store.openingTime,
    closingTime: store.closingTime,
    currency: store.currency,
    status: effectiveStoreStatus(store),
    plan: store.plan ?? "free",
    effectivePlan: sub.effectivePlan,
    maxTables: store.maxTables ?? PLAN_QUOTA_PRESETS.free.maxTables,
    dailyAiLimit: store.dailyAiLimit ?? PLAN_QUOTA_PRESETS.free.dailyAiLimit,
    effectiveMaxTables: effectiveMaxTables(store, now),
    effectiveDailyAiLimit: effectiveDailyAiLimit(
      store,
      PLAN_QUOTA_PRESETS[sub.effectivePlan].dailyAiLimit,
      now
    ),
    subscription: sub,
    contactPhone: store.contactPhone ?? null,
    address: store.address ?? null,
    socialUrl: store.socialUrl ?? null,
    storefrontPhotoPaths,
    storefrontPhotoPath: storefrontPhotoPaths[0] ?? null,
    statusReason: store.statusReason ?? null,
    reviewedAt: store.reviewedAt ?? null,
    subscriptionEndsAt: store.subscriptionEndsAt ?? null,
    createdAt: store.createdAt,
    updatedAt: store.updatedAt,
  };
}

export async function createStoreForUser(user: User, input: unknown) {
  const access = await getAccessForUser(user);
  if (access && access.role !== "owner") {
    throw new AccessError("บัญชีพนักงานไม่สามารถสร้างร้านได้", 403);
  }
  if (access) {
    throw new AlreadyOwnsStoreError(access.store);
  }

  const normalizedInput =
    input && typeof input === "object" && !Array.isArray(input)
      ? {
          ...(input as Record<string, unknown>),
          promptpayNumber:
            (input as Record<string, unknown>).promptpayNumber !== undefined
              ? (input as Record<string, unknown>).promptpayNumber
              : (input as Record<string, unknown>).promptPayNumber,
        }
      : input;

  const {
    name,
    slug,
    promptPayNumber,
    contactPhone,
    address,
    socialUrl,
    openingTime,
    closingTime,
    logoUrl: rawLogoUrl,
    storefrontPhotoPath: rawStorefrontPath,
    storefrontPhotoPaths: rawStorefrontPaths,
  } = validateStoreOnboarding(normalizedInput);
  const logoUrl = validateImageUrl(rawLogoUrl, "restaurant-logos", user.id);
  let storefrontPhotoPaths: string[];
  if (rawStorefrontPaths !== undefined) {
    storefrontPhotoPaths = validatePrivateStoragePaths(rawStorefrontPaths, user.id);
    if (rawStorefrontPath !== undefined) {
      validatePrivateStoragePath(rawStorefrontPath, user.id);
    }
  } else {
    const single = validatePrivateStoragePath(rawStorefrontPath, user.id);
    storefrontPhotoPaths = single ? [single] : [];
  }
  const storefrontPhotoPath = storefrontPhotoPaths[0] ?? null;

  const turnstileToken =
    normalizedInput && typeof normalizedInput === "object" && !Array.isArray(normalizedInput)
      ? (normalizedInput as Record<string, unknown>).turnstileToken
      : undefined;
  await verifyTurnstileToken(turnstileToken);

  // Check if user already owns a store before acquiring transaction lock.
  const existingUserStores = await db
    .select()
    .from(stores)
    .where(eq(stores.ownerId, user.id))
    .limit(1);
  if (existingUserStores.length > 0) {
    throw new AlreadyOwnsStoreError(existingUserStores[0]);
  }

  const existingSlug = await db
    .select({ id: stores.id })
    .from(stores)
    .where(eq(stores.slug, slug))
    .limit(1);
  if (existingSlug.length > 0) {
    throw new AccessError(`URL Slug "${slug}" มีร้านอื่นใช้งานแล้ว โปรดเลือกชื่อ URL ใหม่`, 409);
  }

  const initialStatus = resolveInitialStoreStatus();

  let created: typeof stores.$inferSelect;
  try {
    created = await db.transaction(async (tx) => {
      // Serialize store creation with accepting a staff invitation for this account.
      await lockAccount(tx, user.id);
      if (await getAccessForUser(user, tx)) {
        throw new AccessError("บัญชีนี้มีร้านหรือสิทธิ์พนักงานแล้ว กรุณาโหลดหน้าใหม่", 409);
      }

      await consumeWriteQuota(tx, "store-create:user:" + user.id, STORE_CREATE_LIMITS);

      const [newStore] = await tx
        .insert(stores)
        .values({
          ownerId: user.id,
          name,
          slug,
          logoUrl: logoUrl?.trim() || null,
          promptPayNumber,
          contactPhone,
          address,
          socialUrl,
          storefrontPhotoPath,
          storefrontPhotoPaths,
          openingTime,
          closingTime,
          currency: "THB",
          status: initialStatus,
          plan: "free",
          maxTables: PLAN_QUOTA_PRESETS.free.maxTables,
          dailyAiLimit: PLAN_QUOTA_PRESETS.free.dailyAiLimit,
        })
        .returning();

      const ownerEmail = user.email || `${user.id.slice(0, 8)}@owner.scansip.com`;
      const ownerName =
        user.user_metadata?.full_name ||
        user.user_metadata?.name ||
        (user.email ? user.email.split("@")[0] : "เจ้าของร้าน");

      await tx.insert(staff).values({
        storeId: newStore.id,
        userId: user.id,
        email: ownerEmail,
        name: ownerName,
        role: "owner",
      });

      await tx.insert(categories).values(DEFAULT_STORE_CATEGORIES.map((c) => ({ ...c, storeId: newStore.id })));
      return newStore;
    });
  } catch (error) {
    if (pgErrorCode(error) === "23505") {
      throw new AccessError("URL ร้านนี้มีผู้ใช้งานแล้ว หรือบัญชีนี้มีร้านค้าอยู่แล้ว กรุณาตรวจสอบใหม่", 409);
    }
    throw error;
  }

  if (effectiveStoreStatus(created) === "pending_review") {
    const createdPaths = resolveStorefrontPhotoPaths(created);
    void notifyAdminNewStore({
      id: created.id,
      name: created.name,
      slug: created.slug,
      contactPhone: created.contactPhone,
      address: created.address,
      socialUrl: created.socialUrl,
      storefrontPhotoCount: createdPaths.length,
      hasStorefrontPhoto: createdPaths.length > 0,
      ownerEmail: user.email ?? null,
    });
  }

  return created;
}
