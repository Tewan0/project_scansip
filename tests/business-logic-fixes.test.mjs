import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { fixture, request, params } from "./helpers.mjs";

test("BLF-01: order creation enforces MAX_PAYMENT_CENTS per order and across cumulative unpaid orders in a round", async () => {
  const f = fixture("owner");
  const menuId = randomUUID();
  f.state.tables.push({
    id: "t1", storeId: "shop-a", tableNumber: 1, status: "occupied",
    currentSessionToken: "round-cap", currentQrToken: "qr-cap",
    qrExpiresAt: new Date(Date.now() + 3600_000), sessionStartedAt: new Date(),
  });
  f.state.menuItems.push({ id: menuId, storeId: "shop-a", name: "Banquet", price: "500000.00", isAvailable: true });
  const ordersRoute = f.load("app/api/orders/route.ts");

  // Single order of 25,000,000.00 THB exceeds MAX_PAYMENT_CENTS (20,000,000.00 THB).
  const singleOver = await ordersRoute.POST(request({
    storeSlug: "cafe-a", tableNumber: 1, sessionToken: "qr-cap",
    items: [{ menuItemId: menuId, quantity: 50 }],
  }));
  assert.equal(singleOver.status, 400);
  assert.equal(f.state.orders.length, 0);

  // First order of 12,000,000.00 THB succeeds (24 * 500,000).
  const firstOk = await ordersRoute.POST(request({
    storeSlug: "cafe-a", tableNumber: 1, sessionToken: "qr-cap",
    items: [{ menuItemId: menuId, quantity: 24 }],
  }));
  assert.equal(firstOk.status, 201);

  // Second unpaid order of 10,000,000.00 THB pushes cumulative round unpaid balance to 22M -> rejected 400.
  const cumulativeOver = await ordersRoute.POST(request({
    storeSlug: "cafe-a", tableNumber: 1, sessionToken: "qr-cap",
    items: [{ menuItemId: menuId, quantity: 20 }],
  }));
  assert.equal(cumulativeOver.status, 400);
  assert.equal(f.state.orders.length, 1);

  // Menu validation also caps menu item price at MAX_PAYMENT_CENTS / 100.
  const { validatePrice } = f.load("lib/menu-validation.ts");
  assert.equal(validatePrice(20_000_000), "20000000.00");
  assert.throws(() => validatePrice(20_000_000.01));
});

test("BLF-02: refunded orders are excluded from net bill totals, customer totals, reports, and dashboard sales", async () => {
  const fixedNow = Date.parse("2026-06-15T05:00:00Z");
  class FixedClock extends Date {
    constructor(...args) { super(...(args.length ? args : [fixedNow])); }
    static now() { return fixedNow; }
  }
  const f = fixture("owner", {}, { Date: FixedClock });
  const t = new Date("2026-06-15T04:00:00Z");
  f.state.tables.push({
    id: "t1", storeId: "shop-a", tableNumber: 1, status: "occupied",
    currentSessionToken: "r1", currentQrToken: "q1",
    qrExpiresAt: new Date(fixedNow + 3600_000), sessionStartedAt: t,
  });
  f.state.orders.push(
    { id: "o-paid", storeId: "shop-a", tableId: "t1", tableNumber: 1, sessionToken: "r1", orderNumber: "#1", status: "completed", paymentStatus: "paid", totalAmount: "300.00", createdAt: t },
    { id: "o-ref", storeId: "shop-a", tableId: "t1", tableNumber: 1, sessionToken: "r1", orderNumber: "#2", status: "completed", paymentStatus: "refunded", totalAmount: "100.00", createdAt: t },
  );
  f.state.orderItems.push(
    { id: "i1", orderId: "o-paid", menuName: "Coffee", quantity: 3, unitPrice: "100.00", status: "ready" },
    { id: "i2", orderId: "o-ref", menuName: "Cake", quantity: 1, unitPrice: "100.00", status: "ready" },
  );

  const bill = f.load("lib/bills-server.ts").buildBills(f.state.orders, f.state.tables)[0];
  assert.equal(bill.totalCents, 30000);
  assert.equal(bill.paidCents, 30000);
  assert.equal(bill.refundedCents, 10000);
  assert.equal(bill.unpaidCents, 0);

  const cust = f.load("lib/customer-session-view.ts").sessionTotals(f.state.orders);
  assert.equal(cust.total, 300);
  assert.equal(cust.unpaid, 0);

  const rep = (await (await f.load("app/api/reports/route.ts").GET(new Request("http://localhost/api/reports?range=7d"))).json()).data;
  assert.equal(rep.totalRevenue, 300);
  assert.equal(rep.totalOrdersCount, 1);
  assert.deepEqual(rep.topItems.map((i) => i.name), ["Coffee"]);

  const dash = (await (await f.load("app/api/dashboard/stats/route.ts").GET()).json()).data;
  assert.equal(dash.todaySales, 300);
  assert.equal(dash.topMenu.name, "Coffee");
});

test("BLF-03: PromptPay supports 15-digit e-Wallet and transfer payment deduplicates transferRef per store", async () => {
  const f = fixture("cashier");
  const { generatePromptPayPayload, crc16Ccitt } = f.load("lib/promptpay.ts");
  const walletPayload = generatePromptPayPayload("123456789012345", 88.5);
  assert.ok(walletPayload);
  assert.ok(walletPayload.includes("0315123456789012345"));
  assert.equal(walletPayload.slice(-4), crc16Ccitt(walletPayload.slice(0, -4)));

  const { validateStoreSettings } = f.load("lib/store-validation.ts");
  assert.equal(validateStoreSettings({ promptPayNumber: "12345-67890-12345" }).promptPayNumber, "123456789012345");

  const o1 = randomUUID(), o2 = randomUUID();
  f.state.tables.push(
    { id: "t1", storeId: "shop-a", tableNumber: 1, status: "occupied", currentSessionToken: "r1", sessionStartedAt: new Date() },
    { id: "t2", storeId: "shop-a", tableNumber: 2, status: "occupied", currentSessionToken: "r2", sessionStartedAt: new Date() },
  );
  f.state.orders.push(
    { id: o1, storeId: "shop-a", tableId: "t1", tableNumber: 1, sessionToken: "r1", orderNumber: "#1", status: "served", servingRequired: true, deliveredAt: new Date(), paymentStatus: "unpaid", totalAmount: "100.00", createdAt: new Date() },
    { id: o2, storeId: "shop-a", tableId: "t2", tableNumber: 2, sessionToken: "r2", orderNumber: "#2", status: "served", servingRequired: true, deliveredAt: new Date(), paymentStatus: "unpaid", totalAmount: "100.00", createdAt: new Date() },
  );
  const { billIdentity } = f.load("lib/bills-server.ts");
  const route = f.load("app/api/bills/[id]/payment/route.ts");

  // transferRef on cash is rejected 400.
  const badCash = await route.POST(
    request({ anchorOrderId: o1, expectedOrderIds: [o1], expectedTotalCents: 10000, method: "cash", receivedCents: 10000, transferRef: "REF1" }),
    params(billIdentity(f.state.orders[0]).id)
  );
  assert.equal(badCash.status, 400);

  // First transfer succeeds and normalizes transferRef to uppercase.
  const first = await route.POST(
    request({ anchorOrderId: o1, expectedOrderIds: [o1], expectedTotalCents: 10000, method: "transfer", receivedCents: 10000, transferRef: "  kbank-ref-001  " }),
    params(billIdentity(f.state.orders[0]).id)
  );
  assert.equal(first.status, 200);
  assert.equal((await first.json()).data.transferRef, "KBANK-REF-001");
  assert.equal(f.state.billPayments[0].transferRef, "KBANK-REF-001");

  // Reusing the same transferRef on a second bill in the same store is rejected 409.
  const duplicate = await route.POST(
    request({ anchorOrderId: o2, expectedOrderIds: [o2], expectedTotalCents: 10000, method: "transfer", receivedCents: 10000, transferRef: "KBANK-REF-001" }),
    params(billIdentity(f.state.orders[1]).id)
  );
  assert.equal(duplicate.status, 409);
  assert.equal(f.state.orders[1].paymentStatus, "unpaid");
  assert.equal(f.state.billPayments.length, 1);
});

test("BLF-04: reports, dashboard stats, and CSV accumulate exact integer satang with zero float drift", async () => {
  const fixedNow = Date.parse("2026-06-15T05:00:00Z");
  class FixedClock extends Date {
    constructor(...args) { super(...(args.length ? args : [fixedNow])); }
    static now() { return fixedNow; }
  }
  const f = fixture("owner", {}, { Date: FixedClock });
  const t = new Date("2026-06-15T04:00:00Z");
  f.state.orders.push(
    { id: "o1", storeId: "shop-a", tableNumber: 1, orderNumber: "#1", status: "completed", paymentStatus: "paid", totalAmount: "0.10", createdAt: t },
    { id: "o2", storeId: "shop-a", tableNumber: 1, orderNumber: "#2", status: "completed", paymentStatus: "paid", totalAmount: "0.20", createdAt: t },
    { id: "o3", storeId: "shop-a", tableNumber: 1, orderNumber: "#3", status: "completed", paymentStatus: "paid", totalAmount: "59.97", createdAt: t },
  );
  f.state.orderItems.push(
    { id: "i1", orderId: "o1", menuName: "Addon", quantity: 1, unitPrice: "0.10", status: "ready" },
    { id: "i2", orderId: "o2", menuName: "Addon", quantity: 1, unitPrice: "0.20", status: "ready" },
    { id: "i3", orderId: "o3", menuName: "Latte", quantity: 3, unitPrice: "19.99", status: "ready" },
  );
  const rep = (await (await f.load("app/api/reports/route.ts").GET(new Request("http://localhost/api/reports?range=7d"))).json()).data;
  const dash = (await (await f.load("app/api/dashboard/stats/route.ts").GET()).json()).data;
  const csv = f.load("lib/report-export.ts").reportCsv(rep);

  assert.equal(rep.totalRevenue, 60.27);
  assert.equal(rep.dailySales.at(-1).rawAmount, 60.27);
  assert.equal(dash.todaySales, 60.27);
  assert.equal(dash.chartData.at(-1).sales, 60.27);
  assert.equal(csv.includes("60.269999999999996"), false);
  assert.ok(csv.includes('"2026-06-15","จ.","60.27"'));
});

test("BLF-05 & BLF-06: boundary bills at 10k orders are not truncated, legacy PATCH creates bill_payments, and paid legacy orders auto-complete", async () => {
  // 1) Boundary bill at 10,000+ orders loads all 5 orders of the selected round.
  const f = fixture("owner");
  const baseTime = Date.parse("2026-01-01T00:00:00Z");
  for (let i = 0; i < 9998; i++) {
    f.state.orders.push({
      id: `new-${i}`, storeId: "shop-a", tableNumber: 1, sessionToken: `r-new-${i}`,
      orderNumber: `#N${i}`, status: "completed", paymentStatus: "paid", totalAmount: "10.00",
      createdAt: new Date(baseTime + (10005 - i) * 1000),
    });
  }
  for (let j = 0; j < 5; j++) {
    f.state.orders.push({
      id: `split-${j}`, storeId: "shop-a", tableNumber: 2, sessionToken: "r-boundary",
      orderNumber: `#B${j}`, status: "completed", paymentStatus: "paid", totalAmount: "100.00",
      createdAt: new Date(baseTime + (5 - j) * 1000),
    });
  }
  const bodyAll = await (await f.load("app/api/bills/route.ts").GET(new Request("http://localhost/api/bills?view=history&page=500"))).json();
  const boundaryBill = bodyAll.data.find((b) => b.tableNumber === 2);
  assert.equal(bodyAll.truncated, true);
  assert.equal(boundaryBill.orders.length, 5);
  assert.equal(boundaryBill.totalCents, 50000);

  // 2) Legacy PATCH { paymentStatus: "paid" } creates bill_payments row and links paymentId.
  const f2 = fixture("cashier");
  const legacyId = randomUUID();
  f2.state.orders.push({
    id: legacyId, storeId: "shop-a", tableNumber: 1, sessionToken: "r-leg",
    orderNumber: "#L1", status: "served", servingRequired: false, deliveredAt: null,
    paymentStatus: "unpaid", totalAmount: "180.00", createdAt: new Date(),
  });
  const patchRes = await f2.load("app/api/orders/[id]/route.ts").PATCH(request({ paymentStatus: "paid" }), params(legacyId));
  assert.equal(patchRes.status, 200);
  assert.equal(f2.state.billPayments.length, 1);
  assert.equal(f2.state.billPayments[0].amountCents, 18000);
  assert.equal(f2.state.orders[0].paymentId, f2.state.billPayments[0].id);

  // 3) Legacy order paid before kitchen finishes auto-transitions to completed when cooking completes.
  const f3 = fixture("kitchen");
  const paidEarlyId = randomUUID();
  f3.state.orders.push({
    id: paidEarlyId, storeId: "shop-a", tableNumber: 1, sessionToken: "r-leg2",
    orderNumber: "#L2", status: "pending", servingRequired: false, deliveredAt: null,
    paymentStatus: "paid", totalAmount: "90.00", createdAt: new Date(),
  });
  f3.state.orderItems.push({ id: "line-1", orderId: paidEarlyId, menuName: "Tea", quantity: 1, unitPrice: "90.00", status: "pending" });
  const finishRes = await f3.load("app/api/orders/[id]/route.ts").PATCH(request({ finishAll: true }), params(paidEarlyId));
  assert.equal(finishRes.status, 200);
  assert.equal(f3.state.orders[0].status, "completed");
});

test("BLF-07, BLF-08, BLF-09, BLF-10: slug 23505 returns 409, orphan reconcile is fail-safe, invalid date returns 400, and ฿0 unpaid badge renders", async () => {
  // BLF-07: concurrent slug collision 23505 returns 409 on PUT /api/store.
  const fSlug = fixture("owner", {}, { console: { ...console, error() {} } });
  fSlug.db.update = () => ({
    set: () => ({
      where: () => ({
        returning: async () => { throw Object.assign(new Error("unique violation"), { code: "23505" }); },
      }),
    }),
  });
  assert.equal((await fSlug.load("app/api/store/route.ts").PUT(request({ slug: "taken" }))).status, 409);

  // BLF-09: invalid calendar date 2026-02-30 returns 400 while leap day 2024-02-29 returns 200.
  const fDate = fixture("owner");
  assert.equal((await fDate.load("app/api/bills/route.ts").GET(new Request("http://localhost/api/bills?date=2026-02-30"))).status, 400);
  assert.equal((await fDate.load("app/api/bills/route.ts").GET(new Request("http://localhost/api/bills?date=2024-02-29"))).status, 200);

  // BLF-08: reconcileOrphanedUploads removes only unreferenced files older than 24h and aborts on DB error.
  const removedPaths = [];
  const now = Date.parse("2026-06-15T12:00:00Z");
  const fRec = fixture("owner", {
    "@/utils/supabase/admin": {
      createAdminClient: () => ({
        storage: {
          from: () => ({
            async list(prefix) {
              if (!prefix) return { data: [{ name: "owner", id: null }], error: null };
              return {
                data: [
                  { name: "live.png", id: "1", updated_at: "2026-06-10T00:00:00Z" },
                  { name: "fresh-orphan.png", id: "2", updated_at: "2026-06-15T10:00:00Z" },
                  { name: "old-orphan.png", id: "3", updated_at: "2026-06-13T00:00:00Z" },
                ],
                error: null,
              };
            },
            async remove(paths) { removedPaths.push(...paths); return { error: null }; },
          }),
        },
      }),
    },
  }, { process: { env: { NEXT_PUBLIC_SUPABASE_URL: "https://example.supabase.co" } } });
  fRec.state.stores[0].logoUrl = "https://example.supabase.co/storage/v1/object/public/restaurant-logos/owner/live.png";
  const result = await fRec.load("lib/storage-reconcile.ts").reconcileOrphanedUploads("restaurant-logos", { now });
  assert.deepEqual([...result.orphans], ["owner/old-orphan.png"]);
  assert.deepEqual(removedPaths, ["owner/old-orphan.png"]);

  // Fail-closed: DB read outage must never remove any storage object.
  removedPaths.length = 0;
  fRec.db.select = () => ({ from: async () => { throw new Error("DB down"); } });
  await assert.rejects(() => fRec.load("lib/storage-reconcile.ts").reconcileOrphanedUploads("restaurant-logos", { now }), /DB down/);
  assert.equal(removedPaths.length, 0);

  // BLF-10 & BLF-05 UI: BillBoard history shows unpaid badge for ฿0.00 unpaid order and deliver button for unserved historical order.
  const freeBill = {
    id: "b-free", number: "B01-FREE", tableNumber: 1, current: false,
    openedAt: "2026-06-15T04:00:00Z", firstOrderedAt: "2026-06-15T04:00:00Z", lastOrderedAt: "2026-06-15T04:00:00Z",
    totalCents: 0, paidCents: 0, unpaidCents: 0, refundedCents: 0, unfinishedCount: 0, unservedCount: 1,
    unpaidOrderIds: ["free-1"], anchorOrderId: "free-1", payments: [],
    orders: [{
      id: "free-1", orderNumber: "#FREE", status: "served", paymentStatus: "unpaid", totalAmount: "0.00",
      customerNote: null, createdAt: "2026-06-15T04:00:00Z", servingRequired: true, deliveredAt: null,
      cancelledBy: null, cancelledByLabel: null, cancelledAt: null, cancellationReason: null,
      items: [{ id: "i1", menuName: "น้ำเปล่าฟรี", quantity: 1, unitPrice: "0.00", specialInstruction: null, status: "ready" }],
    }],
  };
  const fUi = fixture("cashier", {
    "@/hooks/use-bills": {
      useBills: () => ({
        bills: [freeBill], counts: { current: 0, history: 1, pages: 1 }, loading: false, stale: false,
        updatedAt: now, view: "history", setView() {}, page: 1, setPage() {}, table: "", setTable() {},
        date: "", setDate() {}, busy: false, error: "", setError() {}, notice: "", load() {},
        openPayment() {}, deliver() {}, startCancel() {}, dialogs: null,
      }),
    },
    "@/components/service-request-board": { ServiceRequestBoard: () => null },
    "@/components/refresh-status": { RefreshStatus: () => null },
    "@/components/loading-skeletons": { OrderCardsSkeleton: () => null },
    "next/link": { default: ({ children, ...p }) => createElement("a", p, children) },
  });
  const html = renderToStaticMarkup(createElement(fUi.load("components/bill-board.tsx").BillBoard, { mode: "history" }));
  assert.equal(html.includes("ชำระครบ"), false);
  assert.ok(html.includes("ค้าง ฿0.00"));
  assert.ok(html.includes("เสิร์ฟแล้ว · ครบออเดอร์นี้"));
});
