import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { NextRequest } from "next/server.js";
import { fixture, request, params } from "./helpers.mjs";

const root = path.resolve(import.meta.dirname, "..");

const MENU_LATTE = "11111111-1111-4111-8111-111111111111";
const MENU_CROISSANT = "22222222-2222-4222-8222-222222222222";
const MENU_SOLDOUT = "33333333-3333-4333-8333-333333333333";
const MENU_FOREIGN = "44444444-4444-4444-8444-444444444444";
const REQ_1 = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const REQ_2 = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

function sampleOptionGroups() {
  return [
    {
      id: "grp-drink",
      name: "ประเภทเครื่องดื่ม",
      selectionMode: "single",
      required: true,
      maxSelect: 1,
      options: [
        { id: "opt-hot", name: "ร้อน", priceDeltaCents: 0, isAvailable: true },
        { id: "opt-iced", name: "เย็น", priceDeltaCents: 500, isAvailable: true },
      ],
    },
    {
      id: "grp-top",
      name: "ท็อปปิ้ง",
      selectionMode: "multiple",
      required: false,
      maxSelect: 2,
      options: [
        { id: "opt-oat", name: "เปลี่ยนนมโอ๊ต", priceDeltaCents: 2000, isAvailable: true },
      ],
    },
  ];
}

function seedShop(f) {
  f.state.menuItems.push(
    {
      id: MENU_LATTE,
      storeId: "shop-a",
      name: "ลาเต้",
      price: "65.00",
      isAvailable: true,
      optionGroups: sampleOptionGroups(),
    },
    {
      id: MENU_CROISSANT,
      storeId: "shop-a",
      name: "ครัวซองต์",
      price: "55.00",
      isAvailable: true,
      optionGroups: [],
    },
    {
      id: MENU_SOLDOUT,
      storeId: "shop-a",
      name: "มัทฉะ",
      price: "80.00",
      isAvailable: false,
      optionGroups: [],
    },
    {
      id: MENU_FOREIGN,
      storeId: "shop-b",
      name: "เมนูร้านอื่น",
      price: "10.00",
      isAvailable: true,
      optionGroups: [],
    }
  );
  f.state.tables.push(
    {
      id: "table-1",
      storeId: "shop-a",
      tableNumber: 1,
      status: "occupied",
      currentSessionToken: "round-t1",
      currentQrToken: "qr-t1",
      qrExpiresAt: new Date("2099-01-01T00:00:00Z"),
      sessionStartedAt: new Date("2026-06-15T01:00:00Z"),
    },
    {
      id: "table-2",
      storeId: "shop-a",
      tableNumber: 2,
      status: "available",
      currentSessionToken: null,
      currentQrToken: null,
      qrExpiresAt: null,
      sessionStartedAt: null,
    }
  );
}

class FixedBangkokDate extends Date {
  constructor(...args) {
    // 2026-06-15T03:00:00Z = 2026-06-15 10:00:00 Bangkok (UTC+7)
    super(...(args.length ? args : ["2026-06-15T03:00:00Z"]));
  }
  static now() {
    return Date.parse("2026-06-15T03:00:00Z");
  }
}

const nodes = (tree) =>
  !tree || typeof tree !== "object"
    ? []
    : Array.isArray(tree)
      ? tree.flatMap(nodes)
      : [tree, ...nodes(tree.props?.children)];

const text = (tree) =>
  typeof tree === "string" || typeof tree === "number"
    ? String(tree)
    : Array.isArray(tree)
      ? tree.map(text).join("")
      : tree?.props
        ? text(tree.props.children)
        : "";

const findButton = (tree, label) =>
  nodes(tree).find(
    (n) => (n.type === "Button" || n.type === "button") && text(n).trim() === label
  );

const findButtonIncluding = (tree, substr) =>
  nodes(tree).find(
    (n) => (n.type === "Button" || n.type === "button") && text(n).includes(substr)
  );

function makeUiRuntime(role, overrides = {}, globals = {}) {
  const slots = [];
  const effects = [];
  let cursor = 0;
  const react = {
    useState(initial) {
      const i = cursor++;
      if (!(i in slots)) slots[i] = typeof initial === "function" ? initial() : initial;
      return [
        slots[i],
        (next) => {
          slots[i] = typeof next === "function" ? next(slots[i]) : next;
        },
      ];
    },
    useRef(value) {
      return react.useState(() => ({ current: value }))[0];
    },
    useSyncExternalStore(_subscribe, getSnapshot) {
      return getSnapshot();
    },
    useCallback(fn, deps) {
      const i = cursor++;
      const old = slots[i];
      if (!old || deps.some((dep, n) => dep !== old.deps[n])) slots[i] = { fn, deps };
      return slots[i].fn;
    },
    useEffect(fn, deps) {
      const i = cursor++;
      const old = slots[i];
      if (!old || deps.some((dep, n) => dep !== old.deps[n])) {
        old?.cleanup?.();
        slots[i] = { deps };
        effects.push(() => {
          slots[i].cleanup = fn();
        });
      }
    },
  };

  const router = { replace() {}, push() {} };
  const ui = (names) => Object.fromEntries(names.map((name) => [name, name]));
  const f = fixture(
    role,
    {
      react,
      "next/navigation": { useRouter: () => router },
      "next/link": { default: "Link" },
      "@/hooks/use-confirmation": {
        useConfirmation: () => ({ confirm: async () => true, confirmationDialog: null }),
      },
      "@/components/service-request-board": { ServiceRequestBoard: "ServiceRequestBoard" },
      "@/components/ui/button": ui(["Button"]),
      "@/components/ui/badge": ui(["Badge"]),
      "@/components/ui/input": ui(["Input"]),
      "@/components/ui/card": ui(["Card", "CardHeader", "CardTitle", "CardContent"]),
      "@/components/ui/dialog": ui([
        "Dialog",
        "DialogContent",
        "DialogHeader",
        "DialogTitle",
        "DialogDescription",
      ]),
      "qrcode.react": { QRCodeSVG: "QRCodeSVG" },
      ...overrides,
    },
    {
      setInterval: () => 1,
      clearInterval() {},
      ...globals,
    }
  );

  return {
    f,
    render(fn) {
      cursor = 0;
      return fn();
    },
    async flushEffects() {
      effects.splice(0).forEach((fn) => fn());
      await new Promise((resolve) => setTimeout(resolve, 15));
    },
    dispose() {
      slots.forEach((slot) => slot?.cleanup?.());
    },
  };
}

function expand(node, componentNames = new Set()) {
  if (!node || typeof node !== "object") return node;
  if (Array.isArray(node)) return node.map((item) => expand(item, componentNames));
  if (typeof node.type === "function" && componentNames.has(node.type.name)) {
    return expand(node.type(node.props), componentNames);
  }
  return node.props
    ? { ...node, props: { ...node.props, children: expand(node.props.children, componentNames) } }
    : node;
}

// --- 1. POST /api/staff/orders (Takeaway) ---

test("Step 4B: POST /api/staff/orders creates sequential Bangkok daily queues, supports modifiers, instant cash/transfer, duplicate transferRef 409, and idempotency", async () => {
  const f = fixture("cashier", {}, { Date: FixedBangkokDate });
  seedShop(f);
  // Seed a takeaway order from yesterday (2026-06-14 23:59:59 Bangkok = 2026-06-14T16:59:59Z) — must NOT count toward today's T01!
  f.state.orders.push({
    id: "old-tw",
    storeId: "shop-a",
    tableId: null,
    tableNumber: null,
    channel: "takeaway",
    queueLabel: "T09",
    sessionToken: "tw_yesterday",
    orderNumber: "#OLDTW",
    status: "completed",
    paymentStatus: "paid",
    servingRequired: true,
    deliveredAt: new Date("2026-06-14T16:59:59Z"),
    totalAmount: "55.00",
    createdAt: new Date("2026-06-14T16:59:59Z"),
  });

  const route = f.load("app/api/staff/orders/route.ts");

  // 1) Takeaway T01 with 4A modifiers + instant cash payment (65 + 5 + 20 = 90 × 2 = 180; cash 200 -> change 20)
  const cashPayload = {
    requestId: REQ_1,
    channel: "takeaway",
    customerNote: "แยกถุง",
    items: [
      {
        menuItemId: MENU_LATTE,
        quantity: 2,
        unitPrice: "0.01", // ignored server-side
        selectedOptionIds: ["opt-oat", "opt-iced"],
      },
    ],
    payNow: { method: "cash", receivedCents: 20000 },
  };

  const res1 = await route.POST(request(cashPayload, "http://localhost/api/staff/orders"));
  assert.equal(res1.status, 201);
  const body1 = (await res1.json()).data;
  assert.equal(body1.channel, "takeaway");
  assert.equal(body1.queueLabel, "T01");
  assert.equal(body1.tableNumber, null);
  assert.equal(body1.status, "pending");
  assert.equal(body1.paymentStatus, "paid");
  assert.equal(body1.totalAmount, "180.00");
  assert.match(body1.billNumber, /^T01-[A-F0-9]{8}$/);
  assert.equal(body1.items[0].unitPrice, "90.00");
  assert.equal(body1.items[0].selectedOptions.length, 2);
  assert.equal(body1.payment.method, "cash");
  assert.equal(body1.payment.amountCents, 18000);
  assert.equal(body1.payment.receivedCents, 20000);
  assert.equal(body1.payment.changeCents, 2000);
  assert.equal("sessionToken" in body1, false);
  assert.equal("requestKey" in body1, false);
  assert.equal("requestHash" in body1, false);
  assert.equal(f.state.billPayments.length, 1);
  assert.equal(f.state.orders[1].paymentId, body1.payment.id);
  assert.ok(f.writes.some(([kind, key]) => kind === "account-lock" && String(key).includes("scansip:takeaway-queue:shop-a:2026-06-15")));

  // 2) Idempotent replay with reordered selectedOptionIds returns same T01 without creating a second order
  const replayRes = await route.POST(
    request(
      {
        ...cashPayload,
        items: [{ ...cashPayload.items[0], selectedOptionIds: ["opt-iced", "opt-oat"] }],
      },
      "http://localhost/api/staff/orders"
    )
  );
  assert.equal(replayRes.status, 201);
  const replayData = (await replayRes.json()).data;
  assert.equal(replayData.id, body1.id);
  assert.equal(replayData.queueLabel, "T01");
  assert.equal(replayData.payment.id, body1.payment.id);
  assert.equal(f.state.orders.length, 2);
  assert.equal(f.state.billPayments.length, 1);

  // 3) Same requestId with mismatched payload -> 409 Conflict
  const conflictRes = await route.POST(
    request({ ...cashPayload, customerNote: "เปลี่ยนใจ" }, "http://localhost/api/staff/orders")
  );
  assert.equal(conflictRes.status, 409);

  // 4) Takeaway T02 with instant transfer + normalized transferRef
  const transferRes = await route.POST(
    request(
      {
        requestId: REQ_2,
        channel: "takeaway",
        items: [{ menuItemId: MENU_CROISSANT, quantity: 1 }],
        payNow: { method: "transfer", transferRef: "  slip-001/ab  " },
      },
      "http://localhost/api/staff/orders"
    )
  );
  assert.equal(transferRes.status, 201);
  const body2 = (await transferRes.json()).data;
  assert.equal(body2.queueLabel, "T02");
  assert.equal(body2.paymentStatus, "paid");
  assert.equal(body2.payment.method, "transfer");
  assert.equal(body2.payment.receivedCents, 5500);
  assert.equal(body2.payment.changeCents, 0);
  assert.equal(body2.payment.transferRef, "SLIP-001/AB");

  // Replaying REQ_2 with same transferRef still succeeds idempotently!
  const replayTransfer = await route.POST(
    request(
      {
        requestId: REQ_2,
        channel: "takeaway",
        items: [{ menuItemId: MENU_CROISSANT, quantity: 1 }],
        payNow: { method: "transfer", transferRef: "SLIP-001/AB" },
      },
      "http://localhost/api/staff/orders"
    )
  );
  assert.equal(replayTransfer.status, 201);
  assert.equal((await replayTransfer.json()).data.id, body2.id);

  // 5) New takeaway order reusing duplicate transferRef -> 409 Conflict without creating order
  const ordersBeforeDup = f.state.orders.length;
  const dupRefRes = await route.POST(
    request(
      {
        channel: "takeaway",
        items: [{ menuItemId: MENU_CROISSANT, quantity: 1 }],
        payNow: { method: "transfer", transferRef: "slip-001/ab" },
      },
      "http://localhost/api/staff/orders"
    )
  );
  assert.equal(dupRefRes.status, 409);
  assert.match((await dupRefRes.json()).error, /เลขอ้างอิงการโอนนี้ถูกใช้ปิดบิลอื่นในร้านแล้ว/);
  assert.equal(f.state.orders.length, ordersBeforeDup);

  // 5b) Race-condition Postgres 23505 on bill_payments insert also maps to 409
  const origTx = f.db.transaction;
  f.db.transaction = async () => {
    const err = new Error("duplicate key value violates unique constraint");
    err.code = "23505";
    throw err;
  };
  const pg23505Res = await route.POST(
    request(
      {
        channel: "takeaway",
        items: [{ menuItemId: MENU_CROISSANT, quantity: 1 }],
        payNow: { method: "transfer", transferRef: "RACE-REF-1" },
      },
      "http://localhost/api/staff/orders"
    )
  );
  f.db.transaction = origTx;
  assert.equal(pg23505Res.status, 409);
  assert.match((await pg23505Res.json()).error, /เลขอ้างอิงการโอนนี้ถูกใช้ปิดบิลอื่นในร้านแล้ว/);

  // 6) Unpaid takeaway T03 (no payNow)
  const unpaidRes = await route.POST(
    request(
      {
        items: [{ menuItemId: MENU_CROISSANT, quantity: 2 }],
      },
      "http://localhost/api/staff/orders"
    )
  );
  assert.equal(unpaidRes.status, 201);
  const body3 = (await unpaidRes.json()).data;
  assert.equal(body3.channel, "takeaway");
  assert.equal(body3.queueLabel, "T03");
  assert.equal(body3.paymentStatus, "unpaid");
  assert.equal(body3.payment, null);
  assert.equal(body3.totalAmount, "110.00");

  // 7) Validation errors -> 400
  for (const badBody of [
    { channel: "delivery", items: [{ menuItemId: MENU_CROISSANT, quantity: 1 }] },
    { requestId: "not-a-uuid", items: [{ menuItemId: MENU_CROISSANT, quantity: 1 }] },
    { items: [{ menuItemId: MENU_SOLDOUT, quantity: 1 }] },
    { items: [{ menuItemId: MENU_FOREIGN, quantity: 1 }] },
    { items: [{ menuItemId: MENU_CROISSANT, quantity: 1 }], payNow: { method: "cash", receivedCents: 100 } },
    { items: [{ menuItemId: MENU_CROISSANT, quantity: 1 }], payNow: { method: "cash", receivedCents: 5500, transferRef: "REF" } },
    { items: [{ menuItemId: MENU_CROISSANT, quantity: 1 }], payNow: { method: "transfer", transferRef: "bad ref!" } },
  ]) {
    const res = await route.POST(request(badBody, "http://localhost/api/staff/orders"));
    assert.equal(res.status, 400, `expected 400 for ${JSON.stringify(badBody)}`);
  }
});

test("Step 4B: POST /api/staff/orders enforces RBAC, CSRF, store governance, and middleware self-auth bypass", async () => {
  for (const role of ["anonymous", "kitchen"]) {
    const f = fixture(role);
    seedShop(f);
    const res = await f.load("app/api/staff/orders/route.ts").POST(
      request({ items: [{ menuItemId: MENU_CROISSANT, quantity: 1 }] }, "http://localhost/api/staff/orders")
    );
    assert.equal(res.status, role === "anonymous" ? 401 : 403);
    assert.equal(f.writes.length, 0);
  }

  // CSRF cross-origin rejected 403
  const fCsrf = fixture("owner");
  seedShop(fCsrf);
  const csrfRes = await fCsrf.load("app/api/staff/orders/route.ts").POST(
    new Request("http://localhost/api/staff/orders", {
      method: "POST",
      headers: { "Content-Type": "application/json", host: "localhost", origin: "https://evil.example" },
      body: JSON.stringify({ items: [{ menuItemId: MENU_CROISSANT, quantity: 1 }] }),
    })
  );
  assert.equal(csrfRes.status, 403);

  // Pending review & suspended stores blocked 403
  for (const storeStatus of ["pending_review", "suspended"]) {
    const fGov = fixture("owner");
    seedShop(fGov);
    fGov.state.stores[0].status = storeStatus;
    const govRes = await fGov.load("app/api/staff/orders/route.ts").POST(
      request({ items: [{ menuItemId: MENU_CROISSANT, quantity: 1 }] }, "http://localhost/api/staff/orders")
    );
    assert.equal(govRes.status, 403, `${storeStatus} must block counter orders`);
    assert.equal(fGov.writes.length, 0);
  }

  // Middleware skips duplicate getUser on /api/staff/orders while enforcing CSRF & private no-store
  let getUserCalls = 0;
  const fMw = fixture(
    "owner",
    {
      "@supabase/ssr": {
        createServerClient: () => ({
          auth: { getUser: async () => { getUserCalls++; return { data: { user: fMw.context.user }, error: null }; } },
        }),
      },
    },
    { process: { env: { NEXT_PUBLIC_SUPABASE_URL: "https://example.supabase.co", NEXT_PUBLIC_SUPABASE_ANON_KEY: "anon" } } }
  );
  const { updateSession } = fMw.load("utils/supabase/middleware.ts");
  const okMw = await updateSession(new NextRequest("http://localhost/api/staff/orders", { method: "POST" }));
  assert.equal(okMw.status, 200);
  assert.equal(okMw.headers.get("cache-control"), "private, no-store");
  assert.equal(getUserCalls, 0);

  const badMw = await updateSession(
    new NextRequest("http://localhost/api/staff/orders", {
      method: "POST",
      headers: { host: "localhost", origin: "https://evil.example" },
    })
  );
  assert.equal(badMw.status, 403);
});

// --- 2. POST /api/staff/orders (Dine-in) ---

test("Step 4B: POST /api/staff/orders dine_in supports occupied table, autoOpenTable, rejects payNow 400 and autoOpenTable=false 409", async () => {
  const f = fixture("owner");
  seedShop(f);
  const route = f.load("app/api/staff/orders/route.ts");

  // payNow rejected on dine_in -> 400
  const payNowDineIn = await route.POST(
    request(
      {
        channel: "dine_in",
        tableNumber: 1,
        items: [{ menuItemId: MENU_CROISSANT, quantity: 1 }],
        payNow: { method: "cash", receivedCents: 5500 },
      },
      "http://localhost/api/staff/orders"
    )
  );
  assert.equal(payNowDineIn.status, 400);

  // autoOpenTable: false on available table 2 -> 409
  const blockedRes = await route.POST(
    request(
      {
        channel: "dine_in",
        tableNumber: 2,
        autoOpenTable: false,
        items: [{ menuItemId: MENU_CROISSANT, quantity: 1 }],
      },
      "http://localhost/api/staff/orders"
    )
  );
  assert.equal(blockedRes.status, 409);
  assert.equal(f.state.tables[1].status, "available");

  // Occupied table 1 joins round-t1
  const occupiedRes = await route.POST(
    request(
      {
        channel: "dine_in",
        tableNumber: 1,
        items: [{ menuItemId: MENU_CROISSANT, quantity: 2 }],
      },
      "http://localhost/api/staff/orders"
    )
  );
  assert.equal(occupiedRes.status, 201);
  const ord1 = (await occupiedRes.json()).data;
  assert.equal(ord1.channel, "dine_in");
  assert.equal(ord1.queueLabel, null);
  assert.equal(ord1.tableNumber, 1);
  assert.match(ord1.billNumber, /^B01-/);
  assert.equal(f.state.orders[0].sessionToken, "round-t1");

  // Available table 2 with default autoOpenTable=true opens table and creates order
  const autoOpenRes = await route.POST(
    request(
      {
        channel: "dine_in",
        tableNumber: 2,
        items: [{ menuItemId: MENU_LATTE, quantity: 1, selectedOptionIds: ["opt-hot"] }],
      },
      "http://localhost/api/staff/orders"
    )
  );
  assert.equal(autoOpenRes.status, 201);
  const ord2 = (await autoOpenRes.json()).data;
  assert.equal(ord2.tableNumber, 2);
  assert.equal(ord2.totalAmount, "65.00");
  assert.equal(f.state.tables[1].status, "occupied");
  assert.ok(f.state.tables[1].currentSessionToken?.startsWith("tk_"));
  assert.ok(f.state.tables[1].currentQrToken?.startsWith("qr_"));
  assert.ok(f.state.tables[1].qrExpiresAt instanceof Date);
});

// --- 3. Takeaway Bills, Payment Fix (tableNumber === null), Kitchen Feed & Reports ---

test("Step 4B: Takeaway bills appear in scope=active, settle via /api/bills/[id]/payment (isNull fix), move to history, and flow cleanly to kitchen + reports/CSV/XLSX", async () => {
  const f = fixture("owner", {}, { Date: FixedBangkokDate });
  seedShop(f);
  const staffOrders = f.load("app/api/staff/orders/route.ts");
  const billsRoute = f.load("app/api/bills/route.ts");
  const payRoute = f.load("app/api/bills/[id]/payment/route.ts");
  const orderPatch = f.load("app/api/orders/[id]/route.ts");

  // Create unpaid takeaway T01
  const created = (
    await (
      await staffOrders.POST(
        request(
          {
            channel: "takeaway",
            items: [{ menuItemId: MENU_LATTE, quantity: 1, selectedOptionIds: ["opt-iced"] }],
          },
          "http://localhost/api/staff/orders"
        )
      )
    ).json()
  ).data;
  // Mock insert assigns sequential string IDs ("new-1"); assign a real UUID like Postgres gen_random_uuid()
  // so POST /api/bills/[id]/payment UUID_RE validation exercises the exact production path.
  const twOrderUuid = "55555555-5555-4555-8555-555555555555";
  f.state.orders[0].id = twOrderUuid;
  f.state.orderItems[0].orderId = twOrderUuid;
  created.id = twOrderUuid;

  // Appears in GET /api/bills?view=current&scope=active even when all dining tables are closed
  f.state.tables.forEach((t) => {
    t.status = "available";
    t.currentSessionToken = null;
  });
  const activeRes1 = await billsRoute.GET(new Request("http://localhost/api/bills?view=current&scope=active"));
  assert.equal(activeRes1.status, 200);
  const activeJson1 = await activeRes1.json();
  assert.equal(activeJson1.data.length, 1);
  const twBill = activeJson1.data[0];
  assert.equal(twBill.channel, "takeaway");
  assert.equal(twBill.queueLabel, "T01");
  assert.equal(twBill.tableNumber, null);
  assert.equal(twBill.current, true);
  assert.equal(twBill.unpaidCents, 7000);
  assert.match(twBill.number, /^T01-/);

  // Kitchen feed exposes channel + queueLabel without exposing money
  const kf = fixture("kitchen");
  kf.state.orders = structuredClone(f.state.orders);
  kf.state.orderItems = structuredClone(f.state.orderItems);
  const kitchenJson = await (await kf.load("app/api/orders/route.ts").GET(new Request("http://localhost/api/orders"))).json();
  assert.equal(kitchenJson.data[0].channel, "takeaway");
  assert.equal(kitchenJson.data[0].queueLabel, "T01");
  assert.equal(kitchenJson.data[0].tableNumber, null);
  assert.equal("totalAmount" in kitchenJson.data[0], false);
  assert.equal("paymentStatus" in kitchenJson.data[0], false);

  // Kitchen finishes + frontdesk delivers -> still unpaid, so stays in active!
  assert.equal(
    (await orderPatch.PATCH(request({ finishAll: true }, "http://localhost/api/orders/" + created.id), params(created.id))).status,
    200
  );
  assert.equal(
    (await orderPatch.PATCH(request({ delivered: true }, "http://localhost/api/orders/" + created.id), params(created.id))).status,
    200
  );
  assert.equal(f.state.orders[0].status, "served");
  assert.ok(f.state.orders[0].deliveredAt);

  const stillActive = await (await billsRoute.GET(new Request("http://localhost/api/bills?view=current&scope=active"))).json();
  assert.equal(stillActive.data.length, 1);

  // Settle unpaid takeaway bill via POST /api/bills/[id]/payment (tableNumber === null!)
  const payRes = await payRoute.POST(
    request(
      {
        anchorOrderId: twBill.anchorOrderId,
        expectedOrderIds: twBill.unpaidOrderIds,
        expectedTotalCents: twBill.unpaidCents,
        method: "cash",
        receivedCents: 10000,
      },
      `http://localhost/api/bills/${twBill.id}/payment`
    ),
    params(twBill.id)
  );
  assert.equal(payRes.status, 200);
  const payData = (await payRes.json()).data;
  assert.equal(payData.paidCents, 7000);
  assert.equal(payData.changeCents, 3000);
  assert.equal(f.state.orders[0].paymentStatus, "paid");
  assert.equal(f.state.orders[0].status, "completed");

  // Now settled & delivered -> leaves current active and appears in history!
  const afterActive = await (await billsRoute.GET(new Request("http://localhost/api/bills?view=current&scope=active"))).json();
  assert.equal(afterActive.data.length, 0);
  const historyJson = await (await billsRoute.GET(new Request("http://localhost/api/bills?view=history"))).json();
  assert.equal(historyJson.data.length, 1);
  assert.equal(historyJson.data[0].channel, "takeaway");
  assert.equal(historyJson.data[0].queueLabel, "T01");
  assert.equal(historyJson.data[0].current, false);

  // Paid-at-counter takeaway T02 stays in scope=active until kitchen finishes AND frontdesk delivers
  const paidTw = (
    await (
      await staffOrders.POST(
        request(
          {
            channel: "takeaway",
            items: [{ menuItemId: MENU_CROISSANT, quantity: 1 }],
            payNow: { method: "cash", receivedCents: 6000 },
          },
          "http://localhost/api/staff/orders"
        )
      )
    ).json()
  ).data;
  assert.equal(paidTw.queueLabel, "T02");
  assert.equal(paidTw.paymentStatus, "paid");
  const activePaid = await (await billsRoute.GET(new Request("http://localhost/api/bills?view=current&scope=active"))).json();
  assert.equal(activePaid.data.length, 1);
  assert.equal(activePaid.data[0].queueLabel, "T02");
  assert.equal(activePaid.data[0].unpaidCents, 0);
  // Kitchen finishes + frontdesk delivers -> marks completed and leaves scope=active
  assert.equal(
    (await orderPatch.PATCH(request({ finishAll: true }, "http://localhost/api/orders/" + paidTw.id), params(paidTw.id))).status,
    200
  );
  assert.equal(
    (await orderPatch.PATCH(request({ delivered: true }, "http://localhost/api/orders/" + paidTw.id), params(paidTw.id))).status,
    200
  );
  const completedPaidOrder = f.state.orders.find((o) => o.id === paidTw.id);
  assert.equal(completedPaidOrder.status, "completed");
  const afterPaidDelivered = await (await billsRoute.GET(new Request("http://localhost/api/bills?view=current&scope=active"))).json();
  assert.equal(afterPaidDelivered.data.length, 0);

  // Reports (?includeOrders=1), CSV, and XLSX format takeaway as "กลับบ้าน (T01)" while keeping dine-in tableNumber integer
  f.state.orders.push({
    id: "dine-in-ord",
    storeId: "shop-a",
    tableNumber: 5,
    channel: "dine_in",
    queueLabel: null,
    orderNumber: "#D5",
    status: "completed",
    paymentStatus: "paid",
    totalAmount: "55.00",
    createdAt: new Date("2026-06-15T03:00:00Z"),
  });
  f.state.orderItems.push({
    id: "dine-item",
    orderId: "dine-in-ord",
    menuItemId: MENU_CROISSANT,
    menuName: "ครัวซองต์",
    quantity: 1,
    unitPrice: "55.00",
    status: "ready",
  });

  const repRes = await f.load("app/api/reports/route.ts").GET(
    new Request("http://localhost/api/reports?range=today&includeOrders=1")
  );
  assert.equal(repRes.status, 200);
  const repData = (await repRes.json()).data;
  const twDetail = repData.orderDetails.find((o) => o.channel === "takeaway");
  const dineDetail = repData.orderDetails.find((o) => o.channel === "dine_in");
  assert.equal(twDetail.queueLabel, "T01");
  assert.equal(dineDetail.tableNumber, 5);

  const { ordersDetailCsv } = f.load("lib/report-export.ts");
  const csv = ordersDetailCsv(repData);
  assert.ok(csv.includes('"กลับบ้าน (T01)"'));
  assert.ok(csv.includes('"#D5","5"'));

  const { buildSalesReportXlsx } = f.load("lib/xlsx-export.ts");
  const xlsxText = new TextDecoder("utf-8").decode(buildSalesReportXlsx(repData));
  assert.ok(xlsxText.includes("กลับบ้าน (T01)"));
});

// --- 4. UI Tests: CounterPosDialog, FrontdeskBoard, OrderBoard, BillBoard, PrintSheetDialog ---

test("Step 4B UI: CounterPosDialog picks items + modifiers, computes quick tender & change, submits to /api/staff/orders, and supports dine_in", async () => {
  const calls = [];
  const createdResults = [];
  const rt = makeUiRuntime(
    "cashier",
    {},
    {
      fetch: async (url, options = {}) => {
        const body = options.body ? JSON.parse(options.body) : undefined;
        calls.push({ url, method: options.method || "GET", body });
        if (url === "/api/menu") {
          return Response.json({
            success: true,
            data: [
              { id: MENU_LATTE, name: "ลาเต้", price: "65.00", isAvailable: true, categoryId: "cat-1", category: { id: "cat-1", name: "กาแฟ", sortOrder: 0 }, optionGroups: sampleOptionGroups() },
              { id: MENU_CROISSANT, name: "ครัวซองต์", price: "55.00", isAvailable: true, categoryId: "cat-2", category: { id: "cat-2", name: "เบเกอรี่", sortOrder: 1 }, optionGroups: [] },
              { id: MENU_SOLDOUT, name: "มัทฉะ", price: "80.00", isAvailable: false, categoryId: "cat-1", category: { id: "cat-1", name: "กาแฟ", sortOrder: 0 }, optionGroups: [] },
            ],
          });
        }
        if (url === "/api/categories") {
          return Response.json({
            success: true,
            data: [
              { id: "cat-1", name: "กาแฟ", sortOrder: 0 },
              { id: "cat-2", name: "เบเกอรี่", sortOrder: 1 },
            ],
          });
        }
        if (url === "/api/staff/orders") {
          return Response.json(
            {
              success: true,
              data: {
                id: "ord-new",
                billId: "bill-new",
                billNumber: body.channel === "takeaway" ? "T01-ABCDEF12" : "B02-ABCDEF1234",
                channel: body.channel,
                queueLabel: body.channel === "takeaway" ? "T01" : null,
                tableNumber: body.channel === "dine_in" ? body.tableNumber : null,
                totalAmount: "90.00",
              },
            },
            { status: 201 }
          );
        }
        throw new Error("Unexpected fetch: " + url);
      },
    }
  );

  try {
    const { CounterPosDialog } = rt.f.load("components/counter-pos-dialog.tsx");
    const tables = [
      { id: "t1", tableNumber: 1, status: "occupied", currentSessionToken: "s1", sessionStartedAt: null },
      { id: "t2", tableNumber: 2, status: "available", currentSessionToken: null, sessionStartedAt: null },
    ];
    let open = true;
    const render = () =>
      expand(
        rt.render(() =>
          CounterPosDialog({
            open,
            onOpenChange: (next) => {
              open = next;
            },
            tables,
            initialChannel: "takeaway",
            onOrderCreated: (res) => createdResults.push(res),
          })
        ),
        new Set(["MenuItemDetailDialog"])
      );

    render();
    await rt.flushEffects();
    let tree = render();

    // Unavailable item is disabled and labelled "หมด"
    const soldOutBtn = findButtonIncluding(tree, "มัทฉะ");
    assert.equal(soldOutBtn.props.disabled, true);
    assert.match(text(soldOutBtn), /หมด/);

    // Click item with modifiers ("ลาเต้") -> opens MenuItemDetailDialog
    findButtonIncluding(tree, "ลาเต้").props.onClick();
    tree = render();
    assert.match(text(tree), /ประเภทเครื่องดื่ม/);
    findButtonIncluding(tree, "เย็น").props.onClick();
    tree = render();
    findButtonIncluding(tree, "เปลี่ยนนมโอ๊ต").props.onClick();
    tree = render();
    findButtonIncluding(tree, "เพิ่มลงตะกร้า").props.onClick();
    tree = render();

    // Cart shows ฿90.00 and modifier summary
    assert.match(text(tree), /เย็น \(\+฿5\), เปลี่ยนนมโอ๊ต \(\+฿20\)/);
    assert.match(text(tree), /฿90\.00/);

    // Quick tender ฿100 -> shows change ฿10.00
    findButton(tree, "฿100").props.onClick();
    tree = render();
    assert.match(text(tree), /เงินทอน ฿10\.00/);

    // Submit takeaway pay-now order
    findButtonIncluding(tree, "รับเงินและส่งครัว").props.onClick();
    await new Promise((r) => setTimeout(r, 15));
    const postCall = calls.find((c) => c.url === "/api/staff/orders");
    assert.ok(postCall);
    assert.equal(postCall.body.channel, "takeaway");
    assert.match(postCall.body.requestId, /^[0-9a-f-]{36}$/i);
    assert.deepEqual(postCall.body.items[0].selectedOptionIds, ["opt-iced", "opt-oat"]);
    assert.deepEqual(postCall.body.payNow, { method: "cash", receivedCents: 10000 });
    assert.equal(createdResults.length, 1);
    assert.equal(createdResults[0].queueLabel, "T01");
    assert.equal(createdResults[0].paidNow, true);
    assert.equal(open, false);

    // Reopen and switch to dine_in table 2
    open = true;
    render();
    await rt.flushEffects();
    tree = render();
    findButton(tree, "สั่งให้โต๊ะ (Dine-in)").props.onClick();
    tree = render();
    const select = nodes(tree).find((n) => n.type === "select" && n.props["aria-label"] === "เลือกโต๊ะ");
    assert.ok(select);
    select.props.onChange({ target: { value: "2" } });
    tree = render();
    findButtonIncluding(tree, "ครัวซองต์").props.onClick();
    tree = render();
    findButtonIncluding(tree, "ส่งออเดอร์ให้โต๊ะ 2").props.onClick();
    await new Promise((r) => setTimeout(r, 15));
    const dineCall = calls.filter((c) => c.url === "/api/staff/orders").at(-1);
    assert.equal(dineCall.body.channel, "dine_in");
    assert.equal(dineCall.body.tableNumber, 2);
    assert.equal(dineCall.body.autoOpenTable, true);
    assert.equal("payNow" in dineCall.body, false);
  } finally {
    rt.dispose();
  }
});

test("Step 4B UI: FrontdeskBoard shows Counter POS trigger, Takeaway Queue section with deliver/pay/cancel/print, and dine-in add-order button", async () => {
  const calls = [];
  const at = "2026-06-15T03:00:00Z";
  const takeawayBill = {
    id: "bill-tw-1",
    number: "T01-AABBCCDD",
    tableNumber: null,
    channel: "takeaway",
    queueLabel: "T01",
    current: true,
    openedAt: null,
    firstOrderedAt: at,
    lastOrderedAt: at,
    totalCents: 7000,
    paidCents: 0,
    unpaidCents: 7000,
    refundedCents: 0,
    unfinishedCount: 0,
    unservedCount: 1,
    unpaidOrderIds: ["ord-tw-1"],
    anchorOrderId: "ord-tw-1",
    orders: [
      {
        id: "ord-tw-1",
        orderNumber: "#TW1",
        channel: "takeaway",
        queueLabel: "T01",
        status: "served",
        paymentStatus: "unpaid",
        totalAmount: "70.00",
        customerNote: "ใส่หลอด",
        createdAt: at,
        servingRequired: true,
        deliveredAt: null,
        cancelledBy: null,
        cancelledByLabel: null,
        cancelledAt: null,
        cancellationReason: null,
        items: [
          {
            id: "i-tw-1",
            menuName: "ลาเต้",
            quantity: 1,
            unitPrice: "70.00",
            specialInstruction: null,
            selectedOptions: [{ groupId: "g1", groupName: "ประเภท", optionId: "o1", optionName: "เย็น", priceDeltaCents: 500 }],
            status: "ready",
          },
        ],
      },
    ],
    payments: [],
  };

  const rt = makeUiRuntime(
    "cashier",
    {
      "@/components/counter-pos-dialog": { CounterPosDialog: "CounterPosDialog" },
      "@/components/menu-availability-drawer": { MenuAvailabilityDrawer: "MenuAvailabilityDrawer" },
      "@/components/print-sheet": { PrintSheetDialog: "PrintSheetDialog" },
    },
    {
      fetch: async (url, options = {}) => {
        const body = options.body ? JSON.parse(options.body) : undefined;
        calls.push({ url, method: options.method || "GET", body });
        if (url === "/api/tables") {
          return Response.json({
            success: true,
            data: [{ id: "t1", tableNumber: 1, status: "occupied", currentSessionToken: "s1", sessionStartedAt: at }],
            store: { slug: "cafe-a", name: "Cafe A" },
            canManageTables: false,
          });
        }
        if (url.startsWith("/api/bills?")) {
          return Response.json({
            success: true,
            data: [takeawayBill],
            store: { name: "Cafe A", address: null, contactPhone: null },
            currentCount: 1,
            historyCount: 0,
            pageCount: 1,
            page: 1,
          });
        }
        if (url === "/api/service-requests") return Response.json({ success: true, data: [] });
        return Response.json({ success: true });
      },
    }
  );

  try {
    const { FrontdeskBoard } = rt.f.load("components/frontdesk-board.tsx");
    const render = () => rt.render(() => FrontdeskBoard());

    render();
    await rt.flushEffects();
    render();
    await rt.flushEffects();
    let tree = render();

    // Header Counter POS button & Table panel "สั่งเพิ่มให้โต๊ะ 1" button
    const posBtn = findButton(tree, "รับออเดอร์หน้าร้าน / กลับบ้าน");
    assert.ok(posBtn);
    assert.match(posBtn.props.className, /min-h-11/);
    posBtn.props.onClick();
    tree = render();
    const posDialog = nodes(tree).find((n) => n.type === "CounterPosDialog");
    assert.equal(posDialog.props.open, true);
    assert.equal(posDialog.props.initialChannel, "takeaway");

    const addToTableBtn = findButton(tree, "สั่งเพิ่มให้โต๊ะ 1");
    assert.ok(addToTableBtn);
    addToTableBtn.props.onClick();
    tree = render();
    assert.equal(nodes(tree).find((n) => n.type === "CounterPosDialog").props.initialChannel, "dine_in");
    assert.equal(nodes(tree).find((n) => n.type === "CounterPosDialog").props.initialTableNumber, 1);

    // Takeaway Queue section renders queue T01, modifier summary, and actions
    const queueCard = nodes(tree).find((n) => n.props?.["data-takeaway-queue"] === "T01");
    assert.ok(queueCard, "Takeaway Queue card for T01 must render");
    assert.match(text(queueCard), /คิว T01/);
    assert.match(text(queueCard), /พร้อมส่งมอบ/);
    assert.match(text(queueCard), /ยังไม่รับเงิน/);
    assert.match(text(queueCard), /เย็น \(\+฿5\)/);
    assert.match(text(queueCard), /฿70\.00/);

    // Deliver button calls PATCH /api/orders/ord-tw-1 { delivered: true }
    await findButton(queueCard, "ส่งมอบแล้ว").props.onClick();
    assert.deepEqual(
      calls.find((c) => c.method === "PATCH"),
      { url: "/api/orders/ord-tw-1", method: "PATCH", body: { delivered: true } }
    );

    // Pay button opens payment dialog showing สั่งกลับบ้าน · คิว T01
    findButton(queueCard, "รับเงิน ฿70.00").props.onClick();
    tree = render();
    assert.match(text(tree), /สั่งกลับบ้าน · คิว T01 · T01-AABBCCDD/);

    // Print receipt button opens PrintSheetDialog with takeaway bill
    findButton(queueCard, "พิมพ์ใบเสร็จ").props.onClick();
    tree = render();
    const printDialog = nodes(tree).find((n) => n.type === "PrintSheetDialog");
    assert.equal(printDialog.props.job.kind, "receipt");
    assert.equal(printDialog.props.job.bill.queueLabel, "T01");

    // Cancel button opens cancel dialog
    findButton(queueCard, "ยกเลิก").props.onClick();
    tree = render();
    assert.match(text(tree), /ยกเลิกออเดอร์ #TW1/);

    // CounterPosDialog onOrderCreated refreshes bills & tables and displays success notice with quick print receipt
    const beforeBillsCalls = calls.filter((c) => c.url.startsWith("/api/bills?")).length;
    const beforeTablesCalls = calls.filter((c) => c.url === "/api/tables").length;
    nodes(tree).find((n) => n.type === "CounterPosDialog").props.onOrderCreated({
      orderId: "ord-tw-1",
      billId: "bill-tw-1",
      billNumber: "T01-AABBCCDD",
      channel: "takeaway",
      queueLabel: "T01",
      tableNumber: null,
      paidNow: true,
      totalAmount: "70.00",
    });
    await new Promise((r) => setTimeout(r, 15));
    tree = render();
    assert.ok(calls.filter((c) => c.url.startsWith("/api/bills?")).length > beforeBillsCalls);
    assert.ok(calls.filter((c) => c.url === "/api/tables").length > beforeTablesCalls);
    assert.match(text(tree), /สร้างออเดอร์กลับบ้าน คิว T01 \(T01-AABBCCDD\) แล้ว · รับเงินแล้ว/);
  } finally {
    rt.dispose();
  }
});

test("Step 4B UI: OrderBoard, BillBoard, and PrintSheetDialog render takeaway queue labels cleanly", async () => {
  const at = "2026-06-15T03:00:00Z";
  // 1) Kitchen OrderBoard
  const rtKitchen = makeUiRuntime(
    "kitchen",
    {
      "@/components/bill-board": { BillBoard: "BillBoard" },
      "@/components/menu-availability-drawer": { MenuAvailabilityDrawer: "MenuAvailabilityDrawer" },
      "@/components/print-sheet": { PrintSheetDialog: "PrintSheetDialog" },
    },
    {
      fetch: async () =>
        Response.json({
          success: true,
          store: { name: "Test Cafe" },
          data: [
            {
              id: "ord-tw-k1",
              orderNumber: "#TWK1",
              billNumber: "T01-12345678",
              tableNumber: null,
              channel: "takeaway",
              queueLabel: "T01",
              status: "pending",
              deliveredAt: null,
              createdAt: at,
              customerNote: "แยกน้ำแข็ง",
              items: [{ id: "k1", menuName: "ลาเต้", quantity: 1, specialInstruction: null, status: "pending" }],
            },
          ],
        }),
    }
  );

  try {
    const { OrderBoard } = rtKitchen.f.load("components/order-board.tsx");
    const render = () =>
      rtKitchen.render(() => {
        const tree = OrderBoard({ mode: "kitchen" });
        return tree.type(tree.props);
      });
    render();
    await rtKitchen.flushEffects();
    let tree = render();
    assert.match(text(tree), /กลับบ้าน · คิว T01/);
    assert.equal(text(tree).includes("โต๊ะ —"), false);

    findButton(tree, "พิมพ์ใบครัว").props.onClick();
    tree = render();
    const printDialog = nodes(tree).find((n) => n.type === "PrintSheetDialog");
    assert.equal(printDialog.props.job.order.channel, "takeaway");
    assert.equal(printDialog.props.job.order.queueLabel, "T01");
  } finally {
    rtKitchen.dispose();
  }

  // 2) BillBoard (live & history)
  const takeawayBill = {
    id: "bill-tw-h",
    number: "T01-12345678",
    tableNumber: null,
    channel: "takeaway",
    queueLabel: "T01",
    current: false,
    openedAt: null,
    firstOrderedAt: at,
    lastOrderedAt: at,
    totalCents: 6500,
    paidCents: 6500,
    unpaidCents: 0,
    refundedCents: 0,
    unfinishedCount: 0,
    unservedCount: 0,
    unpaidOrderIds: [],
    anchorOrderId: "o1",
    orders: [
      {
        id: "o1",
        orderNumber: "#TW1",
        channel: "takeaway",
        queueLabel: "T01",
        status: "completed",
        paymentStatus: "paid",
        totalAmount: "65.00",
        customerNote: null,
        createdAt: at,
        servingRequired: true,
        deliveredAt: at,
        cancelledBy: null,
        cancelledByLabel: null,
        cancelledAt: null,
        cancellationReason: null,
        items: [{ id: "i1", menuName: "ลาเต้", quantity: 1, unitPrice: "65.00", specialInstruction: null, status: "ready" }],
      },
    ],
    payments: [],
  };

  for (const mode of ["live", "history"]) {
    const rtBill = makeUiRuntime(
      "cashier",
      { "@/components/print-sheet": { PrintSheetDialog: "PrintSheetDialog" } },
      {
        fetch: async () =>
          Response.json({
            success: true,
            data: [{ ...takeawayBill, current: mode === "live" }],
            store: { name: "Test Cafe", address: null, contactPhone: null },
            currentCount: 1,
            historyCount: 1,
            pageCount: 1,
            page: 1,
          }),
      }
    );
    try {
      const { BillBoard } = rtBill.f.load("components/bill-board.tsx");
      const render = () => rtBill.render(() => BillBoard({ mode }));
      render();
      await rtBill.flushEffects();
      const tree = render();
      assert.match(text(tree), /สั่งกลับบ้าน · คิว T01/);
    } finally {
      rtBill.dispose();
    }
  }

  // 3) PrintSheetDialog (receipt + kitchen chit)
  const rtPrint = makeUiRuntime("cashier", { "react-dom": { createPortal: (node) => node } });
  try {
    const { PrintSheetDialog } = rtPrint.f.load("components/print-sheet.tsx");
    const receiptTree = expand(
      rtPrint.render(() =>
        PrintSheetDialog({
          job: { kind: "receipt", storeName: "Test Cafe", bill: takeawayBill },
          onClose() {},
        })
      ),
      new Set(["PrintSheetContent"])
    );
    assert.match(text(receiptTree), /สั่งกลับบ้าน · คิว T01/);
    assert.match(text(receiptTree), /T01-12345678/);

    const kitchenTree = expand(
      rtPrint.render(() =>
        PrintSheetDialog({
          job: {
            kind: "kitchen",
            storeName: "Test Cafe",
            order: {
              id: "o1",
              orderNumber: "#TW1",
              billNumber: "T01-12345678",
              tableNumber: null,
              channel: "takeaway",
              queueLabel: "T01",
              createdAt: at,
              customerNote: null,
              items: [{ id: "i1", menuName: "ลาเต้", quantity: 1, specialInstruction: null }],
            },
          },
          onClose() {},
        })
      ),
      new Set(["PrintSheetContent"])
    );
    assert.match(text(kitchenTree), /สั่งกลับบ้าน · คิว T01/);
  } finally {
    rtPrint.dispose();
  }
});

// --- 5. Migration 0021 Parity ---

test("Step 4B: Migration 0021_takeaway_counter_orders.sql has bounded timeouts, idempotent guards, and 1:1 journal/snapshot parity", () => {
  const sql = fs.readFileSync(path.join(root, "drizzle/0021_takeaway_counter_orders.sql"), "utf8");
  for (const token of [
    "SET LOCAL lock_timeout = '3s'",
    "SET LOCAL statement_timeout = '30s'",
    'CREATE TYPE "public"."order_channel" AS ENUM(\'dine_in\', \'takeaway\')',
    "WHEN duplicate_object THEN NULL",
    'ALTER TABLE "orders" ADD COLUMN IF NOT EXISTS "channel" "order_channel" DEFAULT \'dine_in\' NOT NULL',
    'ALTER TABLE "orders" ADD COLUMN IF NOT EXISTS "queue_label" text',
    'CREATE INDEX IF NOT EXISTS "orders_store_channel_created_at_idx"',
  ]) {
    assert.ok(sql.includes(token), `Missing ${token} in 0021_takeaway_counter_orders.sql`);
  }
  const journal = JSON.parse(fs.readFileSync(path.join(root, "drizzle/meta/_journal.json"), "utf8"));
  const entry21 = journal.entries.find((e) => e.idx === 21);
  assert.equal(entry21?.tag, "0021_takeaway_counter_orders");
  assert.equal(entry21?.idx, 21);
  assert.ok(fs.existsSync(path.join(root, "drizzle/meta/0021_snapshot.json")));
});
