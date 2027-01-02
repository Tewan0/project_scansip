import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { NextRequest } from "next/server.js";
import { fixture, params, request } from "./helpers.mjs";
import { imageFile } from "./image-fixtures.mjs";

const root = path.resolve(import.meta.dirname, "..");

const STORE_UUID_1 = "11111111-1111-4111-8111-111111111111";
const REQ_UUID_1 = "22222222-2222-4222-8222-222222222222";
const REQ_UUID_2 = "33333333-3333-4333-8333-333333333333";
const REQ_UUID_3 = "44444444-4444-4444-8444-444444444444";
const ADMIN_UUID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

const DAY_MS = 86_400_000;

function billingFixture(role = "owner", env = {}, overrides = {}, globals = {}) {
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

function jsonReq(method, url, body, headers = {}) {
  return new Request(url, {
    method,
    headers: {
      "Content-Type": "application/json",
      origin: "http://localhost",
      ...headers,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

// --- 1. Plans, Pricing, Calendar Months, Subscription States & Soft Downgrade ---

test("lib/plans.ts: locked pricing (1/3/12m with 10x yearly), calendar rollover, and all 5 subscription states", () => {
  const f = billingFixture();
  const plans = f.load("lib/plans.ts");
  const gov = f.load("lib/store-governance.ts");

  // Locked pricing matrix
  assert.equal(plans.calculatePlanAmountCents("starter", 1), 49_000);
  assert.equal(plans.calculatePlanAmountCents("starter", 3), 147_000);
  assert.equal(plans.calculatePlanAmountCents("starter", 12), 490_000);
  assert.equal(plans.calculatePlanAmountCents("pro", 1), 99_000);
  assert.equal(plans.calculatePlanAmountCents("pro", 3), 297_000);
  assert.equal(plans.calculatePlanAmountCents("pro", 12), 990_000);

  // Locked quota presets
  assert.deepEqual(structuredClone(plans.PLAN_QUOTA_PRESETS), {
    free: { maxTables: 5, dailyAiLimit: 0 },
    starter: { maxTables: 15, dailyAiLimit: 50 },
    pro: { maxTables: 50, dailyAiLimit: 200 },
  });
  assert.deepEqual(
    structuredClone(gov.PLAN_QUOTA_PRESETS),
    structuredClone(plans.PLAN_QUOTA_PRESETS)
  );

  // Calendar month rollover in Bangkok time (end-of-month clamping + leap year)
  const jan31NonLeap = new Date("2026-01-31T10:00:00+07:00");
  assert.equal(
    plans.addCalendarMonths(jan31NonLeap, 1).toISOString(),
    new Date("2026-02-28T10:00:00+07:00").toISOString()
  );
  const jan31Leap = new Date("2028-01-31T10:00:00+07:00");
  assert.equal(
    plans.addCalendarMonths(jan31Leap, 1).toISOString(),
    new Date("2028-02-29T10:00:00+07:00").toISOString()
  );
  const nov30 = new Date("2026-11-30T23:30:00+07:00");
  assert.equal(
    plans.addCalendarMonths(nov30, 3).toISOString(),
    new Date("2027-02-28T23:30:00+07:00").toISOString()
  );

  // computeNextSubscriptionPeriod extends from existing future endsAt, or from now if expired/null
  const now = new Date("2026-06-15T12:00:00+07:00");
  const futureEnd = new Date("2026-07-20T12:00:00+07:00");
  const stacked = plans.computeNextSubscriptionPeriod(futureEnd, 3, now);
  assert.equal(stacked.startsAt.toISOString(), futureEnd.toISOString());
  assert.equal(
    stacked.endsAt.toISOString(),
    new Date("2026-10-20T12:00:00+07:00").toISOString()
  );

  const fromExpired = plans.computeNextSubscriptionPeriod(
    new Date("2026-06-01T12:00:00+07:00"),
    1,
    now
  );
  assert.equal(fromExpired.startsAt.toISOString(), now.toISOString());
  assert.equal(
    fromExpired.endsAt.toISOString(),
    new Date("2026-07-15T12:00:00+07:00").toISOString()
  );

  const fromNull = plans.computeNextSubscriptionPeriod(null, 12, now);
  assert.equal(fromNull.startsAt.toISOString(), now.toISOString());
  assert.equal(
    fromNull.endsAt.toISOString(),
    new Date("2027-06-15T12:00:00+07:00").toISOString()
  );

  // 1) Free state
  const freeSub = plans.computeSubscriptionState(
    { plan: "free", subscriptionEndsAt: new Date(now.getTime() + 10 * DAY_MS) },
    now
  );
  assert.deepEqual(structuredClone(freeSub), {
    storedPlan: "free",
    effectivePlan: "free",
    state: "free",
    subscriptionEndsAt: null,
    daysRemaining: null,
    daysOverdue: 0,
    graceDaysRemaining: null,
    graceEndsAt: null,
    isDowngraded: false,
  });

  // 2) Perpetual paid (subscriptionEndsAt: null) -> active
  const compedSub = plans.computeSubscriptionState(
    { plan: "pro", subscriptionEndsAt: null },
    now
  );
  assert.equal(compedSub.state, "active");
  assert.equal(compedSub.effectivePlan, "pro");
  assert.equal(compedSub.daysRemaining, null);
  assert.equal(compedSub.isDowngraded, false);

  // 3) Active (> 7 days remaining)
  const endsIn10d = new Date(now.getTime() + 10 * DAY_MS);
  const activeSub = plans.computeSubscriptionState(
    { plan: "starter", subscriptionEndsAt: endsIn10d },
    now
  );
  assert.equal(activeSub.state, "active");
  assert.equal(activeSub.effectivePlan, "starter");
  assert.equal(activeSub.daysRemaining, 10);
  assert.equal(activeSub.daysOverdue, 0);
  assert.equal(activeSub.graceDaysRemaining, null);
  assert.equal(activeSub.isDowngraded, false);

  // 4) Expiring soon (<= 7 days remaining)
  const endsIn7d = new Date(now.getTime() + 7 * DAY_MS);
  const soonSub = plans.computeSubscriptionState(
    { plan: "starter", subscriptionEndsAt: endsIn7d },
    now
  );
  assert.equal(soonSub.state, "expiring_soon");
  assert.equal(soonSub.effectivePlan, "starter");
  assert.equal(soonSub.daysRemaining, 7);
  assert.equal(soonSub.isDowngraded, false);

  // 5) Grace period (1-3 days overdue)
  const ended2dAgo = new Date(now.getTime() - 2 * DAY_MS);
  const graceSub = plans.computeSubscriptionState(
    { plan: "pro", subscriptionEndsAt: ended2dAgo },
    now
  );
  assert.equal(graceSub.state, "grace");
  assert.equal(graceSub.storedPlan, "pro");
  assert.equal(graceSub.effectivePlan, "pro");
  assert.equal(graceSub.daysRemaining, 0);
  assert.equal(graceSub.daysOverdue, 2);
  assert.equal(graceSub.graceDaysRemaining, 1);
  assert.equal(
    graceSub.graceEndsAt,
    new Date(ended2dAgo.getTime() + 3 * DAY_MS).toISOString()
  );
  assert.equal(graceSub.isDowngraded, false);

  // Exact 3-day grace boundary is STILL in grace
  const endedExact3dAgo = new Date(now.getTime() - 3 * DAY_MS);
  const exactGraceSub = plans.computeSubscriptionState(
    { plan: "starter", subscriptionEndsAt: endedExact3dAgo },
    now
  );
  assert.equal(exactGraceSub.state, "grace");
  assert.equal(exactGraceSub.effectivePlan, "starter");
  assert.equal(exactGraceSub.graceDaysRemaining, 0);
  assert.equal(exactGraceSub.isDowngraded, false);

  // 6) Expired downgraded (> 3 days overdue)
  const endedPastGrace = new Date(now.getTime() - (3 * DAY_MS + 1));
  const downgradedSub = plans.computeSubscriptionState(
    { plan: "pro", subscriptionEndsAt: endedPastGrace },
    now
  );
  assert.equal(downgradedSub.state, "expired_downgraded");
  assert.equal(downgradedSub.storedPlan, "pro");
  assert.equal(downgradedSub.effectivePlan, "free");
  assert.equal(downgradedSub.daysRemaining, 0);
  assert.equal(downgradedSub.daysOverdue, 4);
  assert.equal(downgradedSub.graceDaysRemaining, 0);
  assert.equal(downgradedSub.isDowngraded, true);

  // Governance enforcement helpers under soft downgrade
  assert.equal(
    gov.effectiveMaxTables({ plan: "free", maxTables: 5 }, now),
    5
  );
  assert.equal(
    gov.effectiveMaxTables({ plan: "pro", maxTables: 50, subscriptionEndsAt: ended2dAgo }, now),
    50
  );
  assert.equal(
    gov.effectiveMaxTables({ plan: "pro", maxTables: 50, subscriptionEndsAt: endedPastGrace }, now),
    5
  );
  assert.equal(
    gov.effectiveMaxTables({ plan: "starter", maxTables: 3, subscriptionEndsAt: endedPastGrace }, now),
    3
  );
  assert.equal(
    gov.effectiveDailyAiLimit({ plan: "free", dailyAiLimit: 100 }, 50, now),
    0
  );
  assert.equal(
    gov.effectiveDailyAiLimit({ plan: "pro", dailyAiLimit: 200, subscriptionEndsAt: ended2dAgo }, 100, now),
    200
  );
  assert.equal(
    gov.effectiveDailyAiLimit({ plan: "pro", dailyAiLimit: 200, subscriptionEndsAt: endedPastGrace }, 100, now),
    0
  );
  assert.equal(plans.canAccessExtendedReports({ plan: "free" }, now), false);
  assert.equal(plans.canAccessExtendedReports({ plan: "starter", subscriptionEndsAt: ended2dAgo }, now), true);
  assert.equal(plans.canAccessExtendedReports({ plan: "starter", subscriptionEndsAt: endedPastGrace }, now), false);
});

// --- 2. AI Prompt Cost Control (120-char menu description truncation) ---

test("lib/customer-ai.ts truncates menu item descriptions to <= 120 chars before sending to Gemini", async () => {
  let sentBody = "";
  const f = billingFixture(
    "anonymous",
    { GEMINI_AI_API_KEY: "test-key" },
    {},
    {
      fetch: async (_url, options) => {
        sentBody = options.body;
        return Response.json({
          candidates: [
            {
              finishReason: "STOP",
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      answer: "แนะนำชาเย็นค่ะ",
                      menuIds: ["m1"],
                      budget: 0,
                      quantities: [1],
                    }),
                  },
                ],
              },
            },
          ],
        });
      },
    }
  );
  const { answerMenuQuestion } = f.load("lib/customer-ai.ts");
  const longDesc = "ก".repeat(250);
  await answerMenuQuestion(
    [{ role: "user", content: "แนะนำเมนู" }],
    [
      {
        id: "m1",
        name: "ชาเย็น",
        description: longDesc,
        price: "55.00",
        isAvailable: true,
        category: "เครื่องดื่ม",
      },
    ]
  );
  const parsed = JSON.parse(sentBody);
  const promptText = parsed.contents[0].parts[0].text;
  const jsonStart = promptText.indexOf("[");
  const jsonEnd = promptText.indexOf("]\n\n") + 1;
  const embeddedMenu = JSON.parse(promptText.slice(jsonStart, jsonEnd));
  assert.equal(embeddedMenu[0].description.length, 120);
  assert.equal(embeddedMenu[0].description, "ก".repeat(120));
});

// --- 3. Migration 0022 SQL & Drizzle Journal/Snapshot Parity ---

test("Migration 0022_subscription_billing.sql has bounded timeouts, RLS, REVOKE, constraints, billing-slips bucket, and 1:1 journal/snapshot parity", () => {
  const sql = fs.readFileSync(path.join(root, "drizzle/0022_subscription_billing.sql"), "utf8");
  for (const token of [
    "SET LOCAL lock_timeout = '3s'",
    "SET LOCAL statement_timeout = '30s'",
    'CREATE TYPE "public"."subscription_request_status" AS ENUM(\'pending\', \'approved\', \'rejected\', \'cancelled\')',
    'CREATE TABLE IF NOT EXISTS "subscription_requests"',
    'ALTER TABLE "subscription_requests" ENABLE ROW LEVEL SECURITY',
    "subscription_requests_store_id_stores_id_fk",
    "subscription_requests_store_created_at_idx",
    "subscription_requests_status_created_at_idx",
    "subscription_requests_one_pending_per_store_unique",
    `WHERE ("status" = 'pending')`,
    "subscription_requests_plan_check",
    "subscription_requests_months_check",
    "subscription_requests_amount_cents_check",
    "subscription_requests_provider_check",
    "REVOKE ALL ON TABLE public.subscription_requests FROM PUBLIC, anon, authenticated",
    'ALTER TABLE "stores" ALTER COLUMN "max_tables" SET DEFAULT 5',
    'ALTER TABLE "stores" ALTER COLUMN "daily_ai_limit" SET DEFAULT 0',
    'UPDATE "stores" SET "max_tables" = 5, "daily_ai_limit" = 0 WHERE "plan" = \'free\' AND "max_tables" = 15 AND "daily_ai_limit" = 100',
    "'billing-slips'",
    "ON CONFLICT (id) DO NOTHING",
  ]) {
    assert.ok(sql.includes(token), `Missing ${token} in 0022_subscription_billing.sql`);
  }

  const journal = JSON.parse(fs.readFileSync(path.join(root, "drizzle/meta/_journal.json"), "utf8"));
  const snap21 = JSON.parse(fs.readFileSync(path.join(root, "drizzle/meta/0021_snapshot.json"), "utf8"));
  const snap22 = JSON.parse(fs.readFileSync(path.join(root, "drizzle/meta/0022_snapshot.json"), "utf8"));
  assert.equal(journal.entries.at(-1).idx, 22);
  assert.equal(journal.entries.at(-1).tag, "0022_subscription_billing");
  assert.equal(snap22.prevId, snap21.id);
  assert.equal(snap22.tables["public.stores"].columns.max_tables.default, 5);
  assert.equal(snap22.tables["public.stores"].columns.daily_ai_limit.default, 0);
  assert.equal(snap22.tables["public.subscription_requests"].isRLSEnabled, true);
  assert.ok(snap22.enums["public.subscription_request_status"]);
});

// --- 4. Storage (billing-slips), Upload, Reconcile, Store Deletion ---

test("billing-slips upload/delete: owner-with-store allowed, onboarding/staff/anon & traversal blocked, reconcile & store hard-delete clean up slips", async () => {
  const uploaded = [];
  const signed = [];
  const removed = [];
  let publicUrlCalled = false;

  const storageStub = () => ({
    createAdminClient: () => ({
      storage: {
        from: (bucket) => ({
          async upload(filePath) {
            uploaded.push({ bucket, path: filePath });
            return { error: null };
          },
          getPublicUrl() {
            publicUrlCalled = true;
            return { data: { publicUrl: "must-not-be-called" } };
          },
          async createSignedUrl(filePath, expiresIn) {
            signed.push({ bucket, path: filePath, expiresIn });
            return {
              data: {
                signedUrl: `https://example.supabase.co/storage/v1/object/sign/${bucket}/${filePath}?exp=${expiresIn}`,
              },
              error: null,
            };
          },
          async remove(paths) {
            removed.push({ bucket, paths: Array.from(paths) });
            return { error: null };
          },
        }),
      },
    }),
  });

  // Owner with store can POST & DELETE billing-slips
  const fOwner = billingFixture("owner", {}, { "@/utils/supabase/admin": storageStub() });
  const uploadRoute = fOwner.load("app/api/upload/route.ts");
  const fd = new FormData();
  fd.set("bucket", "billing-slips");
  fd.set("file", imageFile());
  const postRes = await uploadRoute.POST(
    new Request("http://localhost/api/upload", {
      method: "POST",
      headers: { origin: "http://localhost" },
      body: fd,
    })
  );
  assert.equal(postRes.status, 201);
  assert.equal(publicUrlCalled, false);
  const postJson = await postRes.json();
  assert.ok(postJson.path.startsWith("owner/"));
  assert.equal(signed[0].bucket, "billing-slips");
  assert.equal(signed[0].expiresIn, 600);
  assert.equal(postJson.url, postJson.signedUrl);

  // Traversal / foreign owner path blocked 403
  for (const badPath of ["other-owner/slip.png", "owner/../other/slip.png", "owner/a/b.png"]) {
    const badDel = await uploadRoute.DELETE(
      jsonReq("DELETE", "http://localhost/api/upload", {
        bucket: "billing-slips",
        path: badPath,
      })
    );
    assert.equal(badDel.status, 403);
  }
  assert.equal(removed.length, 0);

  // Valid owner DELETE succeeds
  const delOk = await uploadRoute.DELETE(
    jsonReq("DELETE", "http://localhost/api/upload", {
      bucket: "billing-slips",
      path: postJson.path,
    })
  );
  assert.equal(delOk.status, 200);
  assert.deepEqual(removed, [{ bucket: "billing-slips", paths: [postJson.path] }]);

  // Onboarding user without store, cashier, kitchen, anonymous all blocked
  for (const [role, expected] of [
    ["new-user", 403],
    ["cashier", 403],
    ["kitchen", 403],
    ["anonymous", 401],
  ]) {
    const fDenied = billingFixture(role, {}, { "@/utils/supabase/admin": storageStub() });
    const route = fDenied.load("app/api/upload/route.ts");
    const fdDenied = new FormData();
    fdDenied.set("bucket", "billing-slips");
    fdDenied.set("file", imageFile());
    assert.equal(
      (
        await route.POST(
          new Request("http://localhost/api/upload", {
            method: "POST",
            headers: { origin: "http://localhost" },
            body: fdDenied,
          })
        )
      ).status,
      expected,
      `POST billing-slips for ${role}`
    );
    assert.equal(
      (
        await route.DELETE(
          jsonReq("DELETE", "http://localhost/api/upload", {
            bucket: "billing-slips",
            path: `${role}/slip.png`,
          })
        )
      ).status,
      expected,
      `DELETE billing-slips for ${role}`
    );
  }

  // reconcileOrphanedUploads("billing-slips") protects referenced slip & removes aged orphan
  const now = Date.parse("2026-06-15T12:00:00Z");
  const recRemoved = [];
  const fRec = billingFixture(
    "owner",
    {},
    {
      "@/utils/supabase/admin": {
        createAdminClient: () => ({
          storage: {
            from: (bucket) => ({
              async list(prefix) {
                assert.equal(bucket, "billing-slips");
                if (!prefix) return { data: [{ name: "owner", id: null }], error: null };
                return {
                  data: [
                    { name: "referenced.png", id: "1", updated_at: "2026-06-01T00:00:00Z" },
                    { name: "fresh-orphan.png", id: "2", updated_at: "2026-06-15T06:00:00Z" },
                    { name: "stale-orphan.png", id: "3", updated_at: "2026-06-10T00:00:00Z" },
                  ],
                  error: null,
                };
              },
              async remove(paths) {
                recRemoved.push(...paths);
                return { error: null };
              },
            }),
          },
        }),
      },
    }
  );
  fRec.state.subscriptionRequests.push({
    id: REQ_UUID_1,
    storeId: "shop-a",
    slipPath: "owner/referenced.png",
    status: "pending",
  });
  const summary = await fRec
    .load("lib/storage-reconcile.ts")
    .reconcileOrphanedUploads("billing-slips", { now });
  assert.equal(summary.bucket, "billing-slips");
  assert.equal(summary.referencedCount, 1);
  assert.equal(summary.orphanCount, 1);
  assert.equal(summary.removed, 1);
  assert.deepEqual(recRemoved, ["owner/stale-orphan.png"]);

  // DELETE /api/admin/stores/[id] cleans up billing-slips files and write:billing:store rate-limit keys
  const adminRemoved = [];
  const fAdminDel = billingFixture(
    "admin-user",
    { PLATFORM_ADMIN_EMAILS: "admin@scansip.app" },
    {
      "@/utils/supabase/admin": {
        createAdminClient: () => ({
          storage: {
            from: (bucket) => ({
              async remove(paths) {
                adminRemoved.push({ bucket, paths: Array.from(paths) });
                return { error: null };
              },
            }),
          },
        }),
      },
    }
  );
  fAdminDel.state.stores = [
    {
      id: STORE_UUID_1,
      ownerId: "u-del",
      name: "Del Billing Cafe",
      slug: "del-billing-cafe",
      logoUrl: null,
      storefrontPhotoPath: null,
      storefrontPhotoPaths: [],
      status: "pending_review",
      plan: "free",
      maxTables: 5,
      dailyAiLimit: 0,
    },
  ];
  fAdminDel.state.subscriptionRequests.push(
    { id: REQ_UUID_1, storeId: STORE_UUID_1, slipPath: "u-del/slip-1.png", status: "pending" },
    { id: REQ_UUID_2, storeId: STORE_UUID_1, slipPath: "other-owner/foreign.png", status: "rejected" }
  );
  fAdminDel.state.chatRateLimits.push(
    { id: `write:billing:store:${STORE_UUID_1}:60000`, windowKey: "1", count: 1, lastUsedAt: new Date() },
    { id: `write:billing:store:${STORE_UUID_1}:86400000`, windowKey: "1", count: 2, lastUsedAt: new Date() },
    { id: "write:billing:store:other:60000", windowKey: "1", count: 1, lastUsedAt: new Date() }
  );

  const delStoreRes = await fAdminDel
    .load("app/api/admin/stores/[id]/route.ts")
    .DELETE(
      jsonReq("DELETE", `http://localhost/api/admin/stores/${STORE_UUID_1}`, {
        confirmSlug: "del-billing-cafe",
        reason: "ลบเทสต์สลิป",
      }),
      params(STORE_UUID_1)
    );
  assert.equal(delStoreRes.status, 200);
  const delStoreJson = (await delStoreRes.json()).data;
  assert.equal(delStoreJson.storageRemovedCount, 1);
  assert.deepEqual(adminRemoved, [{ bucket: "billing-slips", paths: ["u-del/slip-1.png"] }]);
  assert.deepEqual(
    fAdminDel.state.chatRateLimits.map((r) => r.id),
    ["write:billing:store:other:60000"]
  );
});

// --- 5. Owner Billing APIs & Middleware ---

test("Owner Billing APIs: GET /api/billing, POST /api/billing, DELETE /api/billing/[id], RBAC, CSRF, and middleware bypass", async () => {
  // RBAC: cashier/kitchen 403, anonymous 401
  for (const [role, expected] of [
    ["anonymous", 401],
    ["cashier", 403],
    ["kitchen", 403],
  ]) {
    const fDenied = billingFixture(role);
    assert.equal(
      (await fDenied.load("app/api/billing/route.ts").GET(new Request("http://localhost/api/billing"))).status,
      expected
    );
    assert.equal(
      (
        await fDenied
          .load("app/api/billing/route.ts")
          .POST(
            jsonReq("POST", "http://localhost/api/billing", {
              requestedPlan: "starter",
              months: 1,
              slipPath: `${role}/slip.png`,
            })
          )
      ).status,
      expected
    );
    assert.equal(
      (
        await fDenied
          .load("app/api/billing/[id]/route.ts")
          .DELETE(
            jsonReq("DELETE", `http://localhost/api/billing/${REQ_UUID_1}`),
            params(REQ_UUID_1)
          )
      ).status,
      expected
    );
  }

  // GET /api/billing without PromptPay env -> promptPayConfigured: false
  const fNoPp = billingFixture("owner");
  const noPpRes = await fNoPp
    .load("app/api/billing/route.ts")
    .GET(new Request("http://localhost/api/billing"));
  assert.equal(noPpRes.status, 200);
  const noPpData = (await noPpRes.json()).data;
  assert.equal(noPpData.payment.promptPayConfigured, false);
  assert.equal(noPpData.payment.promptPayDisplay, null);
  assert.deepEqual(noPpData.payment.qrPayloads, {});
  assert.equal(noPpData.usage.extendedReportsAllowed, false);

  // Full owner flow with PromptPay configured + webhook + storage stub
  const webhookCalls = [];
  const removedSlips = [];
  const f = billingFixture(
    "owner",
    {
      PLATFORM_PROMPTPAY_NUMBER: "0812345678",
      PLATFORM_PROMPTPAY_NAME: "ScanSip Co., Ltd.",
      ADMIN_NOTIFY_WEBHOOK_URL: "https://hooks.example.com/billing",
    },
    {
      "@/utils/supabase/admin": {
        createAdminClient: () => ({
          storage: {
            from: (bucket) => ({
              async createSignedUrl(filePath, expiresIn) {
                return {
                  data: {
                    signedUrl: `https://example.supabase.co/storage/v1/object/sign/${bucket}/${filePath}?exp=${expiresIn}`,
                  },
                  error: null,
                };
              },
              async remove(paths) {
                removedSlips.push({ bucket, paths: Array.from(paths) });
                return { error: null };
              },
            }),
          },
        }),
      },
    },
    {
      fetch: async (url, options) => {
        webhookCalls.push({ url, body: JSON.parse(options.body) });
        return Response.json({ ok: true });
      },
    }
  );
  const todayBkk = f.load("lib/bangkok-time.ts").bangkokDateKey(new Date());
  f.state.stores[0].name = "Owner Cafe";
  f.state.stores[0].maxTables = 5;
  f.state.stores[0].dailyAiLimit = 0;
  f.state.tables.push(
    { id: "t1", storeId: "shop-a", tableNumber: 1 },
    { id: "t2", storeId: "shop-a", tableNumber: 2 }
  );
  f.state.chatRateLimits.push({
    id: "store:shop-a",
    windowKey: todayBkk,
    count: 7,
    lastUsedAt: new Date(),
  });

  const billingRoute = f.load("app/api/billing/route.ts");
  const billingIdRoute = f.load("app/api/billing/[id]/route.ts");

  // GET returns all 6 PromptPay QR payloads, usage, plans
  const getRes = await billingRoute.GET(new Request("http://localhost/api/billing"));
  assert.equal(getRes.status, 200);
  assert.equal(getRes.headers.get("cache-control"), "private, no-store");
  const getData = (await getRes.json()).data;
  assert.equal(getData.payment.promptPayConfigured, true);
  assert.equal(getData.payment.accountName, "ScanSip Co., Ltd.");
  assert.equal(getData.payment.promptPayDisplay, "081-234-5678");
  assert.deepEqual(Object.keys(getData.payment.qrPayloads).sort(), [
    "pro:1",
    "pro:12",
    "pro:3",
    "starter:1",
    "starter:12",
    "starter:3",
  ]);
  assert.equal(getData.usage.tablesUsed, 2);
  assert.equal(getData.usage.maxTables, 5);
  assert.equal(getData.usage.aiUsedToday, 7);
  assert.equal(getData.usage.dailyAiLimit, 0);
  assert.equal(getData.plans.length, 3);

  // CSRF check on POST & DELETE
  assert.equal(
    (
      await billingRoute.POST(
        jsonReq(
          "POST",
          "http://localhost/api/billing",
          { requestedPlan: "starter", months: 1, slipPath: "owner/slip.png" },
          { origin: "https://evil.example" }
        )
      )
    ).status,
    403
  );
  assert.equal(
    (
      await billingIdRoute.DELETE(
        jsonReq("DELETE", `http://localhost/api/billing/${REQ_UUID_1}`, undefined, {
          origin: "https://evil.example",
        }),
        params(REQ_UUID_1)
      )
    ).status,
    403
  );

  // Validation rejections (0 DB writes)
  for (const badBody of [
    { requestedPlan: "free", months: 1, slipPath: "owner/s.png" },
    { requestedPlan: "enterprise", months: 1, slipPath: "owner/s.png" },
    { requestedPlan: "starter", months: 2, slipPath: "owner/s.png" },
    { requestedPlan: "starter", months: 6, slipPath: "owner/s.png" },
    { requestedPlan: "starter", months: 1, slipPath: "other-owner/s.png" },
    { requestedPlan: "starter", months: 1, slipPath: "owner/../evil.png" },
    { requestedPlan: "starter", months: 1 },
    { requestedPlan: "starter", months: 1, slipPath: "owner/s.png", transferRef: "x".repeat(101) },
    { requestedPlan: "starter", months: 1, slipPath: "owner/s.png", note: "x".repeat(501) },
    { requestedPlan: "starter", months: 1, slipPath: "owner/s.png", transferredAt: "not-a-date" },
    {
      requestedPlan: "starter",
      months: 1,
      slipPath: "owner/s.png",
      transferredAt: new Date(Date.now() + 3 * DAY_MS).toISOString(),
    },
    {
      requestedPlan: "starter",
      months: 1,
      slipPath: "owner/s.png",
      transferredAt: new Date(Date.now() - 400 * DAY_MS).toISOString(),
    },
  ]) {
    const r = await billingRoute.POST(jsonReq("POST", "http://localhost/api/billing", badBody));
    assert.equal(r.status, 400, JSON.stringify(badBody));
  }
  assert.equal(f.writes.length, 0);

  // Valid POST ignores forged amountCents/status/provider/storeId and computes server-authoritative 12m Pro = 990_000 cents
  const createRes = await billingRoute.POST(
    jsonReq("POST", "http://localhost/api/billing", {
      requestedPlan: "pro",
      months: 12,
      amountCents: 100, // forged!
      status: "approved", // forged!
      provider: "stripe", // forged!
      storeId: "shop-b", // forged!
      slipPath: "owner/pro-annual.png",
      transferRef: "  KBANK-9988  ",
      transferredAt: new Date(Date.now() - 60_000).toISOString(),
      note: "  โอนรายปีครับ  ",
    })
  );
  assert.equal(createRes.status, 201);
  const created = (await createRes.json()).data;
  assert.equal(created.storeId, "shop-a");
  assert.equal(created.requestedPlan, "pro");
  assert.equal(created.months, 12);
  assert.equal(created.amountCents, 990_000);
  assert.equal(created.status, "pending");
  assert.equal(created.provider, "manual_promptpay");
  assert.equal(created.transferRef, "KBANK-9988");
  assert.equal(created.note, "โอนรายปีครับ");
  assert.equal(
    created.slipUrl,
    "https://example.supabase.co/storage/v1/object/sign/billing-slips/owner/pro-annual.png?exp=300"
  );

  await new Promise((r) => setTimeout(r, 10));
  assert.equal(webhookCalls.length, 1);
  assert.ok(webhookCalls[0].body.content.includes("9900.00"));
  assert.equal(webhookCalls[0].body.content.includes("pro-annual.png"), false);

  // Duplicate pending request returns 409
  const dupRes = await billingRoute.POST(
    jsonReq("POST", "http://localhost/api/billing", {
      requestedPlan: "starter",
      months: 1,
      slipPath: "owner/second.png",
    })
  );
  assert.equal(dupRes.status, 409);

  // Replace created id with a valid UUID to exercise DELETE /api/billing/[id]
  f.state.subscriptionRequests[0].id = REQ_UUID_1;

  // Invalid UUID -> 400, missing -> 404
  assert.equal(
    (await billingIdRoute.DELETE(jsonReq("DELETE", "http://localhost/api/billing/bad"), params("bad"))).status,
    400
  );
  assert.equal(
    (
      await billingIdRoute.DELETE(
        jsonReq("DELETE", `http://localhost/api/billing/${REQ_UUID_2}`),
        params(REQ_UUID_2)
      )
    ).status,
    404
  );

  // Cancel pending request sets status=cancelled, clears slipPath, and deletes slip from Storage
  const cancelRes = await billingIdRoute.DELETE(
    jsonReq("DELETE", `http://localhost/api/billing/${REQ_UUID_1}`),
    params(REQ_UUID_1)
  );
  assert.equal(cancelRes.status, 200);
  const cancelled = (await cancelRes.json()).data;
  assert.equal(cancelled.status, "cancelled");
  assert.equal(cancelled.slipPath, null);
  assert.deepEqual(removedSlips, [{ bucket: "billing-slips", paths: ["owner/pro-annual.png"] }]);

  // Cancelling an already-cancelled request returns 409
  assert.equal(
    (
      await billingIdRoute.DELETE(
        jsonReq("DELETE", `http://localhost/api/billing/${REQ_UUID_1}`),
        params(REQ_UUID_1)
      )
    ).status,
    409
  );

  // Middleware skips redundant getUser on /api/billing and /api/billing/<id>, enforces CSRF & Cache-Control
  let authCalls = 0;
  const fMw = billingFixture(
    "anonymous",
    {},
    {
      "@supabase/ssr": {
        createServerClient: () => ({
          auth: {
            getUser: async () => {
              authCalls++;
              return { data: { user: null }, error: null };
            },
          },
        }),
      },
    }
  );
  const mw = fMw.load("utils/supabase/middleware.ts").updateSession;
  for (const p of ["/api/billing", `/api/billing/${REQ_UUID_1}`]) {
    const r = await mw(new NextRequest("http://localhost" + p));
    assert.equal(r.status, 200);
    assert.equal(r.headers.get("cache-control"), "private, no-store");
  }
  assert.equal(authCalls, 0);
  const csrfMw = await mw(
    new NextRequest("http://localhost/api/billing", {
      method: "POST",
      headers: { host: "localhost", origin: "https://evil.example" },
    })
  );
  assert.equal(csrfMw.status, 403);
});

// --- 6. Admin Billing APIs (Queue, Atomic Approve, Stack Extension, Reject, Audit Logs) ---

test("Admin Billing APIs: RBAC, FIFO pending queue, atomic approve (from now & stacked), reject with required note, and 409 replay protection", async () => {
  for (const [role, expected] of [
    ["anonymous", 401],
    ["owner", 403],
    ["cashier", 403],
  ]) {
    const fDenied = billingFixture(role);
    assert.equal(
      (await fDenied.load("app/api/admin/billing/route.ts").GET(new Request("http://localhost/api/admin/billing"))).status,
      expected
    );
    assert.equal(
      (
        await fDenied
          .load("app/api/admin/billing/[id]/route.ts")
          .PATCH(
            jsonReq("PATCH", `http://localhost/api/admin/billing/${REQ_UUID_1}`, { action: "approve" }),
            params(REQ_UUID_1)
          )
      ).status,
      expected
    );
  }

  class FixedNow extends Date {
    constructor(...args) {
      super(...(args.length ? args : ["2026-06-15T05:00:00.000Z"]));
    }
    static now() {
      return Date.parse("2026-06-15T05:00:00.000Z");
    }
  }

  const f = billingFixture(
    "admin-user",
    { PLATFORM_ADMIN_EMAILS: "admin@scansip.app" },
    {
      "@/utils/supabase/admin": {
        createAdminClient: () => ({
          storage: {
            from: (bucket) => ({
              async createSignedUrl(filePath, expiresIn) {
                return {
                  data: {
                    signedUrl: `https://example.supabase.co/storage/v1/object/sign/${bucket}/${filePath}?exp=${expiresIn}`,
                  },
                  error: null,
                };
              },
            }),
          },
        }),
      },
    },
    { Date: FixedNow }
  );

  f.state.stores = [
    {
      id: STORE_UUID_1,
      ownerId: "owner-1",
      name: "Queue Cafe",
      slug: "queue-cafe",
      status: "active",
      plan: "free",
      maxTables: 5,
      dailyAiLimit: 0,
      subscriptionEndsAt: null,
      storefrontPhotoPaths: [],
      createdAt: new Date("2026-06-01T00:00:00Z"),
      updatedAt: new Date("2026-06-01T00:00:00Z"),
    },
  ];
  f.state.staff.push({
    id: "st-1",
    storeId: STORE_UUID_1,
    userId: "owner-1",
    email: "queue@example.com",
    role: "owner",
  });
  f.state.subscriptionRequests.push(
    {
      id: REQ_UUID_2,
      storeId: STORE_UUID_1,
      requestedBy: "owner-1",
      requestedPlan: "pro",
      months: 3,
      amountCents: 297_000,
      provider: "manual_promptpay",
      slipPath: "owner-1/newer.png",
      status: "pending",
      createdAt: new Date("2026-06-14T10:00:00Z"),
      updatedAt: new Date("2026-06-14T10:00:00Z"),
    },
    {
      id: REQ_UUID_1,
      storeId: STORE_UUID_1,
      requestedBy: "owner-1",
      requestedPlan: "starter",
      months: 1,
      amountCents: 49_000,
      provider: "manual_promptpay",
      slipPath: "owner-1/older.png",
      status: "pending",
      createdAt: new Date("2026-06-13T10:00:00Z"),
      updatedAt: new Date("2026-06-13T10:00:00Z"),
    },
    {
      id: REQ_UUID_3,
      storeId: STORE_UUID_1,
      requestedBy: "owner-1",
      requestedPlan: "starter",
      months: 1,
      amountCents: 49_000,
      provider: "manual_promptpay",
      slipPath: "owner-1/old-rej.png",
      status: "rejected",
      reviewNote: "สลิปไม่ชัด",
      createdAt: new Date("2026-06-12T10:00:00Z"),
      updatedAt: new Date("2026-06-12T10:00:00Z"),
    }
  );

  const listRoute = f.load("app/api/admin/billing/route.ts");
  const patchRoute = f.load("app/api/admin/billing/[id]/route.ts");

  // GET default (pending) returns FIFO order, counts, ownerEmail, signed slipUrl
  const listRes = await listRoute.GET(new Request("http://localhost/api/admin/billing"));
  assert.equal(listRes.status, 200);
  const listJson = await listRes.json();
  assert.deepEqual(listJson.counts, { all: 3, pending: 2, approved: 0, rejected: 1, cancelled: 0 });
  assert.deepEqual(
    listJson.data.map((r) => r.id),
    [REQ_UUID_1, REQ_UUID_2],
    "pending requests must be FIFO oldest-first"
  );
  assert.equal(listJson.data[0].store.ownerEmail, "queue@example.com");
  assert.equal(
    listJson.data[0].slipUrl,
    "https://example.supabase.co/storage/v1/object/sign/billing-slips/owner-1/older.png?exp=300"
  );
  assert.equal(
    (await listRoute.GET(new Request("http://localhost/api/admin/billing?status=bogus"))).status,
    400
  );

  // Validation errors on PATCH
  assert.equal(
    (
      await patchRoute.PATCH(
        jsonReq("PATCH", `http://localhost/api/admin/billing/${REQ_UUID_1}`, { action: "approve" }, { origin: "https://evil.example" }),
        params(REQ_UUID_1)
      )
    ).status,
    403
  );
  assert.equal(
    (
      await patchRoute.PATCH(
        jsonReq("PATCH", "http://localhost/api/admin/billing/not-uuid", { action: "approve" }),
        params("not-uuid")
      )
    ).status,
    400
  );
  assert.equal(
    (
      await patchRoute.PATCH(
        jsonReq("PATCH", `http://localhost/api/admin/billing/${REQ_UUID_1}`, { action: "reject", reviewNote: "   " }),
        params(REQ_UUID_1)
      )
    ).status,
    400
  );
  assert.equal(
    (
      await patchRoute.PATCH(
        jsonReq("PATCH", `http://localhost/api/admin/billing/${REQ_UUID_3}`, { action: "approve" }),
        params(REQ_UUID_3)
      )
    ).status,
    409
  );

  // 1) Approve REQ_UUID_1 (free -> starter 1m from FixedNow 2026-06-15 -> 2026-07-15)
  const app1Res = await patchRoute.PATCH(
    jsonReq("PATCH", `http://localhost/api/admin/billing/${REQ_UUID_1}`, {
      action: "approve",
      reviewNote: "ตรวจสอบยอดตรงแล้ว",
    }),
    params(REQ_UUID_1)
  );
  assert.equal(app1Res.status, 200);
  const app1 = (await app1Res.json()).data;
  assert.equal(app1.request.status, "approved");
  assert.equal(app1.store.plan, "starter");
  assert.equal(app1.store.maxTables, 15);
  assert.equal(app1.store.dailyAiLimit, 50);
  assert.equal(app1.store.subscriptionEndsAt, "2026-07-15T05:00:00.000Z");
  assert.equal(app1.request.appliedStartsAt, "2026-06-15T05:00:00.000Z");
  assert.equal(app1.request.appliedEndsAt, "2026-07-15T05:00:00.000Z");
  assert.equal(f.state.platformAuditLogs.at(-1).action, "admin.billing_approve");

  // Re-approving REQ_UUID_1 returns 409
  assert.equal(
    (
      await patchRoute.PATCH(
        jsonReq("PATCH", `http://localhost/api/admin/billing/${REQ_UUID_1}`, { action: "approve" }),
        params(REQ_UUID_1)
      )
    ).status,
    409
  );

  // 2) Approve REQ_UUID_2 (pro 3m stacked on top of existing future 2026-07-15 -> 2026-10-15!)
  const app2Res = await patchRoute.PATCH(
    jsonReq("PATCH", `http://localhost/api/admin/billing/${REQ_UUID_2}`, { action: "approve" }),
    params(REQ_UUID_2)
  );
  assert.equal(app2Res.status, 200);
  const app2 = (await app2Res.json()).data;
  assert.equal(app2.store.plan, "pro");
  assert.equal(app2.store.maxTables, 50);
  assert.equal(app2.store.dailyAiLimit, 200);
  assert.equal(app2.request.appliedStartsAt, "2026-07-15T05:00:00.000Z");
  assert.equal(app2.request.appliedEndsAt, "2026-10-15T05:00:00.000Z");
  assert.equal(app2.store.subscriptionEndsAt, "2026-10-15T05:00:00.000Z");

  // 3) Reject a new pending request leaves store untouched and logs admin.billing_reject
  const REQ_UUID_4 = "55555555-5555-4555-8555-555555555555";
  f.state.subscriptionRequests.push({
    id: REQ_UUID_4,
    storeId: STORE_UUID_1,
    requestedBy: "owner-1",
    requestedPlan: "starter",
    months: 1,
    amountCents: 49_000,
    provider: "manual_promptpay",
    slipPath: "owner-1/bad-slip.png",
    status: "pending",
    createdAt: new Date("2026-06-15T04:00:00Z"),
    updatedAt: new Date("2026-06-15T04:00:00Z"),
  });
  const rejRes = await patchRoute.PATCH(
    jsonReq("PATCH", `http://localhost/api/admin/billing/${REQ_UUID_4}`, {
      action: "reject",
      reviewNote: "ยอดโอนไม่ตรงกับแพ็กเกจ",
    }),
    params(REQ_UUID_4)
  );
  assert.equal(rejRes.status, 200);
  const rej = (await rejRes.json()).data;
  assert.equal(rej.request.status, "rejected");
  assert.equal(rej.request.reviewNote, "ยอดโอนไม่ตรงกับแพ็กเกจ");
  assert.equal(rej.store.plan, "pro");
  assert.equal(rej.store.subscriptionEndsAt, "2026-10-15T05:00:00.000Z");
  assert.equal(f.state.platformAuditLogs.at(-1).action, "admin.billing_reject");
});

// --- 7. Server-Side Entitlement Enforcement (Reports 12M, AI Chat & UI Flag, Tables Soft Downgrade) ---

test("Entitlement Enforcement — Reports API: Free blocked 403 on extended ranges, invalid syntax returns 400 first, Starter/Pro get 12m & ym=YYYY-MM + CSV/XLSX", async () => {
  class FixedClock extends Date {
    constructor(...args) {
      super(...(args.length ? args : ["2026-06-15T05:00:00.000Z"]));
    }
    static now() {
      return Date.parse("2026-06-15T05:00:00.000Z");
    }
  }

  const f = billingFixture("owner", {}, {}, { Date: FixedClock });
  f.state.stores[0].name = "Report Cafe";
  f.state.stores[0].plan = "free";
  f.state.orders.push(
    {
      id: "ord-cur",
      storeId: "shop-a",
      orderNumber: "#1",
      status: "completed",
      paymentStatus: "paid",
      totalAmount: "120.00",
      createdAt: "2026-06-10T05:00:00Z",
    },
    {
      id: "ord-11m-ago",
      storeId: "shop-a",
      orderNumber: "#2",
      status: "completed",
      paymentStatus: "paid",
      totalAmount: "300.00",
      createdAt: "2025-07-20T05:00:00Z",
    }
  );
  const GET = f.load("app/api/reports/route.ts").GET;

  // Free store: today & 7d allowed
  for (const r of ["today", "7d"]) {
    const res = await GET(new Request(`http://localhost/api/reports?range=${r}`));
    assert.equal(res.status, 200, `free allowed ${r}`);
    const data = (await res.json()).data;
    assert.deepEqual(data.access, { effectivePlan: "free", extendedReportsAllowed: false });
  }

  // Free store: invalid syntax / out-of-window ym still returns 400 (NOT 403)
  for (const qs of ["range=bogus", "ym=2026-13", "ym=2025-06", "ym=2026-07", "range=today&ym=2026-05"]) {
    const res = await GET(new Request(`http://localhost/api/reports?${qs}`));
    assert.equal(res.status, 400, `invalid ${qs} must be 400`);
  }

  // Free store: extended ranges blocked 403
  for (const qs of ["range=month", "range=month-1", "range=3m", "range=12m", "ym=2026-06", "ym=2025-07"]) {
    const res = await GET(new Request(`http://localhost/api/reports?${qs}`));
    assert.equal(res.status, 403, `free blocked on ${qs}`);
  }

  // Expired-downgraded Starter store blocked 403 on extended, allowed on 7d
  f.state.stores[0].plan = "starter";
  f.state.stores[0].subscriptionEndsAt = new Date(FixedClock.now() - 4 * DAY_MS);
  assert.equal((await GET(new Request("http://localhost/api/reports?range=12m"))).status, 403);
  assert.equal((await GET(new Request("http://localhost/api/reports?range=7d"))).status, 200);

  // Grace-period Starter store STILL allowed extended ranges
  f.state.stores[0].subscriptionEndsAt = new Date(FixedClock.now() - 2 * DAY_MS);
  assert.equal((await GET(new Request("http://localhost/api/reports?range=12m"))).status, 200);

  // Active Starter store: ym=2026-06 (current month -> truncated at day 15), ym=2025-07 (oldest allowed 12th month -> 31 days)
  f.state.stores[0].subscriptionEndsAt = new Date(FixedClock.now() + 20 * DAY_MS);
  const curYmRes = await GET(new Request("http://localhost/api/reports?ym=2026-06"));
  assert.equal(curYmRes.status, 200);
  const curYm = (await curYmRes.json()).data;
  assert.equal(curYm.range, "ym:2026-06");
  assert.equal(curYm.ym, "2026-06");
  assert.equal(curYm.period.monthly, false);
  assert.equal(curYm.dailySales.length, 15);
  assert.equal(curYm.totalRevenue, 120);
  assert.deepEqual(curYm.access, { effectivePlan: "starter", extendedReportsAllowed: true });

  const oldYmRes = await GET(new Request("http://localhost/api/reports?ym=2025-07"));
  assert.equal(oldYmRes.status, 200);
  const oldYm = (await oldYmRes.json()).data;
  assert.equal(oldYm.dailySales.length, 31);
  assert.equal(oldYm.totalRevenue, 300);

  // 13th month back (2025-06) rejected 400
  assert.equal((await GET(new Request("http://localhost/api/reports?ym=2025-06"))).status, 400);

  // range=12m returns 12 monthly buckets with monthly: true, and CSV/XLSX treat 12m as monthly
  const r12mRes = await GET(new Request("http://localhost/api/reports?range=12m"));
  assert.equal(r12mRes.status, 200);
  const r12m = (await r12mRes.json()).data;
  assert.equal(r12m.range, "12m");
  assert.equal(r12m.period.monthly, true);
  assert.equal(r12m.dailySales.length, 12);
  assert.equal(r12m.totalRevenue, 420);

  const { reportCsv } = f.load("lib/report-export.ts");
  const csv12m = reportCsv({ ...r12m, period: undefined });
  assert.ok(csv12m.includes('"เดือนที่สั่ง"'));
  assert.ok(csv12m.includes('"เดือนที่รับเงิน"'));

  const { buildSalesReportXlsx } = f.load("lib/xlsx-export.ts");
  const xlsxBytes = buildSalesReportXlsx({ ...r12m, period: undefined });
  const xlsxText = new TextDecoder("utf-8").decode(xlsxBytes);
  assert.ok(xlsxText.includes('name="รายเดือน"'));
});

test("Entitlement Enforcement — Customer AI chat 403, /api/store aiEnabled flag, and customer table page hiding chatbot", async () => {
  const now = Date.now();
  let geminiCalls = 0;

  const makeEnv = (storeOverride) => {
    const f = billingFixture(
      "anonymous",
      { GEMINI_AI_API_KEY: "test-key" },
      {},
      {
        fetch: async () => {
          geminiCalls++;
          return Response.json({
            candidates: [
              {
                finishReason: "STOP",
                content: {
                  parts: [
                    {
                      text: JSON.stringify({
                        answer: "ลองชาค่ะ",
                        menuIds: [],
                        budget: 0,
                        quantities: [],
                      }),
                    },
                  ],
                },
              },
            ],
          });
        },
      }
    );
    Object.assign(f.state.stores[0], storeOverride);
    f.state.tables.push({
      id: "tbl-1",
      storeId: "shop-a",
      tableNumber: 1,
      status: "occupied",
      currentSessionToken: "sess-1",
      currentQrToken: "qr-1",
      sessionStartedAt: new Date(now),
      qrExpiresAt: new Date(now + DAY_MS),
    });
    return f;
  };

  // Free store -> aiEnabled: false (no plan/billing leak) and chat 403 without Gemini call
  const fFree = makeEnv({ plan: "free", dailyAiLimit: 100 });
  const pubFree = await (
    await fFree.load("app/api/store/route.ts").GET(new Request("http://localhost/api/store?store=cafe-a"))
  ).json();
  assert.equal(pubFree.data.aiEnabled, false);
  assert.equal("plan" in pubFree.data, false);
  assert.equal("subscription" in pubFree.data, false);

  const chatFree = await fFree.load("app/api/customer/chat/route.ts").POST(
    new Request("http://localhost/api/customer/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer qr-1" },
      body: JSON.stringify({ storeSlug: "cafe-a", tableNumber: 1, messages: [{ role: "user", content: "hi" }] }),
    })
  );
  assert.equal(chatFree.status, 403);
  assert.equal(geminiCalls, 0);
  assert.equal(fFree.state.chatRateLimits.length, 0);

  // Expired-downgraded Starter store -> aiEnabled: false and chat 403
  const fExpired = makeEnv({
    plan: "starter",
    dailyAiLimit: 50,
    subscriptionEndsAt: new Date(now - 5 * DAY_MS),
  });
  const pubExpired = await (
    await fExpired.load("app/api/store/route.ts").GET(new Request("http://localhost/api/store?store=cafe-a"))
  ).json();
  assert.equal(pubExpired.data.aiEnabled, false);
  const chatExpired = await fExpired.load("app/api/customer/chat/route.ts").POST(
    new Request("http://localhost/api/customer/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer qr-1" },
      body: JSON.stringify({ storeSlug: "cafe-a", tableNumber: 1, messages: [{ role: "user", content: "hi" }] }),
    })
  );
  assert.equal(chatExpired.status, 403);
  assert.equal(geminiCalls, 0);

  // Grace-period Starter store -> aiEnabled: true and enforces daily limit 50
  const fGrace = makeEnv({
    plan: "starter",
    dailyAiLimit: 50,
    subscriptionEndsAt: new Date(now - 2 * DAY_MS),
  });
  const pubGrace = await (
    await fGrace.load("app/api/store/route.ts").GET(new Request("http://localhost/api/store?store=cafe-a"))
  ).json();
  assert.equal(pubGrace.data.aiEnabled, true);
  const chatGrace = await fGrace.load("app/api/customer/chat/route.ts").POST(
    new Request("http://localhost/api/customer/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer qr-1" },
      body: JSON.stringify({ storeSlug: "cafe-a", tableNumber: 1, messages: [{ role: "user", content: "hi" }] }),
    })
  );
  assert.equal(chatGrace.status, 200);
  assert.equal(geminiCalls, 1);

  // Customer table page hides CustomerChatbot when aiEnabled=false and shows when aiEnabled=true
  for (const aiEnabled of [false, true]) {
    const slots = [];
    const effects = [];
    let cursor = 0;
    const react = {
      use: (v) => v,
      useState(init) {
        const i = cursor++;
        if (!(i in slots)) slots[i] = typeof init === "function" ? init() : init;
        return [slots[i], (v) => { slots[i] = typeof v === "function" ? v(slots[i]) : v; }];
      },
      useRef(v) { return react.useState(() => ({ current: v }))[0]; },
      useCallback(fn, deps) {
        const i = cursor++;
        const old = slots[i];
        if (!old || deps.some((d, idx) => d !== old.deps[idx])) slots[i] = { fn, deps };
        return slots[i].fn;
      },
      useEffect(fn, deps) {
        const i = cursor++;
        const old = slots[i];
        if (!old || deps.some((d, idx) => d !== old.deps[idx])) {
          old?.cleanup?.();
          slots[i] = { deps };
          effects.push(() => { slots[i].cleanup = fn(); });
        }
      },
      useSyncExternalStore: (_s, get) => get(),
    };
    const ui = (names) => Object.fromEntries(names.map((n) => [n, n]));
    const storage = new Map();
    const browser = Object.assign(new EventTarget(), {
      localStorage: {
        getItem: (k) => storage.get(k) ?? null,
        setItem: (k, v) => storage.set(k, v),
        removeItem: (k) => storage.delete(k),
      },
    });
    const fUi = fixture(
      "anonymous",
      {
        react,
        "next/dynamic": { default: () => "CustomerChatbot" },
        "next/navigation": { useSearchParams: () => new URLSearchParams("token=qr-1") },
        "@/components/customer-session-panel": ui(["CustomerSessionPanel"]),
        "@/components/customer-chatbot": ui(["CustomerChatbot"]),
        "@/components/ui/button": ui(["Button"]),
        "@/components/ui/badge": ui(["Badge"]),
        "@/components/ui/card": ui(["Card", "CardHeader", "CardTitle", "CardContent", "CardFooter"]),
        "@/components/ui/skeleton": ui(["Skeleton"]),
        "@/components/ui/dialog": ui(["Dialog", "DialogContent", "DialogDescription", "DialogTitle"]),
      },
      {
        window: browser,
        fetch: async (url) => {
          if (url.startsWith("/api/tables/validate")) return Response.json({ success: true, valid: true });
          if (url.startsWith("/api/store")) {
            return Response.json({
              success: true,
              data: { id: "shop-a", name: "Cafe", openingTime: "08:00", closingTime: "18:00", aiEnabled },
            });
          }
          if (url.startsWith("/api/categories")) return Response.json({ success: true, data: [] });
          if (url.startsWith("/api/menu")) return Response.json({ success: true, data: [] });
          throw new Error("Unexpected fetch: " + url);
        },
      }
    );
    const Page = fUi.load("app/r/[storeSlug]/table/[tableNumber]/page.tsx").default;
    const render = () => {
      cursor = 0;
      const rootEl = Page({ params: { storeSlug: "cafe-a", tableNumber: "1" } });
      return rootEl.type(rootEl.props);
    };
    const walk = (n) =>
      !n || typeof n !== "object"
        ? []
        : Array.isArray(n)
          ? n.flatMap(walk)
          : [n, ...walk(n.props?.children)];
    try {
      render();
      effects.splice(0).forEach((fn) => fn());
      await new Promise((r) => setTimeout(r, 15));
      const tree = render();
      const hasChatbot = walk(tree).some((n) => n.type === "CustomerChatbot");
      assert.equal(hasChatbot, aiEnabled, `CustomerChatbot rendered=${hasChatbot} for aiEnabled=${aiEnabled}`);
    } finally {
      slots.forEach((s) => s?.cleanup?.());
    }
  }
});

test("Entitlement Enforcement — Tables API: Free capped at 5, expired-downgraded Starter capped at 5 on sync_tables while existing table 10 stays operable", async () => {
  const now = Date.now();
  // Free store capped at 5
  const fFree = billingFixture("owner");
  fFree.state.stores[0].plan = "free";
  fFree.state.stores[0].maxTables = 5;
  const freeTablesRoute = fFree.load("app/api/tables/route.ts");
  const freeGet = await (await freeTablesRoute.GET(new Request("http://localhost/api/tables"))).json();
  assert.equal(freeGet.store.maxTables, 5);
  assert.equal(freeGet.store.effectivePlan, "free");
  assert.equal((await freeTablesRoute.POST(request({ action: "sync_tables", count: 5 }))).status, 200);
  assert.equal((await freeTablesRoute.POST(request({ action: "sync_tables", count: 6 }))).status, 400);

  // Expired-downgraded Starter store with 10 existing tables:
  // Table 10 is already occupied before expiry; tables 1..9 are available.
  const fDown = billingFixture("owner");
  fDown.state.stores[0].plan = "starter";
  fDown.state.stores[0].maxTables = 15;
  fDown.state.stores[0].subscriptionEndsAt = new Date(now - 5 * DAY_MS);
  const MENU_LATTE_ID = "99999999-9999-4999-8999-999999999999";
  fDown.state.menuItems.push({
    id: MENU_LATTE_ID,
    storeId: "shop-a",
    name: "ลาเต้เย็น",
    price: "65.00",
    isAvailable: true,
    optionGroups: [],
  });
  for (let i = 1; i <= 10; i++) {
    const occupied = i === 10;
    fDown.state.tables.push({
      id: `tbl-${i}`,
      storeId: "shop-a",
      tableNumber: i,
      status: occupied ? "occupied" : "available",
      currentSessionToken: occupied ? "tk_existing_10" : null,
      currentQrToken: occupied ? "qr_existing_10" : null,
      qrExpiresAt: occupied ? new Date(now + 60 * 60 * 1000) : null,
      sessionStartedAt: occupied ? new Date(now - 60 * 60 * 1000) : null,
    });
  }
  const downRoute = fDown.load("app/api/tables/route.ts");
  const staffOrdersRoute = fDown.load("app/api/staff/orders/route.ts");
  const downGet = await (await downRoute.GET(new Request("http://localhost/api/tables"))).json();
  assert.equal(downGet.store.maxTables, 5);
  assert.equal(downGet.store.effectivePlan, "free");

  // Cannot sync_tables to 6 or 15 while expired-downgraded
  assert.equal((await downRoute.POST(request({ action: "sync_tables", count: 6 }))).status, 400);
  assert.equal((await downRoute.POST(request({ action: "sync_tables", count: 15 }))).status, 400);

  // Drain-only soft lock: available table 6 (> 5) CANNOT open a new session (403)
  const blockedOpen = await downRoute.POST(request({ action: "open_session", tableNumber: 6 }));
  assert.equal(blockedOpen.status, 403);
  assert.match((await blockedOpen.json()).error, /สูงสุด 5 โต๊ะ/);
  assert.equal(fDown.state.tables.find((t) => t.tableNumber === 6).status, "available");

  // Available table 6 (> 5) CANNOT be auto-opened via Counter POS POST /api/staff/orders (403)
  const blockedPos = await staffOrdersRoute.POST(
    new Request("http://localhost/api/staff/orders", {
      method: "POST",
      headers: { "Content-Type": "application/json", origin: "http://localhost" },
      body: JSON.stringify({
        channel: "dine_in",
        tableNumber: 6,
        autoOpenTable: true,
        items: [{ menuItemId: MENU_LATTE_ID, quantity: 1 }],
      }),
    })
  );
  assert.equal(blockedPos.status, 403);
  assert.match((await blockedPos.json()).error, /สูงสุด 5 โต๊ะ/);
  assert.equal(fDown.state.tables.find((t) => t.tableNumber === 6).status, "available");

  // Tables within Free quota (1..5) STILL open normally
  const okOpen5 = await downRoute.POST(request({ action: "open_session", tableNumber: 5 }));
  assert.equal(okOpen5.status, 200);

  // Already-occupied table 10 STILL supports idempotent open_session, staff add-order, renew_qr, and close_session
  const idempotentOccupied = await downRoute.POST(request({ action: "open_session", tableNumber: 10 }));
  assert.equal(idempotentOccupied.status, 200);
  assert.equal((await idempotentOccupied.json()).data.currentSessionToken, "tk_existing_10");

  const occupiedPos = await staffOrdersRoute.POST(
    new Request("http://localhost/api/staff/orders", {
      method: "POST",
      headers: { "Content-Type": "application/json", origin: "http://localhost" },
      body: JSON.stringify({
        channel: "dine_in",
        tableNumber: 10,
        autoOpenTable: true,
        items: [{ menuItemId: MENU_LATTE_ID, quantity: 1 }],
      }),
    })
  );
  assert.equal(occupiedPos.status, 201);
  // Clear order to allow clean close_session
  fDown.state.orders = [];

  const renewed = await downRoute.POST(
    request({ action: "renew_qr", tableNumber: 10, expectedQrToken: "qr_existing_10" })
  );
  assert.equal(renewed.status, 200);

  const closed = await downRoute.POST(
    request({
      action: "close_session",
      tableNumber: 10,
      expectedSessionToken: "tk_existing_10",
    })
  );
  assert.equal(closed.status, 200);
  assert.equal((await closed.json()).data.status, "available");

  // Once table 10 is closed (available), it is now locked and cannot start a new round until renewed!
  const reopenAfterDrain = await downRoute.POST(request({ action: "open_session", tableNumber: 10 }));
  assert.equal(reopenAfterDrain.status, 403);

  // Grace period (2 days overdue): table 6 CAN still open normally!
  const fGrace = billingFixture("owner");
  fGrace.state.stores[0].plan = "starter";
  fGrace.state.stores[0].maxTables = 15;
  fGrace.state.stores[0].subscriptionEndsAt = new Date(now - 2 * DAY_MS);
  fGrace.state.tables.push({
    id: "tbl-grace-6",
    storeId: "shop-a",
    tableNumber: 6,
    status: "available",
    currentSessionToken: null,
    currentQrToken: null,
    qrExpiresAt: null,
    sessionStartedAt: null,
  });
  const graceOpen = await fGrace.load("app/api/tables/route.ts").POST(
    request({ action: "open_session", tableNumber: 6 })
  );
  assert.equal(graceOpen.status, 200);
});

// --- 8. Review Regression Tests: Lock Order, Slip Protection/Replay, Stale Free Expiry, transferredAt & Store Headers ---

test("Review Regression: DELETE /api/upload blocks deleting referenced billing-slips (pending/approved -> 409) and allows unreferenced (200)", async () => {
  const removed = [];
  const f = billingFixture(
    "owner",
    {},
    {
      "@/utils/supabase/admin": {
        createAdminClient: () => ({
          storage: {
            from: (bucket) => ({
              async remove(paths) {
                removed.push({ bucket, paths: Array.from(paths) });
                return { error: null };
              },
            }),
          },
        }),
      },
    }
  );
  f.state.subscriptionRequests.push(
    { id: REQ_UUID_1, storeId: "shop-a", slipPath: "owner/pending-slip.png", status: "pending" },
    { id: REQ_UUID_2, storeId: "shop-a", slipPath: "owner/approved-slip.png", status: "approved" }
  );

  const uploadRoute = f.load("app/api/upload/route.ts");

  for (const lockedPath of ["owner/pending-slip.png", "owner/approved-slip.png"]) {
    const res = await uploadRoute.DELETE(
      jsonReq("DELETE", "http://localhost/api/upload", {
        bucket: "billing-slips",
        path: lockedPath,
      })
    );
    assert.equal(res.status, 409, `Expected 409 when deleting referenced slip ${lockedPath}`);
  }
  assert.equal(removed.length, 0, "Storage remove must not be called for referenced slips");

  const unrefRes = await uploadRoute.DELETE(
    jsonReq("DELETE", "http://localhost/api/upload", {
      bucket: "billing-slips",
      path: "owner/unsubmitted-slip.png",
    })
  );
  assert.equal(unrefRes.status, 200);
  assert.deepEqual(removed, [{ bucket: "billing-slips", paths: ["owner/unsubmitted-slip.png"] }]);
});

test("Review Regression: POST /api/billing rejects slipPath replay (409) and hardens transferredAt against rollover & timezone-less strings", async () => {
  class FixedClock extends Date {
    constructor(...args) {
      super(...(args.length ? args : ["2026-06-15T05:00:00.000Z"]));
    }
    static now() {
      return Date.parse("2026-06-15T05:00:00.000Z");
    }
  }

  const f = billingFixture(
    "owner",
    {},
    {
      "@/utils/supabase/admin": {
        createAdminClient: () => ({
          storage: {
            from: (bucket) => ({
              async createSignedUrl(filePath, expiresIn) {
                return {
                  data: {
                    signedUrl: `https://example.supabase.co/storage/v1/object/sign/${bucket}/${filePath}?exp=${expiresIn}`,
                  },
                  error: null,
                };
              },
            }),
          },
        }),
      },
    },
    { Date: FixedClock }
  );

  // Existing approved request with owner/used-slip.png (no pending request)
  f.state.subscriptionRequests.push({
    id: REQ_UUID_1,
    storeId: "shop-a",
    requestedBy: "owner",
    requestedPlan: "starter",
    months: 1,
    amountCents: 49_000,
    provider: "manual_promptpay",
    slipPath: "owner/used-slip.png",
    status: "approved",
    createdAt: new Date("2026-05-01T00:00:00Z"),
    updatedAt: new Date("2026-05-01T00:00:00Z"),
  });

  const billingRoute = f.load("app/api/billing/route.ts");

  // Reusing owner/used-slip.png returns 409 without inserting a new row
  const replayRes = await billingRoute.POST(
    jsonReq("POST", "http://localhost/api/billing", {
      requestedPlan: "pro",
      months: 1,
      slipPath: "owner/used-slip.png",
    })
  );
  assert.equal(replayRes.status, 409);
  assert.equal(f.state.subscriptionRequests.length, 1);

  // Invalid transferredAt: calendar rollover (Feb 30) and timezone-less datetime -> 400
  for (const badTs of [
    "2026-02-30T10:00:00+07:00",
    "2026-02-30",
    "2026-04-31T10:00:00+07:00",
    "2026-06-01T10:00:00",
    "2026-06-01T25:00:00+07:00",
  ]) {
    const res = await billingRoute.POST(
      jsonReq("POST", "http://localhost/api/billing", {
        requestedPlan: "starter",
        months: 1,
        slipPath: "owner/fresh-slip.png",
        transferredAt: badTs,
      })
    );
    assert.equal(res.status, 400, `Expected 400 for transferredAt=${badTs}`);
  }
  assert.equal(f.state.subscriptionRequests.length, 1);

  // Valid ISO with explicit timezone (+07:00) -> 201 and exact UTC instant
  const okTzRes = await billingRoute.POST(
    jsonReq("POST", "http://localhost/api/billing", {
      requestedPlan: "starter",
      months: 1,
      slipPath: "owner/fresh-slip-1.png",
      transferredAt: "2026-06-01T10:00:00+07:00",
    })
  );
  assert.equal(okTzRes.status, 201);
  const okTzData = (await okTzRes.json()).data;
  assert.equal(okTzData.transferredAt, "2026-06-01T03:00:00.000Z");

  // Date-only YYYY-MM-DD interpreted at Bangkok midnight (+07:00) -> 2026-05-31T17:00:00.000Z
  f.state.subscriptionRequests.at(-1).status = "cancelled";
  const okDateOnlyRes = await billingRoute.POST(
    jsonReq("POST", "http://localhost/api/billing", {
      requestedPlan: "starter",
      months: 1,
      slipPath: "owner/fresh-slip-2.png",
      transferredAt: "2026-06-01",
    })
  );
  assert.equal(okDateOnlyRes.status, 201);
  const okDateOnlyData = (await okDateOnlyRes.json()).data;
  assert.equal(okDateOnlyData.transferredAt, "2026-05-31T17:00:00.000Z");
});

test("Review Regression: Admin approve ignores stale future subscriptionEndsAt on free stores, locks stores before subscription_requests, and public /api/store sets PRIVATE_HEADERS", async () => {
  class FixedNow extends Date {
    constructor(...args) {
      super(...(args.length ? args : ["2026-06-15T05:00:00.000Z"]));
    }
    static now() {
      return Date.parse("2026-06-15T05:00:00.000Z");
    }
  }

  const f = billingFixture(
    "admin-user",
    { PLATFORM_ADMIN_EMAILS: "admin@scansip.app" },
    {},
    { Date: FixedNow }
  );

  // Free store carrying a stale future subscriptionEndsAt (e.g., from an earlier manual downgrade)
  f.state.stores = [
    {
      id: STORE_UUID_1,
      ownerId: "owner-1",
      name: "Stale Free Cafe",
      slug: "stale-free-cafe",
      status: "active",
      plan: "free",
      maxTables: 5,
      dailyAiLimit: 0,
      subscriptionEndsAt: new Date("2026-12-31T05:00:00.000Z"),
      storefrontPhotoPaths: [],
      createdAt: new Date("2026-01-01T00:00:00Z"),
      updatedAt: new Date("2026-01-01T00:00:00Z"),
    },
  ];
  f.state.subscriptionRequests.push({
    id: REQ_UUID_1,
    storeId: STORE_UUID_1,
    requestedBy: "owner-1",
    requestedPlan: "starter",
    months: 1,
    amountCents: 49_000,
    provider: "manual_promptpay",
    slipPath: "owner-1/slip-1.png",
    status: "pending",
    createdAt: new Date("2026-06-14T10:00:00Z"),
    updatedAt: new Date("2026-06-14T10:00:00Z"),
  });

  // Instrument tx.select().from().for() to verify lock acquisition order: stores -> subscription_requests
  const adminLocks = [];
  const origAdminTx = f.db.transaction;
  f.db.transaction = (fn) =>
    origAdminTx(async (tx) => {
      const origSelect = tx.select.bind(tx);
      tx.select = (fields) => {
        const q = origSelect(fields);
        let tbl;
        const origFrom = q.from;
        q.from = (t) => {
          tbl = t.tableName;
          return origFrom(t);
        };
        const origFor = q.for;
        q.for = (mode) => {
          adminLocks.push([tbl, mode]);
          return origFor(mode);
        };
        return q;
      };
      return fn(tx);
    });

  const patchRoute = f.load("app/api/admin/billing/[id]/route.ts");
  const approveRes = await patchRoute.PATCH(
    jsonReq("PATCH", `http://localhost/api/admin/billing/${REQ_UUID_1}`, { action: "approve" }),
    params(REQ_UUID_1)
  );
  assert.equal(approveRes.status, 200);
  const approved = (await approveRes.json()).data;

  // Must start from FixedNow (2026-06-15), NOT from the stale future date (2026-12-31)
  assert.equal(approved.request.appliedStartsAt, "2026-06-15T05:00:00.000Z");
  assert.equal(approved.request.appliedEndsAt, "2026-07-15T05:00:00.000Z");
  assert.equal(approved.store.subscriptionEndsAt, "2026-07-15T05:00:00.000Z");

  // Lock order inside PATCH /api/admin/billing/[id]: stores FOR UPDATE before subscription_requests FOR UPDATE
  assert.deepEqual(adminLocks, [
    ["stores", "update"],
    ["subscriptionRequests", "update"],
  ]);

  // Lock order inside DELETE /api/billing/[id]: stores FOR SHARE before subscription_requests FOR UPDATE
  const fCancel = billingFixture("owner", {}, {
    "@/utils/supabase/storage": { deletePrivateStorageFile: async () => true },
  });
  fCancel.state.subscriptionRequests.push({
    id: REQ_UUID_2,
    storeId: "shop-a",
    requestedBy: "owner",
    requestedPlan: "starter",
    months: 1,
    amountCents: 49_000,
    provider: "manual_promptpay",
    slipPath: "owner/cancel-lock.png",
    status: "pending",
    createdAt: new Date("2026-06-14T10:00:00Z"),
    updatedAt: new Date("2026-06-14T10:00:00Z"),
  });
  const cancelLocks = [];
  const origCancelTx = fCancel.db.transaction;
  fCancel.db.transaction = (fn) =>
    origCancelTx(async (tx) => {
      const origSelect = tx.select.bind(tx);
      tx.select = (fields) => {
        const q = origSelect(fields);
        let tbl;
        const origFrom = q.from;
        q.from = (t) => {
          tbl = t.tableName;
          return origFrom(t);
        };
        const origFor = q.for;
        q.for = (mode) => {
          cancelLocks.push([tbl, mode]);
          return origFor(mode);
        };
        return q;
      };
      return fn(tx);
    });
  const cancelRes = await fCancel
    .load("app/api/billing/[id]/route.ts")
    .DELETE(
      jsonReq("DELETE", `http://localhost/api/billing/${REQ_UUID_2}`),
      params(REQ_UUID_2)
    );
  assert.equal(cancelRes.status, 200);
  assert.deepEqual(cancelLocks, [
    ["stores", "share"],
    ["subscriptionRequests", "update"],
  ]);

  // Public GET /api/store?store=... carries explicit PRIVATE_HEADERS
  const pubRes = await f
    .load("app/api/store/route.ts")
    .GET(new Request("http://localhost/api/store?store=stale-free-cafe"));
  assert.equal(pubRes.status, 200);
  assert.equal(pubRes.headers.get("cache-control"), "private, no-store");
});

