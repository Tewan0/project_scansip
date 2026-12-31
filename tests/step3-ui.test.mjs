import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fixture } from "./helpers.mjs";

const root = path.resolve(import.meta.dirname, "..");
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");

function makeRuntime(role, overrides = {}, globals = {}) {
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
  const baseOverrides = {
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
    "@/components/ui/card": ui([
      "Card",
      "CardHeader",
      "CardTitle",
      "CardDescription",
      "CardContent",
      "CardFooter",
    ]),
    "@/components/ui/dialog": ui([
      "Dialog",
      "DialogContent",
      "DialogHeader",
      "DialogTitle",
      "DialogDescription",
      "DialogFooter",
    ]),
    "qrcode.react": { QRCodeSVG: "QRCodeSVG" },
    ...overrides,
  };

  const f = fixture(role, baseOverrides, {
    setInterval: () => 1,
    clearInterval() {},
    ...globals,
  });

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

const text = (node) =>
  typeof node === "string" || typeof node === "number"
    ? String(node)
    : Array.isArray(node)
      ? node.map(text).join("")
      : node?.props
        ? text(node.props.children)
        : "";

const nodes = (node) =>
  !node || typeof node !== "object"
    ? []
    : Array.isArray(node)
      ? node.flatMap(nodes)
      : [node, ...nodes(node.props?.children)];

const findButton = (tree, label) =>
  nodes(tree).find(
    (n) => (n.type === "Button" || n.type === "button") && text(n).trim() === label
  );

const findButtonIncluding = (tree, substr) =>
  nodes(tree).find(
    (n) => (n.type === "Button" || n.type === "button") && text(n).includes(substr)
  );

test("Step 3B: app/globals.css defines @media print thermal 58mm/80mm & QR rules", () => {
  const css = read("app/globals.css");
  assert.match(css, /@page\s*\{\s*margin:\s*4mm;\s*\}/);
  assert.match(css, /@media print\s*\{/);
  assert.match(css, /body\.scansip-printing\s*>\s*\*:not\(\.scansip-print-portal\)\s*\{\s*display:\s*none\s*!important;/);
  assert.match(css, /\.scansip-print-portal\s*\{/);
  assert.match(css, /\.scansip-paper-58\s*\{[^}]*width:\s*58mm\s*!important;/);
  assert.match(css, /\.scansip-paper-80\s*\{[^}]*width:\s*80mm\s*!important;/);
  assert.match(css, /\.no-print\s*\{\s*display:\s*none\s*!important;/);
});

test("Step 3B: PrintSheetDialog renders receipt, kitchen ticket, and table QR card and triggers window.print lifecycle", () => {
  const storage = new Map();
  const bodyClasses = new Set();
  const winListeners = new Map();
  let printCalls = 0;
  let portalCalls = 0;

  const win = {
    localStorage: {
      getItem: (k) => storage.get(k) ?? null,
      setItem: (k, v) => storage.set(k, v),
    },
    addEventListener: (name, fn) => winListeners.set(name, fn),
    removeEventListener: (name) => winListeners.delete(name),
    print: () => {
      printCalls++;
    },
  };
  const doc = {
    body: {
      classList: {
        add: (c) => bodyClasses.add(c),
        remove: (c) => bodyClasses.delete(c),
      },
    },
  };

  const rt = makeRuntime(
    "cashier",
    {
      "react-dom": {
        createPortal: (node) => {
          portalCalls++;
          return node;
        },
      },
    },
    { window: win, document: doc }
  );

  try {
    const { PrintSheetDialog } = rt.f.load("components/print-sheet.tsx");

    // 1) Receipt with active & cancelled orders + cash & transfer payments
    const receiptJob = {
      kind: "receipt",
      storeName: "ScanSip Roasters",
      storeAddress: "88 ถ.สาทร กรุงเทพฯ",
      storeContactPhone: "02-999-8888",
      bill: {
        id: "bill-1",
        number: "B04-1234",
        tableNumber: 4,
        current: true,
        openedAt: "2026-11-22T07:00:00Z",
        firstOrderedAt: "2026-11-22T07:05:00Z",
        lastOrderedAt: "2026-11-22T07:10:00Z",
        totalCents: 18500,
        paidCents: 18500,
        unpaidCents: 0,
        refundedCents: 0,
        unfinishedCount: 0,
        unservedCount: 0,
        unpaidOrderIds: [],
        anchorOrderId: "o1",
        orders: [
          {
            id: "o1",
            orderNumber: "#O1",
            status: "completed",
            paymentStatus: "paid",
            totalAmount: "185.00",
            customerNote: null,
            createdAt: "2026-11-22T07:05:00Z",
            servingRequired: true,
            deliveredAt: "2026-11-22T07:12:00Z",
            cancelledBy: null,
            cancelledByLabel: null,
            cancelledAt: null,
            cancellationReason: null,
            items: [
              { id: "i1", menuName: "ลาเต้เย็น", quantity: 2, unitPrice: "65.00", specialInstruction: "หวานน้อย", status: "ready" },
              { id: "i2", menuName: "ครัวซองต์", quantity: 1, unitPrice: "55.00", specialInstruction: null, status: "ready" },
            ],
          },
          {
            id: "o2",
            orderNumber: "#O2",
            status: "cancelled",
            paymentStatus: "unpaid",
            totalAmount: "90.00",
            customerNote: null,
            createdAt: "2026-11-22T07:06:00Z",
            servingRequired: true,
            deliveredAt: null,
            cancelledBy: "u1",
            cancelledByLabel: "staff",
            cancelledAt: "2026-11-22T07:07:00Z",
            cancellationReason: "ยกเลิก",
            items: [
              { id: "i3", menuName: "เมนูที่ถูกยกเลิก", quantity: 1, unitPrice: "90.00", specialInstruction: null, status: "pending" },
            ],
          },
        ],
        payments: [
          { id: "p1", method: "cash", amountCents: 10000, receivedCents: 20000, changeCents: 10000, transferRef: null, createdAt: "2026-11-22T07:15:00Z" },
          { id: "p2", method: "transfer", amountCents: 8500, receivedCents: 8500, changeCents: 0, transferRef: "SLIP-998877", createdAt: "2026-11-22T07:16:00Z" },
        ],
      },
    };

    let tree = expand(
      rt.render(() => PrintSheetDialog({ job: receiptJob, onClose() {} })),
      new Set(["PrintSheetContent"])
    );
    const receiptText = text(tree);
    assert.match(receiptText, /ScanSip Roasters/);
    assert.match(receiptText, /88 ถ\.สาทร กรุงเทพฯ/);
    assert.match(receiptText, /02-999-8888/);
    assert.match(receiptText, /ใบเสร็จรับเงิน/);
    assert.match(receiptText, /B04-1234/);
    assert.match(receiptText, /2 × ลาเต้เย็น/);
    assert.match(receiptText, /฿130\.00/);
    assert.match(receiptText, /฿185\.00/);
    assert.match(receiptText, /฿200\.00/);
    assert.match(receiptText, /฿100\.00/);
    assert.match(receiptText, /SLIP-998877/);
    assert.match(receiptText, /ขอบคุณที่ใช้บริการ/);
    assert.equal(receiptText.includes("เมนูที่ถูกยกเลิก"), false, "cancelled items must not print on receipt");
    assert.ok(portalCalls > 0, "portal should mount while job is active");

    // Toggle paper width 58mm -> persisted to localStorage
    findButton(tree, "กระดาษ 58mm").props.onClick();
    assert.equal(storage.get("scansip_print_width"), "58");
    tree = expand(
      rt.render(() => PrintSheetDialog({ job: receiptJob, onClose() {} })),
      new Set(["PrintSheetContent"])
    );
    assert.ok(
      nodes(tree).some((n) => typeof n.props?.className === "string" && n.props.className.includes("scansip-paper-58"))
    );

    // Trigger print -> adds scansip-printing, calls window.print, cleans up on afterprint
    findButton(tree, "พิมพ์เลย").props.onClick();
    assert.equal(printCalls, 1);
    assert.equal(bodyClasses.has("scansip-printing"), true);
    winListeners.get("afterprint")?.();
    assert.equal(bodyClasses.has("scansip-printing"), false);

    // 2) Kitchen ticket
    const kitchenJob = {
      kind: "kitchen",
      storeName: "ScanSip Roasters",
      order: {
        id: "ord-1",
        orderNumber: "#K101",
        billNumber: "B07-XYZ",
        tableNumber: 7,
        createdAt: "2026-11-22T07:05:00Z",
        customerNote: "แพ้ถั่วลิสง",
        items: [
          { id: "k1", menuName: "มัทฉะลาเต้", quantity: 3, specialInstruction: "ไม่ใส่น้ำแข็ง" },
        ],
      },
    };
    tree = expand(
      rt.render(() => PrintSheetDialog({ job: kitchenJob, onClose() {} })),
      new Set(["PrintSheetContent"])
    );
    const kitchenText = text(tree);
    assert.match(kitchenText, /ใบออเดอร์ครัว \/ บาร์/);
    assert.match(kitchenText, /โต๊ะ 7/);
    assert.match(kitchenText, /#K101/);
    assert.match(kitchenText, /3 × มัทฉะลาเต้/);
    assert.match(kitchenText, /ไม่ใส่น้ำแข็ง/);
    assert.match(kitchenText, /แพ้ถั่วลิสง/);

    // 3) Table QR Card
    const qrJob = {
      kind: "qr",
      storeName: "ScanSip Roasters",
      tableNumber: 12,
      orderingUrl: "https://scansip.test/r/roasters/table/12?token=qr-abc",
      expiryText: "QR ใช้ได้ถึง 23 พ.ย. 14:00 น.",
    };
    tree = expand(
      rt.render(() => PrintSheetDialog({ job: qrJob, onClose() {} })),
      new Set(["PrintSheetContent"])
    );
    const qrText = text(tree);
    assert.match(qrText, /ScanSip Roasters/);
    assert.match(qrText, /โต๊ะ 12/);
    assert.match(qrText, /สแกน QR เพื่อดูเมนูและสั่งอาหาร/);
    assert.match(qrText, /QR ใช้ได้ถึง 23 พ\.ย\. 14:00 น\./);
    const qrSvg = nodes(tree).find((n) => n.type === "QRCodeSVG");
    assert.ok(qrSvg);
    assert.equal(qrSvg.props.size, 200);
    assert.equal(qrSvg.props.level, "M");
    assert.equal(qrSvg.props.fgColor, "#000000");
    assert.equal(qrSvg.props.bgColor, "#ffffff");
    assert.equal(qrSvg.props.value, qrJob.orderingUrl);
  } finally {
    rt.dispose();
  }
});

test("Step 3B: MenuAvailabilityDrawer loads /api/menu and PATCHes strictly { isAvailable: boolean }", async () => {
  const calls = [];
  const menuList = [
    { id: "m1", name: "อเมริกาโน่", price: "60.00", isAvailable: true, categoryId: "c1", category: { id: "c1", name: "กาแฟ", sortOrder: 0 } },
    { id: "m2", name: "เค้กส้ม", price: "85.00", isAvailable: false, categoryId: "c2", category: { id: "c2", name: "เบเกอรี่", sortOrder: 1 } },
  ];

  const rt = makeRuntime(
    "kitchen",
    {},
    {
      fetch: async (url, options = {}) => {
        const body = options.body ? JSON.parse(options.body) : undefined;
        calls.push({ url, method: options.method || "GET", body, cache: options.cache });
        if (options.method === "PATCH") {
          return Response.json({ success: true, data: { id: "m1", isAvailable: body.isAvailable } });
        }
        return Response.json({ success: true, data: menuList });
      },
    }
  );

  try {
    const { MenuAvailabilityDrawer } = rt.f.load("components/menu-availability-drawer.tsx");
    const render = () => rt.render(() => MenuAvailabilityDrawer({ open: true, onOpenChange() {} }));

    render();
    await rt.flushEffects();
    let tree = render();

    assert.equal(calls[0].url, "/api/menu");
    assert.equal(calls[0].cache, "no-store");
    assert.match(text(tree), /อเมริกาโน่/);
    assert.match(text(tree), /มีจำหน่าย/);
    assert.match(text(tree), /เค้กส้ม/);
    assert.match(text(tree), /หมดชั่วคราว/);

    // Filter sold out only
    findButtonIncluding(tree, "หมดชั่วคราว (1)").props.onClick();
    tree = render();
    assert.equal(text(tree).includes("อเมริกาโน่"), false);
    assert.match(text(tree), /เค้กส้ม/);

    // Back to all and toggle m1 -> strictly { isAvailable: false }
    findButtonIncluding(tree, "ทั้งหมด (2)").props.onClick();
    tree = render();
    const toggleBtn = nodes(tree).find(
      (n) => n.type === "Button" && n.props["aria-label"] === "ปิดขายชั่วคราว อเมริกาโน่"
    );
    assert.ok(toggleBtn);
    assert.match(toggleBtn.props.className, /min-h-11/);
    toggleBtn.props.onClick();
    await new Promise((r) => setTimeout(r, 15));

    const patchCall = calls.find((c) => c.method === "PATCH");
    assert.equal(patchCall.url, "/api/menu/m1");
    assert.deepEqual(patchCall.body, { isAvailable: false });
    assert.deepEqual(Object.keys(patchCall.body), ["isAvailable"]);
    tree = render();
    assert.match(text(tree), /หมดชั่วคราว \(2\)/);
  } finally {
    rt.dispose();
  }
});

test("Step 3B: CategoryManagerDialog creates, renames, reorders, and deletes categories with onChanged sync", async () => {
  const calls = [];
  let changedCalls = 0;
  const initialCategories = [
    { id: "c1", name: "กาแฟ", sortOrder: 1 },
    { id: "c2", name: "เบเกอรี่", sortOrder: 2 },
  ];

  const rt = makeRuntime(
    "owner",
    {},
    {
      fetch: async (url, options = {}) => {
        const body = options.body ? JSON.parse(options.body) : undefined;
        calls.push({ url, method: options.method || "GET", body });
        if (options.method === "POST") {
          return Response.json(
            { success: true, data: { id: "c3", name: body.name, sortOrder: body.sortOrder } },
            { status: 201 }
          );
        }
        if (options.method === "PATCH") {
          const id = url.split("/").at(-1);
          const existing = [...initialCategories, { id: "c3", name: "ชา", sortOrder: 3 }].find(
            (c) => c.id === id
          );
          return Response.json({
            success: true,
            data: { ...existing, ...body },
          });
        }
        if (options.method === "DELETE") {
          return Response.json({ success: true, data: { id: url.split("/").at(-1) } });
        }
        return Response.json({ success: true });
      },
    }
  );

  try {
    const { CategoryManagerDialog } = rt.f.load("components/category-manager-dialog.tsx");
    const render = () =>
      rt.render(() =>
        CategoryManagerDialog({
          open: true,
          onOpenChange() {},
          categories: initialCategories,
          onChanged() {
            changedCalls++;
          },
        })
      );

    let tree = render();
    assert.match(text(tree), /กาแฟ/);
    assert.match(text(tree), /เบเกอรี่/);

    // 1) Create new category (POST)
    const addInput = nodes(tree).find((n) => n.props?.["aria-label"] === "ชื่อหมวดหมู่ใหม่");
    addInput.props.onChange({ target: { value: "ชา" } });
    tree = render();
    const form = nodes(tree).find((n) => n.type === "form");
    await form.props.onSubmit({ preventDefault() {} });
    assert.equal(calls[0].method, "POST");
    assert.equal(calls[0].url, "/api/categories");
    assert.deepEqual(calls[0].body, { name: "ชา", sortOrder: 3 });
    assert.equal(changedCalls, 1);

    // 2) Rename category c1 (PATCH { name })
    tree = render();
    nodes(tree).find((n) => n.props?.["aria-label"] === "แก้ไขชื่อ กาแฟ").props.onClick();
    tree = render();
    nodes(tree)
      .find((n) => n.props?.["aria-label"] === "ชื่อใหม่ของหมวดหมู่ กาแฟ")
      .props.onChange({ target: { value: "กาแฟสด" } });
    tree = render();
    findButton(tree, "บันทึก").props.onClick();
    await new Promise((r) => setTimeout(r, 15));
    const renameCall = calls.find((c) => c.method === "PATCH" && c.url === "/api/categories/c1");
    assert.deepEqual(renameCall.body, { name: "กาแฟสด" });
    assert.equal(changedCalls, 2);

    // 3) Reorder c2 up (PATCH { sortOrder })
    tree = render();
    nodes(tree)
      .find((n) => n.props?.["aria-label"] === "เลื่อนขึ้น เบเกอรี่")
      .props.onClick();
    await new Promise((r) => setTimeout(r, 15));
    const reorderCalls = calls.filter((c) => c.method === "PATCH" && "sortOrder" in c.body);
    assert.equal(reorderCalls.length, 2);
    assert.equal(changedCalls, 3);

    // 4) Delete c3 with inline confirmation note (DELETE)
    tree = render();
    nodes(tree).find((n) => n.props?.["aria-label"] === "ลบหมวดหมู่ ชา").props.onClick();
    tree = render();
    assert.match(text(tree), /เมนูในหมวดนี้จะไม่ถูกลบ แค่เปลี่ยนเป็นไม่ระบุหมวดหมู่/);
    findButton(tree, "ยืนยันลบหมวดหมู่").props.onClick();
    await new Promise((r) => setTimeout(r, 15));
    const deleteCall = calls.find((c) => c.method === "DELETE");
    assert.equal(deleteCall.url, "/api/categories/c3");
    assert.equal(changedCalls, 4);
    tree = render();
    assert.equal(text(tree).includes("ชา"), false);
  } finally {
    rt.dispose();
  }
});

test("Step 3B: OrderBoard supports offline banner, audio unlock banner, 10s Undo recall, served-tab recall, 86ing drawer, and kitchen print", async () => {
  const patches = [];
  let resumeCalls = 0;
  class LockedAudioContext {
    constructor() {
      this.state = "suspended";
      this.currentTime = 0;
      this.destination = {};
      this.listeners = new Map();
    }
    addEventListener(type, fn) {
      if (!this.listeners.has(type)) this.listeners.set(type, new Set());
      this.listeners.get(type).add(fn);
    }
    removeEventListener(type, fn) {
      this.listeners.get(type)?.delete(fn);
    }
    async resume() {
      resumeCalls++;
      this.state = "running";
      for (const fn of this.listeners.get("statechange") ?? []) fn();
    }
    createOscillator() {
      return { type: "sine", frequency: { setValueAtTime() {} }, connect() {}, start() {}, stop() {} };
    }
    createGain() {
      return { gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect() {} };
    }
  }

  let online = false;
  const orderList = [
    {
      id: "ord-active",
      orderNumber: "#A1",
      billNumber: "B01",
      tableNumber: 3,
      status: "preparing",
      deliveredAt: null,
      createdAt: new Date(Date.now() - 120_000).toISOString(),
      customerNote: "ไม่ใส่ผัก",
      items: [{ id: "item-1", menuName: "ข้าวผัด", quantity: 1, specialInstruction: null, status: "preparing" }],
    },
    {
      id: "ord-served-undelivered",
      orderNumber: "#S1",
      billNumber: "B02",
      tableNumber: 5,
      status: "served",
      deliveredAt: null,
      createdAt: new Date(Date.now() - 240_000).toISOString(),
      customerNote: null,
      items: [{ id: "item-2", menuName: "ลาเต้", quantity: 1, specialInstruction: null, status: "ready" }],
    },
    {
      id: "ord-served-delivered",
      orderNumber: "#S2",
      billNumber: "B03",
      tableNumber: 6,
      status: "served",
      deliveredAt: new Date().toISOString(),
      createdAt: new Date(Date.now() - 300_000).toISOString(),
      customerNote: null,
      items: [{ id: "item-3", menuName: "ชาไทย", quantity: 1, specialInstruction: null, status: "ready" }],
    },
  ];

  const rt = makeRuntime(
    "kitchen",
    {
      "@/components/bill-board": { BillBoard: "BillBoard" },
      "@/components/menu-availability-drawer": { MenuAvailabilityDrawer: "MenuAvailabilityDrawer" },
      "@/components/print-sheet": { PrintSheetDialog: "PrintSheetDialog" },
    },
    {
      window: {
        AudioContext: LockedAudioContext,
        addEventListener() {},
        removeEventListener() {},
      },
      navigator: {
        get onLine() {
          return online;
        },
      },
      fetch: async (url, options = {}) => {
        if (options.method === "PATCH") {
          patches.push({ url, body: JSON.parse(options.body) });
          return Response.json({ success: true, data: { id: url.split("/").at(-1), status: "preparing" } });
        }
        return Response.json({ success: true, store: { name: "Test Kitchen" }, data: orderList });
      },
    }
  );

  try {
    const sound = rt.f.load("lib/sound-effects.ts");
    sound.resetSharedAudioContextForTest();
    const { OrderBoard } = rt.f.load("components/order-board.tsx");
    const render = () =>
      rt.render(() => {
        const tree = OrderBoard({ mode: "kitchen" });
        return tree.type(tree.props);
      });

    render();
    await rt.flushEffects();
    let tree = render();

    // Offline badge & alert banner
    assert.match(text(tree), /ออฟไลน์/);
    assert.match(text(tree), /การเชื่อมต่อขาดหาย/);
    assert.equal(text(tree).includes("ข้อมูลสด"), false);

    // Locked audio unlock banner
    const unlockBtn = findButton(tree, "แตะเพื่อเปิดเสียงเตือนออเดอร์ใหม่");
    assert.ok(unlockBtn, "locked audio unlock button must render");
    assert.match(unlockBtn.props.className, /min-h-11/);
    await unlockBtn.props.onClick();
    assert.equal(resumeCalls, 1);

    // Back online
    online = true;
    tree = render();
    assert.match(text(tree), /ข้อมูลสด/);
    assert.equal(findButton(tree, "แตะเพื่อเปิดเสียงเตือนออเดอร์ใหม่"), undefined);

    // 86ing drawer trigger & kitchen print trigger
    findButton(tree, "ปิดเมนูหมด (86)").props.onClick();
    tree = render();
    assert.equal(nodes(tree).find((n) => n.type === "MenuAvailabilityDrawer").props.open, true);

    findButton(tree, "พิมพ์ใบครัว").props.onClick();
    tree = render();
    const printDialog = nodes(tree).find((n) => n.type === "PrintSheetDialog");
    assert.equal(printDialog.props.job.kind, "kitchen");
    assert.equal(printDialog.props.job.order.id, "ord-active");

    // Bump item to ready -> Undo bar appears -> clicking Undo sends recall with itemId
    await findButton(tree, "เสร็จ").props.onClick();
    tree = render();
    const undoBtn = findButton(tree, "ดึงกลับไปทำ (Undo)");
    assert.ok(undoBtn, "10s undo button must appear after bumping item to ready");
    await undoBtn.props.onClick();
    assert.deepEqual(patches.at(-1), {
      url: "/api/orders/ord-active",
      body: { recall: true, itemId: "item-1" },
    });

    // Switch to "ทำเสร็จแล้ว" tab -> recall button appears ONLY on undelivered served ticket
    findButton(tree, "ทำเสร็จแล้ว").props.onClick();
    tree = render();
    const tickets = nodes(tree).filter((n) => n.props?.["data-order"]);
    const undeliveredTicket = tickets.find((t) => t.props["data-order"] === "ord-served-undelivered");
    const deliveredTicket = tickets.find((t) => t.props["data-order"] === "ord-served-delivered");
    const servedRecallBtn = findButton(undeliveredTicket, "ดึงกลับไปทำ");
    assert.ok(servedRecallBtn, "undelivered served order must have recall button");
    assert.match(servedRecallBtn.props.className, /min-h-11/);
    assert.equal(findButton(deliveredTicket, "ดึงกลับไปทำ"), undefined, "delivered order must not have recall button");
    await servedRecallBtn.props.onClick();
    assert.deepEqual(patches.at(-1), {
      url: "/api/orders/ord-served-undelivered",
      body: { recall: true },
    });
  } finally {
    rt.dispose();
  }
});

test("Step 3B: FrontdeskBoard supports offline status, audio unlock, ready-to-serve chime, 86ing, renew_qr, QR/receipt print, and cashier quick-tender", async () => {
  const calls = [];
  let online = false;
  let oscillatorStarts = 0;

  class MockAudioContext {
    constructor() {
      this.state = "suspended";
      this.currentTime = 0;
      this.destination = {};
      this.listeners = new Map();
    }
    addEventListener(type, fn) {
      if (!this.listeners.has(type)) this.listeners.set(type, new Set());
      this.listeners.get(type).add(fn);
    }
    removeEventListener(type, fn) {
      this.listeners.get(type)?.delete(fn);
    }
    async resume() {
      this.state = "running";
      for (const fn of this.listeners.get("statechange") ?? []) fn();
    }
    createOscillator() {
      return {
        type: "sine",
        frequency: { setValueAtTime() {} },
        connect() {},
        start() {
          oscillatorStarts++;
        },
        stop() {},
      };
    }
    createGain() {
      return { gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect() {} };
    }
  }

  const at = "2026-11-22T07:00:00Z";
  const tables = [
    {
      id: "t1",
      tableNumber: 1,
      status: "occupied",
      currentSessionToken: "sess-1",
      currentQrToken: "qr-1",
      qrExpiresAt: "2099-01-01T00:00:00Z",
      sessionStartedAt: at,
    },
    {
      id: "t2",
      tableNumber: 2,
      status: "occupied",
      currentSessionToken: "sess-2",
      currentQrToken: "qr-2",
      qrExpiresAt: "2020-01-01T00:00:00Z",
      sessionStartedAt: at,
    },
  ];
  let bills = [
    {
      id: "b1",
      number: "B01-AAA",
      tableNumber: 1,
      current: true,
      openedAt: at,
      firstOrderedAt: at,
      lastOrderedAt: at,
      totalCents: 18000,
      paidCents: 0,
      unpaidCents: 18000,
      refundedCents: 0,
      unfinishedCount: 1,
      unservedCount: 1,
      unpaidOrderIds: ["o1"],
      anchorOrderId: "o1",
      orders: [
        {
          id: "o1",
          orderNumber: "#O1",
          status: "preparing",
          paymentStatus: "unpaid",
          totalAmount: "180.00",
          customerNote: null,
          createdAt: at,
          servingRequired: true,
          deliveredAt: null,
          cancelledBy: null,
          cancelledByLabel: null,
          cancelledAt: null,
          cancellationReason: null,
          items: [{ id: "o1-1", menuName: "มัทฉะ", quantity: 2, unitPrice: "90.00", specialInstruction: null, status: "preparing" }],
        },
      ],
      payments: [],
    },
  ];

  const ticks = [];
  const rt = makeRuntime(
    "cashier",
    {
      "@/components/menu-availability-drawer": { MenuAvailabilityDrawer: "MenuAvailabilityDrawer" },
      "@/components/print-sheet": { PrintSheetDialog: "PrintSheetDialog" },
    },
    {
      window: {
        location: { origin: "https://scansip.test" },
        AudioContext: MockAudioContext,
        addEventListener() {},
        removeEventListener() {},
      },
      navigator: {
        get onLine() {
          return online;
        },
      },
      setInterval: (fn) => {
        ticks.push(fn);
        return ticks.length;
      },
      clearInterval() {},
      fetch: async (url, options = {}) => {
        const body = options.body ? JSON.parse(options.body) : undefined;
        calls.push({ url, method: options.method || "GET", body });
        if (url === "/api/tables" && !options.method) {
          return Response.json({
            success: true,
            data: tables,
            store: {
              slug: "cafe-a",
              name: "Cafe A",
              address: "99 ถ.สุขุมวิท",
              contactPhone: "081-234-5678",
            },
            canManageTables: false,
          });
        }
        if (url === "/api/tables" && options.method === "POST") {
          const target = tables.find((t) => t.tableNumber === body.tableNumber);
          const updated = {
            ...target,
            currentQrToken: "qr-renewed",
            qrExpiresAt: "2099-02-01T00:00:00Z",
          };
          return Response.json({ success: true, data: updated });
        }
        if (url.startsWith("/api/bills?")) {
          return Response.json({
            success: true,
            data: bills,
            store: { name: "Cafe A", address: "99 ถ.สุขุมวิท", contactPhone: "081-234-5678" },
            currentCount: bills.length,
            historyCount: 0,
            pageCount: 1,
            page: 1,
          });
        }
        if (url === "/api/service-requests") {
          return Response.json({ success: true, data: [] });
        }
        return Response.json({ success: true });
      },
    }
  );

  try {
    const sound = rt.f.load("lib/sound-effects.ts");
    sound.resetSharedAudioContextForTest();
    const { FrontdeskBoard } = rt.f.load("components/frontdesk-board.tsx");
    const render = () => rt.render(() => FrontdeskBoard());

    render();
    await rt.flushEffects();
    render();
    await rt.flushEffects();
    let tree = render();

    // Offline indicator + alert + audio unlock banner
    assert.match(text(tree), /ออฟไลน์/);
    assert.match(text(tree), /การเชื่อมต่อขาดหาย/);
    const unlockBtn = findButton(tree, "แตะเพื่อเปิดเสียงเตือน");
    assert.ok(unlockBtn);
    unlockBtn.props.onClick();
    await new Promise((r) => setTimeout(r, 15));
    online = true;
    tree = render();
    assert.equal(oscillatorStarts, 0, "initial load must not chime");

    // Table 1 transitions from cooking -> ready on refresh -> ready chime fires!
    bills = [
      {
        ...bills[0],
        unfinishedCount: 0,
        unservedCount: 1,
        orders: [{ ...bills[0].orders[0], status: "served", deliveredAt: null }],
      },
    ];
    ticks.forEach((fn) => fn());
    await new Promise((r) => setTimeout(r, 15));
    render();
    await rt.flushEffects();
    tree = render();
    assert.ok(oscillatorStarts > 0, "entering ready status must trigger two-tone chime");

    // 86ing drawer button
    findButton(tree, "ปิดเมนูหมด (86)").props.onClick();
    tree = render();
    assert.equal(nodes(tree).find((n) => n.type === "MenuAvailabilityDrawer").props.open, true);

    // Receipt print button on selected bill panel
    findButton(tree, "พิมพ์ใบเสร็จ").props.onClick();
    tree = render();
    let printDialog = nodes(tree).find((n) => n.type === "PrintSheetDialog");
    assert.equal(printDialog.props.job.kind, "receipt");
    assert.equal(printDialog.props.job.storeName, "Cafe A");
    assert.equal(printDialog.props.job.storeAddress, "99 ถ.สุขุมวิท");
    assert.equal(printDialog.props.job.storeContactPhone, "081-234-5678");

    // Quick-tender buttons inside cash payment dialog
    findButton(tree, "รับเงิน ฿180.00").props.onClick();
    tree = render();
    assert.ok(findButton(tree, "พอดี"));
    assert.ok(findButton(tree, "฿200"));
    assert.ok(findButton(tree, "฿500"));
    assert.ok(findButton(tree, "฿1,000"));
    findButton(tree, "฿500").props.onClick();
    tree = render();
    assert.match(text(tree), /เงินทอน ฿320\.00/);
    findButton(tree, "พอดี").props.onClick();
    tree = render();
    assert.match(text(tree), /เงินทอน ฿0\.00/);
    findButton(tree, "ย้อนกลับ").props.onClick();
    tree = render();

    // QR Dialog: active table -> print QR card + renew_qr
    findButton(tree, "ดู QR").props.onClick();
    tree = render();
    const renewBtn = findButton(tree, "ออก QR ใหม่");
    assert.ok(renewBtn, "active QR dialog must show renew_qr button");
    renewBtn.props.onClick();
    await new Promise((r) => setTimeout(r, 15));
    const renewCall = calls.find((c) => c.method === "POST" && c.body?.action === "renew_qr");
    assert.deepEqual(renewCall.body, {
      action: "renew_qr",
      tableNumber: 1,
      expectedQrToken: "qr-1",
    });

    tree = render();
    findButton(tree, "พิมพ์ป้าย QR โต๊ะ").props.onClick();
    tree = render();
    printDialog = nodes(tree).find((n) => n.type === "PrintSheetDialog");
    assert.equal(printDialog.props.job.kind, "qr");
    assert.equal(printDialog.props.job.tableNumber, 1);

    // Expired table 2 -> QR Dialog still allows renew_qr immediately
    nodes(tree).find((n) => n.type === "button" && n.props["data-table"] === 2).props.onClick();
    tree = render();
    findButton(tree, "ดู QR").props.onClick();
    tree = render();
    assert.match(text(tree), /ออก QR ใหม่/);
    findButton(tree, "ออก QR ใหม่").props.onClick();
    await new Promise((r) => setTimeout(r, 15));
    const expiredRenew = calls.filter((c) => c.method === "POST" && c.body?.action === "renew_qr").at(-1);
    assert.deepEqual(expiredRenew.body, {
      action: "renew_qr",
      tableNumber: 2,
      expectedQrToken: "qr-2",
    });
  } finally {
    rt.dispose();
  }
});

test("Step 3B: BillBoard exposes receipt print in both live and history views and CustomerSessionPanel shows offline notice", async () => {
  const sampleBill = {
    id: "bill-x",
    number: "B09-TEST",
    tableNumber: 9,
    current: false,
    openedAt: "2026-11-22T07:00:00Z",
    firstOrderedAt: "2026-11-22T07:00:00Z",
    lastOrderedAt: "2026-11-22T07:05:00Z",
    totalCents: 12000,
    paidCents: 12000,
    unpaidCents: 0,
    refundedCents: 0,
    unfinishedCount: 0,
    unservedCount: 0,
    unpaidOrderIds: [],
    anchorOrderId: "ox",
    orders: [
      {
        id: "ox",
        orderNumber: "#OX",
        status: "completed",
        paymentStatus: "paid",
        totalAmount: "120.00",
        customerNote: null,
        createdAt: "2026-11-22T07:00:00Z",
        servingRequired: true,
        deliveredAt: "2026-11-22T07:10:00Z",
        cancelledBy: null,
        cancelledByLabel: null,
        cancelledAt: null,
        cancellationReason: null,
        items: [{ id: "ix", menuName: "ชาเขียว", quantity: 2, unitPrice: "60.00", specialInstruction: null, status: "ready" }],
      },
    ],
    payments: [],
  };

  for (const mode of ["live", "history"]) {
    const rt = makeRuntime(
      "cashier",
      {
        "@/components/print-sheet": { PrintSheetDialog: "PrintSheetDialog" },
      },
      {
        fetch: async () =>
          Response.json({
            success: true,
            data: [{ ...sampleBill, current: mode === "live" }],
            store: { name: "History Cafe", address: null, contactPhone: null },
            currentCount: 1,
            historyCount: 1,
            pageCount: 1,
            page: 1,
          }),
      }
    );
    try {
      const { BillBoard } = rt.f.load("components/bill-board.tsx");
      const render = () => rt.render(() => BillBoard({ mode }));
      render();
      await rt.flushEffects();
      let tree = render();
      const printBtn = findButton(tree, "พิมพ์ใบเสร็จ");
      assert.ok(printBtn, `BillBoard (${mode}) must render receipt print button`);
      assert.match(printBtn.props.className, /min-h-11/);
      printBtn.props.onClick();
      tree = render();
      const printDialog = nodes(tree).find((n) => n.type === "PrintSheetDialog");
      assert.equal(printDialog.props.job.kind, "receipt");
      assert.equal(printDialog.props.job.storeName, "History Cafe");
      assert.equal(printDialog.props.job.bill.id, "bill-x");
    } finally {
      rt.dispose();
    }
  }

  // CustomerSessionPanel offline status notice
  const rtCust = makeRuntime(
    "anonymous",
    {},
    {
      navigator: { onLine: false },
      fetch: async () => Response.json({ success: true, data: { orders: [], requests: [] } }),
    }
  );
  try {
    const { CustomerSessionPanel } = rtCust.f.load("components/customer-session-panel.tsx");
    const render = () =>
      rtCust.render(() =>
        CustomerSessionPanel({
          storeSlug: "cafe-a",
          tableNumber: "1",
          sessionToken: "round-a",
          enabled: true,
          refreshKey: 0,
          onSessionExpired() {},
          promptPayNumber: null,
        })
      );
    render();
    await rtCust.flushEffects();
    const tree = render();
    assert.match(
      text(tree),
      /อุปกรณ์ออฟไลน์ — การอัปเดตสถานะออเดอร์หยุดชั่วคราวจนกว่าจะเชื่อมต่ออินเทอร์เน็ต/
    );
  } finally {
    rtCust.dispose();
  }
});

test("Step 3B: quickTenderOptions deduplicates exact amounts and scales for large bills", () => {
  const rt = makeRuntime("cashier");
  try {
    const { quickTenderOptions } = rt.f.load("hooks/use-bills.tsx");
    assert.deepEqual(
      JSON.parse(JSON.stringify(quickTenderOptions(7000).map((o) => [o.label, o.value]))),
      [
        ["พอดี", "70.00"],
        ["฿100", "100.00"],
        ["฿500", "500.00"],
        ["฿1,000", "1000.00"],
      ]
    );
    assert.deepEqual(
      JSON.parse(JSON.stringify(quickTenderOptions(10000).map((o) => [o.label, o.value]))),
      [
        ["พอดี", "100.00"],
        ["฿500", "500.00"],
        ["฿1,000", "1000.00"],
      ]
    );
    assert.deepEqual(
      JSON.parse(JSON.stringify(quickTenderOptions(135000).map((o) => [o.label, o.value]))),
      [
        ["พอดี", "1350.00"],
        ["฿1,400", "1400.00"],
        ["฿1,500", "1500.00"],
        ["฿2,000", "2000.00"],
      ]
    );
  } finally {
    rt.dispose();
  }
});

test("Step 3B: /dashboard/menu wires จัดการหมวดหมู่ button to CategoryManagerDialog and reloads on change", async () => {
  let menuFetches = 0;
  let catFetches = 0;
  const rt = makeRuntime(
    "owner",
    {
      "next/dynamic": { default: () => "EditMenuItemModal" },
      "@/app/actions/menu": { deleteMenuItem: async () => ({ success: true }) },
      "@/components/safe-image": { SafeImage: "SafeImage" },
      "@/components/category-manager-dialog": { CategoryManagerDialog: "CategoryManagerDialog" },
      "@/components/ui/label": { Label: "Label" },
      "@/components/ui/skeleton": { Skeleton: "Skeleton" },
    },
    {
      fetch: async (url) => {
        if (url === "/api/menu") {
          menuFetches++;
          return Response.json({ success: true, data: [] });
        }
        if (url === "/api/categories") {
          catFetches++;
          return Response.json({
            success: true,
            data: [{ id: "c1", name: "กาแฟ", sortOrder: 0 }],
          });
        }
        throw new Error("Unexpected fetch: " + url);
      },
    }
  );
  try {
    const MenuPage = rt.f.load("app/dashboard/menu/page.tsx").default;
    const render = () => rt.render(() => MenuPage());
    render();
    await rt.flushEffects();
    let tree = render();
    assert.equal(menuFetches, 1);
    assert.equal(catFetches, 1);

    const manageBtn = findButton(tree, "จัดการหมวดหมู่");
    assert.ok(manageBtn, "จัดการหมวดหมู่ button must exist on /dashboard/menu");
    assert.match(manageBtn.props.className, /min-h-11/);
    manageBtn.props.onClick();
    tree = render();

    const modal = nodes(tree).find((n) => n.type === "CategoryManagerDialog");
    assert.ok(modal, "CategoryManagerDialog must open when clicking จัดการหมวดหมู่");
    assert.equal(modal.props.open, true);
    modal.props.onChanged();
    render();
    await rt.flushEffects();
    assert.equal(menuFetches, 2);
    assert.equal(catFetches, 2);
  } finally {
    rt.dispose();
  }
});
