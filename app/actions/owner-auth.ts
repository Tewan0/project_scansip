"use server";

import { createClient } from "@/utils/supabase/server";
import { redirect } from "next/navigation";
import { headers } from "next/headers";
import { db } from "@/db";
import { stores } from "@/db/schema";
import { eq } from "drizzle-orm";
import { AccessError } from "@/lib/access-error";
import { requireUser, safeErrorMeta } from "@/lib/auth";
import { validateStoreSettings } from "@/lib/store-validation";
import { AlreadyOwnsStoreError, createStoreForUser, ownerStoreView } from "@/lib/services/store";

export interface CreateStoreInput {
  name: string;
  slug: string;
  promptpayNumber?: string | null;
  contactPhone?: string | null;
  address?: string | null;
  socialUrl?: string | null;
  storefrontPhotoPath?: string | null;
  storefrontPhotoPaths?: string[];
  openingTime?: string;
  closingTime?: string;
  logoUrl?: string | null;
  turnstileToken?: string;
}

function resolveOAuthOrigin(headersList: { get(name: string): string | null }): string | null {
  const configured = process.env.APP_ORIGIN?.trim();
  if (configured) {
    try {
      const parsed = new URL(configured);
      if (parsed.protocol === "https:" || parsed.protocol === "http:") return parsed.origin;
    } catch {
      return null;
    }
    return null;
  }
  // Never trust arbitrary X-Forwarded-Host / X-Forwarded-Proto headers for OAuth redirects.
  const rawHost = headersList.get("host")?.trim();
  if (!rawHost || /[/\\@?#,\s]/.test(rawHost)) return null;
  const host = rawHost === "0.0.0.0" || rawHost.startsWith("0.0.0.0:")
    ? "localhost" + rawHost.slice("0.0.0.0".length)
    : rawHost;
  try {
    const probe = new URL("https://" + host);
    const localHost = probe.hostname === "localhost" || probe.hostname === "127.0.0.1" || probe.hostname === "[::1]";
    const proto = process.env.NODE_ENV === "development" || localHost ? "http" : "https";
    return new URL(`${proto}://${host}`).origin;
  } catch {
    return null;
  }
}

/**
 * Initiates Google OAuth; the callback resolves the role from current store records.
 */
export async function signInWithGoogleOwner() {
  const supabase = await createClient();
  const headersList = await headers();
  const origin = resolveOAuthOrigin(headersList);
  if (!origin) {
    return { success: false, error: "ไม่สามารถยืนยันที่อยู่เว็บไซต์สำหรับเข้าสู่ระบบได้" };
  }

  const { data, error } = await supabase.auth.signInWithOAuth({
    provider: "google",
    options: {
      redirectTo: `${origin}/auth/callback`,
      queryParams: {
        access_type: "offline",
        prompt: "select_account",
      },
    },
  });

  if (error) {
    console.error("Google OAuth initiation error:", safeErrorMeta(error));
    return { success: false, error: "ไม่สามารถเริ่มเข้าสู่ระบบด้วย Google ได้ กรุณาลองใหม่" };
  }

  if (data?.url) {
    redirect(data.url);
  }

  return { success: false, error: "Failed to generate OAuth redirect URL" };
}

/**
 * Checks if a store URL slug is available
 */
export async function checkSlugAvailability(slug: string) {
  try {
    await requireUser();
    const { slug: cleanSlug } = validateStoreSettings({ slug: slug ?? "" });
    if (!cleanSlug) throw new AccessError("กรุณาระบุชื่อ URL ร้านค้า", 400);

    const existing = await db
      .select({ id: stores.id })
      .from(stores)
      .where(eq(stores.slug, cleanSlug))
      .limit(1);

    return { available: existing.length === 0, slug: cleanSlug };
  } catch (error) {
    console.error("checkSlugAvailability error:", safeErrorMeta(error));
    return {
      available: false,
      error: error instanceof AccessError ? error.message : "ไม่สามารถตรวจสอบ URL ได้ กรุณาลองใหม่",
      slug: typeof slug === "string" ? slug : "",
    };
  }
}

/**
 * Server action handling store creation form at /owner/onboarding.
 * Delegates domain validation and transaction ownership to lib/services/store.ts.
 */
export async function createStoreOnboarding(data: FormData | CreateStoreInput) {
  try {
    const supabase = await createClient();
    const {
      data: { user },
      error: userError,
    } = await supabase.auth.getUser();

    if (userError || !user) {
      return {
        success: false,
        error: "กรุณาเข้าสู่ระบบก่อนสร้างร้านค้า (Unauthorized)",
      };
    }

    const input = data instanceof FormData ? Object.fromEntries(data.entries()) : data;
    const newStore = await createStoreForUser(user, input);

    return {
      success: true,
      store: ownerStoreView(newStore),
      redirectUrl: "/dashboard",
    };
  } catch (error: unknown) {
    if (error instanceof AlreadyOwnsStoreError) {
      return {
        success: false,
        error: error.message,
        redirectUrl: "/dashboard",
      };
    }
    console.error("createStoreOnboarding error:", safeErrorMeta(error));
    const message = error instanceof AccessError ? error.message : "ไม่สามารถสร้างร้านได้ กรุณาลองใหม่อีกครั้ง";
    return { success: false, error: message };
  }
}
