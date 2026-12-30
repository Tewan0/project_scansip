# นโยบายการจัดเก็บข้อมูล ความเป็นส่วนตัว และการลบข้อมูล (Data Retention & Privacy Policy — ScanSip)

เอกสารอ้างอิงด้านโครงสร้างข้อมูลส่วนบุคคล (PII), ข้อมูลการดำเนินงาน, กลไกการล้างข้อมูลอัตโนมัติ, ขั้นตอนการส่งออก/ลบข้อมูลเมื่อพนักงานลาออกหรือร้านค้าปิดบริการ และตารางลงนามอนุมัติระยะเวลาเก็บรักษาตามกฎหมายของ **ScanSip**

> [!IMPORTANT]
> **ข้อจำกัดความรับผิดชอบ (Not Legal Advice):** เอกสารนี้อธิบายกลไกทางวิศวกรรมและโครงสร้างข้อมูลที่มีอยู่ในระบบจริง **ไม่ใช่คำปรึกษาทางกฎหมายหรือภาษีอากร** ระยะเวลาเก็บรักษาตามกฎหมายและฐานทางกฎหมายภายใต้ พ.ร.บ. คุ้มครองข้อมูลส่วนบุคคล พ.ศ. 2562 (PDPA) และ พ.ร.บ. การบัญชี / ประมวลรัษฎากร (กรมสรรพากร) ต้องได้รับการพิจารณาและลงนามอนุมัติโดยผู้รับผิดชอบด้านกฎหมาย/บัญชีขององค์กรในหัวข้อที่ 5

---

## 1. บัญชีรายการข้อมูลส่วนบุคคลและข้อมูลปฏิบัติการ (Data Inventory)

### 1.1 ฐานข้อมูล PostgreSQL (Supabase — 10 ตาราง `public.*` + `auth.users`)
| แหล่งข้อมูล / ตาราง | คอลัมน์ที่อ่อนไหวหรือเป็น PII | ประเภทข้อมูล | วัตถุประสงค์การใช้งาน | การเข้าถึงและการปกป้อง |
| --- | --- | --- | --- | --- |
| `auth.users` *(Supabase Auth)* | `id`, `email`, `raw_user_meta_data` (ชื่อ/รูปโปรไฟล์ Google), `email_confirmed_at` | **PII (Identity)** | ยืนยันตัวตนเจ้าของร้านและพนักงานผ่าน Google OAuth PKCE | จัดการโดย Supabase Auth; แอปไม่เปิดเผย `ownerId` ผ่าน `/api/store` หรือ `createStoreOnboarding` |
| `public.staff` | `email`, `name`, `user_id`, `role`, `store_id` | **PII (Staff)** | จัดการสิทธิ์หน้าร้าน (`cashier`), ครัว (`kitchen`), เจ้าของ (`owner`) และคำเชิญ | RLS ON, ถอน Data API; อ่านได้เฉพาะ `owner` ของร้านตนเองผ่าน `/api/staff` |
| `public.stores` | `owner_id`, `promptpay_number`, `name`, `slug`, `logo_url` | **Sensitive Financial ID / Store Metadata** | ระบุร้านค้าและหมายเลขพร้อมเพย์สำหรับรับโอนเงิน | `promptPayNumber` **ถูกซ่อนจาก public `GET /api/store?store=`** แสดงเฉพาะเจ้าของร้านและลูกค้าที่มี QR รอบโต๊ะที่เปิดอยู่จริง (`/api/customer/session`) |
| `public.orders` | `cancelled_by`, `cancelled_by_label` *(อีเมลหรือ UUID ผู้ยกเลิก)*, `cancellation_reason`, `customer_note`, `total_amount`, `session_token`, `request_key` | **Operational / Financial + Staff Audit PII** | บันทึกคำสั่งซื้อ ยอดขาย หลักฐานการยกเลิกออเดอร์ และ idempotency | ตัด `cancelledBy*`, `sessionToken`, `requestKey`, `requestHash` ออกจาก response ฝั่งลูกค้า; RLS ON |
| `public.order_items` | `menu_name`, `unit_price`, `quantity`, `special_instruction`, `status` | **Operational / Financial** | รายการอาหารที่สั่งและคำขอพิเศษ (เช่น แพ้อาหาร/ไม่ใส่ผัก) | ผูกกับ `orders` (`ON DELETE CASCADE`); ไม่มีชื่อ/เบอร์ลูกค้า |
| `public.bill_payments` | `bill_id`, `method`, `amount_cents`, `received_cents`, `change_cents`, `transfer_ref`, `received_by` *(UUID พนักงาน)*, `created_at` | **Financial Ledger / Accounting** | หลักฐานการรับเงินสด/โอน เงินทอน และป้องกันการใช้สลิปซ้ำ | เก็บ `received_by` เป็น UUID เท่านั้น (ไม่เก็บอีเมล); RLS ON |
| `public.tables` | `table_number`, `current_session_token`, `current_qr_token`, `qr_expires_at`, `session_started_at` | **Operational / Ephemeral Credentials** | จัดการรอบโต๊ะและอายุ QR 24 ชั่วโมง | ล้าง token เป็น `NULL` ทันทีเมื่อปิดโต๊ะ (`close_session`) |
| `public.service_requests` | `table_number`, `kind`, `status`, `created_at`, `resolved_at` | **Operational** | บันทึกการเรียกพนักงานและขอเช็กบิล | ไม่มีข้อมูลตัวตนลูกค้า |
| `public.categories` & `public.menu_items` | `name`, `description`, `price`, `image_url` | **Store Catalog (Non-PII)** | แสดงรายการเมนูของร้าน | ข้อมูลเมนูสาธารณะของร้าน |
| `public.chat_rate_limits` | `id` (เช่น `table:<uuid>`, `store:<uuid>`, `write:uploads:user:<uuid>:<ms>`), `window_key` (SHA-256 hash หรือวันที่/timestamp), `count`, `last_used_at` | **Ephemeral Operational Counter** | คุมโควตาออเดอร์ อัปโหลด คำเชิญ พนักงาน หมวดหมู่ และแชต AI ข้าม serverless instances | **ไม่มีเนื้อหาข้อความแชตหรือ PII แบบข้อความเปิด**; ลบอัตโนมัติหลัง 30 วัน |

### 1.2 ไฟล์ภาพใน Supabase Storage
| Bucket | โครงสร้าง Path | ข้อมูลที่เก็บ | หมายเหตุความเป็นส่วนตัว |
| --- | --- | --- | --- |
| `menu-photos` | `<ownerUserId>/<uuid>.<ext>` | รูปอาหาร/เครื่องดื่ม (JPG/PNG/WebP/GIF ≤ 4 MiB) | Bucket เป็น Public Read; path ใช้ UUID ของเจ้าของร้านเพื่อบังคับ ownership check; **ไม่ควรอัปโหลดรูปที่มีข้อมูลส่วนบุคคลของลูกค้า/สลิปโอนเงิน** |
| `restaurant-logos` | `<ownerUserId>/<uuid>.<ext>` | รูปโลโก้ร้านค้า (≤ 4 MiB) | ลบอัตโนมัติเมื่อเปลี่ยนโลโก้ใหม่หรือลบไฟล์ค้างหลัง 24 ชม. |

### 1.3 ข้อมูลที่ไม่ถูกจัดเก็บถาวร (Zero-Persistence Data)
> [!NOTE]
> **ข้อความแชตของลูกค้ากับผู้ช่วย AI (`POST /api/customer/chat`) ไม่เคยถูกบันทึกลงฐานข้อมูลหรือ log ของ ScanSip เลย (NEVER persisted):**
> - ประวัติสนทนาอยู่ในหน่วยความจำเบราว์เซอร์ของลูกค้าเท่านั้น และหายทันทีเมื่อรีเฟรชหน้า เปลี่ยนโต๊ะ หรือเปลี่ยนรอบ QR
> - Prompt ที่ส่งไปยัง Google Gemini API มีเฉพาะข้อความคำถามของลูกค้าและรายการเมนูที่เปิดขาย (สูงสุด 80 รายการ) — **ไม่ส่ง QR token, อีเมลพนักงาน, ยอดขาย, `promptPayNumber` หรือออเดอร์ของโต๊ะอื่น**
> - การประมวลผลและจัดเก็บข้อมูลฝั่ง Google เป็นไปตามเงื่อนไขบริการของ Google Gemini API tier ที่เจ้าของระบบเลือกใช้งาน (เช่น Free Tier vs Paid Tier) ซึ่งควรแจ้งให้ลูกค้าทราบในประกาศความเป็นส่วนตัวของร้านหากเปิดใช้งาน AI

### 1.4 หลักการลดข้อมูลส่วนบุคคลและการควบคุมการเข้าถึง (Privacy-by-Design)
- **Zero Direct Browser DB Access:** เปิด RLS ครบทั้ง 10 ตาราง `public.*` และถอนสิทธิ์ `anon`/`authenticated`/`PUBLIC` ทั้งหมด ทุกการอ่าน/เขียนผ่าน server-side Drizzle ORM หลังตรวจสิทธิ์แล้วเท่านั้น
- **Sanitized Logging:** Error logs ใช้ `safeErrorMeta` (บันทึกเฉพาะชื่อ error, PG code, `requestId`, route, status, `elapsedMs`) **ไม่บันทึก Authorization header, cookie, QR token, อีเมล, ข้อความแชต หรือ SQL parameters**
- **No Unnecessary Client Caching:** `Cache-Control: private, no-store` บนทุก API และหน้าภายใน

---

## 2. กลไกการลบและหมดอายุข้อมูลอัตโนมัติ (Automated Pruning & Expiration)

| เป้าหมาย | เงื่อนไขการหมดอายุ / ลบ | กลไกที่ทำงาน | รอบเวลา |
| --- | --- | --- | --- |
| `public.chat_rate_limits` | แถวที่ `last_used_at < now() - interval '30 days'` | คำสั่งลบอัตโนมัติภายใน `/api/internal/reconcile-storage` | ทุกวัน `03:00 น.` เวลาไทย (`0 20 * * *` UTC ใน `vercel.json`) |
| ไฟล์รูปค้างใน `menu-photos` & `restaurant-logos` | ไฟล์ที่ไม่อ้างอิงใน `menu_items.image_url` / `stores.logo_url` และมีอายุ **> 24 ชั่วโมง** (`DEFAULT_ORPHAN_GRACE_MS`) | `reconcileOrphanedUploads()` ใน `/api/internal/reconcile-storage` (ตรวจ DB ก่อนเสมอแบบ fail-safe) | ทุกวัน `03:00 น.` เวลาไทย |
| Customer QR Credential (`tables.current_qr_token`) | อายุสูงสุด **24 ชั่วโมง** หรือ **ทันที** เมื่อหน้าร้านกดปิดโต๊ะ (`close_session`) | `customerQrProblem()` ตรวจเวลาหมดอายุ + `POST /api/tables` ล้างคอลัมน์เป็น `NULL` | Real-time |
| รูปเมนู/โลโก้เก่าเมื่อแก้ไขหรือลบ | เมื่อเปลี่ยนรูปใหม่หรือลบเมนูผ่าน `/api/menu/[id]`, `PUT /api/store`, `deleteMenuItem`, `updateMenuItem` | ลบไฟล์เก่าใน Storage แบบ best-effort หลัง commit DB (และมี cron รายวันเก็บตก) | ทันที + เก็บตกรายวัน |

---

## 3. ขั้นตอนการส่งออกข้อมูล (Data Export Procedures)

### 3.1 การส่งออกรายงานยอดขายแบบ Self-Service (CSV)
- เจ้าของร้านสามารถส่งออกรายงานยอดขาย เมนูยอดนิยม และสรุปยอดรับเงินจริง (แยกเงินสด/เงินโอน) จากหน้า `/dashboard/reports` ได้เอง (`lib/report-export.ts`)
- ไฟล์ CSV เข้ารหัส UTF-8 พร้อม BOM (`\uFEFF`) รองรับภาษาไทยใน Excel และป้องกัน CSV Formula Injection (`csvCell` เติม `'` นำหน้าค่าที่ขึ้นต้นด้วย `=`, `+`, `-`, `@`)
- ช่วงเวลาที่รองรับใน UI/API: `7d`, `month`, `month-1`, `month-2`, `month-3`, `3m`

### 3.2 การส่งออกข้อมูลร้านทั้งหมดเพื่อปิดบริการหรือคำขอสิทธิ์ข้อมูล (Full Store / DSAR Export)
ใช้เมื่อเจ้าของร้านขอสำเนาข้อมูลทั้งหมด หรือฝ่ายบัญชีขอข้อมูลย้อนหลังเกิน 3 เดือน (ดำเนินการโดย Backend Engineer/Ops ด้วย read-only session และส่งมอบผ่านช่องทางเข้ารหัสหลังยืนยันตัวตนเจ้าของร้านแล้ว):

```sql
-- แทนที่ :store_id ด้วย UUID ของร้านที่ผ่านการยืนยันสิทธิ์แล้ว (ห้ามใช้กับร้านอื่น)
SELECT id, name, slug, logo_url, promptpay_number, opening_time, closing_time, currency, created_at, updated_at
FROM public.stores WHERE id = :store_id;

SELECT id, name, sort_order, created_at
FROM public.categories WHERE store_id = :store_id ORDER BY sort_order, created_at;

SELECT id, category_id, name, description, price, image_url, is_available, created_at, updated_at
FROM public.menu_items WHERE store_id = :store_id ORDER BY created_at;

SELECT id, order_number, table_number, status, payment_status, payment_id,
       total_amount, customer_note, cancelled_by_label, cancelled_at, cancellation_reason,
       serving_required, delivered_at, created_at, updated_at
FROM public.orders WHERE store_id = :store_id ORDER BY created_at;

SELECT oi.id, oi.order_id, oi.menu_name, oi.unit_price, oi.quantity, oi.special_instruction, oi.status, oi.created_at
FROM public.order_items oi
JOIN public.orders o ON o.id = oi.order_id
WHERE o.store_id = :store_id ORDER BY oi.created_at;

SELECT id, bill_id, method, amount_cents, received_cents, change_cents, transfer_ref, received_by, created_at
FROM public.bill_payments WHERE store_id = :store_id ORDER BY created_at;

SELECT id, name, email, role, (user_id IS NOT NULL) AS accepted, created_at
FROM public.staff WHERE store_id = :store_id ORDER BY created_at;
```

---

## 4. ขั้นตอนการเพิกถอนสิทธิ์ การลบ และการปิดร้าน (Offboarding & Deletion Procedures)

### 4.1 พนักงานลาออกหรือขอใช้สิทธิ์ลบข้อมูลส่วนบุคคล (Staff Offboarding & Erasure)
1. **เพิกถอนสิทธิ์เข้าถึงทันที (Self-Service):**
   - เจ้าของร้านลบรายชื่อพนักงานที่หน้า `/dashboard/staff` (`DELETE /api/staff/[id]`) — สิทธิ์ถูกตัดทันทีในการเรียก API ครั้งถัดไป
   - กรณีเป็นคำเชิญที่ยังไม่รับ พนักงานสามารถปฏิเสธเองได้ที่ `/workspace` (`DELETE /api/staff/invitations`)
2. **การทำ Pseudonymization ประวัติการยกเลิกออเดอร์ (เมื่อได้รับคำขอลบอีเมลตาม PDPA และผ่านการอนุมัติ):**
   - เนื่องจาก `orders.cancelled_by_label` อาจเก็บอีเมลของพนักงานที่เคยยกเลิกออเดอร์ไว้ และ `bill_payments.received_by` เก็บเฉพาะ UUID (ไม่มีอีเมล) หากจำเป็นต้องลบอีเมลโดยยังต้องรักษาประวัติบัญชีออเดอร์ไว้ ให้รันภายใน Transaction:
   ```sql
   BEGIN;
   UPDATE public.orders
   SET cancelled_by_label = '[deleted-staff]'
   WHERE store_id = :store_id
     AND (cancelled_by = :staff_user_id OR lower(trim(cancelled_by_label)) = lower(trim(:staff_email)));
   COMMIT;
   ```
3. **การลบบัญชี Supabase Auth (เฉพาะเมื่อเจ้าตัวร้องขอและไม่ได้เป็นเจ้าของ/พนักงานร้านอื่นแล้ว):**
   - ตรวจสอบก่อนว่าไม่มีแถวใน `public.stores` (`owner_id = :user_id`) หรือ `public.staff` (`user_id = :user_id`) เหลืออยู่
   - ลบผู้ใช้ผ่าน Supabase Dashboard → Authentication → Users (หรือ Admin Auth API)

### 4.2 การปิดร้านและลบข้อมูลร้านค้าทั้งหมด (Store Offboarding & Closure)
ดำเนินการเมื่อเจ้าของร้านแจ้งยุติการใช้บริการและยืนยันตัวตนแล้ว:

1. **ยืนยันสิทธิ์และปิดการทำงานหน้างาน:**
   - ตรวจยืนยันตัวตนว่าเป็น `owner_id` ตัวจริงของร้าน
   - ตรวจสอบว่าโต๊ะทุกตัวในร้านถูกปิดรอบเรียบร้อย (`tables.status = 'available'`) ไม่มีบิลค้างชำระ
2. **ส่งออกข้อมูลบัญชี/สำเนาข้อมูล (ถ้าจำเป็น):**
   - ส่งมอบข้อมูลตามคำสั่งในหัวข้อ 3.2 ให้เจ้าของร้าน (หรือเก็บในคลังบัญชีตามระยะเวลาที่ฝ่ายกฎหมาย/บัญชีอนุมัติในหัวข้อที่ 5)
3. **ลบไฟล์ภาพใน Supabase Storage:**
   - ลบออบเจกต์ทั้งหมดภายใต้โฟลเดอร์ `<owner_user_id>/` ในทั้งสอง bucket (`menu-photos` และ `restaurant-logos`)
4. **ลบข้อมูลร้านใน PostgreSQL:**
   - ลบแถวใน `public.stores` ภายใต้ Transaction — Foreign Keys (`ON DELETE CASCADE`) จะลบข้อมูลลูกทั้งหมดของร้านโดยอัตโนมัติ (`categories`, `menu_items`, `tables`, `orders`, `order_items`, `bill_payments`, `service_requests`, `staff`) และลบตัวนับที่ค้างใน `chat_rate_limits`:
   ```sql
   BEGIN;
   DELETE FROM public.chat_rate_limits
   WHERE id IN (
     'store:' || :store_id,
     'write:staff:store:' || :store_id || ':60000',
     'write:staff:store:' || :store_id || ':86400000',
     'write:categories:store:' || :store_id || ':60000',
     'write:categories:store:' || :store_id || ':86400000',
     'write:uploads:user:' || :owner_user_id || ':60000',
     'write:uploads:user:' || :owner_user_id || ':86400000'
   )
   OR id LIKE 'table:%' AND id IN (SELECT 'table:' || id::text FROM public.tables WHERE store_id = :store_id)
   OR id IN (SELECT 'write:orders:table:' || id::text || ':60000' FROM public.tables WHERE store_id = :store_id)
   OR id IN (SELECT 'write:orders:table:' || id::text || ':3600000' FROM public.tables WHERE store_id = :store_id);

   DELETE FROM public.stores WHERE id = :store_id AND owner_id = :owner_user_id;
   COMMIT;
   ```
   *(หมายเหตุ: การลบ `chat_rate_limits` ต้องทำก่อน `DELETE FROM public.stores` เพื่อให้ subquery อ่าน `public.tables` ได้ครบ หรือปล่อยให้ job 30 วันเก็บตกส่วนที่เหลือ)*
5. **ลบบัญชี Auth (ถ้าเจ้าของร้านร้องขอ):** ลบ `auth.users` ของ `owner_user_id` หลังยืนยันว่าไม่ได้ผูกกับร้านอื่น
6. **บันทึกหลักฐานการลบ (Deletion Certificate):** จดวันที่ลบ, `store_id` (hash หรือเลข ticket), และผู้ดำเนินการ (ห้ามเก็บสำเนา PII ของผู้ขอไว้ในบันทึก)

---

## 5. ตารางลงนามอนุมัติระยะเวลาเก็บรักษา (Legal / PDPA / Accounting Decision Sign-Off)

> **คำแนะนำสำหรับผู้ตรวจสอบ:** โปรดให้ **ผู้รับผิดชอบด้านกฎหมาย / DPO** และ **ผู้รับผิดชอบด้านบัญชี/ภาษี** พิจารณาข้อกำหนดตาม พ.ร.บ. คุ้มครองข้อมูลส่วนบุคคล พ.ศ. 2562 (PDPA) และข้อกำหนดการเก็บรักษาเอกสารทางการบัญชี/ภาษีของกรมสรรพากร (ซึ่งอาจแตกต่างกันตามประเภทกิจการและสถานะการจดทะเบียนภาษีมูลค่าเพิ่ม) แล้วกรอกและลงนามในตารางด้านล่าง

| หมวดข้อมูล | ตาราง / แหล่งข้อมูล | กลไกวิศวกรรมปัจจุบัน | ประเด็นที่ต้องให้ฝ่ายกฎหมาย/บัญชีตัดสินใจ | ระยะเวลาเก็บที่อนุมัติ *(กรอกโดย Legal/Accounting)* | ฐานทางกฎหมาย PDPA *(กรอกโดย Legal/DPO)* | สถานะ |
| --- | --- | --- | --- | --- | --- | :---: |
| **ข้อมูลออเดอร์และใบเสร็จรับเงิน** | `orders`, `order_items`, `bill_payments` | เก็บถาวรจนกว่าจะลบ/ปิดร้าน; ส่งออก CSV & SQL ได้ | ระยะเวลาเก็บเอกสารประกอบการลงบัญชี/ภาษีตามกฎหมายไทย และเงื่อนไขการลบเมื่อร้านยกเลิกบริการ | `___ ปี` *(รอตัดสินใจ)* | `สัญญา / หน้าที่ตามกฎหมาย` *(รอยืนยัน)* | `Pending Sign-Off` |
| **บันทึกผู้ยกเลิกออเดอร์** | `orders.cancelled_by_label`, `cancelled_by`, `cancellation_reason` | เก็บอีเมล/UUID ใน `orders`; มี SQL pseudonymization | จำเป็นต้องเก็บอีเมลพนักงานเดิมนานเท่าใด หรือควรเปลี่ยนเป็นเก็บเฉพาะชื่อบทบาท/UUID แทนอีเมล | `___ เดือน/ปี` *(รอตัดสินใจ)* | `ประโยชน์โดยชอบด้วยกฎหมาย / สัญญา` *(รอยืนยัน)* | `Pending Sign-Off` |
| **ข้อมูลบัญชีเจ้าของร้านและพนักงาน** | `auth.users`, `staff` (`email`, `name`, `role`) | ลบสิทธิ์ได้ทันทีผ่าน API; ลบ `auth.users` ได้ตามคำขอ | ระยะเวลาเก็บหลังลาออก/ยุติสัญญา และ SLA การตอบสนองคำขอสิทธิ์เจ้าของข้อมูล (DSAR) | `___ วันหลังลาออก` *(รอตัดสินใจ)* | `สัญญา` *(รอยืนยัน)* | `Pending Sign-Off` |
| **หมายเลขพร้อมเพย์ร้านค้า** | `stores.promptpay_number` | ซ่อนจาก public API; ลบพร้อมร้านหรือแก้ไขได้ทันที | การแจ้งวัตถุประสงค์และขอบเขตการแสดงหมายเลขพร้อมเพย์แก่ลูกค้าที่สแกน QR | `ตลอดระยะเวลาเปิดร้าน` *(รอยืนยัน)* | `สัญญา` *(รอยืนยัน)* | `Pending Sign-Off` |
| **คำขอบริการที่โต๊ะ** | `service_requests` | เก็บใน DB จนกว่าลบโต๊ะ/ร้าน (ไม่มีข้อมูลตัวตนลูกค้า) | ควรตั้ง job ลบอัตโนมัติ (เช่น หลัง 90–180 วัน) หรือเก็บคู่ประวัติรอบโต๊ะ | `___ วัน/เดือน` *(รอตัดสินใจ)* | `ไม่ใช่ PII / การดำเนินงาน` *(รอยืนยัน)* | `Pending Sign-Off` |
| **ตัวนับ Rate Limit** | `chat_rate_limits` | **Prune อัตโนมัติเมื่อเก่ากว่า 30 วัน** ใน `/api/internal/reconcile-storage` | ยืนยันความเหมาะสมของรอบ 30 วัน (security & abuse prevention) | `30 วัน` *(ตั้งค่าแล้ว)* | `ประโยชน์โดยชอบด้วยกฎหมาย` *(รอยืนยัน)* | `Implemented (Pending Legal Ack)` |
| **รูปภาพเมนูและโลโก้ร้าน** | Storage `menu-photos`, `restaurant-logos` | ไฟล์ค้างลบอัตโนมัติหลัง 24 ชม.; ลบพร้อมเมนู/ร้าน | ข้อกำหนดการใช้งานห้ามอัปโหลดภาพที่มีข้อมูลส่วนบุคคลของลูกค้า/สลิป | `ตลอดการใช้งานเมนู/ร้าน + 24 ชม. orphan grace` | `สัญญา` *(รอยืนยัน)* | `Pending Sign-Off` |
| **ข้อความแชต AI ของลูกค้า** | ไม่มีใน DB *(ส่งชั่วคราวไป Google Gemini)* | **0 วันในระบบ ScanSip** (ไม่บันทึกใน DB/logs) | ข้อความแจ้งเตือนลูกค้าเรื่องการใช้บริการ Google Gemini API และข้อตกลงประมวลผลข้อมูล (DPA/Tier) | `0 วันใน ScanSip` *(ยืนยันตาม tier ของ Google)* | `ความยินยอม / แจ้งเพื่อทราบ` *(รอยืนยัน)* | `Pending Sign-Off` |
| **Runtime & Access Logs** | Vercel Logs, Supabase Logs | ปลอด PII/secrets ด้วย `safeErrorMeta` | ระยะเวลาเก็บ log ตามแพ็กเกจ Vercel/Supabase และ พ.ร.บ. คอมพิวเตอร์ฯ (ถ้าเกี่ยวข้อง) | `___ วัน` *(ขึ้นกับแพ็กเกจ & กฎหมาย)* | `หน้าที่ตามกฎหมาย / ความปลอดภัย` *(รอยืนยัน)* | `Pending Sign-Off` |

### การลงนามอนุมัติ (Sign-Off)
| บทบาทผู้พิจารณา | ชื่อ–สกุล | ความเห็น / หมายเหตุ | วันที่ลงนาม |
| --- | --- | --- | --- |
| Product Owner / ผู้ควบคุมข้อมูล | `______________________` | `______________________` | `____-__-__` |
| Legal / DPO Reviewer | `______________________` | `______________________` | `____-__-__` |
| Accounting / Tax Reviewer | `______________________` | `______________________` | `____-__-__` |
| Tech Lead / Engineering Owner | `______________________` | `______________________` | `____-__-__` |
