# Operations Screens (หน้าร้านจอเดียว + จอครัว) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `/frontdesk` เป็นจอเดียว (ผังโต๊ะ + แผงบิล) และ `/kitchen` เป็นใบออเดอร์ตัวใหญ่สำหรับจอสัมผัส บน API เดิม

**Architecture:** แยก logic ข้อมูลที่ผ่านการทดสอบแล้วออกจาก component เดิมเป็น hook โดยให้เทสต์เดิมผ่านโดยไม่แก้ (Task 2) แล้วสร้าง `FrontdeskBoard` บน hook เหล่านั้น สถานะโต๊ะคำนวณด้วย pure function ใน `lib/table-board.ts` `BillBoard` เดิมคงไว้เป็นหน้าประวัติบิล ครัวปรับใน `KitchenOrderBoard` เดิม

**Tech Stack:** Next.js 16.4.6, React 19, Tailwind v4, shadcn (base-ui), `node --test` + `tests/helpers.mjs` และ harness `panel()` ใน `tests/service-panels.test.mjs`

**Spec:** `docs/superpowers/specs/2026-11-22-operations-screens-design.md`

## Global Constraints
- ห้ามแก้ API routes, `lib/billing.ts` types, ฐานข้อมูล, สิทธิ์บทบาท
- endpoint/body ทุก mutation เหมือนเดิมทุกตัวอักษร: `POST /api/tables {action, tableNumber, expectedSessionToken?, count?}`, `POST /api/bills/[id]/payment {anchorOrderId, expectedOrderIds, expectedTotalCents, method, receivedCents}`, `PATCH /api/orders/[id] {delivered:true}` / `{status:"cancelled", cancellationReason}` / `{itemId, itemStatus}` / `{finishAll:true}`, `PATCH /api/service-requests/[id] {status:"resolved"}`
- polling: โต๊ะ 10000ms · บิล 8000ms · คำขอ 5000ms · ครัว 8000ms ผ่าน `startVisiblePolling` (ห้ามถี่กว่านี้)
- harness ของเทสต์ไม่กาง function component ลูก: ปุ่มที่ต้องเทสต์ต้องอยู่ใน tree ของ component หลักโดยตรง (ใช้ฟังก์ชัน render แบบเรียกตรง `renderX()` ไม่ใช่ `<X/>`)
- ปุ่มหน้าร้าน `min-h-11` ขึ้นไป · ปุ่มครัว `min-h-16` (64px) ขึ้นไป
- ตัวเลขอารบิกเท่านั้น · ข้อความไทย
- ไม่มีคำอธิบายใต้หัวข้อ, "อัปเดตทุก X วินาที", "อัปเดตล่าสุด" และปุ่มรีเฟรชในจอใหม่ (ใช้ตัวบอกข้อมูลสด)

## Review Focus
1. รับเงินระหว่างบิลกำลังโหลดใหม่หลังเสิร์ฟ/ยกเลิก → ปุ่มรับเงินต้อง disabled จนยอดล่าสุดมา (`stale`) — เทสต์ "frontdesk payment waits for fresh bill" ใน Task 3
2. โต๊ะถูกปิดจากอีกเครื่องขณะเลือกอยู่ → แผงแสดงสถานะใหม่ (ว่าง) ไม่ค้างบิลเก่า — เทสต์ "selected table follows refreshed data" ใน Task 3
3. คำขอลูกค้าของโต๊ะที่ไม่มีบิล/ว่าง → ยังเห็นป้าย 🔔 และกด "ช่วยแล้ว" ได้ — เทสต์ "requests show on any table" ใน Task 3
4. ครัวโหลดไม่สำเร็จ → นาทีรอยังเดินและสีเปลี่ยนตามเวลา — เทสต์ที่ปรับจากเทสต์เดิมใน Task 5
5. ร้านไม่มีโต๊ะ (0 ตัว) → จอหน้าร้านบอกให้เจ้าของไปตั้งจำนวนโต๊ะที่หน้าตั้งค่า ไม่พัง — เทสต์ "empty floor points to settings" ใน Task 3

---

### Task 1: ฟังก์ชันสถานะโต๊ะและเวลารอครัว

**Files:**
- Create: `lib/table-board.ts`
- Test: `tests/table-board.test.mjs`

**Interfaces:**
- Produces:
  - `type TableKind = "free" | "open" | "cooking" | "ready" | "unpaid" | "done"`
  - `TABLE_KIND_LABELS: Record<TableKind, string>` = ว่าง · เปิดแล้ว ยังไม่สั่ง · สั่งแล้ว รอครัว · พร้อมเสิร์ฟ · รอจ่ายเงิน · ปิดโต๊ะได้
  - `tableKind(table: { status: string }, bill: Pick<Bill, "orders" | "unfinishedCount" | "unservedCount" | "unpaidCents"> | null): TableKind`
  - `pickDefaultTable(entries: { tableNumber: number; kind: TableKind; hasRequest: boolean }[]): number | null` — ลำดับ ready > มีคำขอ > unpaid > เลขน้อยสุด
  - `KITCHEN_WAIT_MINUTES = { warn: 5, late: 10 }` · `waitTone(minutes: number): "new" | "warn" | "late"` (`<5` new, `5–10` warn, `>10` late)

- [ ] **Step 1: เทสต์** `tests/table-board.test.mjs` (โหลดด้วย `fixture().load("lib/table-board.ts")`)
  - `"table kind follows spec order"` — `{status:"available"}`+null → free; occupied+null → open; occupied+bill orders ทั้งหมด cancelled → open; unfinishedCount 1 → cooking; unfinished 0 unserved 1 → ready; unserved 0 unpaid 4000 → unpaid; ครบหมด → done; `{status:"reserved"}` → free
  - `"default table prefers ready, then requests, then unpaid"` — `[{1,unpaid},{2,cooking,hasRequest},{3,ready}]` → 3; ไม่มี ready → 2; ไม่มีทั้งสอง → 1 (unpaid); ทุกโต๊ะ free → เลขน้อยสุด; `[]` → null
  - `"kitchen wait tone thresholds"` — 0→new, 4→new, 5→warn, 10→warn, 11→late
- [ ] **Step 2:** `node --test tests/table-board.test.mjs` → FAIL (ไม่มีไฟล์)
- [ ] **Step 3:** เขียน `lib/table-board.ts` (bill ที่ "ไม่มีออเดอร์ที่ไม่ยกเลิก" = `orders.every(o => o.status === "cancelled")`)
- [ ] **Step 4:** `node --test tests/table-board.test.mjs` → PASS
- [ ] **Step 5:** commit `"เพิ่มฟังก์ชันคำนวณสถานะโต๊ะและเวลารอของครัว"`

### Task 2: แยก logic ข้อมูลเป็น hook (พฤติกรรมเดิม)

**Files:**
- Create: `hooks/use-floor.ts`, `hooks/use-bill-actions.tsx`, `hooks/use-service-requests.ts`
- Modify: `app/dashboard/tables/page.tsx`, `components/bill-board.tsx`, `components/service-request-board.tsx` (ใช้ hook แทนโค้ดใน component)
- Test: เทสต์เดิมทั้งหมด (ห้ามแก้ไฟล์เทสต์ใน Task นี้)

**Interfaces:**
- Produces:
  - `useFloor(): { tables: TableItem[]; isLoading; processing: string | null; canManageTables: boolean; storeSlug; storeName; error: string | null; notice: string | null; now: number; activeQrTable: number | null; setActiveQrTable(n: number | null); qrTable: TableItem | undefined; performAction(action, fields): Promise<void>; fetchTables(): Promise<void>; clearError(); getOrderingUrl(t); copyOrderingUrl(t); copied: boolean; expiryLabel(t): string; qrExpired: boolean }` — ย้ายจาก `TablesManagementPage` บรรทัด 36–178 ทั้งก้อน (ref `busy`, `requests`, `pendingRead`, polling 10000)
  - `export type TableItem` ย้ายไป `hooks/use-floor.ts`
  - `useBillActions({ requestState, reload }: { requestState: MutableRefObject<{ mounted: boolean; version: number; working: boolean }>; reload: (afterMutation: boolean) => Promise<void> }): { busy; error; setError; notice; setNotice; openPayment(bill: Bill); deliver(id: string); startCancel(target: { id; number; billNumber }); dialogs: ReactNode }` — ย้าย pay/deliver/cancelOrder + Dialog รับเงินและ Dialog ยกเลิกจาก `BillBoard` (กติกา `paymentValid`, 409 → reload, ข้อความ notice เดิม)
  - `useServiceRequests(): { requests: StaffRequest[]; loading; error; busy: string[]; resolve(id): Promise<void>; soundEnabled; toggleSound(); reload(afterMutation?: boolean) }` — ย้ายจาก `ServiceRequestBoard` บรรทัด 45–108 (เสียงเตือนเมื่อมีคำขอใหม่)
- `BillBoard` ยังเป็นเจ้าของ `requestState`, `stale`, `load` และส่งให้ `useBillActions`

- [ ] **Step 1:** `npm test` → บันทึกจำนวนผ่านก่อนเริ่ม (ต้องเท่าเดิมหลัง refactor)
- [ ] **Step 2:** สร้าง `hooks/use-floor.ts` แล้วให้ `TablesManagementPage` ใช้; `npm test` → ผ่านเท่าเดิม
- [ ] **Step 3:** สร้าง `hooks/use-bill-actions.tsx` แล้วให้ `BillBoard` ใช้; `npm test` → ผ่านเท่าเดิม
- [ ] **Step 4:** สร้าง `hooks/use-service-requests.ts` แล้วให้ `ServiceRequestBoard` ใช้; `npm test` → ผ่านเท่าเดิม
- [ ] **Step 5:** `npx eslint hooks app/dashboard/tables/page.tsx components/bill-board.tsx components/service-request-board.tsx` → ไม่มี error
- [ ] **Step 6:** commit `"แยก logic ผังโต๊ะ รับเงิน และคำขอลูกค้าเป็น hook"`

### Task 3: จอหน้าร้าน `FrontdeskBoard`

**Files:**
- Create: `components/frontdesk-board.tsx`
- Modify: `app/frontdesk/page.tsx`, `app/dashboard/tables/page.tsx` (ทั้งคู่ render `<FrontdeskBoard />`), `components/operations-shell.tsx` (แท็บ "บิลหน้าร้าน" → "ประวัติบิล"), `app/dashboard/orders/page.tsx` (เอาลิงก์ครัวด้านบนออก)
- Test: `tests/frontdesk-board.test.mjs` (ใหม่, ใช้ harness แบบ `panel()` คัดลอกมา), ย้ายเทสต์ที่อ้าง `app/dashboard/tables/page.tsx` ใน `tests/service-panels.test.mjs`, `tests/customer-qr-ui.test.mjs`, `tests/table-close-session.test.mjs` ให้อ้าง `components/frontdesk-board.tsx` `FrontdeskBoard` (คง assertion พฤติกรรมเดิม ปรับเฉพาะ label/โครงที่เปลี่ยน)

**Interfaces:**
- Consumes: `useFloor`, `useBillActions`, `useServiceRequests` (Task 2), `tableKind`, `pickDefaultTable`, `TABLE_KIND_LABELS` (Task 1)
- Produces: `export function FrontdeskBoard(): JSX.Element` · โหลดบิล `GET /api/bills?view=current&page=1` ทุก 8000ms ด้วย `requestState` + `stale` แบบ `BillBoard`

- [ ] **Step 1: เทสต์** `tests/frontdesk-board.test.mjs` (fetch mock ตอบตาม URL: `/api/tables`, `/api/bills?...`, `/api/service-requests`)
  - `"tiles show every table with derived status and totals"` — โต๊ะ 1 ว่าง, 2 cooking, 5 ready → text มี `"01"`, `"สั่งแล้ว รอครัว"`, `"พร้อมเสิร์ฟ"`, ยอด `"฿180"`; tile เป็น `button` ที่มี `aria-pressed` ตามโต๊ะที่เลือก
  - `"default selection is the ready table"` — แผงหัวข้อ `"โต๊ะ 05"`
  - `"panel primary action follows status"` — เลือก free → มีปุ่ม `"เปิดโต๊ะและสร้าง QR"` ที่เรียก POST `{action:"open_session", tableNumber}`; ready → `"เสิร์ฟแล้ว · ครบออเดอร์นี้"` เรียก PATCH `{delivered:true}`; unpaid → `"รับเงิน ฿70.00"` เปิด dialog รับเงิน แล้ว `"ยืนยันว่าได้รับเงินแล้ว"` ส่ง body รับเงินครบ 5 ฟิลด์; done → `"ปิดโต๊ะ"` เรียก POST `{action:"close_session", expectedSessionToken}` หลัง confirm
  - `"frontdesk payment waits for fresh bill"` — หลังกดเสิร์ฟ ระหว่าง reload ปุ่มรับเงิน `disabled === true`
  - `"cancel lives behind the order menu and needs a reason"` — ไม่มีปุ่ม destructive บนแผงจนกด `"⋯"` ของครั้งที่สั่ง → `"ยกเลิกครั้งที่ 1"` → `"ยืนยันยกเลิกออเดอร์"` disabled จนใส่เหตุผล
  - `"requests show on any table"` — คำขอ kind bill โต๊ะ 7 (ว่าง) → tile โต๊ะ 7 มี `"ขอบิล"`; ปุ่มรวมคำขอแสดง `1`; เลือกโต๊ะ 7 → ปุ่ม `"ช่วยแล้ว"` เรียก PATCH `{status:"resolved"}`
  - `"selected table follows refreshed data"` — เลือกโต๊ะ 2 แล้ว poll ใหม่ตอบโต๊ะ 2 available → แผงแสดง `"ว่าง"` และปุ่มเปิดโต๊ะ
  - `"empty floor points to settings"` — tables `[]`, `canManageTables:true` → มี Link ไป `/dashboard/settings`; `false` → ข้อความให้เจ้าของร้านเพิ่มโต๊ะ
  - `"no noise text"` — text ไม่มี `"อัปเดตทุก"`, `"อัปเดตล่าสุด"`; ไม่มีปุ่ม aria-label `"อัปเดตบิล"`
- [ ] **Step 2:** `node --test tests/frontdesk-board.test.mjs` → FAIL
- [ ] **Step 3:** เขียน `FrontdeskBoard`: toolbar (ตัวบอกข้อมูลสด: จุดเขียวเมื่อทั้งสามแหล่งล่าสุดสำเร็จ, ไม่สำเร็จ → ข้อความ + ปุ่ม "ลองอีกครั้ง" · ปุ่มคำขอพร้อมจำนวน เปิดรายการคำขอ · สวิตช์เสียงคำขอ) · แถบสรุปจำนวนต่อสถานะ · grid `grid-cols-2 sm:grid-cols-3 lg:grid-cols-4` tile `min-h-28` · แผงขวา `lg:w-[360px]` (ต่ำกว่า `lg` แผงเปิดเต็มจอพร้อมปุ่ม "กลับไปผังโต๊ะ") · QR dialog จาก `useFloor` · `dialogs` จาก `useBillActions` · confirm ปิดโต๊ะผ่าน `useConfirmation` ข้อความเดิม · สีสถานะผ่าน class ที่อ่านได้ทั้งสว่าง/มืด (เช่น `bg-sky-50 dark:bg-sky-950/40 border-sky-300`)
- [ ] **Step 4:** ต่อ `app/frontdesk/page.tsx`, `app/dashboard/tables/page.tsx`, แท็บ operations-shell, `app/dashboard/orders/page.tsx`
- [ ] **Step 5:** ย้ายเทสต์เดิมที่อ้าง `app/dashboard/tables/page.tsx` ให้ชี้ `FrontdeskBoard`; `npm test` → PASS ทั้งหมด
- [ ] **Step 6:** commit `"ทำจอหน้าร้านแบบผังโต๊ะคู่แผงบิลในหน้าเดียว"`

### Task 4: ย้ายการตั้งจำนวนโต๊ะไปหน้าตั้งค่าร้าน

**Files:**
- Create: `components/table-count-settings.tsx`
- Modify: `app/dashboard/settings/page.tsx` (เพิ่มการ์ดหลังส่วนเวลาทำการ)
- Test: `tests/table-count-settings.test.mjs`

**Interfaces:**
- Consumes: `useFloor` (`tables`, `performAction("sync_tables", {count})`, `processing`, `isLoading`, `canManageTables`)
- Produces: `export function TableCountSettings(): JSX.Element | null` (null เมื่อ `!canManageTables`) — ย้าย form บรรทัด 210–249 เดิมพร้อม `saveTableCount` และ confirm ลดโต๊ะ

- [ ] **Step 1: เทสต์** `"table count saves through sync_tables and blocks removing busy tables"` — 12 โต๊ะ โต๊ะ 12 occupied, กด ลด → ปุ่ม `"บันทึกจำนวนโต๊ะ"` disabled และข้อความ `"ยังลดไม่ได้: โต๊ะ 12"`; ทุกโต๊ะว่าง ลดเป็น 11 → confirm → POST `{action:"sync_tables", count:11}`; `canManageTables:false` → render null
- [ ] **Step 2:** รันเทสต์ → FAIL
- [ ] **Step 3:** เขียน `TableCountSettings` และวางใน settings page
- [ ] **Step 4:** `npm test` → PASS (รวม `tests/store-settings.test.mjs` — ถ้า harness ต้อง mock component ใหม่ ให้ mock เป็น string)
- [ ] **Step 5:** commit `"ย้ายการตั้งจำนวนโต๊ะไปหน้าตั้งค่าร้าน"`

### Task 5: จอครัว

**Files:**
- Modify: `components/order-board.tsx` (`KitchenOrderBoard` ส่วน render; logic load/update/sound คงเดิม), `lib/theme.ts` (`themeInitScript`), `components/theme-toggle.tsx` (`ThemeController` fallback)
- Test: `tests/service-panels.test.mjs` (ปรับเทสต์นาทีรอบรรทัด 237–258), `tests/table-management.test.mjs` (เพิ่มกรณีครัว), `tests/kitchen-board-ui.test.mjs` (ใหม่)

**Interfaces:**
- Consumes: `waitTone`, `KITCHEN_WAIT_MINUTES` (Task 1)
- Produces: ใบออเดอร์มี `data-tone="new|warn|late"` · `themeInitScript` และ `ThemeController` ใช้ `"dark"` เมื่อไม่มีค่าที่บันทึกและ `location.pathname` ขึ้นต้นด้วย `/kitchen` (ก่อนดู `prefers-color-scheme`)

- [ ] **Step 1: เทสต์**
  - ปรับเทสต์เดิม → `"kitchen wait keeps counting when refresh fails"`: 9 นาที 59 วินาที → `"9 นาที"`, `data-tone="warn"`; tick +2s แบบ fetch fail → `"10 นาที"` + `"เชื่อมต่อไม่สำเร็จ"`; +60s → `"11 นาที"`, `data-tone="late"`
  - `"kitchen tickets oldest first with big touch buttons"` (`tests/kitchen-board-ui.test.mjs`) — ออเดอร์ 2 ใบ ใบเก่าอยู่ก่อน; รายการ pending มีปุ่ม `"เริ่ม"` และ `"เสร็จ"`, preparing มี `"เสร็จ"`; ทุกปุ่มมี class `min-h-16`; `"ทำเสร็จทั้งใบ"` ส่ง `{finishAll:true}`; หมายเหตุ `specialInstruction` แสดง; ครั้งที่สั่งที่ 2 ของบิลเดียวกันแสดง `"ครั้งที่ 2"`
  - `"kitchen defaults to dark without a saved theme"` (`tests/table-management.test.mjs` แบบเดียวกับเทสต์ themeInitScript) — saved null, systemDark false, pathname `/kitchen` → dark; saved `"light"` → light; pathname `/frontdesk` → ตาม system
- [ ] **Step 2:** รันเทสต์ทั้งสามไฟล์ → FAIL
- [ ] **Step 3:** เขียน render ครัวใหม่: header (ชื่อหน้า "ครัว", "รอทำ n ออเดอร์", ตัวบอกข้อมูลสด, แท็บ "กำลังทำ" / "ทำเสร็จแล้ว", ปุ่มเสียงเปิดเมนูเลือกเสียง 3 แบบเดิม) · grid `md:grid-cols-2 xl:grid-cols-4` · ใบ: แถบสีบน `border-t-8` ตาม tone · โต๊ะ `text-3xl` · นาที `text-2xl` · รายการ `text-xl` · ปุ่ม `min-h-16 min-w-16` · ลบคำอธิบาย/อัปเดตล่าสุด/ปุ่มรีเฟรช; "ครั้งที่ n" คำนวณจากลำดับ `createdAt` ของออเดอร์ที่มี `billNumber` เดียวกันใน list
- [ ] **Step 4:** แก้ `themeInitScript` และ `ThemeController`
- [ ] **Step 5:** `npm test` → PASS
- [ ] **Step 6:** commit `"ปรับจอครัวเป็นใบออเดอร์ตัวใหญ่สำหรับจอสัมผัส และใช้โหมดมืดเป็นค่าเริ่มต้น"`

### Task 6: ตรวจรับ

- [ ] **Step 1:** `npx eslint` ไฟล์ที่แตะทั้งหมด → ไม่มี error
- [ ] **Step 2:** Playwright ด้วย session ที่บันทึกไว้ (อ่านอย่างเดียว ไม่กดปุ่มที่เปลี่ยนข้อมูล): `/frontdesk` ที่ 1024×768 และ 1366×900 (ต้องเห็นทุกโต๊ะโดยไม่เลื่อน: `scrollHeight` ของ grid ≤ viewport), `/dashboard/tables`, `/frontdesk/orders`, `/dashboard/settings`, `/kitchen` ที่ 1280×720, ทุกหน้าที่ 390px `scrollWidth === 390`, สว่างและมืด; อ่านภาพจริง
- [ ] **Step 3:** หยุด dev → `npm run build` → ผ่าน → เปิด dev กลับ
- [ ] **Step 4:** แก้สิ่งที่เจอ แล้ว commit ถ้ามีการแก้
