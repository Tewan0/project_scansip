import { test } from "node:test";
import assert from "node:assert/strict";
import { fixture } from "./helpers.mjs";

const lib = () => fixture("anonymous").load("lib/table-board.ts");
const bill = (over = {}) => ({ orders: [{ status: "served" }], unfinishedCount: 0, unservedCount: 0, unpaidCents: 0, unpaidOrderIds: [], ...over });

test("table kind follows spec order", () => {
  const { tableKind, TABLE_KIND_LABELS } = lib();
  const occupied = { status: "occupied" };
  assert.equal(tableKind({ status: "available" }, null), "free");
  assert.equal(tableKind({ status: "reserved" }, null), "free");
  assert.equal(tableKind(occupied, null), "open");
  assert.equal(tableKind(occupied, bill({ orders: [] })), "open");
  assert.equal(tableKind(occupied, bill({ orders: [{ status: "cancelled" }] })), "open");
  assert.equal(tableKind(occupied, bill({ unfinishedCount: 1, unservedCount: 1, unpaidCents: 4000 })), "cooking");
  assert.equal(tableKind(occupied, bill({ unservedCount: 1, unpaidCents: 4000 })), "ready");
  assert.equal(tableKind(occupied, bill({ unpaidCents: 4000, unpaidOrderIds: ["o"] })), "unpaid");
  assert.equal(tableKind(occupied, bill({ unpaidCents: 0, unpaidOrderIds: ["free-item"] })), "unpaid", "a ฿0 unpaid order still blocks closing");
  assert.equal(tableKind(occupied, bill()), "done");
  assert.deepEqual({ ...TABLE_KIND_LABELS }, {
    free: "ว่าง", open: "เปิดแล้ว ยังไม่สั่ง", cooking: "สั่งแล้ว รอครัว",
    ready: "พร้อมเสิร์ฟ", unpaid: "รอจ่ายเงิน", done: "ปิดโต๊ะได้", checking: "กำลังตรวจบิล",
  });
});

test("default table prefers ready, then requests, then unpaid", () => {
  const { pickDefaultTable } = lib();
  const e = (tableNumber, kind, hasRequest = false) => ({ tableNumber, kind, hasRequest });
  assert.equal(pickDefaultTable([e(1, "unpaid"), e(2, "cooking", true), e(3, "ready")]), 3);
  assert.equal(pickDefaultTable([e(1, "unpaid"), e(2, "cooking", true)]), 2);
  assert.equal(pickDefaultTable([e(4, "free"), e(1, "unpaid"), e(2, "cooking")]), 1);
  assert.equal(pickDefaultTable([e(5, "free"), e(3, "free")]), 3);
  assert.equal(pickDefaultTable([]), null);
});

test("kitchen wait tone thresholds", () => {
  const { waitTone, KITCHEN_WAIT_MINUTES } = lib();
  assert.deepEqual({ ...KITCHEN_WAIT_MINUTES }, { warn: 5, late: 10 });
  assert.deepEqual([0, 4, 5, 10, 11].map(waitTone), ["new", "new", "warn", "warn", "late"]);
});
