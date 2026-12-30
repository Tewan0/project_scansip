import { test } from "node:test";
import assert from "node:assert/strict";
import { fixture } from "./helpers.mjs";

// Same isolated hook runtime as tests/service-panels.test.mjs, routed by URL for the three reads.
function board(server, globals = {}) {
  const slots = [], effects = []; let cursor = 0;
  const react = {
    useState(initial) { const i = cursor++; if (!(i in slots)) slots[i] = typeof initial === "function" ? initial() : initial;
      return [slots[i], next => { slots[i] = typeof next === "function" ? next(slots[i]) : next; }]; },
    useRef(value) { return react.useState(() => ({ current: value }))[0]; },
    useSyncExternalStore(_subscribe, getSnapshot) { return getSnapshot(); },
    useCallback(fn, deps) { const i = cursor++, old = slots[i]; if (!old || deps.some((dep, n) => dep !== old.deps[n])) slots[i] = { fn, deps }; return slots[i].fn; },
    useEffect(fn, deps) { const i = cursor++, old = slots[i]; if (!old || deps.some((dep, n) => dep !== old.deps[n])) {
      old?.cleanup?.(); slots[i] = { deps }; effects.push(() => { slots[i].cleanup = fn(); });
    } },
  };
  const ticks = [], router = { replace() {} };
  const f = fixture("anonymous", { react, "next/navigation": { useRouter: () => router }, "next/link": { default: "Link" },
    "@/hooks/use-confirmation": { useConfirmation: () => ({ confirm: async () => true, confirmationDialog: null }) },
    "@/components/ui/input": { Input: "Input" },
    "@/components/ui/dialog": Object.fromEntries(["Dialog", "DialogContent", "DialogHeader", "DialogTitle", "DialogDescription", "DialogFooter"].map(n => [n, n])),
    "@/components/ui/button": { Button: "Button" }, "@/components/ui/badge": { Badge: "Badge" }, "qrcode.react": { QRCodeSVG: "QRCodeSVG" } }, {
    fetch: server, setInterval: fn => { ticks.push(fn); return ticks.length; }, clearInterval() {}, ...globals,
  });
  const { FrontdeskBoard } = f.load("components/frontdesk-board.tsx");
  const render = () => { cursor = 0; return FrontdeskBoard(); };
  return {
    render, tick: () => ticks.forEach(fn => fn()),
    async ready() { render(); effects.splice(0).forEach(fn => fn()); await flush(); render(); effects.splice(0).forEach(fn => fn()); await flush(); return render(); },
    dispose() { slots.forEach(slot => slot?.cleanup?.()); },
  };
}
const flush = () => new Promise(resolve => setTimeout(resolve, 10));
const text = node => typeof node === "string" || typeof node === "number" ? String(node) : Array.isArray(node) ? node.map(text).join("") : node?.props ? text(node.props.children) : "";
const nodes = node => Array.isArray(node) ? node.flatMap(nodes) : node?.props ? [node, ...nodes(node.props.children)] : [];
const button = (tree, label) => nodes(tree).find(n => n.type === "Button" && text(n).trim() === label);
const tile = (tree, number) => nodes(tree).find(n => n.type === "button" && n.props["data-table"] === number);

const at = "2026-11-22T07:00:00Z";
const table = (n, over = {}) => ({ id: `t${n}`, tableNumber: n, status: "available", currentSessionToken: null, currentQrToken: null, qrExpiresAt: null, sessionStartedAt: null, ...over });
const busy = n => table(n, { status: "occupied", currentSessionToken: `s${n}`, currentQrToken: `q${n}`, qrExpiresAt: "2099-01-01T00:00:00Z", sessionStartedAt: at });
const order = (id, over = {}) => ({ id, orderNumber: `#${id}`, status: "served", paymentStatus: "unpaid", totalAmount: "40.00", customerNote: null, createdAt: at,
  servingRequired: true, deliveredAt: at, cancelledBy: null, cancelledByLabel: null, cancelledAt: null, cancellationReason: null,
  items: [{ id: `${id}-1`, menuName: "ลาเต้", quantity: 1, unitPrice: "40.00", specialInstruction: null, status: "ready" }], ...over });
const bill = (n, over = {}) => ({ id: `b${n}`, number: `B0${n}`, tableNumber: n, current: true, openedAt: at, firstOrderedAt: at, lastOrderedAt: at,
  totalCents: 4000, paidCents: 0, unpaidCents: 4000, refundedCents: 0, unfinishedCount: 0, unservedCount: 0, unpaidOrderIds: [`o${n}`], anchorOrderId: `o${n}`,
  orders: [order(`o${n}`)], payments: [], ...over });

function floorServer({ tables, bills, requests = [], canManageTables = false }) {
  const state = { tables, bills, requests, canManageTables, calls: [], billRead: null };
  state.fetch = async (url, options = {}) => {
    const body = options.body ? JSON.parse(options.body) : undefined;
    state.calls.push({ url, method: options.method || "GET", body });
    if (url === "/api/tables" && !options.method) return Response.json({ success: true, data: state.tables, store: { slug: "cafe", name: "Cafe" }, canManageTables: state.canManageTables });
    if (url.startsWith("/api/bills?")) {
      if (state.billRead) await state.billRead;
      return Response.json({ success: true, data: state.bills, currentCount: state.bills.length, historyCount: 0, pageCount: 1, page: 1 });
    }
    if (url === "/api/service-requests") return Response.json({ success: true, data: state.requests });
    if (url === "/api/tables") {
      const updated = body.action === "open_session" ? busy(body.tableNumber) : table(body.tableNumber);
      state.tables = state.tables.map(t => t.tableNumber === updated.tableNumber ? updated : t);
      return Response.json({ success: true, data: updated });
    }
    if (url.includes("/payment")) return Response.json({ success: true, data: { paidCents: body.expectedTotalCents, changeCents: 0 } });
    return Response.json({ success: true });
  };
  return state;
}

const shop = () => floorServer({
  tables: [table(1), busy(2), table(3), table(4), busy(5), busy(6), table(7), busy(8)],
  bills: [
    bill(2, { unfinishedCount: 1, unservedCount: 1, orders: [order("o2", { status: "preparing", deliveredAt: null, items: [{ id: "o2-1", menuName: "ชาไทย", quantity: 1, unitPrice: "40.00", specialInstruction: "หวานน้อย", status: "preparing" }] })] }),
    bill(5, { totalCents: 18000, unpaidCents: 18000, unservedCount: 1, orders: [order("o5", { totalAmount: "180.00", deliveredAt: null })] }),
    bill(6, { totalCents: 7000, unpaidCents: 7000 }),
    bill(8, { paidCents: 4000, unpaidCents: 0, unpaidOrderIds: [], orders: [order("o8", { paymentStatus: "paid" })] }),
  ],
});

test("tiles show every table with derived status and totals", async () => {
  const server = shop(), page = board(server.fetch);
  try {
    const tree = await page.ready();
    for (const n of [1, 2, 3, 4, 5, 6, 7, 8]) assert.ok(tile(tree, n), `missing tile ${n}`);
    assert.match(text(tile(tree, 1)), /01/); assert.match(text(tile(tree, 1)), /ว่าง/);
    assert.match(text(tile(tree, 2)), /สั่งแล้ว รอครัว/);
    assert.match(text(tile(tree, 5)), /พร้อมเสิร์ฟ/); assert.match(text(tile(tree, 5)), /฿180/);
    assert.match(text(tile(tree, 6)), /รอจ่ายเงิน/);
    assert.match(text(tile(tree, 8)), /ปิดโต๊ะได้/);
    assert.equal(tile(tree, 5).props["aria-pressed"], true);
    assert.equal(tile(tree, 1).props["aria-pressed"], false);
    assert.ok(nodes(tree).filter(n => n.type === "button" && n.props["data-table"]).every(n => /min-h-28/.test(n.props.className)));
  } finally { page.dispose(); }
});

test("default selection is the ready table", async () => {
  const server = shop(), page = board(server.fetch);
  try { assert.match(text(await page.ready()), /โต๊ะ 05/); } finally { page.dispose(); }
});

test("panel primary action follows status", async () => {
  const server = shop(), page = board(server.fetch);
  try {
    let tree = await page.ready();
    await button(tree, "เสิร์ฟแล้ว · ครบออเดอร์นี้").props.onClick(); await flush();
    assert.deepEqual(server.calls.find(c => c.method === "PATCH"), { url: "/api/orders/o5", method: "PATCH", body: { delivered: true } });

    tile(page.render(), 1).props.onClick(); tree = page.render();
    await button(tree, "เปิดโต๊ะและสร้าง QR").props.onClick(); await flush();
    assert.deepEqual(server.calls.find(c => c.method === "POST" && c.url === "/api/tables").body, { action: "open_session", tableNumber: 1 });

    tile(page.render(), 6).props.onClick(); tree = page.render();
    button(tree, "รับเงิน ฿70.00").props.onClick(); tree = page.render();
    const radio = nodes(tree).find(n => n.type === "input" && n.props.value === "transfer"); radio.props.onChange(); tree = page.render();
    nodes(tree).find(n => n.type === "input" && n.props.type === "checkbox").props.onChange({ target: { checked: true } }); tree = page.render();
    await button(tree, "ยืนยันว่าได้รับเงินแล้ว").props.onClick(); await flush();
    assert.deepEqual(server.calls.find(c => c.url.includes("/payment")).body,
      { anchorOrderId: "o6", expectedOrderIds: ["o6"], expectedTotalCents: 7000, method: "transfer", receivedCents: 7000 });

    tile(page.render(), 8).props.onClick(); tree = page.render();
    await button(tree, "ปิดโต๊ะ").props.onClick(); await flush();
    assert.deepEqual(server.calls.filter(c => c.method === "POST" && c.url === "/api/tables").at(-1).body,
      { action: "close_session", tableNumber: 8, expectedSessionToken: "s8" });
  } finally { page.dispose(); }
});

test("frontdesk payment waits for fresh bill", async () => {
  const server = shop(), page = board(server.fetch);
  try {
    const tree = await page.ready();
    let release; server.billRead = new Promise(resolve => { release = resolve; });
    const serving = button(tree, "เสิร์ฟแล้ว · ครบออเดอร์นี้").props.onClick(); await flush();
    assert.equal(button(page.render(), "รับเงิน ฿180.00").props.disabled, true, "payment must wait for the reload");
    server.billRead = null; release(); await serving; await flush();
    assert.equal(button(page.render(), "รับเงิน ฿180.00").props.disabled, false);
  } finally { page.dispose(); }
});

test("cancel lives behind the order menu and needs a reason", async () => {
  const server = shop(), page = board(server.fetch);
  try {
    let tree = await page.ready();
    tile(tree, 2).props.onClick(); tree = page.render();
    assert.equal(button(tree, "ยกเลิกครั้งที่ 1"), undefined);
    button(tree, "⋯").props.onClick(); tree = page.render();
    button(tree, "ยกเลิกครั้งที่ 1").props.onClick(); tree = page.render();
    assert.equal(button(tree, "ยืนยันยกเลิกออเดอร์").props.disabled, true);
    nodes(tree).find(n => n.type === "textarea").props.onChange({ target: { value: "ลูกค้าเปลี่ยนใจ" } }); tree = page.render();
    await button(tree, "ยืนยันยกเลิกออเดอร์").props.onClick(); await flush();
    assert.deepEqual(server.calls.find(c => c.method === "PATCH").body, { status: "cancelled", cancellationReason: "ลูกค้าเปลี่ยนใจ" });
  } finally { page.dispose(); }
});

test("requests show on any table", async () => {
  const server = shop(); server.requests = [{ id: "r7", kind: "bill", tableNumber: 7, createdAt: at }];
  const page = board(server.fetch);
  try {
    let tree = await page.ready();
    assert.match(text(tile(tree, 7)), /ขอบิล/);
    assert.match(text(button(tree, "คำขอลูกค้า 1") ?? ""), /1/);
    tile(tree, 7).props.onClick(); tree = page.render();
    await button(tree, "ช่วยแล้ว").props.onClick(); await flush();
    assert.deepEqual(server.calls.find(c => c.method === "PATCH"), { url: "/api/service-requests/r7", method: "PATCH", body: { status: "resolved" } });
  } finally { page.dispose(); }
});

test("selected table follows refreshed data", async () => {
  const server = shop(), page = board(server.fetch);
  try {
    let tree = await page.ready();
    tile(tree, 2).props.onClick();
    server.tables = server.tables.map(t => t.tableNumber === 2 ? table(2) : t);
    server.bills = server.bills.filter(b => b.tableNumber !== 2);
    page.tick(); await flush(); tree = page.render();
    assert.match(text(tile(tree, 2)), /ว่าง/);
    assert.ok(button(tree, "เปิดโต๊ะและสร้าง QR"), "panel must show the now-free table");
  } finally { page.dispose(); }
});

test("empty floor points to settings", async () => {
  for (const canManageTables of [true, false]) {
    const server = floorServer({ tables: [], bills: [], canManageTables }), page = board(server.fetch);
    try {
      const tree = await page.ready();
      const link = nodes(tree).find(n => n.type === "Link" && n.props.href === "/dashboard/settings");
      if (canManageTables) assert.ok(link, "owner needs a way to set the table count");
      else { assert.equal(link, undefined); assert.match(text(tree), /เจ้าของร้าน/); }
    } finally { page.dispose(); }
  }
});

test("no noise text", async () => {
  const server = shop(), page = board(server.fetch);
  try {
    const tree = await page.ready();
    assert.doesNotMatch(text(tree), /อัปเดตทุก|อัปเดตล่าสุด/);
    assert.equal(nodes(tree).some(n => n.props["aria-label"] === "อัปเดตบิล"), false);
    assert.doesNotMatch(text(tree), /[๐-๙]/u);
  } finally { page.dispose(); }
});

test("panel stays on the chosen default when another table becomes ready", async () => {
  const server = shop(), page = board(server.fetch);
  try {
    assert.match(text(await page.ready()), /โต๊ะ 05/);
    server.bills = server.bills.map(b => b.tableNumber === 2 ? { ...b, unfinishedCount: 0, unservedCount: 1, orders: [order("o2", { deliveredAt: null })] } : b);
    page.tick(); await flush();
    const tree = page.render();
    assert.match(text(tile(tree, 2)), /พร้อมเสิร์ฟ/);
    assert.equal(tile(tree, 5).props["aria-pressed"], true, "selection must not jump to the newly ready table");
  } finally { page.dispose(); }
});

test("occupied tables are not labelled from missing bill data", async () => {
  const server = shop(); const ok = server.fetch;
  server.fetch = async (url, options) => url.startsWith("/api/bills?") ? Response.json({ success: false, error: "bills down" }, { status: 500 }) : ok(url, options);
  const page = board(server.fetch);
  try {
    const tree = await page.ready();
    assert.match(text(tile(tree, 8)), /กำลังตรวจบิล/);
    assert.doesNotMatch(text(tile(tree, 8)), /เปิดแล้ว ยังไม่สั่ง/);
    tile(tree, 8).props.onClick();
    assert.equal(button(page.render(), "ปิดโต๊ะ"), undefined, "closing needs a fresh bill");
    assert.match(text(page.render()), /ข้อมูลอาจไม่ล่าสุด/);
  } finally { page.dispose(); }
});

test("a refused close is shown as an action error, not as stale data", async () => {
  const server = shop(); const ok = server.fetch;
  server.fetch = async (url, options = {}) => url === "/api/tables" && options.method === "POST"
    ? Response.json({ success: false, error: "ยังปิดโต๊ะไม่ได้" }, { status: 409 }) : ok(url, options);
  const page = board(server.fetch);
  try {
    let tree = await page.ready();
    tile(tree, 8).props.onClick(); tree = page.render();
    await button(tree, "ปิดโต๊ะ").props.onClick(); await flush(); tree = page.render();
    assert.match(text(tree), /ยังปิดโต๊ะไม่ได้/);
    assert.match(text(tree), /ข้อมูลสด/);
  } finally { page.dispose(); }
});