import { test } from "node:test";
import assert from "node:assert/strict";
import { fixture, request, params } from "./helpers.mjs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

class FixedDate extends Date {
  constructor(...args) { super(...(args.length ? args : ["2026-01-01T17:30:00Z"])); }
  static now() { return Date.parse("2026-01-01T17:30:00Z"); }
}
function setup() {
  const f = fixture("owner", {}, { Date: FixedDate });
  f.state.orders.push(
    { id: "yesterday", storeId: "shop-a", createdAt: "2026-01-01T16:59:59Z", totalAmount: "100", status: "completed" },
    { id: "today", storeId: "shop-a", createdAt: "2026-01-01T17:00:00Z", totalAmount: "40", status: "served", servingRequired: true, deliveredAt: null },
    { id: "cancel", storeId: "shop-a", createdAt: "2026-01-01T17:10:00Z", totalAmount: "500", status: "cancelled" },
    { id: "foreign", storeId: "shop-b", createdAt: "2026-01-01T17:10:00Z", totalAmount: "999", status: "completed" },
    { id: "dec", storeId: "shop-a", createdAt: "2025-12-31T16:59:59Z", totalAmount: "70", status: "completed" },
  );
  f.state.orderItems.push({ orderId: "today", menuName: "__proto__", quantity: 1, unitPrice: "40" });
  return f;
}
test("reports split days at Bangkok midnight, exclude cancelled and foreign orders", async () => {
  const f = setup();
  const { data } = await (await f.load("app/api/reports/route.ts").GET(new Request("http://localhost/api/reports?range=7d"))).json();
  assert.equal(data.dailySales.at(-1).dateStr, "2026-01-02");
  assert.equal(data.dailySales.at(-1).rawAmount, 40);
  assert.equal(data.dailySales.at(-2).rawAmount, 100);
  assert.equal(data.totalRevenue, 210);
  assert.equal(data.topItems[0].name, "__proto__");
  assert.equal(data.topItems[0].qty, 1);
});
test("monthly ranges work across year boundary and invalid ranges return 400", async () => {
  const f = setup();
  f.state.stores[0].plan = "starter";
  const GET = f.load("app/api/reports/route.ts").GET;
  const get = async range => (await (await GET(new Request(`http://localhost/api/reports?range=${range}`))).json()).data;
  assert.equal((await get("month")).totalRevenue, 140);
  const previous = await get("month-1");
  assert.equal(previous.dailySales.length, 31);
  assert.equal(previous.totalRevenue, 70);
  assert.equal(previous.dailySales[0].dateStr, "2025-12-01");
  assert.equal((await get("3m")).dailySales.length, 3);
  assert.equal((await GET(new Request("http://localhost/api/reports?range=invalid"))).status, 400);
});
test("dashboard uses Thai date, negative growth and accurate serving state", async () => {
  const f = setup();
  const { data } = await (await f.load("app/api/dashboard/stats/route.ts").GET()).json();
  assert.equal(data.todaySales, 40);
  assert.equal(data.yesterdaySales, 100);
  assert.equal(data.growthPercent, -60);
  assert.equal(data.chartData.at(-1).sales, 40);
  assert.equal(data.recentOrders.find(o => o.statusKey === "served").status, "รอเสิร์ฟ");
  assert.equal(data.topMenu.name, "__proto__");
});
test("daily bestseller does not fall back to old sales and zero baseline has no fabricated percentage", async () => {
  const f = setup();
  f.state.orders = f.state.orders.filter(o => o.id === "dec");
  f.state.orderItems = [{ orderId: "dec", menuName: "old menu", quantity: 99, unitPrice: "1" }];
  const GET = f.load("app/api/dashboard/stats/route.ts").GET;
  assert.equal((await (await GET()).json()).data.topMenu.count, 0);
  f.state.orders.push({ id: "new", storeId: "shop-a", createdAt: "2026-01-01T17:00:00Z", totalAmount: "40", status: "completed" });
  assert.equal((await (await GET()).json()).data.growthPercent, null);
});
test("CSV preserves Thai, quotes, newlines, hashes and neutralizes formula names", () => {
  const { reportCsv, csvCell } = fixture().load("lib/report-export.ts");
  const csv = reportCsv({ range: "7d", dailySales: [{ dateStr: "2026-01-02", day: "ศ.", rawAmount: 10.5 }], topItems: [{ name: 'ชา "เย็น", #1\nพิเศษ', qty: 1, revenue: "฿10.50" }] });
  assert.ok(csv.startsWith("﻿"));
  assert.ok(csv.includes('"ชา ""เย็น"", #1\nพิเศษ"'));
  assert.equal(csvCell("=1+1"), '"\'=1+1"');
  assert.ok(csv.includes('"10.5"'));
});


function payment(overrides = {}) {
  return { id: "receipt-a", storeId: "shop-a", billId: "bill-one", method: "cash", amountCents: 15025,
    receivedCents: 50000, changeCents: 34975, receivedBy: "cashier-private",
    createdAt: new Date("2026-01-01T17:00:00Z"), ...overrides };
}
async function report(f, range = "7d") {
  const response = await f.load("app/api/reports/route.ts").GET(new Request("http://localhost/api/reports?range=" + range));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "private, no-store");
  return (await response.json()).data;
}

test("receipt totals use payment dates and amounts after change, counting each payment once across orders and top-ups", async () => {
  const f = setup();
  f.state.billPayments.push(payment(),
    payment({ id: "top-up", method: "transfer", amountCents: 3050, receivedCents: 3050, changeCents: 0 }),
    payment({ id: "before-midnight", amountCents: 10, createdAt: new Date("2026-01-01T16:59:59.999Z") }),
    payment({ id: "foreign", storeId: "shop-b", amountCents: 999999 }),
    payment({ id: "future", createdAt: new Date("2026-01-02T17:00:00Z") }),
    payment({ id: "too-old", createdAt: new Date("2025-12-26T16:59:59.999Z") }));
  // Several orders point to the same receipt, including one ordered before the report range.
  for (const id of ["yesterday", "dec"]) Object.assign(f.state.orders.find(order => order.id === id), { paymentStatus: "paid", paymentId: "receipt-a" });
  f.state.orders.push({ id: "very-old-order", storeId: "shop-a", createdAt: new Date("2025-01-01T00:00:00Z"), totalAmount: "10", status: "completed", paymentId: "receipt-a", paymentStatus: "paid" });
  const data = await report(f);
  assert.equal(data.totalRevenue, 210, "order sales retain their existing order-date definition");
  assert.deepEqual({ ...data.receipts, periods: undefined }, {
    cashCents: 15035, transferCents: 3050, totalCents: 18085, paymentCount: 3, periods: undefined,
  });
  assert.deepEqual(data.receipts.periods.at(-1), { dateStr: "2026-01-02", cashCents: 15025, transferCents: 3050, totalCents: 18075, paymentCount: 2 });
  assert.equal(data.receipts.periods.at(-2).totalCents, 10);
  assert.equal(data.receipts.periods.length, 7);
  for (const secret of ["cashier-private", "receipt-a", "bill-one", "receivedCents"]) assert.equal(JSON.stringify(data.receipts).includes(secret), false);
});

test("receipt ranges use Bangkok month boundaries and the same selected periods across New Year", async () => {
  const f = setup();
  f.state.stores[0].plan = "starter";
  const times = ["2025-10-31T17:00:00Z", "2025-11-30T16:59:59.999Z", "2025-11-30T17:00:00Z",
    "2025-12-31T16:59:59.999Z", "2025-12-31T17:00:00Z", "2026-01-02T16:59:59.999Z", "2026-01-02T17:00:00Z"];
  f.state.billPayments.push(...times.map((createdAt, i) => payment({ id: String(i), amountCents: i + 1, createdAt: new Date(createdAt) })));
  const current = await report(f, "month");
  assert.equal(current.receipts.totalCents, 11);
  assert.equal(current.receipts.periods.length, 2);
  assert.equal((await report(f, "month-1")).receipts.totalCents, 7);
  assert.equal((await report(f, "month-2")).receipts.totalCents, 3);
  assert.equal((await report(f, "month-3")).receipts.totalCents, 0);
  const quarterly = await report(f, "3m");
  assert.deepEqual(quarterly.receipts.periods.map(period => period.totalCents), [3, 7, 11]);
  assert.equal(quarterly.receipts.totalCents, 21);
  assert.equal(quarterly.receipts.periods[0].dateStr, "พฤศจิกายน 2025");
  const invalidRes = await f.load("app/api/reports/route.ts").GET(new Request("http://localhost/api/reports?range=invalid"));
  assert.equal(invalidRes.status, 400);
  const defaultRes = await f.load("app/api/reports/route.ts").GET(new Request("http://localhost/api/reports"));
  assert.equal(defaultRes.status, 200);
  const defaultData = (await defaultRes.json()).data;
  assert.equal(defaultData.range, "7d");
  assert.equal(defaultData.receipts.periods.length, 7);
});

test("unpaid orders and legacy paid flags without receipts do not invent received money", async () => {
  const f = setup();
  f.state.orders[0].paymentStatus = "paid";
  const data = await report(f);
  assert.ok(data.totalRevenue > 0);
  assert.equal(data.receipts.totalCents, 0);
  assert.equal(data.receipts.paymentCount, 0);
  assert.ok(data.receipts.periods.every(period => period.cashCents === 0 && period.transferCents === 0));
});

test("receipts remain owner-only and ignore client supplied store identifiers", async () => {
  for (const role of ["anonymous", "cashier", "kitchen"]) {
    const f = fixture(role);
    f.db.query.billPayments.findMany = async () => assert.fail("Unauthorized receipt read");
    const response = await f.load("app/api/reports/route.ts").GET(new Request("http://localhost/api/reports?storeId=shop-a"));
    assert.equal(response.status, role === "anonymous" ? 401 : 403);
    assert.equal(f.writes.length, 0);
  }
  const f = setup();
  f.state.billPayments.push(payment(), payment({ storeId: "shop-b", amountCents: 999999 }));
  const response = await f.load("app/api/reports/route.ts").GET(new Request("http://localhost/api/reports?storeId=shop-b"));
  assert.equal((await response.json()).data.receipts.totalCents, 15025);
});

test("a failed receipt lookup fails the report rather than returning a fabricated zero", async () => {
  const f = setup();
  f.db.query.billPayments.findMany = async () => { throw Error("private database details"); };
  const response = await f.load("app/api/reports/route.ts").GET(new Request("http://localhost/api/reports"));
  assert.equal(response.status, 500);
  const result = await response.json();
  assert.equal(result.success, false);
  assert.equal(result.data, undefined);
  assert.equal(JSON.stringify(result).includes("private database details"), false);
});

test("a real bill payment and later top-up appear once each in receipts despite retrying payment", async () => {
  const f = setup();
  f.state.orders = [{ id: "11111111-1111-4111-8111-111111111111", storeId: "shop-a", tableNumber: 1,
    sessionToken: "round-a", status: "served", paymentStatus: "unpaid", totalAmount: "0.10", createdAt: new Date("2025-01-01T00:00:00Z") }];
  const anchor = f.state.orders[0];
  const bill = f.load("lib/bills-server.ts").billIdentity(anchor);
  const pay = f.load("app/api/bills/[id]/payment/route.ts").POST;
  const input = { anchorOrderId: anchor.id, expectedOrderIds: [anchor.id], expectedTotalCents: 10, method: "cash", receivedCents: 10000 };
  assert.equal((await pay(request(input), params(bill.id))).status, 200);
  assert.equal((await pay(request(input), params(bill.id))).status, 409);
  const second = { ...anchor, id: "22222222-2222-4222-8222-222222222222", paymentStatus: "unpaid", totalAmount: "0.20" };
  f.state.orders.push(second);
  assert.equal((await pay(request({ ...input, expectedOrderIds: [second.id], expectedTotalCents: 20, method: "transfer", receivedCents: 20 }), params(bill.id))).status, 200);
  // Fix the receipt timestamps to exercise reporting independently of the host clock.
  f.state.billPayments.forEach(receipt => { receipt.createdAt = new Date("2026-01-01T17:00:00Z"); });
  const data = await report(f);
  assert.equal(data.totalRevenue, 0, "old orders must not move to the payment date in the sales report");
  assert.equal(data.receipts.cashCents, 10);
  assert.equal(data.receipts.transferCents, 20);
  assert.equal(data.receipts.totalCents, 30);
  assert.equal(data.receipts.paymentCount, 2);
});

test("receipt CSV matches the selected daily or monthly totals with exact two-decimal baht amounts", async () => {
  const f = setup(), { reportCsv } = f.load("lib/report-export.ts");
  f.state.stores[0].plan = "starter";
  f.state.billPayments.push(payment({ amountCents: 10 }), payment({ method: "transfer", amountCents: 20 }));
  for (const range of ["7d", "3m"]) {
    const data = await report(f, range);
    const csv = reportCsv(data);
    assert.ok(csv.startsWith("\uFEFF"));
    assert.ok(csv.includes("ยอดขายตามวันที่สั่ง (รวมที่ยังไม่ชำระ)"));
    assert.ok(csv.includes("ยอดรับเงินจริงตามวันที่รับเงิน (เวลาไทย)"));
    assert.ok(csv.includes('"รวม","0.10","0.20","0.30","2"'));
    assert.ok(csv.includes(range === "3m" ? '"เดือนที่รับเงิน"' : '"วันที่รับเงิน"'));
  }
});

test("receipt summary renders neutral cash/transfer totals, a dated table and an honest empty state", async () => {
  const f = setup();
  const Summary = f.load("components/receipt-summary.tsx").ReceiptSummary;
  let receipts = (await report(f)).receipts;
  let html = renderToStaticMarkup(createElement(Summary, { receipts, monthly: false }));
  assert.ok(html.includes("ยังไม่มีรายการรับเงินในช่วงเวลานี้"));
  assert.ok(html.includes("ออเดอร์เก่าที่ไม่มีประวัติรับเงิน"));
  assert.equal(html.includes("<table"), false);
  f.state.billPayments.push(payment());
  receipts = (await report(f)).receipts;
  html = renderToStaticMarkup(createElement(Summary, { receipts, monthly: false }));
  assert.ok(html.includes("฿150.25"));
  assert.ok(html.includes("ยอดหลังหักเงินทอน"));
  assert.ok(html.includes("2026-01-02"));
  assert.ok(html.includes('aria-label="ยอดรับเงินแยกตามวันที่และวิธีชำระ"'));
  assert.equal(html.includes("500.00"), false);
});


test("report queries filter old orders before loading items; dashboard counts history separately", async () => {
  const f = setup(), seen = [];
  f.state.stores[0].plan = "starter";
  const find = f.db.query.orders.findMany;
  f.db.query.orders.findMany = async options => { const rows = await find(options); seen.push({ options, rows }); return rows; };
  await report(f, "month");
  assert.equal(seen.length, 1);
  assert.ok(!seen[0].rows.some(row => row.id === "dec" || row.id === "foreign"));
  seen.length = 0;
  const response = await f.load("app/api/dashboard/stats/route.ts").GET();
  const data = (await response.json()).data;
  assert.equal(data.totalOrdersCount, 4);
  assert.equal(seen.length, 2);
  assert.equal(seen.find(call => call.options.limit === 5).options.with, undefined);
  assert.equal(seen.find(call => call.options.with?.items).rows.some(row => row.id === "foreign"), false);
});

// --- Upgraded Sales Report, 2-Mode CSV, and Zero-Dependency XLSX Tests ---

function parseStoredZip(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  // Locate EOCD at the end (no archive comment)
  const eocdOffset = bytes.byteLength - 22;
  assert.equal(view.getUint32(eocdOffset, true), 0x06054b50, "EOCD signature must be 0x06054b50");
  const totalEntries = view.getUint16(eocdOffset + 10, true);
  const cdSize = view.getUint32(eocdOffset + 12, true);
  const cdOffset = view.getUint32(eocdOffset + 16, true);
  assert.equal(cdOffset + cdSize, eocdOffset, "Central directory must end exactly at EOCD");

  const entries = new Map();
  let cdCursor = cdOffset;
  const decoder = new TextDecoder("utf-8");

  for (let i = 0; i < totalEntries; i++) {
    assert.equal(view.getUint32(cdCursor, true), 0x02014b50, "Central Directory header signature");
    const method = view.getUint16(cdCursor + 10, true);
    assert.equal(method, 0, "Compression method must be 0 (STORE)");
    const cdCrc = view.getUint32(cdCursor + 16, true);
    const cdCompSize = view.getUint32(cdCursor + 20, true);
    const cdUncompSize = view.getUint32(cdCursor + 24, true);
    const nameLen = view.getUint16(cdCursor + 28, true);
    const extraLen = view.getUint16(cdCursor + 30, true);
    const commentLen = view.getUint16(cdCursor + 32, true);
    const localOffset = view.getUint32(cdCursor + 42, true);
    const name = decoder.decode(bytes.subarray(cdCursor + 46, cdCursor + 46 + nameLen));
    cdCursor += 46 + nameLen + extraLen + commentLen;

    // Verify corresponding local file header
    assert.equal(view.getUint32(localOffset, true), 0x04034b50, `Local header signature for ${name}`);
    const localCrc = view.getUint32(localOffset + 14, true);
    const localSize = view.getUint32(localOffset + 18, true);
    const localNameLen = view.getUint16(localOffset + 26, true);
    const localExtraLen = view.getUint16(localOffset + 28, true);
    assert.equal(localCrc, cdCrc, `CRC mismatch between local and CD for ${name}`);
    assert.equal(localSize, cdCompSize, `Size mismatch for ${name}`);
    assert.equal(cdCompSize, cdUncompSize, `Stored size must equal uncompressed size for ${name}`);

    const dataStart = localOffset + 30 + localNameLen + localExtraLen;
    const payload = bytes.subarray(dataStart, dataStart + localSize);
    entries.set(name, { crc: cdCrc, bytes: payload, text: decoder.decode(payload) });
  }
  assert.equal(cdCursor, eocdOffset);
  return entries;
}

test("range=today returns a single Bangkok calendar day bucket and accurate totals", async () => {
  const f = setup();
  f.state.stores[0].name = "คาเฟ่ สแกนซิป";
  const data = await report(f, "today");
  assert.equal(data.range, "today");
  assert.equal(data.dailySales.length, 1);
  assert.equal(data.dailySales[0].dateStr, "2026-01-02");
  assert.equal(data.dailySales[0].rawAmount, 40);
  assert.equal(data.dailySales[0].orderCount, 1);
  assert.equal(data.dailySales[0].itemQty, 1);
  assert.equal(data.totalRevenueCents, 4000);
  assert.equal(data.totalOrdersCount, 1);
  assert.equal(data.period.startDate, "2026-01-02");
  assert.equal(data.period.endDate, "2026-01-02");
  assert.equal(data.period.monthly, false);
  assert.equal(data.summary.cancelledOrdersCount, 1);
  assert.equal(data.summary.cancelledAmountCents, 50000);
});

test("enriched /api/reports returns store, period, summary, categoryBreakdown, >10 allMenuItems, and safe on-demand orderDetails", async () => {
  const f = fixture("owner", {}, { Date: FixedDate });
  f.state.stores[0].name = "ร้านกาแฟไทย =SUM(A1)";
  f.state.stores[0].slug = "thai-cafe";
  f.state.categories.push(
    { id: "cat-coffee", storeId: "shop-a", name: "กาแฟ" },
    { id: "cat-bakery", storeId: "shop-a", name: "เบเกอรี่" },
    { id: "cat-foreign", storeId: "shop-b", name: "ร้านอื่น" },
  );
  f.state.menuItems.push(
    { id: "m-latte", storeId: "shop-a", categoryId: "cat-coffee", name: "ลาเต้เย็น" },
    { id: "m-croissant", storeId: "shop-a", categoryId: "cat-bakery", name: "ครัวซองต์" },
  );
  f.state.billPayments.push(
    payment({ id: "pay-1", method: "transfer", amountCents: 12000, transferRef: "SLIP-9988" }),
  );
  // 12 distinct menu items across orders to prove allMenuItems is NOT truncated to 10 while topItems stays 10
  f.state.orders.push(
    {
      id: "ord-1", storeId: "shop-a", orderNumber: "ORD-001", tableNumber: 3,
      createdAt: "2026-01-01T17:15:00Z", totalAmount: "120.00",
      status: "completed", paymentStatus: "paid", paymentId: "pay-1",
      customerNote: "หวานน้อย", cancellationReason: null,
    },
    {
      id: "ord-2", storeId: "shop-a", orderNumber: "ORD-002", tableNumber: 5,
      createdAt: "2026-01-01T17:20:00Z", totalAmount: "660.00",
      status: "served", paymentStatus: "unpaid", paymentId: null,
      customerNote: "=1+1", cancellationReason: null,
    },
    {
      id: "ord-cancel", storeId: "shop-a", orderNumber: "ORD-003", tableNumber: 2,
      createdAt: "2026-01-01T17:25:00Z", totalAmount: "90.00",
      status: "cancelled", paymentStatus: "unpaid", paymentId: null,
      cancelledBy: "secret-staff-uid", cancellationReason: "ลูกค้าเปลี่ยนใจ",
    },
  );
  f.state.orderItems.push(
    { orderId: "ord-1", menuItemId: "m-latte", menuName: "ลาเต้เย็น", quantity: 2, unitPrice: "60.00" },
    // Fallback by menuName (no menuItemId)
    { orderId: "ord-2", menuItemId: null, menuName: "ครัวซองต์", quantity: 1, unitPrice: "110.00" },
    // 10 more uncategorized menus so total = 12 unique items
    ...Array.from({ length: 10 }, (_, idx) => ({
      orderId: "ord-2",
      menuItemId: null,
      menuName: `เมนูพิเศษ ${String(idx + 1).padStart(2, "0")}`,
      quantity: 1,
      unitPrice: String((idx + 1) * 10),
    })),
    { orderId: "ord-cancel", menuItemId: "m-latte", menuName: "ลาเต้เย็น", quantity: 1, unitPrice: "90.00" },
  );

  // Default request omits orderDetails
  const leanData = await report(f, "7d");
  assert.equal(leanData.orderDetails, undefined);
  assert.equal(leanData.orderDetailsTruncated, undefined);
  assert.deepEqual(leanData.store, { name: "ร้านกาแฟไทย =SUM(A1)", slug: "thai-cafe" });
  assert.equal(leanData.period.startDate, "2025-12-27");
  assert.equal(leanData.period.endDate, "2026-01-02");
  assert.equal(leanData.period.monthly, false);
  assert.ok(typeof leanData.period.generatedAt === "string" && leanData.period.generatedAt.length > 0);
  assert.deepEqual(leanData.summary, {
    totalRevenueCents: 78000,
    totalOrdersCount: 2,
    totalItemQty: 13,
    averageOrderCents: 39000,
    unpaidOrdersCount: 1,
    unpaidAmountCents: 66000,
    cancelledOrdersCount: 1,
    cancelledAmountCents: 9000,
  });
  assert.equal(leanData.topItems.length, 10, "dashboard topItems stays capped at 10");
  assert.equal(leanData.allMenuItems.length, 12, "allMenuItems includes ALL 12 items");
  assert.equal(leanData.allMenuItems[0].rank, 1);
  assert.equal(leanData.allMenuItems[0].name, "ลาเต้เย็น");
  assert.equal(leanData.allMenuItems[0].categoryName, "กาแฟ");
  assert.equal(leanData.allMenuItems[0].avgUnitPriceCents, 6000);
  assert.equal(leanData.allMenuItems[1].name, "ครัวซองต์");
  assert.equal(leanData.allMenuItems[1].categoryName, "เบเกอรี่");

  // Category attribution: ไม่ระบุหมวดหมู่ (550), กาแฟ (120), เบเกอรี่ (110)
  assert.deepEqual(
    leanData.categoryBreakdown.map(c => ({ name: c.name, revenueCents: c.revenueCents })),
    [
      { name: "ไม่ระบุหมวดหมู่", revenueCents: 55000 },
      { name: "กาแฟ", revenueCents: 12000 },
      { name: "เบเกอรี่", revenueCents: 11000 },
    ]
  );

  // On-demand ?includeOrders=1 returns safe orderDetails without leaking internal IDs/users
  const fullRes = await f.load("app/api/reports/route.ts").GET(
    new Request("http://localhost/api/reports?range=7d&includeOrders=1")
  );
  assert.equal(fullRes.status, 200);
  const fullData = (await fullRes.json()).data;
  assert.equal(fullData.orderDetails.length, 3);
  assert.equal(fullData.orderDetailsTruncated, false);
  const paidRow = fullData.orderDetails.find(o => o.orderNumber === "ORD-001");
  assert.equal(paidRow.paymentMethod, "transfer");
  assert.equal(paidRow.paymentMethodLabel, "เงินโอน");
  assert.equal(paidRow.transferRef, "SLIP-9988");
  assert.equal(paidRow.statusLabel, "เสร็จสิ้น");
  assert.equal(paidRow.paymentStatusLabel, "ชำระแล้ว");
  assert.equal(paidRow.dateStr, "2026-01-02");
  assert.equal(paidRow.timeStr, "00:15:00");
  assert.equal(paidRow.itemsSummary, "ลาเต้เย็น x2");

  const cancelRow = fullData.orderDetails.find(o => o.orderNumber === "ORD-003");
  assert.equal(cancelRow.statusLabel, "ยกเลิก");
  assert.equal(cancelRow.cancellationReason, "ลูกค้าเปลี่ยนใจ");

  const serializedOrders = JSON.stringify(fullData.orderDetails);
  for (const secret of ["cashier-private", "secret-staff-uid", "bill-one", "pay-1", "receivedCents"]) {
    assert.equal(serializedOrders.includes(secret), false, `orderDetails must never leak ${secret}`);
  }

  // Test upgraded reportCsv with full enriched dataset
  const { reportCsv, ordersDetailCsv, reportExportFilename } = f.load("lib/report-export.ts");
  const summaryCsv = reportCsv({ ...fullData, truncated: true });
  assert.ok(summaryCsv.startsWith("\uFEFF"));
  assert.ok(summaryCsv.includes('"\'ร้านกาแฟไทย =SUM(A1)"') === false); // starts with Thai char, not formula
  assert.ok(summaryCsv.includes('"ร้านกาแฟไทย =SUM(A1)"'));
  assert.ok(summaryCsv.includes("[ส่วนที่ 1] สรุปภาพรวม (KPI)"));
  assert.ok(summaryCsv.includes("[ส่วนที่ 2] ยอดขายตามวันที่สั่ง (รวมที่ยังไม่ชำระ)"));
  assert.ok(summaryCsv.includes("[ส่วนที่ 3] ยอดรับเงินจริงตามวันที่รับเงิน (เวลาไทย)"));
  assert.ok(summaryCsv.includes("[ส่วนที่ 4] ยอดขายแยกตามหมวดหมู่"));
  assert.ok(summaryCsv.includes("[ส่วนที่ 5] สรุปยอดขายรายเมนู"));
  assert.ok(summaryCsv.includes("เกิน 20,000 ออเดอร์"));
  assert.ok(summaryCsv.includes('"เมนูพิเศษ 01"'));
  assert.ok(summaryCsv.includes('"เมนูพิเศษ 10"'));
  assert.ok(summaryCsv.includes('"รวมทั้งหมด"'));

  // Test ordersDetailCsv flat accounting export + formula neutralization
  const ordersCsv = ordersDetailCsv(fullData);
  assert.ok(ordersCsv.startsWith("\uFEFF"));
  assert.ok(ordersCsv.includes('"วันที่สั่ง","เวลา (ไทย)","เลขออเดอร์","โต๊ะ"'));
  assert.ok(ordersCsv.includes('"ORD-001"'));
  assert.ok(ordersCsv.includes('"SLIP-9988"'));
  assert.ok(ordersCsv.includes('"\'=1+1"'), "formula in customerNote must be neutralized");
  assert.ok(ordersCsv.includes('"ลูกค้าเปลี่ยนใจ"'));

  // Test zero-dependency XLSX generator
  const { buildSalesReportXlsx, crc32 } = f.load("lib/xlsx-export.ts");
  const xlsxBytes = buildSalesReportXlsx({
    ...fullData,
    allMenuItems: [
      ...fullData.allMenuItems,
      {
        rank: 13,
        name: "=1+1",
        categoryName: "กาแฟ",
        qty: 1,
        avgUnitPriceCents: 5000,
        revenueCents: 5000,
        sharePct: 1.0,
      },
    ],
  });
  assert.ok(xlsxBytes instanceof Uint8Array || xlsxBytes.byteLength > 0);
  const zipEntries = parseStoredZip(xlsxBytes);

  // Verify every single entry has a valid IEEE 802.3 CRC-32 checksum
  for (const [name, entry] of zipEntries) {
    assert.equal(crc32(entry.bytes), entry.crc, `CRC-32 mismatch for zip entry ${name}`);
  }

  for (const required of [
    "[Content_Types].xml",
    "_rels/.rels",
    "xl/workbook.xml",
    "xl/_rels/workbook.xml.rels",
    "xl/styles.xml",
    "xl/sharedStrings.xml",
    "xl/worksheets/sheet1.xml",
    "xl/worksheets/sheet2.xml",
    "xl/worksheets/sheet3.xml",
    "xl/worksheets/sheet4.xml",
  ]) {
    assert.ok(zipEntries.has(required), `Missing required OOXML part ${required}`);
  }

  const workbookXml = zipEntries.get("xl/workbook.xml").text;
  assert.ok(workbookXml.includes('name="สรุปภาพรวม"'));
  assert.ok(workbookXml.includes('name="รายวัน"'));
  assert.ok(workbookXml.includes('name="หมวดหมู่และเมนู"'));
  assert.ok(workbookXml.includes('name="รายการออเดอร์"'));

  const stylesXml = zipEntries.get("xl/styles.xml").text;
  assert.ok(stylesXml.includes('formatCode="#,##0.00"'));
  assert.ok(stylesXml.includes('patternType="gray125"'));

  const sharedStringsXml = zipEntries.get("xl/sharedStrings.xml").text;
  assert.ok(sharedStringsXml.includes("ร้านกาแฟไทย =SUM(A1)"));
  assert.ok(sharedStringsXml.includes("ลาเต้เย็น"));
  assert.ok(sharedStringsXml.includes("ครัวซองต์"));
  assert.ok(sharedStringsXml.includes("SLIP-9988"));
  assert.ok(sharedStringsXml.includes("&apos;=1+1"), "formula cell must be neutralized with leading apostrophe");

  const sheet4Xml = zipEntries.get("xl/worksheets/sheet4.xml").text;
  assert.ok(sheet4Xml.includes('<autoFilter ref="A1:M4"/>'), "Sheet 4 must enable AutoFilter across header + 3 rows");
  assert.ok(sheet4Xml.includes('state="frozen"'), "Sheet 4 must freeze top header row");

  // Monthly 3m workbook uses รายเดือน sheet name
  const monthlyZip = parseStoredZip(buildSalesReportXlsx({ ...fullData, range: "3m", period: { ...fullData.period, monthly: true } }));
  assert.ok(monthlyZip.get("xl/workbook.xml").text.includes('name="รายเดือน"'));

  // Test reportExportFilename sanitization and fallbacks
  assert.equal(
    reportExportFilename("xlsx", {
      range: "7d",
      store: { name: "My Café", slug: "  Thai Cafe / #1!!  " },
      period: { startDate: "2025-12-27", endDate: "2026-01-02", monthly: false, generatedAt: "" },
    }),
    "scansip-report-thai-cafe-1-2025-12-27_to_2026-01-02.xlsx"
  );
  assert.equal(
    reportExportFilename("summary-csv", {
      range: "today",
      store: { name: "ร้านไทยล้วน", slug: "" },
      period: { startDate: "2026-01-02", endDate: "2026-01-02", monthly: false, generatedAt: "" },
    }),
    "scansip-report-store-2026-01-02-summary.csv"
  );
  assert.equal(
    reportExportFilename("orders-csv", { range: "month-1" }),
    "scansip-report-store-month-1-orders.csv"
  );
});
