import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { NextRequest } from "next/server.js";
import { fixture, request, params } from "./helpers.mjs";
import { imageFile } from "./image-fixtures.mjs";

const root = path.resolve(import.meta.dirname, "..");

const ORDER_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const MISSING_ID = "ffffffff-ffff-4fff-8fff-ffffffffffff";
const INVITE_ID = "11111111-1111-4111-8111-111111111111";

test("SFND-02: public /api/store omits promptPayNumber while QR-authenticated /api/customer/session returns it", async () => {
  const f = fixture("anonymous");
  f.state.stores[0].promptPayNumber = "0891234567";
  f.state.tables.push({
    id: "table-a",
    storeId: "shop-a",
    tableNumber: 1,
    status: "occupied",
    currentSessionToken: "round-a",
    currentQrToken: "qr-a",
    qrExpiresAt: new Date(Date.now() + 3600_000),
  });

  const publicRes = await f.load("app/api/store/route.ts").GET(new Request("http://localhost/api/store?store=cafe-a"));
  assert.equal(publicRes.status, 200);
  const publicBody = await publicRes.json();
  assert.equal("promptPayNumber" in publicBody.data, false);
  assert.equal("ownerId" in publicBody.data, false);

  const sessionRes = await f.load("app/api/customer/session/route.ts").GET(
    new Request("http://localhost/api/customer/session?store=cafe-a&table=1", {
      headers: { Authorization: "Bearer qr-a" },
    })
  );
  assert.equal(sessionRes.status, 200);
  assert.equal(sessionRes.headers.get("cache-control"), "private, no-store");
  assert.equal((await sessionRes.json()).data.promptPayNumber, "0891234567");

  const badSessionRes = await f.load("app/api/customer/session/route.ts").GET(
    new Request("http://localhost/api/customer/session?store=cafe-a&table=1", {
      headers: { Authorization: "Bearer wrong-qr" },
    })
  );
  assert.equal(badSessionRes.status, 403);

  const ownerFixture = fixture("owner");
  ownerFixture.state.stores[0].promptPayNumber = "0891234567";
  const ownerRes = await ownerFixture.load("app/api/store/route.ts").GET(new Request("http://localhost/api/store"));
  assert.equal(ownerRes.status, 200);
  assert.equal(ownerRes.headers.get("cache-control"), "private, no-store");
  const ownerBody = await ownerRes.json();
  assert.equal(ownerBody.data.promptPayNumber, "0891234567");
  assert.equal("ownerId" in ownerBody.data, false);
});

test("SFND-03: GET /api/orders/[id] eliminates cross-tenant existence oracle and supports Bearer auth", async () => {
  const f = fixture("anonymous");
  f.state.tables.push(
    {
      id: "table-a",
      storeId: "shop-a",
      tableNumber: 1,
      status: "occupied",
      currentSessionToken: "round-a",
      currentQrToken: "qr-a",
      qrExpiresAt: new Date(Date.now() + 3600_000),
    },
    {
      id: "table-b",
      storeId: "shop-b",
      tableNumber: 1,
      status: "occupied",
      currentSessionToken: "round-b",
      currentQrToken: "qr-b",
      qrExpiresAt: new Date(Date.now() + 3600_000),
    }
  );
  f.state.orders.push({
    id: ORDER_A,
    storeId: "shop-a",
    tableId: "table-a",
    tableNumber: 1,
    sessionToken: "round-a",
    status: "pending",
    paymentStatus: "unpaid",
    totalAmount: "65.00",
    createdAt: new Date(),
  });

  let orderQueries = 0;
  const origTx = f.db.transaction;
  f.db.transaction = async (fn) => origTx(async (tx) => {
    const origFindFirst = tx.query.orders.findFirst;
    tx.query.orders.findFirst = async (opts) => {
      orderQueries++;
      return origFindFirst(opts);
    };
    return fn(tx);
  });

  const route = f.load("app/api/orders/[id]/route.ts");

  // Invalid token returns identical 403 for existing order vs missing UUID without touching orders table.
  const invalidExisting = await route.GET(new Request(`http://localhost/api/orders/${ORDER_A}?token=bogus`), params(ORDER_A));
  const invalidMissing = await route.GET(new Request(`http://localhost/api/orders/${MISSING_ID}?token=bogus`), params(MISSING_ID));
  assert.equal(invalidExisting.status, 403);
  assert.equal(invalidMissing.status, 403);
  assert.equal(orderQueries, 0);

  // Valid foreign-store token also gets identical 403 for another store's existing order vs missing UUID.
  const foreignExisting = await route.GET(
    new Request(`http://localhost/api/orders/${ORDER_A}`, { headers: { Authorization: "Bearer qr-b" } }),
    params(ORDER_A)
  );
  const foreignMissing = await route.GET(
    new Request(`http://localhost/api/orders/${MISSING_ID}`, { headers: { Authorization: "Bearer qr-b" } }),
    params(MISSING_ID)
  );
  assert.equal(foreignExisting.status, 403);
  assert.equal(foreignMissing.status, 403);

  // Valid same-table Bearer token succeeds without placing token in query string.
  const validBearer = await route.GET(
    new Request(`http://localhost/api/orders/${ORDER_A}`, { headers: { Authorization: "Bearer qr-a" } }),
    params(ORDER_A)
  );
  assert.equal(validBearer.status, 200);
  assert.equal((await validBearer.json()).data.id, ORDER_A);
});

test("SFND-04: middleware preserves Cache-Control: private, no-store even when setAll receives empty headers", async () => {
  const f = fixture(
    "owner",
    {
      "@supabase/ssr": {
        createServerClient(_url, _key, { cookies }) {
          return {
            auth: {
              async getUser() {
                cookies.setAll([{ name: "sb-test", value: "refreshed", options: { path: "/" } }], {});
                return { data: { user: f.context.user }, error: null };
              },
            },
          };
        },
      },
    },
    { process: { env: { NEXT_PUBLIC_SUPABASE_URL: "https://example.supabase.co", NEXT_PUBLIC_SUPABASE_ANON_KEY: "test-only" } } }
  );

  const { updateSession } = f.load("utils/supabase/middleware.ts");
  for (const pathname of ["/dashboard", "/frontdesk", "/r/cafe-a/table/1"]) {
    const res = await updateSession(new NextRequest("http://localhost" + pathname));
    assert.equal(res.headers.get("cache-control"), "private, no-store", pathname);
    assert.equal(res.cookies.get("sb-test")?.value, "refreshed", pathname);
  }
  const apiRes = await updateSession(new NextRequest("http://localhost/api/orders"));
  assert.equal(apiRes.headers.get("cache-control"), "private, no-store", "/api/orders");
});

test("SFND-05: cross-origin Origin and Sec-Fetch-Site headers are rejected on mutating API routes and middleware", async () => {
  const f = fixture(
    "owner",
    {},
    { process: { env: { NEXT_PUBLIC_SUPABASE_URL: "https://example.supabase.co", NEXT_PUBLIC_SUPABASE_ANON_KEY: "test-only" } } }
  );
  const { updateSession } = f.load("utils/supabase/middleware.ts");

  const crossOriginApi = new NextRequest("http://localhost/api/menu", {
    method: "POST",
    headers: { host: "localhost", origin: "https://evil.example", "content-type": "application/json" },
  });
  const mwRes = await updateSession(crossOriginApi);
  assert.equal(mwRes.status, 403);
  assert.equal(mwRes.headers.get("cache-control"), "private, no-store");

  const crossSiteFetch = new NextRequest("http://localhost/api/store", {
    method: "PUT",
    headers: { host: "localhost", "sec-fetch-site": "cross-site", "content-type": "application/json" },
  });
  assert.equal((await updateSession(crossSiteFetch)).status, 403);

  const makeCrossOrigin = (url, body = {}, method = "POST") =>
    new Request(url, {
      method,
      headers: { host: "localhost", origin: "https://evil.example", "content-type": "application/json" },
      body: JSON.stringify(body),
    });

  const checks = [
    () => f.load("app/api/store/route.ts").PUT(makeCrossOrigin("http://localhost/api/store", { name: "X" }, "PUT")),
    () => f.load("app/api/store/route.ts").POST(makeCrossOrigin("http://localhost/api/store", { name: "X", slug: "x" })),
    () => f.load("app/api/menu/route.ts").POST(makeCrossOrigin("http://localhost/api/menu", { name: "Tea", price: 50 })),
    () => f.load("app/api/menu/[id]/route.ts").PATCH(makeCrossOrigin("http://localhost/api/menu/1", { name: "Tea" }, "PATCH"), params("1")),
    () => f.load("app/api/menu/[id]/route.ts").DELETE(new Request("http://localhost/api/menu/1", { method: "DELETE", headers: { host: "localhost", origin: "https://evil.example" } }), params("1")),
    () => f.load("app/api/tables/route.ts").POST(makeCrossOrigin("http://localhost/api/tables", { action: "open_session", tableNumber: 1 })),
    () => f.load("app/api/categories/route.ts").POST(makeCrossOrigin("http://localhost/api/categories", { name: "Drinks" })),
    () => f.load("app/api/staff/route.ts").POST(makeCrossOrigin("http://localhost/api/staff", { email: "a@b.com", role: "cashier" })),
    () => f.load("app/api/staff/[id]/route.ts").PATCH(makeCrossOrigin("http://localhost/api/staff/1", { role: "kitchen" }, "PATCH"), params("1")),
    () => f.load("app/api/staff/[id]/route.ts").DELETE(new Request("http://localhost/api/staff/1", { method: "DELETE", headers: { host: "localhost", origin: "https://evil.example" } }), params("1")),
    () => f.load("app/api/orders/[id]/route.ts").PATCH(makeCrossOrigin("http://localhost/api/orders/1", { status: "preparing" }, "PATCH"), params("1")),
    () => f.load("app/api/bills/[id]/payment/route.ts").POST(makeCrossOrigin("http://localhost/api/bills/1/payment", {}), params("1")),
    () => f.load("app/api/service-requests/[id]/route.ts").PATCH(makeCrossOrigin("http://localhost/api/service-requests/1", { status: "resolved" }, "PATCH"), params("1")),
    () => f.load("app/api/upload/route.ts").DELETE(makeCrossOrigin("http://localhost/api/upload", { url: "x" }, "DELETE")),
    () => f.load("app/api/upload/route.ts").POST(new Request("http://localhost/api/upload", { method: "POST", headers: { host: "localhost", "sec-fetch-site": "cross-site", "content-type": "multipart/form-data; boundary=x" }, body: "--x--" })),
  ];

  for (const run of checks) {
    const res = await run();
    assert.equal(res.status, 403);
  }
  assert.equal(f.writes.length, 0);
});

test("SFND-06: signInWithGoogleOwner ignores forged x-forwarded headers and validates Host/APP_ORIGIN", async () => {
  let capturedRedirectTo = null;
  let redirectTarget = null;
  let currentHeaders = new Headers({
    host: "scansip.example.com",
    "x-forwarded-host": "attacker.evil",
    "x-forwarded-proto": "http",
  });

  const makeFixture = (env = {}) =>
    fixture(
      "anonymous",
      {
        "next/headers": { headers: async () => currentHeaders },
        "next/navigation": {
          redirect: (url) => {
            redirectTarget = url;
            throw new Error("NEXT_REDIRECT");
          },
        },
        "@/utils/supabase/server": {
          createClient: async () => ({
            auth: {
              async signInWithOAuth({ options }) {
                capturedRedirectTo = options.redirectTo;
                return { data: { url: "https://accounts.google.com/o/oauth2/auth" }, error: null };
              },
            },
          }),
        },
      },
      { process: { env: { NODE_ENV: "production", ...env } } }
    );

  // Forged x-forwarded-host/proto must be ignored in favor of Host + https in production.
  const f1 = makeFixture();
  await assert.rejects(() => f1.load("app/actions/owner-auth.ts").signInWithGoogleOwner(), /NEXT_REDIRECT/);
  assert.equal(capturedRedirectTo, "https://scansip.example.com/auth/callback");
  assert.equal(redirectTarget, "https://accounts.google.com/o/oauth2/auth");

  // Configured APP_ORIGIN takes precedence over Host.
  capturedRedirectTo = null;
  const f2 = makeFixture({ APP_ORIGIN: "https://app.scansip.th" });
  await assert.rejects(() => f2.load("app/actions/owner-auth.ts").signInWithGoogleOwner(), /NEXT_REDIRECT/);
  assert.equal(capturedRedirectTo, "https://app.scansip.th/auth/callback");

  // Malformed Host fails closed without calling signInWithOAuth.
  capturedRedirectTo = null;
  currentHeaders = new Headers({ host: "good.example@attacker.evil" });
  const f3 = makeFixture();
  const failed = await f3.load("app/actions/owner-auth.ts").signInWithGoogleOwner();
  assert.equal(failed.success, false);
  assert.equal(capturedRedirectTo, null);
});

test("SFND-07: GET /api/bills?scope=active skips closed history, JSON limits reject oversized payloads, and write quotas enforce 429", async () => {
  const f = fixture("owner");
  f.state.tables.push({
    id: "table-1",
    storeId: "shop-a",
    tableNumber: 1,
    status: "occupied",
    currentSessionToken: "active-round",
    sessionStartedAt: new Date("2026-10-20T05:00:00Z"),
  });
  f.state.orders.push(
    {
      id: "11111111-1111-4111-8111-111111111111",
      storeId: "shop-a",
      tableNumber: 1,
      sessionToken: "active-round",
      orderNumber: "#A1",
      status: "pending",
      paymentStatus: "unpaid",
      totalAmount: "50.00",
      createdAt: new Date("2026-10-20T05:01:00Z"),
    },
    {
      id: "22222222-2222-4222-8222-222222222222",
      storeId: "shop-a",
      tableNumber: 1,
      sessionToken: "closed-round-old",
      orderNumber: "#H1",
      status: "completed",
      paymentStatus: "paid",
      totalAmount: "90.00",
      createdAt: new Date("2026-10-19T05:01:00Z"),
    }
  );

  const fetched = [];
  const origFind = f.db.query.orders.findMany;
  f.db.query.orders.findMany = async (opts) => {
    const rows = await origFind(opts);
    fetched.push(rows.map((r) => r.id));
    return rows;
  };

  const activeRes = await f.load("app/api/bills/route.ts").GET(new Request("http://localhost/api/bills?view=current&scope=active"));
  assert.equal(activeRes.status, 200);
  const activeBody = await activeRes.json();
  assert.equal(activeBody.data.length, 1);
  assert.equal(activeBody.historyCount, 0);
  assert.equal(fetched.flat().includes("22222222-2222-4222-8222-222222222222"), false);

  // Oversized JSON bodies must be rejected with 413.
  const hugeJson = JSON.stringify({ name: "x".repeat(70_000) });
  const bigReq = (url, method = "POST") =>
    new Request(url, { method, headers: { "Content-Type": "application/json" }, body: hugeJson });

  assert.equal((await f.load("app/api/store/route.ts").PUT(bigReq("http://localhost/api/store", "PUT"))).status, 413);
  assert.equal((await f.load("app/api/categories/route.ts").POST(bigReq("http://localhost/api/categories"))).status, 413);
  assert.equal((await f.load("app/api/staff/route.ts").POST(bigReq("http://localhost/api/staff"))).status, 413);
  assert.equal((await f.load("app/api/tables/route.ts").POST(bigReq("http://localhost/api/tables"))).status, 413);
  assert.equal((await f.load("app/api/orders/[id]/route.ts").PATCH(bigReq("http://localhost/api/orders/1", "PATCH"), params("1"))).status, 413);

  // Wrong Content-Type must be rejected with 415.
  const plainReq = new Request("http://localhost/api/categories", {
    method: "POST",
    headers: { "Content-Type": "text/plain" },
    body: JSON.stringify({ name: "Tea" }),
  });
  assert.equal((await f.load("app/api/categories/route.ts").POST(plainReq)).status, 415);

  // Exhausting category write quota returns 429 with Retry-After.
  const catRoute = f.load("app/api/categories/route.ts");
  for (let i = 0; i < 30; i++) {
    const res = await catRoute.POST(request({ name: `Cat ${i}` }));
    assert.equal(res.status, 201);
  }
  const limited = await catRoute.POST(request({ name: "Cat 31" }));
  assert.equal(limited.status, 429);
  assert.ok(Number(limited.headers.get("retry-after")) >= 1);

  // Invitations quota returns 429 after 20 attempts in 1 minute.
  const invFixture = fixture("new-user");
  const invRoute = invFixture.load("app/api/staff/invitations/route.ts");
  for (let i = 0; i < 20; i++) {
    const res = await invRoute.DELETE(request({ invitationId: INVITE_ID }));
    assert.equal(res.status, 404);
  }
  const invLimited = await invRoute.DELETE(request({ invitationId: INVITE_ID }));
  assert.equal(invLimited.status, 429);
});

test("SFND-08: /api/tables/validate accepts Authorization Bearer header and next.config.ts defines security headers", async () => {
  const f = fixture("anonymous");
  f.state.tables.push({
    id: "table-a",
    storeId: "shop-a",
    tableNumber: 1,
    status: "occupied",
    currentSessionToken: "round-a",
    currentQrToken: "qr-bearer-secret",
    qrExpiresAt: new Date(Date.now() + 3600_000),
  });

  const res = await f.load("app/api/tables/validate/route.ts").GET(
    new Request("http://localhost/api/tables/validate?store=cafe-a&table=1", {
      headers: { Authorization: "Bearer qr-bearer-secret" },
    })
  );
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.valid, true);
  assert.equal(res.headers.get("cache-control"), "private, no-store");

  const config = f.load("next.config.ts").default;
  const rules = await config.headers();
  assert.equal(rules.length, 1);
  assert.equal(rules[0].source, "/:path*");
  const map = Object.fromEntries(rules[0].headers.map((h) => [h.key, h.value]));
  assert.equal(map["Strict-Transport-Security"], "max-age=31536000; includeSubDomains");
  assert.equal(map["X-Content-Type-Options"], "nosniff");
  assert.equal(map["X-Frame-Options"], "DENY");
  assert.equal(map["Referrer-Policy"], "same-origin");
  assert.ok(map["Permissions-Policy"].includes("camera=()"));
  assert.ok(map["Content-Security-Policy"].includes("frame-ancestors 'none'"));
  assert.ok(map["Content-Security-Policy"].includes("object-src 'none'"));
});

test("SFND-09: P3 hardening validates /r/[storeSlug] redirect, maps 22P02 to 400, and strips internal fields", async () => {
  let redirectedTo = null;
  const f = fixture("owner", {
    "next/navigation": {
      redirect: (url) => {
        redirectedTo = url;
        throw new Error("NEXT_REDIRECT");
      },
    },
  });

  const page = f.load("app/r/[storeSlug]/page.tsx").default;
  for (const badTable of ["../../owner/login", "1?evil=1", "0", "51", "abc"]) {
    redirectedTo = null;
    await assert.rejects(
      () => page({ params: Promise.resolve({ storeSlug: "cafe-a" }), searchParams: Promise.resolve({ table: badTable }) }),
      /NEXT_REDIRECT/
    );
    assert.equal(redirectedTo, "/r/cafe-a/table/1", badTable);
  }
  redirectedTo = null;
  await assert.rejects(
    () => page({ params: Promise.resolve({ storeSlug: "ร้าน กาแฟ" }), searchParams: Promise.resolve({ table: "12" }) }),
    /NEXT_REDIRECT/
  );
  assert.equal(redirectedTo, `/r/${encodeURIComponent("ร้าน กาแฟ")}/table/12`);

  // Postgres 22P02 maps to HTTP 400 cleanly without leaking stack/query details.
  const logged = [];
  const logFixture = fixture("owner", {}, { console: { ...console, error: (...args) => logged.push(args) } });
  const { apiError } = logFixture.load("lib/auth.ts");
  const wrapped22P02 = Object.assign(new Error("Failed query"), { cause: { code: "22P02" } });
  const badUuidRes = apiError(wrapped22P02);
  assert.equal(badUuidRes.status, 400);
  assert.equal(badUuidRes.headers.get("cache-control"), "private, no-store");

  const secretError = Object.assign(new Error("secret-connection-string-leak"), { code: "08006" });
  const serverErrRes = apiError(secretError);
  assert.equal(serverErrRes.status, 500);
  assert.equal(JSON.stringify(logged).includes("secret-connection-string-leak"), false);

  // GET /api/orders omits requestKey and requestHash; GET /api/staff omits raw userId UUID.
  f.state.orders.push({
    id: ORDER_A,
    storeId: "shop-a",
    tableNumber: 1,
    sessionToken: "round-a",
    requestKey: "req-key-secret",
    requestHash: "req-hash-secret",
    orderNumber: "#1",
    status: "pending",
    paymentStatus: "unpaid",
    totalAmount: "50.00",
    createdAt: new Date(),
  });
  const ordersRes = await f.load("app/api/orders/route.ts").GET();
  assert.equal(ordersRes.status, 200);
  assert.equal(ordersRes.headers.get("cache-control"), "private, no-store");
  const orderRow = (await ordersRes.json()).data[0];
  assert.equal(orderRow.sessionToken, undefined);
  assert.equal(orderRow.requestKey, undefined);
  assert.equal(orderRow.requestHash, undefined);

  f.state.staff.push({
    id: "staff-1",
    storeId: "shop-a",
    userId: "auth-uuid-secret",
    name: "Cashier",
    email: "c@example.com",
    role: "cashier",
    createdAt: new Date(),
  });
  const staffRes = await f.load("app/api/staff/route.ts").GET();
  assert.equal(staffRes.status, 200);
  assert.equal(staffRes.headers.get("cache-control"), "private, no-store");
  const staffRow = (await staffRes.json()).data[0];
  assert.equal("userId" in staffRow, false);
  assert.equal(staffRow.accepted, true);
});

test("Step 1: vercel.json pins regions to sin1, Dependabot monitors npm & github-actions, and CI enforces security-checks", async () => {
  const vercelCfg = JSON.parse(fs.readFileSync(path.join(root, "vercel.json"), "utf8"));
  assert.deepEqual(vercelCfg.regions, ["sin1"]);
  assert.equal(vercelCfg.crons, undefined);
  assert.equal(vercelCfg.schedules?.["reconcile-storage"]?.schedule, "0 20 * * *");
  assert.equal(vercelCfg.schedules?.["reconcile-storage"]?.path, "/api/internal/reconcile-storage");
  assert.equal(vercelCfg.schedules?.["reconcile-storage"]?.requestMethod, "GET");

  const dependabot = fs.readFileSync(path.join(root, ".github/dependabot.yml"), "utf8");
  assert.match(dependabot, /version:\s*2/);
  assert.match(dependabot, /package-ecosystem:\s*["']?npm["']?/);
  assert.match(dependabot, /package-ecosystem:\s*["']?github-actions["']?/);
  assert.match(dependabot, /interval:\s*["']?weekly["']?/);
  assert.match(dependabot, /open-pull-requests-limit:\s*5/);

  const ci = fs.readFileSync(path.join(root, ".github/workflows/ci.yml"), "utf8");
  assert.match(ci, /^\s{2}security-checks:/m);
  assert.match(ci, /npm audit --omit=dev --audit-level=high/);
  assert.match(ci, /sha256sum --check/);
  assert.match(ci, /gitleaks detect --no-git --source \. --redact --no-banner/);
  assert.match(ci, /needs:\s*\[lint-and-typecheck,\s*test,\s*build,\s*db-integration,\s*security-checks\]/);
  assert.match(ci, /SECURITY_RESULT:\s*\$\{\{\s*needs\.security-checks\.result\s*\}\}/);
  assert.match(ci, /"\$SECURITY_RESULT"\s*!=\s*"success"/);

  const f = fixture("anonymous");
  const rules = await f.load("next.config.ts").default.headers();
  const headersMap = Object.fromEntries(rules[0].headers.map((h) => [h.key, h.value]));
  assert.equal(headersMap["Strict-Transport-Security"], "max-age=31536000; includeSubDomains");
});

test("Step 1: POST /api/staff and POST /api/upload 429 responses include X-Request-Id", async () => {
  const now = Date.now();

  // POST /api/staff 429 with explicit and auto-generated X-Request-Id
  const fStaff = fixture("owner");
  fStaff.state.chatRateLimits.push({
    id: "write:staff:store:shop-a:60000",
    windowKey: String(now),
    count: 30,
    lastUsedAt: new Date(now),
  });
  const staffRoute = fStaff.load("app/api/staff/route.ts");
  const staffReq = new Request("http://localhost/api/staff", {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-request-id": "req-staff-429-test" },
    body: JSON.stringify({ email: "limited@example.com", role: "cashier" }),
  });
  const staffRes = await staffRoute.POST(staffReq);
  assert.equal(staffRes.status, 429);
  assert.equal(staffRes.headers.get("x-request-id"), "req-staff-429-test");
  assert.equal(staffRes.headers.get("cache-control"), "private, no-store");
  assert.ok(Number(staffRes.headers.get("retry-after")) >= 1);

  const staffAutoRes = await staffRoute.POST(request({ email: "limited2@example.com", role: "cashier" }));
  assert.equal(staffAutoRes.status, 429);
  assert.match(staffAutoRes.headers.get("x-request-id") ?? "", /^[a-f0-9-]{36}$/);

  // POST /api/upload 429 with explicit and auto-generated X-Request-Id
  const fUpload = fixture("owner");
  fUpload.state.chatRateLimits.push({
    id: "write:uploads:user:owner:60000",
    windowKey: String(now),
    count: 10,
    lastUsedAt: new Date(now),
  });
  const uploadRoute = fUpload.load("app/api/upload/route.ts");
  const makeUploadReq = (reqId) => {
    const fd = new FormData();
    fd.set("bucket", "menu-photos");
    fd.set("file", imageFile());
    const headers = reqId ? { "x-request-id": reqId } : undefined;
    return new Request("http://localhost/api/upload", { method: "POST", headers, body: fd });
  };
  const uploadRes = await uploadRoute.POST(makeUploadReq("req-upload-429-test"));
  assert.equal(uploadRes.status, 429);
  assert.equal(uploadRes.headers.get("x-request-id"), "req-upload-429-test");
  assert.equal(uploadRes.headers.get("cache-control"), "private, no-store");
  assert.ok(Number(uploadRes.headers.get("retry-after")) >= 1);

  const uploadAutoRes = await uploadRoute.POST(makeUploadReq());
  assert.equal(uploadAutoRes.status, 429);
  assert.match(uploadAutoRes.headers.get("x-request-id") ?? "", /^[a-f0-9-]{36}$/);
});

test("Step 1: POST /api/customer/chat error responses include both X-Chat-Request-Id and matching X-Request-Id", async () => {
  const errorLogs = [];
  const makeChatFixture = (env = {}) => {
    const f = fixture("anonymous", {}, {
      process: { env },
      console: { ...console, info() {}, warn() {}, error: (...args) => errorLogs.push(args) },
    });
    f.state.stores[0].plan = "starter";
    f.state.tables.push({
      id: "table-a",
      storeId: "shop-a",
      tableNumber: 1,
      status: "occupied",
      currentSessionToken: "round-a",
      sessionStartedAt: new Date(),
    });
    return f;
  };
  const sendChat = (f, body, token = "round-a") =>
    f.load("app/api/customer/chat/route.ts").POST(new Request("http://localhost/api/customer/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify(body),
    }));

  // 400 validation error
  const r400 = await sendChat(makeChatFixture(), { storeSlug: "cafe-a", tableNumber: 1, messages: [] });
  assert.equal(r400.status, 400);
  assert.match(r400.headers.get("x-chat-request-id") ?? "", /^[a-f0-9-]{36}$/);
  assert.equal(r400.headers.get("x-request-id"), r400.headers.get("x-chat-request-id"));

  // 403 expired/invalid QR session
  const r403 = await sendChat(makeChatFixture(), { storeSlug: "cafe-a", tableNumber: 1, messages: [{ role: "user", content: "hi" }] }, "bad-token");
  assert.equal(r403.status, 403);
  assert.match(r403.headers.get("x-chat-request-id") ?? "", /^[a-f0-9-]{36}$/);
  assert.equal(r403.headers.get("x-request-id"), r403.headers.get("x-chat-request-id"));

  // 503 missing Gemini key
  const r503 = await sendChat(makeChatFixture({}), { storeSlug: "cafe-a", tableNumber: 1, messages: [{ role: "user", content: "hi" }] });
  assert.equal(r503.status, 503);
  assert.match(r503.headers.get("x-chat-request-id") ?? "", /^[a-f0-9-]{36}$/);
  assert.equal(r503.headers.get("x-request-id"), r503.headers.get("x-chat-request-id"));

  // 500 unexpected DB outage logs structured route/method/requestId context
  const f500 = makeChatFixture({ GEMINI_AI_API_KEY: "test-key" });
  f500.db.transaction = async () => { throw new Error("secret-db-crash"); };
  const r500 = await sendChat(f500, { storeSlug: "cafe-a", tableNumber: 1, messages: [{ role: "user", content: "hi" }] });
  assert.equal(r500.status, 500);
  const reqId500 = r500.headers.get("x-chat-request-id");
  assert.match(reqId500 ?? "", /^[a-f0-9-]{36}$/);
  assert.equal(r500.headers.get("x-request-id"), reqId500);
  const parsedLog = JSON.parse(errorLogs.at(-1)[0]);
  assert.equal(parsedLog.requestId, reqId500);
  assert.equal(parsedLog.route, "/api/customer/chat");
  assert.equal(parsedLog.method, "POST");
  assert.equal(parsedLog.status, 500);
  assert.equal(JSON.stringify(errorLogs).includes("secret-db-crash"), false);
});

test("Step 1: lib/services/menu.ts sanitizes storage cleanup errors and maps upload failures to AccessError 503", async () => {
  const errorLogs = [];
  const f = fixture("owner", {
    "@/utils/supabase/storage": {
      deleteStorageFile: async () => {
        throw Object.assign(new Error("secret-bucket-token-leak"), { code: "E_STORAGE_DEL" });
      },
      validateImageUrl: (url) => (url === null ? null : String(url)),
    },
    "@/utils/supabase/storage-io": {
      uploadStorageFile: async () => {
        throw new Error("secret-supabase-upload-failure");
      },
    },
  }, {
    Error,
    console: { ...console, error: (...args) => errorLogs.push(args) },
  });

  f.state.menuItems.push(
    { id: "m-del", storeId: "shop-a", name: "Tea", price: "40.00", imageUrl: "https://example.supabase.co/storage/v1/object/public/menu-photos/owner/del.png", isAvailable: true },
    { id: "m-patch", storeId: "shop-a", name: "Coffee", price: "50.00", imageUrl: "https://example.supabase.co/storage/v1/object/public/menu-photos/owner/patch.png", isAvailable: true },
    { id: "m-form", storeId: "shop-a", name: "Latte", price: "60.00", imageUrl: "https://example.supabase.co/storage/v1/object/public/menu-photos/owner/form.png", isAvailable: true }
  );

  const menuService = f.load("lib/services/menu.ts");
  const { AccessError } = f.load("lib/access-error.ts");

  // 1) deleteMenuItemForStore logs sanitized metadata without leaking raw error message
  await menuService.deleteMenuItemForStore("shop-a", "owner", "m-del");
  // 2) patchMenuItemForStore logs sanitized metadata when replacing/removing image
  await menuService.patchMenuItemForStore("shop-a", "owner", "m-patch", { imageUrl: null });
  // 3) updateMenuItemFromFormForStore logs sanitized metadata when removing image
  const removeForm = new FormData();
  removeForm.set("name", "Latte");
  removeForm.set("price", "60");
  removeForm.set("isAvailable", "true");
  removeForm.set("removeImage", "true");
  await menuService.updateMenuItemFromFormForStore("shop-a", "owner", "m-form", removeForm);

  assert.equal(errorLogs.length, 3);
  for (const [label, meta] of errorLogs) {
    assert.equal(label, "Menu image cleanup failed:");
    assert.deepEqual({ ...meta }, { name: "Error", code: "E_STORAGE_DEL" });
  }
  assert.equal(JSON.stringify(errorLogs).includes("secret-bucket-token-leak"), false);

  // 4) updateMenuItemFromFormForStore maps uploadStorageFile failure to AccessError 503
  const uploadForm = new FormData();
  uploadForm.set("name", "Latte");
  uploadForm.set("price", "65");
  uploadForm.set("isAvailable", "true");
  uploadForm.set("image", imageFile());
  await assert.rejects(
    () => menuService.updateMenuItemFromFormForStore("shop-a", "owner", "m-form", uploadForm),
    (err) => err instanceof AccessError && err.status === 503 && err.message === "อัปโหลดรูปไม่สำเร็จ กรุณาลองอีกครั้ง"
  );

  // 5) Server Action updateMenuItem surfaces status 503 cleanly without leaking storage error
  const actionForm = new FormData();
  actionForm.set("name", "Latte");
  actionForm.set("price", "65");
  actionForm.set("isAvailable", "true");
  actionForm.set("image", imageFile());
  const actionRes = await f.load("app/actions/menu.ts").updateMenuItem("m-form", actionForm);
  assert.equal(actionRes.success, false);
  assert.equal(actionRes.status, 503);
  assert.equal(actionRes.error, "อัปโหลดรูปไม่สำเร็จ กรุณาลองอีกครั้ง");
  assert.equal(JSON.stringify(actionRes).includes("secret-supabase-upload-failure"), false);
});
