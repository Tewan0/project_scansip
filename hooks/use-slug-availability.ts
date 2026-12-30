"use client";

import { useEffect, useState } from "react";
import { checkSlugAvailability } from "@/app/actions/owner-auth";

export type SlugStatus = "idle" | "checking" | "available" | "unavailable";

// Shared debounced slug availability check with cancellation so out-of-order responses
// never overwrite the latest slug value.
export function useSlugAvailability(slug: string, originalSlug = "") {
  const [slugCheck, setSlugCheck] = useState<{
    slug: string;
    status: "idle" | "available" | "unavailable";
    error: string | null;
  } | null>(null);

  const slugChanged = Boolean(slug && slug !== originalSlug);
  const slugStatus: SlugStatus = !slugChanged
    ? "idle"
    : slugCheck?.slug === slug
      ? slugCheck.status
      : "checking";
  const slugError = slugChanged && slugCheck?.slug === slug ? slugCheck.error : null;

  useEffect(() => {
    if (!slug || slug === originalSlug) return;
    let cancelled = false;
    const timeoutId = setTimeout(async () => {
      try {
        const res = await checkSlugAvailability(slug);
        if (cancelled) return;
        setSlugCheck({
          slug,
          status: res.available ? "available" : "unavailable",
          error: res.available ? null : res.error || "ลิงก์ร้านนี้มีร้านอื่นใช้แล้ว",
        });
      } catch {
        if (!cancelled) setSlugCheck({ slug, status: "idle", error: null });
      }
    }, 450);
    return () => {
      cancelled = true;
      clearTimeout(timeoutId);
    };
  }, [slug, originalSlug]);

  const resetSlugCheck = () => setSlugCheck(null);

  return { slugStatus, slugError, resetSlugCheck };
}
