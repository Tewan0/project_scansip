import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { NextRequest } from "next/server.js";
import { fixture, params, request } from "./helpers.mjs";
import { imageFile } from "./image-fixtures.mjs";

const root = path.resolve(import.meta.dirname, "..");

const STORE_UUID_1 = "11111111-1111-4111-8111-111111111111";
const STORE_UUID_2 = "22222222-2222-4222-8222-222222222222";
const STORE_UUID_3 = "33333333-3333-4333-8333-333333333333";
const ADMIN_UUID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const MENU_UUID = "44444444-4444-4444-8444-444444444444";
const ORDER_UUID = "55555555-5555-4555-8555-555555555555";
const REQ_UUID = "66666666-6666-4666-8666-666666666666";

function adminFixture(role = "admin-user", env = {}, overrides = {}, globals = {}) {
  const f = fixture(role, overrides, {
    process: {
      env: {
        NEXT_PUBLIC_SUPABASE_URL: "https://example.supabase.co",
        NEXT_PUBLIC_SUPABASE_ANON_KEY: "anon-key",
        ...env,
      },
    },
    console: { ...console, info() {}, warn() {}, error() {} },
    ...globals,
  });
  if (f.context.user && role === "admin-user") {
    f.context.user.id = ADMIN_UUID;
    f.context.user.email = "admin@scansip.app";
    f.context.user.email_confirmed_at = "2026-01-01T00:00:00Z";
    f.context.user.app_metadata = { provider: "google" };
  }
  return f;
}

function middlewareFixture(role, env = {}) {
  let f;
  f = adminFixture(
    role,
    env,
    {
      "@supabase/ssr": {
        createServerClient(_url, _key, { cookies }) {
          return {
            auth: {
              async getUser() {
                cookies.setAll([{ name: "sb-test", value: "ok", options: { path: "/" } }], {});
                return { data: { user: f.context.user }, error: null };
              },
              async exchangeCodeForSession() {
                cookies.setAll([{ name: "sb-test", value: "ok", options: { path: "/" } }], {});
                return { data: { user: f.context.user }, error: null };
              },
            },
          };
        },
      },
    }
  );
  return f;
}

function patchReq(url, body, headers = {}) {
  return new Request(url, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", origin: "http://localhost", ...headers },
    body: JSON.stringify(body),
  });
}

// --- 1. Platform Admin Auth & Routing ---

test("platform admin auth: DB row, disabled DB overriding env, env confirmed-email allowlist, and non-admin/anon rejection", async () => {
  // 1) Active DB row grants access with role and source="db"
  const fDb = adminFixture("admin-user");
  fDb.state.platformAdmins.push({
    userId: ADMIN_UUID,
    email: "admin@scansip.app",
    role: "ops_reviewer",
    disabledAt: null,
  });
  const modDb = fDb.load("lib/platform-admin.ts");
  const accessDb = await modDb.requirePlatformAdmin();
  assert.equal(accessDb.role, "ops_reviewer");
  assert.equal(accessDb.source, "db");
  assert.equal(await modDb.isPlatformAdmin(fDb.context.user), true);

  // 2) Disabled DB row ALWAYS overrides PLATFORM_ADMIN_EMAILS
  const fDisabled = adminFixture("admin-user", { PLATFORM_ADMIN_EMAILS: "admin@scansip.app" });
  fDisabled.state.platformAdmins.push({
    userId: ADMIN_UUID,
    email: "admin@scansip.app",
    role: "super_admin",
    disabledAt: new Date("2026-06-01T00:00:00Z"),
  });
  const modDisabled = fDisabled.load("lib/platform-admin.ts");
  assert.equal(await modDisabled.getPlatformAdmin(fDisabled.context.user), null);
  await assert.rejects(() => modDisabled.requirePlatformAdmin(), { status: 403 });

  // 3) PLATFORM_ADMIN_EMAILS works with confirmed email or Google provider, rejects unconfirmed non-Google and forged user_metadata
  const fEnv = adminFixture("admin-user", {
    PLATFORM_ADMIN_EMAILS: " other@example.com , ADMIN@SCANSIP.APP ",
  });
  const modEnv = fEnv.load("lib/platform-admin.ts");
  const envAccess = await modEnv.getPlatformAdmin({
    id: ADMIN_UUID,
    email: "admin@scansip.app",
    email_confirmed_at: "2026-01-01",
    is_anonymous: false,
    app_metadata: { provider: "email" },
  });
  assert.equal(envAccess?.role, "super_admin");
  assert.equal(envAccess?.source, "env");

  const googleAccess = await modEnv.getPlatformAdmin({
    id: ADMIN_UUID,
    email: "admin@scansip.app",
    email_confirmed_at: null,
    is_anonymous: false,
    app_metadata: { provider: "google" },
  });
  assert.equal(googleAccess?.source, "env");

  const forgedUnconfirmed = await modEnv.getPlatformAdmin({
    id: ADMIN_UUID,
    email: "admin@scansip.app",
    email_confirmed_at: null,
    is_anonymous: false,
    app_metadata: { provider: "email" },
    user_metadata: { provider: "google", role: "super_admin" },
  });
  assert.equal(forgedUnconfirmed, null);

  const anonUser = await modEnv.getPlatformAdmin({
    id: ADMIN_UUID,
    email: "admin@scansip.app",
    email_confirmed_at: "2026-01-01",
    is_anonymous: true,
    app_metadata: { provider: "google" },
  });
  assert.equal(anonUser, null);

  // 4) Non-admin gets 403, anonymous gets 401
  const fOwner = adminFixture("owner");
  await assert.rejects(() => fOwner.load("lib/platform-admin.ts").requirePlatformAdmin(), { status: 403 });

  const fAnon = adminFixture("anonymous");
  await assert.rejects(() => fAnon.load("lib/platform-admin.ts").requirePlatformAdmin(), { status: 401 });

  // 5) requirePlatformAdminPage redirects anonymous -> /owner/login and non-admin -> /access-denied
  for (const [role, expectedRedirect] of [
    ["anonymous", "/owner/login"],
    ["owner", "/access-denied"],
  ]) {
    let redirected = null;
    const fPage = adminFixture(role, {}, {
      "next/navigation": {
        redirect: (url) => {
          redirected = url;
          throw new Error("NEXT_REDIRECT");
        },
      },
    });
    await assert.rejects(() => fPage.load("lib/platform-admin.ts").requirePlatformAdminPage(), /NEXT_REDIRECT/);
    assert.equal(redirected, expectedRedirect);
  }
});

test("middleware /admin protection, /api/admin self-auth + CSRF, and /auth/callback + /workspace redirect to /admin", async () => {
  // Anonymous on /admin -> /owner/login
  const fAnon = middlewareFixture("anonymous");
  const anonRes = await fAnon.load("utils/supabase/middleware.ts").updateSession(new NextRequest("http://localhost/admin"));
  assert.equal(anonRes.headers.get("location"), "http://localhost/owner/login");
  assert.equal(anonRes.headers.get("cache-control"), "private, no-store");

  // Non-admin owner on /admin -> /access-denied
  const fOwner = middlewareFixture("owner");
  const ownerRes = await fOwner.load("utils/supabase/middleware.ts").updateSession(new NextRequest("http://localhost/admin/stores"));
  assert.equal(ownerRes.headers.get("location"), "http://localhost/access-denied");

  // Platform admin (no store) allowed on /admin, redirected to /admin from /workspace, /owner/login, /auth/callback
  const fAdmin = middlewareFixture("admin-user", { PLATFORM_ADMIN_EMAILS: "admin@scansip.app" });
  const mw = fAdmin.load("utils/supabase/middleware.ts").updateSession;
  const okAdmin = await mw(new NextRequest("http://localhost/admin"));
  assert.equal(okAdmin.headers.get("location"), null);
  assert.equal(okAdmin.headers.get("cache-control"), "private, no-store");

  const wsRedirect = await mw(new NextRequest("http://localhost/workspace"));
  assert.equal(wsRedirect.headers.get("location"), "http://localhost/admin");

  const cbRes = await fAdmin.load("app/auth/callback/route.ts").GET(new NextRequest("http://localhost/auth/callback?code=abc"));
  assert.equal(cbRes.headers.get("location"), "http://localhost/admin");

  // Workspace Server Component redirects platform admin without store to /admin
  let wsPageRedirect = null;
  const fWsPage = adminFixture("admin-user", { PLATFORM_ADMIN_EMAILS: "admin@scansip.app" }, {
    "next/navigation": {
      redirect: (url) => {
        wsPageRedirect = url;
        throw new Error("NEXT_REDIRECT");
      },
    },
    "@/components/staff-invitations": { StaffInvitations: "StaffInvitations" },
  });
  await assert.rejects(() => fWsPage.load("app/workspace/page.tsx").default(), /NEXT_REDIRECT/);
  assert.equal(wsPageRedirect, "/admin");

  // /api/admin/* skips redundant Supabase auth in middleware while enforcing private, no-store and CSRF
  let supabaseAuthCalls = 0;
  const fApiMw = adminFixture("anonymous", {}, {
    "@supabase/ssr": {
      createServerClient: () => ({
        auth: {
          getUser: async () => {
            supabaseAuthCalls++;
            return { data: { user: null }, error: null };
          },
        },
      }),
    },
  });
  const apiMw = fApiMw.load("utils/supabase/middleware.ts").updateSession;
  for (const p of ["/api/admin/stores", `/api/admin/stores/${STORE_UUID_1}`, "/api/admin/audit-logs"]) {
    const res = await apiMw(new NextRequest("http://localhost" + p));
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("cache-control"), "private, no-store");
  }
  assert.equal(supabaseAuthCalls, 0);

  const csrfBlocked = await apiMw(new NextRequest(`http://localhost/api/admin/stores/${STORE_UUID_1}`, {
    method: "PATCH",
    headers: { host: "localhost", origin: "https://evil.example", "content-type": "application/json" },
  }));
  assert.equal(csrfBlocked.status, 403);
});

// --- 2. Store Onboarding, Reserved Slugs, Contact Phone, Anti-Bot & Webhook ---

test("store onboarding defaults to pending_review, respects STORE_SIGNUP_MODE=auto_active, rejects reserved slugs & invalid contactPhone", async () => {
  // Default mode -> pending_review + free/15/100 + contactPhone trimmed
  const webhookCalls = [];
  const fPending = adminFixture("new-user", {
    ADMIN_NOTIFY_WEBHOOK_URL: "https://hooks.example.com/notify",
  }, {}, {
    fetch: async (url, options) => {
      webhookCalls.push({ url, body: JSON.parse(options.body) });
      return Response.json({ ok: true });
    },
  });
  const actions = fPending.load("app/actions/owner-auth.ts");
  const created = await actions.createStoreOnboarding({
    name: "Pending Coffee",
    slug: "pending-coffee",
    contactPhone: "  081-234-5678  ",
  });
  assert.equal(created.success, true);
  assert.equal(created.store.status, "pending_review");
  assert.equal(created.store.plan, "free");
  assert.equal(created.store.maxTables, 15);
  assert.equal(created.store.dailyAiLimit, 100);
  assert.equal(created.store.contactPhone, "081-234-5678");
  assert.equal("ownerId" in created.store, false);
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(webhookCalls.length, 1);
  assert.equal(webhookCalls[0].url, "https://hooks.example.com/notify");
  assert.ok(webhookCalls[0].body.content.includes("Pending Coffee"));
  assert.equal(webhookCalls[0].body.text, webhookCalls[0].body.content);

  // STORE_SIGNUP_MODE=auto_active -> active and does not call pending webhook
  const autoWebhookCalls = [];
  const fAuto = adminFixture("new-user", {
    STORE_SIGNUP_MODE: "auto_active",
    ADMIN_NOTIFY_WEBHOOK_URL: "https://hooks.example.com/notify",
  }, {}, {
    fetch: async (url) => {
      autoWebhookCalls.push(url);
      return Response.json({ ok: true });
    },
  });
  const autoCreated = await fAuto.load("app/actions/owner-auth.ts").createStoreOnboarding({
    name: "Auto Cafe",
    slug: "auto-cafe",
  });
  assert.equal(autoCreated.success, true);
  assert.equal(autoCreated.store.status, "active");
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(autoWebhookCalls.length, 0);

  // Non-HTTPS webhook or webhook failure never blocks store creation
  for (const url of ["http://insecure.example.com/hook", "https://failing.example.com/hook"]) {
    const fHook = adminFixture("new-user", { ADMIN_NOTIFY_WEBHOOK_URL: url }, {}, {
      fetch: async () => { throw new Error("webhook timeout"); },
    });
    const res = await fHook.load("app/actions/owner-auth.ts").createStoreOnboarding({
      name: "Safe Cafe",
      slug: "safe-cafe",
    });
    assert.equal(res.success, true);
    assert.equal(res.store.status, "pending_review");
  }

  // Reserved slugs rejected across onboarding, checkSlugAvailability, and settings PUT with 0 writes
  for (const reserved of ["admin", " ADMIN ", "api", "dashboard", "owner", "scansip", "_next", "workspace", "r"]) {
    const fRes = adminFixture("new-user");
    const act = fRes.load("app/actions/owner-auth.ts");
    const avail = await act.checkSlugAvailability(reserved);
    assert.equal(avail.available, false, reserved);
    assert.match(avail.error, /สงวนไว้/);
    const onboard = await act.createStoreOnboarding({ name: "My Shop", slug: reserved });
    assert.equal(onboard.success, false, reserved);
    assert.equal(fRes.writes.length, 0);

    const fOwner = adminFixture("owner");
    const putRes = await fOwner.load("app/api/store/route.ts").PUT(
      new Request("http://localhost/api/store", {
        method: "PUT",
        headers: { "Content-Type": "application/json", origin: "http://localhost" },
        body: JSON.stringify({ slug: reserved }),
      })
    );
    assert.equal(putRes.status, 400, reserved);
    assert.equal(fOwner.writes.length, 0);
  }

  // contactPhone validation rejects > 40 chars, non-strings, and File in FormData (0 writes)
  for (const badPhone of ["0".repeat(41), 812345678, ["081"], { num: "081" }]) {
    const fBad = adminFixture("new-user");
    const res = await fBad.load("app/actions/owner-auth.ts").createStoreOnboarding({
      name: "Phone Shop",
      slug: "phone-shop",
      contactPhone: badPhone,
    });
    assert.equal(res.success, false);
    assert.equal(fBad.writes.length, 0);
  }
  const fFile = adminFixture("new-user");
  const fd = new FormData();
  fd.set("name", "File Shop");
  fd.set("slug", "file-shop");
  fd.set("contactPhone", new File(["081"], "phone.txt"));
  assert.equal((await fFile.load("app/actions/owner-auth.ts").createStoreOnboarding(fd)).success, false);
  assert.equal(fFile.writes.length, 0);
});

test("Turnstile verification skips when unset, fails closed when configured, and next.config.ts toggles CSP dynamically", async () => {
  // Unset -> skipped cleanly
  const fOff = adminFixture("new-user");
  const antiBotOff = fOff.load("lib/anti-bot.ts");
  assert.equal(antiBotOff.isTurnstileEnabled(), false);
  await antiBotOff.verifyTurnstileToken(undefined);

  // Configured -> missing/blank/rejected/network failure all fail closed with 400 and 0 DB writes
  for (const [token, fetchImpl] of [
    [undefined, async () => Response.json({ success: true })],
    ["   ", async () => Response.json({ success: true })],
    ["bad-token", async () => Response.json({ success: false })],
    ["err-token", async () => new Response("error", { status: 500 })],
    ["net-token", async () => { throw new Error("network down"); }],
  ]) {
    const fFail = adminFixture("new-user", { TURNSTILE_SECRET_KEY: "secret-key" }, {}, { fetch: fetchImpl });
    const res = await fFail.load("app/api/store/route.ts").POST(
      new Request("http://localhost/api/store", {
        method: "POST",
        headers: { "Content-Type": "application/json", origin: "http://localhost" },
        body: JSON.stringify({ name: "Bot Cafe", slug: "bot-cafe", turnstileToken: token }),
      })
    );
    assert.equal(res.status, 400);
    assert.equal(fFail.writes.length, 0);
  }

  // Configured + valid token succeeds and verifies against Cloudflare endpoint
  let verifyReq = null;
  const fOk = adminFixture("new-user", { TURNSTILE_SECRET_KEY: "secret-key" }, {}, {
    fetch: async (url, options) => {
      verifyReq = { url, body: options.body };
      return Response.json({ success: true });
    },
  });
  const okRes = await fOk.load("app/api/store/route.ts").POST(
    new Request("http://localhost/api/store", {
      method: "POST",
      headers: { "Content-Type": "application/json", origin: "http://localhost" },
      body: JSON.stringify({ name: "Human Cafe", slug: "human-cafe", turnstileToken: "good-token" }),
    })
  );
  assert.equal(okRes.status, 201);
  assert.equal(verifyReq.url, "https://challenges.cloudflare.com/turnstile/v0/siteverify");
  assert.ok(verifyReq.body.includes("secret=secret-key"));
  assert.ok(verifyReq.body.includes("response=good-token"));

  // STORE_CREATE_LIMITS (5/hr per user) returns 429 on 6th attempt
  const fLimit = adminFixture("new-user");
  fLimit.state.chatRateLimits.push({
    id: "write:store-create:user:new-user:3600000",
    windowKey: String(Date.now()),
    count: 5,
    lastUsedAt: new Date(),
  });
  const rateLimited = await fLimit.load("app/api/store/route.ts").POST(
    new Request("http://localhost/api/store", {
      method: "POST",
      headers: { "Content-Type": "application/json", origin: "http://localhost" },
      body: JSON.stringify({ name: "Spam Cafe", slug: "spam-cafe" }),
    })
  );
  assert.equal(rateLimited.status, 429);
  assert.ok(Number(rateLimited.headers.get("retry-after")) >= 1);

  // next.config.ts CSP includes challenges.cloudflare.com only when NEXT_PUBLIC_TURNSTILE_SITE_KEY is set
  const fCspOff = adminFixture("anonymous", {});
  const cspOff = (await fCspOff.load("next.config.ts").default.headers())[0].headers.find(
    (h) => h.key === "Content-Security-Policy"
  ).value;
  assert.equal(cspOff.includes("challenges.cloudflare.com"), false);
  assert.equal(cspOff.includes("frame-src"), false);

  const fCspOn = adminFixture("anonymous", { NEXT_PUBLIC_TURNSTILE_SITE_KEY: "0x4AAAAAAA" });
  const cspOn = (await fCspOn.load("next.config.ts").default.headers())[0].headers.find(
    (h) => h.key === "Content-Security-Policy"
  ).value;
  assert.match(cspOn, /script-src[^;]*https:\/\/challenges\.cloudflare\.com/);
  assert.match(cspOn, /connect-src[^;]*https:\/\/challenges\.cloudflare\.com/);
  assert.match(cspOn, /frame-src https:\/\/challenges\.cloudflare\.com/);
});

// --- 3. Store Status Enforcement & Per-Store Quotas ---

function storeStateFixture(status, role = "owner", extraStore = {}, globals = {}) {
  const f = adminFixture(
    role,
    { GEMINI_AI_API_KEY: "test-gemini-key" },
    {
      "@/utils/supabase/storage-io": {
        uploadStorageFile: async () => "https://example.supabase.co/storage/v1/object/public/menu-photos/owner/x.png",
      },
      "@/utils/supabase/storage": {
        validateImageUrl: (url) => (url ? String(url) : null),
        extractStoragePath: () => "owner/x.png",
        deleteStorageFile: async () => true,
      },
    },
    globals
  );
  Object.assign(f.state.stores[0], {
    name: "Cafe A",
    status,
    plan: "free",
    maxTables: 15,
    statusReason: status === "suspended" ? "ค้างชำระค่าบริการ" : status === "rejected" ? "ข้อมูลร้านไม่ครบ" : null,
    ...extraStore,
  });
  f.state.tables.push({
    id: "tbl-1",
    storeId: "shop-a",
    tableNumber: 1,
    status: "occupied",
    currentSessionToken: "sess-1",
    currentQrToken: "qr-1",
    sessionStartedAt: new Date(),
    qrExpiresAt: new Date(Date.now() + 3600_000),
  });
  f.state.menuItems.push({
    id: MENU_UUID,
    storeId: "shop-a",
    name: "ลาเต้",
    price: "65.00",
    isAvailable: true,
    imageUrl: null,
  });
  f.state.orders.push({
    id: ORDER_UUID,
    storeId: "shop-a",
    tableId: "tbl-1",
    tableNumber: 1,
    sessionToken: "sess-1",
    orderNumber: "#001",
    status: "pending",
    paymentStatus: "unpaid",
    totalAmount: "65.00",
    servingRequired: true,
    deliveredAt: null,
    createdAt: new Date(),
  });
  f.state.serviceRequests.push({
    id: REQ_UUID,
    storeId: "shop-a",
    tableId: "tbl-1",
    tableNumber: 1,
    sessionToken: "sess-1",
    kind: "assistance",
    status: "pending",
    createdAt: new Date(),
  });
  return f;
}

test("pending_review allows owner dashboard setup writes, blocks operations, and blocks all customer/public routes without calling Gemini", async () => {
  // Owner dashboard writes succeed in pending_review
  const fOwner = storeStateFixture("pending_review", "owner");
  assert.equal((await fOwner.load("app/api/store/route.ts").GET(new Request("http://localhost/api/store"))).status, 200);
  assert.equal(
    (await fOwner.load("app/api/store/route.ts").PUT(
      new Request("http://localhost/api/store", {
        method: "PUT",
        headers: { "Content-Type": "application/json", origin: "http://localhost" },
        body: JSON.stringify({ name: "Updated Pending Cafe", contactPhone: "0899999999" }),
      })
    )).status,
    200
  );
  assert.equal((await fOwner.load("app/api/categories/route.ts").POST(request({ name: "ชาเขียว" }))).status, 201);
  assert.equal((await fOwner.load("app/api/menu/route.ts").POST(request({ name: "มัทฉะ", price: 75 }))).status, 201);
  assert.equal(
    (await fOwner.load("app/api/menu/[id]/route.ts").PATCH(patchReq(`http://localhost/api/menu/${MENU_UUID}`, { price: 70 }), params(MENU_UUID))).status,
    200
  );
  assert.equal((await fOwner.load("app/api/tables/route.ts").POST(request({ action: "sync_tables", count: 5 }))).status, 200);
  assert.equal((await fOwner.load("app/api/staff/route.ts").POST(request({ email: "worker@example.com", role: "cashier" }))).status, 201);

  // Operational routes blocked with 403 in pending_review
  assert.equal((await fOwner.load("app/api/tables/route.ts").POST(request({ action: "open_session", tableNumber: 2 }))).status, 403);
  assert.equal((await fOwner.load("app/api/tables/route.ts").POST(request({ action: "renew_qr", tableNumber: 1, expectedQrToken: "qr-1" }))).status, 403);
  assert.equal((await fOwner.load("app/api/tables/route.ts").POST(request({ action: "close_session", tableNumber: 1, expectedSessionToken: "sess-1" }))).status, 403);
  assert.equal(
    (await fOwner.load("app/api/orders/[id]/route.ts").PATCH(patchReq(`http://localhost/api/orders/${ORDER_UUID}`, { status: "preparing" }), params(ORDER_UUID))).status,
    403
  );
  const billId = fOwner.load("lib/bills-server.ts").billIdentity(fOwner.state.orders[0]).id;
  assert.equal(
    (await fOwner.load("app/api/bills/[id]/payment/route.ts").POST(
      request({ anchorOrderId: ORDER_UUID, expectedOrderIds: [ORDER_UUID], expectedTotalCents: 6500, method: "cash", receivedCents: 6500 }),
      params(billId)
    )).status,
    403
  );
  assert.equal(
    (await fOwner.load("app/api/service-requests/[id]/route.ts").PATCH(patchReq(`http://localhost/api/service-requests/${REQ_UUID}`, { status: "resolved" }), params(REQ_UUID))).status,
    403
  );

  // Public & customer routes blocked with 403 without calling Gemini
  let geminiCalls = 0;
  const fCust = storeStateFixture("pending_review", "anonymous", {}, {
    fetch: async () => {
      geminiCalls++;
      return Response.json({});
    },
  });
  assert.equal((await fCust.load("app/api/store/route.ts").GET(new Request("http://localhost/api/store?store=cafe-a"))).status, 403);
  assert.equal((await fCust.load("app/api/menu/route.ts").GET(new Request("http://localhost/api/menu?store=cafe-a"))).status, 403);
  assert.equal((await fCust.load("app/api/categories/route.ts").GET(new Request("http://localhost/api/categories?store=cafe-a"))).status, 403);

  const valRes = await fCust.load("app/api/tables/validate/route.ts").GET(
    new Request("http://localhost/api/tables/validate?store=cafe-a&table=1", { headers: { Authorization: "Bearer qr-1" } })
  );
  assert.equal(valRes.status, 403);
  const valBody = await valRes.json();
  assert.equal(valBody.valid, false);
  assert.equal(valBody.reason, "store_inactive");

  assert.equal(
    (await fCust.load("app/api/customer/session/route.ts").GET(
      new Request("http://localhost/api/customer/session?store=cafe-a&table=1", { headers: { Authorization: "Bearer qr-1" } })
    )).status,
    403
  );
  assert.equal(
    (await fCust.load("app/api/orders/route.ts").POST(
      request({ storeSlug: "cafe-a", tableNumber: 1, sessionToken: "qr-1", items: [{ menuItemId: MENU_UUID, quantity: 1 }] })
    )).status,
    403
  );
  assert.equal(
    (await fCust.load("app/api/orders/[id]/route.ts").GET(
      new Request(`http://localhost/api/orders/${ORDER_UUID}`, { headers: { Authorization: "Bearer qr-1" } }),
      params(ORDER_UUID)
    )).status,
    403
  );
  const chatRes = await fCust.load("app/api/customer/chat/route.ts").POST(
    new Request("http://localhost/api/customer/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer qr-1" },
      body: JSON.stringify({ storeSlug: "cafe-a", tableNumber: 1, messages: [{ role: "user", content: "แนะนำเมนู" }] }),
    })
  );
  assert.equal(chatRes.status, 403);
  assert.equal(geminiCalls, 0);
  assert.equal(fCust.state.chatRateLimits.length, 0);
});

test("suspended and rejected stores block owner dashboard writes, operations, and customer routes with 403", async () => {
  for (const status of ["suspended", "rejected"]) {
    const f = storeStateFixture(status, "owner");
    const putRes = await f.load("app/api/store/route.ts").PUT(
      new Request("http://localhost/api/store", {
        method: "PUT",
        headers: { "Content-Type": "application/json", origin: "http://localhost" },
        body: JSON.stringify({ name: "Blocked" }),
      })
    );
    assert.equal(putRes.status, 403, status);
    const putJson = await putRes.json();
    assert.ok(putJson.error.includes(status === "suspended" ? "ค้างชำระค่าบริการ" : "ข้อมูลร้านไม่ครบ"));

    assert.equal((await f.load("app/api/menu/route.ts").POST(request({ name: "X", price: 10 }))).status, 403);
    assert.equal((await f.load("app/api/menu/[id]/route.ts").PATCH(patchReq(`http://localhost/api/menu/${MENU_UUID}`, { price: 10 }), params(MENU_UUID))).status, 403);
    assert.equal((await f.load("app/api/menu/[id]/route.ts").DELETE(new Request(`http://localhost/api/menu/${MENU_UUID}`, { method: "DELETE", headers: { origin: "http://localhost" } }), params(MENU_UUID))).status, 403);
    assert.equal((await f.load("app/actions/menu.ts").deleteMenuItem(MENU_UUID)).status, 403);
    assert.equal((await f.load("app/actions/menu.ts").updateMenuItem(MENU_UUID, new FormData())).status, 403);
    assert.equal((await f.load("app/api/categories/route.ts").POST(request({ name: "Cat" }))).status, 403);
    assert.equal((await f.load("app/api/staff/route.ts").POST(request({ email: "a@b.com", role: "cashier" }))).status, 403);
    assert.equal((await f.load("app/api/staff/[id]/route.ts").PATCH(patchReq("http://localhost/api/staff/s1", { role: "kitchen" }), params("s1"))).status, 403);
    assert.equal((await f.load("app/api/staff/[id]/route.ts").DELETE(new Request("http://localhost/api/staff/s1", { method: "DELETE", headers: { origin: "http://localhost" } }), params("s1"))).status, 403);

    const upForm = new FormData();
    upForm.set("bucket", "menu-photos");
    upForm.set("file", imageFile());
    assert.equal((await f.load("app/api/upload/route.ts").POST(new Request("http://localhost/api/upload", { method: "POST", body: upForm }))).status, 403);
    assert.equal(
      (await f.load("app/api/upload/route.ts").DELETE(
        new Request("http://localhost/api/upload", {
          method: "DELETE",
          headers: { "Content-Type": "application/json", origin: "http://localhost" },
          body: JSON.stringify({ url: "https://example.supabase.co/storage/v1/object/public/menu-photos/owner/x.png", bucket: "menu-photos" }),
        })
      )).status,
      403
    );

    assert.equal((await f.load("app/api/tables/route.ts").POST(request({ action: "sync_tables", count: 3 }))).status, 403);
    assert.equal((await f.load("app/api/tables/route.ts").POST(request({ action: "open_session", tableNumber: 1 }))).status, 403);
    assert.equal((await f.load("app/api/orders/[id]/route.ts").PATCH(patchReq(`http://localhost/api/orders/${ORDER_UUID}`, { status: "preparing" }), params(ORDER_UUID))).status, 403);
    assert.equal((await f.load("app/api/store/route.ts").GET(new Request("http://localhost/api/store?store=cafe-a"))).status, 403);
    assert.equal(f.writes.length, 0);
  }
});

test("active stores enforce per-store maxTables in sync_tables and per-store dailyAiLimit (including 0) in customer chat", async () => {
  // Default maxTables=15 rejects 16, starter maxTables=25 allows 25 and rejects 26
  const fFree = storeStateFixture("active", "owner", { maxTables: 15 });
  assert.equal((await fFree.load("app/api/tables/route.ts").POST(request({ action: "sync_tables", count: 16 }))).status, 400);

  const fStarter = storeStateFixture("active", "owner", { plan: "starter", maxTables: 25 });
  const ok25 = await fStarter.load("app/api/tables/route.ts").POST(request({ action: "sync_tables", count: 25 }));
  assert.equal(ok25.status, 200);
  assert.equal((await ok25.json()).data.length, 25);
  assert.equal((await fStarter.load("app/api/tables/route.ts").POST(request({ action: "sync_tables", count: 26 }))).status, 400);

  // dailyAiLimit: 0 blocks /api/customer/chat with 403 before consuming quota or calling Gemini
  let geminiCalls = 0;
  const fAiOff = storeStateFixture("active", "anonymous", { dailyAiLimit: 0 }, {
    fetch: async () => {
      geminiCalls++;
      return Response.json({});
    },
  });
  const offRes = await fAiOff.load("app/api/customer/chat/route.ts").POST(
    new Request("http://localhost/api/customer/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer qr-1" },
      body: JSON.stringify({ storeSlug: "cafe-a", tableNumber: 1, messages: [{ role: "user", content: "สวัสดี" }] }),
    })
  );
  assert.equal(offRes.status, 403);
  const offJson = await offRes.json();
  assert.equal(offJson.error, "ร้านนี้ยังไม่ได้เปิดใช้งานผู้ช่วย AI");
  assert.equal(offJson.sessionExpired, undefined);
  assert.equal(geminiCalls, 0);
  assert.equal(fAiOff.state.chatRateLimits.length, 0);

  // Per-store dailyAiLimit=2 overrides deployment default (100)
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Bangkok" });
  const fAiCustom = storeStateFixture("active", "anonymous", { dailyAiLimit: 2 }, {
    fetch: async () => {
      geminiCalls++;
      return Response.json({});
    },
  });
  fAiCustom.state.chatRateLimits.push({ id: "store:shop-a", windowKey: today, count: 2, lastUsedAt: new Date(0) });
  const capRes = await fAiCustom.load("app/api/customer/chat/route.ts").POST(
    new Request("http://localhost/api/customer/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer qr-1" },
      body: JSON.stringify({ storeSlug: "cafe-a", tableNumber: 1, messages: [{ role: "user", content: "สวัสดี" }] }),
    })
  );
  assert.equal(capRes.status, 429);
  assert.equal(geminiCalls, 0);
});

// --- 4. Admin REST APIs & Migration 0017 ---

test("Admin APIs: GET /api/admin/stores, PATCH /api/admin/stores/[id], and GET /api/admin/audit-logs", async () => {
  // Unauthorized & non-admin blocked on all 3 admin endpoints
  for (const [role, expected] of [["anonymous", 401], ["owner", 403], ["cashier", 403]]) {
    const fDenied = adminFixture(role);
    assert.equal((await fDenied.load("app/api/admin/stores/route.ts").GET(new Request("http://localhost/api/admin/stores"))).status, expected);
    assert.equal((await fDenied.load("app/api/admin/stores/[id]/route.ts").PATCH(patchReq(`http://localhost/api/admin/stores/${STORE_UUID_1}`, { action: "approve" }), params(STORE_UUID_1))).status, expected);
    assert.equal((await fDenied.load("app/api/admin/audit-logs/route.ts").GET(new Request("http://localhost/api/admin/audit-logs"))).status, expected);
  }

  // Setup rich admin fixture with 3 stores across statuses
  const f = adminFixture("admin-user", { PLATFORM_ADMIN_EMAILS: "admin@scansip.app" });
  f.state.stores = [
    {
      id: STORE_UUID_1, ownerId: "u1", name: "Alpha Coffee", slug: "alpha-coffee", contactPhone: "0811111111",
      status: "pending_review", plan: "free", maxTables: 15, dailyAiLimit: 100, statusReason: null,
      reviewedBy: null, reviewedAt: null, subscriptionEndsAt: null,
      createdAt: new Date("2026-06-03T10:00:00Z"), updatedAt: new Date("2026-06-03T10:00:00Z"),
    },
    {
      id: STORE_UUID_2, ownerId: "u2", name: "Beta Bakery", slug: "beta-bakery", contactPhone: "0822222222",
      status: "active", plan: "starter", maxTables: 25, dailyAiLimit: 200, statusReason: null,
      reviewedBy: ADMIN_UUID, reviewedAt: new Date("2026-06-02T10:00:00Z"), subscriptionEndsAt: null,
      createdAt: new Date("2026-06-02T10:00:00Z"), updatedAt: new Date("2026-06-02T10:00:00Z"),
    },
    {
      id: STORE_UUID_3, ownerId: "u3", name: "Gamma Tea", slug: "gamma-tea", contactPhone: "0833333333",
      status: "suspended", plan: "free", maxTables: 15, dailyAiLimit: 100, statusReason: "ระงับชั่วคราว",
      reviewedBy: ADMIN_UUID, reviewedAt: new Date("2026-06-01T10:00:00Z"), subscriptionEndsAt: null,
      createdAt: new Date("2026-06-01T10:00:00Z"), updatedAt: new Date("2026-06-01T10:00:00Z"),
    },
  ];
  f.state.staff.push(
    { id: "st-1", storeId: STORE_UUID_1, userId: "u1", email: "alpha@example.com", role: "owner" },
    { id: "st-2", storeId: STORE_UUID_2, userId: "u2", email: "beta@example.com", role: "owner" }
  );
  f.state.tables.push(
    { id: "t1", storeId: STORE_UUID_2, tableNumber: 1 },
    { id: "t2", storeId: STORE_UUID_2, tableNumber: 2 }
  );
  f.state.menuItems.push({ id: "m1", storeId: STORE_UUID_2, name: "Cake", price: "90.00" });
  f.state.orders.push(
    { id: "o1", storeId: STORE_UUID_2, orderNumber: "#1" },
    { id: "o2", storeId: STORE_UUID_2, orderNumber: "#2" },
    { id: "o3", storeId: STORE_UUID_2, orderNumber: "#3" }
  );

  const listRoute = f.load("app/api/admin/stores/route.ts");
  const patchRoute = f.load("app/api/admin/stores/[id]/route.ts");
  const auditRoute = f.load("app/api/admin/audit-logs/route.ts");

  // GET /api/admin/stores -> counts, newest-first order, ownerEmail, aggregated counts
  const listRes = await listRoute.GET(new Request("http://localhost/api/admin/stores"));
  assert.equal(listRes.status, 200);
  assert.equal(listRes.headers.get("cache-control"), "private, no-store");
  const listJson = await listRes.json();
  assert.deepEqual(listJson.counts, { all: 3, pending_review: 1, active: 1, suspended: 1, rejected: 0 });
  assert.deepEqual(listJson.data.map((s) => s.id), [STORE_UUID_1, STORE_UUID_2, STORE_UUID_3]);
  const beta = listJson.data.find((s) => s.id === STORE_UUID_2);
  assert.equal(beta.ownerEmail, "beta@example.com");
  assert.equal(beta.tableCount, 2);
  assert.equal(beta.menuCount, 1);
  assert.equal(beta.orderCount, 3);

  // Filter by status and q (name/slug/phone)
  const pendingOnly = await (await listRoute.GET(new Request("http://localhost/api/admin/stores?status=pending_review"))).json();
  assert.deepEqual(pendingOnly.data.map((s) => s.id), [STORE_UUID_1]);

  const phoneSearch = await (await listRoute.GET(new Request("http://localhost/api/admin/stores?q=082222"))).json();
  assert.deepEqual(phoneSearch.data.map((s) => s.id), [STORE_UUID_2]);

  const slugSearch = await (await listRoute.GET(new Request("http://localhost/api/admin/stores?q=GAMMA"))).json();
  assert.deepEqual(slugSearch.data.map((s) => s.id), [STORE_UUID_3]);

  assert.equal((await listRoute.GET(new Request("http://localhost/api/admin/stores?status=invalid"))).status, 400);

  // PATCH validation & CSRF checks
  assert.equal((await patchRoute.PATCH(patchReq(`http://localhost/api/admin/stores/${STORE_UUID_1}`, { action: "approve" }, { origin: "https://evil.example" }), params(STORE_UUID_1))).status, 403);
  assert.equal((await patchRoute.PATCH(patchReq("http://localhost/api/admin/stores/not-a-uuid", { action: "approve" }), params("not-a-uuid"))).status, 400);
  assert.equal((await patchRoute.PATCH(patchReq(`http://localhost/api/admin/stores/${STORE_UUID_1}`, { action: "bogus" }), params(STORE_UUID_1))).status, 400);
  assert.equal((await patchRoute.PATCH(patchReq(`http://localhost/api/admin/stores/${STORE_UUID_1}`, { action: "reject", reason: "   " }), params(STORE_UUID_1))).status, 400);
  assert.equal((await patchRoute.PATCH(patchReq(`http://localhost/api/admin/stores/${STORE_UUID_1}`, { action: "suspend", reason: "x".repeat(501) }), params(STORE_UUID_1))).status, 400);
  assert.equal((await patchRoute.PATCH(patchReq(`http://localhost/api/admin/stores/${STORE_UUID_1}`, { action: "update_quota", plan: "enterprise", maxTables: 15, dailyAiLimit: 100 }), params(STORE_UUID_1))).status, 400);
  assert.equal((await patchRoute.PATCH(patchReq(`http://localhost/api/admin/stores/${STORE_UUID_1}`, { action: "update_quota", plan: "pro", maxTables: 51, dailyAiLimit: 100 }), params(STORE_UUID_1))).status, 400);
  assert.equal((await patchRoute.PATCH(patchReq(`http://localhost/api/admin/stores/${STORE_UUID_1}`, { action: "update_quota", plan: "pro", maxTables: 20, dailyAiLimit: -1 }), params(STORE_UUID_1))).status, 400);
  assert.equal((await patchRoute.PATCH(patchReq(`http://localhost/api/admin/stores/${STORE_UUID_1}`, { action: "update_quota", plan: "pro", maxTables: 20, dailyAiLimit: 100, subscriptionEndsAt: "not-a-date" }), params(STORE_UUID_1))).status, 400);
  assert.equal((await patchRoute.PATCH(patchReq(`http://localhost/api/admin/stores/99999999-9999-4999-8999-999999999999`, { action: "approve" }), params("99999999-9999-4999-8999-999999999999"))).status, 404);

  // Action: approve
  const approveRes = await patchRoute.PATCH(patchReq(`http://localhost/api/admin/stores/${STORE_UUID_1}`, { action: "approve" }), params(STORE_UUID_1));
  assert.equal(approveRes.status, 200);
  assert.equal(approveRes.headers.get("cache-control"), "private, no-store");
  assert.equal((await approveRes.json()).data.status, "active");
  assert.equal(f.state.stores[0].reviewedBy, ADMIN_UUID);

  // Action: suspend
  const suspendRes = await patchRoute.PATCH(
    patchReq(`http://localhost/api/admin/stores/${STORE_UUID_2}`, { action: "suspend", reason: "ละเมิดเงื่อนไข" }),
    params(STORE_UUID_2)
  );
  assert.equal(suspendRes.status, 200);
  const suspendData = (await suspendRes.json()).data;
  assert.equal(suspendData.status, "suspended");
  assert.equal(suspendData.statusReason, "ละเมิดเงื่อนไข");

  // Action: reactivate
  const reactivateRes = await patchRoute.PATCH(
    patchReq(`http://localhost/api/admin/stores/${STORE_UUID_2}`, { action: "reactivate" }),
    params(STORE_UUID_2)
  );
  assert.equal(reactivateRes.status, 200);
  const reactivateData = (await reactivateRes.json()).data;
  assert.equal(reactivateData.status, "active");
  assert.equal(reactivateData.statusReason, null);

  // Action: reject releases original slug via buildRejectedSlug
  const rejectRes = await patchRoute.PATCH(
    patchReq(`http://localhost/api/admin/stores/${STORE_UUID_3}`, { action: "reject", reason: "ร้านทดสอบซ้ำ" }),
    params(STORE_UUID_3)
  );
  assert.equal(rejectRes.status, 200);
  const rejectData = (await rejectRes.json()).data;
  assert.equal(rejectData.status, "rejected");
  assert.equal(rejectData.statusReason, "ร้านทดสอบซ้ำ");
  assert.equal(rejectData.slug, `rejected-${STORE_UUID_3.slice(0, 8)}-gamma-tea`);
  assert.equal(f.state.stores.some((s) => s.slug === "gamma-tea"), false);

  // Action: update_quota with valid ISO subscriptionEndsAt
  const quotaRes = await patchRoute.PATCH(
    patchReq(`http://localhost/api/admin/stores/${STORE_UUID_1}`, {
      action: "update_quota",
      plan: "pro",
      maxTables: 40,
      dailyAiLimit: 500,
      subscriptionEndsAt: "2027-01-01T00:00:00.000Z",
    }),
    params(STORE_UUID_1)
  );
  assert.equal(quotaRes.status, 200);
  const quotaData = (await quotaRes.json()).data;
  assert.equal(quotaData.plan, "pro");
  assert.equal(quotaData.maxTables, 40);
  assert.equal(quotaData.dailyAiLimit, 500);
  assert.equal(quotaData.subscriptionEndsAt, "2027-01-01T00:00:00.000Z");

  // GET /api/admin/audit-logs returns all 5 recorded actions with store metadata
  const logsRes = await auditRoute.GET(new Request("http://localhost/api/admin/audit-logs"));
  assert.equal(logsRes.status, 200);
  assert.equal(logsRes.headers.get("cache-control"), "private, no-store");
  const logsJson = await logsRes.json();
  assert.equal(logsJson.data.length, 5);
  assert.deepEqual(
    logsJson.data.map((l) => l.action).sort(),
    ["admin.approve", "admin.reactivate", "admin.reject", "admin.suspend", "admin.update_quota"]
  );
  assert.ok(logsJson.data.every((l) => l.actorUserId === ADMIN_UUID && l.actorEmail === "admin@scansip.app"));
  assert.ok(logsJson.data.some((l) => l.targetStoreId === STORE_UUID_1 && l.targetStoreName === "Alpha Coffee"));
});

test("Migration 0017, server-only guards, and database-hardening.sql protect new admin & governance tables", () => {
  const sql0017 = fs.readFileSync(path.join(root, "drizzle/0017_platform_admin_and_store_governance.sql"), "utf8");
  for (const token of [
    "SET LOCAL lock_timeout = '3s'",
    "SET LOCAL statement_timeout = '30s'",
    '"store_status"',
    '"store_plan"',
    '"platform_admin_role"',
    '"platform_admins"',
    '"platform_audit_logs"',
    'ALTER TABLE "platform_admins" ENABLE ROW LEVEL SECURITY',
    'ALTER TABLE "platform_audit_logs" ENABLE ROW LEVEL SECURITY',
    "stores_status_created_at_idx",
    "stores_max_tables_check",
    "stores_daily_ai_limit_check",
    "platform_audit_logs_created_at_idx",
    "platform_audit_logs_store_idx",
    "REVOKE ALL ON TABLE public.platform_admins, public.platform_audit_logs FROM PUBLIC, anon, authenticated",
  ]) {
    assert.ok(sql0017.includes(token), `Missing ${token} in migration 0017`);
  }

  const hardening = fs.readFileSync(path.join(root, "tests/database-hardening.sql"), "utf8");
  assert.ok(hardening.includes("'platform_admins'"));
  assert.ok(hardening.includes("'platform_audit_logs'"));
  assert.ok(hardening.includes("IF protected_tables <> 12"));

  for (const rel of ["lib/platform-admin.ts", "lib/anti-bot.ts", "lib/admin-notify.ts"]) {
    assert.match(fs.readFileSync(path.join(root, rel), "utf8"), /import\s+["']server-only["']/, `Missing server-only in ${rel}`);
  }
});
