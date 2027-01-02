import "server-only";
import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { AccessError } from "@/lib/access-error";
import { getAccessForUser, safeErrorMeta } from "@/lib/auth";
import { getSupabasePublicEnv } from "@/lib/env";
import { PRIVATE_HEADERS } from "@/lib/http";
import { canAccessPath, homeForRole } from "@/lib/permissions";
import { isPlatformAdmin } from "@/lib/platform-admin";
import { assertSameOrigin } from "@/lib/request-origin";

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

// Known API routes handle their own auth/cookie refresh (via requireUser/cookies())
// or authenticate via QR Bearer token / CRON_SECRET rather than browser session cookies.
const SELF_AUTH_API_EXACT = new Set([
  "/api/customer/chat",
  "/api/customer/session",
  "/api/customer/requests",
  "/api/tables/validate",
  "/api/tables",
  "/api/bills",
  "/api/billing",
  "/api/orders",
  "/api/service-requests",
  "/api/dashboard/stats",
  "/api/reports",
  "/api/menu",
  "/api/categories",
  "/api/staff",
  "/api/staff/invitations",
  "/api/staff/orders",
  "/api/store",
  "/api/upload",
  "/api/health",
  "/api/internal/reconcile-storage",
]);
const SELF_AUTH_API_PATTERN =
  /^\/api\/(?:bills\/[^/]+\/payment|billing\/[^/]+|orders\/[^/]+|menu\/[^/]+|categories\/[^/]+|service-requests\/[^/]+|staff\/[^/]+|admin(?:\/.*)?)$/;

function isSelfAuthApi(pathname: string) {
  return SELF_AUTH_API_EXACT.has(pathname) || SELF_AUTH_API_PATTERN.test(pathname);
}

export async function updateSession(request: NextRequest) {
  let response = NextResponse.next({ request });
  const pathname = request.nextUrl.pathname;
  const privateResponse = /^\/(api|auth|owner|dashboard|frontdesk|kitchen|workspace|onboarding|admin|r)(\/|$)/.test(pathname);
  if (privateResponse) response.headers.set("Cache-Control", "private, no-store");
  // Defense-in-depth CSRF check for all mutating API requests before reaching handlers.
  if (pathname.startsWith("/api/") && !SAFE_METHODS.has(request.method.toUpperCase())) {
    try {
      assertSameOrigin(request);
    } catch (error) {
      const message = error instanceof AccessError ? error.message : "แหล่งที่มาของคำขอไม่ถูกต้อง";
      return NextResponse.json({ success: false, error: message }, {
        status: 403,
        headers: PRIVATE_HEADERS,
      });
    }
  }
  // Skip redundant Supabase Auth calls on known self-authenticating API routes
  // (customer QR endpoints, internal cron, and staff REST routes that refresh cookies in their handlers).
  if (isSelfAuthApi(pathname)) return response;

  const login = pathname === "/owner/login";
  const isAdminPath = pathname === "/admin" || pathname.startsWith("/admin/");
  const protectedPath = ["/owner", "/dashboard", "/frontdesk", "/kitchen", "/workspace", "/onboarding", "/admin"]
    .some((prefix) => pathname === prefix || pathname.startsWith(prefix + "/"));

  const supabaseEnv = getSupabasePublicEnv();
  if (!supabaseEnv) {
    if (protectedPath) {
      return new NextResponse("ระบบยืนยันตัวตนยังไม่พร้อมใช้งาน", {
        status: 503,
        headers: PRIVATE_HEADERS,
      });
    }
    return response;
  }

  const supabase = createServerClient(supabaseEnv.url, supabaseEnv.anonKey, {
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll(cookies, headers) {
        cookies.forEach(({ name, value }) => request.cookies.set(name, value));
        response = NextResponse.next({ request });
        if (privateResponse) response.headers.set("Cache-Control", "private, no-store");
        cookies.forEach(({ name, value, options }) => response.cookies.set(name, value, options));
        Object.entries(headers).forEach(([name, value]) => response.headers.set(name, value));
      },
    },
  });
  const { data: { user } } = await supabase.auth.getUser();

  function redirectTo(target: string) {
    const url = request.nextUrl.clone(); url.pathname = target; url.search = "";
    const redirected = NextResponse.redirect(url);
    response.cookies.getAll().forEach((cookie) => redirected.cookies.set(cookie.name, cookie.value, cookie));
    for (const name of ["cache-control", "expires", "pragma"]) {
      const value = response.headers.get(name);
      if (value) redirected.headers.set(name, value);
    }
    return redirected;
  }
  if (!protectedPath) return response;
  if (!user || user.is_anonymous) return login ? response : redirectTo("/owner/login");
  try {
    if (isAdminPath) {
      if (await isPlatformAdmin(user)) return response;
      return redirectTo("/access-denied");
    }
    const access = await getAccessForUser(user);
    if (!access) {
      if (await isPlatformAdmin(user)) {
        return pathname === "/owner/onboarding" ? response : redirectTo("/admin");
      }
      return ["/workspace", "/owner/onboarding"].includes(pathname) ? response : redirectTo("/workspace");
    }
    if (login || pathname === "/owner/onboarding" || pathname === "/onboarding" || pathname === "/workspace" || !canAccessPath(access.role, pathname)) {
      return redirectTo(homeForRole(access.role));
    }
    return response;
  } catch (error) {
    if (error instanceof AccessError) return redirectTo("/access-denied");
    console.error("Permission lookup failed:", safeErrorMeta(error));
    const unavailable = new NextResponse("ไม่สามารถตรวจสิทธิ์ได้ กรุณาลองใหม่", { status: 503, headers: PRIVATE_HEADERS });
    response.cookies.getAll().forEach((cookie) => unavailable.cookies.set(cookie.name, cookie.value, cookie));
    return unavailable;
  }
}
