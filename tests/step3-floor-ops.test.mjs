import { test } from "node:test";
import assert from "node:assert/strict";
import { NextRequest } from "next/server.js";
import { fixture, request, params } from "./helpers.mjs";

const CAT_A = "11111111-1111-4111-8111-111111111111";
const CAT_B = "22222222-2222-4222-8222-222222222222";
const CAT_FOREIGN = "33333333-3333-4333-8333-333333333333";
const MENU_A = "44444444-4444-4444-8444-444444444444";
const MENU_FOREIGN = "55555555-5555-4555-8555-555555555555";
const ORDER_A = "66666666-6666-4666-8666-666666666666";
const ORDER_FOREIGN = "77777777-7777-4777-8777-777777777777";

function patchRequest(url, body, extraHeaders = {}) {
  return new Request(url, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", ...extraHeaders },
    body: JSON.stringify(body),
  });
}

function deleteRequest(url, extraHeaders = {}) {
  return new Request(url, {
    method: "DELETE",
    headers: { ...extraHeaders },
  });
}

function recallFixture(role = "kitchen", infoLogs = []) {
  const f = fixture(
    role,
    {},
    { console: { ...console, info: (msg) => infoLogs.push(msg), warn() {}, error() {} } }
  );
  f.state.orders.push(
    {
      id: ORDER_A,
      storeId: "shop-a",
      tableNumber: 1,
      sessionToken: "token-a",
      status: "served",
      paymentStatus: "unpaid",
      servingRequired: true,
      deliveredAt: null,
      totalAmount: "120.00",
    },
    {
      id: ORDER_FOREIGN,
      storeId: "shop-b",
      tableNumber: 1,
      sessionToken: "token-b",
      status: "served",
      paymentStatus: "unpaid",
      servingRequired: true,
      deliveredAt: null,
      totalAmount: "80.00",
    }
  );
  f.state.orderItems.push(
    { id: "line-1", orderId: ORDER_A, menuName: "Latte", quantity: 1, unitPrice: "60.00", status: "ready" },
    { id: "line-2", orderId: ORDER_A, menuName: "Cake", quantity: 1, unitPrice: "60.00", status: "ready" },
    { id: "line-foreign", orderId: ORDER_FOREIGN, menuName: "Tea", quantity: 1, unitPrice: "80.00", status: "ready" }
  );
  return f;
}

test("Step 3A: kitchen & owner recall single item and whole ticket with audit logging", async () => {
  for (const role of ["kitchen", "owner"]) {
    const logs = [];
    const f = recallFixture(role, logs);
    const route = f.load("app/api/orders/[id]/route.ts");

    // 1) Single-item recall moves only line-1 back to preparing and order to preparing
    const singleRes = await route.PATCH(
      patchRequest(`http://localhost/api/orders/${ORDER_A}`, { recall: true, itemId: "line-1" }),
      params(ORDER_A)
    );
    assert.equal(singleRes.status, 200, role);
    const singleJson = await singleRes.json();
    assert.equal(singleJson.data.status, "preparing");
    assert.equal(f.state.orderItems.find((i) => i.id === "line-1").status, "preparing");
    assert.equal(f.state.orderItems.find((i) => i.id === "line-2").status, "ready");
    assert.equal(f.state.orders[0].status, "preparing");
    const singleAudit = JSON.parse(logs.at(-1));
    assert.equal(singleAudit.event, "audit.order.kitchen_recalled");
    assert.equal(singleAudit.targetId, ORDER_A);
    assert.equal(singleAudit.detail.itemId, "line-1");

    // 2) Recalling an item that is already preparing -> 409
    const alreadyPreparing = await route.PATCH(
      patchRequest(`http://localhost/api/orders/${ORDER_A}`, { recall: true, itemId: "line-1" }),
      params(ORDER_A)
    );
    assert.equal(alreadyPreparing.status, 409, role);

    // 3) Whole-ticket recall moves remaining ready item (line-2) back to preparing
    f.state.orderItems.find((i) => i.id === "line-1").status = "pending";
    const wholeRes = await route.PATCH(
      patchRequest(`http://localhost/api/orders/${ORDER_A}`, { recall: true }),
      params(ORDER_A)
    );
    assert.equal(wholeRes.status, 200, role);
    assert.equal(f.state.orderItems.find((i) => i.id === "line-1").status, "pending");
    assert.equal(f.state.orderItems.find((i) => i.id === "line-2").status, "preparing");
    assert.equal(f.state.orders[0].status, "preparing");
    const wholeAudit = JSON.parse(logs.at(-1));
    assert.equal(wholeAudit.event, "audit.order.kitchen_recalled");
    assert.equal(wholeAudit.detail.itemId, null);

    // 4) Whole-ticket recall with no ready items -> 409
    const noneReady = await route.PATCH(
      patchRequest(`http://localhost/api/orders/${ORDER_A}`, { recall: true }),
      params(ORDER_A)
    );
    assert.equal(noneReady.status, 409, role);
  }
});

test("Step 3A: kitchen recall blocks delivered, completed, cancelled orders, cashiers, mixed payloads, cross-store, and suspended stores", async () => {
  // Blocked when delivered / completed / cancelled -> 409
  for (const stateCase of ["delivered", "completed", "cancelled"]) {
    const f = recallFixture("kitchen");
    if (stateCase === "delivered") f.state.orders[0].deliveredAt = new Date();
    if (stateCase === "completed") f.state.orders[0].status = "completed";
    if (stateCase === "cancelled") f.state.orders[0].status = "cancelled";
    const before = structuredClone(f.state);
    const res = await f.load("app/api/orders/[id]/route.ts").PATCH(
      patchRequest(`http://localhost/api/orders/${ORDER_A}`, { recall: true }),
      params(ORDER_A)
    );
    assert.equal(res.status, 409, stateCase);
    assert.deepEqual(f.state, before);
  }

  // Cashier gets 403
  {
    const f = recallFixture("cashier");
    const before = structuredClone(f.state);
    const res = await f.load("app/api/orders/[id]/route.ts").PATCH(
      patchRequest(`http://localhost/api/orders/${ORDER_A}`, { recall: true }),
      params(ORDER_A)
    );
    assert.equal(res.status, 403);
    assert.deepEqual(f.state, before);
    assert.equal(f.writes.length, 0);
  }

  // Mixed & malformed payloads rejected without writes
  for (const [body, expectedStatuses] of [
    [{ recall: true, paymentStatus: "paid" }, [403]],
    [{ recall: true, status: "cancelled" }, [403]],
    [{ recall: true, status: "completed" }, [403]],
    [{ recall: true, delivered: true }, [403]],
    [{ recall: true, finishAll: true }, [400, 403]],
    [{ recall: true, itemStatus: "pending", itemId: "line-1" }, [400, 403]],
    [{ recall: true, status: "preparing" }, [400, 403]],
    [{ recall: false }, [400]],
    [{ recall: true, itemId: 123 }, [400]],
    [{ recall: true, itemId: null }, [400]],
  ]) {
    const f = recallFixture("kitchen");
    const before = structuredClone(f.state);
    const res = await f.load("app/api/orders/[id]/route.ts").PATCH(
      patchRequest(`http://localhost/api/orders/${ORDER_A}`, body),
      params(ORDER_A)
    );
    assert.ok(expectedStatuses.includes(res.status), `expected ${expectedStatuses} for ${JSON.stringify(body)}, got ${res.status}`);
    assert.deepEqual(f.state, before);
    assert.equal(f.writes.length, 0);
  }

  // Cross-store order and cross-order itemId -> 404
  {
    const f = recallFixture("kitchen");
    const before = structuredClone(f.state);
    const route = f.load("app/api/orders/[id]/route.ts");
    assert.equal(
      (await route.PATCH(patchRequest(`http://localhost/api/orders/${ORDER_FOREIGN}`, { recall: true }), params(ORDER_FOREIGN))).status,
      404
    );
    assert.equal(
      (await route.PATCH(patchRequest(`http://localhost/api/orders/${ORDER_A}`, { recall: true, itemId: "line-foreign" }), params(ORDER_A))).status,
      404
    );
    assert.deepEqual(f.state, before);
  }

  // Suspended store -> 403
  {
    const f = recallFixture("kitchen");
    f.state.stores[0].status = "suspended";
    const res = await f.load("app/api/orders/[id]/route.ts").PATCH(
      patchRequest(`http://localhost/api/orders/${ORDER_A}`, { recall: true }),
      params(ORDER_A)
    );
    assert.equal(res.status, 403);
    assert.equal(f.writes.length, 0);
  }

  // Existing forward-only itemStatus still rejects ready -> pending with 409
  {
    const f = recallFixture("kitchen");
    const res = await f.load("app/api/orders/[id]/route.ts").PATCH(
      patchRequest(`http://localhost/api/orders/${ORDER_A}`, { itemId: "line-1", itemStatus: "pending" }),
      params(ORDER_A)
    );
    assert.equal(res.status, 409);
  }
});

test("Step 3A: kitchen and cashier can view menu and toggle isAvailable (86ing) with strict least privilege", async () => {
  for (const role of ["owner", "cashier", "kitchen"]) {
    const logs = [];
    const f = fixture(
      role,
      {},
      { console: { ...console, info: (msg) => logs.push(msg), warn() {}, error() {} } }
    );
    f.state.menuItems.push(
      { id: MENU_A, storeId: "shop-a", name: "Iced Latte", price: "65.00", isAvailable: true, createdAt: new Date() },
      { id: MENU_FOREIGN, storeId: "shop-b", name: "Foreign Tea", price: "50.00", isAvailable: true, createdAt: new Date() }
    );

    // GET /api/menu (staff authenticated view) succeeds
    const listRes = await f.load("app/api/menu/route.ts").GET(new Request("http://localhost/api/menu"));
    assert.equal(listRes.status, 200, role);
    assert.equal(listRes.headers.get("cache-control"), "private, no-store");
    const listJson = await listRes.json();
    assert.equal(listJson.data.length, 1);
    assert.equal(listJson.data[0].id, MENU_A);

    // PATCH /api/menu/[id] { isAvailable: false } -> 200 + audit log
    const menuIdRoute = f.load("app/api/menu/[id]/route.ts");
    const toggleOff = await menuIdRoute.PATCH(
      patchRequest(`http://localhost/api/menu/${MENU_A}`, { isAvailable: false }),
      params(MENU_A)
    );
    assert.equal(toggleOff.status, 200, role);
    assert.equal(f.state.menuItems[0].isAvailable, false);
    const audit = JSON.parse(logs.at(-1));
    assert.equal(audit.event, "audit.menu.availability_toggled");
    assert.equal(audit.targetId, MENU_A);
    assert.equal(audit.detail.isAvailable, false);

    // Cross-store toggle -> 404
    const foreignRes = await menuIdRoute.PATCH(
      patchRequest(`http://localhost/api/menu/${MENU_FOREIGN}`, { isAvailable: false }),
      params(MENU_FOREIGN)
    );
    assert.equal(foreignRes.status, 404, role);
    assert.equal(f.state.menuItems[1].isAvailable, true);
  }

  // Non-owners cannot modify any field other than boolean isAvailable
  for (const role of ["cashier", "kitchen"]) {
    for (const body of [
      { name: "Hacked" },
      { price: 1 },
      { isAvailable: false, price: 1 },
      { isAvailable: "false" },
      {},
      { role: "owner", name: "Forged", price: 1 },
    ]) {
      const f = fixture(role);
      f.state.menuItems.push({ id: MENU_A, storeId: "shop-a", name: "Iced Latte", price: "65.00", isAvailable: true });
      const res = await f.load("app/api/menu/[id]/route.ts").PATCH(
        patchRequest(`http://localhost/api/menu/${MENU_A}`, body),
        params(MENU_A)
      );
      assert.equal(res.status, 403, `${role} ${JSON.stringify(body)}`);
      assert.equal(f.writes.length, 0);
    }

    // Suspended store blocks 86ing
    const fSusp = fixture(role);
    fSusp.state.stores[0].status = "suspended";
    fSusp.state.menuItems.push({ id: MENU_A, storeId: "shop-a", name: "Iced Latte", price: "65.00", isAvailable: true });
    const suspRes = await fSusp.load("app/api/menu/[id]/route.ts").PATCH(
      patchRequest(`http://localhost/api/menu/${MENU_A}`, { isAvailable: false }),
      params(MENU_A)
    );
    assert.equal(suspRes.status, 403, `${role} suspended`);
    assert.equal(fSusp.writes.length, 0);
  }

  // Anonymous still gets 401 on authenticated GET /api/menu
  const anonGet = await fixture("anonymous").load("app/api/menu/route.ts").GET(new Request("http://localhost/api/menu"));
  assert.equal(anonGet.status, 401);
});

test("Step 3A: Category PATCH & DELETE handle rename, reorder, delete with menuItems nullification, RBAC, UUID, CSRF, and middleware", async () => {
  const logs = [];
  const f = fixture(
    "owner",
    {},
    { console: { ...console, info: (msg) => logs.push(msg), warn() {}, error() {} } }
  );
  f.state.categories.push(
    { id: CAT_A, storeId: "shop-a", name: "กาแฟ", sortOrder: 1 },
    { id: CAT_B, storeId: "shop-a", name: "เบเกอรี่", sortOrder: 2 },
    { id: CAT_FOREIGN, storeId: "shop-b", name: "ร้านอื่น", sortOrder: 1 }
  );
  f.state.menuItems.push(
    { id: MENU_A, storeId: "shop-a", categoryId: CAT_A, name: "Latte", price: "65.00", isAvailable: true },
    { id: "menu-b", storeId: "shop-a", categoryId: CAT_B, name: "Croissant", price: "70.00", isAvailable: true },
    { id: MENU_FOREIGN, storeId: "shop-b", categoryId: CAT_FOREIGN, name: "Foreign", price: "50.00", isAvailable: true }
  );

  const route = f.load("app/api/categories/[id]/route.ts");

  // Rename + reorder
  const patchRes = await route.PATCH(
    patchRequest(`http://localhost/api/categories/${CAT_A}`, { name: "  กาแฟพิเศษ  ", sortOrder: 10 }),
    params(CAT_A)
  );
  assert.equal(patchRes.status, 200);
  assert.equal(patchRes.headers.get("cache-control"), "private, no-store");
  const patchJson = await patchRes.json();
  assert.equal(patchJson.data.name, "กาแฟพิเศษ");
  assert.equal(patchJson.data.sortOrder, 10);
  assert.equal(JSON.parse(logs.at(-1)).event, "audit.category.updated");

  // Invalid payloads -> 400
  for (const badBody of [{}, { sortOrder: -1001 }, { sortOrder: 10001 }, { sortOrder: 1.5 }, { sortOrder: "2" }, { name: "   " }]) {
    const res = await route.PATCH(patchRequest(`http://localhost/api/categories/${CAT_A}`, badBody), params(CAT_A));
    assert.equal(res.status, 400, JSON.stringify(badBody));
  }

  // Invalid UUID -> 400
  assert.equal((await route.PATCH(patchRequest("http://localhost/api/categories/not-a-uuid", { name: "X" }), params("not-a-uuid"))).status, 400);
  assert.equal((await route.DELETE(deleteRequest("http://localhost/api/categories/not-a-uuid"), params("not-a-uuid"))).status, 400);

  // Foreign category -> 404 (no mutation)
  assert.equal((await route.PATCH(patchRequest(`http://localhost/api/categories/${CAT_FOREIGN}`, { name: "Hack" }), params(CAT_FOREIGN))).status, 404);
  assert.equal((await route.DELETE(deleteRequest(`http://localhost/api/categories/${CAT_FOREIGN}`), params(CAT_FOREIGN))).status, 404);
  assert.equal(f.state.categories.find((c) => c.id === CAT_FOREIGN).name, "ร้านอื่น");
  assert.equal(f.state.menuItems.find((m) => m.id === MENU_FOREIGN).categoryId, CAT_FOREIGN);

  // CSRF cross-origin -> 403
  assert.equal(
    (await route.PATCH(
      patchRequest(`http://localhost/api/categories/${CAT_A}`, { name: "Evil" }, { host: "localhost", origin: "https://evil.example" }),
      params(CAT_A)
    )).status,
    403
  );
  assert.equal(
    (await route.DELETE(
      deleteRequest(`http://localhost/api/categories/${CAT_A}`, { host: "localhost", origin: "https://evil.example" }),
      params(CAT_A)
    )).status,
    403
  );

  // Delete nullifies menuItems.categoryId for matching store+category only
  const delRes = await route.DELETE(deleteRequest(`http://localhost/api/categories/${CAT_A}`), params(CAT_A));
  assert.equal(delRes.status, 200);
  assert.equal(delRes.headers.get("cache-control"), "private, no-store");
  assert.deepEqual((await delRes.json()).data, { id: CAT_A });
  assert.equal(f.state.categories.some((c) => c.id === CAT_A), false);
  assert.equal(f.state.menuItems.find((m) => m.id === MENU_A).categoryId, null);
  assert.equal(f.state.menuItems.find((m) => m.id === "menu-b").categoryId, CAT_B);
  assert.equal(f.state.menuItems.find((m) => m.id === MENU_FOREIGN).categoryId, CAT_FOREIGN);
  assert.equal(JSON.parse(logs.at(-1)).event, "audit.category.deleted");

  // Non-owners rejected with 401/403 and 0 writes
  for (const role of ["anonymous", "cashier", "kitchen"]) {
    const rf = fixture(role);
    rf.state.categories.push({ id: CAT_A, storeId: "shop-a", name: "กาแฟ", sortOrder: 1 });
    const rRoute = rf.load("app/api/categories/[id]/route.ts");
    const expected = role === "anonymous" ? 401 : 403;
    assert.equal((await rRoute.PATCH(patchRequest(`http://localhost/api/categories/${CAT_A}`, { name: "X" }), params(CAT_A))).status, expected, role);
    assert.equal((await rRoute.DELETE(deleteRequest(`http://localhost/api/categories/${CAT_A}`), params(CAT_A))).status, expected, role);
    assert.equal(rf.writes.length, 0);
  }

  // Middleware skips redundant getUser() on /api/categories/[id] while enforcing CSRF + private cache-control
  let authCalls = 0;
  const mwFixture = fixture(
    "anonymous",
    {
      "@supabase/ssr": {
        createServerClient() {
          authCalls++;
          throw new Error("Should not call getUser on self-auth category route");
        },
      },
    },
    { process: { env: { NEXT_PUBLIC_SUPABASE_URL: "https://example.supabase.co", NEXT_PUBLIC_SUPABASE_ANON_KEY: "test-only" } } }
  );
  const { updateSession } = mwFixture.load("utils/supabase/middleware.ts");
  const sameOriginPatch = await updateSession(
    new NextRequest(`http://localhost/api/categories/${CAT_A}`, {
      method: "PATCH",
      headers: { host: "localhost", origin: "http://localhost" },
    })
  );
  assert.equal(sameOriginPatch.status, 200);
  assert.equal(sameOriginPatch.headers.get("cache-control"), "private, no-store");
  assert.equal(authCalls, 0);

  const crossOriginDelete = await updateSession(
    new NextRequest(`http://localhost/api/categories/${CAT_A}`, {
      method: "DELETE",
      headers: { host: "localhost", origin: "https://evil.example" },
    })
  );
  assert.equal(crossOriginDelete.status, 403);
  assert.equal(authCalls, 0);
});

test("Step 3A: lib/sound-effects.ts tracks iOS interrupted state, unlockAudio, subscriptions, and post-resume note scheduling", async () => {
  // 1) Unsupported environment (no AudioContext)
  {
    const f = fixture("kitchen", {}, { window: {} });
    const sound = f.load("lib/sound-effects.ts");
    sound.resetSharedAudioContextForTest();
    assert.equal(sound.getAudioUnlockState(), "unsupported");
    assert.equal(await sound.unlockAudio(), "unsupported");
  }

  // 2) Suspended / iOS interrupted transitions + unlockAudio + playWebAudioNotes
  let lastCtx = null;
  const recordCtx = (ctx) => { lastCtx = ctx; };
  let scheduledStarts = 0;
  class MockAudioContext {
    constructor() {
      this.state = "suspended";
      this.currentTime = 1.5;
      this.destination = {};
      this.listeners = new Map();
      this.resumeCalls = 0;
      this.failResume = false;
      recordCtx(this);
    }
    addEventListener(type, fn) {
      if (!this.listeners.has(type)) this.listeners.set(type, new Set());
      this.listeners.get(type).add(fn);
    }
    removeEventListener(type, fn) {
      this.listeners.get(type)?.delete(fn);
    }
    emitStateChange() {
      for (const fn of this.listeners.get("statechange") ?? []) fn();
    }
    async resume() {
      this.resumeCalls++;
      if (this.failResume) throw new Error("Autoplay blocked");
      this.state = "running";
      this.emitStateChange();
    }
    createOscillator() {
      return {
        type: "sine",
        frequency: { setValueAtTime() {} },
        connect() {},
        start() { scheduledStarts++; },
        stop() {},
      };
    }
    createGain() {
      return {
        gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {} },
        connect() {},
      };
    }
  }

  const f = fixture("kitchen", {}, { window: { AudioContext: MockAudioContext } });
  const sound = f.load("lib/sound-effects.ts");
  sound.resetSharedAudioContextForTest();

  assert.equal(sound.getAudioUnlockState(), "locked");

  const observed = [];
  const unsubscribe = sound.subscribeAudioUnlockState((s) => observed.push(s));

  // Unlock transitions suspended -> running
  assert.equal(await sound.unlockAudio(), "running");
  assert.equal(sound.getAudioUnlockState(), "running");
  assert.equal(observed.at(-1), "running");

  // Synchronous play when already running
  sound.playWebAudioNotes([{ freq: 880, offset: 0, duration: 0.1 }]);
  assert.equal(scheduledStarts, 1);

  // iOS Safari interruption fires statechange -> listeners immediately notified "locked"
  lastCtx.state = "interrupted";
  lastCtx.emitStateChange();
  assert.equal(sound.getAudioUnlockState(), "locked");
  assert.equal(observed.at(-1), "locked");

  // playWebAudioNotes while interrupted calls resume() and schedules notes after resume
  const resumesBefore = lastCtx.resumeCalls;
  sound.playWebAudioNotes([{ freq: 660, offset: 0, duration: 0.1 }, { freq: 880, offset: 0.1, duration: 0.1 }]);
  assert.equal(lastCtx.resumeCalls, resumesBefore + 1);
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(sound.getAudioUnlockState(), "running");
  assert.equal(scheduledStarts, 3);
  assert.equal(observed.at(-1), "running");

  // Unsubscribe + reset clears listeners and shared context
  unsubscribe();
  const countAfterUnsub = observed.length;
  lastCtx.state = "interrupted";
  lastCtx.emitStateChange();
  assert.equal(observed.length, countAfterUnsub);

  const observed2 = [];
  sound.subscribeAudioUnlockState((s) => observed2.push(s));
  sound.resetSharedAudioContextForTest();
  assert.equal(sound.getAudioUnlockState(), "locked");
  await sound.unlockAudio();
  assert.equal(observed2.length, 0, "resetSharedAudioContextForTest must clear listeners");
});

test("Step 3A: app/layout.tsx exports iOS cover viewport", () => {
  const f = fixture("anonymous", {
    "./globals.css": {},
    "@/components/ui/tooltip": { TooltipProvider: "TooltipProvider" },
    "@/components/theme-toggle": { ThemeController: "ThemeController" },
  });
  const layout = f.load("app/layout.tsx");
  assert.deepEqual(
    { ...layout.viewport },
    { width: "device-width", initialScale: 1, viewportFit: "cover" }
  );
});

test("Step 3A: GET /api/tables includes store.address & store.contactPhone and useFloor supports renew_qr", async () => {
  const f = fixture("cashier");
  f.state.stores[0].name = "ScanSip Cafe";
  f.state.stores[0].address = "123 ถ.สุขุมวิท กรุงเทพฯ";
  f.state.stores[0].contactPhone = "02-123-4567";
  f.state.tables.push({
    id: "tbl-1",
    storeId: "shop-a",
    tableNumber: 1,
    status: "occupied",
    currentSessionToken: "sess-1",
    currentQrToken: "qr-old",
    qrExpiresAt: new Date(Date.now() + 3600_000),
    sessionStartedAt: new Date(),
  });

  const tablesRoute = f.load("app/api/tables/route.ts");
  const getRes = await tablesRoute.GET(new Request("http://localhost/api/tables"));
  assert.equal(getRes.status, 200);
  const getJson = await getRes.json();
  assert.equal(getJson.store.address, "123 ถ.สุขุมวิท กรุงเทพฯ");
  assert.equal(getJson.store.contactPhone, "02-123-4567");

  // Exercise useFloor with renew_qr
  const slots = [];
  const effects = [];
  let cursor = 0;
  const react = {
    useState(initial) {
      const i = cursor++;
      if (!(i in slots)) slots[i] = typeof initial === "function" ? initial() : initial;
      return [slots[i], (v) => { slots[i] = typeof v === "function" ? v(slots[i]) : v; }];
    },
    useRef(value) { return react.useState(() => ({ current: value }))[0]; },
    useCallback(fn, deps) {
      const i = cursor++;
      const old = slots[i];
      if (!old || deps.some((d, k) => d !== old.deps[k])) slots[i] = { fn, deps };
      return slots[i].fn;
    },
    useEffect(fn, deps) {
      const i = cursor++;
      const old = slots[i];
      if (!old || deps.some((d, k) => d !== old.deps[k])) {
        old?.cleanup?.();
        slots[i] = { deps };
        effects.push(() => { slots[i].cleanup = fn(); });
      }
    },
  };
  const hf = fixture("cashier", { react }, {
    setInterval: () => 1,
    clearInterval() {},
    fetch: async (url, options) => {
      if (options?.method === "POST") {
        return tablesRoute.POST(request(JSON.parse(options.body), "http://localhost/api/tables"));
      }
      return tablesRoute.GET(new Request("http://localhost/api/tables"));
    },
  });
  const { useFloor: runFloor } = hf.load("hooks/use-floor.ts");
  const render = () => { cursor = 0; return runFloor(); };

  render();
  effects.splice(0).forEach((fn) => fn());
  await new Promise((r) => setTimeout(r, 15));
  let floor = render();
  assert.equal(floor.storeAddress, "123 ถ.สุขุมวิท กรุงเทพฯ");
  assert.equal(floor.storeContactPhone, "02-123-4567");

  const ok = await floor.performAction("renew_qr", { tableNumber: 1, expectedQrToken: "qr-old" });
  assert.equal(ok, true);
  await new Promise((r) => setTimeout(r, 10));
  floor = render();
  assert.equal(floor.activeQrTable, 1);
  assert.equal(floor.copied, false);
  assert.equal(floor.notice, "ออก QR ใหม่สำหรับโต๊ะ 1 แล้ว");
  assert.notEqual(floor.tables[0].currentQrToken, "qr-old");
  slots.forEach((s) => s?.cleanup?.());
});

test("Step 3A: customer page reloads menu on 400 checkout error so 86ed items immediately grey out", async () => {
  const slots = [];
  const effects = [];
  let cursor = 0;
  let menuFetches = 0;
  let itemAvailable = true;
  const storageMap = new Map();
  const storage = {
    getItem: (k) => storageMap.get(k) ?? null,
    setItem: (k, v) => storageMap.set(k, v),
    removeItem: (k) => storageMap.delete(k),
  };
  const react = {
    use: (v) => v,
    useState(initial) {
      const i = cursor++;
      if (!(i in slots)) slots[i] = typeof initial === "function" ? initial() : initial;
      return [slots[i], (v) => { slots[i] = typeof v === "function" ? v(slots[i]) : v; }];
    },
    useRef(value) { return react.useState(() => ({ current: value }))[0]; },
    useCallback(fn, deps) {
      const i = cursor++;
      const old = slots[i];
      if (!old || deps.some((d, k) => d !== old.deps[k])) slots[i] = { fn, deps };
      return slots[i].fn;
    },
    useEffect(fn, deps) {
      const i = cursor++;
      const old = slots[i];
      if (!old || deps.some((d, k) => d !== old.deps[k])) {
        old?.cleanup?.();
        slots[i] = { deps };
        effects.push(() => { slots[i].cleanup = fn(); });
      }
    },
    useSyncExternalStore(_s, get) { return get(); },
  };
  const ui = (names) => Object.fromEntries(names.map((n) => [n, n]));
  const f = fixture("anonymous", {
    react,
    "next/dynamic": { default: () => "CustomerChatbot" },
    "next/navigation": { useSearchParams: () => new URLSearchParams("token=round-one") },
    "@/components/customer-session-panel": ui(["CustomerSessionPanel"]),
    "@/components/customer-chatbot": ui(["CustomerChatbot"]),
    "@/components/ui/button": ui(["Button"]),
    "@/components/ui/badge": ui(["Badge"]),
    "@/components/ui/card": ui(["Card", "CardHeader", "CardContent"]),
    "@/components/ui/skeleton": ui(["Skeleton"]),
    "@/components/ui/dialog": ui(["Dialog", "DialogContent", "DialogDescription", "DialogTitle"]),
  }, {
    window: Object.assign(new EventTarget(), { localStorage: storage }),
    setInterval: () => 1,
    clearInterval() {},
    fetch: async (url) => {
      if (url.startsWith("/api/tables/validate")) return Response.json({ success: true, valid: true });
      if (url.startsWith("/api/store")) return Response.json({ success: true, data: { id: "shop-a", name: "Cafe", openingTime: "08:00", closingTime: "18:00" } });
      if (url.startsWith("/api/categories")) return Response.json({ success: true, data: [] });
      if (url.startsWith("/api/menu")) {
        menuFetches++;
        return Response.json({ success: true, data: [{ id: "coffee", name: "ลาเต้", price: "65.00", isAvailable: itemAvailable }] });
      }
      if (url === "/api/orders") {
        itemAvailable = false;
        return Response.json({ success: false, error: "เมนู ลาเต้ หมดแล้ว" }, { status: 400 });
      }
      throw new Error("Unexpected fetch: " + url);
    },
  });

  const cartLib = f.load("lib/customer-cart.ts");
  const cartKey = cartLib.cartStorageKey("cafe-a", "1", "round-one");
  cartLib.createCartStore(storage, cartKey).update(() => ({
    items: [{ lineId: "l1", menuItemId: "coffee", name: "ลาเต้", quantity: 1, note: "" }],
    customerNote: "",
  }));

  const Page = f.load("app/r/[storeSlug]/table/[tableNumber]/page.tsx").default;
  const expand = (node) => {
    if (!node || typeof node !== "object") return node;
    if (Array.isArray(node)) return node.map(expand);
    if (typeof node.type === "function" && ["CustomerCartDialog", "MenuItemDetailDialog"].includes(node.type.name)) {
      return expand(node.type(node.props));
    }
    return node.props ? { ...node, props: { ...node.props, children: expand(node.props.children) } } : node;
  };
  const nodes = (n) => (!n || typeof n !== "object" ? [] : Array.isArray(n) ? n.flatMap(nodes) : [n, ...nodes(n.props?.children)]);
  const text = (n) => (typeof n === "string" || typeof n === "number" ? String(n) : Array.isArray(n) ? n.map(text).join("") : n?.props ? text(n.props.children) : "");
  const render = () => {
    cursor = 0;
    const root = Page({ params: { storeSlug: "cafe-a", tableNumber: "1" } });
    return expand(root.type(root.props));
  };

  render();
  effects.splice(0).forEach((fn) => fn());
  await new Promise((r) => setTimeout(r, 15));
  const before = menuFetches;
  const tree = render();
  const checkoutBtn = nodes(tree).find((n) => n.type === "Button" && text(n).includes("ยืนยันส่งคำสั่งซื้อ"));
  await checkoutBtn.props.onClick();
  await new Promise((r) => setTimeout(r, 15));

  assert.equal(menuFetches, before + 1, "400 checkout must trigger reloadMenu()");
  const afterTree = render();
  assert.ok(text(afterTree).includes("สินค้าหมด"), "newly 86ed menu item should render as sold out immediately");
  slots.forEach((s) => s?.cleanup?.());
});

test("Step 3A: useOnlineStatus and useWakeLock handle browser events and cleanup cleanly", async () => {
  // 1) useOnlineStatus
  const win = new EventTarget();
  let online = true;
  let unsubOnline = null;
  let getOnlineSnapshot = null;
  let notified = 0;
  const fOnline = fixture("kitchen", {
    react: {
      useSyncExternalStore(sub, get, getServer) {
        assert.equal(getServer(), true);
        if (!unsubOnline) unsubOnline = sub(() => { notified++; });
        getOnlineSnapshot = get;
        return get();
      },
    },
  }, {
    window: win,
    navigator: { get onLine() { return online; } },
  });
  const { useOnlineStatus: runOnlineStatus } = fOnline.load("hooks/use-online-status.ts");
  assert.equal(runOnlineStatus(), true);
  online = false;
  win.dispatchEvent(new Event("offline"));
  assert.equal(notified, 1);
  assert.equal(getOnlineSnapshot(), false);
  online = true;
  win.dispatchEvent(new Event("online"));
  assert.equal(notified, 2);
  assert.equal(getOnlineSnapshot(), true);
  unsubOnline();
  online = false;
  win.dispatchEvent(new Event("offline"));
  assert.equal(notified, 2, "unsubscribed listener must not fire after cleanup");

  // 2) useWakeLock
  const doc = Object.assign(new EventTarget(), { visibilityState: "visible" });
  let requests = 0;
  let releases = 0;
  let activeSentinel = null;
  const wakeLockApi = {
    async request(type) {
      assert.equal(type, "screen");
      requests++;
      const sentinel = Object.assign(new EventTarget(), {
        released: false,
        async release() {
          if (!this.released) {
            this.released = true;
            releases++;
            this.dispatchEvent(new Event("release"));
          }
        },
      });
      activeSentinel = sentinel;
      return sentinel;
    },
  };
  const slots = [];
  const effects = [];
  let cursor = 0;
  const react = {
    useState(initial) {
      const i = cursor++;
      if (!(i in slots)) slots[i] = typeof initial === "function" ? initial() : initial;
      return [slots[i], (v) => { slots[i] = typeof v === "function" ? v(slots[i]) : v; }];
    },
    useRef(value) { return react.useState(() => ({ current: value }))[0]; },
    useSyncExternalStore(_s, get) { return get(); },
    useEffect(fn, deps) {
      const i = cursor++;
      const old = slots[i];
      if (!old || deps.some((d, k) => d !== old.deps[k])) {
        old?.cleanup?.();
        slots[i] = { deps };
        effects.push(() => { slots[i].cleanup = fn(); });
      }
    },
  };
  const fWake = fixture("kitchen", { react }, {
    navigator: { wakeLock: wakeLockApi },
    document: doc,
  });
  const { useWakeLock: runWakeLock } = fWake.load("hooks/use-wake-lock.ts");
  const runWake = (enabled) => { cursor = 0; const res = runWakeLock(enabled); effects.splice(0).forEach((fn) => fn()); return res; };

  let state = runWake(true);
  await new Promise((r) => setTimeout(r, 10));
  state = runWake(true);
  assert.deepEqual({ ...state }, { supported: true, active: true });
  assert.equal(requests, 1);

  // OS releases wake lock while hidden -> re-acquires when visible again
  await activeSentinel.release();
  state = runWake(true);
  assert.equal(state.active, false);
  doc.visibilityState = "visible";
  doc.dispatchEvent(new Event("visibilitychange"));
  await new Promise((r) => setTimeout(r, 10));
  state = runWake(true);
  assert.equal(requests, 2);
  assert.equal(state.active, true);

  // Disabling releases the active wake lock cleanly
  state = runWake(false);
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(state.active, false);
  assert.equal(releases, 2);
  slots.forEach((s) => s?.cleanup?.());
});
