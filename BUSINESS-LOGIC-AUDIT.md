# รายงานการตรวจสอบ Business Logic (BUSINESS-LOGIC-AUDIT)

**โปรเจกต์:** Project ScanSip (ระบบสั่งอาหารผ่าน QR ประจำโต๊ะ, หน้าจอหน้าร้าน/ครัว, รับเงินสด/พร้อมเพย์, รายงานยอดขาย และผู้ช่วย AI แนะนำเมนู)  
**วันที่ตรวจสอบ:** 29 ธันวาคม 2026 (เวลาไทย UTC+7)  
**รูปแบบการตรวจ:** Audit Only — ไม่แก้ไขซอร์สโค้ด/การตั้งค่า/ข้อมูลจริง ไม่เชื่อมต่อฐานข้อมูลจริงหรือบริการภายนอก ใช้เฉพาะเอกสารโปรเจกต์ ซอร์สโค้ด และชุดทดสอบจำลองแบบแยกส่วน (in-memory synthetic fixtures)

---

## 1. บทสรุปผู้บริหาร (Executive Summary)

### ข้อสรุปภายใต้ขอบเขตที่ตรวจ
ระบบ ScanSip ออกแบบ business logic หลักของวงจร **เปิดโต๊ะ → สั่งอาหารแบบ idempotent → ครัวทำอาหาร → เสิร์ฟ → รับเงินรวมบิล → ปิดโต๊ะ** ได้แข็งแรงมากในเส้นทางมาตรฐาน (ผ่านชุดทดสอบอัตโนมัติเดิม 452/452 กรณี) แต่จากการตรวจสอบเชิงลึกทั้ง 13 หัวข้อ (`BL01`–`BL13`, รวม 28 กรณีทดสอบ) พบ **ข้อบกพร่องที่ยืนยันแล้ว 10 รายการ (`BLF-01`–`BLF-10`: P0 = 0, P1 = 3, P2 = 5, P3 = 2)** และ **รายการที่ต้องรอการตัดสินใจ/สภาพแวดล้อมเพิ่ม 4 กรณี (`Blocked`)**

> [!IMPORTANT]
> บทสรุปนี้ครอบคลุมเฉพาะ business logic ในซอร์สโค้ด เอกสาร และผลรันในตัวจำลอง ณ revision ที่ตรวจ ไม่ถือเป็นการรับรอง release ทั้งระบบ (site-wide release verdict) และการทดสอบ concurrent lock บน PostgreSQL จริงยังคงเป็น `Blocked`

### ผลตรวจที่มีผลกระทบสูงสุด (Highest-Impact Verified Outcomes)
1. **ความเสี่ยงด้านเงินโอน/พร้อมเพย์และการยืนยันซ้ำ (`BLF-03`, P1):** `POST /api/bills/[id]/payment` สำหรับวิธี `transfer` ไม่จัดเก็บหรือบังคับความไม่ซ้ำของเลขอ้างอิงธุรกรรมธนาคาร (`transactionRef`) และไม่มีการตรวจสลิปกับผู้ให้บริการ แม้หน้าแรกจะแจ้งว่าพนักงานตรวจเอง แต่สลิปใบเดียวสามารถถูกยืนยันปิดสองบิลต่างโต๊ะได้โดยระบบไม่ตรวจจับ (`BLC-27`)
2. **ยอดบัญชีและสถานะคืนเงิน (`refunded`) ขัดแย้งกัน (`BLF-02`, P1):** Schema และ UI รองรับค่า `paymentStatus = "refunded"` แต่ยังไม่มี workflow/API คืนเงิน และหากมีออเดอร์สถานะ `refunded` ในฐานข้อมูล ยอดดังกล่าวจะยังถูกนับรวมใน `bill.totalCents`, `customerSession.total`, `reports.totalRevenue`, `dashboard.todaySales` และ `receipts.totalCents` ทำให้รายงานรายได้และเงินสดจริงคลาดเคลื่อน (`BLC-22`)
3. **เพดานออเดอร์สูงกว่าเพดานรับเงินจนเกิด table deadlock (`BLF-01`, P1):** `POST /api/orders` อนุญาตยอดสูงสุด `฿99,999,999.99` แต่ `POST /api/bills/[id]/payment` จำกัด `MAX_PAYMENT_CENTS = 2_000_000_000` (`฿20,000,000.00`) ตามข้อจำกัด `integer` ของ `bill_payments` ส่งผลให้บิลที่ยอดเกิน 20 ล้านบาทรับเงินไม่ได้ (`400`) และปิดโต๊ะไม่ได้ถาวร (`409`) (`BLC-08`)
4. **ข้อบกพร่องด้านความแม่นยำตัวเลขและการกระทบยอด (`BLF-04`, `BLF-05`, P2):** รายงานยอดขาย (`/api/reports`), แดชบอร์ด (`/api/dashboard/stats`) และไฟล์ CSV สะสมยอดด้วย floating-point ทำให้เกิดค่าคลาดเคลื่อน เช่น `0.10 + 0.20 + 59.97 = 60.269999999999996` (`BLC-09`) และประวัติบิล (`/api/bills?view=history`) ที่เพดาน 10,000 ออเดอร์อาจตัดบิลรอยต่อครึ่งหนึ่งจาก ฿500.00 เหลือ ฿200.00 (`BLC-23`)

### การดำเนินการอันดับแรกที่แนะนำ (First Action)
1. **ปรับเพดานยอดสั่งซื้อ/ยอดสะสมต่อบิลให้ไม่เกิน `MAX_PAYMENT_CENTS`** (หรือยกระดับ `bill_payments` เป็น `bigint`) เพื่อปิดความเสี่ยงบิลค้างปิดโต๊ะไม่ได้ (`BLF-01`), เปลี่ยนการรวมยอดใน `/api/reports` และ `/api/dashboard/stats` เป็นจำนวนเต็มสตางค์ (`BLF-04`) และเพิ่มฟิลด์/ดัชนีเลขอ้างอิงการโอนหรือขั้นตอนตรวจยืนยันตามการตัดสินใจของเจ้าของธุรกิจ (`BLF-03`, `DEC-03`)
2. **ส่งต่อข้อตัดสินใจด้านภาษี (`BL13`) และนโยบายคืนเงิน (`BL08`)** ให้ Product Owner และนักบัญชีไทยกำหนดข้อกำหนด VAT 7%, เอกสารใบเสร็จ/ใบกำกับภาษี/ใบลดหนี้ และขั้นตอนคืนเงินก่อนขยายการใช้งานเชิงพาณิชย์ (`DEC-01`, `DEC-02`)

---

## 2. ขอบเขต สภาพแวดล้อม และฐานข้อมูลอ้างอิง (Scope & Baseline)

### 2.1 Revision, Local Changes และสภาพแวดล้อม
| รายการ | รายละเอียดที่บันทึกได้ |
| --- | --- |
| Base Git Commit | `2ca58a0` (`main`) |
| Local Changes ก่อนเริ่มตรวจ | มีไฟล์แก้ไขค้างอยู่ใน working tree 54 ไฟล์ และไฟล์ใหม่ 6 ไฟล์ (`.github/workflows/codeql.yml`, `AI-CODE-AUDIT.md`, `SECURITY-CODE-AUDIT.md`, `lib/request-origin.ts`, `tests/dashboard-ui.test.mjs`, `tests/security-hardening.test.mjs`) จากรอบแก้ไข feature และ security ก่อนหน้า — **ถูกตรวจสอบตามสภาพปัจจุบันและรักษาไว้ครบถ้วนโดยไม่แก้ไข** |
| Runtime / Tooling | Windows (PowerShell 5.1), Node.js `v24.12.0`, npm `11.12.1` |
| Tech Stack | Next.js `16.4.6` (App Router + `proxy.ts`), React `19.2.8`, TypeScript `5`, Drizzle ORM `0.45.2`, `postgres` `3.4.9`, Supabase Auth/Storage (`@supabase/ssr` `0.12.5`), Tailwind CSS `4`, `sharp` `0.35.5`, `qrcode.react` `4.2.0` |
| ฐานข้อมูลเป้าหมาย | PostgreSQL (Supabase) — **ไม่ได้เชื่อมต่อจริงในการตรวจนี้** ใช้ schema ใน [db/schema.ts](file:///c:/project_scansip/db/schema.ts) และตัวจำลอง in-memory ใน [tests/helpers.mjs](file:///c:/project_scansip/tests/helpers.mjs) |

### 2.2 ผู้ใช้เป้าหมายและผลลัพธ์วิกฤต (Intended Users & Critical Outcomes)
- **เจ้าของร้าน (`owner`):** ตั้งค่าร้าน/พร้อมเพย์/จำนวนโต๊ะ (`1–15`), จัดการเมนู/หมวดหมู่/รูปภาพ, เชิญและจัดการบทบาทพนักงาน, ดูรายงานยอดขาย/ยอดรับเงินจริง/ส่งออก CSV และช่วยงานหน้าร้านหรือครัวได้
- **พนักงานหน้าร้าน (`cashier`):** เปิดโต๊ะ/สร้าง QR, ติดตามสถานะโต๊ะ, ยืนยันเสิร์ฟอาหาร, รับเรื่องคำขอลูกค้า, รับเงินสด (คิดเงินทอน) หรือยืนยันเงินโอน, ยกเลิกออเดอร์ที่ยังไม่ชำระพร้อมเหตุผล และปิดโต๊ะเมื่อครบเงื่อนไข
- **พนักงานครัว (`kitchen`):** รับใบออเดอร์เรียงตามเวลารอ, ปรับสถานะอาหารรายเมนู (`pending` → `preparing` → `ready`) หรือทำเสร็จทั้งใบ (`finishAll`) โดยไม่มีสิทธิ์รับเงิน ยกเลิก หรือปิดโต๊ะ
- **ลูกค้าประจำโต๊ะ (`customer` via QR):** สแกน QR ของรอบโต๊ะที่เปิดอยู่เพื่อดูเมนู, ถามผู้ช่วย AI, จัดตะกร้า, ส่งออเดอร์ซ้ำได้ในบิลเดิม, ดูสถานะอาหาร/ยอดค้าง/QR พร้อมเพย์ และกดเรียกพนักงาน/ขอเช็กบิล
- **ผลลัพธ์วิกฤตทางธุรกิจ (Critical Outcomes):** ยอดเงินออเดอร์/บิล/เงินทอน/รายงานต้องถูกต้องตรงกันทุกมุมมอง; ห้ามปิดโต๊ะที่ยังค้างอาหาร/เสิร์ฟ/เงิน; ห้ามเกิดออเดอร์ซ้ำหรือรับเงินซ้ำจากการ retry; การยกเลิกต้องมี audit trail และไม่เปิดเผยข้อมูลภายในให้ลูกค้า; โควตาป้องกันการใช้งานผิดปกติต้องคงอยู่ข้ามรอบ QR และข้าม instance

### 2.3 เอกสารอ้างอิงเจตนาผลิตภัณฑ์ (Documentary Evidence Register)
| เอกสาร | ขอบเขต | วันที่/รุ่นเอกสาร | กลุ่มเป้าหมาย | หมายเหตุความน่าเชื่อถือ |
| --- | --- | --- | --- | --- |
| [docs/roles-and-kitchen.md](file:///c:/project_scansip/docs/roles-and-kitchen.md) | สิทธิ์บทบาท, คำเชิญพนักงาน, ครัว, ผังโต๊ะ, การปิด Data API | 20–23 ต.ค. 2026 | ทีมพัฒนา / เจ้าของร้าน | ชัดเจนและสอดคล้องกับโค้ดปัจจุบัน |
| [docs/demo-features.md](file:///c:/project_scansip/docs/demo-features.md) | การเสิร์ฟ, รับเงินสด/โอน, เงินทอน, หน่วยสตางค์, ข้อจำกัด AI | 21–23 ต.ค. 2026 | ทีมพัฒนา / ผู้สาธิต | ระบุชัดว่ายังไม่มีขั้นตอนคืนเงิน |
| [docs/customer-cart.md](file:///c:/project_scansip/docs/customer-cart.md) | Idempotency (`requestId`), ตะกร้า, ประวัติรอบโต๊ะ, 1 รอบ = 1 บิล, คำขอบริการ | 20–24 ต.ค. 2026 | ทีมพัฒนา / ผู้ทดสอบ | ขัดแย้งกับเพดาน `limit: 10_000` ใน `/api/bills` ปัจจุบัน |
| [docs/customer-qr-expiry.md](file:///c:/project_scansip/docs/customer-qr-expiry.md) | อายุ QR 24 ชม., ครบเวลาพอดี = หมดอายุ, ไม่มีปุ่มต่ออายุใน UI | 24 ต.ค. 2026 | ทีมพัฒนา / ปฏิบัติการ | ขัดแย้งบางส่วนกับคำอธิบายบนหน้าแรก [app/page.tsx](file:///c:/project_scansip/app/page.tsx#L73-L92) |
| [docs/write-abuse-protection.md](file:///c:/project_scansip/docs/write-abuse-protection.md) | เพดานออเดอร์/อัปโหลด, ขนาด request body, การนับโควตาเมื่อ fail | 24–26 ต.ค. 2026 | ทีมพัฒนา / ปฏิบัติการ | ครบถ้วน ไม่มีนโยบายปลดบล็อกกรณี false positive |
| [docs/improvement-plan.md](file:///c:/project_scansip/docs/improvement-plan.md) | รายงานยอดรับเงินจริง, การยกเลิกพร้อมเหตุผล, การแบ่งหน้าบิล, ตะกร้าแยกตามหมายเหตุ | 25 ต.ค. 2026 | ทีมพัฒนา | ระบุขอบเขตว่าไม่ใช่บัญชีเงินคืน |
| [docs/superpowers/specs/2026-11-22-operations-screens-design.md](file:///c:/project_scansip/docs/superpowers/specs/2026-11-22-operations-screens-design.md) | หน้า `/frontdesk` และ `/kitchen`, ตารางสถานะโต๊ะ 6 แบบ, `MAX_TABLE_COUNT = 15` | 22 พ.ย. 2026 | ทีมพัฒนา / ผู้ใช้ร้าน | สเปก UI ปฏิบัติการล่าสุด |
| [app/page.tsx](file:///c:/project_scansip/app/page.tsx#L60-L110) | คำสัญญาหน้าเว็บสาธารณะ (FAQ: โต๊ะ 1–15, ไม่มีท็อปปิ้งบวกราคา, ไม่ตรวจสลิปอัตโนมัติ) | ปัจจุบันในซอร์ส | เจ้าของร้าน / ลูกค้าใหม่ | ละเว้นการแจ้งอายุ QR 24 ชม. |

### 2.4 กฎการสุ่มตัวอย่าง ข้อยกเว้น และส่วนที่ยังอยู่นอกขอบเขต
- **การสุ่มตัวอย่าง (Sampling):** ตรวจครบ 100% ของ route handler ฝั่งธุรกิจ (`app/api/**`, `app/actions/**`), schema (`db/schema.ts`), โมดูล logic (`lib/**`) และเอกสารข้อกำหนดทั้งหมดใน `docs/` ไม่มีไฟล์ business logic หลักที่ข้ามการตรวจ
- **ข้อยกเว้น (Exclusions):** ไม่รัน `tests/staff-invitations.integration.mjs` หรือ SQL smoke tests กับ Supabase PostgreSQL จริง; ไม่เรียก Gemini API จริง; ไม่ทดสอบการล็อกอิน Google OAuth หรือเรนเดอร์เบราว์เซอร์จริง; ไม่เปิด `.env` / `.env.local`
- **สิ่งที่ตัวอย่างนี้ยังไม่สามารถพิสูจน์ได้ (Unknowns):** พฤติกรรม PostgreSQL locking จริงภายใต้โหลดพร้อมกันหลาย connection (`FOR UPDATE`, `pg_advisory_xact_lock`, unique index violation ภายใต้ MVCC), พฤติกรรมจริงของ Vercel serverless cold start/timeout กับ Gemini และข้อมูลเก่า (legacy rows) ที่อยู่ในฐานข้อมูล production จริง

---

## 3. คลังกฎธุรกิจที่อ้างอิงได้ (BL01: Requirements & Open Decisions)

| Rule ID | กฎธุรกิจที่ระบุไว้ในเอกสาร | แหล่งอ้างอิงเจตนา | ผู้กระทำ / ขอบเขต | ข้อขัดแย้งหรือจุดที่ยังเปิดอยู่ |
| --- | --- | --- | --- | --- |
| `BR-01` | แยกสิทธิ์ 3 บทบาท (`owner`, `cashier`, `kitchen`); `manager` เก่าเข้าใช้งานไม่ได้; 1 บัญชีสังกัดได้ไม่เกิน 1 ร้าน และคำเชิญที่ยังไม่ยืนยัน (`user_id IS NULL`) ไม่ให้สิทธิ์ | [docs/roles-and-kitchen.md](file:///c:/project_scansip/docs/roles-and-kitchen.md#L11-L32) | `owner`, `cashier`, `kitchen`, `new-user` | ไม่มี DB unique constraint บน `staff.user_id` หรือ `(store_id, lower(trim(email)))` |
| `BR-02` | ตั้งจำนวนโต๊ะได้ `1–15` โต๊ะต่อร้าน (`MIN_TABLE_COUNT`–`MAX_TABLE_COUNT`); ลดจำนวนโต๊ะไม่ได้หากโต๊ะนั้นเปิดอยู่หรือมีออเดอร์ค้างทำ/ค้างเสิร์ฟ/ค้างชำระ | [lib/table-settings.ts](file:///c:/project_scansip/lib/table-settings.ts#L1-L2), [app/page.tsx](file:///c:/project_scansip/app/page.tsx#L88), [docs/superpowers/specs/2026-11-22-operations-screens-design.md](file:///c:/project_scansip/docs/superpowers/specs/2026-11-22-operations-screens-design.md#L20) | `owner` | Route สั่งอาหาร/บิล/QR ยังตรวจเลขโต๊ะสูงสุดถึง `50` แทน `15` (`BLF-09`) |
| `BR-03` | หนึ่งรอบเปิดโต๊ะต่อหนึ่งบิล (`currentSessionToken`); สั่งเพิ่มรวมในบิลเดิม; บิลที่จ่ายครบยังเป็นรอบปัจจุบันจนกว่าจะปิดโต๊ะ; เปิดรอบใหม่ได้เลขบิลและ QR ใหม่ | [docs/customer-cart.md](file:///c:/project_scansip/docs/customer-cart.md#L59-L68) | `cashier`, `owner`, `customer` | `GET /api/bills?view=history` จำกัด 10,000 ออเดอร์อาจตัดยอดกลางบิล (`BLF-05`) |
| `BR-04` | QR สั่งอาหารมีอายุ 24 ชั่วโมง (`86,400,000 ms`) ครบเวลาพอดีถือว่าหมดอายุไม่มีช่วงผ่อนผัน; ไม่มีปุ่มต่ออายุใน UI; QR หมดอายุไม่ปิดโต๊ะและไม่ลบบิลเดิม | [docs/customer-qr-expiry.md](file:///c:/project_scansip/docs/customer-qr-expiry.md#L7-L20) | `customer`, `cashier`, `owner` | [app/page.tsx](file:///c:/project_scansip/app/page.tsx#L73-L92) เขียนแค่ "ใช้ได้จนกว่าจะปิดโต๊ะ" ไม่แจ้งอายุ 24 ชม. (`BLF-09`) |
| `BR-05` | ส่งออเดอร์ด้วย `requestId` (UUID v4) ป้องกันออเดอร์ซ้ำ; payload เดิมคืนออเดอร์เดิมโดยไม่ตัดโควตาแม้เมนูหมดหรือเปลี่ยนราคา; payload ต่างกันด้วย `requestId` เดิมตอบ `409` | [docs/customer-cart.md](file:///c:/project_scansip/docs/customer-cart.md#L5-L12) | `customer` | `requestId` ยังเป็น optional เพื่อรองรับ API เดิม (ผู้เรียกที่ไม่ส่งไม่ได้รับการป้องกัน) |
| `BR-06` | ราคาคิดจากฐานข้อมูลฝั่งเซิร์ฟเวอร์เป็นจำนวนเต็มสตางค์ (`unitPrice` และ `menuName` snapshot ตอนสั่ง); ไม่มีส่วนลด คูปอง หรือท็อปปิ้งบวกราคาอัตโนมัติ | [docs/demo-features.md](file:///c:/project_scansip/docs/demo-features.md#L27), [app/page.tsx](file:///c:/project_scansip/app/page.tsx#L82) | `customer`, `owner`, `cashier` | รายงานและแดชบอร์ดยังคำนวณด้วย float (`BLF-04`); เพดานออเดอร์ไม่ตรงกับเพดานรับเงิน (`BLF-01`) |
| `BR-07` | ครัวปรับสถานะรายเมนูไปข้างหน้าเท่านั้น (`pending` → `preparing` → `ready`); เสร็จทุกเมนูจึงเปลี่ยนออเดอร์เป็น `served`; ห้ามย้อนสถานะ | [docs/roles-and-kitchen.md](file:///c:/project_scansip/docs/roles-and-kitchen.md#L7), [lib/permissions.ts](file:///c:/project_scansip/lib/permissions.ts#L24-L32) | `kitchen`, `owner` | ออเดอร์เก่า (`servingRequired=false`) ที่จ่ายก่อนทำไม่เปลี่ยนเป็น `completed` เมื่อครัวทำครบ (`BLF-06`) |
| `BR-08` | ออเดอร์ใหม่ (`servingRequired=true`) ต้องครัวทำเสร็จ (`served`) ก่อนหน้าร้านกดเสิร์ฟ (`deliveredAt`); รับเงินก่อนเสิร์ฟได้ แต่ปิดโต๊ะต้องทำ เสิร์ฟ และรับเงินครบ | [docs/demo-features.md](file:///c:/project_scansip/docs/demo-features.md#L23-L29) | `cashier`, `owner` | `BillBoard` โหมด history ไม่มีปุ่มยืนยันเสิร์ฟสำหรับรอบเก่า (`BLF-05`) |
| `BR-09` | รับเงินสร้าง `bill_payments` เก็บ `method` (`cash`/`transfer`), `amountCents`, `receivedCents`, `changeCents`, `receivedBy`, `createdAt`; เงินสดต้องไม่น้อยกว่ายอด, เงินโอนต้องตรงยอดพอดี (`change=0`); ยอดเปลี่ยนระหว่างตรวจต้องตอบ `409` | [docs/demo-features.md](file:///c:/project_scansip/docs/demo-features.md#L26-L27), [db/schema.ts](file:///c:/project_scansip/db/schema.ts#L101-L116) | `cashier`, `owner` | ไม่เก็บ `transactionRef` ของการโอน (`BLF-03`); `PATCH /api/orders/[id]` เก่ายังแก้ `paid` โดยไม่สร้าง `bill_payments` (`BLF-05`) |
| `BR-10` | ยกเลิกได้เฉพาะออเดอร์ที่ยังไม่ชำระ (`unpaid`) และยังไม่เสิร์ฟ (`deliveredAt IS NULL`) ต้องมีเหตุผล 1–300 ตัวอักษร; บันทึก `cancelledBy`/`Label`/`At` ฝั่งเซิร์ฟเวอร์; ห้ามเปิดเผย audit ให้ลูกค้า; **ยังไม่มีระบบคืนเงิน** | [docs/demo-features.md](file:///c:/project_scansip/docs/demo-features.md#L25), [docs/improvement-plan.md](file:///c:/project_scansip/docs/improvement-plan.md#L125-L132) | `cashier`, `owner` | ค่า `refunded` ใน schema/UI ยังถูกนับรวมในยอดขาย/ยอดบิล (`BLF-02`); ต้องกำหนดนโยบายคืนเงิน (`DEC-02`) |
| `BR-11` | คำขอลูกค้า (`assistance`/`bill`) 1 รายการค้างต่อประเภทต่อรอบโต๊ะ; กดซ้ำคืนคำขอเดิม; หลังพนักงานปิดงานมี cooldown 30 วิ; ปิดโต๊ะจะ resolve คำขอค้างอัตโนมัติ; ไม่เปลี่ยนยอดเงินหรือปิดโต๊ะ | [docs/customer-cart.md](file:///c:/project_scansip/docs/customer-cart.md#L42-L46) | `customer`, `cashier`, `owner` | สอดคล้องกับโค้ด |
| `BR-12` | รายงานแยกยอดขายตามวันที่สั่ง (รวมที่ยังไม่จ่าย ไม่รวมยกเลิก) และยอดรับเงินจริงตาม `bill_payments.created_at` (หลังหักเงินทอน) ทั้งหมดอ้างอิงเวลาไทย `UTC+7` | [docs/improvement-plan.md](file:///c:/project_scansip/docs/improvement-plan.md#L102-L109) | `owner` | ยอดขายใช้ float เกิด drift ใน API และ CSV (`BLF-04`) |
| `BR-13` | โควตาป้องกันการใช้งานเกินขอบเขต: ออเดอร์ `6/60s` & `60/60m` ต่อโต๊ะ; อัปโหลด `10/60s` & `100/24h` (เจ้าของ) / `3/60s` & `10/24h` (onboarding) ต่อบัญชี; AI `cooldown 5s`, `40/รอบโต๊ะ`, `CHAT_DAILY_STORE_LIMIT` (ค่าเริ่มต้น `100/วันไทย`) ต่อร้าน | [docs/write-abuse-protection.md](file:///c:/project_scansip/docs/write-abuse-protection.md#L5-L27), [docs/demo-features.md](file:///c:/project_scansip/docs/demo-features.md#L45-L60) | `customer`, `owner`, `new-user` | ไม่มีนโยบายตรวจสอบและปลดบล็อกกรณีผู้ใช้งานสุจริตติดเพดาน (`DEC-05`) |
| `BR-14` | พร้อมเพย์แสดง QR จากหมายเลขที่ร้านตั้ง (เบอร์โทร 10 หลักหรือเลข 13 หลัก) ตามยอดค้างของรอบโต๊ะ; พนักงานต้องตรวจเงินเข้าบัญชีร้านเอง ไม่ตรวจสลิปอัตโนมัติ | [app/page.tsx](file:///c:/project_scansip/app/page.tsx#L96), [docs/customer-cart.md](file:///c:/project_scansip/docs/customer-cart.md#L41) | `customer`, `cashier`, `owner` | ยังไม่มีข้อกำหนด VAT 7%, ใบเสร็จ/ใบกำกับภาษี, ใบลดหนี้ (`DEC-01`) และไม่มีการกันสลิปซ้ำ (`BLF-03`) |
| `BR-15` | เวลาทำการร้าน (`openingTime`, `closingTime`) กำหนดรูปแบบ `HH:mm` (รองรับข้ามคืน เช่น `18:00–02:00`) | [lib/store-validation.ts](file:///c:/project_scansip/lib/store-validation.ts#L21-L26) | `owner`, `customer` | ยังไม่มีกฎว่าควรใช้แสดงผลอย่างเดียวหรือบังคับปิดรับออเดอร์นอกเวลา (`DEC-04`) |

---

## 4. ตารางการเปลี่ยนสถานะของระบบหลัก (BL02: State Transition Tables)

### 4.1 วงจรชีวิตโต๊ะและรอบบิล (`tables`)
*สถานะที่เป็นไปได้ตาม schema:* `available`, `occupied`, `reserved` *(หมายเหตุ: `reserved` มีอยู่ใน enum และ guard ของ `sync_tables` แต่ไม่มี UI/API สร้างสถานะนี้)*  
*สถานะแสดงผลหน้าร้านที่คำนวณได้ (`lib/table-board.ts`):* `free`, `open`, `cooking`, `ready`, `unpaid`, `done`, `checking`

| สถานะต้นทาง | Actor | Trigger | Guard (เงื่อนไขฝั่งเซิร์ฟเวอร์) | ผลลัพธ์ (Effect) | สถานะปลายทาง / ผลบันทึก (Persisted Result) |
| --- | --- | --- | --- | --- | --- |
| `available` | `owner`, `cashier` | `POST /api/tables` (`open_session`) | Lock `stores` → `tables`; โต๊ะมีอยู่จริงและไม่ซ้ำเลข | สร้าง `tk_<32hex>` (`currentSessionToken`), `qr_<64hex>` (`currentQrToken`), `qrExpiresAt = now + 24h`, `sessionStartedAt = now` | `tables.status = "occupied"` + token ใหม่ |
| `occupied` | `owner`, `cashier` | `POST /api/tables` (`open_session`) | `status === "occupied" && currentSessionToken != null` | Idempotent: คืนแถวเดิมโดยไม่เปลี่ยน QR และไม่ต่อเวลา 24 ชม. | คงเดิม (`occupied`) |
| `occupied` | `owner`, `cashier` | `POST /api/tables` (`renew_qr`, API-only) | `expectedQrToken === customerQrToken(table)` (ไม่ตรงตอบ `409`) | ออก `currentQrToken` และ `qrExpiresAt` ใหม่โดยคง `currentSessionToken` เดิม | `occupied` (บิลเดิม, QR ใหม่) |
| `occupied` | `owner`, `cashier` | `POST /api/tables` (`close_session`) | `expectedSessionToken === table.currentSessionToken` (ไม่ตรงตอบ `409`); **ไม่มี**ออเดอร์ที่ไม่ยกเลิกซึ่ง `unpaid` หรือ `pending`/`preparing` หรือ (`servingRequired && deliveredAt IS NULL`) (หากมีตอบ `409`) | ปิด `service_requests` ที่ค้างเป็น `resolved`; ล้าง `currentSessionToken`, `currentQrToken`, `qrExpiresAt`, `sessionStartedAt` เป็น `null` | `tables.status = "available"` (Terminal ของรอบบิล; บิลเดิมย้ายเข้าประวัติ) |
| `available` | `owner` | `POST /api/tables` (`sync_tables`, ลดโต๊ะ) | `role === "owner"`; `1 <= count <= 15`; โต๊ะที่ถูกลบต้อง `available`, `currentSessionToken IS NULL` และไม่มีออเดอร์ค้าง (ตอบ `409` หากมี) | ลบแถว `tables` ที่ `tableNumber > count`; FK `orders.tableId` เป็น `SET NULL` โดยคง `tableNumber` snapshot | ลบแถวโต๊ะ (Terminal) |

### 4.2 วงจรชีวิตออเดอร์ การทำอาหาร การเสิร์ฟ และการชำระเงิน (`orders` + `order_items` + `bill_payments`)
*สถานะออเดอร์:* `pending`, `preparing`, `served` (ครัวทำเสร็จครบ), `completed` *(Terminal)*, `cancelled` *(Terminal)*  
*สถานะรายเมนู:* `pending` → `preparing` → `ready` *(Terminal ของการทำอาหาร)*  
*สถานะการเงิน:* `unpaid` → `paid` *(Terminal ที่มีใช้งาน)* | `refunded` *(มีใน enum/UI แต่ไม่มี transition ฝั่ง API)*

| สถานะต้นทาง | Actor | Trigger | Guard (เงื่อนไขฝั่งเซิร์ฟเวอร์) | ผลลัพธ์ (Effect) | สถานะปลายทาง / ผลบันทึก |
| --- | --- | --- | --- | --- | --- |
| *(ใหม่)* | `customer` (QR) | `POST /api/orders` | Lock `stores` → `tables`; QR ผ่าน `assertCustomerQr`; replay `requestKey` ก่อนเช็กเมนู/โควตา; เมนูทุกตัว `isAvailable=true`; `cents <= 9,999,999,999`; ผ่าน `ORDER_LIMITS` | คำนวณยอดจากราคาฐานข้อมูลเป็นสตางค์, บันทึก `orders` (`servingRequired=true`) + `order_items` + อัปเดต `chat_rate_limits` ใน transaction เดียว | `status="pending"`, `paymentStatus="unpaid"`, `items[].status="pending"` |
| `pending` / `preparing` | `kitchen`, `owner` | `PATCH /api/orders/[id]` (`itemId`+`itemStatus` หรือ `finishAll: true`) | Lock `orders`; ไม่ใช่ `completed`/`cancelled`; `canAdvanceItem(from, to)` ห้ามย้อนกลับ (`409`); `cashier` ถูกปฏิเสธ (`403`) | อัปเดต `order_items.status`; คำนวณ `orders.status = aggregateCookingStatus(lines)` | `preparing` (บางรายการเริ่ม/เสร็จ) หรือ `served` (ครบทุกชิ้น) — *หมายเหตุ `BLF-06`: ไม่เปลี่ยนเป็น `completed` แม้เป็นออเดอร์เก่าที่ `paid` + `servingRequired=false`* |
| `served` (`servingRequired=true`, `deliveredAt=null`) | `cashier`, `owner` | `PATCH /api/orders/[id]` (`{ delivered: true }`) | `role !== "kitchen"`; `status === "served" && needsServing(order)` (หากยังไม่ครบตอบ `409`; หากเสิร์ฟแล้วคืนผลเดิมแบบ idempotent) | ตั้ง `deliveredAt = now`; หาก `paymentStatus === "paid"` เปลี่ยนเป็น `completed` | `served` (หากยังไม่จ่าย) หรือ `completed` *(Terminal)* (หากจ่ายแล้ว) |
| `pending`/`preparing`/`served` (`unpaid`) | `cashier`, `owner` | `POST /api/bills/[id]/payment` | Lock `stores` → `tables` → `orders`; ตรวจ `expectedOrderIds` และ `expectedTotalCents` ตรง snapshot ปัจจุบัน (`409` หากเปลี่ยน); `amount <= MAX_PAYMENT_CENTS`; เงินสด `received >= amount`, เงินโอน `received === amount` | สร้าง 1 แถวใน `bill_payments`; อัปเดตออเดอร์ค้างทั้งหมดในรอบนั้นเป็น `paymentStatus="paid"`, `paymentId=receipt.id`; ออเดอร์ที่ `served && !needsServing` เปลี่ยนเป็น `completed` | `paymentStatus="paid"`; `status="completed"` *(Terminal)* เมื่อทำและเสิร์ฟครบแล้ว |
| `pending`/`preparing`/`served` (`unpaid`, `deliveredAt=null`) | `cashier`, `owner` | `PATCH /api/orders/[id]` (`{ status: "cancelled", cancellationReason }`) | `role !== "kitchen"`; ยังไม่ `paid`, ยังไม่ `deliveredAt`, ยังไม่ `completed`/`cancelled` (`409`); เหตุผลยาว 1–300 ตัวอักษร (`400`) | บันทึก `status="cancelled"`, `cancelledBy`, `cancelledByLabel`, `cancelledAt`, `cancellationReason` | `status="cancelled"` *(Terminal)* |
| `served` (`servingRequired=false`, `unpaid`) | `cashier`, `owner` | `PATCH /api/orders/[id]` (`{ paymentStatus: "paid" }`) *(Legacy path)* | `order.servingRequired === false` (ออเดอร์ใหม่ถูกบล็อกด้วย `400`) | ตั้ง `paymentStatus="paid"` **โดยไม่สร้าง `bill_payments` และไม่ตั้ง `paymentId`** (`BLF-05`) | `paymentStatus="paid"`, `paymentId=null` |

### 4.3 วงจรชีวิตคำเชิญพนักงาน (`staff`) และคำขอลูกค้า (`service_requests`)
| เอนทิตี | ต้นทาง → ปลายทาง | Actor / Trigger | Guard | ผลบันทึก |
| --- | --- | --- | --- | --- |
| `staff` | *(ใหม่)* → `pending` (`userId=null`) | `owner` / `POST /api/staff` | Lock `stores`; อีเมลไม่ซ้ำเจ้าของร้านและไม่ซ้ำในร้าน (`409`); บทบาท `cashier`/`kitchen` เท่านั้น; ผ่าน `STAFF_WRITE_LIMITS` | สร้างแถว `staff` ที่ยังไม่มีสิทธิ์ |
| `staff` | `pending` → `accepted` (`userId=uid`) | `new-user` / `POST /api/staff/invitations` | `lockAccount(user.id)`; อีเมลยืนยันแล้ว; ยังไม่มีร้าน/สิทธิ์อื่น (`409`); Lock แถวคำเชิญ; `storeId`+`role` ตรงกับที่ผู้ใช้เห็น (`409`) | ตั้ง `staff.userId = user.id` |
| `staff` | `pending` → *(ลบ)* | `new-user` / `DELETE /api/staff/invitations` | เฉพาะแถวที่ `userId IS NULL` และตรงอีเมลยืนยันแล้ว | ลบคำเชิญ (ไม่สามารถลบสมาชิกที่ยืนยันแล้ว) |
| `staff` | `pending`/`accepted` → *(ลบ/เปลี่ยนบทบาท)* | `owner` / `DELETE` หรือ `PATCH /api/staff/[id]` | อยู่ในร้านเดียวกัน; ห้ามแก้/ลบ `owner` หรือ `store.ownerId` (`404`) | ลบสิทธิ์หรือเปลี่ยน `cashier` ↔ `kitchen` |
| `service_requests` | *(ใหม่)* → `pending` → `resolved` | `customer` (`POST /api/customer/requests`) → `cashier`/`owner` (`PATCH /api/service-requests/[id]` หรือ `close_session`) | `POST` ล็อกร้าน/โต๊ะ, มี partial unique index กันค้างซ้ำ, cooldown 30 วิหลังรายการล่าสุด; `PATCH` เปลี่ยนเฉพาะ `pending` (`409` หากซ้ำ) | บันทึก `status="resolved"`, `resolvedAt=now` |

---

## 5. การวิเคราะห์เฉพาะทางรายหัวข้อ (`BL03`–`BL13`)

### 5.1 BL03: การคำนวณเงิน (Money, Units, Rounding & Boundaries)
*สกุลเงิน:* รองรับเฉพาะ `THB` (`lib/store-validation.ts:36-38`); ไม่มีภาษี (VAT) หรือส่วนลด/คูปองในระบบปัจจุบัน  
*การคำนวณอิสระเทียบกับผลรันจริงในตัวจำลอง (`bl-audit.mjs`, `bl-audit-2.mjs`):*

| สถานการณ์ (Given / When / Then) | ยอดคำนวณอิสระ (Exact) | ผลจากระบบที่สังเกตได้ | ความสอดคล้อง | Case ID |
| --- | --- | --- | --- | --- |
| ปกติ: สั่งเมนูราคา `฿50.00` × 2 ชิ้น + `฿20.00` × 1 ชิ้น (ไคลเอนต์ปลอม `unitPrice: "1.00"`) | `12,000` สตางค์ (`฿120.00`) | `POST /api/orders` ใช้ราคาฐานข้อมูลได้ `totalAmount: "120.00"`; เปลี่ยนราคาเมนูภายหลังไม่แก้ `order_items.unit_price` | ตรงกัน | `BLC-07` |
| ขอบเขตศูนย์: เมนูฟรี `฿0.00` × 1 ชิ้น → เสิร์ฟครบ → ปิดโต๊ะก่อนรับเงิน → รับเงินสด `฿0.00` → ปิดโต๊ะ | `0` สตางค์ (`unpaidOrderIds = 1`); ปิดโต๊ะก่อนรับเงินต้องถูกบล็อก (`409`), รับเงิน `0` ได้ (`200`) แล้วปิดโต๊ะได้ (`200`) | เซิร์ฟเวอร์ทำงานถูกต้องทุกขั้น **แต่** `BillBoard` โหมด history แถวสรุปตรวจ `bill.unpaidCents > 0` แสดง `"ชำระครบ"` แทนค้างรับเงิน (`components/bill-board.tsx:82-84`) | **ไม่ตรงกันที่ UI สรุป (`BLF-10`)** | `BLC-10` |
| ขอบเขตเศษสตางค์: ออเดอร์ `0.10` + `0.20` + (`19.99 × 3 = 59.97`) | `6,027` สตางค์ (`฿60.27` เป๊ะ) | `receipts.totalCents = 6027` (`฿60.27`) **แต่** `/api/reports` ได้ `totalRevenue = 60.269999999999996`, `/api/dashboard/stats` ได้ `todaySales = 60.269999999999996`, CSV พิมพ์ `"60.269999999999996"` | **ผิดพลาดจาก float drift (`BLF-04`)** | `BLC-09` |
| ขอบเขตสูงสุด: เมนู `฿500,000.00` × 50 ชิ้น = `฿25,000,000.00` (`2,500,000,000` สตางค์) | หากสั่งได้ต้องรับเงินและปิดโต๊ะได้ หรือปฏิเสธตั้งแต่ขั้นสั่งซื้อ | `POST /api/orders` ยอมรับ (`201`, `"25000000.00"`) → `POST /api/bills/[id]/payment` ปฏิเสธถาวร (`400`, เกิน `MAX_PAYMENT_CENTS = 2,000,000,000`) → `close_session` ปฏิเสธ (`409`) | **Deadlock ถาวร (`BLF-01`)** | `BLC-08` |
| ส่วนลด/คูปอง (0% / สูงสุด) และภาษี | — | ไม่มีฟีเจอร์ส่วนลด/คูปอง/ภาษีในระบบ | `N/A` (ส่วนลด) / `Blocked` (VAT ใน `BL13`) | `BLC-11`, `BLC-28` |

### 5.2 BL04: เวลา นาฬิกาธุรกิจ และขอบเขตปฏิทิน (Time & Calendar Boundaries)
*นาฬิกาธุรกิจ:* โซนเวลา `Asia/Bangkok` (`UTC+7`, ไม่มี DST) สำหรับวันตัดยอดรายงาน, แดชบอร์ด, ตัวกรองวันที่บิล และโควตา AI รายวันของร้าน ส่วนอายุ QR 24 ชม. และ write rate-limit ใช้ elapsed time (`ms`) จากเวลาเซิร์ฟเวอร์ (ไม่ผูกปฏิทิน)

| กรณีขอบเขตเวลา (Fixed Test Clock) | Expected | Actual | ผลลัพธ์ | Case ID |
| --- | --- | --- | --- | --- |
| QR 24 ชม.: `expiresAt - 1ms` / `=== expiresAt` / `expiresAt + 1ms` | ใช้งานได้ (`null`) / หมดอายุ (`qr_expired`) / หมดอายุ (`qr_expired`) ไม่มี grace period | ตรงตามเอกสารทั้ง 3 จุด; QR เก่าที่ไม่มี `sessionStartedAt` ปฏิเสธทันที (`qr_expired`) | `Pass` | `BLC-12` |
| เที่ยงคืนไทย (`16:59:59.999Z` vs `17:00:00.000Z`) + สิ้นเดือน `2026-03-31` (`month`, `month-1` = ก.พ. 28 วัน, `3m` = ม.ค.–มี.ค.) + ปีอธิกสุรทิน `2024-02-29` (`month-1` จาก `2024-03-31` = ก.พ. 29 วัน) | แบ่งวัน/เดือนถูกต้องครบทุกวัน ไม่เกิด overflow วันที่ 31 → มี.ค. | ผลรัน `bl-audit.mjs` + `reports.test.mjs`: ก.พ. 2026 = 28 วัน (`฿100`), มี.ค. 2026 = 31 วัน (`฿500`), `3m` = `["ม.ค. 2026","ก.พ. 2026","มี.ค. 2026"]` (`฿600`), ก.พ. 2024 = 29 วัน (`฿50`) | `Pass` | `BLC-13` |
| วันที่ไม่มีจริงในปฏิทินบน `GET /api/bills?date=2026-02-30` | ปฏิเสธด้วย `400` (`"ตัวกรองบิลไม่ถูกต้อง"`) | คืน HTTP `200` (`data: []`) เพราะ `Date.parse("2026-02-30")` ใน JS เลื่อนเป็น `2026-03-02` โดยไม่เป็น `NaN` | `Fail` (`BLF-09`) | `BLC-14` |

### 5.3 BL05: การทำงานพร้อมกัน (Concurrency vs Sequential Replay)
- **การตรวจแบบ True Concurrent Overlap (`BLC-15` — `Blocked`):**
  - ในซอร์สโค้ดมีการวางลำดับ lock ที่สอดคล้องกันเพื่อกัน deadlock คือ `stores (FOR UPDATE)` → `tables (FOR UPDATE)` → `orders / chat_rate_limits (FOR UPDATE)` ใน [app/api/orders/route.ts](file:///c:/project_scansip/app/api/orders/route.ts#L61-L62), [app/api/tables/route.ts](file:///c:/project_scansip/app/api/tables/route.ts#L72-L75), [app/api/bills/[id]/payment/route.ts](file:///c:/project_scansip/app/api/bills/%5Bid%5D/payment/route.ts#L29-L34) และใช้ `pg_advisory_xact_lock` ใน [lib/account-lock.ts](file:///c:/project_scansip/lib/account-lock.ts#L8) กับ [lib/write-rate-limit.ts](file:///c:/project_scansip/lib/write-rate-limit.ts#L23)
  - อย่างไรก็ตาม ในสภาพแวดล้อมตรวจสอบนี้ **ไม่มี PostgreSQL instance ชั่วคราวแบบแยกส่วน** และตัวจำลอง `tests/helpers.mjs` ไม่จำลอง `FOR UPDATE` หรือ advisory lock จริง (และไม่อนุญาตให้รัน `tests/staff-invitations.integration.mjs` กับ Supabase จริง) จึงไม่สามารถสร้างหลักฐาน overlap ของสอง connection พร้อมกันบน PostgreSQL ได้ → **จัดสถานะ `Blocked`**
- **การตรวจแบบ Serialized Queue / Sequential Contention Replay ในตัวจำลอง (`BLC-16` — `Fail`):**
  - *Upload quota contention (`Promise.all` 15 คำขอพร้อมกันผ่าน serialized transaction queue ใน `tests/menu-upload-quota.test.mjs`):* ผ่าน 10 ครั้ง, ถูกปฏิเสธ `429` 5 ครั้ง, ตัวนับคงที่ 10 — **ตรงตามกติกา**
  - *Double-payment replay (`bl-audit-2.mjs`):* แคชเชียร์คนที่ 1 จ่าย `฿150.00` ได้ `200` (สร้าง `bill_payments` 1 แถว, ออเดอร์ `completed`), แคชเชียร์คนที่ 2 ส่ง snapshot เดิมซ้ำถูกปฏิเสธ `409` และไม่มีการสร้างใบรับเงินซ้ำ — **ตรงตามกติกา**
  - *Concurrent slug collision (`PUT /api/store`, `bl-audit.mjs`):* เมื่อ DB คืน PostgreSQL unique violation `23505` บน `stores.slug`, `apiError()` ไม่แปลงเป็น `409` แต่คืน **`500`** (`BLF-07`); และตาราง `staff` ยังไม่มี DB unique index เป็นแนวป้องกันชั้นที่สอง (`BLF-07`)

### 5.4 BL06 & BL07: การส่งซ้ำ (Retries) และความสำเร็จบางส่วน (Partial Success)
- **BL06 (Retries & Idempotency — `BLC-17`, `BLC-18`: `Pass` ในขอบเขตจำลอง):**
  - `POST /api/orders` ที่มี `requestId` เดิมและ payload เดิมคืนออเดอร์เดิมโดยไม่สร้างซ้ำและไม่ตัดโควตา (แม้เมนูเปลี่ยนราคาหรือหมดแล้ว); หากเปลี่ยนรายการด้วย `requestId` เดิมตอบ `409`
  - `POST /api/customer/requests` คืนคำขอ `pending` เดิม; `open_session` คืนรอบเดิม; `delivered: true` คืนค่าเดิม; `close_session` / `renew_qr` / `PATCH /api/service-requests/[id]` ที่ stale ตอบ `409`
  - *ข้อจำกัดที่บันทึกไว้ตามเอกสาร:* ลูกค้า API ที่ไม่ส่ง `requestId` จะไม่ได้รับการกันซ้ำ (`docs/customer-cart.md:12`)
- **BL07 (Partial Success — `BLC-19`: `Pass`, `BLC-20`: `Fail`):**
  - *Notification / Polling ล้มเหลว (`BLC-19`):* ระบบแจ้งเตือนใช้ DB polling + Web Audio API ฝั่งเบราว์เซอร์ (`playOrderSound`); เมื่อจำลอง `AudioContext` โยน error (`bl-audit-2.mjs`) ฟังก์ชันไม่ crash และเมื่อ API บิล/โต๊ะล้มเหลว `useBills` คง `stale = true` ป้องกันการรับเงินจากยอดเก่าโดยข้อมูล DB ยังครบถ้วน
  - *Storage vs DB (`BLC-20`):* `POST /api/menu` และ `updateMenuItem` เรียก `cleanupFailedMenuUpload()` เมื่อบันทึก DB ล้มเหลว และ `PUT /api/store` ไม่ทำให้การบันทึกพังเมื่อลบโลโก้เก่าไม่สำเร็จ **แต่** `POST /api/upload` (ใช้ตอน onboarding / settings / menu) อัปโหลดไฟล์ลง public bucket ทันทีก่อนมีการบันทึก DB ใด ๆ หากผู้ใช้ปิดหน้าหรือการบันทึกขั้นถัดไปล้มเหลว ไฟล์จะค้างใน Storage ถาวรโดยไม่มีกระบวนการเก็บกวาด (`BLF-08`)

### 5.5 BL08 & BL09: การย้อนรายการ (Reversal) และการกระทบยอด (Reconciliation)
- **BL08 (Reversal — `BLC-21`: `Pass`, `BLC-22`: `Fail`):**
  - ก่อนเสิร์ฟและก่อนรับเงิน: ยกเลิกได้ผ่าน `PATCH /api/orders/[id]` พร้อมเหตุผล 1–300 ตัวอักษร บันทึก `cancelledBy`/`Label`/`At` ฝั่งเซิร์ฟเวอร์ หักออกจากยอดบิล/ลูกค้า/รายงาน และซ่อน audit จากฝั่งลูกค้า
  - หลังรับเงินหรือหลังเสิร์ฟ: ถูกบล็อกด้วย `409` ตาม `docs/demo-features.md:25` **แต่** สถานะ `paymentStatus = "refunded"` ถูกกำหนดไว้ใน `db/schema.ts`, `lib/bills-server.ts` และ UI โดยไม่มี API คืนเงิน และเมื่อมีแถวสถานะ `refunded` (`bl-audit.mjs` — `฿250.00`):
    - `bill.totalCents = 25000`, `bill.refundedCents = 25000`, `bill.paidCents = 0`, `bill.unpaidCents = 0`
    - `customerSession.total = 250`, `reports.totalRevenue = 250`, `dashboard.todaySales = 250`, `reports.receipts.totalCents = 25000`
    - เกิดความขัดแย้งทางบัญชีทั้งฝั่งรายได้และเงินรับจริง (`BLF-02`)
- **BL09 (Reconciliation — `BLC-23`: `Fail`):**
  - **การตัดยอดกลางบิลที่ 10,000 ออเดอร์:** จำลองร้านที่มี 10,003 ออเดอร์ (`bl-audit-2.mjs`) โดยบิลที่อยู่รอยต่อมี 5 ออเดอร์รวม `฿500.00` — `GET /api/bills?view=history` ดึงได้เพียง 2 ออเดอร์รวม `฿200.00` โดยไม่มี flag แจ้งว่าข้อมูลถูกตัดทอน (`BLF-05`)
  - **ออเดอร์เก่าชำระเงินโดยไม่มี `bill_payments`:** `PATCH /api/orders/[id]` ด้วย `{ paymentStatus: "paid" }` บนออเดอร์ที่ `servingRequired = false` คืน `200`, ตั้ง `paymentStatus = "paid"`, `paymentId = null` และสร้าง `0` แถวใน `bill_payments` ทำให้ยอดรับเงินใน `/api/reports` ต่ำกว่ายอดออเดอร์ที่จ่ายแล้ว (`BLF-05`)
  - **ออเดอร์ค้างเสิร์ฟในรอบเก่า:** `components/bill-board.tsx:125` แสดงปุ่ม `"เสิร์ฟแล้ว · ครบออเดอร์นี้"` เฉพาะเมื่อ `bill.current === true` เท่านั้น จึงไม่สามารถเคลียร์ออเดอร์เก่าที่ค้างเสิร์ฟจากหน้า `ประวัติบิล` ได้ (`BLF-05`)
  - **ไม่มีเครื่องมือตรวจจับรายการค้าง/ไม่สมดุล:** ยังไม่มีหน้าหรือ job ตรวจหา (1) `orders.paymentStatus = 'paid'` ที่ `paymentId IS NULL`, (2) ยอดรวม `orders` ที่ไม่ตรงกับ `bill_payments` และ (3) ไฟล์กำพร้าใน Storage

### 5.6 BL10, BL11, BL12: Subscription, Fair Use และ User Content
- **BL10 (Subscription Lifecycle — `BLC-24`: `N/A`):** โปรเจกต์ไม่มีระบบสมาชิกแบบรายเดือน/รายปี (SaaS plan), trial, renewal, proration หรือ recurring billing ในโค้ดและเอกสาร
- **BL11 (Abuse & Fair Use — `BLC-25`: `Blocked`):**
  - *สิทธิประโยชน์ที่เสี่ยงถูกใช้เกินขอบเขตและขีดจำกัดที่มีอยู่:*
    1. **ฟรี AI แนะนำเมนู (Gemini API cost):** เว้น 5 วินาที, 40 ครั้ง/รอบโต๊ะ, 100 ครั้ง/ร้าน/วันไทย (`CHAT_DAILY_STORE_LIMIT`) เก็บใน `chat_rate_limits` (เปลี่ยน QR ไม่รีเซ็ต, แชร์ข้าม instance)
    2. **การยิงสร้างออเดอร์ spam:** 6 ครั้ง/60 วินาที และ 60 ครั้ง/60 นาที ต่อโต๊ะ (เปลี่ยน QR ไม่รีเซ็ต)
    3. **การอัปโหลดรูปภาพฟรี (Storage cost):** เจ้าของร้าน 10/60s & 100/24h ต่อบัญชี; ก่อนสร้างร้าน 3/60s & 10/24h ต่อบัญชี เฉพาะโลโก้ (รวมทั้ง 3 ช่องทางและนับแม้ไฟล์เสีย/Storage ล้มเหลว)
    4. **คำขอเรียกพนักงาน/เช็กบิล:** 1 pending ต่อประเภทต่อรอบ + cooldown 30 วินาที
    5. **การยิงคำเชิญ/หมวดหมู่/พนักงาน:** 30/60s & 300/24h (`staff`, `categories`); 20/60s & 100/24h (`invitations`)
  - *ผลตรวจการทำซ้ำเกินเพดานในตัวจำลอง:* ทุกข้อจำกัดตอบ `429` พร้อม `Retry-After` และข้อความภาษาไทย (ยืนยันใน `write-abuse.test.mjs`, `customer-ai.test.mjs`, `menu-upload-quota.test.mjs`, `security-hardening.test.mjs`)
  - *เหตุที่จัดเป็น `Blocked` (Product Decision `DEC-05`):* ยังไม่มีเอกสารนโยบายว่าใครเป็นผู้ตรวจสอบกรณีสงสัยการใช้งานผิดปกติ และไม่มีช่องทางกู้คืน/ปลดล็อกให้ลูกค้าหรือร้านที่ติดเพดานโดยสุจริต (เช่น โต๊ะงานเลี้ยงขนาดใหญ่สั่งเกิน 6 ครั้ง/นาที หรือเจ้าของร้านอัปโหลดเมนูแรกเข้าเกิน 100 รูป/วัน)
- **BL12 (User Content & Moderation — `BLC-26`: `Blocked`):**
  - *เนื้อหาที่ผู้ใช้ส่งเข้าระบบ:* ชื่อร้าน/โลโก้, ชื่อ/คำอธิบาย/รูปเมนู (สาธารณะผ่าน `/api/store`, `/api/menu`, `/r/[storeSlug]`), หมายเหตุออเดอร์/รายการอาหาร (เห็นเฉพาะพนักงานร้านและลูกค้าโต๊ะเดียวกันในรอบนั้น), ข้อความแชต AI (ไม่ลง DB, หายเมื่อรีเฟรช)
  - *การลบเนื้อหา:* `deleteMenuItem` ลบแถว `menu_items` และลบไฟล์รูปจาก Supabase Storage (`menu-photos`) ทันที (หากรูปถูกลบจะหายจาก `/api/menu` และหน้าลูกค้าทันที ส่วน `order_items.menuName` ยังเก็บ snapshot ประวัติการขายตามเจตนา)
  - *เหตุที่จัดเป็น `Blocked` (Product Decision `DEC-06`):* ไม่มีระบบรีวิว/คอมเมนต์สาธารณะของลูกค้า แต่หากเปิดรับหลายร้านสมัครใช้งานสาธารณะ ปัจจุบันยังไม่มี workflow แจ้งรายงานเนื้อหาไม่เหมาะสม (reporting), ตรวจสอบ (review), บันทึกผู้ลบ/เหตุผล/เวลา (moderation audit log) หรืออุทธรณ์ (appeal)

### 5.7 BL13: การชำระเงินแบบไทยและเอกสารภาษี (Thai Payments & Tax Documents)
- **PromptPay EMVCo QR & การโอนเงิน (`BLC-27` — `Fail`):**
  - [lib/promptpay.ts](file:///c:/project_scansip/lib/promptpay.ts) สร้าง EMVCo Tag 29 (`A000000677010111`) พร้อม Tag `010212` (dynamic amount), สกุลเงิน `764` (THB), ประเทศ `TH` และ `CRC16-CCITT` ถูกต้องทั้งเบอร์โทร 10 หลัก (`0066...`) และเลขประจำตัว/ผู้เสียภาษี 13 หลัก; ปฏิเสธยอด `<= 0` และเกิน `99,999,999.99` (`bl-audit.mjs`)
  - *ข้อบกพร่องที่ยืนยันแล้ว (`BLF-03`):*
    1. `POST /api/bills/[id]/payment` ไม่มีฟิลด์เก็บเลขอ้างอิงธุรกรรมธนาคาร (`transactionRef`), ไม่มี slip verification กับ API ธนาคาร/ผู้ให้บริการ และไม่ป้องกันการใช้สลิปโอนเงินใบเดียวปิดสองบิล (ยืนยันใน `bl-audit-2.mjs`: ปิดบิลโต๊ะ 1 และโต๊ะ 2 สำเร็จทั้งคู่ `200` แม้ส่ง `transactionRef` ซ้ำ โดย `bill_payments` ไม่บันทึกฟิลด์ดังกล่าว)
    2. PromptPay QR (Tag 29) ไม่มีวันหมดอายุใน payload และไม่มีเลข Reference 1/2 ประจำบิล (แบบ Tag 30 Bill Payment) ทำให้หากลูกค้าจ่ายช้า/ยอดขาด/ยอดเกิน/โอนซ้ำ ระบบไม่สามารถจับคู่หรือปฏิเสธอัตโนมัติได้ ต้องพึ่งพนักงานตรวจเองทั้งหมด (ซึ่ง [app/page.tsx](file:///c:/project_scansip/app/page.tsx#L96) ระบุไว้บางส่วนแล้ว แต่ยังขาด audit reference ฝั่งบัญชี)
    3. ไม่รองรับ PromptPay e-Wallet ID 15 หลัก (`Tag 03`) ตามมาตรฐาน EMVCo ไทย (`bl-audit.mjs`: `eWallet15Supported: false`)
- **ภาษีมูลค่าเพิ่ม (VAT) และเอกสารภาษีไทย (`BLC-28` — `Blocked`):**
  - ซอร์สโค้ดและเอกสารปัจจุบัน **ไม่มี** การคำนวณ VAT 7% (ทั้ง VAT-inclusive และ VAT-exclusive), ไม่มีข้อมูลผู้ขาย/ผู้ซื้อ (เลขประจำตัวผู้เสียภาษี, ชื่อสาขา/สำนักงานใหญ่, ที่อยู่), ไม่มีเลขที่ใบเสร็จรับเงิน/ใบกำกับภาษีแบบ running number ต่อเนื่อง, ไม่มีกลไกออกซ้ำ (reissue) / ยกเลิกใบกำกับภาษี และไม่มีใบลดหนี้ (`ใบลดหนี้`) หลังการคืนเงิน
  - จัดสถานะ **`Blocked`** และส่งต่อ **Product Owner และนักบัญชี (`DEC-01`)** เพื่อยืนยันว่าร้านค้าเป้าหมายอยู่ในระบบ VAT หรือไม่ และต้องออกเอกสารภาษีในขอบเขตผลิตภัณฑ์หรือไม่

---

## 6. สรุปสถานะการตรวจและความครอบคลุม (Status Counts & Execution Coverage)

| สถานะ (Status) | จำนวน (Cases) | รายการ Case ID |
| --- | ---: | --- |
| **Pass** | 11 | `BLC-02`, `BLC-03`, `BLC-05`, `BLC-06`, `BLC-07`, `BLC-12`, `BLC-13`, `BLC-17`, `BLC-18`, `BLC-19`, `BLC-21` |
| **Fail** | 11 | `BLC-01`, `BLC-04`, `BLC-08`, `BLC-09`, `BLC-10`, `BLC-14`, `BLC-16`, `BLC-20`, `BLC-22`, `BLC-23`, `BLC-27` |
| **Blocked** | 4 | `BLC-15`, `BLC-25`, `BLC-26`, `BLC-28` |
| **Not tested** | 0 | — |
| **N/A** | 2 | `BLC-11`, `BLC-24` |
| **รวมทั้งหมด** | **28** | (`BLC-01`–`BLC-28`, นับแต่ละ Case ID เพียง 1 ครั้ง) |

- **Execution coverage:** `(Pass + Fail) / (Pass + Fail + Blocked + Not tested)` = `(11 + 11) / (11 + 11 + 4 + 0)` = **`22 / 26 = 84.6%`**
- **หมายเหตุขอบเขตหลักฐาน:** กรณี `Pass` ทั้ง 11 รายการยืนยันผ่านชุดทดสอบในตัวจำลอง (in-memory DB / mock Auth / fixed clock) จึงพิสูจน์พฤติกรรมที่ simulated boundary เท่านั้น ยังไม่แทนการทดสอบบน PostgreSQL จริงและเบราว์เซอร์จริง

---

## 7. บัญชีหลักฐานกลาง (Unified Evidence Ledger)

### 7.1 ตารางผลการตรวจสอบรายกรณี
| Case ID | Topic IDs | Requirement | Method and fixture | Expected | Actual | Status and reason | Evidence IDs |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `BLC-01` | `BL01` | กฎธุรกิจและข้อกำหนดเอกสารต้องสอดคล้องกับโค้ดทุกจุด (`BR-01`–`BR-15`) | ตรวจเอกสาร `docs/*.md`, `app/page.tsx` เทียบกับซอร์สโค้ด | ไม่มีความขัดแย้งเรื่องขอบเขตโต๊ะ อายุ QR การตัดยอดบิล หรือสถานะคืนเงิน | พบขัดแย้ง 4 จุด: `MAX_TABLE_COUNT=15` vs route `50`; หน้าแรกไม่ระบุอายุ QR 24 ชม.; `limit: 10_000` ขัดเอกสารไม่ตัดยอดบิล; `refunded` ไม่มี workflow | **Fail** — เอกสารและซอร์สโค้ดขัดแย้งกันโดยตรง | `BLE-01`, `BLE-04`, `BLE-10`, `BLE-13` |
| `BLC-02` | `BL02` | วงจรชีวิตโต๊ะ `available` ↔ `occupied` และ guard ป้องกันปิด/ลดโต๊ะที่มีงานค้าง (`BR-02`, `BR-03`) | `npm test` (`table-management`, `table-close-session`, `table-board`) ใน in-memory fixture | เปิดซ้ำได้ token เดิม, ปิด/ลดโต๊ะที่ค้างอาหาร/เสิร์ฟ/เงินถูกปฏิเสธ `409`, ปิดโต๊ะว่างได้ `200` | ผ่านครบทุกกรณี (`exit 0`) | **Pass** — ยืนยันใน simulated boundary | `BLE-02` |
| `BLC-03` | `BL02` | วงจรชีวิตออเดอร์ใหม่ (`servingRequired=true`), สถานะรายเมนู, เสิร์ฟ และบทบาท (`BR-07`, `BR-08`) | `npm test` (`kitchen-orders`, `serving-payments`, `bills`) ใน in-memory fixture | ครัวห้ามย้อนสถานะ/รับเงิน/เสิร์ฟ; จ่ายก่อนเสิร์ฟได้แต่ไม่จบจนกว่าเสิร์ฟครบ; ครบแล้วเปลี่ยนเป็น `completed` | ผ่านครบทุกกรณี (`exit 0`) | **Pass** — ยืนยันใน simulated boundary | `BLE-02` |
| `BLC-04` | `BL02` | ออเดอร์เก่า (`servingRequired=false`) ที่จ่ายเงินแล้ว เมื่อครัวทำครบควรปิดเป็น `completed` (`BR-07`, `BR-08`) | `bl-audit.mjs` (`BLC-04-legacy-paid-before-cook`) เรียก `PATCH /api/orders/[id] { finishAll: true }` | ออเดอร์เปลี่ยนเป็น `completed` เนื่องจากชำระแล้วและไม่ต้องยืนยันเสิร์ฟ | คืน `200` แต่ออเดอร์ค้างที่ `status: "served"` (`paymentStatus: "paid"`) | **Fail** — ขาดการตรวจ auto-complete หลังทำอาหารเสร็จ | `BLE-03`, `BLE-06` |
| `BLC-05` | `BL02` | วงจรคำเชิญพนักงาน: 1 บัญชีต่อ 1 ร้าน, ยืนยันด้วยอีเมลที่ verify, `manager` ถูกบล็อก (`BR-01`) | `npm test` (`staff-invitations`, `auth-routing`) ใน in-memory fixture | คำเชิญค้างไม่ให้สิทธิ์, รับคำเชิญร้านที่สองถูกปฏิเสธ `409`, ลบสิทธิ์มีผลทันที | ผ่านครบทุกกรณี (`exit 0`) | **Pass** — ยืนยันใน simulated boundary | `BLE-02` |
| `BLC-06` | `BL02` | วงจรคำขอลูกค้า `pending` → `resolved` และปิดอัตโนมัติเมื่อปิดโต๊ะ (`BR-11`) | `npm test` (`customer-session`) ใน in-memory fixture | แยกประเภท `assistance`/`bill`, resolve ได้เฉพาะหน้าร้าน/เจ้าของ, ปิดโต๊ะจบคำขอค้าง | ผ่านครบทุกกรณี (`exit 0`) | **Pass** — ยืนยันใน simulated boundary | `BLE-02` |
| `BLC-07` | `BL03` | คำนวณยอดสั่งซื้อฝั่งเซิร์ฟเวอร์เป็นสตางค์ ใช้ราคาฐานข้อมูล และคง snapshot ราคาเดิม (`BR-06`) | `npm test` (`customer-cart`, `store-identity`, `write-abuse`) | เมิน `unitPrice` จากไคลเอนต์, รองรับเมนูซ้ำคนละหมายเหตุ, ราคาเดิมไม่เปลี่ยนเมื่อแก้เมนู | ผ่านครบทุกกรณี (`exit 0`) | **Pass** — ยืนยันใน simulated boundary | `BLE-02` |
| `BLC-08` | `BL03`, `BL02` | ขอบเขตยอดสูงสุดระหว่าง `POST /api/orders` กับ `POST /api/bills/[id]/payment` ต้องชำระและปิดโต๊ะได้ (`BR-06`, `BR-09`) | `bl-audit-2.mjs` (`BLC-08`) สั่ง `฿500,000 × 50 = ฿25,000,000` แล้วเรียกจ่ายเงินและปิดโต๊ะ | ปฏิเสธตั้งแต่ขั้นสั่งซื้อ หรือรับเงินและปิดโต๊ะได้สำเร็จ | สั่งได้ `201` (`"25000000.00"`), รับเงินล้มเหลว `400` (`MAX_PAYMENT_CENTS`), ปิดโต๊ะล้มเหลว `409` | **Fail** — เกิด table deadlock ถาวรสำหรับยอดเกิน 20 ล้านบาท | `BLE-05`, `BLE-06` |
| `BLC-09` | `BL03`, `BL09` | ยอดขายในรายงาน แดชบอร์ด และ CSV ต้องตรงตามสตางค์เหมือน `receipts` (`BR-06`, `BR-12`) | `bl-audit.mjs` (`BLC-09`) ใส่ออเดอร์ `0.10`, `0.20`, `59.97` และ `bill_payments = 6027` | ทุกแหล่งคืน `60.27` (`6027` สตางค์) และ CSV แสดง `60.27` | `receipts.totalCents = 6027` แต่ `reports.totalRevenue`, `dashboard.todaySales` และ CSV ได้ `60.269999999999996` | **Fail** — floating-point drift ในรายงานและ CSV | `BLE-03`, `BLE-09` |
| `BLC-10` | `BL03`, `BL02` | ชำระบิลเงินสด/โอน/ยอด `฿0.00` และป้ายสถานะบิลต้องสอดคล้องกัน (`BR-09`) | `npm test` (`bills`) + `bl-audit-2.mjs` (`BLC-10`) + ตรวจ `components/bill-board.tsx:82-84` | บิล `฿0.00` ที่ยังไม่จ่ายต้องแสดงค้างชำระทั้งฝั่งเซิร์ฟเวอร์และแถวสรุป UI | เซิร์ฟเวอร์ทำงานถูก (`409` ก่อนจ่าย, `200` หลังจ่าย `0`) แต่ `BillBoard` โหมด history เช็ก `unpaidCents > 0` แสดง `"ชำระครบ"` ทั้งที่ยังมีปุ่มรับเงิน | **Fail** — ป้ายสรุป history ขัดแย้งกับสถานะ `unpaidOrderIds` | `BLE-02`, `BLE-05`, `BLE-14` |
| `BLC-11` | `BL03` | ลำดับการคิดส่วนลด/คูปอง/โปรโมชัน (0% และสูงสุด) | ตรวจ schema, routes และเอกสาร `app/page.tsx:82` | — | ระบบไม่มีฟีเจอร์ส่วนลด คูปอง หรือโปรโมชัน | **N/A** — ฟีเจอร์ส่วนลด/คูปองไม่ได้อยู่ในขอบเขตระบบ | `BLE-01`, `BLE-04` |
| `BLC-12` | `BL04` | ขอบเขตหมดอายุ QR 24 ชม. ที่ `-1ms`, ครบเวลาพอดี และ `+1ms` (`BR-04`) | `npm test` (`customer-qr`) + `bl-audit.mjs` (`BLC-12-13`) ด้วย fixed clock | `-1ms` = `null` (ผ่าน), `exact` = `qr_expired`, `+1ms` = `qr_expired`, legacy ไม่มีเวลา = `qr_expired` | ตรงตามคาดทุกจุด | **Pass** — ยืนยันด้วย fixed clock ใน simulated boundary | `BLE-02`, `BLE-03` |
| `BLC-13` | `BL04` | ขอบเขตเวลาไทย `UTC+7`: เที่ยงคืน, ข้ามปี, สิ้นเดือน 31 มี.ค., ปีอธิกสุรทิน 29 ก.พ. (`BR-12`, `BR-13`) | `npm test` (`reports`, `customer-ai`) + `bl-audit.mjs` (`BLC-12-13`) ด้วย fixed clock | ก.พ. 2026 = 28 วัน, มี.ค. 2026 = 31 วัน, ก.พ. 2024 = 29 วัน, `3m` ตรง 3 เดือน, AI reset ที่ 00:00 น. เวลาไทย | ตรงตามคาดทุกกรณี | **Pass** — ยืนยันด้วย fixed clock ใน simulated boundary | `BLE-02`, `BLE-03` |
| `BLC-14` | `BL04` | ตัวกรองวันที่ไม่ถูกต้อง (`2026-02-30`) บน `GET /api/bills` ต้องถูกปฏิเสธ (`BR-03`) | `bl-audit.mjs` (`BLC-14`) เรียก `GET /api/bills?date=2026-02-30` | ตอบ HTTP `400` (`"ตัวกรองบิลไม่ถูกต้อง"`) | ตอบ HTTP `200` พร้อม `data: []` เนื่องจาก `Date.parse` เลื่อนเป็น `2026-03-02` | **Fail** — validation พลาดวันที่ rollover | `BLE-03`, `BLE-13` |
| `BLC-15` | `BL05` | การล็อกพร้อมกันจริงบน PostgreSQL (`FOR UPDATE`, `pg_advisory_xact_lock`) ระหว่าง 2 connection ที่ทับซ้อนกัน | ตรวจโค้ด lock order และ `tests/staff-invitations.integration.mjs` (ห้ามรันต่อ DB จริง) | 2 transaction ที่เข้าพร้อมกันต้องถูก serialize โดยไม่ double-accept หรือ double-pay | ไม่สามารถจำลอง overlap ของ 2 DB connection จริงในสภาพแวดล้อมแยกส่วนได้ (`helpers.mjs` ไม่จำลอง DB lock) | **Blocked** — ขาด disposable PostgreSQL harness; รายงาน sequential replay แยกใน `BLC-16` | `BLE-04`, `BLE-07` |
| `BLC-16` | `BL05` | การแข่งซ้ำในตัวจำลองแบบ serialized queue / sequential replay (upload quota, double-pay, stale close, slug collision `23505`) | `npm test` (`menu-upload-quota`, `bills`, `table-close-session`) + `bl-audit.mjs` (`BLC-16d`) + `bl-audit-2.mjs` (`BLC-16`) | Upload quota รับ 10/15, double-pay ตอบ `409`, slug ซ้ำตอบ `409` | Upload quota & double-pay ผ่าน **แต่** `PUT /api/store` ที่เจอ `23505` คืน `500` แทน `409` และ `staff` ขาด DB unique index | **Fail** — race ของ slug คืน `500` และขาด DB-level unique guard บน `staff` | `BLE-02`, `BLE-03`, `BLE-04`, `BLE-05`, `BLE-07` |
| `BLC-17` | `BL06` | การส่งออเดอร์ซ้ำด้วย `requestId` เดิมต้อง idempotent และ payload เปลี่ยนต้อง `409` (`BR-05`) | `npm test` (`customer-cart`, `write-abuse`) | ส่งซ้ำคืนออเดอร์เดิมไม่กินโควตาแม้เมนูเปลี่ยน/หมด; payload เปลี่ยนคืน `409` | ผ่านครบทุกกรณี (`exit 0`) | **Pass** — ยืนยันใน simulated boundary (หมายเหตุ: `requestId` เป็น optional) | `BLE-02` |
| `BLC-18` | `BL06` | การส่งซ้ำของ service request, `open_session`, `delivered`, `close_session`, `renew_qr`, `resolve` (`BR-03`, `BR-11`) | `npm test` (`customer-session`, `table-management`, `table-close-session`, `customer-qr`) | Action ที่ idempotent คืนผลเดิม; action ที่ stale คืน `409` โดยไม่มีผลข้างเคียงซ้ำ | ผ่านครบทุกกรณี (`exit 0`) | **Pass** — ยืนยันใน simulated boundary | `BLE-02` |
| `BLC-19` | `BL07` | การล้มเหลวของเสียงแจ้งเตือนฝั่งเบราว์เซอร์หรือ polling error ต้องไม่ทำให้สิทธิ์/บัญชีเพี้ยน | `npm test` (`service-panels`, `frontdesk-board`) + `bl-audit-2.mjs` (`BLC-19`) | `playOrderSound` ไม่ throw เมื่อ `AudioContext` ถูกบล็อก; `stale=true` บล็อกปุ่มรับเงินจนโหลดใหม่สำเร็จ | ตรงตามคาด (`threw: false` และ test ผ่านครบ) | **Pass** — ยืนยันใน simulated boundary | `BLE-02`, `BLE-05` |
| `BLC-20` | `BL07`, `BL09` | Partial failure ระหว่าง Storage และ DB ต้องไม่ทิ้งข้อมูลค้างหรือทำให้บันทึกพัง (`BR-13`) | `npm test` (`menu-upload-quota`, `store-settings`, `customer-ai`) + ตรวจ `app/api/upload/route.ts` | ล้มเหลวหลังอัปโหลดต้องเก็บกวาดหรือมีกลไก reconciliation; ล้มเหลวลบไฟล์เก่าต้องไม่ยกเลิกการบันทึกใหม่ | `POST /api/menu`, `updateMenuItem`, `PUT /api/store` จัดการดี **แต่** `POST /api/upload` ที่ไคลเอนต์ไม่บันทึกต่อทิ้งไฟล์กำพร้าใน public bucket ถาวรโดยไม่มี GC | **Fail** — ขาดกลไก reconciliation/cleanup สำหรับไฟล์กำพร้าจาก `/api/upload` | `BLE-02`, `BLE-11` |
| `BLC-21` | `BL08` | การยกเลิกก่อนเสิร์ฟ/ก่อนรับเงินต้องมีเหตุผล บันทึกผู้ยกเลิก หักยอด และซ่อน audit จากลูกค้า (`BR-10`) | `npm test` (`kitchen-orders`, `bills`, `service-panels`) | บังคับเหตุผล 1–300 ตัวอักษร, ห้ามเขียนทับเมื่อซ้ำ, ตัดออกจากยอดรวม, ซ่อน `cancelledBy`/`Reason` จากลูกค้า | ผ่านครบทุกกรณี (`exit 0`) | **Pass** — ยืนยันใน simulated boundary | `BLE-02` |
| `BLC-22` | `BL08`, `BL09` | การย้อนรายการหลังเสิร์ฟ/รับเงิน และความสอดคล้องของสถานะ `refunded` (`BR-10`) | `npm test` (`kitchen-orders`) + `bl-audit.mjs` (`BLC-22`) ใส่แถว `paymentStatus: "refunded"` `฿250` | ห้ามยกเลิกหลังจ่าย/เสิร์ฟ; หากมี `refunded` ต้องไม่นับเป็นยอดขาย/เงินรับสุทธิ | ยกเลิกหลังจ่าย/เสิร์ฟถูกบล็อก `409` **แต่** ออเดอร์ `refunded` ยังถูกนับใน `bill.totalCents` (`25000`), `customerSession.total` (`250`), `reports.totalRevenue` (`250`), `dashboard.todaySales` (`250`) และ `receipts.totalCents` (`25000`) | **Fail** — ตัวเลขบัญชีและหน้าลูกค้าขัดแย้งเมื่อมีสถานะ `refunded` | `BLE-02`, `BLE-03`, `BLE-08` |
| `BLC-23` | `BL09` | การกระทบยอดระหว่าง `orders`, `bill_payments`, `/api/bills` และ `/api/reports` (`BR-03`, `BR-09`, `BR-12`) | `bl-audit.mjs` (`BLC-23a`), `bl-audit-2.mjs` (`BLC-23b`) + ตรวจ `components/bill-board.tsx:125` | ทุกรายการ `paid` มี `bill_payments`; บิลไม่ถูกตัดกลางบิล; รอบเก่าเคลียร์งานค้างได้ | (a) `PATCH /api/orders/[id]` เก่าตั้ง `paid` โดยไม่มี `bill_payments` (`0` แถว); (b) บิลรอยต่อ 10,000 ออเดอร์ถูกตัดจาก `฿500` เหลือ `฿200`; (c) หน้าประวัติบิลไม่มีปุ่มเสิร์ฟ | **Fail** — พบจุดที่ยอดไม่สมดุลและตัดยอดกลางบิล | `BLE-03`, `BLE-05`, `BLE-10`, `BLE-14` |
| `BLC-24` | `BL10` | วงจร Subscription, trial, renewal, proration และ recurring invoice | ตรวจ `db/schema.ts`, `app/api/**`, `docs/*.md` | — | ไม่มีระบบ subscription หรือ recurring billing | **N/A** — ไม่อยู่ในขอบเขตผลิตภัณฑ์ | `BLE-01`, `BLE-04` |
| `BLC-25` | `BL11` | ทดสอบการใช้ทรัพยากรเกินเพดาน (AI, ออเดอร์, อัปโหลด, คำขอ) และตรวจสอบนโยบายปลดบล็อก (`BR-13`) | `npm test` (`customer-ai`, `write-abuse`, `menu-upload-quota`, `security-hardening`) + ตรวจ `docs/write-abuse-protection.md` | บล็อก `429` ตามเพดานและมีนโยบาย/ขั้นตอนกู้คืนให้ผู้ใช้ที่ถูกบล็อกผิดพลาด | การบล็อก `429` ทำงานครบทุก endpoint **แต่ไม่มีนโยบายหรือขั้นตอน review/ปลดบล็อกกรณี false positive** | **Blocked** — ขาดนโยบายการตรวจสอบและกู้คืน (ส่งต่อ Product Owner `DEC-05`) | `BLE-01`, `BLE-02` |
| `BLC-26` | `BL12` | วงจรเนื้อหาผู้ใช้ (เมนู/รูป/โน้ต) การลบ และการ moderation/appeal | `npm test` (`menu-create`, `role-access`) + ตรวจ `app/actions/menu.ts` และ `docs/` | ลบเมนูแล้วรูปและรายการหายจากหน้า/API; มีขั้นตอนรายงาน/ลบ/อุทธรณ์สำหรับเนื้อหาสาธารณะ | ลบเมนูและรูปทำงานถูกและโน้ตลูกค้าเป็นส่วนตัว **แต่ไม่มี workflow แจ้งลบ/audit/appeal สำหรับหน้าร้านสาธารณะ** | **Blocked** — ขาดนโยบาย platform moderation (ส่งต่อ Product Owner `DEC-06`) | `BLE-02`, `BLE-11` |
| `BLC-27` | `BL13` | PromptPay EMVCo QR และความถูกต้องของการรับเงินโอน (กันสลิปซ้ำ, อ้างอิง, ขาด/เกิน/ช้า) (`BR-14`) | `bl-audit.mjs` (`BLC-27`) + `bl-audit-2.mjs` (`BLC-27b`) + ตรวจ `lib/promptpay.ts`, `app/api/bills/[id]/payment/route.ts` | QR ถูกมาตรฐาน EMVCo; 1 รายการโอนต้องไม่ปิด 2 บิลได้ และต้องมีหลักฐานอ้างอิงที่ตรวจสอบได้ | QR 10/13 หลักและ CRC16 ถูก **แต่** `bill_payments` ไม่เก็บและไม่กันซ้ำ `transactionRef`, ไม่มี slip verification, ปิด 2 บิลด้วย ref เดียวกันได้ (`200`/`200`), ไม่รองรับ e-Wallet 15 หลัก | **Fail** — ขาดหลักฐานอ้างอิงและกลไกกันสลิปโอนซ้ำระหว่างบิล | `BLE-03`, `BLE-05`, `BLE-12` |
| `BLC-28` | `BL13` | คำนวณ VAT 7% และเอกสารภาษีไทย (ใบเสร็จรับเงิน, ใบกำกับภาษี, ใบลดหนี้, เลขรัน) | ตรวจ `db/schema.ts`, `app/api/**`, `lib/**`, `docs/*.md` | คำนวณ VAT และออก/ยกเลิกเอกสารภาษีตามกฎธุรกิจและกรมสรรพากร | ยังไม่มีข้อกำหนดจากธุรกิจ/นักบัญชี และไม่มีโค้ด VAT หรือเอกสารภาษีในระบบ | **Blocked** — ขาดข้อกำหนดธุรกิจและคำยืนยันจากนักบัญชีไทย (`DEC-01`) | `BLE-01`, `BLE-04` |

### 7.2 รายการหลักฐานอ้างอิง (Evidence Catalog)
- **`BLE-01`:** เอกสารข้อกำหนด [docs/roles-and-kitchen.md](file:///c:/project_scansip/docs/roles-and-kitchen.md), [docs/demo-features.md](file:///c:/project_scansip/docs/demo-features.md), [docs/customer-cart.md](file:///c:/project_scansip/docs/customer-cart.md), [docs/customer-qr-expiry.md](file:///c:/project_scansip/docs/customer-qr-expiry.md), [docs/write-abuse-protection.md](file:///c:/project_scansip/docs/write-abuse-protection.md), [docs/improvement-plan.md](file:///c:/project_scansip/docs/improvement-plan.md), [docs/superpowers/specs/2026-11-22-operations-screens-design.md](file:///c:/project_scansip/docs/superpowers/specs/2026-11-22-operations-screens-design.md) และ [app/page.tsx](file:///c:/project_scansip/app/page.tsx#L60-L110)
- **`BLE-02`:** ผลรันคำสั่ง `npm test` (`node --test tests/*.test.mjs`) ในสภาพแวดล้อมแยกส่วน (in-memory fixtures): `exit code 0`, **452/452 pass, 0 fail** (duration ~17.1s)
- **`BLE-03`:** ผลรันสคริปต์ตรวจสอบชั่วคราวชุดที่ 1 ในโฟลเดอร์ disposable (`bl-audit.mjs`, `exit code 0`) ตรวจ `BLC-04`, `BLC-09`, `BLC-12`, `BLC-13`, `BLC-14`, `BLC-16d`, `BLC-22`, `BLC-23a`, `BLC-27` (สรุปค่าที่สังเกตได้ไว้ในส่วนที่ 5 และ 7.1)
- **`BLE-04`:** โครงสร้างฐานข้อมูลและ constraint ใน [db/schema.ts](file:///c:/project_scansip/db/schema.ts#L15-L200) (รวม `paymentStatusEnum` บรรทัด 21–25, `billPayments` บรรทัด 101–116, `orders` บรรทัด 125–155, `staff` บรรทัด 190–200)
- **`BLE-05`:** ผลรันสคริปต์ตรวจสอบชั่วคราวชุดที่ 2 ในโฟลเดอร์ disposable (`bl-audit-2.mjs`, `exit code 0`) ตรวจ `BLC-08` (real UUID, `order=201`, `pay=400`, `close=409`), `BLC-10` (`฿0.00` order), `BLC-16` (double-pay `200`→`409`), `BLC-19` (broken `AudioContext` `threw=false`), `BLC-23b` (10,003 orders boundary truncation `50000→20000` cents), `BLC-27b` (transfer without ref dedup `200`/`200`)
- **`BLE-06`:** [app/api/orders/route.ts](file:///c:/project_scansip/app/api/orders/route.ts#L80-L81), [lib/payments.ts](file:///c:/project_scansip/lib/payments.ts#L2), [app/api/bills/[id]/payment/route.ts](file:///c:/project_scansip/app/api/bills/%5Bid%5D/payment/route.ts#L21-L40), [app/api/orders/[id]/route.ts](file:///c:/project_scansip/app/api/orders/%5Bid%5D/route.ts#L88-L119)
- **`BLE-07`:** [app/api/store/route.ts](file:///c:/project_scansip/app/api/store/route.ts#L80-L94), [lib/auth.ts](file:///c:/project_scansip/lib/auth.ts#L80-L94), [lib/account-lock.ts](file:///c:/project_scansip/lib/account-lock.ts#L1-L10), [tests/staff-invitations.integration.mjs](file:///c:/project_scansip/tests/staff-invitations.integration.mjs#L53-L71)
- **`BLE-08`:** [lib/bills-server.ts](file:///c:/project_scansip/lib/bills-server.ts#L45-L53), [lib/customer-session-view.ts](file:///c:/project_scansip/lib/customer-session-view.ts#L16-L21), [app/api/reports/route.ts](file:///c:/project_scansip/app/api/reports/route.ts#L133-L140), [app/api/dashboard/stats/route.ts](file:///c:/project_scansip/app/api/dashboard/stats/route.ts#L60-L84)
- **`BLE-09`:** [app/api/reports/route.ts](file:///c:/project_scansip/app/api/reports/route.ts#L138-L173), [app/api/dashboard/stats/route.ts](file:///c:/project_scansip/app/api/dashboard/stats/route.ts#L62-L97), [lib/report-export.ts](file:///c:/project_scansip/lib/report-export.ts#L18-L20)
- **`BLE-10`:** [app/api/bills/route.ts](file:///c:/project_scansip/app/api/bills/route.ts#L8-L48), [app/api/orders/[id]/route.ts](file:///c:/project_scansip/app/api/orders/%5Bid%5D/route.ts#L103-L119)
- **`BLE-11`:** [app/api/upload/route.ts](file:///c:/project_scansip/app/api/upload/route.ts#L13-L35), [lib/menu-upload-cleanup.ts](file:///c:/project_scansip/lib/menu-upload-cleanup.ts#L8-L21), [app/actions/menu.ts](file:///c:/project_scansip/app/actions/menu.ts#L17-L78)
- **`BLE-12`:** [lib/promptpay.ts](file:///c:/project_scansip/lib/promptpay.ts#L19-L52), [components/customer-session-panel.tsx](file:///c:/project_scansip/components/customer-session-panel.tsx#L76-L195), [app/api/bills/[id]/payment/route.ts](file:///c:/project_scansip/app/api/bills/%5Bid%5D/payment/route.ts#L42-L49)
- **`BLE-13`:** [lib/table-settings.ts](file:///c:/project_scansip/lib/table-settings.ts#L1-L2), [app/api/bills/route.ts](file:///c:/project_scansip/app/api/bills/route.ts#L17-L18), [app/api/orders/route.ts](file:///c:/project_scansip/app/api/orders/route.ts#L43), [lib/customer-session.ts](file:///c:/project_scansip/lib/customer-session.ts#L34), [app/r/[storeSlug]/page.tsx](file:///c:/project_scansip/app/r/%5BstoreSlug%5D/page.tsx#L12)
- **`BLE-14`:** [components/bill-board.tsx](file:///c:/project_scansip/components/bill-board.tsx#L82-L85), [components/bill-board.tsx](file:///c:/project_scansip/components/bill-board.tsx#L125)

---

## 8. ข้อบกพร่องที่ยืนยันแล้ว จัดกลุ่มตามสาเหตุราก (Confirmed Findings)

### `BLF-01` — เพดานยอดสั่งซื้อสูงกว่าเพดานรับเงินทำให้บิลเกิน 20 ล้านบาทรับเงินและปิดโต๊ะไม่ได้ถาวร
- **ความรุนแรง:** `P1` (Major Impact)
- **Journey ที่กระทบ:** ลูกค้าสั่งอาหาร (`POST /api/orders`) → หน้าร้านรับเงิน (`POST /api/bills/[id]/payment`) → ปิดโต๊ะ (`POST /api/tables`)
- **ผลกระทบทางธุรกิจ:** หากมีเมนูราคาสูงหรือสั่งสะสมหลายรอบในบิลเดียวจนยอดค้างเกิน `฿20,000,000.00` (ซึ่ง `POST /api/orders` อนุญาตถึง `฿99,999,999.99` และยังสั่งเพิ่มได้หลายครั้ง) ระบบจะปฏิเสธการรับเงินด้วย `400` ตลอดไป และบล็อกการปิดโต๊ะ (`409`) จนกว่าจะยกเลิกออเดอร์หรือแก้ฐานข้อมูลตรง
- **หลักฐาน:** `BLC-08`, `BLE-05`, `BLE-06` ([app/api/orders/route.ts](file:///c:/project_scansip/app/api/orders/route.ts#L81) เทียบกับ [lib/payments.ts](file:///c:/project_scansip/lib/payments.ts#L2) และ `integer` ของ [db/schema.ts](file:///c:/project_scansip/db/schema.ts#L106-L108))
- **การทำซ้ำอย่างปลอดภัย:** ใน in-memory fixture สร้างเมนูราคา `500000.00`, สั่ง 50 ชิ้น (`201`, `"25000000.00"`), เรียก `POST /api/bills/[id]/payment` ด้วย `2_500_000_000` สตางค์ → ได้ `400`, เรียก `close_session` → ได้ `409`
- **ความมั่นใจ:** High
- **แนวทางแก้ไขที่เล็กที่สุด:** บังคับเพดานใน `POST /api/orders` ให้ยอดออเดอร์ใหม่รวมกับยอดค้างชำระเดิมของรอบโต๊ะไม่เกิน `MAX_PAYMENT_CENTS` (`2_000_000_000` สตางค์) และจำกัดราคาเมนูสูงสุดให้สอดคล้องกัน (หรือเปลี่ยนคอลัมน์ `bill_payments.*_cents` เป็น `bigint` หากต้องการรองรับยอดสูงกว่านี้)
- **เกณฑ์ทดสอบซ้ำที่วัดผลได้:** การสั่งซื้อครั้งเดียวหรือหลายครั้งสะสมในรอบเดียวที่ทำให้ยอดค้างเกิน `MAX_PAYMENT_CENTS` ต้องถูกปฏิเสธตั้งแต่ `POST /api/orders` ด้วย `400` และยอดที่ `<= MAX_PAYMENT_CENTS` ต้องรับเงินและปิดโต๊ะได้ `200`

### `BLF-02` — สถานะ `refunded` ขาด workflow และยังถูกนับรวมในยอดขาย/ยอดบิล/ยอดรับเงิน
- **ความรุนแรง:** `P1` (Major Impact)
- **Journey ที่กระทบ:** บิลหน้าร้าน (`/frontdesk`, `/frontdesk/orders`), หน้าลูกค้า (`/r/...`), แดชบอร์ด (`/dashboard`) และรายงาน (`/dashboard/reports`)
- **ผลกระทบทางธุรกิจ:** ปัจจุบัน schema และ UI มีสถานะ `"refunded"` แล้ว แต่หากมีการบันทึกคืนเงินในฐานข้อมูล ยอดที่คืนแล้วจะยังคงถูกนับเป็นยอดรวมที่ลูกค้าต้องดู (`sessionTotals`), ยอดรวมบิล (`bill.totalCents`), ยอดขายรายงาน (`totalRevenue`), แดชบอร์ด (`todaySales`) และเงินรับจริง (`receipts.totalCents`) ทำให้รายได้สูงเกินจริงและไม่มีประวัติผู้คืนเงิน
- **หลักฐาน:** `BLC-22`, `BLE-03`, `BLE-04`, `BLE-08` ([lib/bills-server.ts](file:///c:/project_scansip/lib/bills-server.ts#L45-L50), [lib/customer-session-view.ts](file:///c:/project_scansip/lib/customer-session-view.ts#L16-L21), [app/api/reports/route.ts](file:///c:/project_scansip/app/api/reports/route.ts#L133-L140), [app/api/dashboard/stats/route.ts](file:///c:/project_scansip/app/api/dashboard/stats/route.ts#L65))
- **การทำซ้ำอย่างปลอดภัย:** ใส่แถวออเดอร์ `paymentStatus: "refunded"`, `totalAmount: "250.00"` และ `billPayments: 25000` ใน fixture → ตรวจ `buildBills`, `sessionTotals`, `/api/reports`, `/api/dashboard/stats` พบว่าทุกจุดยังนับ `250` เต็มจำนวน
- **ความมั่นใจ:** High
- **แนวทางแก้ไขที่เล็กที่สุด:** ระยะสั้นให้หัก `refunded` ออกจากยอดขายสุทธิหรือแยกแสดง `gross` vs `refunded` vs `net` อย่างสอดคล้องทุกจุด; ระยะถัดไปเมื่อ Product Owner กำหนดนโยบาย (`DEC-02`) ให้เพิ่ม endpoint คืนเงินพร้อมตาราง/รายการ ledger ติดลบ (`bill_refunds` หรือ reversal entry) และ audit (`refundedBy`, `refundedAt`, `refundReason`)
- **เกณฑ์ทดสอบซ้ำที่วัดผลได้:** ชุดทดสอบจำลองใส่ออเดอร์ `paid` `฿300` และ `refunded` `฿100` ต้องได้ยอดสุทธิตรงกัน (`฿200` หรือแยก gross/refund/net ชัดเจน) ทั้งในบิล หน้าลูกค้า รายงาน แดชบอร์ด และ CSV

### `BLF-03` — การรับเงินโอน/พร้อมเพย์ขาดเลขอ้างอิงธุรกรรมและกลไกกันสลิปซ้ำระหว่างบิล
- **ความรุนแรง:** `P1` (Major Impact)
- **Journey ที่กระทบ:** ลูกค้าสแกน PromptPay QR → พนักงานยืนยันรับเงินโอน (`POST /api/bills/[id]/payment`)
- **ผลกระทบทางธุรกิจ:** พนักงานอาจกดยืนยันเงินโอนผิดพลาดหรือลูกค้าแสดงสลิปเดิมซ้ำกับโต๊ะ/บิลอื่นได้โดยระบบไม่มีฟิลด์บันทึกเลขอ้างอิงธุรกรรม (`transactionRef`) และไม่มี unique constraint กันการใช้หลักฐานโอนเดิมซ้ำ ทำให้เงินหายโดยตรวจย้อนหลังไม่ได้ นอกจากนี้ PromptPay QR ยังไม่รองรับ e-Wallet 15 หลักและไม่มีรหัสอ้างอิงเฉพาะบิล
- **หลักฐาน:** `BLC-27`, `BLE-03`, `BLE-05`, `BLE-12` ([app/api/bills/[id]/payment/route.ts](file:///c:/project_scansip/app/api/bills/%5Bid%5D/payment/route.ts#L19-L49), [db/schema.ts](file:///c:/project_scansip/db/schema.ts#L101-L116), [lib/promptpay.ts](file:///c:/project_scansip/lib/promptpay.ts#L22-L31))
- **การทำซ้ำอย่างปลอดภัย:** ใน `bl-audit-2.mjs` เรียก `POST /api/bills/[id]/payment` แบบ `transfer` สองบิลต่างโต๊ะด้วย `transactionRef: "SAME-REF-123"` → ทั้งสองบิลสำเร็จ `200` และ `bill_payments` ไม่เก็บฟิลด์อ้างอิงใด ๆ
- **ความมั่นใจ:** High (หมายเหตุ: การไม่มี auto-slip check เป็นข้อจำกัดที่เปิดเผยแล้วบน [app/page.tsx](file:///c:/project_scansip/app/page.tsx#L96) แต่ความเสี่ยงด้านการกระทบยอดและสลิปซ้ำยังคงมีผลกระทบสูงต่อธุรกิจ)
- **แนวทางแก้ไขที่เล็กที่สุด:** เพิ่มคอลัมน์ `transfer_ref` (optional หรือบังคับตามนโยบาย `DEC-03`) พร้อม partial unique index `(store_id, transfer_ref) WHERE transfer_ref IS NOT NULL` ใน `bill_payments` เพื่อกันเลขอ้างอิงโอนซ้ำในร้านเดียวกัน และพิจารณาเชื่อมผู้ให้บริการตรวจสลิป/Thai QR Bill Payment (Tag 30) เมื่อใช้งานจริง; เพิ่มรองรับ PromptPay e-Wallet 15 หลัก (`Tag 03`) ใน `lib/promptpay.ts`
- **เกณฑ์ทดสอบซ้ำที่วัดผลได้:** การยืนยันโอนสองบิลด้วย `transferRef` เดียวกันในร้านเดียวกันต้องปฏิเสธบิลที่สองด้วย `409` และบันทึก `transferRef` ลง `bill_payments`

### `BLF-04` — การคำนวณยอดขายในรายงาน แดชบอร์ด และ CSV ใช้ Floating-Point จนเกิดค่าคลาดเคลื่อน
- **ความรุนแรง:** `P2` (Material Friction)
- **Journey ที่กระทบ:** เจ้าของร้านดูแดชบอร์ด (`/dashboard`), ดูรายงาน (`/dashboard/reports`) และส่งออก CSV
- **ผลกระทบทางธุรกิจ:** ยอดขายรายวัน ยอดขายรวม และยอดรายเมนูเกิดเศษทศนิยมแบบ IEEE-754 เช่น `60.269999999999996` (แทน `60.27`) ส่งออกไปในไฟล์ CSV ที่เจ้าของร้านใช้นำเข้า Excel/บัญชี และไม่ตรงกับส่วน `receipts` ที่คิดเป็นสตางค์จำนวนเต็ม
- **หลักฐาน:** `BLC-09`, `BLE-03`, `BLE-09` ([app/api/reports/route.ts](file:///c:/project_scansip/app/api/reports/route.ts#L138-L173), [app/api/dashboard/stats/route.ts](file:///c:/project_scansip/app/api/dashboard/stats/route.ts#L62-L97), [lib/report-export.ts](file:///c:/project_scansip/lib/report-export.ts#L18-L20))
- **การทำซ้ำอย่างปลอดภัย:** ใน `bl-audit.mjs` ใส่ออเดอร์ `0.10`, `0.20`, `59.97` → `reports.totalRevenue === 60.269999999999996`, `dashboard.todaySales === 60.269999999999996`, CSV line `"2026-06-15","จ.","60.269999999999996"`
- **ความมั่นใจ:** High
- **แนวทางแก้ไขที่เล็กที่สุด:** สะสมยอดใน [app/api/reports/route.ts](file:///c:/project_scansip/app/api/reports/route.ts) และ [app/api/dashboard/stats/route.ts](file:///c:/project_scansip/app/api/dashboard/stats/route.ts) เป็นจำนวนเต็มสตางค์ (`Math.round(Number(value) * 100)`) แล้วแปลงกลับเป็นบาทตอนสร้าง response/CSV ด้วย `(cents / 100).toFixed(2)`
- **เกณฑ์ทดสอบซ้ำที่วัดผลได้:** ชุดทดสอบด้วยยอด `0.10 + 0.20 + 59.97` ต้องได้ `totalRevenue === 60.27`, `todaySales === 60.27` และ CSV พิมพ์ `"60.27"` ตรงกับ `receipts.totalCents === 6027`

### `BLF-05` — จุดรั่วของการกระทบยอด: ประวัติบิลตัดยอดกลางบิลที่ 10,000 ออเดอร์, Legacy PATCH ไม่มี `bill_payments` และรอบเก่าไม่มีปุ่มเสิร์ฟ
- **ความรุนแรง:** `P2` (Material Friction)
- **Journey ที่กระทบ:** หน้าร้าน/เจ้าของร้านดูประวัติบิล (`/frontdesk/orders`, `/dashboard/orders`) และกระทบยอดกับรายงาน (`/dashboard/reports`)
- **ผลกระทบทางธุรกิจ:** (1) ร้านที่ใช้งานระยะยาวเกิน 10,000 ออเดอร์จะมีบิลที่รอยต่อถูกตัดออเดอร์บางส่วนหายไปจนแสดงยอดบิลผิด (฿200 แทน ฿500) และประวัติเก่าหายเงียบโดยไม่แจ้งเตือน ขัดกับ `docs/customer-cart.md:67`; (2) `PATCH /api/orders/[id]` ยังเปิดให้ปิดรับเงินออเดอร์เก่า (`servingRequired=false`) โดยไม่สร้าง `bill_payments` ทำให้ยอดรับเงินจริงในรายงานหาย; (3) ออเดอร์ค้างเสิร์ฟในรอบเก่าไม่มีปุ่มกดเสิร์ฟในหน้าประวัติบิล
- **หลักฐาน:** `BLC-23`, `BLE-03`, `BLE-05`, `BLE-10`, `BLE-14` ([app/api/bills/route.ts](file:///c:/project_scansip/app/api/bills/route.ts#L44), [app/api/orders/[id]/route.ts](file:///c:/project_scansip/app/api/orders/%5Bid%5D/route.ts#L103-L119), [components/bill-board.tsx](file:///c:/project_scansip/components/bill-board.tsx#L125))
- **การทำซ้ำอย่างปลอดภัย:** `bl-audit-2.mjs` (`BLC-23b`) สร้าง 10,003 ออเดอร์ พบว่าบิลรอยต่อ 5 ออเดอร์ (`50000` สตางค์) เหลือ 2 ออเดอร์ (`20000` สตางค์); `bl-audit.mjs` (`BLC-23a`) ยิง `PATCH /api/orders/[id] { paymentStatus: "paid" }` บนออเดอร์ `servingRequired=false` ได้ `200` โดยมี `billPaymentsRows: 0`
- **ความมั่นใจ:** High
- **แนวทางแก้ไขที่เล็กที่สุด:** (1) ใน `GET /api/bills` เมื่อเลือก `selected` bills สำหรับหน้านั้นแล้ว ให้ดึงออเดอร์ทั้งหมดของรอบที่เลือกด้วย `(storeId, tableNumber, sessionToken)` (หรือทำ SQL `GROUP BY` ระดับรอบบิล) เพื่อไม่ตัดยอดกลางบิล และคืน flag `truncated` หากถึงเพดานประวัติ; (2) ยกเลิก `{ paymentStatus: "paid" }` ใน `PATCH /api/orders/[id]` ให้ทุกรายการผ่าน `POST /api/bills/[id]/payment`; (3) เปิดปุ่มเสิร์ฟใน `BillBoard` โหมด history เมื่อ `order.servingRequired && !order.deliveredAt && order.status === "served"`
- **เกณฑ์ทดสอบซ้ำที่วัดผลได้:** ทดสอบ 10,003 ออเดอร์ต้องได้ยอดบิลรอยต่อครบ `50000` สตางค์; `PATCH /api/orders/[id] { paymentStatus: "paid" }` ต้องถูกปฏิเสธ `400` ทั้ง `servingRequired=true` และ `false`

### `BLF-06` — ออเดอร์เก่า (`servingRequired=false`) ที่ชำระเงินก่อนครัวทำเสร็จค้างที่สถานะ `served`
- **ความรุนแรง:** `P2` (Material Friction)
- **Journey ที่กระทบ:** ครัวกดทำอาหารเสร็จบนออเดอร์เก่าที่รับเงินล่วงหน้าแล้ว (`PATCH /api/orders/[id]`)
- **ผลกระทบทางธุรกิจ:** ออเดอร์ที่ชำระเงินครบและไม่ต้องยืนยันเสิร์ฟไม่ถูกปิดเป็น `completed` ทำให้ค้างในมุมมองงานเปิดของครัว/ออเดอร์จนกว่าจะส่งคำสั่งปิดเพิ่ม
- **หลักฐาน:** `BLC-04`, `BLE-03`, `BLE-06` ([app/api/orders/[id]/route.ts](file:///c:/project_scansip/app/api/orders/%5Bid%5D/route.ts#L95-L118))
- **การทำซ้ำอย่างปลอดภัย:** ใน `bl-audit.mjs` ส่ง `PATCH /api/orders/[id] { finishAll: true }` บนออเดอร์ `{ servingRequired: false, paymentStatus: "paid", status: "pending" }` → สถานะหยุดที่ `"served"`
- **ความมั่นใจ:** High
- **แนวทางแก้ไขที่เล็กที่สุด:** เมื่อ `aggregateCookingStatus(lines) === "served"` (หรือ `body.status === "served"`) หาก `order.paymentStatus === "paid" && !needsServing({ ...order, status: "served" })` ให้เปลี่ยนสถานะเป็น `"completed"` ทันที
- **เกณฑ์ทดสอบซ้ำที่วัดผลได้:** ทดสอบซ้ำกรณี `BLC-04` ต้องได้ `resultingOrderStatus === "completed"` ขณะที่ออเดอร์ `servingRequired: true` ยังต้องคงที่ `"served"` จนกว่าจะกด `delivered: true`

### `BLF-07` — การชนกันของ Slug คืน HTTP 500 และตาราง `staff` ขาด DB-Level Unique Constraints
- **ความรุนแรง:** `P2` (Material Friction)
- **Journey ที่กระทบ:** เจ้าของร้านเปลี่ยน URL ร้าน (`PUT /api/store`) / สมัครร้าน (`createStoreOnboarding`) และระบบจัดการสิทธิ์พนักงาน (`staff`)
- **ผลกระทบทางธุรกิจ:** หากสองร้านเปลี่ยนมาใช้ slug เดียวกันพร้อมกัน ผู้ใช้คนที่สองจะได้รับ error `500` ทั่วไปแทนข้อความ `409` ชัดเจน และหากในอนาคตมีจุดเขียน `staff` ที่ลืมเรียก `lockAccount` / `stores FOR UPDATE` ฐานข้อมูลจะไม่มี constraint กัน `user_id` ซ้ำหรืออีเมลซ้ำในร้านเดียวกัน
- **หลักฐาน:** `BLC-16`, `BLE-03`, `BLE-04`, `BLE-07` ([app/api/store/route.ts](file:///c:/project_scansip/app/api/store/route.ts#L81-L94), [lib/auth.ts](file:///c:/project_scansip/lib/auth.ts#L80-L94), [db/schema.ts](file:///c:/project_scansip/db/schema.ts#L190-L200))
- **การทำซ้ำอย่างปลอดภัย:** `bl-audit.mjs` (`BLC-16d`) จำลอง `23505` บน `PUT /api/store` → ได้ HTTP `500`
- **ความมั่นใจ:** High
- **แนวทางแก้ไขที่เล็กที่สุด:** จับ PostgreSQL error code `23505` บน `PUT /api/store` และ `createStoreOnboarding` เพื่อตอบ `409` (`"URL ร้านนี้มีผู้ใช้งานแล้ว กรุณาเลือกชื่อใหม่"`) และเพิ่ม migration สร้าง partial unique index บน `staff(user_id) WHERE user_id IS NOT NULL` และ `staff(store_id, lower(trim(email)))` (หลังตรวจความสะอาดข้อมูลเดิมก่อน)
- **เกณฑ์ทดสอบซ้ำที่วัดผลได้:** จำลอง `23505` บน `PUT /api/store` ต้องคืน `409` พร้อมข้อความภาษาไทยที่ถูกต้อง

### `BLF-08` — ไฟล์อัปโหลดกำพร้า (Orphaned Public Storage Files) จาก `POST /api/upload` ที่ไม่ถูกบันทึกต่อ
- **ความรุนแรง:** `P2` (Material Friction)
- **Journey ที่กระทบ:** อัปโหลดโลโก้ร้านหรือรูปเมนูผ่าน `POST /api/upload` แล้วผู้ใช้ยกเลิก/ปิดหน้า/บันทึก DB ไม่สำเร็จ
- **ผลกระทบทางธุรกิจ:** ไฟล์รูปภาพที่อัปโหลดไปแล้วค้างอยู่ใน public Supabase Storage bucket ถาวร สิ้นเปลืองพื้นที่จัดเก็บและเข้าถึงได้ผ่าน public URL โดยไม่ผูกกับร้านหรือเมนูใด
- **หลักฐาน:** `BLC-20`, `BLE-11` ([app/api/upload/route.ts](file:///c:/project_scansip/app/api/upload/route.ts#L13-L34))
- **การทำซ้ำอย่างปลอดภัย:** ตรวจซอร์ส [app/api/upload/route.ts](file:///c:/project_scansip/app/api/upload/route.ts#L28-L33) พบว่าอัปโหลดลง Storage ทันทีและคืน URL โดยไม่มีตารางติดตาม pending uploads หรือ scheduled cleanup job
- **ความมั่นใจ:** High
- **แนวทางแก้ไขที่เล็กที่สุด:** บันทึก pending upload หรือสร้าง scheduled reconciliation job (เช่น Vercel Schedule / pg_cron) ลบไฟล์ใน `menu-photos` / `restaurant-logos` ที่อายุเกิน 24 ชั่วโมงและไม่อ้างอิงอยู่ใน `stores.logo_url` หรือ `menu_items.image_url`
- **เกณฑ์ทดสอบซ้ำที่วัดผลได้:** รันงานเก็บกวาดจำลองที่มี 1 ไฟล์อ้างอิงอยู่และ 1 ไฟล์กำพร้าอายุ >24 ชม. ต้องลบเฉพาะไฟล์กำพร้าและเก็บไฟล์ที่ใช้งานอยู่ไว้

### `BLF-09` — ความไม่สอดคล้องของขีดจำกัดโต๊ะ คำอธิบายอายุ QR และการตรวจวันที่ปฏิทินใน `/api/bills`
- **ความรุนแรง:** `P3` (Minor Polish)
- **Journey ที่กระทบ:** ลูกค้าอ่านหน้าแรก (`/`) และพนักงานกรองประวัติบิล (`/frontdesk/orders`)
- **ผลกระทบทางธุรกิจ:** (1) เจ้าของร้านอาจเข้าใจจากหน้าแรกว่า QR อยู่ได้ไม่จำกัดเวลาจนกว่าจะปิดโต๊ะ (แท้จริงหมดอายุที่ 24 ชม.); (2) ตัวกรองวันที่บิลที่ผิดปฏิทิน (`2026-02-30`) ไม่แจ้ง error ทำให้ผู้ใช้เข้าใจผิดว่าไม่มีบิล; (3) เลขโต๊ะสูงสุดในโค้ดแยกกันเป็น `15` (ตั้งค่าโต๊ะ) กับ `50` (route สั่งอาหาร/บิล/QR)
- **หลักฐาน:** `BLC-01`, `BLC-14`, `BLE-01`, `BLE-03`, `BLE-13` ([app/page.tsx](file:///c:/project_scansip/app/page.tsx#L73-L92), [app/api/bills/route.ts](file:///c:/project_scansip/app/api/bills/route.ts#L17-L18), [lib/table-settings.ts](file:///c:/project_scansip/lib/table-settings.ts#L2))
- **การทำซ้ำอย่างปลอดภัย:** `bl-audit.mjs` (`BLC-14`) เรียก `GET /api/bills?date=2026-02-30` → คืน `200` แทน `400`
- **ความมั่นใจ:** High
- **แนวทางแก้ไขที่เล็กที่สุด:** (1) ตรวจ round-trip ปฏิทินของ `date` ใน `GET /api/bills` (เช่น `new Date(date + "T00:00:00Z").toISOString().slice(0, 10) === date`); (2) อัปเดตข้อความบน [app/page.tsx](file:///c:/project_scansip/app/page.tsx#L73-L92) ให้ระบุอายุ QR 24 ชม. ตรงกับ `docs/customer-qr-expiry.md`; (3) ใช้ค่าคงที่กลางสำหรับขอบเขตเลขโต๊ะ (หรือแยก `MAX_LEGACY_TABLE_NUMBER` ชัดเจนหากต้องรองรับข้อมูลเก่าเกิน 15)
- **เกณฑ์ทดสอบซ้ำที่วัดผลได้:** `GET /api/bills?date=2026-02-30` ต้องตอบ `400`, `2024-02-29` ต้องตอบ `200`

### `BLF-10` — ออเดอร์ฟรี `฿0.00` ที่ยังไม่รับเงินถูกติดป้าย `"ชำระครบ"` บนแถวสรุปของประวัติบิล
- **ความรุนแรง:** `P3` (Minor Polish)
- **Journey ที่กระทบ:** พนักงานตรวจสอบบิลในหน้าประวัติบิล (`BillBoard mode="history"`)
- **ผลกระทบทางธุรกิจ:** ทำให้พนักงานเห็นป้าย `"ชำระครบ"` ที่แถวสรุปและไม่กดเปิดดูรายละเอียด ทั้งที่บิลมีออเดอร์ `฿0.00` สถานะ `unpaid` ค้างอยู่และมีปุ่ม `"รับเงิน ฿0.00"` อยู่ด้านใน
- **หลักฐาน:** `BLC-10`, `BLE-05`, `BLE-14` ([components/bill-board.tsx](file:///c:/project_scansip/components/bill-board.tsx#L82-L85) เทียบกับ [components/bill-board.tsx](file:///c:/project_scansip/components/bill-board.tsx#L93) และ [lib/table-board.ts](file:///c:/project_scansip/lib/table-board.ts#L24-L25))
- **การทำซ้ำอย่างปลอดภัย:** ตรวจซอร์ส [components/bill-board.tsx](file:///c:/project_scansip/components/bill-board.tsx#L82-L85): เงื่อนไข `bill.unpaidCents > 0` เป็น `false` เมื่อ `unpaidCents === 0 && unpaidOrderIds.length === 1`
- **ความมั่นใจ:** High
- **แนวทางแก้ไขที่เล็กที่สุด:** เปลี่ยนเงื่อนไขบรรทัด 82 ของ [components/bill-board.tsx](file:///c:/project_scansip/components/bill-board.tsx#L82) เป็น `bill.unpaidOrderIds.length > 0` ให้ตรงกับบรรทัด 93 และ `lib/table-board.ts`
- **เกณฑ์ทดสอบซ้ำที่วัดผลได้:** เรนเดอร์ `BillBoard mode="history"` ด้วยบิล `unpaidCents: 0, unpaidOrderIds: ["free-1"]` ต้องแสดงป้ายค้างรับเงิน ไม่ใช่ `"ชำระครบ"`

---

## 9. ลำดับความสำคัญในการแก้ไข (Prioritized Remediation Plan)

| ลำดับ | Finding ID | ระดับ | ผู้รับผิดชอบ | เหตุผลด้านแรงงาน (Effort Rationale) | ความเสี่ยงของการแก้ (Change Risk) | แผนย้อนกลับ (Rollback) |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | `BLF-01` | P1 | Backend Engineer | เล็ก (~1–2 ชม.): เพิ่มตรวจยอดสะสมรอบบิลเทียบ `MAX_PAYMENT_CENTS` ใน `POST /api/orders` + unit test | ต่ำ: กระทบเฉพาะยอดเกิน 20 ล้านบาท | Revert commit (ไม่มี schema change) |
| 2 | `BLF-04` | P2 | Backend Engineer | เล็ก (~2 ชม.): เปลี่ยนตัวสะสมใน `/api/reports` และ `/api/dashboard/stats` เป็นสตางค์จำนวนเต็ม + format CSV | ต่ำ: โครงสร้าง JSON คงเดิม เปลี่ยนเฉพาะความแม่นยำทศนิยม | Revert commit |
| 3 | `BLF-03` | P1 | Backend + Frontend + Product | กลาง (~0.5–1 วัน): เพิ่ม migration `transfer_ref` + unique index + ช่องกรอกใน dialog รับเงิน (หรือมากกว่าหากเชื่อม API ตรวจสลิป) | กลาง: ต้องเพิ่มคอลัมน์ nullable และออกแบบ UX ให้แคชเชียร์ทำงานเร็ว | Migration เป็น nullable column สามารถปิดการบังคับที่โค้ดได้ทันทีโดยไม่ลบข้อมูล |
| 4 | `BLF-02` | P1 | Backend + Product | กลาง (~0.5–2 วัน): ระยะสั้นปรับสูตรคำนวณ `refunded` ให้สอดคล้อง (~2 ชม.); ระยะเต็มสร้าง refund workflow + ledger หลังได้ข้อสรุป `DEC-02` | กลาง: กระทบความหมายตัวเลขรายงานของข้อมูลที่มี `refunded` | แยกแก้เฉพาะการคำนวณก่อนเปิด workflow จริง |
| 5 | `BLF-05` | P2 | Backend + Frontend | กลาง (~0.5 วัน): ปรับ `GET /api/bills` ไม่ให้ตัดกลางบิล, ปิด legacy `PATCH paymentStatus`, เปิดปุ่มเสิร์ฟใน history | กลาง: ต้องตรวจ test 207-order และ `EXPLAIN` query บน Postgres | Revert commit |
| 6 | `BLF-06` | P2 | Backend Engineer | เล็ก (~1 ชม.): เพิ่มเงื่อนไข auto-complete ใน `PATCH /api/orders/[id]` เมื่อ `!needsServing && paid` | ต่ำ: กระทบเฉพาะออเดอร์เก่า `servingRequired=false` | Revert commit |
| 7 | `BLF-07` | P2 | Backend + DBA | เล็ก–กลาง (~2–3 ชม.): map `23505` เป็น `409` และตรวจข้อมูล `staff` จริงก่อนเพิ่ม partial unique indexes | กลางสำหรับ migration หากมีแถวซ้ำในฐานข้อมูลจริง (ต้องตรวจก่อน apply) | โค้ด revert ได้ทันที; index ใช้ `DROP INDEX CONCURRENTLY` |
| 8 | `BLF-08` | P2 | Backend / Ops | กลาง (~0.5 วัน): เพิ่ม scheduled cleanup job เก็บกวาดไฟล์กำพร้าอายุ >24 ชม. | กลาง: ต้องตรวจ reference จาก DB แบบ fail-safe (ห้ามลบเมื่อ DB อ่านไม่ได้) | ปิด schedule job ทันที |
| 9 | `BLF-09`, `BLF-10` | P3 | Frontend + Backend | เล็ก (~1 ชม.): แก้ calendar date validation, ข้อความหน้าแรก, ป้าย `BillBoard` | ต่ำมาก | Revert commit |

---

## 10. ข้อตัดสินใจสำหรับ Product Owner / นักบัญชี และข้อเสนอแนะเพิ่มเติม

*(ส่วนนี้แยกออกจากข้อบกพร่องที่ยืนยันแล้วโดยชัดเจน)*

### 10.1 รายการรอการตัดสินใจ (Product Owner & Accountant Decisions)
- **`DEC-01` (`BL13`/`BLC-28` — ส่งต่อนักบัญชีไทย & Product Owner):** ร้านค้าที่ใช้ ScanSip ต้องรองรับ VAT 7% (ราคารวม VAT หรือไม่รวม VAT), ใบกำกับภาษีอย่างย่อ (ABB) / เต็มรูป, เลขรันเอกสาร, ข้อมูล Tax ID/สาขา และใบลดหนี้ (`ใบลดหนี้`) หลังคืนเงินหรือไม่? หากยังไม่ใช่ POS ที่ออกใบกำกับภาษี ควรระบุคำชี้แจงบนเอกสารและ UI อย่างชัดเจน
- **`DEC-02` (`BL08`/`BLC-22` — ส่งต่อ Product Owner):** ต้องการเปิดฟีเจอร์คืนเงินเต็ม/บางส่วนในระบบหรือไม่ หากต้องการ ให้กำหนดบทบาทผู้อนุมัติ (เจ้าของร้านเท่านั้นหรือไม่), ระยะเวลาย้อนหลังที่อนุญาต และวิธีบันทึกในบัญชีรับเงินจริง
- **`DEC-03` (`BL13`/`BLC-27` — ส่งต่อ Product Owner):** สำหรับการโอน/พร้อมเพย์ จะบังคับกรอกเลขอ้างอิงสลิป (`transferRef`) ในระบบเดิม หรือลงทุนเชื่อมต่อบริการตรวจสลิปอัตโนมัติ / Thai QR Bill Payment (Tag 30)
- **`DEC-04` (`BL01`/`BL04` — ส่งต่อ Product Owner):** `openingTime` / `closingTime` ตั้งใจให้เป็นข้อความแสดงเวลาทำการอย่างเดียว หรือควรแจ้งเตือน/บล็อกการเปิดโต๊ะนอกเวลาทำการ
- **`DEC-05` (`BL11`/`BLC-25` — ส่งต่อ Product Owner):** ใครเป็นผู้ตรวจสอบและปลดบล็อกหากร้านค้าหรือโต๊ะสุจริตติดเพดาน AI / ออเดอร์ / อัปโหลด (เช่น โต๊ะจัดเลี้ยงใหญ่หรือร้านที่กำลังนำเข้าเมนูใหม่)
- **`DEC-06` (`BL12`/`BLC-26` — ส่งต่อ Product Owner):** หากเปิดให้ร้านค้าทั่วไปสมัครใช้งานสาธารณะ ต้องการระบบแจ้งรายงานเนื้อหาไม่เหมาะสม (moderation queue + audit log + appeal) หรือไม่

### 10.2 ข้อเสนอแนะเชิงออกแบบเพิ่มเติม (Optional Suggestions)
- พิจารณาเพิ่มปุ่มพิมพ์ใบสรุปรายการ (Order Summary / Non-tax Receipt) สำหรับโต๊ะที่ขอเอกสารกระดาษ โดยระบุชัดว่าไม่ใช่ใบกำกับภาษีจนกว่าจะทำ `DEC-01`
- หากปริมาณบิลประวัติต่อร้านโตเกินหลักหมื่นรายการ พิจารณาย้ายการจัดกลุ่มและแบ่งหน้าของ `/api/bills` ไปทำบน SQL (หรือสร้างตาราง `bills` จริง 1 แถวต่อ 1 รอบโต๊ะ) เพื่อลดโหลดหน่วยความจำและรองรับรายงาน/การกระทบยอดที่เร็วขึ้น

---

## 11. ข้อจำกัดและขั้นตอนการตรวจสอบถัดไป (Limitations & Next Verification Steps)

### ข้อจำกัดของการตรวจรอบนี้
1. **ไม่เชื่อมต่อฐานข้อมูลหรือบริการภายนอกจริง:** ผล `Pass` ทั้งหมดอิงจากตัวจำลอง in-memory (`tests/helpers.mjs`) และ fixed clock; ไม่ได้ยืนยันพฤติกรรมจริงของ PostgreSQL MVCC, RLS, Supabase Storage หรือ Gemini API
2. **Concurrent Lock Overlap เป็น `Blocked` (`BLC-15`):** ยังไม่สามารถยืนยันการชนกันของ 2 connection พร้อมกันบน PostgreSQL จริงได้ในสภาพแวดล้อมนี้

### ขั้นตอนการตรวจสอบถัดไปที่แนะนำ
1. **ตั้ง disposable PostgreSQL ใน CI (เช่น `services: postgres:16`)** เพื่อรัน `tests/staff-invitations.integration.mjs` และเพิ่ม concurrency test จริงสำหรับ `POST /api/bills/[id]/payment` (2 แคชเชียร์จ่ายบิลเดียวกันพร้อมกัน), `POST /api/orders` vs `close_session` (ลูกค้าสั่งขณะพนักงานกดปิดโต๊ะ) และ `PUT /api/store` (เปลี่ยน slug ซ้ำพร้อมกัน)
2. **ตรวจข้อมูลจริงใน production (read-only audit query โดยเจ้าของระบบ):** ตรวจสอบว่ามีแถว `orders` ที่มี `paymentStatus = 'refunded'` หรือ `paymentStatus = 'paid' AND payment_id IS NULL` หรือแถว `staff` ที่มีอีเมล/`user_id` ซ้ำอยู่หรือไม่ ก่อน apply migration แก้ไข `BLF-02`, `BLF-05`, `BLF-07`
3. **ทดสอบ E2E บน Staging ด้วยเบราว์เซอร์จริง:** ตรวจ flow ครบวงจร (เปิดโต๊ะ → สั่งซ้ำ 2 ครั้ง + เมนู `฿0.00` → ครัว → เสิร์ฟ → PromptPay QR สแกนด้วยแอปธนาคารจริง → รับเงินสด/โอน → ปิดโต๊ะ → ตรวจรายงาน & CSV)
