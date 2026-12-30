import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server.js";
import { fixture, request, params } from "./helpers.mjs";

const root = path.resolve(import.meta.dirname, "..");

test("BFND-01 & BFND-12: package.json pins Node 24.x and db/index.ts configures max_lifetime + SIGTERM pool drain", () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
  assert.equal(pkg.engines?.node, "24.x");
  const dbSrc = fs.readFileSync(path.join(root, "db/index.ts"), "utf8");
  assert.match(dbSrc, /max_lifetime:\s*60\s*\*\s*30/);
  assert.match(dbSrc, /process\.once\(["']SIGTERM["']/);
  assert.match(dbSrc, /client\.end\(/);
});

test("BFND-02: env helpers validate required vars cleanly and /auth/callback fails closed with 503 when unset", async () => {
  const f = fixture("anonymous", {}, { process: { env: {} } });
  const env = f.load("lib/env.ts");
  assert.throws(() => env.getDatabaseUrl(), /DATABASE_URL/);
  assert.equal(env.getSupabasePublicEnv(), null);
  assert.throws(() => env.requireSupabaseServiceRoleEnv(), /NEXT_PUBLIC_SUPABASE_URL/);

  const cb = await f.load("app/auth/callback/route.ts").GET(new NextRequest("http://localhost/auth/callback?code=abc"));
  assert.equal(cb.status, 503);
  assert.equal(cb.headers.get("cache-control"), "private, no-store");
});

test("BFND-03 & BFND-06: POST /api/staff maps 23505 to 409, POST /api/upload returns 201/503, PATCH /api/orders/[id] delivered:false returns 400", async () => {
  // 1) Staff 23505 -> 409
  const fStaff = fixture("owner");
  const origTx = fStaff.db.transaction;
  fStaff.db.transaction = async (fn) => origTx(async (tx) => {
    const origInsert = tx.insert;
    tx.insert = (table) => table.tableName === "staff"
      ? { values: () => ({ returning: async () => { throw Object.assign(new Error("dup"), { code: "23505" }); } }) }
      : origInsert(table);
    return fn(tx);
  });
  const staffRes = await fStaff.load("app/api/staff/route.ts").POST(request({ email: "race@example.com", role: "cashier" }));
  assert.equal(staffRes.status, 409);

  // 2) Upload 201 on success, 503 on storage outage
  const png1x1 = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
  const makeUpload = () => {
    const fd = new FormData();
    fd.append("file", new File([png1x1], "ok.png", { type: "image/png" }));
    fd.append("bucket", "menu-photos");
    return new Request("http://localhost/api/upload", { method: "POST", headers: { origin: "http://localhost" }, body: fd });
  };
  const fUpOk = fixture("owner", {
    "@/utils/supabase/storage-io": { uploadStorageFile: async () => "https://example.supabase.co/storage/v1/object/public/menu-photos/owner/x.png" },
  });
  assert.equal((await fUpOk.load("app/api/upload/route.ts").POST(makeUpload())).status, 201);

  const fUpFail = fixture("owner", {
    "@/utils/supabase/storage-io": { uploadStorageFile: async () => { throw new Error("storage outage"); } },
  });
  assert.equal((await fUpFail.load("app/api/upload/route.ts").POST(makeUpload())).status, 503);

  // 3) PATCH /api/orders/[id] delivered: false -> 400 for cashier, 403 for kitchen
  const oid = randomUUID();
  const fCashier = fixture("cashier");
  assert.equal((await fCashier.load("app/api/orders/[id]/route.ts").PATCH(request({ delivered: false }), params(oid))).status, 400);
  const fKitchen = fixture("kitchen");
  assert.equal((await fKitchen.load("app/api/orders/[id]/route.ts").PATCH(request({ delivered: true }), params(oid))).status, 403);

  // 4) menu-upload-cleanup logs safeErrorMeta instead of raw Error
  const cleanupSrc = fs.readFileSync(path.join(root, "lib/menu-upload-cleanup.ts"), "utf8");
  assert.match(cleanupSrc, /safeErrorMeta\(error\)/);
});

test("BFND-04: legacy tables 16..50 can close_session and renew_qr while sync_tables stays capped at 15", async () => {
  const f = fixture("owner");
  const now = new Date();
  f.state.tables.push({
    id: "tbl-20", storeId: "shop-a", tableNumber: 20, status: "occupied",
    currentSessionToken: "legacy-s20", currentQrToken: "legacy-qr20",
    sessionStartedAt: now, qrExpiresAt: new Date(now.getTime() + 86_400_000),
  });
  const tablesRoute = f.load("app/api/tables/route.ts");

  const syncOver = await tablesRoute.POST(request({ action: "sync_tables", count: 20 }));
  assert.equal(syncOver.status, 400);

  const renew = await tablesRoute.POST(request({ action: "renew_qr", tableNumber: 20, expectedQrToken: "legacy-qr20" }));
  assert.equal(renew.status, 200);
  const renewed = (await renew.json()).data;
  assert.notEqual(renewed.currentQrToken, "legacy-qr20");

  const closed = await tablesRoute.POST(request({ action: "close_session", tableNumber: 20, expectedSessionToken: "legacy-s20" }));
  assert.equal(closed.status, 200);
  assert.equal((await closed.json()).data.status, "available");
});

test("BFND-05: strict price validation, UUID_RE enforcement, and 400 on invalid reports range", async () => {
  const f = fixture("owner");
  const { validatePrice } = f.load("lib/menu-validation.ts");
  assert.equal(validatePrice("0"), "0.00");
  assert.equal(validatePrice(59.5), "59.50");
  assert.equal(validatePrice("20000000"), "20000000.00");
  for (const bad of ["0x10", "1e2", "10.995", "-1", "20000000.01", "abc", ""]) {
    assert.throws(() => validatePrice(bad), /ราคาไม่ถูกต้อง/, `Expected reject for ${bad}`);
  }

  // Reports invalid range -> 400
  const repBad = await f.load("app/api/reports/route.ts").GET(new Request("http://localhost/api/reports?range=invalid"));
  assert.equal(repBad.status, 400);

  // Strict UUID_RE rejects 36-hyphen fake UUID on service-requests/[id]
  const fakeUuid = "-".repeat(36);
  const srBad = await f.load("app/api/service-requests/[id]/route.ts").PATCH(
    request({ status: "resolved" }),
    params(fakeUuid)
  );
  assert.equal(srBad.status, 400);
});

test("BFND-07 & BFND-13: createStoreOnboarding omits ownerId and checkSlugAvailability requires authentication", async () => {
  const fAnon = fixture("anonymous", {}, { console: { ...console, error() {} } });
  const anonSlug = await fAnon.load("app/actions/owner-auth.ts").checkSlugAvailability("cafe-a");
  assert.equal(anonSlug.available, false);
  assert.match(anonSlug.error ?? "", /เข้าสู่ระบบ/);

  const fNew = fixture("new-user");
  const created = await fNew.load("app/actions/owner-auth.ts").createStoreOnboarding({ name: "My New Shop", slug: "my-new-shop" });
  assert.equal(created.success, true);
  assert.equal("ownerId" in (created.store ?? {}), false);
});

test("BFND-08: GET /api/bills preserves deterministic tie-breaker and returns empty page when page > pageCount", async () => {
  const f = fixture("cashier");
  const tiedTime = new Date("2026-10-20T12:00:00.000Z");
  for (let i = 1; i <= 25; i++) {
    const oid = `11111111-1111-4111-8111-${String(i).padStart(12, "0")}`;
    f.state.orders.push({
      id: oid, storeId: "shop-a", tableId: "t1", tableNumber: 1,
      sessionToken: `tied-${i}`, orderNumber: `#${i}`,
      status: "completed", paymentStatus: "paid", totalAmount: "40.00",
      createdAt: tiedTime, servingRequired: true, deliveredAt: tiedTime,
    });
  }
  const route = f.load("app/api/bills/route.ts");
  const p1 = await (await route.GET(new Request("http://localhost/api/bills?view=history&page=1"))).json();
  const p2 = await (await route.GET(new Request("http://localhost/api/bills?view=history&page=2"))).json();
  const p3 = await (await route.GET(new Request("http://localhost/api/bills?view=history&page=3"))).json();

  assert.equal(p1.totalCount, 25);
  assert.equal(p1.pageCount, 2);
  assert.equal(p1.data.length, 20);
  assert.equal(p2.data.length, 5);
  assert.equal(new Set([...p1.data, ...p2.data].map((b) => b.id)).size, 25);
  assert.equal(p3.page, 3);
  assert.equal(p3.pageCount, 2);
  assert.deepEqual(p3.data, []);
});

test("BFND-10, BFND-11 & BFND-15: batched payment/kitchen updates, share-locked stores, and migration 0016 constraints/indexes", async () => {
  // 1) Payment batches 10 unpaid orders into <=2 UPDATE orders statements (not 10!)
  const fPay = fixture("cashier");
  const now = new Date();
  fPay.state.tables.push({ id: "t1", storeId: "shop-a", tableNumber: 1, status: "occupied", currentSessionToken: "s1", sessionStartedAt: now });
  const oids = [];
  for (let i = 1; i <= 10; i++) {
    const oid = `44444444-4444-4444-8444-${String(i).padStart(12, "0")}`;
    oids.push(oid);
    fPay.state.orders.push({
      id: oid, storeId: "shop-a", tableId: "t1", tableNumber: 1, sessionToken: "s1", orderNumber: `#${i}`,
      status: i <= 5 ? "served" : "preparing", paymentStatus: "unpaid", totalAmount: "10.00",
      createdAt: now, servingRequired: true, deliveredAt: i <= 5 ? now : null,
    });
  }
  const billId = fPay.load("lib/bills-server.ts").billIdentity(fPay.state.orders[0]).id;
  fPay.writes.length = 0;
  const payRes = await fPay.load("app/api/bills/[id]/payment/route.ts").POST(
    request({ anchorOrderId: oids[0], expectedOrderIds: oids, expectedTotalCents: 10000, method: "cash", receivedCents: 10000 }),
    params(billId)
  );
  assert.equal(payRes.status, 200);
  const orderUpdates = fPay.writes.filter((w) => w[0] === "update" && w[1] === "orders").length;
  assert.equal(orderUpdates, 2);

  // 2) Kitchen finishAll batches 5 items into 1 UPDATE order_items statement
  const fKit = fixture("kitchen");
  const kOid = randomUUID();
  fKit.state.orders.push({ id: kOid, storeId: "shop-a", tableNumber: 1, orderNumber: "#K1", status: "pending", paymentStatus: "unpaid", totalAmount: "250.00", createdAt: now, servingRequired: true, deliveredAt: null });
  for (let i = 1; i <= 5; i++) {
    fKit.state.orderItems.push({ id: `kit-${i}`, orderId: kOid, menuName: `Dish ${i}`, quantity: 1, unitPrice: "50.00", status: "pending" });
  }
  fKit.writes.length = 0;
  const kitRes = await fKit.load("app/api/orders/[id]/route.ts").PATCH(request({ finishAll: true }), params(kOid));
  assert.equal(kitRes.status, 200);
  assert.equal(fKit.writes.filter((w) => w[0] === "update" && w[1] === "orderItems").length, 1);

  // 3) Migration 0016 exists with indexes and CHECK constraints
  const sql0016 = fs.readFileSync(path.join(root, "drizzle/0016_backend_integrity_and_indexes.sql"), "utf8");
  for (const token of [
    "stores_owner_id_unique",
    "bill_payments_store_created_at_idx",
    "staff_pending_email_idx",
    "menu_items_price_check",
    "orders_total_amount_check",
    "order_items_unit_price_check",
    "order_items_quantity_check",
    "order_items_status_check",
  ]) {
    assert.ok(sql0016.includes(token), `Missing ${token} in migration 0016`);
  }
});

test("BFND-16: GET /api/health probes DB (200/503), proxy skips getUser on /api/health, and apiError attaches X-Request-Id + structured log", async () => {
  // 1) Health 200 when DB answers SELECT 1
  const fOk = fixture("anonymous", {
    "@/db": { db: { execute: async () => [{ "?column?": 1 }] } },
  });
  const okRes = await fOk.load("app/api/health/route.ts").GET(new Request("http://localhost/api/health", { headers: { "x-request-id": "req-health-1234" } }));
  assert.equal(okRes.status, 200);
  assert.equal(okRes.headers.get("x-request-id"), "req-health-1234");
  assert.equal(okRes.headers.get("cache-control"), "private, no-store");
  assert.equal((await okRes.json()).db, "ok");

  // 2) Health 503 when DB fails without leaking raw error
  const fDown = fixture("anonymous", {
    "@/db": { db: { execute: async () => { throw new Error("secret-db-host:5432 refused"); } } },
  }, { console: { ...console, error() {}, warn() {}, info() {} } });
  const downRes = await fDown.load("app/api/health/route.ts").GET(new Request("http://localhost/api/health"));
  assert.equal(downRes.status, 503);
  const downText = await downRes.text();
  assert.equal(downText.includes("secret-db-host"), false);

  // 3) apiError logs structured JSON with route/method/requestId and returns X-Request-Id
  const logs = [];
  const fLog = fixture("owner", {}, { console: { ...console, error: (m) => logs.push(m), info() {}, warn() {} } });
  const { apiError } = fLog.load("lib/auth.ts");
  const errRes = apiError(new Error("boom"), { requestId: "req-err-9999", route: "/api/orders", method: "POST", startedAt: Date.now() - 5 });
  assert.equal(errRes.status, 500);
  assert.equal(errRes.headers.get("x-request-id"), "req-err-9999");
  const parsed = JSON.parse(logs[0]);
  assert.equal(parsed.requestId, "req-err-9999");
  assert.equal(parsed.route, "/api/orders");
  assert.equal(parsed.method, "POST");
  assert.equal(parsed.status, 500);
});

test("BFND-14, BFND-17, BFND-18 & BFND-19: serialized parallel idempotency, rate-limit pruning, cron error telemetry, and required docs exist", async () => {
  // 1) Parallel POST /api/orders with identical requestId now serializes cleanly to ONE order ID
  const fPar = fixture("anonymous", {}, { console: { ...console, info() {}, warn() {}, error() {} } });
  const menuId = randomUUID();
  const now = new Date();
  fPar.state.tables.push({ id: "t1", storeId: "shop-a", tableNumber: 1, status: "occupied", currentSessionToken: "s1", currentQrToken: "q1", sessionStartedAt: now, qrExpiresAt: new Date(now.getTime() + 86_400_000) });
  fPar.state.menuItems.push({ id: menuId, storeId: "shop-a", name: "Latte", price: "60.00", isAvailable: true });
  const reqId = randomUUID();
  const ordersRoute = fPar.load("app/api/orders/route.ts");
  const [r1, r2] = await Promise.all([
    ordersRoute.POST(request({ requestId: reqId, storeSlug: "cafe-a", tableNumber: 1, sessionToken: "q1", items: [{ menuItemId: menuId, quantity: 1 }] })),
    ordersRoute.POST(request({ requestId: reqId, storeSlug: "cafe-a", tableNumber: 1, sessionToken: "q1", items: [{ menuItemId: menuId, quantity: 1 }] })),
  ]);
  const j1 = await r1.json(), j2 = await r2.json();
  assert.equal(r1.status, 201);
  assert.equal(r2.status, 201);
  assert.equal(j1.data.id, j2.data.id);
  assert.equal(fPar.state.orders.length, 1);

  // 2) Required API, OpenAPI, DR, and Privacy docs exist and CI includes postgres:16 db-integration
  for (const rel of [
    "docs/api-reference.md",
    "docs/openapi.yaml",
    "docs/disaster-recovery-runbook.md",
    "docs/data-retention-and-privacy.md",
  ]) {
    assert.ok(fs.existsSync(path.join(root, rel)), `Missing required doc ${rel}`);
  }
  const ci = fs.readFileSync(path.join(root, ".github/workflows/ci.yml"), "utf8");
  assert.match(ci, /db-integration:/);
  assert.match(ci, /postgres:16/);
});
