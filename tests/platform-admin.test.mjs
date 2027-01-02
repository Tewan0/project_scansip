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
  assert.equal(created.store.maxTables, 5);
  assert.equal(created.store.dailyAiLimit, 0);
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

  // Per-store dailyAiLimit=2 overrides deployment default (100) on a paid store
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Bangkok" });
  const fAiCustom = storeStateFixture("active", "anonymous", { plan: "starter", dailyAiLimit: 2 }, {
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

// --- 5. Step 2.5A: Store Verification Fields, Private Storage, Admin Inspector, Notes & Hard-Delete ---

function deleteReq(url, body, headers = {}) {
  return new Request(url, {
    method: "DELETE",
    headers: { "Content-Type": "application/json", origin: "http://localhost", ...headers },
    body: JSON.stringify(body),
  });
}

test("Step 2.5A: address, socialUrl (https only), and owner-scoped storefrontPhotoPath validation + onboarding webhook", async () => {
  // Valid onboarding with address, socialUrl, and storefrontPhotoPath notifies admin without exposing private path
  const webhookCalls = [];
  const fOk = adminFixture(
    "new-user",
    { ADMIN_NOTIFY_WEBHOOK_URL: "https://hooks.example.com/notify" },
    {},
    {
      fetch: async (url, options) => {
        webhookCalls.push({ url, body: JSON.parse(options.body) });
        return Response.json({ ok: true });
      },
    }
  );
  const created = await fOk.load("app/actions/owner-auth.ts").createStoreOnboarding({
    name: "Verified Cafe",
    slug: "verified-cafe",
    contactPhone: "081-000-0000",
    address: "  123 ถ.สุขุมวิท กรุงเทพฯ 10110  ",
    socialUrl: "  https://maps.app.goo.gl/scansipCafe  ",
    storefrontPhotoPath: "new-user/front-photo_1.webp",
  });
  assert.equal(created.success, true);
  assert.equal(created.store.address, "123 ถ.สุขุมวิท กรุงเทพฯ 10110");
  assert.equal(created.store.socialUrl, "https://maps.app.goo.gl/scansipCafe");
  assert.equal(created.store.storefrontPhotoPath, "new-user/front-photo_1.webp");
  assert.equal("adminNotes" in created.store, false);
  assert.equal("ownerId" in created.store, false);
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(webhookCalls.length, 1);
  assert.ok(webhookCalls[0].body.content.includes("123 ถ.สุขุมวิท กรุงเทพฯ 10110"));
  assert.ok(webhookCalls[0].body.content.includes("https://maps.app.goo.gl/scansipCafe"));
  assert.ok(webhookCalls[0].body.content.includes("แนบแล้ว"));
  assert.equal(webhookCalls[0].body.content.includes("front-photo_1.webp"), false);

  // Blank strings normalize to null
  const fBlank = adminFixture("new-user");
  const blankRes = await fBlank.load("app/actions/owner-auth.ts").createStoreOnboarding({
    name: "Blank Fields Cafe",
    slug: "blank-fields-cafe",
    address: "   ",
    socialUrl: "   ",
    storefrontPhotoPath: "",
  });
  assert.equal(blankRes.success, true);
  assert.equal(blankRes.store.address, null);
  assert.equal(blankRes.store.socialUrl, null);
  assert.equal(blankRes.store.storefrontPhotoPath, null);

  // Invalid address (>300 chars, non-string, File)
  for (const badAddress of ["ก".repeat(301), 12345, ["addr"], { a: 1 }]) {
    const fBad = adminFixture("new-user");
    const res = await fBad.load("app/actions/owner-auth.ts").createStoreOnboarding({
      name: "Bad Addr",
      slug: "bad-addr",
      address: badAddress,
    });
    assert.equal(res.success, false, JSON.stringify(badAddress));
    assert.equal(fBad.writes.length, 0);
  }
  const fdAddr = new FormData();
  fdAddr.set("name", "Bad Addr File");
  fdAddr.set("slug", "bad-addr-file");
  fdAddr.set("address", new File(["x"], "addr.txt"));
  const fBadFile = adminFixture("new-user");
  assert.equal((await fBadFile.load("app/actions/owner-auth.ts").createStoreOnboarding(fdAddr)).success, false);
  assert.equal(fBadFile.writes.length, 0);

  // Invalid socialUrl (http://, javascript:, data:, malformed, >300 chars, non-string, File)
  for (const badUrl of [
    "http://facebook.com/cafe",
    "javascript:alert(1)",
    "data:text/html,<script>alert(1)</script>",
    "ftp://example.com/cafe",
    "not-a-url",
    "https://",
    "https://example.com/" + "a".repeat(290),
    12345,
    ["https://example.com"],
  ]) {
    const fBad = adminFixture("new-user");
    const res = await fBad.load("app/actions/owner-auth.ts").createStoreOnboarding({
      name: "Bad Social",
      slug: "bad-social",
      socialUrl: badUrl,
    });
    assert.equal(res.success, false, JSON.stringify(badUrl));
    assert.equal(fBad.writes.length, 0);
  }
  const fdSocial = new FormData();
  fdSocial.set("name", "Bad Social File");
  fdSocial.set("slug", "bad-social-file");
  fdSocial.set("socialUrl", new File(["https://example.com"], "url.txt"));
  const fBadSocialFile = adminFixture("new-user");
  assert.equal((await fBadSocialFile.load("app/actions/owner-auth.ts").createStoreOnboarding(fdSocial)).success, false);
  assert.equal(fBadSocialFile.writes.length, 0);

  // Invalid storefrontPhotoPath (foreign user, traversal, nested segment, URL, bad chars, >300, non-string)
  for (const badPath of [
    "other-user/photo.png",
    "new-user/../other/photo.png",
    "new-user/..",
    "new-user/.",
    "new-user/sub/photo.png",
    "new-user/photo with space.png",
    "new-user/photo?x=1.png",
    "https://example.supabase.co/storage/v1/object/public/store-verifications/new-user/a.png",
    "new-user/" + "a".repeat(300) + ".png",
    123,
  ]) {
    const fBad = adminFixture("new-user");
    const res = await fBad.load("app/actions/owner-auth.ts").createStoreOnboarding({
      name: "Bad Photo",
      slug: "bad-photo",
      storefrontPhotoPath: badPath,
    });
    assert.equal(res.success, false, JSON.stringify(badPath));
    assert.equal(fBad.writes.length, 0);
  }
});

test("Step 2.5A: POST/DELETE /api/upload for private store-verifications bucket (onboarding & owner allowed, staff blocked)", async () => {
  for (const role of ["new-user", "owner"]) {
    const uploaded = [];
    const signed = [];
    const removed = [];
    let publicUrlCalled = false;

    const f = adminFixture(role, {}, {
      "@/utils/supabase/admin": {
        createAdminClient: () => ({
          storage: {
            from: (bucket) => ({
              async upload(filePath) {
                uploaded.push({ bucket, path: filePath });
                return { error: null };
              },
              getPublicUrl() {
                publicUrlCalled = true;
                return { data: { publicUrl: "should-never-be-called" } };
              },
              async createSignedUrl(filePath, expiresIn) {
                signed.push({ bucket, path: filePath, expiresIn });
                return { data: { signedUrl: `https://example.supabase.co/storage/v1/object/sign/${bucket}/${filePath}?token=tok` }, error: null };
              },
              async remove(paths) {
                removed.push({ bucket, paths: Array.from(paths) });
                return { error: null };
              },
            }),
          },
        }),
      },
    });

    const fd = new FormData();
    fd.set("bucket", "store-verifications");
    fd.set("file", imageFile());
    const uploadRoute = f.load("app/api/upload/route.ts");

    const postRes = await uploadRoute.POST(new Request("http://localhost/api/upload", {
      method: "POST",
      headers: { origin: "http://localhost" },
      body: fd,
    }));
    assert.equal(postRes.status, 201, role);
    assert.equal(postRes.headers.get("cache-control"), "private, no-store");
    const postJson = await postRes.json();
    assert.equal(postJson.success, true);
    assert.ok(postJson.path.startsWith(`${role}/`));
    assert.equal(postJson.signedUrl, `https://example.supabase.co/storage/v1/object/sign/store-verifications/${postJson.path}?token=tok`);
    assert.equal(postJson.url, postJson.signedUrl);
    assert.equal(publicUrlCalled, false, "private upload must never call getPublicUrl");
    assert.equal(signed[0].expiresIn, 600);
    assert.equal(uploaded[0].bucket, "store-verifications");

    // DELETE own private path succeeds
    const delOk = await uploadRoute.DELETE(deleteReq("http://localhost/api/upload", {
      bucket: "store-verifications",
      path: postJson.path,
    }));
    assert.equal(delOk.status, 200);
    assert.equal((await delOk.json()).success, true);
    assert.deepEqual(removed, [{ bucket: "store-verifications", paths: [postJson.path] }]);

    // DELETE foreign, traversal, or full URL fallback is rejected with 403 and no Storage call
    for (const badPayload of [
      { bucket: "store-verifications", path: "other-user/pic.png" },
      { bucket: "store-verifications", path: `${role}/../other/pic.png` },
      { bucket: "store-verifications", url: `https://example.supabase.co/storage/v1/object/public/store-verifications/${role}/pic.png` },
    ]) {
      const delBad = await uploadRoute.DELETE(deleteReq("http://localhost/api/upload", badPayload));
      assert.equal(delBad.status, 403);
    }
    const delMissing = await uploadRoute.DELETE(deleteReq("http://localhost/api/upload", { bucket: "store-verifications" }));
    assert.equal(delMissing.status, 400);
    assert.equal(removed.length, 1);
  }

  // Non-owner staff and anonymous cannot upload or delete store-verifications
  for (const role of ["anonymous", "cashier", "kitchen"]) {
    const f = adminFixture(role);
    const fd = new FormData();
    fd.set("bucket", "store-verifications");
    fd.set("file", imageFile());
    const expected = role === "anonymous" ? 401 : 403;
    const uploadRoute = f.load("app/api/upload/route.ts");
    assert.equal((await uploadRoute.POST(new Request("http://localhost/api/upload", { method: "POST", headers: { origin: "http://localhost" }, body: fd }))).status, expected);
    assert.equal((await uploadRoute.DELETE(deleteReq("http://localhost/api/upload", { bucket: "store-verifications", path: `${role}/a.png` }))).status, expected);
  }
});

test("Step 2.5A: ownerStoreView & /api/store never leak adminNotes, return signed preview URL, and clean up replaced/removed storefront photo", async () => {
  const removed = [];
  const signedCalls = [];
  const f = adminFixture("owner", {}, {
    "@/utils/supabase/admin": {
      createAdminClient: () => ({
        storage: {
          from: (bucket) => ({
            async createSignedUrl(filePath, expiresIn) {
              signedCalls.push({ bucket, path: filePath, expiresIn });
              return { data: { signedUrl: `https://example.supabase.co/storage/v1/object/sign/${bucket}/${filePath}?exp=${expiresIn}` }, error: null };
            },
            async remove(paths) {
              removed.push({ bucket, paths: Array.from(paths) });
              return { error: null };
            },
          }),
        },
      }),
    },
  });
  Object.assign(f.state.stores[0], {
    name: "Cafe A",
    promptPayNumber: "0812345678",
    address: "100 Main Rd",
    socialUrl: "https://facebook.com/cafe-a",
    storefrontPhotoPath: "owner/old-front.jpg",
    adminNotes: "TOP SECRET INTERNAL REVIEW NOTE",
  });

  const storeRoute = f.load("app/api/store/route.ts");

  // 1) Public GET ?store=cafe-a exposes none of adminNotes, storefrontPhotoPath, storefrontPhotoUrl, promptPayNumber, ownerId
  const pubRes = await storeRoute.GET(new Request("http://localhost/api/store?store=cafe-a"));
  assert.equal(pubRes.status, 200);
  const pubData = (await pubRes.json()).data;
  for (const forbidden of ["adminNotes", "storefrontPhotoPath", "storefrontPhotoUrl", "promptPayNumber", "ownerId", "address", "socialUrl"]) {
    assert.equal(forbidden in pubData, false, `Public GET leaked ${forbidden}`);
  }

  // 2) Authenticated owner GET returns verification fields + fresh 5-min signed URL, NEVER adminNotes or ownerId
  const ownerRes = await storeRoute.GET(new Request("http://localhost/api/store"));
  assert.equal(ownerRes.status, 200);
  const ownerData = (await ownerRes.json()).data;
  assert.equal("adminNotes" in ownerData, false);
  assert.equal("ownerId" in ownerData, false);
  assert.equal(ownerData.address, "100 Main Rd");
  assert.equal(ownerData.socialUrl, "https://facebook.com/cafe-a");
  assert.equal(ownerData.storefrontPhotoPath, "owner/old-front.jpg");
  assert.equal(ownerData.storefrontPhotoUrl, "https://example.supabase.co/storage/v1/object/sign/store-verifications/owner/old-front.jpg?exp=300");
  assert.equal(signedCalls.length, 1);

  // 3) PUT replaces storefrontPhotoPath -> updates DB then deletes old private file
  const replaceRes = await storeRoute.PUT(new Request("http://localhost/api/store", {
    method: "PUT",
    headers: { "Content-Type": "application/json", origin: "http://localhost" },
    body: JSON.stringify({
      address: "200 New Rd",
      socialUrl: "https://instagram.com/cafea",
      storefrontPhotoPath: "owner/new-front.png",
    }),
  }));
  assert.equal(replaceRes.status, 200);
  const replaceData = (await replaceRes.json()).data;
  assert.equal("adminNotes" in replaceData, false);
  assert.equal(replaceData.address, "200 New Rd");
  assert.equal(replaceData.socialUrl, "https://instagram.com/cafea");
  assert.equal(replaceData.storefrontPhotoPath, "owner/new-front.png");
  assert.equal(replaceData.storefrontPhotoUrl, "https://example.supabase.co/storage/v1/object/sign/store-verifications/owner/new-front.png?exp=300");
  assert.deepEqual(removed, [{ bucket: "store-verifications", paths: ["owner/old-front.jpg"] }]);

  // 4) PUT removes storefrontPhotoPath (null) -> deletes previous private file
  const clearRes = await storeRoute.PUT(new Request("http://localhost/api/store", {
    method: "PUT",
    headers: { "Content-Type": "application/json", origin: "http://localhost" },
    body: JSON.stringify({ storefrontPhotoPath: null }),
  }));
  assert.equal(clearRes.status, 200);
  const clearData = (await clearRes.json()).data;
  assert.equal(clearData.storefrontPhotoPath, null);
  assert.equal(clearData.storefrontPhotoUrl, null);
  assert.deepEqual(removed[1], { bucket: "store-verifications", paths: ["owner/new-front.png"] });

  // 5) PUT rejects foreign storefrontPhotoPath or non-https socialUrl with 400 and 0 writes
  const writesBefore = f.writes.length;
  for (const badBody of [
    { storefrontPhotoPath: "other-owner/hack.png" },
    { socialUrl: "javascript:alert(1)" },
  ]) {
    const res = await storeRoute.PUT(new Request("http://localhost/api/store", {
      method: "PUT",
      headers: { "Content-Type": "application/json", origin: "http://localhost" },
      body: JSON.stringify(badBody),
    }));
    assert.equal(res.status, 400);
  }
  assert.equal(f.writes.length, writesBefore);
});

test("Step 2.5A: Admin Store Inspector (GET), Admin Notes (PATCH update_notes), and Enriched Store List", async () => {
  // Auth guards on GET /api/admin/stores/[id]
  for (const [role, expected] of [["anonymous", 401], ["owner", 403], ["cashier", 403]]) {
    const fDenied = adminFixture(role);
    assert.equal(
      (await fDenied.load("app/api/admin/stores/[id]/route.ts").GET(
        new Request(`http://localhost/api/admin/stores/${STORE_UUID_1}`),
        params(STORE_UUID_1)
      )).status,
      expected
    );
  }

  const f = adminFixture("admin-user", { PLATFORM_ADMIN_EMAILS: "admin@scansip.app" }, {
    "@/utils/supabase/admin": {
      createAdminClient: () => ({
        storage: {
          from: (bucket) => ({
            async createSignedUrl(filePath, expiresIn) {
              return { data: { signedUrl: `https://example.supabase.co/storage/v1/object/sign/${bucket}/${filePath}?exp=${expiresIn}` }, error: null };
            },
          }),
        },
      }),
    },
  });
  f.state.stores = [
    {
      id: STORE_UUID_1,
      ownerId: "owner-1",
      name: "Inspect Cafe",
      slug: "inspect-cafe",
      logoUrl: "https://example.supabase.co/storage/v1/object/public/restaurant-logos/owner-1/logo.png",
      promptPayNumber: "0812345678",
      openingTime: "08:00",
      closingTime: "20:00",
      currency: "THB",
      status: "pending_review",
      plan: "starter",
      maxTables: 25,
      dailyAiLimit: 200,
      contactPhone: "081-234-5678",
      address: "99 ถ.พระราม 9",
      socialUrl: "https://facebook.com/inspect-cafe",
      storefrontPhotoPath: "owner-1/front.jpg",
      adminNotes: "รอเช็ครูปหน้าร้าน",
      statusReason: null,
      reviewedBy: null,
      reviewedAt: null,
      subscriptionEndsAt: null,
      createdAt: new Date("2026-06-05T10:00:00Z"),
      updatedAt: new Date("2026-06-05T10:00:00Z"),
    },
  ];
  f.state.staff.push(
    { id: "st-owner", storeId: STORE_UUID_1, userId: "owner-1", name: "Owner One", email: "owner1@example.com", role: "owner", createdAt: new Date("2026-06-05T10:00:00Z") },
    { id: "st-cashier", storeId: STORE_UUID_1, userId: null, name: "Pending Cashier", email: "cashier@example.com", role: "cashier", createdAt: new Date("2026-06-05T11:00:00Z") }
  );
  f.state.tables.push({ id: "t-1", storeId: STORE_UUID_1, tableNumber: 1 });
  f.state.menuItems.push(
    { id: "m-1", storeId: STORE_UUID_1, name: "Latte", price: "65.00", imageUrl: null, isAvailable: true, createdAt: new Date("2026-06-05T10:00:00Z") },
    { id: "m-2", storeId: STORE_UUID_1, name: "Matcha", price: "80.00", imageUrl: null, isAvailable: true, createdAt: new Date("2026-06-05T12:00:00Z") }
  );
  f.state.orders.push({ id: "o-1", storeId: STORE_UUID_1, orderNumber: "#1" });
  f.state.billPayments.push(
    { id: "bp-1", storeId: STORE_UUID_1, billId: "b1", method: "cash", amountCents: 6500, receivedCents: 10000, changeCents: 3500 },
    { id: "bp-2", storeId: STORE_UUID_1, billId: "b2", method: "transfer", amountCents: 8000, receivedCents: 8000, changeCents: 0 }
  );
  f.state.platformAuditLogs.push({
    id: "log-1",
    actorUserId: ADMIN_UUID,
    actorEmail: "admin@scansip.app",
    action: "admin.update_quota",
    targetStoreId: STORE_UUID_1,
    detail: JSON.stringify({ plan: "starter" }),
    createdAt: new Date("2026-06-05T12:30:00Z"),
  });

  // Enriched GET /api/admin/stores list includes billPaymentCount, address, socialUrl, hasStorefrontPhoto, hasAdminNotes
  const listRes = await f.load("app/api/admin/stores/route.ts").GET(new Request("http://localhost/api/admin/stores"));
  assert.equal(listRes.status, 200);
  const listItem = (await listRes.json()).data[0];
  assert.equal(listItem.billPaymentCount, 2);
  assert.equal(listItem.address, "99 ถ.พระราม 9");
  assert.equal(listItem.socialUrl, "https://facebook.com/inspect-cafe");
  assert.equal(listItem.hasStorefrontPhoto, true);
  assert.equal(listItem.hasAdminNotes, true);

  // GET /api/admin/stores/[id] validation (400 bad UUID, 404 not found)
  const storeAdminRoute = f.load("app/api/admin/stores/[id]/route.ts");
  assert.equal((await storeAdminRoute.GET(new Request("http://localhost/api/admin/stores/bad"), params("bad"))).status, 400);
  assert.equal((await storeAdminRoute.GET(new Request(`http://localhost/api/admin/stores/${STORE_UUID_2}`), params(STORE_UUID_2))).status, 404);

  // GET /api/admin/stores/[id] returns full inspector payload with masked PromptPay and staff without userId
  const inspectRes = await storeAdminRoute.GET(
    new Request(`http://localhost/api/admin/stores/${STORE_UUID_1}`),
    params(STORE_UUID_1)
  );
  assert.equal(inspectRes.status, 200);
  assert.equal(inspectRes.headers.get("cache-control"), "private, no-store");
  const inspect = (await inspectRes.json()).data;
  assert.equal(inspect.store.ownerEmail, "owner1@example.com");
  assert.equal(inspect.store.hasPromptPay, true);
  assert.equal(inspect.store.maskedPromptPay, "081***5678");
  assert.equal("promptPayNumber" in inspect.store, false);
  assert.equal("ownerId" in inspect.store, false);
  assert.equal(inspect.store.adminNotes, "รอเช็ครูปหน้าร้าน");
  assert.equal(inspect.store.storefrontPhotoUrl, "https://example.supabase.co/storage/v1/object/sign/store-verifications/owner-1/front.jpg?exp=300");
  assert.deepEqual(inspect.counts, { tableCount: 1, menuCount: 2, orderCount: 1, billPaymentCount: 2 });
  assert.equal(inspect.staff.length, 2);
  assert.equal(inspect.staff[0].accepted, true);
  assert.equal(inspect.staff[1].accepted, false);
  assert.ok(inspect.staff.every((s) => !("userId" in s)));
  assert.deepEqual(inspect.sampleMenuItems.map((m) => m.name), ["Matcha", "Latte"]);
  assert.equal(inspect.recentAuditLogs.length, 1);

  // PATCH update_notes validation (rejects missing, non-string, >2000 chars)
  for (const badNotes of [undefined, 123, ["x"], "x".repeat(2001)]) {
    const res = await storeAdminRoute.PATCH(
      patchReq(`http://localhost/api/admin/stores/${STORE_UUID_1}`, { action: "update_notes", notes: badNotes }),
      params(STORE_UUID_1)
    );
    assert.equal(res.status, 400);
  }

  // PATCH update_notes saves trimmed note and logs metadata-only audit entry
  const saveNotesRes = await storeAdminRoute.PATCH(
    patchReq(`http://localhost/api/admin/stores/${STORE_UUID_1}`, {
      action: "update_notes",
      notes: "  โทรยืนยันกับเจ้าของร้านแล้ว ผ่าน  ",
    }),
    params(STORE_UUID_1)
  );
  assert.equal(saveNotesRes.status, 200);
  assert.equal((await saveNotesRes.json()).data.adminNotes, "โทรยืนยันกับเจ้าของร้านแล้ว ผ่าน");
  const noteLog = f.state.platformAuditLogs.at(-1);
  assert.equal(noteLog.action, "admin.update_notes");
  assert.deepEqual(JSON.parse(noteLog.detail), { hasNotes: true, length: "โทรยืนยันกับเจ้าของร้านแล้ว ผ่าน".length });

  // Clearing notes to null/empty works
  const clearNotesRes = await storeAdminRoute.PATCH(
    patchReq(`http://localhost/api/admin/stores/${STORE_UUID_1}`, { action: "update_notes", notes: "   " }),
    params(STORE_UUID_1)
  );
  assert.equal(clearNotesRes.status, 200);
  assert.equal((await clearNotesRes.json()).data.adminNotes, null);
  assert.deepEqual(JSON.parse(f.state.platformAuditLogs.at(-1).detail), { hasNotes: false, length: 0 });
});

test("Step 2.5A: DELETE /api/admin/stores/[id] enforces auth, confirmSlug, 2-layer guardrail, rate-limit cleanup, and 3-bucket storage cleanup", async () => {
  // 1) Auth & CSRF checks
  for (const [role, expected] of [["anonymous", 401], ["owner", 403], ["cashier", 403]]) {
    const fDenied = adminFixture(role);
    const res = await fDenied.load("app/api/admin/stores/[id]/route.ts").DELETE(
      deleteReq(`http://localhost/api/admin/stores/${STORE_UUID_1}`, { confirmSlug: "spam-shop", reason: "spam" }),
      params(STORE_UUID_1)
    );
    assert.equal(res.status, expected);
  }

  const removedCalls = [];
  const f = adminFixture("admin-user", { PLATFORM_ADMIN_EMAILS: "admin@scansip.app" }, {
    "@/utils/supabase/admin": {
      createAdminClient: () => ({
        storage: {
          from: (bucket) => ({
            async remove(paths) {
              removedCalls.push({ bucket, paths: Array.from(paths) });
              return { error: null };
            },
          }),
        },
      }),
    },
  });
  f.state.stores = [
    {
      id: STORE_UUID_1,
      ownerId: "spam-owner",
      name: "Spam Shop",
      slug: "spam-shop",
      logoUrl: "https://example.supabase.co/storage/v1/object/public/restaurant-logos/spam-owner/logo.png",
      storefrontPhotoPath: "spam-owner/front.jpg",
      status: "pending_review",
      plan: "free",
      maxTables: 15,
      dailyAiLimit: 100,
    },
    {
      id: STORE_UUID_2,
      ownerId: "active-owner",
      name: "Busy Cafe",
      slug: "busy-cafe",
      logoUrl: "https://example.supabase.co/storage/v1/object/public/restaurant-logos/active-owner/logo.png",
      storefrontPhotoPath: "active-owner/front.png",
      status: "active",
      plan: "pro",
      maxTables: 40,
      dailyAiLimit: 500,
    },
    {
      id: STORE_UUID_3,
      ownerId: "pay-owner",
      name: "Paid Only Cafe",
      slug: "paid-only-cafe",
      logoUrl: null,
      storefrontPhotoPath: null,
      status: "active",
      plan: "free",
      maxTables: 15,
      dailyAiLimit: 100,
    },
  ];
  f.state.tables.push(
    { id: "tbl-spam-1", storeId: STORE_UUID_1, tableNumber: 1 },
    { id: "tbl-keep", storeId: STORE_UUID_2, tableNumber: 1 }
  );
  f.state.menuItems.push(
    {
      id: "m-spam-1",
      storeId: STORE_UUID_1,
      name: "Owned photo",
      price: "10.00",
      imageUrl: "https://example.supabase.co/storage/v1/object/public/menu-photos/spam-owner/m1.png",
    },
    {
      id: "m-spam-foreign",
      storeId: STORE_UUID_1,
      name: "Foreign photo must never be deleted",
      price: "10.00",
      imageUrl: "https://example.supabase.co/storage/v1/object/public/menu-photos/other-owner/keep.png",
    }
  );
  f.state.orders.push({ id: "ord-busy-1", storeId: STORE_UUID_2, orderNumber: "#1" });
  f.state.billPayments.push({ id: "bp-pay-1", storeId: STORE_UUID_3, billId: "b-1", method: "cash", amountCents: 1000, receivedCents: 1000, changeCents: 0 });
  f.state.chatRateLimits.push(
    { id: `store:${STORE_UUID_1}`, windowKey: "2026-06-05", count: 3, lastUsedAt: new Date() },
    { id: "table:tbl-spam-1", windowKey: "h", count: 2, lastUsedAt: new Date() },
    { id: "write:orders:table:tbl-spam-1:60000", windowKey: "1", count: 1, lastUsedAt: new Date() },
    { id: `write:categories:store:${STORE_UUID_1}:60000`, windowKey: "1", count: 1, lastUsedAt: new Date() },
    { id: `write:staff:store:${STORE_UUID_1}:86400000`, windowKey: "1", count: 1, lastUsedAt: new Date() },
    { id: `store:${STORE_UUID_2}`, windowKey: "2026-06-05", count: 5, lastUsedAt: new Date() },
    { id: "write:store-create:user:spam-owner:3600000", windowKey: "1", count: 1, lastUsedAt: new Date() }
  );

  const route = f.load("app/api/admin/stores/[id]/route.ts");

  // 2) Validation & CSRF rejections leave DB and Storage untouched
  assert.equal((await route.DELETE(deleteReq(`http://localhost/api/admin/stores/${STORE_UUID_1}`, { confirmSlug: "spam-shop", reason: "spam" }, { origin: "https://evil.example" }), params(STORE_UUID_1))).status, 403);
  assert.equal((await route.DELETE(deleteReq("http://localhost/api/admin/stores/bad", { confirmSlug: "spam-shop", reason: "spam" }), params("bad"))).status, 400);
  assert.equal((await route.DELETE(deleteReq(`http://localhost/api/admin/stores/${STORE_UUID_1}`, { confirmSlug: "wrong-slug", reason: "spam" }), params(STORE_UUID_1))).status, 400);
  assert.equal((await route.DELETE(deleteReq(`http://localhost/api/admin/stores/${STORE_UUID_1}`, { confirmSlug: "spam-shop", reason: "   " }), params(STORE_UUID_1))).status, 400);
  assert.equal((await route.DELETE(deleteReq(`http://localhost/api/admin/stores/99999999-9999-4999-8999-999999999999`, { confirmSlug: "spam-shop", reason: "spam" }), params("99999999-9999-4999-8999-999999999999"))).status, 404);
  assert.equal(f.writes.length, 0);
  assert.equal(removedCalls.length, 0);

  // 3) Zero-order pending_review spam store deletes immediately, logs permanent audit, cleans chat_rate_limits & 3 buckets (owner-scoped only)
  const spamDelRes = await route.DELETE(
    deleteReq(`http://localhost/api/admin/stores/${STORE_UUID_1}`, { confirmSlug: "spam-shop", reason: "ร้านสแปมทดสอบซ้ำ" }),
    params(STORE_UUID_1)
  );
  assert.equal(spamDelRes.status, 200);
  assert.equal(spamDelRes.headers.get("cache-control"), "private, no-store");
  const spamDel = (await spamDelRes.json()).data;
  assert.equal(spamDel.deletedStoreId, STORE_UUID_1);
  assert.equal(spamDel.slug, "spam-shop");
  assert.equal(spamDel.orderCount, 0);
  assert.equal(spamDel.billPaymentCount, 0);
  assert.equal(spamDel.storageRemovedCount, 3);
  assert.equal(spamDel.storageCleanupFailed, false);
  assert.equal(f.state.stores.some((s) => s.id === STORE_UUID_1), false);

  const deleteAudit = f.state.platformAuditLogs.at(-1);
  assert.equal(deleteAudit.action, "admin.delete_store");
  assert.equal(deleteAudit.targetStoreId, null);
  const deleteDetail = JSON.parse(deleteAudit.detail);
  assert.equal(deleteDetail.deletedStoreId, STORE_UUID_1);
  assert.equal(deleteDetail.slug, "spam-shop");
  assert.equal(deleteDetail.previousStatus, "pending_review");
  assert.equal(deleteDetail.reason, "ร้านสแปมทดสอบซ้ำ");

  // Store/table rate limits removed; other store & user-level anti-abuse counter preserved
  assert.deepEqual(
    f.state.chatRateLimits.map((r) => r.id).sort(),
    [`store:${STORE_UUID_2}`, "write:store-create:user:spam-owner:3600000"]
  );

  // All 3 buckets cleaned; foreign-owner menu photo skipped
  assert.deepEqual(removedCalls, [
    { bucket: "restaurant-logos", paths: ["spam-owner/logo.png"] },
    { bucket: "menu-photos", paths: ["spam-owner/m1.png"] },
    { bucket: "store-verifications", paths: ["spam-owner/front.jpg"] },
  ]);

  // 4) 2-Layer Guardrail: active store with orders > 0 OR billPayments > 0 returns 409
  const writesBeforeGuard = f.writes.length;
  const blockedOrders = await route.DELETE(
    deleteReq(`http://localhost/api/admin/stores/${STORE_UUID_2}`, { confirmSlug: "busy-cafe", reason: "ปิดกิจการ" }),
    params(STORE_UUID_2)
  );
  assert.equal(blockedOrders.status, 409);
  const blockedPayments = await route.DELETE(
    deleteReq(`http://localhost/api/admin/stores/${STORE_UUID_3}`, { confirmSlug: "paid-only-cafe", reason: "ปิดกิจการ" }),
    params(STORE_UUID_3)
  );
  assert.equal(blockedPayments.status, 409);
  assert.equal(f.writes.length, writesBeforeGuard);
  assert.equal(f.state.stores.some((s) => s.id === STORE_UUID_2), true);
  assert.equal(f.state.stores.some((s) => s.id === STORE_UUID_3), true);

  // 5) After suspending busy-cafe first, hard-delete SUCCEEDS and cleans orders + store + storage
  const suspendRes = await route.PATCH(
    patchReq(`http://localhost/api/admin/stores/${STORE_UUID_2}`, { action: "suspend", reason: "เตรียมลบถาวร" }),
    params(STORE_UUID_2)
  );
  assert.equal(suspendRes.status, 200);

  const busyDelRes = await route.DELETE(
    deleteReq(`http://localhost/api/admin/stores/${STORE_UUID_2}`, { confirmSlug: "busy-cafe", reason: "เจ้าของร้านขอลบบัญชี" }),
    params(STORE_UUID_2)
  );
  assert.equal(busyDelRes.status, 200);
  const busyDel = (await busyDelRes.json()).data;
  assert.equal(busyDel.deletedStoreId, STORE_UUID_2);
  assert.equal(busyDel.orderCount, 1);
  assert.equal(busyDel.storageRemovedCount, 2);
  assert.equal(busyDel.storageCleanupFailed, false);
  assert.equal(f.state.stores.some((s) => s.id === STORE_UUID_2), false);
  assert.equal(f.state.orders.some((o) => o.storeId === STORE_UUID_2), false);

  // 6) Partial storage cleanup failure still returns 200 with storageCleanupFailed: true
  const fFailStorage = adminFixture("admin-user", { PLATFORM_ADMIN_EMAILS: "admin@scansip.app" }, {
    "@/utils/supabase/admin": {
      createAdminClient: () => ({
        storage: {
          from: (bucket) => ({
            async remove() {
              if (bucket === "restaurant-logos") return { error: new Error("temporary storage outage") };
              return { error: null };
            },
          }),
        },
      }),
    },
  });
  fFailStorage.state.stores = [{
    id: STORE_UUID_1,
    ownerId: "u-fail",
    name: "Partial Fail",
    slug: "partial-fail",
    logoUrl: "https://example.supabase.co/storage/v1/object/public/restaurant-logos/u-fail/logo.png",
    storefrontPhotoPath: "u-fail/front.png",
    status: "pending_review",
  }];
  const partialRes = await fFailStorage.load("app/api/admin/stores/[id]/route.ts").DELETE(
    deleteReq(`http://localhost/api/admin/stores/${STORE_UUID_1}`, { confirmSlug: "partial-fail", reason: "cleanup test" }),
    params(STORE_UUID_1)
  );
  assert.equal(partialRes.status, 200);
  const partialData = (await partialRes.json()).data;
  assert.equal(partialData.storageCleanupFailed, true);
  assert.equal(partialData.storageRemovedCount, 1);
});

test("Step 2.5A: reconcileOrphanedUploads('store-verifications') protects referenced private paths and deletes stale orphans + Migration 0018", async () => {
  const now = Date.parse("2026-06-15T12:00:00Z");
  const removed = [];
  const f = adminFixture("owner", {}, {
    "@/utils/supabase/admin": {
      createAdminClient: () => ({
        storage: {
          from: (bucket) => ({
            async list(prefix) {
              assert.equal(bucket, "store-verifications");
              if (!prefix) return { data: [{ name: "owner", id: null }], error: null };
              return {
                data: [
                  { name: "referenced.jpg", id: "1", updated_at: "2026-06-01T00:00:00Z" },
                  { name: "recent-orphan.jpg", id: "2", updated_at: "2026-06-15T06:00:00Z" },
                  { name: "stale-orphan.jpg", id: "3", updated_at: "2026-06-10T00:00:00Z" },
                ],
                error: null,
              };
            },
            async remove(paths) {
              removed.push(...paths);
              return { error: null };
            },
          }),
        },
      }),
    },
  });
  f.state.stores[0].storefrontPhotoPath = "owner/referenced.jpg";

  const summary = await f.load("lib/storage-reconcile.ts").reconcileOrphanedUploads("store-verifications", { now });
  assert.equal(summary.bucket, "store-verifications");
  assert.equal(summary.referencedCount, 1);
  assert.equal(summary.orphanCount, 1);
  assert.equal(summary.removed, 1);
  assert.deepEqual(Array.from(summary.orphans), ["owner/stale-orphan.jpg"]);
  assert.deepEqual(removed, ["owner/stale-orphan.jpg"]);

  // Migration 0018 SQL checks
  const sql0018 = fs.readFileSync(path.join(root, "drizzle/0018_store_verification_and_admin_notes.sql"), "utf8");
  for (const token of [
    "SET LOCAL lock_timeout = '3s'",
    "SET LOCAL statement_timeout = '30s'",
    'ADD COLUMN IF NOT EXISTS "address" text',
    'ADD COLUMN IF NOT EXISTS "social_url" text',
    'ADD COLUMN IF NOT EXISTS "storefront_photo_path" text',
    'ADD COLUMN IF NOT EXISTS "admin_notes" text',
    "to_regclass('storage.buckets') IS NOT NULL",
    "'store-verifications'",
    "ON CONFLICT (id) DO NOTHING",
  ]) {
    assert.ok(sql0018.includes(token), `Missing ${token} in migration 0018`);
  }
});

// --- 6. Step 2.6: Multiple Storefront Verification Photos (up to MAX_STOREFRONT_PHOTOS = 5) ---

test("Step 2.6: onboarding accepts up to 5 storefront photos, dedupes, rejects 6th or non-array, and notifies count", async () => {
  const fivePaths = [
    "new-user/front-1.jpg",
    "new-user/front-2.jpg",
    "new-user/front-3.png",
    "new-user/front-4.webp",
    "new-user/front-5.jpg",
  ];
  const webhookCalls = [];
  const fOk = adminFixture(
    "new-user",
    { ADMIN_NOTIFY_WEBHOOK_URL: "https://hooks.example.com/notify" },
    {},
    {
      fetch: async (url, options) => {
        webhookCalls.push({ url, body: JSON.parse(options.body) });
        return Response.json({ ok: true });
      },
    }
  );
  const created = await fOk.load("app/actions/owner-auth.ts").createStoreOnboarding({
    name: "Five Photo Cafe",
    slug: "five-photo-cafe",
    storefrontPhotoPaths: [...fivePaths, "new-user/front-1.jpg"], // includes duplicate -> dedupes to 5
    storefrontPhotoPath: fivePaths[0],
  });
  assert.equal(created.success, true);
  assert.deepEqual(Array.from(created.store.storefrontPhotoPaths), fivePaths);
  assert.equal(created.store.storefrontPhotoPath, fivePaths[0]);
  assert.equal("adminNotes" in created.store, false);
  assert.equal("ownerId" in created.store, false);
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(webhookCalls.length, 1);
  assert.match(webhookCalls[0].body.content, /รูปหน้าร้าน: แนบแล้ว 5 รูป/);
  assert.equal(webhookCalls[0].body.content.includes("front-1.jpg"), false);

  // Zero photos notifies "ยังไม่ได้แนบ"
  const zeroWebhookCalls = [];
  const fZero = adminFixture(
    "new-user",
    { ADMIN_NOTIFY_WEBHOOK_URL: "https://hooks.example.com/notify" },
    {},
    {
      fetch: async (_url, options) => {
        zeroWebhookCalls.push(JSON.parse(options.body));
        return Response.json({ ok: true });
      },
    }
  );
  const createdZero = await fZero.load("app/actions/owner-auth.ts").createStoreOnboarding({
    name: "Zero Photo Cafe",
    slug: "zero-photo-cafe",
    storefrontPhotoPaths: [],
  });
  assert.equal(createdZero.success, true);
  assert.deepEqual(Array.from(createdZero.store.storefrontPhotoPaths), []);
  assert.equal(createdZero.store.storefrontPhotoPath, null);
  await new Promise((r) => setTimeout(r, 10));
  assert.match(zeroWebhookCalls[0].content, /รูปหน้าร้าน: ยังไม่ได้แนบ/);

  // 6th distinct photo rejected (400) with 0 DB writes
  const sixPaths = [...fivePaths, "new-user/front-6.jpg"];
  const fSix = adminFixture("new-user");
  const sixRes = await fSix.load("app/api/store/route.ts").POST(
    new Request("http://localhost/api/store", {
      method: "POST",
      headers: { "Content-Type": "application/json", origin: "http://localhost" },
      body: JSON.stringify({ name: "Six Cafe", slug: "six-cafe", storefrontPhotoPaths: sixPaths }),
    })
  );
  assert.equal(sixRes.status, 400);
  const sixJson = await sixRes.json();
  assert.match(sixJson.error, /สูงสุด 5 รูป/);
  assert.equal(fSix.writes.length, 0);

  // Non-array or foreign path inside array rejected (400) with 0 DB writes
  for (const badPaths of ["new-user/front-1.jpg", { a: 1 }, ["new-user/front-1.jpg", "other-user/hack.jpg"], [123]]) {
    const fBad = adminFixture("new-user");
    const res = await fBad.load("app/api/store/route.ts").POST(
      new Request("http://localhost/api/store", {
        method: "POST",
        headers: { "Content-Type": "application/json", origin: "http://localhost" },
        body: JSON.stringify({ name: "Bad Multi", slug: "bad-multi", storefrontPhotoPaths: badPaths }),
      })
    );
    assert.equal(res.status, 400, JSON.stringify(badPaths));
    assert.equal(fBad.writes.length, 0);
  }
});

test("Step 2.6: /api/store GET signs all photos, PUT diff-deletes only removed paths and rejects 6th photo", async () => {
  const removed = [];
  const signedCalls = [];
  const f = adminFixture("owner", {}, {
    "@/utils/supabase/admin": {
      createAdminClient: () => ({
        storage: {
          from: (bucket) => ({
            async createSignedUrl(filePath, expiresIn) {
              signedCalls.push({ bucket, path: filePath, expiresIn });
              return { data: { signedUrl: `https://example.supabase.co/storage/v1/object/sign/${bucket}/${filePath}?exp=${expiresIn}` }, error: null };
            },
            async remove(paths) {
              removed.push({ bucket, paths: Array.from(paths) });
              return { error: null };
            },
          }),
        },
      }),
    },
  });
  Object.assign(f.state.stores[0], {
    name: "Multi Cafe",
    storefrontPhotoPaths: ["owner/p1.jpg", "owner/p2.jpg", "owner/p3.jpg"],
    storefrontPhotoPath: "owner/p1.jpg",
  });

  const storeRoute = f.load("app/api/store/route.ts");

  // Public GET must not expose storefrontPhotoPaths or storefrontPhotoUrls
  const pubData = (await (await storeRoute.GET(new Request("http://localhost/api/store?store=cafe-a"))).json()).data;
  assert.equal("storefrontPhotoPaths" in pubData, false);
  assert.equal("storefrontPhotoUrls" in pubData, false);

  // Owner GET returns all 3 paths and 3 signed URLs
  const getRes = await storeRoute.GET(new Request("http://localhost/api/store"));
  assert.equal(getRes.status, 200);
  const getData = (await getRes.json()).data;
  assert.deepEqual(getData.storefrontPhotoPaths, ["owner/p1.jpg", "owner/p2.jpg", "owner/p3.jpg"]);
  assert.equal(getData.storefrontPhotoUrls.length, 3);
  assert.equal(getData.storefrontPhotoPath, "owner/p1.jpg");
  assert.equal(getData.storefrontPhotoUrl, getData.storefrontPhotoUrls[0]);
  assert.equal(signedCalls.length, 3);

  // PUT keeps p1 & p3, removes p2, adds p4 & p5 -> diff-deletes ONLY ["owner/p2.jpg"]
  const putRes = await storeRoute.PUT(new Request("http://localhost/api/store", {
    method: "PUT",
    headers: { "Content-Type": "application/json", origin: "http://localhost" },
    body: JSON.stringify({
      storefrontPhotoPaths: ["owner/p1.jpg", "owner/p3.jpg", "owner/p4.jpg", "owner/p5.jpg"],
    }),
  }));
  assert.equal(putRes.status, 200);
  const putData = (await putRes.json()).data;
  assert.deepEqual(putData.storefrontPhotoPaths, ["owner/p1.jpg", "owner/p3.jpg", "owner/p4.jpg", "owner/p5.jpg"]);
  assert.equal(putData.storefrontPhotoPath, "owner/p1.jpg");
  assert.equal(putData.storefrontPhotoUrls.length, 4);
  assert.deepEqual(removed, [{ bucket: "store-verifications", paths: ["owner/p2.jpg"] }]);

  // PUT with 6 photos rejected (400) with no writes and no deletions
  const writesBefore = f.writes.length;
  const sixPut = await storeRoute.PUT(new Request("http://localhost/api/store", {
    method: "PUT",
    headers: { "Content-Type": "application/json", origin: "http://localhost" },
    body: JSON.stringify({
      storefrontPhotoPaths: [
        "owner/p1.jpg", "owner/p3.jpg", "owner/p4.jpg", "owner/p5.jpg", "owner/p6.jpg", "owner/p7.jpg",
      ],
    }),
  }));
  assert.equal(sixPut.status, 400);
  assert.equal(f.writes.length, writesBefore);
  assert.equal(removed.length, 1);
});

test("Step 2.6: Admin list/Inspector return all 5 signed photos, Safe Hard-Delete removes all 5, reconcile protects all, and migration 0019 matches schema", async () => {
  const fivePaths = [
    "owner-5/p1.jpg",
    "owner-5/p2.jpg",
    "owner-5/p3.jpg",
    "owner-5/p4.jpg",
    "owner-5/p5.jpg",
  ];
  const removedCalls = [];
  const f = adminFixture("admin-user", { PLATFORM_ADMIN_EMAILS: "admin@scansip.app" }, {
    "@/utils/supabase/admin": {
      createAdminClient: () => ({
        storage: {
          from: (bucket) => ({
            async createSignedUrl(filePath, expiresIn) {
              return { data: { signedUrl: `https://example.supabase.co/storage/v1/object/sign/${bucket}/${filePath}?exp=${expiresIn}` }, error: null };
            },
            async list(prefix) {
              if (!prefix) return { data: [{ name: "owner-5", id: null }], error: null };
              return {
                data: [
                  ...fivePaths.map((p, idx) => ({ name: p.split("/")[1], id: String(idx + 1), updated_at: "2026-06-01T00:00:00Z" })),
                  { name: "orphan-6.jpg", id: "99", updated_at: "2026-06-01T00:00:00Z" },
                ],
                error: null,
              };
            },
            async remove(paths) {
              removedCalls.push({ bucket, paths: Array.from(paths) });
              return { error: null };
            },
          }),
        },
      }),
    },
  });
  f.state.stores = [{
    id: STORE_UUID_1,
    ownerId: "owner-5",
    name: "Gallery Cafe",
    slug: "gallery-cafe",
    logoUrl: null,
    storefrontPhotoPaths: [...fivePaths],
    storefrontPhotoPath: fivePaths[0],
    status: "pending_review",
    plan: "free",
    maxTables: 15,
    dailyAiLimit: 100,
    createdAt: new Date("2026-06-05T10:00:00Z"),
    updatedAt: new Date("2026-06-05T10:00:00Z"),
  }];

  // 1) GET /api/admin/stores returns storefrontPhotoCount: 5 and hasStorefrontPhoto: true
  const listRes = await f.load("app/api/admin/stores/route.ts").GET(new Request("http://localhost/api/admin/stores"));
  assert.equal(listRes.status, 200);
  const listStore = (await listRes.json()).data[0];
  assert.equal(listStore.storefrontPhotoCount, 5);
  assert.equal(listStore.hasStorefrontPhoto, true);

  // 2) GET /api/admin/stores/[id] Inspector signs all 5 photos in parallel
  const detailRoute = f.load("app/api/admin/stores/[id]/route.ts");
  const inspectRes = await detailRoute.GET(new Request(`http://localhost/api/admin/stores/${STORE_UUID_1}`), params(STORE_UUID_1));
  assert.equal(inspectRes.status, 200);
  const inspected = (await inspectRes.json()).data.store;
  assert.deepEqual(inspected.storefrontPhotoPaths, fivePaths);
  assert.equal(inspected.storefrontPhotoUrls.length, 5);
  assert.equal(inspected.storefrontPhotoPath, fivePaths[0]);
  assert.equal(inspected.storefrontPhotoUrl, inspected.storefrontPhotoUrls[0]);
  assert.equal(inspected.storefrontPhotoCount, 5);

  // 3) reconcileOrphanedUploads("store-verifications") protects all 5 array entries and deletes only orphan-6.jpg
  const reconcileSummary = await f.load("lib/storage-reconcile.ts").reconcileOrphanedUploads("store-verifications", {
    now: Date.parse("2026-06-15T12:00:00Z"),
  });
  assert.equal(reconcileSummary.referencedCount, 5);
  assert.equal(reconcileSummary.orphanCount, 1);
  assert.deepEqual(Array.from(reconcileSummary.orphans), ["owner-5/orphan-6.jpg"]);
  assert.deepEqual(removedCalls[0], { bucket: "store-verifications", paths: ["owner-5/orphan-6.jpg"] });

  // 4) DELETE /api/admin/stores/[id] removes all 5 photos from store-verifications post-commit
  removedCalls.length = 0;
  const delRes = await detailRoute.DELETE(
    deleteReq(`http://localhost/api/admin/stores/${STORE_UUID_1}`, { confirmSlug: "gallery-cafe", reason: "ลบเทสต์ 5 รูป" }),
    params(STORE_UUID_1)
  );
  assert.equal(delRes.status, 200);
  const delData = (await delRes.json()).data;
  assert.equal(delData.storageRemovedCount, 5);
  assert.equal(delData.storageCleanupFailed, false);
  assert.deepEqual(removedCalls, [{ bucket: "store-verifications", paths: fivePaths }]);

  // 5) Migration 0019 SQL checks
  const sql0019 = fs.readFileSync(path.join(root, "drizzle/0019_multiple_storefront_photos.sql"), "utf8");
  for (const token of [
    "SET LOCAL lock_timeout = '3s'",
    "SET LOCAL statement_timeout = '30s'",
    'ALTER TABLE "stores" ADD COLUMN IF NOT EXISTS "storefront_photo_paths" text[] DEFAULT \'{}\'::text[] NOT NULL',
    'UPDATE "stores" SET "storefront_photo_paths" = ARRAY["storefront_photo_path"] WHERE "storefront_photo_path" IS NOT NULL AND cardinality("storefront_photo_paths") = 0',
    "stores_storefront_photo_paths_check",
    'cardinality("storefront_photo_paths") <= 5',
  ]) {
    assert.ok(sql0019.includes(token), `Missing ${token} in migration 0019`);
  }
});
