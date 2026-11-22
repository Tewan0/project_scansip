import { test } from "node:test";
import assert from "node:assert/strict";
import { fixture } from "./helpers.mjs";

function settings(server) {
  const slots = [], effects = []; let cursor = 0;
  const react = {
    useState(initial) { const i = cursor++; if (!(i in slots)) slots[i] = typeof initial === "function" ? initial() : initial;
      return [slots[i], next => { slots[i] = typeof next === "function" ? next(slots[i]) : next; }]; },
    useRef(value) { return react.useState(() => ({ current: value }))[0]; },
    useCallback(fn, deps) { const i = cursor++, old = slots[i]; if (!old || deps.some((dep, n) => dep !== old.deps[n])) slots[i] = { fn, deps }; return slots[i].fn; },
    useEffect(fn, deps) { const i = cursor++, old = slots[i]; if (!old || deps.some((dep, n) => dep !== old.deps[n])) {
      old?.cleanup?.(); slots[i] = { deps }; effects.push(() => { slots[i].cleanup = fn(); });
    } },
  };
  const confirmations = [];
  const ui = names => Object.fromEntries(names.map(name => [name, name]));
  const f = fixture("owner", { react,
    "@/hooks/use-confirmation": { useConfirmation: () => ({ confirm: async options => { confirmations.push(options); return true; }, confirmationDialog: null }) },
    "@/components/ui/button": ui(["Button"]), "@/components/ui/input": ui(["Input"]),
    "@/components/ui/card": ui(["Card", "CardContent", "CardHeader", "CardTitle", "CardDescription"]),
  }, { fetch: server, setInterval: () => 1, clearInterval() {} });
  const { TableCountSettings } = f.load("components/table-count-settings.tsx");
  const render = () => { cursor = 0; return TableCountSettings(); };
  return { render, confirmations, async ready() { render(); effects.splice(0).forEach(fn => fn()); await new Promise(r => setTimeout(r, 10)); return render(); },
    dispose() { slots.forEach(slot => slot?.cleanup?.()); } };
}
const text = node => typeof node === "string" || typeof node === "number" ? String(node) : Array.isArray(node) ? node.map(text).join("") : node?.props ? text(node.props.children) : "";
const nodes = node => Array.isArray(node) ? node.flatMap(nodes) : node?.props ? [node, ...nodes(node.props.children)] : [];
const byLabel = (tree, label) => nodes(tree).find(n => n.props["aria-label"] === label);
const submit = tree => nodes(tree).find(n => n.type === "Button" && n.props.type === "submit");
const row = (n, status = "available") => ({ id: `t${n}`, tableNumber: n, status, currentSessionToken: status === "occupied" ? `s${n}` : null, currentQrToken: null, qrExpiresAt: null, sessionStartedAt: null });

test("table count saves through sync_tables and blocks removing busy tables", async () => {
  let tables = Array.from({ length: 12 }, (_, i) => row(i + 1, i === 11 ? "occupied" : "available"));
  const posts = [];
  const server = async (_url, options = {}) => {
    if (options.method === "POST") { const body = JSON.parse(options.body); posts.push(body); tables = tables.slice(0, body.count); return Response.json({ success: true, data: tables }); }
    return Response.json({ success: true, data: tables, store: { slug: "cafe", name: "Cafe" }, canManageTables: true });
  };
  let page = settings(server);
  try {
    let tree = await page.ready();
    byLabel(tree, "ลดจำนวนโต๊ะ").props.onClick(); tree = page.render();
    assert.equal(submit(tree).props.disabled, true);
    assert.match(text(tree), /ยังลดไม่ได้: โต๊ะ 12/);
  } finally { page.dispose(); }

  tables = Array.from({ length: 12 }, (_, i) => row(i + 1));
  page = settings(server);
  try {
    let tree = await page.ready();
    byLabel(tree, "ลดจำนวนโต๊ะ").props.onClick(); tree = page.render();
    assert.equal(submit(tree).props.disabled, false);
    await nodes(tree).find(n => n.type === "form").props.onSubmit({ preventDefault() {} }); await new Promise(r => setTimeout(r, 10));
    assert.equal(page.confirmations.length, 1);
    assert.deepEqual(posts, [{ action: "sync_tables", count: 11 }]);
    assert.match(text(page.render()), /บันทึกจำนวนโต๊ะเป็น 11 โต๊ะแล้ว/);
  } finally { page.dispose(); }
});

test("table count is hidden from staff who cannot manage tables", async () => {
  const page = settings(async () => Response.json({ success: true, data: [row(1)], store: { slug: "cafe", name: "Cafe" }, canManageTables: false }));
  try { assert.equal(await page.ready(), null); } finally { page.dispose(); }
});

test("table count shows the read failure with a retry instead of vanishing", async () => {
  let fail = true, reads = 0;
  const page = settings(async () => {
    reads++;
    return fail ? Response.json({ success: false, error: "โหลดผังโต๊ะไม่สำเร็จ" }, { status: 500 })
      : Response.json({ success: true, data: [row(1)], store: { slug: "cafe", name: "Cafe" }, canManageTables: true });
  });
  try {
    let tree = await page.ready();
    assert.notEqual(tree, null);
    assert.match(text(tree), /โหลดผังโต๊ะไม่สำเร็จ/);
    fail = false;
    await nodes(tree).find(n => n.type === "Button" && text(n).includes("ลองอีกครั้ง")).props.onClick();
    await new Promise(r => setTimeout(r, 10)); tree = page.render();
    assert.equal(reads, 2);
    assert.ok(byLabel(tree, "ลดจำนวนโต๊ะ"), "form appears after a successful retry");
  } finally { page.dispose(); }
});