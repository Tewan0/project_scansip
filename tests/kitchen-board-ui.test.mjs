import { test } from "node:test";
import assert from "node:assert/strict";
import { fixture } from "./helpers.mjs";

function kitchen(server) {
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
  const router = { replace() {} };
  const ui = names => Object.fromEntries(names.map(name => [name, name]));
  const f = fixture("kitchen", { react, "next/navigation": { useRouter: () => router },
    "@/components/bill-board": { BillBoard: "BillBoard" },
    "@/components/ui/button": ui(["Button"]), "@/components/ui/badge": ui(["Badge"]),
    "@/components/ui/card": ui(["Card", "CardHeader", "CardTitle", "CardContent", "CardFooter"]),
  }, { fetch: server, setInterval: () => 1, clearInterval() {} });
  const { OrderBoard } = f.load("components/order-board.tsx");
  const render = () => { cursor = 0; const tree = OrderBoard({ mode: "kitchen" }); return tree.type(tree.props); };
  return { render, async ready() { render(); effects.splice(0).forEach(fn => fn()); await new Promise(r => setTimeout(r, 10)); return render(); },
    dispose() { slots.forEach(slot => slot?.cleanup?.()); } };
}
const text = node => typeof node === "string" || typeof node === "number" ? String(node) : Array.isArray(node) ? node.map(text).join("") : node?.props ? text(node.props.children) : "";
const nodes = node => Array.isArray(node) ? node.flatMap(nodes) : node?.props ? [node, ...nodes(node.props.children)] : [];

const minutesAgo = m => new Date(Date.now() - m * 60000).toISOString();
const item = (id, status, specialInstruction = null) => ({ id, menuName: `เมนู ${id}`, quantity: 2, specialInstruction, status });
const orders = [
  { id: "o2", orderNumber: "#O2", billNumber: "B01", tableNumber: 4, status: "preparing", createdAt: minutesAgo(3), customerNote: null, items: [item("b", "preparing")] },
  { id: "o3", orderNumber: "#O3", billNumber: "B02", tableNumber: 9, status: "pending", createdAt: minutesAgo(1), customerNote: null, items: [item("c", "pending")] },
  { id: "o1", orderNumber: "#O1", billNumber: "B01", tableNumber: 4, status: "pending", createdAt: minutesAgo(12), customerNote: "แพ้ถั่ว", items: [item("a", "pending", "หวานน้อย")] },
];

test("kitchen tickets oldest first with big touch buttons", async () => {
  const patches = [];
  const page = kitchen(async (url, options = {}) => {
    if (options.method === "PATCH") { patches.push({ url, body: JSON.parse(options.body) }); return Response.json({ success: true }); }
    return Response.json({ success: true, data: orders });
  });
  try {
    const tree = await page.ready();
    const tickets = nodes(tree).filter(n => n.props["data-tone"]);
    assert.deepEqual(tickets.map(t => t.props["data-order"]), ["o1", "o2", "o3"]);
    assert.deepEqual(tickets.map(t => t.props["data-tone"]), ["late", "new", "new"]);
    assert.match(text(tickets[0]), /โต๊ะ 4/); assert.match(text(tickets[0]), /12 นาที/);
    assert.match(text(tickets[0]), /หวานน้อย/); assert.match(text(tickets[0]), /แพ้ถั่ว/);
    // The kitchen feed omits finished orders, so a round count would be wrong; tickets show table + bill instead.
    assert.ok(tickets.every(t => !/ครั้งที่/.test(text(t))));
    assert.match(text(tickets[1]), /บิล B01/);

    const buttons = ticket => nodes(ticket).filter(n => n.type === "Button");
    assert.deepEqual(buttons(tickets[0]).map(b => text(b).trim()), ["เริ่ม", "เสร็จ", "ทำเสร็จทั้งใบ"]);
    assert.deepEqual(buttons(tickets[1]).map(b => text(b).trim()), ["เสร็จ", "ทำเสร็จทั้งใบ"]);
    assert.ok(tickets.flatMap(buttons).every(b => /min-h-16/.test(b.props.className)), "kitchen buttons must be 64px tall");

    await buttons(tickets[0])[0].props.onClick();
    await buttons(tickets[0])[2].props.onClick();
    assert.deepEqual(patches, [
      { url: "/api/orders/o1", body: { itemId: "a", itemStatus: "preparing" } },
      { url: "/api/orders/o1", body: { finishAll: true } },
    ]);
    assert.doesNotMatch(text(tree), /อัปเดตทุก|อัปเดตล่าสุด/);
  } finally { page.dispose(); }
});
