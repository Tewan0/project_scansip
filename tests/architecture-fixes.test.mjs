import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { NextRequest } from "next/server.js";
import { fixture, params } from "./helpers.mjs";

const root = path.resolve(import.meta.dirname, "..");

test("AFND-01: Drizzle SQL migrations, _journal.json, snapshots, and db:migrate script stay 1:1 in sync", () => {
  const sqlFiles = fs.readdirSync(path.join(root, "drizzle")).filter((f) => f.endsWith(".sql")).sort();
  const journal = JSON.parse(fs.readFileSync(path.join(root, "drizzle/meta/_journal.json"), "utf8"));
  const snapshots = fs.readdirSync(path.join(root, "drizzle/meta")).filter((f) => f.endsWith("_snapshot.json")).sort();
  const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));

  assert.equal(journal.entries.length, sqlFiles.length);
  assert.equal(snapshots.length, sqlFiles.length);
  for (const [idx, sqlFile] of sqlFiles.entries()) {
    const entry = journal.entries[idx];
    assert.equal(entry.idx, idx);
    assert.equal(`${entry.tag}.sql`, sqlFile);
    const snap = `${String(idx).padStart(4, "0")}_snapshot.json`;
    assert.ok(snapshots.includes(snap), `Missing snapshot ${snap}`);
  }
  assert.equal(pkg.scripts["db:migrate"], "drizzle-kit migrate");
});

test("AFND-02: PATCH /api/menu/[id] and updateMenuItem share category projection and old-image deletion", async () => {
  const supaUrl = "https://example.supabase.co";
  const prevUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  process.env.NEXT_PUBLIC_SUPABASE_URL = supaUrl;
  try {
    const removedPatch = [];
    const f = fixture("owner", {
      "@/utils/supabase/admin": {
        createAdminClient: () => ({
          storage: { from: () => ({ remove: async (paths) => { removedPatch.push(...paths); return { error: null }; } }) },
        }),
      },
    });
    const catId = "11111111-1111-4111-8111-111111111111";
    f.state.categories.push({ id: catId, storeId: "shop-a", name: "กาแฟ", sortOrder: 1 });
    f.state.menuItems.push({
      id: "menu-1", storeId: "shop-a", categoryId: catId, name: "ลาเต้", description: null, price: "65.00",
      imageUrl: `${supaUrl}/storage/v1/object/public/menu-photos/owner/old.png`, isAvailable: true,
    });

    const patchRes = await f.load("app/api/menu/[id]/route.ts").PATCH(
      new Request("http://localhost/api/menu/menu-1", {
        method: "PATCH",
        headers: { "Content-Type": "application/json", origin: "http://localhost" },
        body: JSON.stringify({ imageUrl: `${supaUrl}/storage/v1/object/public/menu-photos/owner/new.png` }),
      }),
      params("menu-1")
    );
    assert.equal(patchRes.status, 200);
    const json = await patchRes.json();
    assert.equal(json.data.category?.id, catId);
    assert.equal(json.data.category?.name, "กาแฟ");
    assert.deepEqual(removedPatch, ["owner/old.png"]);
  } finally {
    if (prevUrl === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    else process.env.NEXT_PUBLIC_SUPABASE_URL = prevUrl;
  }
});

test("AFND-02: POST /api/store calls getUser once and preserves 409 conflict statuses without importing app/actions", async () => {
  // Existing owner gets 409 Conflict instead of 200 success.
  const fOwned = fixture("owner");
  const ownedRes = await fOwned.load("app/api/store/route.ts").POST(
    new Request("http://localhost/api/store", {
      method: "POST",
      headers: { "Content-Type": "application/json", origin: "http://localhost" },
      body: JSON.stringify({ name: "My Cafe", slug: "my-cafe" }),
    })
  );
  assert.equal(ownedRes.status, 409);

  // Duplicate slug returns 409 Conflict and calls supabase.auth.getUser() exactly once.
  let getUserCalls = 0;
  const fNew = fixture("new-user", {
    "@/utils/supabase/server": {
      createClient: async () => ({
        auth: {
          getUser: async () => {
            getUserCalls++;
            return { data: { user: { id: "new-user", email: "new@example.com", email_confirmed_at: "2026-01-01", is_anonymous: false } }, error: null };
          },
        },
      }),
    },
  });
  const conflictRes = await fNew.load("app/api/store/route.ts").POST(
    new Request("http://localhost/api/store", {
      method: "POST",
      headers: { "Content-Type": "application/json", origin: "http://localhost" },
      body: JSON.stringify({ name: "Dup Cafe", slug: "cafe-a" }),
    })
  );
  assert.equal(conflictRes.status, 409);
  assert.equal(getUserCalls, 1);

  // No file in app/api/** may import from app/actions/*.
  const walkApi = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((ent) =>
    ent.isDirectory() ? walkApi(path.join(dir, ent.name)) : [path.join(dir, ent.name)]
  );
  for (const file of walkApi(path.join(root, "app/api"))) {
    const src = fs.readFileSync(file, "utf8");
    assert.doesNotMatch(src, /from\s+["']@\/app\/actions\//, `Reverse import in ${file}`);
  }
});

test("AFND-03: storage reconciliation paginates >pageSize entries, chunks removes, and cron route requires CRON_SECRET", async () => {
  const removedBatches = [];
  const listOffsets = [];
  const now = Date.parse("2026-06-15T12:00:00Z");
  const totalFiles = 205;
  const allFiles = Array.from({ length: totalFiles }, (_, i) => ({
    name: `orphan-${i}.png`, id: String(i), updated_at: "2026-06-10T00:00:00Z",
  }));

  const storageStub = {
    async list(prefix, opts = {}) {
      const limit = opts.limit ?? 1000;
      const offset = opts.offset ?? 0;
      if (!prefix) return { data: offset === 0 ? [{ name: "owner", id: null }] : [], error: null };
      listOffsets.push(offset);
      return { data: allFiles.slice(offset, offset + limit), error: null };
    },
    async remove(paths) {
      removedBatches.push(paths.length);
      return { error: null };
    },
  };

  const f = fixture("owner", {
    "@/utils/supabase/admin": { createAdminClient: () => ({ storage: { from: () => storageStub } }) },
  }, { process: { env: { NEXT_PUBLIC_SUPABASE_URL: "https://example.supabase.co" } } });

  const summary = await f.load("lib/storage-reconcile.ts").reconcileOrphanedUploads("menu-photos", { now, pageSize: 100 });
  assert.equal(summary.orphanCount, 205);
  assert.equal(summary.removed, 205);
  assert.deepEqual(listOffsets, [0, 100, 200]);
  assert.deepEqual(removedBatches, [100, 100, 5]);

  // Cron route security: 503 when unset, 401 when wrong token, 200 dryRun when authorized.
  const fNoSecret = fixture("anonymous", {}, { process: { env: { NEXT_PUBLIC_SUPABASE_URL: "https://example.supabase.co" } } });
  const r503 = await fNoSecret.load("app/api/internal/reconcile-storage/route.ts").GET(new Request("http://localhost/api/internal/reconcile-storage"));
  assert.equal(r503.status, 503);

  const removedInCron = [];
  const fCron = fixture("anonymous", {
    "@/utils/supabase/admin": {
      createAdminClient: () => ({
        storage: {
          from: () => ({
            async list(prefix) { return { data: prefix ? [{ name: "old.png", id: "1", updated_at: "2020-01-01T00:00:00Z" }] : [{ name: "owner", id: null }], error: null }; },
            async remove(paths) { removedInCron.push(...paths); return { error: null }; },
          }),
        },
      }),
    },
  }, { process: { env: { NEXT_PUBLIC_SUPABASE_URL: "https://example.supabase.co", CRON_SECRET: "super-secret-cron-token" } } });

  const cronRoute = fCron.load("app/api/internal/reconcile-storage/route.ts");
  assert.equal((await cronRoute.GET(new Request("http://localhost/api/internal/reconcile-storage"))).status, 401);
  assert.equal((await cronRoute.GET(new Request("http://localhost/api/internal/reconcile-storage", { headers: { Authorization: "Bearer wrong" } }))).status, 401);

  const dryRes = await cronRoute.GET(new Request("http://localhost/api/internal/reconcile-storage?dryRun=true", {
    headers: { Authorization: "Bearer super-secret-cron-token" },
  }));
  assert.equal(dryRes.status, 200);
  assert.equal(dryRes.headers.get("cache-control"), "private, no-store");
  const dryJson = await dryRes.json();
  assert.equal(dryJson.dryRun, true);
  assert.equal(dryJson.results.length, 4);
  assert.deepEqual(
    dryJson.results.map((r) => r.bucket),
    ["restaurant-logos", "menu-photos", "store-verifications", "billing-slips"]
  );
  assert.equal(removedInCron.length, 0);

  // vercel.json schedules the reconciliation cron via Vercel Schedules (not legacy crons).
  const vercelCfg = JSON.parse(fs.readFileSync(path.join(root, "vercel.json"), "utf8"));
  assert.equal(vercelCfg.crons, undefined);
  assert.equal(vercelCfg.schedules?.["reconcile-storage"]?.path, "/api/internal/reconcile-storage");
  assert.equal(vercelCfg.schedules?.["reconcile-storage"]?.requestMethod, "GET");
});

test("AFND-04: proxy skips duplicate getUser on self-auth APIs, fails closed on missing env, and DashboardShell skips fetches with server props", async () => {
  let calls = 0;
  const f = fixture("owner", {
    "@supabase/ssr": {
      createServerClient: () => ({
        auth: { getUser: async () => { calls++; return { data: { user: f.context.user }, error: null }; } },
      }),
    },
  }, { process: { env: { NEXT_PUBLIC_SUPABASE_URL: "https://example.supabase.co", NEXT_PUBLIC_SUPABASE_ANON_KEY: "anon" } } });

  const { updateSession } = f.load("utils/supabase/middleware.ts");
  for (const p of ["/api/bills", "/api/tables", "/api/orders", "/api/customer/session", "/api/customer/requests", "/api/tables/validate", "/api/internal/reconcile-storage"]) {
    const res = await updateSession(new NextRequest("http://localhost" + p));
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("cache-control"), "private, no-store");
  }
  assert.equal(calls, 0);

  // Cross-origin mutating API is still rejected 403 at proxy before skipping auth.
  const csrfRes = await updateSession(new NextRequest("http://localhost/api/bills/abc/payment", {
    method: "POST",
    headers: { origin: "https://evil.example", "sec-fetch-site": "cross-site" },
  }));
  assert.equal(csrfRes.status, 403);

  // Missing Supabase env fails CLOSED (503) on protected routes while public / remains 200.
  const fNoEnv = fixture("anonymous", {}, { process: { env: {} } });
  const noEnvProxy = fNoEnv.load("utils/supabase/middleware.ts").updateSession;
  assert.equal((await noEnvProxy(new NextRequest("http://localhost/dashboard"))).status, 503);
  assert.equal((await noEnvProxy(new NextRequest("http://localhost/frontdesk"))).status, 503);
  assert.equal((await noEnvProxy(new NextRequest("http://localhost/"))).status, 200);

  // DashboardShell with initialStore + initialUser makes 0 fetch and 0 browser getUser calls.
  let fetchCalls = 0, browserAuthCalls = 0;
  const effects = [];
  const ui = (names) => Object.fromEntries(names.map((n) => [n, n]));
  const fShell = fixture("owner", {
    react: { useState: (i) => [typeof i === "function" ? i() : i, () => {}], useEffect: (fn) => { effects.push(fn); } },
    "next/link": { default: "Link" },
    "next/navigation": { usePathname: () => "/dashboard", useRouter: () => ({ push() {} }) },
    "@/utils/supabase/client": { createClient: () => ({ auth: { getUser: async () => { browserAuthCalls++; return { data: { user: null } }; } } }) },
    "@/components/ui/sidebar": ui(["Sidebar", "SidebarContent", "SidebarFooter", "SidebarHeader", "SidebarInset", "SidebarMenu", "SidebarMenuItem", "SidebarMenuButton", "SidebarProvider", "SidebarTrigger", "SidebarGroup", "SidebarGroupContent", "SidebarGroupLabel"]),
    "@/components/ui/separator": ui(["Separator"]),
    "@/components/theme-toggle": ui(["ThemeToggle"]),
    "@/components/logout-button": ui(["LogoutButton"]),
  }, {
    fetch: async () => { fetchCalls++; return Response.json({ success: true, data: null }); },
  });
  const Shell = fShell.load("components/dashboard-shell.tsx").default;
  Shell({
    children: null,
    initialStore: { name: "Server Cafe", logoUrl: null },
    initialUser: { name: "Owner", email: "owner@example.com" },
  });
  effects.forEach((fn) => fn());
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(fetchCalls, 0);
  assert.equal(browserAuthCalls, 0);
});

test("AFND-05, AFND-06, AFND-08, AFND-10: cycle broken, server-only guards present, API contracts clean, and portable origin/storage", async () => {
  // No import cycle between EditMenuItemModal.tsx and menu/page.tsx.
  const modalSrc = fs.readFileSync(path.join(root, "app/dashboard/menu/EditMenuItemModal.tsx"), "utf8");
  assert.doesNotMatch(modalSrc, /from\s+["']\.\/page["']/);

  // Server-only guards on DB & Supabase server primitives.
  for (const rel of [
    "db/index.ts",
    "utils/store.ts",
    "utils/supabase/admin.ts",
    "utils/supabase/server.ts",
    "utils/supabase/middleware.ts",
    "utils/supabase/storage.ts",
    "utils/supabase/storage-io.ts",
    "lib/services/menu.ts",
    "lib/services/store.ts",
  ]) {
    assert.match(fs.readFileSync(path.join(root, rel), "utf8"), /import\s+["']server-only["']/, `Missing server-only in ${rel}`);
  }

  // No hardcoded project-scansip.vercel.app in app/ or components/.
  for (const rel of [
    "app/dashboard/settings/page.tsx",
    "app/owner/onboarding/page.tsx",
    "components/staff-invitations.tsx",
  ]) {
    assert.doesNotMatch(fs.readFileSync(path.join(root, rel), "utf8"), /project-scansip\.vercel\.app/, `Hardcoded host in ${rel}`);
  }

  // publicStoreUrlPrefix adapts to env or falls back cleanly to /r/.
  const fOrigin = fixture("anonymous", {}, { process: { env: { NEXT_PUBLIC_APP_ORIGIN: "https://cafe.example.com" } } });
  assert.equal(fOrigin.load("lib/public-origin.ts").publicStoreUrlPrefix(), "cafe.example.com/r/");
  const fNoOrigin = fixture("anonymous", {}, { process: { env: {} } });
  assert.equal(fNoOrigin.load("lib/public-origin.ts").publicStoreUrlPrefix(), "/r/");

  // Dashboard stats API emits domain fields without Tailwind CSS statusClass; reports API emits revenueCents.
  const fApi = fixture("owner");
  fApi.state.orders.push({ id: "o1", storeId: "shop-a", tableNumber: 1, orderNumber: "#1", status: "pending", paymentStatus: "unpaid", totalAmount: "45.50", createdAt: new Date() });
  fApi.state.orderItems.push({ id: "i1", orderId: "o1", menuName: "Latte", quantity: 1, unitPrice: "45.50", status: "pending" });
  const dash = (await (await fApi.load("app/api/dashboard/stats/route.ts").GET()).json()).data;
  assert.equal("statusClass" in dash.recentOrders[0], false);
  assert.equal(dash.recentOrders[0].totalCents, 4550);
  const rep = (await (await fApi.load("app/api/reports/route.ts").GET(new Request("http://localhost/api/reports?range=7d"))).json()).data;
  assert.equal(rep.topItems[0].revenueCents, 4550);
  const csv = fApi.load("lib/report-export.ts").reportCsv({
    range: "7d",
    dailySales: [],
    topItems: [{ name: "Latte", qty: 1, revenueCents: 4550, revenue: "IGNORED" }],
  });
  assert.ok(csv.includes('"Latte","1","45.5"'));

  // Dead action removed and hot-path indexes declared in schema + migration 0015.
  assert.doesNotMatch(fs.readFileSync(path.join(root, "app/actions/owner-auth.ts"), "utf8"), /getCurrentOwnerStore/);
  const sql0015 = fs.readFileSync(path.join(root, "drizzle/0015_hot_path_indexes.sql"), "utf8");
  for (const idxName of [
    "orders_store_created_at_idx",
    "orders_store_status_idx",
    "orders_store_session_token_idx",
    "tables_current_qr_token_idx",
    "tables_current_session_token_idx",
  ]) {
    assert.ok(sql0015.includes(idxName), `Missing index ${idxName} in 0015`);
  }
});

test("BFND-01, BFND-10, BFND-11, BFND-12: Node 24 engine, DB integrity migration 0016, and pool lifecycle", () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
  assert.equal(pkg.engines?.node, "24.x");

  const dbSrc = fs.readFileSync(path.join(root, "db/index.ts"), "utf8");
  assert.match(dbSrc, /max_lifetime:\s*60\s*\*\s*30/);
  assert.match(dbSrc, /shutdownRegistered/);
  assert.match(dbSrc, /process\.once\(["']SIGTERM["']/);
  assert.match(dbSrc, /client\.end\(\{\s*timeout:\s*0\.4\s*\}\)/);

  const sql0016 = fs.readFileSync(path.join(root, "drizzle/0016_backend_integrity_and_indexes.sql"), "utf8");
  for (const token of [
    "SET LOCAL lock_timeout = '3s'",
    "SET LOCAL statement_timeout = '30s'",
    "stores_owner_id_unique",
    "bill_payments_store_created_at_idx",
    "staff_pending_email_idx",
    "menu_items_price_check",
    "orders_total_amount_check",
    "order_items_unit_price_check",
    "order_items_quantity_check",
    "order_items_status_check",
  ]) {
    assert.ok(sql0016.includes(token), `Missing ${token} in 0016`);
  }
});

test("BFND-14 & BFND-17: stale rate-limit pruning, folder error visibility, and deadline guard", async () => {
  const now = Date.parse("2026-06-15T12:00:00Z");
  const fPrune = fixture("owner");
  fPrune.state.chatRateLimits.push(
    { id: "old-1", windowKey: "1", count: 3, lastUsedAt: new Date(now - 31 * 86_400_000) },
    { id: "fresh-1", windowKey: "2", count: 1, lastUsedAt: new Date(now - 5 * 86_400_000) }
  );
  const { pruneStaleRateLimits, DEFAULT_RATE_LIMIT_RETENTION_DAYS } = fPrune.load("lib/write-rate-limit.ts");
  assert.equal(DEFAULT_RATE_LIMIT_RETENTION_DAYS, 30);
  const pruned = await pruneStaleRateLimits({ now });
  assert.equal(pruned.deleted, 1);
  assert.deepEqual(fPrune.state.chatRateLimits.map((r) => r.id), ["fresh-1"]);

  // Folder list error increments skippedFolders and logs warning; deadline stops scanning cleanly.
  const warnings = [];
  const fReconcile = fixture("owner", {
    "@/utils/supabase/admin": {
      createAdminClient: () => ({
        storage: {
          from: () => ({
            async list(prefix) {
              if (!prefix) {
                return {
                  data: [
                    { name: "broken-folder", id: null },
                    { name: "ok-folder", id: null },
                  ],
                  error: null,
                };
              }
              if (prefix === "broken-folder") return { data: null, error: Object.assign(new Error("boom"), { code: "E_LIST" }) };
              return { data: [{ name: "old.png", id: "1", updated_at: "2020-01-01T00:00:00Z" }], error: null };
            },
            async remove() { return { error: null }; },
          }),
        },
      }),
    },
  }, {
    process: { env: { NEXT_PUBLIC_SUPABASE_URL: "https://example.supabase.co", CRON_SECRET: "secret-123" } },
    console: { ...console, warn: (...args) => warnings.push(args), info: () => {} },
  });

  const { reconcileOrphanedUploads } = fReconcile.load("lib/storage-reconcile.ts");
  const partial = await reconcileOrphanedUploads("menu-photos", { now, dryRun: true });
  assert.equal(partial.skippedFolders, 1);
  assert.equal(partial.incomplete, false);
  assert.equal(partial.orphanCount, 1);
  assert.equal(warnings.length, 1);

  const expired = await reconcileOrphanedUploads("menu-photos", { now, dryRun: true, deadlineMs: Date.now() - 1 });
  assert.equal(expired.incomplete, true);
  assert.equal(expired.orphanCount, 0);

  // Non-dryRun cron call prunes stale rate limits and reports degraded when a folder fails.
  fReconcile.state.chatRateLimits.push(
    { id: "stale-cron", windowKey: "1", count: 1, lastUsedAt: new Date(Date.now() - 45 * 86_400_000) }
  );
  const cronRes = await fReconcile.load("app/api/internal/reconcile-storage/route.ts").GET(
    new Request("http://localhost/api/internal/reconcile-storage", {
      headers: { Authorization: "Bearer secret-123" },
    })
  );
  assert.equal(cronRes.status, 200);
  const cronJson = await cronRes.json();
  assert.equal(cronJson.degraded, true);
  assert.equal(cronJson.skippedFolders, 4);
  assert.equal(cronJson.incomplete, false);
  assert.equal(cronJson.rateLimitsPruned, 1);
});

test("BFND-18: mock db.transaction serializes overlapping transactions and recovers cleanly after rollback", async () => {
  const f = fixture("owner");
  const order = [];
  const tx1 = f.db.transaction(async (tx) => {
    order.push("tx1-start");
    await new Promise((r) => setTimeout(r, 20));
    await tx.insert(f.schema.categories).values({ storeId: "shop-a", name: "First" });
    order.push("tx1-end");
  });
  const tx2 = f.db.transaction(async (tx) => {
    order.push("tx2-start");
    await tx.insert(f.schema.categories).values({ storeId: "shop-a", name: "Second" });
    order.push("tx2-end");
  });
  await Promise.all([tx1, tx2]);
  assert.deepEqual(order, ["tx1-start", "tx1-end", "tx2-start", "tx2-end"]);
  assert.deepEqual(f.state.categories.map((c) => c.name), ["First", "Second"]);

  // A failed transaction must roll back its draft without poisoning subsequent transactions.
  await assert.rejects(
    f.db.transaction(async (tx) => {
      await tx.insert(f.schema.categories).values({ storeId: "shop-a", name: "RolledBack" });
      throw new Error("intentional rollback");
    }),
    /intentional rollback/
  );
  await f.db.transaction(async (tx) => {
    await tx.insert(f.schema.categories).values({ storeId: "shop-a", name: "AfterRollback" });
  });
  assert.deepEqual(f.state.categories.map((c) => c.name), ["First", "Second", "AfterRollback"]);
});
