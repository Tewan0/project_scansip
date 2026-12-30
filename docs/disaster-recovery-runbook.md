# คู่มือการกู้คืนระบบจากภัยพิบัติ (Disaster Recovery Runbook — ScanSip)

เอกสารปฏิบัติการสำหรับรับมือเหตุขัดข้อง การสำรองข้อมูล การกู้คืนระบบ (PostgreSQL, Supabase Storage, Vercel Deployment, Secrets) และการซ้อมกู้คืนประจำไตรมาสของ **ScanSip**

---

## 1. ความรับผิดชอบและระดับการยกระดับเหตุ (Service Ownership & Escalation)

| บทบาท (Role) | ขอบเขตความรับผิดชอบหลัก | หน้าที่ระหว่าง Incident |
| --- | --- | --- |
| **Owner / Product Owner** | ตัดสินใจทางธุรกิจ การแจ้งเตือนร้านค้า/ลูกค้า และการอนุมัติ Maintenance Window | สื่อสารกับเจ้าของร้านที่ได้รับผลกระทบ อนุมัติการสลับระบบหรือหยุดรับคำสั่งชั่วคราว |
| **Tech Lead (Incident Commander)** | ควบคุมการกู้คืน ตัดสินใจ Rollback/PITR และลงนามปิด Incident / Postmortem | ประกาศระดับ SEV, มอบหมายงาน, ยืนยันจุดกู้คืน (Recovery Point) และอนุมัติการเปิดรับทราฟฟิกคืน |
| **Backend Engineer** | ฐานข้อมูล PostgreSQL, Drizzle migrations (`0000`–`0016`), Route Handlers, Storage reconciliation | ตรวจสอบ log (`X-Request-Id` / `X-Chat-Request-Id`), รันกู้คืน DB/Storage, ตรวจความถูกต้องยอดเงินและ RLS |
| **Ops / Platform Admin** | สิทธิ์บัญชี Supabase Dashboard, Vercel Team/Env, GitHub Repo, Secret Manager และ Backup Off-site | หมุนเวียนคีย์/รหัสผ่าน, สั่ง Vercel Instant Rollback, สร้าง Staging Project แยก และบำรุงรักษา Backup Vault |

### ระดับความรุนแรงและเป้าหมายการตอบสนอง (Incident Severity)
| ระดับ | ตัวอย่างเหตุการณ์ | เวลาตอบสนองเบื้องต้น (Acknowledge) | ช่องทางยกระดับ |
| :---: | --- | :---: | --- |
| **SEV-1 (Critical)** | สั่งอาหาร/ครัว/รับเงินใช้งานไม่ได้ทั้งระบบ, DB ล่ม/ลบข้อมูลผิดพลาด, Secret รั่วไหล | ≤ 15 นาที | Tech Lead + Backend + Ops + Owner ทันที |
| **SEV-2 (Major)** | Storage อัปโหลด/แสดงรูปไม่ได้, Deploy เสียเฉพาะบาง route, Latency สูงผิดปกติ | ≤ 30 นาที | Tech Lead + Backend + Ops |
| **SEV-3 (Minor)** | Gemini AI ตอบไม่ได้ (การสั่งอาหารหลักยังทำงานได้ปกติ), Cron เก็บกวาดไฟล์ค้างพลาด 1 รอบ | วันทำการถัดไป | Backend Engineer |

---

## 2. เป้าหมาย RPO / RTO แยกตามชั้นระบบ (Tiered RPO / RTO Targets)

> **ข้อสมมติฐานสำคัญด้านแพ็กเกจ (Documented Plan Assumptions):** ความสามารถ Automated Backup และ Point-in-Time Recovery (PITR) ของ PostgreSQL ขึ้นอยู่กับแพ็กเกจ Supabase ที่ใช้งานจริง ทีมปฏิบัติการต้องตรวจยืนยันแพ็กเกจปัจจุบันใน Supabase Dashboard และเลือกแถวที่ตรงกับสภาพแวดล้อมจริง

| Tier | องค์ประกอบ (Component) | สมมติฐานแพ็กเกจ / แหล่งสำรอง | เป้าหมาย RPO | เป้าหมาย RTO | หมายเหตุ |
| :---: | --- | --- | :---: | :---: | --- |
| **Tier 1A** | **PostgreSQL (Supabase)** — 10 ตารางแอป + `auth.users` | **Supabase Pro + PITR Add-on** *(แนะนำสำหรับ Production POS)* | **≤ 5 นาที** (เป้า 1–2 นาที) | **≤ 30 นาที** | สำรอง WAL ต่อเนื่อง กู้ย้อนเป็นวินาทีได้ |
| **Tier 1B** | **PostgreSQL (Supabase)** — 10 ตารางแอป + `auth.users` | **Supabase Pro (Daily Automated Backups)** | **≤ 24 ชั่วโมง** | **≤ 60 นาที** | เก็บ Daily snapshot 7 วันบน Supabase |
| **Tier 1C** | **PostgreSQL (Supabase)** — 10 ตารางแอป + `auth.users` | **Supabase Free** *(ไม่มี Native Backup/PITR)* | **≤ 24 ชั่วโมง** *(ขึ้นกับรอบ `pg_dump` ภายนอก)* | **1–4 ชั่วโมง** | **ต้องตั้ง scheduled encrypted logical dump (`pg_dump`) แยกนอกระบบ** มิฉะนั้น RPO จะไม่รับประกัน |
| **Tier 2** | **Supabase Storage** (`menu-photos`, `restaurant-logos`) | **Off-site Daily Mirror** *(ข้อจำกัดแพลตฟอร์ม: Backup DB ของ Supabase ไม่รวมไฟล์ binary ใน Storage!)* | **≤ 24 ชั่วโมง** *(เมื่อมี mirror)* หรือ Re-upload เองหากไม่ mirror | **≤ 2 ชั่วโมง** | ไม่บล็อกการสั่งอาหาร/รับเงินหลัก (UI แสดง fallback ได้) |
| **Tier 3** | **Vercel App & Environment Variables** | GitHub (`main` + tags) + Vercel Immutable Deployments + Encrypted Secret Manager | **0** | **≤ 15 นาที** | สั่ง Vercel Instant Rollback ได้ใน < 2 นาที |
| **Tier 4** | **Google Gemini AI Provider** | Stateless ภายนอก (ไม่เก็บข้อความแชตในระบบ) | **N/A** | **Degrade ทันที** | มี 1-shot fallback model และคืน `503` โดยไม่กระทบการสั่งอาหาร/รับเงิน |

---

## 3. ขอบเขตการสำรองข้อมูล การแยกสิทธิ์ การจัดเก็บ และกฎการตรวจสอบ

### 3.1 ขอบเขตการสำรอง (Backup Scope)
- **รวมในการสำรอง:**
  - ตารางธุรกิจทั้ง 10 ตารางใน `public`: `stores`, `categories`, `menu_items`, `tables`, `orders`, `order_items`, `bill_payments`, `service_requests`, `staff`, `chat_rate_limits` (แม้ `chat_rate_limits` จะเป็นตัวนับชั่วคราวแต่รวมใน DB backup เพื่อความสมบูรณ์ของ schema)
  - ตาราง `drizzle.__drizzle_migrations` และ schema `auth` (`auth.users`, identities) + `storage.buckets` / `storage.objects` metadata
  - ไฟล์รูปภาพ binary ใน `menu-photos` และ `restaurant-logos` (ต้องสำรองแยกจาก DB backup)
  - รายการ Environment Variables ทุกตัวตาม `.env.example` เก็บใน Encrypted Secret Manager แยกจาก Git และแยกจากบัญชี Vercel
- **ไม่อยู่ในขอบเขตการสำรอง:** ข้อความแชตลูกค้ากับ AI (ไม่เคยถูกบันทึกในระบบ)

### 3.2 การแยกขอบเขตและความปลอดภัย (Isolation & Retention)
1. **Credential Isolation:** ไฟล์ backup ภายนอก (ถ้ามี) ต้องเข้ารหัสด้วย AES-256 / KMS และเก็บในบัญชีจัดเก็บที่แยกสิทธิ์จาก runtime keys ของแอป
2. **Environment Isolation:** การซ้อมกู้คืนหรือการสกัดข้อมูลต้องทำบน **Isolated Staging Supabase Project** เท่านั้น ห้ามรันคำสั่ง restore ทับ `DATABASE_URL` ของ Production โดยไม่ผ่านขั้นตอนอนุมัติจาก Incident Commander
3. **Retention Baseline:**
   - Supabase Pro Daily: 7 วัน (หรือ 14–30 วันตาม PITR add-on)
   - Off-site encrypted logical backup (กรณีใช้ Free หรือเสริมความมั่นใจ): รายวัน 7 วัน + รายสัปดาห์ 4 สัปดาห์
   - Storage mirror: versioning 30 วัน (ป้องกันการลบ/ทับโดยไม่ได้ตั้งใจ)

### 3.3 กฎการตรวจสอบ: แยก "มี Backup" ออกจาก "ซ้อมกู้คืนผ่าน" (Verification Rule)
> [!IMPORTANT]
> **การที่งาน Backup ทำงานสำเร็จ (Backup Creation) ไม่ถือเป็นหลักฐานว่ากู้คืนได้จริง!**
> ความพร้อมในการกู้คืนจะถือว่าผ่านการยืนยัน (Verified) เฉพาะเมื่อมีการทำ **Staging Restore Drill** บนโปรเจกต์แยก ตรวจสอบจำนวนแถว ประวัติ migration ความสมบูรณ์ของยอดเงิน (`bill_payments` vs `orders`) และรัน `tests/database-hardening.sql` + `GET /api/health` ผ่านครบถ้วนตามแม่แบบในหัวข้อที่ 5 เท่านั้น

---

## 4. ขั้นตอนการกู้คืนระบบ 6 สถานการณ์หลัก (Recovery Procedures)

### สถานการณ์ที่ 1: ลบข้อมูลโดยไม่ตั้งใจ (Accidental Data Deletion)
*ตัวอย่าง: ลบร้าน, ลบเมนูจำนวนมาก, หรือรันคำสั่ง SQL ลบออเดอร์/บิลผิดพลาด*
1. **ประเมินขอบเขตและหยุดผลกระทบ (0–10 นาที):**
   - บันทึกเวลาที่เกิดเหตุ (UTC และเวลาไทย UTC+7) และ `store_id` / ตารางที่ได้รับผลกระทบ
   - ปิดการทำงานชั่วคราวของ `/api/internal/reconcile-storage` (ไม่ให้ลบไฟล์รูปของเมนู/ร้านที่เพิ่งหายไปก่อนกู้คืน DB เสร็จ)
2. **กู้คืนลง Isolated Staging Project (10–25 นาที):**
   - หากใช้ **Supabase Pro + PITR**: สั่ง Restore ไปยังจุดเวลาก่อนเกิดเหตุ 1–2 นาที ลงใน **New/Staging Project** (ไม่ทับ Production ทันทีหากเป็นความเสียหายเฉพาะบางร้าน)
   - หากใช้ **Daily Backup / `pg_dump`**: กู้ snapshot ล่าสุดลง Staging DB
3. **เลือกวิธีกู้คืนที่เหมาะสม:**
   - *เสียหายเฉพาะ 1 ร้าน/บางแถว:* Export แถวที่หายจาก Staging DB (`stores`, `categories`, `menu_items`, `tables`, `orders`, `order_items`, `bill_payments`, `staff`) แล้ว Re-import เข้า Production ภายใต้ Transaction เดียวพร้อมตรวจ FK
   - *เสียหายทั้งระบบ:* ประกาศ Maintenance Window สั้น ๆ สั่ง PITR Restore หรือ Promote ฐานข้อมูลที่กู้คืนแล้วและสลับ `DATABASE_URL` บน Vercel
4. **ตรวจยืนยันหลังการกู้คืน (Post-Restore Verification):**
   - ตรวจ `GET /api/health` คืน `200 OK`
   - ตรวจยอด `bill_payments.amount_cents` เทียบกับผลรวม `orders.total_amount` ที่ `payment_id` อ้างถึง
   - เปิดคืน schedule ของ `/api/internal/reconcile-storage` โดยรัน `?dryRun=true` ก่อน 1 ครั้ง

### สถานการณ์ที่ 2: ข้อมูลหรือ Schema เสียหาย (Data / Schema Corruption)
*ตัวอย่าง: ข้อมูลโต๊ะซ้ำ, ยอดเงิน/สถานะออเดอร์ผิดเพี้ยนจากสคริปต์ backfill, หรือ constraint พัง*
1. **กักกันปัญหา:** หากพบ write path ที่สร้างข้อมูลเสีย ให้ Rollback Vercel Deployment ทันที (ดูสถานการณ์ที่ 4) เพื่อหยุดไม่ให้ข้อมูลเสียหายเพิ่มขึ้น
2. **วินิจฉัยความเสียหาย (Read-only):**
   - ตรวจความสอดคล้องของ constraint: โต๊ะซ้ำ `(store_id, table_number)`, `bill_payments` (`change_cents = received_cents - amount_cents`), `orders` ที่ `total_amount < 0` หรือ `order_items.quantity <= 0`
   - ตรวจ `SELECT * FROM drizzle.__drizzle_migrations ORDER BY created_at DESC;`
3. **กู้คืนหรือซ่อมแซมอย่างปลอดภัย:**
   - กู้ snapshot ก่อนเกิดเหตุลง Staging เพื่อเทียบ diff กับ Production
   - เขียนสคริปต์ซ่อมแซมแบบ idempotent ภายใน `BEGIN; ... ROLLBACK;` ทดสอบบน Staging ก่อน แล้วจึงรันจริงพร้อม `lock_timeout = '3s'` และ `statement_timeout = '30s'`
   - หากความเสียหายกว้างเกินซ่อมรายแถว ให้ดำเนินการ PITR Restore ตามสถานการณ์ที่ 1
4. **ตรวจความปลอดภัยซ้ำ:** รัน `tests/database-hardening.sql` เพื่อยืนยันว่า RLS บนทั้ง 10 ตารางยังเปิดอยู่และ `anon`/`authenticated` ยังถูกถอนสิทธิ์ครบถ้วน

### สถานการณ์ที่ 3: Region หรือผู้ให้บริการล่ม (Region / Host Outage)
*ตัวอย่าง: Supabase Region ล่ม หรือ Vercel Edge/Functions ขัดข้อง*
1. **ยืนยันสาเหตุ (0–5 นาที):**
   - ตรวจหน้าสถานะผู้ให้บริการ (`status.supabase.com`, `vercel-status.com`) และยิง `GET /api/health`
   - แยกแยะว่าล่มที่ **Vercel (App)**, **Supabase Auth**, **Supavisor Pooler (`:6543`)**, **PostgreSQL** หรือ **Gemini** (หากล่มเฉพาะ Gemini ระบบสั่งอาหารยังทำงานได้ปกติ — ไม่ต้อง Failover)
2. **สื่อสารและการรับมือหน้างาน (5–15 นาที):**
   - Owner แจ้งร้านค้าที่ใช้งานอยู่ให้สลับรับออเดอร์ด้วยกระดาษ/POS สำรองชั่วคราวหากเป็น SEV-1
   - หากล่มเฉพาะ Supavisor `:6543` แต่ Direct/Session pooler ยังเข้าได้และผู้ให้บริการแนะนำ ให้ทดสอบเฉพาะกรณีฉุกเฉินโดยคุม `DB_POOL_MAX` ต่ำ
3. **Region Rebuild (กรณีผู้ให้บริการแจ้งล่มยาวนานเกิน RTO):**
   - สร้าง Supabase Project ใหม่ใน Region ที่ปกติ
   - กู้ข้อมูลจาก off-site backup ล่าสุด และรัน `npm run db:migrate` (ใช้ session port `:5432`) เพื่อยืนยัน migration ครบถึง `0016`
   - สร้าง Storage buckets `menu-photos` และ `restaurant-logos` (`public = true`, `file_size_limit = 4194304`, MIME `image/jpeg, image/png, image/webp, image/gif`, ไม่มี public write policy) และซิงก์ไฟล์จาก mirror
   - อัปเดต Google OAuth Redirect URI ใน Google Cloud Console + Supabase Auth Settings และอัปเดต Environment Variables บน Vercel (`NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `DATABASE_URL`) จากนั้น Redeploy
   - ตรวจยืนยันด้วย `GET /api/health`, การล็อกอิน Google OAuth, และการสั่งอาหารทดสอบ

### สถานการณ์ที่ 4: การ Deploy หรือ Migration ล้มเหลว (Failed Deployment / Migration Rollback)
*นโยบายหลักของ ScanSip: **Additive-First Migration Safety** (`0000`–`0016`)*
1. **Rollback แอปพลิเคชันทันที (RTO < 5 นาที):**
   - เปิด Vercel Dashboard → Deployments → เลือก Production Deployment ก่อนหน้าที่สถานะ `Ready` → กด **Instant Rollback**
   - ตรวจ `GET /api/health` และทดลองเส้นทางหลัก (ดูเมนู, เปิดโต๊ะ, สั่งอาหาร)
2. **จัดการ Schema Migration ที่รันไปแล้วหรือรันค้าง:**
   - **ห้ามรัน `DROP COLUMN` / `DROP TABLE` ย้อนกลับบน Production โดยไม่จำเป็น:** Migration ชุด `0000`–`0016` ถูกออกแบบแบบ additive-first (เพิ่มคอลัมน์แบบ nullable/มี default เช่น `serving_required DEFAULT false`, เพิ่ม index, เพิ่ม `CHECK NOT VALID`) เพื่อให้โค้ดเวอร์ชันก่อนหน้ายังทำงานกับ schema ใหม่ได้ปลอดภัยหลัง Instant Rollback
   - หาก `npm run db:migrate` ล้มเหลวกลางทาง (เช่น ชน `lock_timeout = 3s` หรือ `statement_timeout = 30s`):
     1. ตรวจตาราง `drizzle.__drizzle_migrations` ว่าไฟล์ใดถูกบันทึกแล้ว
     2. ตรวจว่ามี lock ค้างใน `pg_stat_activity` หรือไม่
     3. แก้ปัญหาที่ต้นเหตุ (Fix-Forward ด้วย migration ใหม่ หรือรันสร้าง index แบบ `CONCURRENTLY` นอก transaction สำหรับตารางขนาดใหญ่) แล้วทดสอบบน Staging ก่อนรันซ้ำ

### สถานการณ์ที่ 5: Storage Bucket หรือรูปภาพสูญหาย (Storage Bucket / Asset Loss)
*ขอบเขต: `menu-photos` และ `restaurant-logos`*
1. **ระงับการลบอัตโนมัติทันที:** ปิดหรือหลีกเลี่ยงการเรียก `/api/internal/reconcile-storage` แบบไม่ใส่ `dryRun=true` ระหว่างกำลังกู้คืน เพื่อป้องกันการลบไฟล์ที่ยังไม่เชื่อมโยงครบ
2. **ตรวจโครงสร้างและนโยบาย Bucket:**
   - ยืนยันว่า `menu-photos` และ `restaurant-logos` มีอยู่จริง ตั้งค่า:
     - `public = true` (อ่านอย่างเดียวสำหรับรูปเมนู/โลโก้)
     - `file_size_limit = 4194304` (4 MiB)
     - `allowed_mime_types = ['image/jpeg', 'image/png', 'image/webp', 'image/gif']`
     - **ต้องไม่มี** `INSERT`/`UPDATE`/`DELETE` policy สำหรับ `anon` หรือ `authenticated` (อัปโหลดผ่าน `SUPABASE_SERVICE_ROLE_KEY` ฝั่งเซิร์ฟเวอร์เท่านั้น)
3. **กู้คืนไฟล์ภาพ:**
   - ซิงก์ไฟล์กลับจาก Off-site Storage Mirror โดยคงโครงสร้าง path เดิม `<ownerUserId>/<uuid>.<ext>` เพื่อให้ตรงกับ `stores.logo_url` และ `menu_items.image_url` ในฐานข้อมูล
   - หากไม่มี mirror และไฟล์บางรายการสูญหาย ให้รันคิวรีตรวจสอบรายการที่อ้างอิง URL ที่คืน `404` แล้วแจ้งเจ้าของร้านอัปโหลดใหม่ผ่านหน้า Dashboard (ระบบสั่งอาหารและบิลยังคงทำงานได้ครบแม้รูปหาย)
4. **ตรวจความสอดคล้องหลังซิงก์:** เรียก `GET /api/internal/reconcile-storage?dryRun=true` ด้วย `Authorization: Bearer <CRON_SECRET>` เพื่อตรวจจำนวน `referencedCount`, `orphanCount` และ `skippedFolders = 0`

### สถานการณ์ที่ 6: ความผิดพลาดของ Secret / Configuration และการหมุนเวียน Credential (Secret / Config Failure)
*ครอบคลุมทั้งกรณี env หาย (`503` fail-closed จาก `proxy.ts`, `lib/env.ts`, `GET /api/health`, `/api/internal/reconcile-storage`) และกรณีคีย์รั่วไหล*

1. **กรณีขาด/ผิดพลาดของ Environment Variable:**
   - ตรวจรายการตัวแปรทั้งหมดเทียบกับ [.env.example](../.env.example) ใน Vercel Project Settings → Environment Variables (แยกตรวจทั้ง Production / Preview / Development)
   - ยืนยันว่า `DATABASE_URL` ใช้ Supavisor Transaction Pooler (`:6543`) สำหรับ runtime (Drizzle CLI สลับไป `:5432` อัตโนมัติใน `drizzle.config.ts`)
   - ยืนยันว่า `SUPABASE_SERVICE_ROLE_KEY`, `DATABASE_URL`, `GEMINI_AI_API_KEY`, `CRON_SECRET` ไม่มี prefix `NEXT_PUBLIC_`
   - สั่ง Redeploy (การแก้ env บน Vercel จะมีผลหลัง Redeploy เท่านั้น) แล้วตรวจ `GET /api/health`
2. **กรณีหมุนเวียน Credential หลังเหตุรั่วไหล (Zero-Exposure Rotation):**
   - ห้ามพิมพ์หรือวางค่าลับจริงลงใน Git, commit, issue, chat หรือ log
   - หมุนเวียนตามลำดับ: สร้าง/เปลี่ยนค่าลับที่ต้นทาง (Supabase/Google/Vercel) → อัปเดต Vercel Env + Secret Manager + `.env.local` → Redeploy → ทดสอบว่าค่าลับเก่าถูกปฏิเสธ → บันทึกวันที่และผู้ดำเนินการในทะเบียนด้านล่าง

#### รายการตรวจสอบยืนยันการหมุนเวียน Credential ประวัติ Git (`BE-C30` — อ้างอิง `docs/roles-and-kitchen.md`)
> [!WARNING]
> เอกสาร [roles-and-kitchen.md](roles-and-kitchen.md) บันทึกว่าไฟล์ `.env.example` ในประวัติ Git เก่า (`13a4c7d` / `c078052`) เคยมีค่า `SUPABASE_SERVICE_ROLE_KEY` และรหัสผ่าน `DATABASE_URL` จริง แม้ไฟล์ปัจจุบันถูกแทนที่ด้วย placeholder แล้ว แต่ประวัติ Git ยังเก็บค่าเดิมไว้ **ทีม Ops/Owner ต้องตรวจและลงนามยืนยันการหมุนเวียนครบทุกข้อด้านล่างเพื่อปิด `BE-C30`:**

- [ ] **1. เปลี่ยนรหัสผ่าน Database (`DATABASE_URL`):** รีเซ็ตรหัสผ่าน PostgreSQL ใน Supabase Dashboard → Database Settings และอัปเดต `DATABASE_URL` ใน Vercel (Production & Preview), Secret Manager และเครื่องนักพัฒนา
- [ ] **2. หมุนเวียน `SUPABASE_SERVICE_ROLE_KEY`:** หมุนเวียน Legacy JWT Secret / Service Role Key (หรือย้ายไปใช้ Supabase Secret API Key ใหม่และเพิกถอนคีย์เดิม) จากนั้นอัปเดต `SUPABASE_SERVICE_ROLE_KEY` บน Vercel และ Secret Manager
- [ ] **3. ตรวจและหมุนเวียนคีย์เสริมหากจำเป็น:** ตรวจว่า `CRON_SECRET` และ `GEMINI_AI_API_KEY` ไม่เคยอยู่ในประวัติ Git; หากไม่แน่ใจให้หมุนเวียนพร้อมกัน
- [ ] **4. Redeploy บน Vercel:** สั่ง Redeploy production และยืนยัน deployment สถานะ `Ready`
- [ ] **5. ยืนยันการเพิกถอนค่าลับเก่า (Negative Test):** ทดสอบเชื่อมต่อด้วยรหัส DB เก่าหรือคีย์ `service_role` เก่าในสภาพแวดล้อมปลอดภัย ต้องถูกปฏิเสธด้วย auth error (`28P01` / `401`)
- [ ] **6. ยืนยันการทำงานหลังหมุนเวียน (Positive Smoke Test):**
  - `GET /api/health` คืน `200 OK`
  - ล็อกอิน Google OAuth ผ่าน `/owner/login` → `/auth/callback` สำเร็จ
  - อัปโหลดและลบรูปผ่าน `/api/upload` สำเร็จ (`201` / `200`)
  - `/api/internal/reconcile-storage?dryRun=true` คืน `200 OK`
- [ ] **7. บันทึกหลักฐาน (ไม่ใส่ค่าลับ):**
  - วันที่หมุนเวียน: `____-__-__` | ผู้ดำเนินการ: `________` | ผู้ตรวจทาน: `________` | เลข Ticket/Reference: `________`

---

## 5. แม่แบบการซ้อมกู้คืนประจำไตรมาสบน Staging (Quarterly Restore Drill Template — ปิด `BE-C45`)

กำหนดซ้อมอย่างน้อย **ไตรมาสละ 1 ครั้ง** (Q1–Q4) บน **Isolated Staging Project** ห้ามใช้ Production Database

### 5.1 ข้อมูลรอบการซ้อม (Drill Metadata)
| หัวข้อ | บันทึกผล |
| --- | --- |
| รอบการซ้อม (Quarter / Year) | `Q_ / 202_` |
| วันที่และเวลาเริ่ม–สิ้นสุด (เวลาไทย UTC+7) | `____-__-__ __:__ – __:__` |
| ผู้ดำเนินการ (Operator) & ผู้สังเกตการณ์ (Reviewer) | `____________` / `____________` |
| สถานการณ์ที่เลือกจำลอง | `[ ] PITR / Daily Restore` `[ ] Storage Asset Restore` `[ ] Vercel Rollback` |
| Staging Project Ref (ห้ามใช้ Production) | `____________` |
| แหล่งและเวลาของ Backup / PITR Target | `____________` |
| **Actual RPO ที่วัดได้** vs เป้าหมาย | `____ นาที/ชม.` (เป้า: `____`) — `[ ] Pass` `[ ] Fail` |
| **Actual RTO ที่วัดได้** vs เป้าหมาย | `____ นาที` (เป้า: `____`) — `[ ] Pass` `[ ] Fail` |

### 5.2 รายการตรวจสอบความสมบูรณ์หลัง Restore (Verification Checklist)
- [ ] **Schema & Migrations:** ตาราง `drizzle.__drizzle_migrations` มีครบตรงกับ `drizzle/meta/_journal.json` (`0000`–`0016`)
- [ ] **Row Count & Data Parity:** จำนวนแถวของ `stores`, `menu_items`, `tables`, `orders`, `order_items`, `bill_payments`, `staff` ตรงกับจุด snapshot ที่เลือก
- [ ] **Financial Integrity:** ไม่พบ `bill_payments` ที่ `change_cents != received_cents - amount_cents` และยอด `orders` ที่ผูก `payment_id` ตรงกับใบเสร็จ
- [ ] **Security & RLS Hardening:** รัน `tests/database-hardening.sql` บน Staging DB ผ่านครบทั้ง 10 ตาราง (RLS ON, `anon`/`authenticated` ไม่มีสิทธิ์ CRUD, `rls_auto_enable()` ถูกจำกัดสิทธิ์)
- [ ] **Storage Parity:** ตรวจ sample URLs จาก `stores.logo_url` และ `menu_items.image_url` โหลดภาพได้ `200 OK` และ bucket limits = 4 MiB + no public write policy
- [ ] **Application Smoke Test:** ชี้ Staging Preview Build ไปที่ Staging DB → ตรวจ `GET /api/health` (`200 OK`), ล็อกอิน Google, เปิดโต๊ะ, สั่งอาหาร, รับเงิน, ปิดโต๊ะ และรัน `/api/internal/reconcile-storage?dryRun=true`
- [ ] **Teardown:** ล้าง/ปิด Staging environment ชั่วคราวหลังจดผลเรียบร้อย

### 5.3 ข้อค้นพบและการลงนาม (Findings & Sign-Off)
- **ช่องว่างหรือปัญหาที่พบระหว่างซ้อม:** `________________________________________________`
- **รายการแก้ไขและกำหนดเสร็จ (Follow-up Actions):** `________________________________________`
- **ผลการซ้อมรวม:** `[ ] PASS (ปิด/คงสถานะ BE-C45)` `[ ] FAIL (ต้องซ้อมซ้ำภายใน 14 วัน)`
- **ลงนาม Tech Lead:** `________________` วันที่ `____-__-__` | **ลงนาม Ops/Owner:** `________________` วันที่ `____-__-__`
