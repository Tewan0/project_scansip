import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fixture, request, params } from "./helpers.mjs";

const root = path.resolve(import.meta.dirname, "..");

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

function sampleGroups() {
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
        { id: "opt-frappe", name: "ปั่น", priceDeltaCents: 1000, isAvailable: false },
      ],
    },
    {
      id: "grp-sweet",
      name: "ระดับความหวาน",
      selectionMode: "single",
      required: true,
      maxSelect: 1,
      options: [
        { id: "opt-sweet-25", name: "หวานน้อย 25%", priceDeltaCents: 0, isAvailable: true },
        { id: "opt-sweet-100", name: "หวานปกติ 100%", priceDeltaCents: 0, isAvailable: true },
      ],
    },
    {
      id: "grp-top",
      name: "ท็อปปิ้ง / เพิ่มเติม",
      selectionMode: "multiple",
      required: false,
      maxSelect: 2,
      options: [
        { id: "opt-oat", name: "เปลี่ยนนมโอ๊ต", priceDeltaCents: 2000, isAvailable: true },
        { id: "opt-shot", name: "เพิ่มช็อตกาแฟ", priceDeltaCents: 2000, isAvailable: true },
        { id: "opt-pearl", name: "ไข่มุก", priceDeltaCents: 1500, isAvailable: true },
      ],
    },
  ];
}

test("Step 4A: CAFE_OPTION_PRESETS produce valid groups with fresh unique IDs and validateMenuOptionGroups enforces all bounds", () => {
  const mod = fixture().load("lib/menu-options.ts");
  const {
    CAFE_OPTION_PRESETS,
    MAX_OPTION_GROUPS,
    MAX_OPTIONS_PER_GROUP,
    MAX_OPTION_PRICE_DELTA_CENTS,
    validateMenuOptionGroups,
    formatSelectedOptionsSummary,
  } = mod;

  const firstRun = [
    CAFE_OPTION_PRESETS.drink_type(),
    CAFE_OPTION_PRESETS.sweetness(),
    CAFE_OPTION_PRESETS.toppings(),
  ];
  const secondRun = [
    CAFE_OPTION_PRESETS.drink_type(),
    CAFE_OPTION_PRESETS.sweetness(),
    CAFE_OPTION_PRESETS.toppings(),
  ];

  const validated = validateMenuOptionGroups(firstRun);
  assert.equal(validated.length, 3);
  assert.equal(validated[0].name, "ประเภทเครื่องดื่ม");
  assert.deepEqual(
    structuredClone(validated[0].options.map((o) => [o.name, o.priceDeltaCents])),
    [["ร้อน", 0], ["เย็น", 500], ["ปั่น", 1000]]
  );
  assert.equal(validated[1].name, "ระดับความหวาน");
  assert.equal(validated[1].options.length, 4);
  assert.equal(validated[2].name, "ท็อปปิ้ง / เพิ่มเติม");
  assert.equal(validated[2].selectionMode, "multiple");
  assert.equal(validated[2].maxSelect, 5);
  assert.notEqual(firstRun[0].id, secondRun[0].id, "preset factory must generate fresh IDs");
  assert.notEqual(firstRun[0].options[0].id, secondRun[0].options[0].id);

  // Summary formatting matches Thai cafe format
  assert.equal(
    formatSelectedOptionsSummary([
      { groupId: "g1", groupName: "ประเภท", optionId: "o1", optionName: "เย็น", priceDeltaCents: 500 },
      { groupId: "g2", groupName: "ความหวาน", optionId: "o2", optionName: "หวานน้อย 25%", priceDeltaCents: 0 },
      { groupId: "g3", groupName: "ท็อปปิ้ง", optionId: "o3", optionName: "เปลี่ยนนมโอ๊ต", priceDeltaCents: 2000 },
    ]),
    "เย็น (+฿5), หวานน้อย 25%, เปลี่ยนนมโอ๊ต (+฿20)"
  );

  // Reject non-arrays
  for (const invalid of [null, undefined, "[]", 123, {}]) {
    assert.throws(() => validateMenuOptionGroups(invalid), (e) => e.status === 400);
  }

  // Reject > 10 groups
  const tooManyGroups = Array.from({ length: MAX_OPTION_GROUPS + 1 }, () => CAFE_OPTION_PRESETS.drink_type());
  assert.throws(() => validateMenuOptionGroups(tooManyGroups), (e) => e.status === 400);

  // Reject > 20 options or 0 options
  const tooManyOptions = [{
    ...CAFE_OPTION_PRESETS.toppings(),
    options: Array.from({ length: MAX_OPTIONS_PER_GROUP + 1 }, (_, i) => ({
      id: `o-${i}`, name: `ตัวเลือก ${i}`, priceDeltaCents: 0, isAvailable: true,
    })),
  }];
  assert.throws(() => validateMenuOptionGroups(tooManyOptions), (e) => e.status === 400);
  assert.throws(
    () => validateMenuOptionGroups([{ ...CAFE_OPTION_PRESETS.drink_type(), options: [] }]),
    (e) => e.status === 400
  );

  // Reject duplicate group IDs and duplicate option IDs across groups
  const g1 = CAFE_OPTION_PRESETS.drink_type();
  const g2 = CAFE_OPTION_PRESETS.sweetness();
  assert.throws(() => validateMenuOptionGroups([g1, { ...g2, id: g1.id }]), (e) => e.status === 400);
  assert.throws(
    () => validateMenuOptionGroups([g1, { ...g2, options: [{ ...g2.options[0], id: g1.options[0].id }] }]),
    (e) => e.status === 400
  );

  // Reject empty or >80 char names
  assert.throws(() => validateMenuOptionGroups([{ ...g1, name: "   " }]), (e) => e.status === 400);
  assert.throws(() => validateMenuOptionGroups([{ ...g1, name: "ก".repeat(81) }]), (e) => e.status === 400);
  assert.throws(
    () => validateMenuOptionGroups([{ ...g1, options: [{ ...g1.options[0], name: "ก".repeat(81) }] }]),
    (e) => e.status === 400
  );

  // Reject invalid selectionMode and maxSelect
  assert.throws(() => validateMenuOptionGroups([{ ...g1, selectionMode: "any" }]), (e) => e.status === 400);
  assert.throws(() => validateMenuOptionGroups([{ ...g1, selectionMode: "single", maxSelect: 2 }]), (e) => e.status === 400);
  assert.throws(() => validateMenuOptionGroups([{ ...g1, selectionMode: "multiple", maxSelect: 0 }]), (e) => e.status === 400);
  assert.throws(() => validateMenuOptionGroups([{ ...g1, selectionMode: "multiple", maxSelect: 21 }]), (e) => e.status === 400);

  // Reject negative, float, string, or excessive priceDeltaCents
  for (const badDelta of [-100, 12.5, NaN, Infinity, "500", MAX_OPTION_PRICE_DELTA_CENTS + 1]) {
    assert.throws(
      () => validateMenuOptionGroups([{ ...g1, options: [{ ...g1.options[0], priceDeltaCents: badDelta }] }]),
      (e) => e.status === 400,
      `expected 400 for priceDeltaCents=${String(badDelta)}`
    );
  }

  // Reject required group with zero available options
  assert.throws(
    () => validateMenuOptionGroups([{
      ...g1,
      required: true,
      options: g1.options.map((o) => ({ ...o, isAvailable: false })),
    }]),
    (e) => e.status === 400
  );
  // Optional group with all unavailable options is allowed
  assert.doesNotThrow(() => validateMenuOptionGroups([{
    ...g1,
    required: false,
    options: g1.options.map((o) => ({ ...o, isAvailable: false })),
  }]));
});

test("Step 4A: resolveSelectedOptions computes satang delta deterministically and enforces all selection rules", () => {
  const { resolveSelectedOptions } = fixture().load("lib/menu-options.ts");
  const groups = sampleGroups();

  // Reverse input order still returns deterministic group/option order and exact satang delta
  const resolved = resolveSelectedOptions(groups, ["opt-shot", "opt-sweet-25", "opt-oat", "opt-iced"]);
  assert.equal(resolved.deltaCents, 4500);
  assert.deepEqual(
    structuredClone(resolved.selectedOptions.map((o) => [o.groupId, o.optionId, o.priceDeltaCents])),
    [
      ["grp-drink", "opt-iced", 500],
      ["grp-sweet", "opt-sweet-25", 0],
      ["grp-top", "opt-oat", 2000],
      ["grp-top", "opt-shot", 2000],
    ]
  );

  // Missing required group -> 400
  assert.throws(() => resolveSelectedOptions(groups, ["opt-iced"]), (e) => e.status === 400);
  assert.throws(() => resolveSelectedOptions(groups, []), (e) => e.status === 400);

  // >1 selection on single group -> 400
  assert.throws(
    () => resolveSelectedOptions(groups, ["opt-hot", "opt-iced", "opt-sweet-25"]),
    (e) => e.status === 400
  );

  // >maxSelect on multiple group -> 400
  assert.throws(
    () => resolveSelectedOptions(groups, ["opt-iced", "opt-sweet-25", "opt-oat", "opt-shot", "opt-pearl"]),
    (e) => e.status === 400
  );

  // Unavailable option -> 400
  assert.throws(
    () => resolveSelectedOptions(groups, ["opt-frappe", "opt-sweet-25"]),
    (e) => e.status === 400
  );

  // Unknown optionId -> 400
  assert.throws(
    () => resolveSelectedOptions(groups, ["opt-iced", "opt-sweet-25", "opt-forged"]),
    (e) => e.status === 400
  );

  // Duplicate optionId -> 400
  assert.throws(
    () => resolveSelectedOptions(groups, ["opt-iced", "opt-iced", "opt-sweet-25"]),
    (e) => e.status === 400
  );

  // Optional-only groups allow omitted / null / []
  const optionalOnly = [groups[2]];
  assert.deepEqual(structuredClone(resolveSelectedOptions(optionalOnly, undefined)), { selectedOptions: [], deltaCents: 0 });
  assert.deepEqual(structuredClone(resolveSelectedOptions(optionalOnly, null)), { selectedOptions: [], deltaCents: 0 });
  assert.deepEqual(structuredClone(resolveSelectedOptions(optionalOnly, [])), { selectedOptions: [], deltaCents: 0 });
});

test("Step 4A: POST/PATCH /api/menu and Server Action persist optionGroups for owner while keeping staff 86ing strictly { isAvailable }", async () => {
  const groups = sampleGroups();

  // 1) Owner creates menu via JSON with optionGroups
  const f = fixture("owner");
  const menuRoute = f.load("app/api/menu/route.ts");
  const menuIdRoute = f.load("app/api/menu/[id]/route.ts");
  const actions = f.load("app/actions/menu.ts");

  const createRes = await menuRoute.POST(
    request({ name: "ลาเต้", price: "65.00", optionGroups: groups })
  );
  assert.equal(createRes.status, 201);
  const created = (await createRes.json()).data;
  assert.equal(created.optionGroups.length, 3);
  assert.equal(f.state.menuItems[0].optionGroups.length, 3);

  // 2) Owner creates menu via multipart FormData with JSON string optionGroups
  const form = new FormData();
  form.set("name", "ชาไทย");
  form.set("price", "55");
  form.set("optionGroups", JSON.stringify([groups[0]]));
  const formRes = await menuRoute.POST(new Request("http://localhost/api/menu", { method: "POST", body: form }));
  assert.equal(formRes.status, 201);
  assert.equal((await formRes.json()).data.optionGroups.length, 1);

  // Malformed JSON optionGroups in FormData -> 400 without writes
  const badForm = new FormData();
  badForm.set("name", "โกโก้");
  badForm.set("price", "55");
  badForm.set("optionGroups", "{broken-json");
  const badFormRes = await menuRoute.POST(new Request("http://localhost/api/menu", { method: "POST", body: badForm }));
  assert.equal(badFormRes.status, 400);
  assert.equal(f.state.menuItems.length, 2);

  // 3) Owner updates optionGroups via PATCH /api/menu/[id]
  const patchRes = await menuIdRoute.PATCH(
    new Request(`http://localhost/api/menu/${created.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ optionGroups: [groups[2]] }),
    }),
    params(created.id)
  );
  assert.equal(patchRes.status, 200);
  assert.equal((await patchRes.json()).data.optionGroups.length, 1);

  // 4) Owner updates optionGroups via updateMenuItem Server Action
  const editForm = new FormData();
  editForm.set("name", "ลาเต้พรีเมียม");
  editForm.set("price", "70");
  editForm.set("isAvailable", "true");
  editForm.set("optionGroups", JSON.stringify(groups));
  const actionRes = await actions.updateMenuItem(created.id, editForm);
  assert.equal(actionRes.success, true);
  assert.equal(actionRes.data.optionGroups.length, 3);

  // 5) Staff (cashier & kitchen) can still 86 via { isAvailable } but get 403 if touching optionGroups
  for (const role of ["cashier", "kitchen"]) {
    const sf = fixture(role);
    sf.state.menuItems.push({
      id: "menu-1",
      storeId: "shop-a",
      name: "ลาเต้",
      price: "65.00",
      isAvailable: true,
      optionGroups: groups,
    });
    const route = sf.load("app/api/menu/[id]/route.ts");

    const forbidden1 = await route.PATCH(
      new Request("http://localhost/api/menu/menu-1", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ optionGroups: [] }),
      }),
      params("menu-1")
    );
    assert.equal(forbidden1.status, 403, `${role} must not edit optionGroups`);

    const forbidden2 = await route.PATCH(
      new Request("http://localhost/api/menu/menu-1", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ isAvailable: false, optionGroups: [] }),
      }),
      params("menu-1")
    );
    assert.equal(forbidden2.status, 403, `${role} must not mix isAvailable + optionGroups`);
    assert.equal(sf.writes.length, 0);

    const allowed = await route.PATCH(
      new Request("http://localhost/api/menu/menu-1", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ isAvailable: false }),
      }),
      params("menu-1")
    );
    assert.equal(allowed.status, 200, `${role} 86ing remains allowed`);
    assert.equal(sf.state.menuItems[0].isAvailable, false);
    assert.equal(sf.state.menuItems[0].optionGroups.length, 3);
  }
});

test("Step 4A: POST /api/orders computes base+delta server-side, snapshots selectedOptions, enforces idempotency hash, and exposes across all read feeds", async () => {
  const menuId = "11111111-1111-4111-8111-111111111111";
  const reqId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const groups = sampleGroups();

  const f = fixture("anonymous");
  f.state.tables.push({
    id: "table-1",
    storeId: "shop-a",
    tableNumber: 1,
    status: "occupied",
    currentSessionToken: "round-1",
    sessionStartedAt: new Date(),
  });
  f.state.menuItems.push({
    id: menuId,
    storeId: "shop-a",
    name: "ลาเต้",
    price: "65.00",
    isAvailable: true,
    optionGroups: groups,
  });

  const ordersRoute = f.load("app/api/orders/route.ts");

  // Missing required option -> 400 with zero writes
  const missingReq = await ordersRoute.POST(
    request({
      storeSlug: "cafe-a",
      tableNumber: 1,
      sessionToken: "round-1",
      items: [{ menuItemId: menuId, quantity: 1, selectedOptionIds: ["opt-iced"] }],
    })
  );
  assert.equal(missingReq.status, 400);
  assert.equal(f.state.orders.length, 0);

  // Valid order with add-ons: base ฿65 + เย็น (+฿5) + หวานน้อย (+฿0) + นมโอ๊ต (+฿20) = ฿90 × 2 = ฿180
  // Client forged unitPrice: 0.01 must be ignored completely.
  const orderPayload = {
    requestId: reqId,
    storeSlug: "cafe-a",
    tableNumber: 1,
    sessionToken: "round-1",
    items: [
      {
        menuItemId: menuId,
        quantity: 2,
        unitPrice: "0.01",
        specialInstruction: "แยกน้ำแข็ง",
        selectedOptionIds: ["opt-oat", "opt-sweet-25", "opt-iced"],
      },
    ],
  };
  const createRes = await ordersRoute.POST(request(orderPayload));
  assert.equal(createRes.status, 201);
  const created = (await createRes.json()).data;
  assert.equal(created.totalAmount, "180.00");
  assert.equal(created.items[0].unitPrice, "90.00");
  assert.deepEqual(
    created.items[0].selectedOptions.map((o) => [o.optionName, o.priceDeltaCents]),
    [["เย็น", 500], ["หวานน้อย 25%", 0], ["เปลี่ยนนมโอ๊ต", 2000]]
  );

  // Idempotent replay with same selectedOptionIds in different order succeeds (201)
  const replayRes = await ordersRoute.POST(
    request({
      ...orderPayload,
      items: [
        {
          ...orderPayload.items[0],
          selectedOptionIds: ["opt-iced", "opt-sweet-25", "opt-oat"],
        },
      ],
    })
  );
  assert.equal(replayRes.status, 201);
  assert.equal((await replayRes.json()).data.id, created.id);
  assert.equal(f.state.orders.length, 1);

  // Same requestId with different selectedOptionIds -> 409 Conflict
  const conflictRes = await ordersRoute.POST(
    request({
      ...orderPayload,
      items: [
        {
          ...orderPayload.items[0],
          selectedOptionIds: ["opt-hot", "opt-sweet-25"],
        },
      ],
    })
  );
  assert.equal(conflictRes.status, 409);
  assert.equal(f.state.orders.length, 1);

  // Mutate live menu options afterward -> persisted order snapshot stays immutable!
  f.state.menuItems[0].optionGroups = [];
  f.state.menuItems[0].price = "10.00";

  // Verify GET /api/customer/session returns selectedOptions snapshot
  const custSessionRes = await f.load("app/api/customer/session/route.ts").GET(
    new Request("http://localhost/api/customer/session?store=cafe-a&table=1", {
      headers: { Authorization: "Bearer round-1" },
    })
  );
  assert.equal(custSessionRes.status, 200);
  const custSession = (await custSessionRes.json()).data;
  assert.equal(custSession.orders[0].items[0].selectedOptions.length, 3);
  assert.equal(custSession.orders[0].items[0].unitPrice, "90.00");

  // Verify GET /api/orders (kitchen role) exposes selectedOptions without leaking unitPrice
  const kitchenFixture = fixture("kitchen");
  kitchenFixture.state.tables = structuredClone(f.state.tables);
  kitchenFixture.state.orders = structuredClone(f.state.orders);
  kitchenFixture.state.orderItems = structuredClone(f.state.orderItems);
  const kitchenRes = await kitchenFixture.load("app/api/orders/route.ts").GET(
    new Request("http://localhost/api/orders")
  );
  assert.equal(kitchenRes.status, 200);
  const kitchenOrders = (await kitchenRes.json()).data;
  assert.equal(kitchenOrders[0].items[0].selectedOptions.length, 3);
  assert.equal("unitPrice" in kitchenOrders[0].items[0], false);

  // Verify GET /api/orders (owner role) and GET /api/bills expose selectedOptions
  const ownerFixture = fixture("owner");
  ownerFixture.state.tables = structuredClone(f.state.tables);
  ownerFixture.state.orders = structuredClone(f.state.orders);
  ownerFixture.state.orderItems = structuredClone(f.state.orderItems);
  ownerFixture.state.orders[0].createdAt = new Date();

  const ownerOrdersRes = await ownerFixture.load("app/api/orders/route.ts").GET(
    new Request("http://localhost/api/orders")
  );
  assert.equal((await ownerOrdersRes.json()).data[0].items[0].selectedOptions.length, 3);

  const billsRes = await ownerFixture.load("app/api/bills/route.ts").GET(
    new Request("http://localhost/api/bills")
  );
  assert.equal(billsRes.status, 200);
  const billsJson = await billsRes.json();
  assert.equal(billsJson.data[0].orders[0].items[0].selectedOptions.length, 3);
  assert.equal(billsJson.data[0].totalCents, 18000);
});

test("Step 4A: customer-cart merges identical option selections regardless of order and splits distinct selections", () => {
  const cart = fixture().load("lib/customer-cart.ts");
  let draft = { items: [], customerNote: "" };

  draft = cart.addCartLine(draft, {
    menuItemId: "latte",
    name: "ลาเต้",
    quantity: 1,
    note: "",
    selectedOptionIds: ["opt-iced", "opt-oat"],
  });
  // Same options in reversed order -> merges
  draft = cart.addCartLine(draft, {
    menuItemId: "latte",
    name: "ลาเต้",
    quantity: 2,
    note: "  ",
    selectedOptionIds: ["opt-oat", "opt-iced"],
  });
  assert.equal(draft.items.length, 1);
  assert.equal(draft.items[0].quantity, 3);

  // Different options -> separate line
  draft = cart.addCartLine(draft, {
    menuItemId: "latte",
    name: "ลาเต้",
    quantity: 1,
    note: "",
    selectedOptionIds: ["opt-hot"],
  });
  assert.equal(draft.items.length, 2);
  assert.deepEqual(structuredClone(draft.items[1].selectedOptionIds), ["opt-hot"]);

  // Persists cleanly through parseCartDraft
  const restored = cart.parseCartDraft(JSON.stringify({ version: 1, ...draft }));
  assert.deepEqual(structuredClone(restored.items[0].selectedOptionIds), ["opt-iced", "opt-oat"]);
  assert.deepEqual(structuredClone(restored.items[1].selectedOptionIds), ["opt-hot"]);
});

test("Step 4A UI: MenuOptionGroupsEditor appends presets, custom groups, edits price delta, and enforces 10-group cap", () => {
  const ui = (names) => Object.fromEntries(names.map((n) => [n, n]));
  const f = fixture("owner", {
    "@/components/ui/button": ui(["Button"]),
    "@/components/ui/badge": ui(["Badge"]),
    "@/components/ui/input": ui(["Input"]),
    "@/components/ui/label": ui(["Label"]),
  });
  const { MenuOptionGroupsEditor } = f.load("components/menu-option-groups-editor.tsx");

  let groups = [];
  const render = () => MenuOptionGroupsEditor({ value: groups, onChange: (next) => { groups = next; } });

  // Click "+ ประเภท ร้อน/เย็น/ปั่น" preset
  let tree = render();
  nodes(tree).find((n) => n.type === "Button" && text(n).includes("ประเภท ร้อน/เย็น/ปั่น")).props.onClick();
  assert.equal(groups.length, 1);
  assert.equal(groups[0].name, "ประเภทเครื่องดื่ม");
  assert.equal(groups[0].options[1].priceDeltaCents, 500);

  // Edit price delta input for option 1 -> +15.50 Baht -> 1550 satang
  tree = render();
  const deltaInput = nodes(tree).find((n) => n.type === "Input" && n.props["aria-label"]?.includes("ราคาเพิ่ม (บาท) ของตัวเลือกที่ 1"));
  assert.ok(deltaInput);
  deltaInput.props.onChange({ target: { value: "15.5" } });
  assert.equal(groups[0].options[0].priceDeltaCents, 1550);

  // Click "+ เพิ่มกลุ่มตัวเลือกเอง"
  tree = render();
  nodes(tree).find((n) => n.type === "Button" && text(n).includes("เพิ่มกลุ่มตัวเลือกเอง")).props.onClick();
  assert.equal(groups.length, 2);

  // Fill up to 10 groups -> buttons become disabled
  while (groups.length < 10) {
    tree = render();
    nodes(tree).find((n) => n.type === "Button" && text(n).includes("ท็อปปิ้ง")).props.onClick();
  }
  tree = render();
  assert.match(text(tree), /ครบสูงสุด 10 กลุ่มแล้ว/);
  assert.equal(
    nodes(tree).find((n) => n.type === "Button" && text(n).includes("เพิ่มกลุ่มตัวเลือกเอง")).props.disabled,
    true
  );
});

test("Step 4A UI: MenuItemDetailDialog enforces required groups, computes live base+delta total, and blocks unavailable/maxSelect", () => {
  const ui = (names) => Object.fromEntries(names.map((n) => [n, n]));
  const f = fixture("anonymous", {
    "@/components/ui/button": ui(["Button"]),
    "@/components/ui/badge": ui(["Badge"]),
    "@/components/ui/dialog": ui(["Dialog", "DialogContent", "DialogDescription", "DialogTitle"]),
  });
  const { MenuItemDetailDialog } = f.load("components/menu-item-detail-dialog.tsx");
  const groups = sampleGroups();
  const item = {
    id: "latte",
    name: "ลาเต้",
    description: "กาแฟสดคั่วกลาง",
    price: "65.00",
    imageUrl: null,
    isAvailable: true,
    optionGroups: groups,
  };

  let selectedOptionIds = [];
  let added = 0;
  const render = (qty = 1) =>
    MenuItemDetailDialog({
      item,
      quantity: qty,
      note: "",
      selectedOptionIds,
      cartError: "",
      canEditCart: true,
      onClose() {},
      onQuantityChange() {},
      onNoteChange() {},
      onSelectedOptionIdsChange: (next) => { selectedOptionIds = next; },
      onAdd: () => { added++; },
    });

  // Initially disabled because 2 required groups are unselected
  let tree = render(2);
  const addButton = () => nodes(tree).find((n) => n.type === "Button" && text(n).includes("เพิ่มลงตะกร้า"));
  assert.equal(addButton().props.disabled, true);
  assert.match(text(tree), /กรุณาเลือกตัวเลือกที่บังคับให้ครบ/);

  // Unavailable option "ปั่น" is disabled and labelled "หมด"
  const frappeBtn = nodes(tree).find((n) => n.type === "button" && text(n).includes("ปั่น"));
  assert.equal(frappeBtn.props.disabled, true);
  assert.match(text(frappeBtn), /หมด/);

  // Select "เย็น" (+฿5) and "หวานน้อย 25%" (+฿0) and "เปลี่ยนนมโอ๊ต" (+฿20) and "เพิ่มช็อตกาแฟ" (+฿20)
  nodes(tree).find((n) => n.type === "button" && text(n).includes("เย็น")).props.onClick();
  tree = render(2);
  assert.equal(addButton().props.disabled, true, "still missing ระดับความหวาน");

  nodes(tree).find((n) => n.type === "button" && text(n).includes("หวานน้อย 25%")).props.onClick();
  tree = render(2);
  assert.equal(addButton().props.disabled, false);
  assert.match(text(addButton()), /฿140\.00/, "2 × (65 + 5) = 140.00");

  nodes(tree).find((n) => n.type === "button" && text(n).includes("เปลี่ยนนมโอ๊ต")).props.onClick();
  tree = render(2);
  nodes(tree).find((n) => n.type === "button" && text(n).includes("เพิ่มช็อตกาแฟ")).props.onClick();
  tree = render(2);
  // maxSelect = 2 on toppings -> 3rd topping ("ไข่มุก") is now disabled
  const pearlBtn = nodes(tree).find((n) => n.type === "button" && text(n).includes("ไข่มุก"));
  assert.equal(pearlBtn.props.disabled, true);
  // Live total: 2 × (65 + 5 + 20 + 20) = ฿220.00
  assert.match(text(addButton()), /฿220\.00/);
  addButton().props.onClick();
  assert.equal(added, 1);
});

test("Step 4A UI: Customer ordering page opens detail dialog on + for items with options, sends selectedOptionIds, and flags unavailable options", async () => {
  const slots = [];
  const effects = [];
  let cursor = 0;
  const requests = [];
  const storageMap = new Map();
  const storage = {
    getItem: (k) => storageMap.get(k) ?? null,
    setItem: (k, v) => storageMap.set(k, v),
    removeItem: (k) => storageMap.delete(k),
  };
  let currentGroups = sampleGroups();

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
  const f = fixture(
    "anonymous",
    {
      react,
      "next/dynamic": { default: () => "CustomerChatbot" },
      "next/navigation": { useSearchParams: () => new URLSearchParams("token=round-one") },
      "@/components/customer-session-panel": ui(["CustomerSessionPanel"]),
      "@/components/customer-chatbot": ui(["CustomerChatbot"]),
      "@/components/ui/button": ui(["Button"]),
      "@/components/ui/badge": ui(["Badge"]),
      "@/components/ui/card": ui(["Card", "CardHeader", "CardContent", "CardFooter"]),
      "@/components/ui/skeleton": ui(["Skeleton"]),
      "@/components/ui/dialog": ui(["Dialog", "DialogContent", "DialogDescription", "DialogTitle"]),
    },
    {
      window: Object.assign(new EventTarget(), { localStorage: storage }),
      setInterval: () => 1,
      clearInterval() {},
      fetch: async (url, options) => {
        if (url.startsWith("/api/tables/validate")) return Response.json({ success: true, valid: true });
        if (url.startsWith("/api/store")) return Response.json({ success: true, data: { id: "shop-a", name: "Cafe", openingTime: "08:00", closingTime: "18:00" } });
        if (url.startsWith("/api/categories")) return Response.json({ success: true, data: [] });
        if (url.startsWith("/api/menu")) {
          return Response.json({
            success: true,
            data: [{ id: "latte-1", name: "ลาเต้", price: "65.00", isAvailable: true, optionGroups: currentGroups }],
          });
        }
        if (url === "/api/orders") {
          requests.push(JSON.parse(options.body));
          return Response.json({ success: true, data: { id: "ord-1", orderNumber: "#1", status: "pending", items: [], totalAmount: "90.00" } }, { status: 201 });
        }
        throw new Error("Unexpected fetch: " + url);
      },
    }
  );

  const Page = f.load("app/r/[storeSlug]/table/[tableNumber]/page.tsx").default;
  const expand = (node) => {
    if (!node || typeof node !== "object") return node;
    if (Array.isArray(node)) return node.map(expand);
    if (typeof node.type === "function" && ["CustomerCartDialog", "MenuItemDetailDialog"].includes(node.type.name)) {
      return expand(node.type(node.props));
    }
    return node.props ? { ...node, props: { ...node.props, children: expand(node.props.children) } } : node;
  };
  const render = () => {
    cursor = 0;
    const rootNode = Page({ params: { storeSlug: "cafe", tableNumber: "1" } });
    return expand(rootNode.type(rootNode.props));
  };

  try {
    render();
    effects.splice(0).forEach((fn) => fn());
    await new Promise((r) => setTimeout(r, 15));
    let tree = render();

    // Card shows "เลือกตัวเลือก" badge, and clicking + opens detail dialog instead of quick-adding
    assert.match(text(tree), /เลือกตัวเลือก/);
    const plusBtn = nodes(tree).find((n) => n.props?.["aria-label"] === "เลือกตัวเลือก ลาเต้");
    assert.ok(plusBtn);
    plusBtn.props.onClick();
    tree = render();
    assert.equal(
      nodes(tree).find((n) => n.type === "Dialog" && text(n).includes("ประเภทเครื่องดื่ม")).props.open,
      true
    );

    // Choose เย็น (+฿5) + หวานน้อย 25% + เปลี่ยนนมโอ๊ต (+฿20) -> add to cart -> total ฿90.00
    nodes(tree).find((n) => n.type === "button" && text(n).includes("เย็น")).props.onClick();
    tree = render();
    nodes(tree).find((n) => n.type === "button" && text(n).includes("หวานน้อย 25%")).props.onClick();
    tree = render();
    nodes(tree).find((n) => n.type === "button" && text(n).includes("เปลี่ยนนมโอ๊ต")).props.onClick();
    tree = render();
    nodes(tree).find((n) => n.type === "Button" && text(n).startsWith("เพิ่มลงตะกร้า")).props.onClick();
    tree = render();

    // Cart shows formatted options summary and ฿90.00
    assert.match(text(tree), /เย็น \(\+฿5\), หวานน้อย 25%, เปลี่ยนนมโอ๊ต \(\+฿20\)/);
    assert.match(text(tree), /90\.00/);

    // Checkout sends selectedOptionIds
    await nodes(tree).find((n) => n.type === "Button" && text(n).includes("ยืนยันส่งคำสั่งซื้อ")).props.onClick();
    assert.equal(requests.length, 1);
    assert.deepEqual(requests[0].items[0].selectedOptionIds, ["opt-iced", "opt-sweet-25", "opt-oat"]);
  } finally {
    slots.forEach((s) => s?.cleanup?.());
  }

  // Reloading when chosen option ("opt-oat") became unavailable disables checkout cleanly
  currentGroups = sampleGroups().map((g) =>
    g.id === "grp-top"
      ? { ...g, options: g.options.map((o) => (o.id === "opt-oat" ? { ...o, isAvailable: false } : o)) }
      : g
  );
  const cartLib = f.load("lib/customer-cart.ts");
  const cartKey = cartLib.cartStorageKey("cafe", "1", "round-one");
  cartLib.createCartStore(storage, cartKey).update(() => ({
    items: [
      {
        lineId: "l1",
        menuItemId: "latte-1",
        name: "ลาเต้",
        quantity: 1,
        note: "",
        selectedOptionIds: ["opt-iced", "opt-sweet-25", "opt-oat"],
      },
    ],
    customerNote: "",
  }));

  slots.length = 0;
  effects.length = 0;
  try {
    render();
    effects.splice(0).forEach((fn) => fn());
    await new Promise((r) => setTimeout(r, 15));
    const tree = render();
    assert.match(text(tree), /เปลี่ยนนมโอ๊ต.*หมดชั่วคราว/);
    const checkout = nodes(tree).find((n) => n.type === "Button" && text(n).includes("ยืนยันส่งคำสั่งซื้อ"));
    assert.equal(checkout.props.disabled, true);
  } finally {
    slots.forEach((s) => s?.cleanup?.());
  }
});

test("Step 4A UI: OrderBoard (Kitchen) and PrintSheetDialog (Receipt & Kitchen Chit) render selectedOptions cleanly", async () => {
  const selectedOptions = [
    { groupId: "grp-drink", groupName: "ประเภทเครื่องดื่ม", optionId: "opt-iced", optionName: "เย็น", priceDeltaCents: 500 },
    { groupId: "grp-sweet", groupName: "ระดับความหวาน", optionId: "opt-sweet-25", optionName: "หวานน้อย 25%", priceDeltaCents: 0 },
    { groupId: "grp-top", groupName: "ท็อปปิ้ง", optionId: "opt-oat", optionName: "เปลี่ยนนมโอ๊ต", priceDeltaCents: 2000 },
  ];

  // 1) Kitchen OrderBoard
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
  const ui = (names) => Object.fromEntries(names.map((n) => [n, n]));
  const fKitchen = fixture(
    "kitchen",
    {
      react,
      "next/navigation": { useRouter: () => ({ replace() {} }) },
      "@/components/bill-board": { BillBoard: "BillBoard" },
      "@/components/menu-availability-drawer": { MenuAvailabilityDrawer: "MenuAvailabilityDrawer" },
      "@/components/print-sheet": { PrintSheetDialog: "PrintSheetDialog" },
      "@/components/ui/button": ui(["Button"]),
    },
    {
      setInterval: () => 1,
      clearInterval() {},
      fetch: async () =>
        Response.json({
          success: true,
          store: { name: "Barista Lab" },
          data: [
            {
              id: "ord-k1",
              orderNumber: "#K1",
              billNumber: "B01",
              tableNumber: 2,
              status: "pending",
              createdAt: new Date().toISOString(),
              customerNote: null,
              items: [
                {
                  id: "item-k1",
                  menuName: "ลาเต้",
                  quantity: 1,
                  specialInstruction: "แยกน้ำแข็ง",
                  selectedOptions,
                  status: "pending",
                },
              ],
            },
          ],
        }),
    }
  );
  const { OrderBoard } = fKitchen.load("components/order-board.tsx");
  const renderKitchen = () => {
    cursor = 0;
    const t = OrderBoard({ mode: "kitchen" });
    return t.type(t.props);
  };
  try {
    renderKitchen();
    effects.splice(0).forEach((fn) => fn());
    await new Promise((r) => setTimeout(r, 15));
    const kitchenText = text(renderKitchen());
    assert.match(kitchenText, /ลาเต้/);
    assert.match(kitchenText, /เย็น \(\+฿5\), หวานน้อย 25%, เปลี่ยนนมโอ๊ต \(\+฿20\)/);
    assert.match(kitchenText, /แยกน้ำแข็ง/);
  } finally {
    slots.forEach((s) => s?.cleanup?.());
  }

  // 2) PrintSheetDialog (Receipt + Kitchen Chit)
  const pSlots = [];
  let pCursor = 0;
  const pReact = {
    useState(initial) {
      const i = pCursor++;
      if (!(i in pSlots)) pSlots[i] = typeof initial === "function" ? initial() : initial;
      return [pSlots[i], (v) => { pSlots[i] = typeof v === "function" ? v(pSlots[i]) : v; }];
    },
    useRef(value) { return pReact.useState(() => ({ current: value }))[0]; },
    useSyncExternalStore(_s, get) { return get(); },
    useCallback: (fn) => fn,
    useEffect() {},
  };
  const fPrint = fixture("cashier", {
    react: pReact,
    "react-dom": { createPortal: (node) => node },
    "qrcode.react": { QRCodeSVG: "QRCodeSVG" },
    "@/components/ui/button": ui(["Button"]),
    "@/components/ui/dialog": ui(["Dialog", "DialogContent", "DialogDescription", "DialogHeader", "DialogTitle"]),
  });
  const { PrintSheetDialog } = fPrint.load("components/print-sheet.tsx");
  const expandPrint = (node) => {
    if (!node || typeof node !== "object") return node;
    if (Array.isArray(node)) return node.map(expandPrint);
    if (typeof node.type === "function" && node.type.name === "PrintSheetContent") {
      return expandPrint(node.type(node.props));
    }
    return node.props ? { ...node, props: { ...node.props, children: expandPrint(node.props.children) } } : node;
  };

  pCursor = 0;
  const receiptTree = expandPrint(
    PrintSheetDialog({
      job: {
        kind: "receipt",
        storeName: "Barista Lab",
        bill: {
          id: "b1",
          number: "B02-111",
          tableNumber: 2,
          current: true,
          openedAt: "2026-12-31T08:00:00Z",
          firstOrderedAt: "2026-12-31T08:00:00Z",
          lastOrderedAt: "2026-12-31T08:00:00Z",
          totalCents: 9000,
          paidCents: 9000,
          unpaidCents: 0,
          refundedCents: 0,
          unfinishedCount: 0,
          unservedCount: 0,
          unpaidOrderIds: [],
          anchorOrderId: "o1",
          orders: [
            {
              id: "o1",
              orderNumber: "#K1",
              status: "completed",
              paymentStatus: "paid",
              totalAmount: "90.00",
              customerNote: null,
              createdAt: "2026-12-31T08:00:00Z",
              servingRequired: true,
              deliveredAt: "2026-12-31T08:05:00Z",
              cancelledBy: null,
              cancelledByLabel: null,
              cancelledAt: null,
              cancellationReason: null,
              items: [
                {
                  id: "i1",
                  menuName: "ลาเต้",
                  quantity: 1,
                  unitPrice: "90.00",
                  specialInstruction: null,
                  selectedOptions,
                  status: "ready",
                },
              ],
            },
          ],
          payments: [],
        },
      },
      onClose() {},
    })
  );
  assert.match(text(receiptTree), /เย็น \(\+฿5\), หวานน้อย 25%, เปลี่ยนนมโอ๊ต \(\+฿20\)/);
  assert.match(text(receiptTree), /฿90\.00/);

  pCursor = 0;
  const chitTree = expandPrint(
    PrintSheetDialog({
      job: {
        kind: "kitchen",
        storeName: "Barista Lab",
        order: {
          id: "o1",
          orderNumber: "#K1",
          billNumber: "B02-111",
          tableNumber: 2,
          createdAt: "2026-12-31T08:00:00Z",
          customerNote: null,
          items: [
            {
              id: "i1",
              menuName: "ลาเต้",
              quantity: 1,
              specialInstruction: null,
              selectedOptions,
            },
          ],
        },
      },
      onClose() {},
    })
  );
  assert.match(text(chitTree), /เย็น \(\+฿5\), หวานน้อย 25%, เปลี่ยนนมโอ๊ต \(\+฿20\)/);
});

test("Step 4A: Migration 0020_menu_modifiers.sql has bounded timeouts, additive IF NOT EXISTS columns, and idempotent checks", () => {
  const sql = fs.readFileSync(path.join(root, "drizzle/0020_menu_modifiers.sql"), "utf8");
  for (const token of [
    "SET LOCAL lock_timeout = '3s'",
    "SET LOCAL statement_timeout = '30s'",
    'ALTER TABLE "menu_items" ADD COLUMN IF NOT EXISTS "option_groups" jsonb DEFAULT \'[]\'::jsonb NOT NULL',
    'ALTER TABLE "order_items" ADD COLUMN IF NOT EXISTS "selected_options" jsonb DEFAULT \'[]\'::jsonb NOT NULL',
    "menu_items_option_groups_check",
    "order_items_selected_options_check",
    "jsonb_typeof",
  ]) {
    assert.ok(sql.includes(token), `Missing ${token} in 0020_menu_modifiers.sql`);
  }
  const journal = JSON.parse(fs.readFileSync(path.join(root, "drizzle/meta/_journal.json"), "utf8"));
  assert.equal(journal.entries[20].tag, "0020_menu_modifiers");
  assert.equal(journal.entries[20].idx, 20);
  assert.ok(fs.existsSync(path.join(root, "drizzle/meta/0020_snapshot.json")));
});
