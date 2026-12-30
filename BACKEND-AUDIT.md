# BACKEND-AUDIT — รายงานการตรวจสอบ Backend เชิงลึก (ScanSip)

> **โหมดการตรวจ:** `AUDIT ONLY` (อ่านอย่างเดียว ไม่แก้ไขซอร์สโค้ด ค่าตั้งค่า dependencies หรือข้อมูลถาวร ไม่ติดตั้งแพ็กเกจ ไม่รัน migration ไม่ติดต่อ live endpoints/DB/API ไม่เปิดอ่าน `.env.local` และไม่ใช้ live credentials)  
> **วันที่ตรวจสอบ:** 30 ธันวาคม 2026 (เวลาไทย UTC+7)  
> **Revision ที่ตรวจ:** `5900b13d4d66c57b1c74df09e006475f77f9adc0` (`main`, clean working tree)  
> **ขอบเขตข้อสรุป:** จำกัดเฉพาะซอร์สโค้ด schema migrations เอกสารโครงการ ผลรัน static checks และชุดทดสอบ/synthetic fixtures แบบแยกส่วนในหน่วยความจำ ณ commit `5900b13` เท่านั้น **ไม่ออกคำตัดสินปล่อยขึ้นใช้งานทั้งระบบ (no site-wide release verdict)**

---

## 1. บทสรุปผู้บริหาร (Executive Summary)

### ข้อสรุปในขอบเขตที่ตรวจ (Conclusion)
Backend ของ **ScanSip** (`Next.js 16.4.6` App Router + `proxy.ts` + `Drizzle ORM 0.45.2` + `postgres 3.4.9` + Supabase Auth/Storage + Google Gemini REST API) มีรากฐานด้านสถาปัตยกรรม ความปลอดภัยข้อมูล และความถูกต้องของธุรกรรมหลักที่แข็งแรง: ทุกตารางแอป 10 ตารางเปิด RLS และถอนสิทธิ์ Data API (`anon`/`authenticated`/`PUBLIC`), การแยกชั้น `lib/services/` + ESLint `no-restricted-imports` + `server-only` guards สอดคล้องกับ `ADR-001`, ไฟล์ SQL migration ทั้ง 16 ไฟล์ซิงก์ 1:1 กับ `_journal.json` และ snapshots, เส้นทางสำคัญอย่าง `POST /api/orders` (`requestId` idempotency) และ `POST /api/bills/[id]/payment` (optimistic snapshot + `transferRef` dedupe) รักษาความสอดคล้องของข้อมูลได้ถูกต้องทั้งกรณีล้มเหลวก่อน commit และตอบกลับหายหลัง commit ในตัวจำลอง และผ่าน `tsc --noEmit`, `eslint --max-warnings=0`, และชุดทดสอบอัตโนมัติ **473/473 กรณี** (`BEV-02`, `BEV-03`, `BEV-04`)

อย่างไรก็ตาม จากการตรวจสอบเชิงลึกครบทุกหัวข้อ `BE01`–`BE41` (48 Case IDs: `45 Applicable` + `3 N/A`) พบ **ข้อบกพร่องที่ยืนยันแล้ว 19 รายการ (`BFND-01`–`BFND-19`: `P0 = 0`, `P1 = 5`, `P2 = 11`, `P3 = 3`)** และ **7 กรณีที่ถูกบล็อก (`Blocked`)** เนื่องจากต้องใช้ PostgreSQL/Vercel/Supabase จริงในสภาพแวดล้อมแยก

### ผลลัพธ์ยืนยันที่มีผลกระทบสูงสุด (Highest-Impact Verified Outcomes)
1. **โต๊ะเก่าหมายเลข `16–50` สั่งอาหารและออกบิลได้ แต่ปิดโต๊ะและต่ออายุ QR ไม่ได้ (`BFND-04` — `P1`):** `POST /api/orders`, `GET /api/bills`, `GET /api/tables/validate` และ `lib/customer-session.ts` ต่างรองรับ `MAX_LEGACY_TABLE_NUMBER = 50` แต่ [app/api/tables/route.ts](file:///c:/project_scansip/app/api/tables/route.ts#L68-L70) ใช้ `isValidTableCount(tableNumber)` (เพดาน `15`) ส่งผลให้ `close_session` และ `renew_qr` สำหรับโต๊ะ 20 คืน `HTTP 400` ทั้งที่ `validate` คืน `valid: true` และ `bills` คืน `200` (`BEV-10`)
2. **N+1 `UPDATE` ภายใน Transaction ที่ถือ Store-Wide Lock และขาด Index บนเส้นทางความถี่สูง (`BFND-11` — `P1`):** `POST /api/bills/[id]/payment` ยิง `UPDATE orders` แยกทีละคำสั่งตามจำนวนออเดอร์ (`10` ออเดอร์ = `10` คำสั่ง) ขณะถือ `SELECT ... FROM stores FOR UPDATE` และ `PATCH /api/orders/[id]` (`finishAll`) ยิง `UPDATE order_items` แยกทีละรายการ (`5` รายการ = `5` คำสั่ง) (`BEV-10`, `BEV-11`) พร้อมกันนี้ `public.stores(owner_id)` ที่ถูกคิวรีทุกคำขอที่ล็อกอินใน `getAccessForUser()` และ `public.bill_payments(store_id, created_at)` ที่ใช้ใน `/api/reports` ยังไม่มี index (`BEV-07`)
3. **คอขวดการขยายระบบ (Scalability Bottlenecks) บน Write Lock และ In-Memory Aggregation (`BFND-15` — `P1`):** การล็อกแถว `stores FOR UPDATE` ในทุกการสั่งอาหาร/เรียกพนักงาน/แชต AI/รับเงิน/เปิดปิดโต๊ะทำให้โต๊ะอิสระในร้านเดียวกันต้องเข้าคิวเรียงเดี่ยว ขณะที่ `GET /api/reports?range=3m` ดึง `orders` + `order_items` ทั้ง 3 เดือนแบบไม่จำกัดจำนวนแถวเข้าหน่วยความจำ Node.js และ `GET /api/bills` ดึง metadata สูงสุด 10,000 แถวมาจัดกลุ่มใน JS (`BEV-05`, `BEV-07`)
4. **ขาด Observability ระดับระบบใน 21 API Routes และไม่มี Health Endpoint (`BFND-16` — `P1`):** นอกเหนือจาก `/api/customer/chat` แล้ว อีก 21 API routes, 2 auth routes และ 2 Server Actions ไม่มี request/correlation ID, ไม่มี structured business audit log, ไม่มี custom metrics และไม่มี `/api/health` โดย [lib/auth.ts](file:///c:/project_scansip/lib/auth.ts#L90) บันทึกเพียง `Request failed: { name, code }` โดยไม่ระบุ route, HTTP method, duration หรือขอบเขตร้านที่ได้รับผลกระทบ (`BEV-05`)
5. **ไม่มีแผน Disaster Recovery, เป้าหมาย RPO/RTO, นโยบาย Backup DB+Storage และ Incident Runbook (`BFND-19` — `P1`):** ไม่พบเอกสารหรือขั้นตอนกู้คืนสำหรับอุบัติเหตุลบข้อมูล ข้อมูลเสียหาย release ล้มเหลว หรือ Storage/config ขัดข้อง และไม่มีบันทึกการซ้อมกู้คืน (`BEV-05`, `BEV-14`)

### การดำเนินการแรกที่แนะนำ (First Action)
1. **แก้ `P1` ที่เสี่ยงต่อการปฏิบัติการทันทีและแก้ได้เล็กที่สุดก่อน:** เปลี่ยนเงื่อนไข `tableNumber` สำหรับ `open_session`/`close_session`/`renew_qr` ใน [app/api/tables/route.ts](file:///c:/project_scansip/app/api/tables/route.ts#L68-L70) ให้รับช่วง `1..MAX_LEGACY_TABLE_NUMBER` (`BFND-04`) และเพิ่ม migration เชิงบวกสำหรับ index `stores(owner_id)`, `bill_payments(store_id, created_at)`, `staff(lower(trim(email))) WHERE user_id IS NULL` พร้อมรวม N+1 `UPDATE` เป็นคำสั่งเดียว (`inArray`) (`BFND-11`)
2. **เติม Request Correlation + Route Context ใน `apiError` และสร้าง `/api/health` (`BFND-16`)** ควบคู่กับการจัดทำ DR/Backup Runbook (กำหนด RPO/RTO ของ PostgreSQL + Storage + Env) และตรวจยืนยันการหมุนเวียน secret เก่าจาก Git history (`BE-C30`, `BFND-19`)

### สรุปสถานะการตรวจสอบและคะแนนรวม (SCORING RULES v3)

| ตัวชี้วัด (Metric) | ค่าที่วัดได้ | หมายเหตุ |
| --- | ---: | --- |
| จำนวน Case ทั้งหมดในแผน | **48** | `45` Applicable + `3` N/A (`BE-C46`, `BE-C47`, `BE-C48`) |
| **Pass** | **19** | มีหลักฐานตรงจากซอร์สโค้ด/สคีมา/ชุดทดสอบ/synthetic fixtures |
| **Fail** | **19** | ยืนยันข้อบกพร่องแบบ 1:1 กับ `BFND-01`–`BFND-19` (ไม่หักคะแนนซ้ำ) |
| **Blocked** | **7** | ต้องใช้ PostgreSQL/Vercel/Supabase จริงหรือหลักฐานปฏิบัติการจริง |
| **Not tested** | **0** | ไม่มีการข้ามงานที่ทำได้ในขอบเขต |
| **N/A** | **3** | แยกออกจากตัวหาร Coverage และ Scoring พร้อมเหตุผลชัดเจน |
| **Execution Coverage** | **84.4%** | `(19 + 19) / (19 + 19 + 7 + 0) = 38 / 45` (นับแต่ละ Case ID เพียง 1 ครั้ง) |
| **คะแนนที่ได้ (Earned / Evaluated Max)** | **43.8 / 85.5** | ค่าจริง `43.75 / 85.50` (ปัดทศนิยม 1 ตำแหน่งเฉพาะผลรวม) |
| **คะแนนเต็มที่เกี่ยวข้อง (Applicable Max)** | **100.0** | **ไม่ปรับสเกลเป็น 100 (Never scaled to 100)**; อีก `14.50` คะแนนอยู่ในสถานะ `Blocked` |

### ตารางคะแนนแยกตามหมวด (Weighted Backend Score — SCORING RULES v3)

> จัดสรร Case ID แบบคงที่ก่อนเริ่มทดสอบ (1 Case ID ต่อ 1 หมวดหลัก ไม่มีการปรับเปลี่ยนภายหลัง และไม่มีการหักคะแนนซ้ำจากข้อสังเกตหรือข้อค้นพบเดียวกัน)

| หมวด (Category) | Topics | น้ำหนัก | Applicable Cases | น้ำหนัก/Case | Pass | Fail | Blocked | N/A | Earned | Evaluated Max | Applicable Max | Case Coverage |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1. Architecture | BE01–BE03 | 10 | 4 | 2.50 | 4 | 0 | 0 | 0 | 10.00 | 10.00 | 10.00 | 100.0% |
| 2. Code quality | BE04–BE09 | 10 | 5 | 2.00 | 2 | 3 | 0 | 0 | 4.00 | 10.00 | 10.00 | 100.0% |
| 3. Business correctness | BE10–BE12 | 15 | 6 | 2.50 | 3 | 2 | 1 | 0 | 7.50 | 12.50 | 15.00 | 83.3% |
| 4. API | BE13–BE18 | 10 | 5 | 2.00 | 1 | 4 | 0 | 1 | 2.00 | 10.00 | 10.00 | 100.0% |
| 5. Database integrity | BE19–BE26 | 15 | 6 | 2.50 | 2 | 3 | 1 | 1 | 5.00 | 12.50 | 15.00 | 83.3% |
| 6. Defensive evidence | BE27–BE31 | 10 | 5 | 2.00 | 2 | 2 | 1 | 0 | 4.00 | 8.00 | 10.00 | 80.0% |
| 7. Performance and scalability | BE32–BE35 | 10 | 4 | 2.50 | 2 | 1 | 1 | 0 | 5.00 | 7.50 | 10.00 | 75.0% |
| 8. Resilience and monitoring | BE36–BE37, BE41 | 10 | 4 | 2.50 | 1 | 2 | 1 | 0 | 2.50 | 7.50 | 10.00 | 75.0% |
| 9. Tests | BE38 | 5 | 2 | 2.50 | 1 | 1 | 0 | 0 | 2.50 | 5.00 | 5.00 | 100.0% |
| 10. Deployment and recovery | BE39–BE40 | 5 | 4 | 1.25 | 1 | 1 | 2 | 1 | 1.25 | 2.50 | 5.00 | 50.0% |
| **รวม (Total — ปัด 1 ตำแหน่งเฉพาะผลรวม)** | **BE01–BE41** | **100** | **45** | — | **19** | **19** | **7** | **3** | **43.8** | **85.5** | **100.0** | **84.4%** |

### สิ่งที่การตรวจสอบรอบนี้ยังไม่ทราบ (What the Sample Leaves Unknown)
1. พฤติกรรมจริงของ PostgreSQL MVCC, `pg_advisory_xact_lock`, `FOR UPDATE`/`FOR SHARE`, deadlock retry และ unique constraint ภายใต้คำขอหลาย instance พร้อมกันบน Supavisor `:6543` (`BE-C15`)
2. แผนการคิวรี (`EXPLAIN ANALYZE`), index selectivity และเวลาตอบสนองจริงของคิวรีรายงาน/บิล/ออเดอร์บน PostgreSQL พร้อมข้อมูลปริมาณมาก (`BE-C24`, `BE-C32`)
3. สถานะการหมุนเวียนจริงของ `SUPABASE_SERVICE_ROLE_KEY` และรหัสผ่าน `DATABASE_URL` ที่เคยปรากฏใน Git history (`13a4c7d`/`c078052`) รวมถึงการตั้งค่า Supabase Dashboard Auth/Storage ปัจจุบัน (`BE-C30`)
4. Latency, cold start, memory/CPU, logs, alerts, cron execution history และผล rollback จริงบน Vercel production (`BE-C32`, `BE-C39`, `BE-C43`)
5. ความสามารถในการกู้คืนจริง (verified restore drill) จาก backup ของฐานข้อมูล PostgreSQL, Storage buckets และ environment variables (`BE-C45`)

---

## 2. ขอบเขต สภาพแวดล้อม ข้อกำหนด และหลักฐานเอกสาร (Scope & Documentary Evidence)

### 2.1 Revision, Local Changes, สภาพแวดล้อม และ Stack
| รายการ | รายละเอียดที่ตรวจสอบได้ (`BEV-01`, `BEV-06`) |
| --- | --- |
| **Git Revision & Branch** | `5900b13d4d66c57b1c74df09e006475f77f9adc0` (`main`) |
| **Local Changes ก่อนเริ่มตรวจ** | Clean working tree (`git status --short` ว่างเปล่า); ไฟล์รายงานเดิม (`AI-CODE-AUDIT.md`, `ARCHITECTURE-AUDIT.md`, `BUSINESS-LOGIC-AUDIT.md`, `SECURITY-CODE-AUDIT.md`, `FRONTEND-AUDIT.md`) และ `.env.local` ถูกรักษาไว้ครบโดยไม่ได้แก้ไขหรือเปิดอ่าน `.env.local` |
| **Environment (Local Audit Host)** | Windows (`win32 10.0.26300`, PowerShell 5.1), CPU 16-core AMD Ryzen 7 5800H, RAM 15.4 GB, Node.js `v24.12.0`, npm `11.12.1` (รันใน offline sandbox ไม่มีเครือข่ายออกภายนอก) |
| **Backend Stack** | Next.js `16.4.6` (App Router, `proxy.ts`, Route Handlers, Server Actions), React `19.2.8`, TypeScript `5.9.3` (`strict: true`), Drizzle ORM `0.45.2`, `postgres` `3.4.9`, `@supabase/ssr` `0.12.5`, `@supabase/supabase-js` `2.115.0`, `sharp` `0.35.5`, Google Gemini `generateContent` REST API |
| **Database & Hosting Target** | PostgreSQL บน Supabase (Transaction Pooler `:6543` runtime / Session `:5432` สำหรับ Drizzle Kit CLI), Supabase Auth (Google OAuth PKCE), Supabase Storage (`menu-photos`, `restaurant-logos`), Vercel Functions (Node.js / Fluid Compute) + Vercel Cron |
| **ผู้ใช้เป้าหมาย (Intended Users)** | 1) เจ้าของร้าน (`owner`); 2) พนักงานหน้าร้าน (`cashier`); 3) พนักงานครัว (`kitchen`); 4) ลูกค้าประจำโต๊ะผ่าน QR (`customer`, unauthenticated + Bearer QR token); 5) ระบบอัตโนมัติ (`Vercel Cron` ด้วย `CRON_SECRET`) |
| **ผลลัพธ์วิกฤต (Critical Outcomes)** | แยกข้อมูลข้ามร้าน/ข้ามรอบโต๊ะเด็ดขาด; ยอดออเดอร์ บิล เงินทอน สลิปโอน และรายงานตรงกันในหน่วยสตางค์; ห้ามปิดโต๊ะที่มีอาหาร/เสิร์ฟ/เงินค้าง; ป้องกันออเดอร์ซ้ำและการรับเงินซ้ำเมื่อเครือข่ายหลุด; โควตาป้องกันการใช้งานผิดปกติทำงานร่วมกันข้าม serverless instances; ความล้มเหลวของ AI/Storage ไม่กระทบการสั่งอาหารหลัก |

### 2.2 การตรวจสอบหลักฐานเอกสาร ความขัดแย้ง และข้อสมมติ (Documentary Evidence Check)
| เอกสาร | ขอบเขต (Scope) | วันที่/รุ่นที่มีผล | กลุ่มเป้าหมาย | ความสอดคล้องกับซอร์ส `5900b13` |
| --- | --- | --- | --- | --- |
| [docs/adr/0001-domain-services-and-migrations.md](file:///c:/project_scansip/docs/adr/0001-domain-services-and-migrations.md) | `lib/services/`, unidirectional imports, migration journal parity, proxy self-auth, storage cron, DB pool | 29 ธ.ค. 2026 (Accepted) | ทีมวิศวกรรม | **สอดคล้องสูง** — ทุกข้อตัดสินใจถูก implement และมีเทสต์ยืนยันใน `tests/architecture-fixes.test.mjs` |
| [docs/roles-and-kitchen.md](file:///c:/project_scansip/docs/roles-and-kitchen.md) | RBAC, คำเชิญพนักงาน, ครัว, RLS/Data API revocation, คำเตือน Git secret history | 20–23 ต.ค. 2026 | ทีมพัฒนา / เจ้าของร้าน | **สอดคล้อง** — ระบุคำเตือนประวัติ `.env.example` ใน Git ซึ่งยังไม่มีหลักฐานยืนยันการ rotate |
| [docs/demo-features.md](file:///c:/project_scansip/docs/demo-features.md) | การเสิร์ฟ, รับเงินสด/โอน, สตางค์, ข้อจำกัด AI และโมเดล Gemini | 21–23 ต.ค. 2026 | ทีมพัฒนา / ผู้สาธิต | **สอดคล้อง** — ระบุชัดว่ายังไม่มีขั้นตอนคืนเงิน (`refund`) และไม่เก็บข้อความแชต |
| [docs/customer-cart.md](file:///c:/project_scansip/docs/customer-cart.md) | `requestId` idempotency, 1 รอบโต๊ะ = 1 บิล, ประวัติรอบโต๊ะ, คำขอบริการ | 20–24 ต.ค. 2026 | ทีมพัฒนา / ผู้ทดสอบ | **ขัดแย้งบางส่วน** — เอกสารระบุอ่านข้อมูลสรุปออเดอร์ครบทุกออเดอร์ก่อนแบ่งหน้า แต่โค้ดจำกัด `MAX_BILL_INDEX_ORDERS = 10_000` (คืน `truncated: true`) |
| [docs/customer-qr-expiry.md](file:///c:/project_scansip/docs/customer-qr-expiry.md) | อายุ QR 24 ชม., `renew_qr` API, กติกาหมดอายุพอดีเวลา | 24 ต.ค. 2026 | ทีมพัฒนา / ปฏิบัติการ | **สอดคล้อง** |
| [docs/write-abuse-protection.md](file:///c:/project_scansip/docs/write-abuse-protection.md) | โควตาออเดอร์/อัปโหลดใน `chat_rate_limits`, stream byte limits, 4 MiB + 64 KiB | 24–26 ต.ค. 2026 | ทีมพัฒนา / ปฏิบัติการ | **สอดคล้อง** |
| [docs/chatbot-troubleshooting.md](file:///c:/project_scansip/docs/chatbot-troubleshooting.md) | โครงสร้าง log `[customer-chat]`/`[customer-ai]`, `X-Chat-Request-Id`, fallback 1 ครั้ง | 27 ต.ค. / 2 ธ.ค. 2026 | ปฏิบัติการ / ทีมพัฒนา | **สอดคล้อง** — มี log telemetry ชัดเจนเฉพาะ route แชต AI |
| [docs/security-maintenance.md](file:///c:/project_scansip/docs/security-maintenance.md) | แพ็กเกจ `esbuild` override, `0012` `rls_auto_enable()`, `0013` FK indexes, Supabase advisors | 25 ต.ค. 2026 | ทีมความปลอดภัย / พัฒนา | **ล้าสมัยบางส่วน** — บันทึก `npm audit` 0 รายการ ณ 25 ต.ค. 2026 (อายุ >2 เดือน, ไม่ใช่หลักฐาน CVE ปัจจุบัน) |
| [docs/maintenance-plan-2026-10-26.md](file:///c:/project_scansip/docs/maintenance-plan-2026-10-26.md) & [docs/review-2026-10-26-postdeploy.md](file:///c:/project_scansip/docs/review-2026-10-26-postdeploy.md) | CI workflow, 4 MiB bucket limits, upload cleanup, Supabase read-only check | 26 ต.ค. 2026 | ทีมพัฒนา / ปฏิบัติการ | **สอดคล้องเชิงประวัติ** — ยืนยันว่า bucket limits เคยตั้งบน Supabase แล้ว แต่ยังไม่ได้ทดสอบอัปโหลดจริงและยังไม่ครอบคลุม DR |
| [README.md](file:///c:/project_scansip/README.md) | สแต็ก โครงสร้างโปรเจกต์ env vars scripts | อัปเดตหลัง ADR-001 | นักพัฒนาใหม่ | **คลาดเคลื่อนเล็กน้อย** — ระบุ 44 test suites / 465 tests ขณะที่ `5900b13` มี 45 ไฟล์ / 473 tests |
| [SECURITY-CODE-AUDIT.md](file:///c:/project_scansip/SECURITY-CODE-AUDIT.md), [BUSINESS-LOGIC-AUDIT.md](file:///c:/project_scansip/BUSINESS-LOGIC-AUDIT.md), [ARCHITECTURE-AUDIT.md](file:///c:/project_scansip/ARCHITECTURE-AUDIT.md) | รายงานตรวจสอบก่อนหน้า (`2ca58a0`, `e573aa7`) | 29 ธ.ค. 2026 | ทีมวิศวกรรม | **ประวัติก่อนแก้** — ข้อค้นพบหลักส่วนใหญ่ถูกแก้และทดสอบแล้วใน `5900b13` ยกเว้นสถานะ rotation ของ `SFND-01` ที่ยังไม่มีหลักฐานยืนยัน |

- **ความขัดแย้งที่พบระหว่างข้อกำหนดกับโค้ด:** `lib/table-settings.ts` ระบุชัดเจนว่า endpoint ต้องรองรับโต๊ะเก่าได้ถึง `MAX_LEGACY_TABLE_NUMBER = 50` แต่ `app/api/tables/route.ts:68` จำกัด `tableNumber` ไว้ที่ `MAX_TABLE_COUNT = 15` (`BFND-04`); `docs/roles-and-kitchen.md` ระบุต้องหมุนเวียน secret ที่หลุดใน Git แต่ไม่พบบันทึกยืนยันการหมุนเวียน (`BE-C30`)
- **กฎการสุ่มตัวอย่างและข้อยกเว้น (Sampling & Exclusions):** ตรวจสอบซอร์สโค้ด Backend ครบ **100%** (ทุกไฟล์ใน `proxy.ts`, `app/api/**`, `app/auth/**`, `app/actions/**`, `db/**`, `drizzle/**`, `lib/**`, `utils/**`, `.github/workflows/**`, `vercel.json`, `next.config.ts`) ไม่มีการสุ่มข้ามไฟล์; ข้อยกเว้นที่อยู่นอกขอบเขต `AUDIT ONLY` คือการเชื่อมต่อ live PostgreSQL/Supabase/Vercel/Gemini, `npm audit` ออนไลน์, การรัน `next build` ลง `.next/` ใน workspace และ penetration testing

---

## 3. สารบัญองค์ประกอบ Backend และสถาปัตยกรรม (Backend Inventory & Architecture)

### 3.1 Inventory ของ Runtime, Entry Points, Services, Data Owners และ External Providers
- **Runtimes:** Node.js (Vercel Functions / Fluid Compute; ค่าเริ่มต้น 300s ยกเว้น `/api/customer/chat` ตั้ง `maxDuration = 45` และ `/api/internal/reconcile-storage` ตั้ง `maxDuration = 60`), ไม่มี Edge runtime, ไม่มี WebSocket/SSE/GraphQL, ไม่มี separate worker/queue process
- **Middleware / Edge Intercept:** [proxy.ts](file:///c:/project_scansip/proxy.ts) → [utils/supabase/middleware.ts](file:///c:/project_scansip/utils/supabase/middleware.ts) (บังคับ `Cache-Control: private, no-store`, ตรวจ CSRF `assertSameOrigin` บนทุก mutating `/api/*`, ข้าม `getUser()` ซ้ำบน self-auth APIs, รีเฟรช session และตรวจสิทธิ์หน้า protected พร้อม fail-closed `503` เมื่อขาด Supabase env)
- **API Route Handlers (22 ไฟล์ / 33 HTTP Handlers):**
  - **Orders & Kitchen:** [app/api/orders/route.ts](file:///c:/project_scansip/app/api/orders/route.ts) (`GET`, `POST`), [app/api/orders/[id]/route.ts](file:///c:/project_scansip/app/api/orders/[id]/route.ts) (`GET`, `PATCH`)
  - **Bills & Payments:** [app/api/bills/route.ts](file:///c:/project_scansip/app/api/bills/route.ts) (`GET`), [app/api/bills/[id]/payment/route.ts](file:///c:/project_scansip/app/api/bills/[id]/payment/route.ts) (`POST`)
  - **Tables & Customer QR:** [app/api/tables/route.ts](file:///c:/project_scansip/app/api/tables/route.ts) (`GET`, `POST`), [app/api/tables/validate/route.ts](file:///c:/project_scansip/app/api/tables/validate/route.ts) (`GET`), [app/api/customer/session/route.ts](file:///c:/project_scansip/app/api/customer/session/route.ts) (`GET`), [app/api/customer/requests/route.ts](file:///c:/project_scansip/app/api/customer/requests/route.ts) (`POST`), [app/api/customer/chat/route.ts](file:///c:/project_scansip/app/api/customer/chat/route.ts) (`POST`)
  - **Service Requests:** [app/api/service-requests/route.ts](file:///c:/project_scansip/app/api/service-requests/route.ts) (`GET`), [app/api/service-requests/[id]/route.ts](file:///c:/project_scansip/app/api/service-requests/[id]/route.ts) (`PATCH`)
  - **Menu, Categories & Uploads:** [app/api/menu/route.ts](file:///c:/project_scansip/app/api/menu/route.ts) (`GET`, `POST`), [app/api/menu/[id]/route.ts](file:///c:/project_scansip/app/api/menu/[id]/route.ts) (`GET`, `PATCH`, `DELETE`), [app/api/categories/route.ts](file:///c:/project_scansip/app/api/categories/route.ts) (`GET`, `POST`), [app/api/upload/route.ts](file:///c:/project_scansip/app/api/upload/route.ts) (`POST`, `DELETE`)
  - **Store & Staff:** [app/api/store/route.ts](file:///c:/project_scansip/app/api/store/route.ts) (`GET`, `POST`, `PUT`), [app/api/staff/route.ts](file:///c:/project_scansip/app/api/staff/route.ts) (`GET`, `POST`), [app/api/staff/[id]/route.ts](file:///c:/project_scansip/app/api/staff/[id]/route.ts) (`PATCH`, `DELETE`), [app/api/staff/invitations/route.ts](file:///c:/project_scansip/app/api/staff/invitations/route.ts) (`POST`, `DELETE`)
  - **Analytics & Internal Cron:** [app/api/dashboard/stats/route.ts](file:///c:/project_scansip/app/api/dashboard/stats/route.ts) (`GET`), [app/api/reports/route.ts](file:///c:/project_scansip/app/api/reports/route.ts) (`GET`), [app/api/internal/reconcile-storage/route.ts](file:///c:/project_scansip/app/api/internal/reconcile-storage/route.ts) (`GET`, `POST` — ตั้งเวลาใน [vercel.json](file:///c:/project_scansip/vercel.json) `0 20 * * *` UTC = 03:00 น. เวลาไทย)
- **Auth & Metadata Route Handlers (4 ไฟล์):** [app/auth/callback/route.ts](file:///c:/project_scansip/app/auth/callback/route.ts) (`GET`), [app/auth/signout/route.ts](file:///c:/project_scansip/app/auth/signout/route.ts) (`POST`), [app/robots.ts](file:///c:/project_scansip/app/robots.ts), [app/sitemap.ts](file:///c:/project_scansip/app/sitemap.ts)
- **Server Actions (2 ไฟล์ / 5 Actions):** [app/actions/menu.ts](file:///c:/project_scansip/app/actions/menu.ts) (`deleteMenuItem`, `updateMenuItem`), [app/actions/owner-auth.ts](file:///c:/project_scansip/app/actions/owner-auth.ts) (`signInWithGoogleOwner`, `checkSlugAvailability`, `createStoreOnboarding`)
- **RSC Server Data Loaders:** [app/dashboard/layout.tsx](file:///c:/project_scansip/app/dashboard/layout.tsx), [app/frontdesk/layout.tsx](file:///c:/project_scansip/app/frontdesk/layout.tsx), [app/kitchen/layout.tsx](file:///c:/project_scansip/app/kitchen/layout.tsx), [app/workspace/page.tsx](file:///c:/project_scansip/app/workspace/page.tsx), [app/r/[storeSlug]/page.tsx](file:///c:/project_scansip/app/r/[storeSlug]/page.tsx)
- **Domain Services & Core Libraries:** `lib/services/{menu,store}.ts`, `lib/{auth,bills-server,customer-session,customer-ai,customer-qr,staff-invitations,storage-reconcile,write-rate-limit,upload-policy,account-lock,request-body,request-origin,menu-validation,store-validation,money,payments,bangkok-time,receipt-report,report-export,promptpay}.ts`
- **External Providers & Data Owners:** PostgreSQL via Supavisor (`DATABASE_URL` — System of Record สำหรับทุกตารางธุรกิจและ rate limits), Supabase Auth (`auth.users` — Identity Owner), Supabase Storage (`menu-photos`, `restaurant-logos` — Binary Asset Owner), Google Gemini API (Stateless AI Recommendation Provider)

### 3.2 แผนภาพการไหลของคำขอและขอบเขตความล้มเหลว (System & Request Flow Diagram)
```mermaid
flowchart LR
    Client["Browser / Mobile QR / Staff iPad"] -->|"HTTPS"| Proxy["proxy.ts (CSRF + Cache-Control + Page Auth)"]
    Cron["Vercel Cron (legacy crons, 0 20 * * *)"] -.->|"Inferred: GET + Bearer CRON_SECRET"| CronRoute["/api/internal/reconcile-storage"]
    Proxy -->|"Self-auth APIs skip getUser"| API["22 API Route Handlers + 2 Auth Routes"]
    Proxy -->|"Protected pages"| RSC["RSC Layouts & Pages"]
    Client -->|"POST Action"| Actions["Server Actions (menu, owner-auth)"]

    API --> Svc["lib/services & Domain Libs"]
    Actions --> Svc
    RSC --> AuthLib["lib/auth.ts"]
    CronRoute --> Reconcile["lib/storage-reconcile.ts"]

    AuthLib -->|"OAuth/Session"| SupaAuth["Supabase Auth"]
    Svc -->|"Drizzle ORM (postgres-js, max=5)"| Supavisor["Supavisor Pooler (:6543) -> PostgreSQL"]
    Reconcile -->|"Drizzle ORM"| Supavisor
    Svc -->|"storage-io.ts (service_role)"| SupaStorage["Supabase Storage (2 public buckets)"]
    Reconcile -->|"list/remove batches"| SupaStorage
    Svc -->|"POST generateContent (20s timeout + 1 fallback)"| Gemini["Google Gemini API"]
```
*หมายเหตุ: เส้นประ (`-.->`) คือขอบเขตการเรียกจาก Vercel Cron ที่อนุมานจาก `vercel.json` (ไม่ได้ทดสอบการยิงจริงจาก Vercel ในโหมด Audit Only)*

### 3.3 แผนภาพโครงสร้างความสัมพันธ์ฐานข้อมูล (Database Entity-Relationship Diagram)
```mermaid
erDiagram
    stores ||--o{ categories : "store_id (CASCADE)"
    stores ||--o{ menu_items : "store_id (CASCADE)"
    stores ||--o{ tables : "store_id (CASCADE)"
    stores ||--o{ orders : "store_id (CASCADE)"
    stores ||--o{ bill_payments : "store_id (CASCADE)"
    stores ||--o{ service_requests : "store_id (CASCADE)"
    stores ||--o{ staff : "store_id (CASCADE)"
    categories ||--o{ menu_items : "category_id (SET NULL)"
    tables ||--o{ orders : "table_id (SET NULL)"
    tables ||--o{ service_requests : "table_id (CASCADE)"
    bill_payments ||--o{ orders : "payment_id (NO ACTION)"
    orders ||--o{ order_items : "order_id (CASCADE)"
    menu_items ||--o{ order_items : "menu_item_id (SET NULL)"

    stores {
        uuid id PK
        uuid owner_id "NO INDEX / NO UNIQUE"
        text slug UK
        text name
        text promptpay_number
    }
    tables {
        uuid id PK
        uuid store_id FK
        int table_number "UK(store_id,table_number)"
        text current_session_token
        text current_qr_token
        timestamptz qr_expires_at
    }
    orders {
        uuid id PK
        uuid store_id FK
        uuid table_id FK
        uuid payment_id FK
        uuid request_key "UK(store,table,session,request_key)"
        numeric total_amount "NO CHECK"
        enum status
        enum payment_status
    }
    order_items {
        uuid id PK
        uuid order_id FK
        uuid menu_item_id FK
        numeric unit_price "NO CHECK"
        int quantity "NO CHECK"
        text status "NO CHECK"
    }
    bill_payments {
        uuid id PK
        uuid store_id FK
        text bill_id
        int amount_cents "CHECK >=0"
        int received_cents "CHECK >=amount"
        int change_cents "CHECK diff"
        text transfer_ref "UK(store_id,transfer_ref)"
    }
    service_requests {
        uuid id PK
        uuid store_id FK
        uuid table_id FK
        text kind "CHECK assistance|bill"
        text status "CHECK pending|resolved"
    }
    staff {
        uuid id PK
        uuid store_id FK
        uuid user_id "Partial UK"
        text email "UK(store_id,lower(trim(email)))"
        enum role
    }
    chat_rate_limits {
        text id PK
        text window_key
        int count "CHECK >=0"
        timestamptz last_used_at
    }
```

---

## 4. การติดตาม Workflow วิกฤต, Commit Boundary, Role Matrix และ Pagination Tie-Breaker

### 4.1 ตาราง Request × Persisted State × Recovery (รวม Highest-Impact Write Commit Boundary)
ขอบเขตที่ตรวจสอบ: ทดสอบผ่าน handler จริงร่วมกับตัวจำลอง in-memory transaction (`tests/helpers.mjs`, `BEV-09`, `BEV-10`, `BEV-11`) — **ส่วนที่จำลอง (Simulated Boundary):** transaction rollback และ storage/AI provider ถูกจำลองในหน่วยความจำ ไม่ใช่เครือข่าย/MVCC ของ PostgreSQL จริง

| Workflow & Scenario | Request Boundary | Validation & Lock Order | Persisted State (Fresh Read หลังทำรายการ) | Recovery / Retry Behavior & Last Observed Boundary | Evidence |
| --- | --- | --- | --- | --- | --- |
| **1. `POST /api/orders` (Success)** | Customer QR + `requestId` (UUIDv4) + 500 Thai chars | Stream `<=80 KiB`, UUID/qty/note check; lock `stores -> tables FOR UPDATE`; check QR, menu, cumulative `MAX_PAYMENT_CENTS`, write quota | `orders: 1` (`totalAmount="110.00"`), `order_items: 1`, `chat_rate_limits: count=1` | คืน `201 Created`; ข้อมูลครบและซ่อน `sessionToken`/`requestKey`/`cancelledBy*` | `BEV-09`, `BEV-11` |
| **2. `POST /api/orders` (Failure Before Commit)** | DB `insert(orders)` โยน error หลัง `consumeWriteQuota` | ภายใน `db.transaction` เดียวกัน | `orders: 0`, `order_items: 0`, `chat_rate_limits: 0` (rollback ครบทั้งก้อน) | คืน `500`; ลูกค้า retry ด้วย `requestId` เดิม -> `201` สร้าง **1 ออเดอร์ถาวร** เท่านั้น | `BEV-09` |
| **3. `POST /api/orders` (Lost Response After Commit + Retry)** | ลูกค้าส่งซ้ำด้วย `requestId` เดิม หลังเมนูหมดและราคาขึ้น `55 -> 99` | Replay เกิดก่อนตรวจ menu/quota ใต้ lock `stores -> tables` | `orders: 1` (ID เดิม `new-5`, ยอดเดิม `110.00`), `order_items: 1`, `quota count: 1` (ไม่เพิ่ม!) | คืน `201` พร้อมออเดอร์เดิมโดยไม่สร้างแถวซ้ำ; ถ้าแก้ payload แต่ใช้ `requestId` เดิม -> `409 Conflict` | `BEV-09` |
| **4. `POST /api/orders` (Validation Failure)** | `customerNote` ยาว 501 อักษรไทย หรือ stream เกิน 80 KiB | ปฏิเสธก่อนเปิด DB transaction | `orders: 0`, `quota: 0` | คืน `400` / `413`; ไคลเอนต์ปล่อย `requestId` ให้แก้ไขใหม่ได้ | `BEV-04`, `BEV-11` |
| **5. `POST /api/bills/[id]/payment` (Success & Lost Response Retry)** | Cashier ส่ง snapshot (`expectedOrderIds`, `expectedTotalCents`, `transferRef`) | Lock `stores -> tables -> orders FOR UPDATE`; ตรวจ snapshot 100% + `transferRef` unique | ครั้งแรก: `bill_payments: 1`, ออเดอร์เป็น `paid`; Retry เดิม: `409`, `bill_payments` คง `1` | ป้องกันรับเงินซ้ำ; ใช้สลิป `transferRef` เดิม (`" slip-2026-001 "`) ปิดโต๊ะ 2 -> `409`, `bill_payments` คง `1` | `BEV-09` |
| **6. `POST /api/tables` (`close_session` โต๊ะเก่า `tableNumber=20`)** | Owner/Cashier ปิดรอบโต๊ะ 20 ที่เปิดอยู่ | ตรวจ `isValidTableCount(20)` -> **Fail (เพดาน 15)** | โต๊ะ 20 ค้าง `occupied` ถาวร ปิดรอบหรือต่อ QR ไม่ได้ | คืน `400` (`BFND-04`) ทั้งที่ `/api/tables/validate` และ `/api/bills` รับโต๊ะ 20 | `BEV-10` |
| **7. `POST /api/customer/chat` (Dependency Timeout / 503)** | ลูกค้าถามเมนูเมื่อ Gemini ตอบ `503` หรือ network fail | Commit quota ก่อนเรียก provider (ไม่มี DB lock ค้างขณะรอ network); `AbortSignal.timeout(20_000)` | Quota ถูกนับ `1`; ไม่เก็บข้อความแชต; recheck QR หลัง AI ตอบ | 503 -> สลับโมเดลสำรอง 1 ครั้ง (`1,256ms`) -> `200`; Network fail -> `503 AI_NETWORK` + `X-Chat-Request-Id`; สั่งอาหารหลักทำงานต่อปกติ | `BEV-11` |
| **8. `GET /api/internal/reconcile-storage` (Storage List Failure)** | Cron เรียก reconcile เมื่อ Storage `list(folder)` คืน error | อ่าน live DB URLs ก่อน (fail-safe ไม่ลบถ้า DB ล่ม); วนลูปทีละโฟลเดอร์ | `removed: 0` (ปลอดภัยไม่ลบไฟล์ใช้งาน) | คืน `200` `{ orphanCount: 0, removed: 0 }` โดย **กลืน error เงียบ** ไม่รายงาน `skippedFolders` (`BFND-17`) | `BEV-12` |

### 4.2 ตารางสิทธิ์ตามบทบาทเทียบกับหลักฐานการทดสอบ (Role Matrix — `BE28`)
อ้างอิงข้อกำหนดจาก [docs/roles-and-kitchen.md](file:///c:/project_scansip/docs/roles-and-kitchen.md) และ [docs/demo-features.md](file:///c:/project_scansip/docs/demo-features.md) เทียบกับชุดทดสอบ `tests/role-access.test.mjs`, `tests/serving-payments.test.mjs`, `tests/staff-invitations.test.mjs`, `tests/customer-qr.test.mjs`, `tests/security-hardening.test.mjs` (`BEV-04`, `BEV-05`, `BEV-10`):

| Capability / Endpoint | `owner` | `cashier` | `kitchen` | `customer (QR)` | `anonymous` | สถานะเทียบข้อกำหนด & หลักฐาน |
| --- | :---: | :---: | :---: | :---: | :---: | --- |
| Menu / Categories / Store settings / Reports / Dashboard stats / Staff CRUD | Allow (Own Store) | Deny `403` | Deny `403` | Public read `store/menu/cat` (no `promptPayNumber`) | Public read `store/menu/cat`; Mutations `401` | **ตรงข้อกำหนด** (`role-access.test.mjs`, `security-hardening.test.mjs`) |
| `POST /api/tables` (`sync_tables`) | Allow | Deny `403` | Deny `403` | Deny `401` | Deny `401` | **ตรงข้อกำหนด** (`table-management.test.mjs`, `role-access.test.mjs`) |
| `GET/POST /api/tables` (`open`/`close`/`renew`), `GET /api/bills`, `POST /api/bills/[id]/payment`, `/api/service-requests*` | Allow | Allow | Deny `403` | Deny `401` | Deny `401` | **ตรงข้อกำหนด** (`bills.test.mjs`, `table-close-session.test.mjs`, `serving-payments.test.mjs`) |
| `PATCH /api/orders/[id]` (cooking item/finishAll) | Allow | Deny `403` | Allow | Deny `401` | Deny `401` | **ตรงข้อกำหนด** (`kitchen-orders.test.mjs`) |
| `PATCH /api/orders/[id]` (`delivered`, `cancelled`) | Allow | Allow | Deny `403` | Deny `401` | Deny `401` | **ตรงข้อกำหนด** (`serving-payments.test.mjs`) |
| `POST /api/orders`, `GET /api/customer/session`, `POST /api/customer/requests`, `POST /api/customer/chat`, `GET /api/tables/validate` | — | — | — | Allow (Valid 24h QR) | Deny `400`/`403` | **ตรงข้อกำหนด** (`customer-qr.test.mjs`, `customer-session.test.mjs`, `customer-ai.test.mjs`) |
| `POST/DELETE /api/upload` | Allow (`menu-photos`, `restaurant-logos`) | Deny `403` | Deny `403` | Deny `401` | No-store user: `restaurant-logos` only; Anon `401` | **ตรงข้อกำหนด** (`write-abuse.test.mjs`, `menu-upload-quota.test.mjs`) |
| `POST/DELETE /api/staff/invitations` | Blocked `409` (already has store) | Blocked `409` | Blocked `409` | Deny `401` | Verified invited user only; Anon `401` | **ตรงข้อกำหนด** (`staff-invitations.test.mjs`) |
| **`checkSlugAvailability` (`app/actions/owner-auth.ts`)** | Allow | Allow | Allow | **Allow (ไม่ได้ป้องกัน!)** | **Allow (ไม่ได้ป้องกัน!)** | **FAIL (`BFND-13`)**: ไม่มี `requireUser()` และไม่มี rate limit (`BEV-10`) |
| Direct Supabase Data API (10 `public.*` tables) | Revoked (server Drizzle only) | Revoked | Revoked | Revoked | Revoked (`RLS ON`, 0 policy) | **ตรงข้อกำหนด** (`0002`, `0004`, `0005`, `tests/database-hardening.sql`) |

### 4.3 ผลการตรวจ Pagination & Tie-Breaker (`BE17` — Fixed Tied-Key Fixture)
ทดสอบ `GET /api/bills?view=history&page=1..4` ด้วย synthetic fixture ที่สร้าง **50 บิลที่มี `createdAt` เท่ากันทุกบิล (`2026-10-20T12:00:00.000Z`)** (`BEV-08`):

| ตัวชี้วัด | ค่าอ้างอิงที่คาดหวัง (Reference Sort: `ts DESC, id ASC`) | ค่าที่วัดได้จริงจาก `GET /api/bills` | ผลประเมิน |
| --- | --- | --- | --- |
| จำนวนบิลต่อหน้า (`page=1, 2, 3`) | `[20, 20, 10]` (`pageCount = 3`) | `[20, 20, 10]` (`pageCount = 3`) | ตรงตามลำดับ |
| ความยาว ID รวมหลังต่อหน้า (`concatLength`) | `50` | `50` | ไม่มีข้อมูลหาย |
| จำนวน ID ไม่ซ้ำ / ความถี่สูงสุดต่อ ID | `50` / `max = 1` | `50` / `max = 1` | ไม่มีข้อมูลซ้ำข้ามหน้าใน snapshot เดียวกัน |
| ลำดับตรงกับ Reference 100% (`exactSequenceMatch`) | `true` (tie-breaker: `a.id.localeCompare(b.id)`) | `true` | Deterministic tie-breaker ทำงานถูกต้อง |
| **หน้าเกินขอบเขต (`page=4` เมื่อ `pageCount=3`)** | **คืน `data: []` (หน้าว่าง) พร้อม `page: 4, pageCount: 3`** | **คืน `page: 3`, `data.length = 10` (ซ้ำข้อมูลหน้า 3 ทุกแถว!)** | **FAIL (`BFND-08`)** — silent clamping อาจทำให้ consumer ที่วนจนเจอหน้าว่างวนลูปไม่รู้จบ |

---

## 5. บัญชีหลักฐานกลางและทะเบียนหลักฐาน (Master Evidence Ledger & Registry)

### 5.1 ทะเบียนหลักฐาน (Evidence Registry)
| Evidence ID | ประเภท | แหล่งที่มา / คำสั่ง / ผลลัพธ์ (Redacted) |
| --- | --- | --- |
| `BEV-01` | Environment & Git | `git rev-parse HEAD` = `5900b13d4d66c57b1c74df09e006475f77f9adc0`; `git status --short` ว่าง; Windows 10.0.26300, Ryzen 7 5800H 16c, 15.4 GB RAM, Node `v24.12.0`, npm `11.12.1`, 294 files |
| `BEV-02` | Static Typecheck | `npx --no-install tsc --noEmit --incremental false` → **exit `0`** (0 errors; ไม่แก้ `tsconfig.tsbuildinfo`) |
| `BEV-03` | Static Lint | `npm run lint` (`eslint --max-warnings=0`) → **exit `0`** (0 errors, 0 warnings) |
| `BEV-04` | Automated Tests | `npm test` (`node --test tests/*.test.mjs`) → **exit `0`**, **473/473 pass**, 0 fail, `duration_ms = 20,344.7 ms` |
| `BEV-05` | Static Backend Census | Read-only Node AST/regex census: 22 API routes, 2 Auth routes, 2 Action files, 76 backend files, `0` explicit `any`, `19` console calls (`1` raw error log), `0` `/api/health`, `0` OpenAPI files |
| `BEV-06` | Config & CI Audit | [package.json](file:///c:/project_scansip/package.json), [package-lock.json](file:///c:/project_scansip/package-lock.json), [.env.example](file:///c:/project_scansip/.env.example), [vercel.json](file:///c:/project_scansip/vercel.json), [next.config.ts](file:///c:/project_scansip/next.config.ts), [drizzle.config.ts](file:///c:/project_scansip/drizzle.config.ts), [.github/workflows/ci.yml](file:///c:/project_scansip/.github/workflows/ci.yml), [.github/workflows/codeql.yml](file:///c:/project_scansip/.github/workflows/codeql.yml) |
| `BEV-07` | Schema & Migrations | [db/schema.ts](file:///c:/project_scansip/db/schema.ts), [db/index.ts](file:///c:/project_scansip/db/index.ts), `drizzle/0000`–`0015` (16 SQL files), [drizzle/meta/_journal.json](file:///c:/project_scansip/drizzle/meta/_journal.json), [drizzle/meta/0015_snapshot.json](file:///c:/project_scansip/drizzle/meta/0015_snapshot.json) |
| `BEV-08` | Synthetic Fixture A | Isolated Node test (`exit 0`): `GET /api/bills` 50 tied-timestamp bills → `[20, 20, 10]`, `unique=50`, `exactSequenceMatch=true`, `page=4` duplicated page 3 (`returnedPage=3, count=10`) |
| `BEV-09` | Synthetic Fixture B | Isolated Node test (`exit 0`): `POST /api/orders` fail-before-commit (`500`, `0` rows/quota) → commit (`201`, `1` row) → lost-response retry after menu sold out (`201`, same ID/total, `1` row, quota `1`) → mismatch (`409`); `payment` retry (`409`) + dup `transferRef` (`409`, `billPayments=1`) |
| `BEV-10` | Synthetic Fixture C | Isolated Node test (`exit 0`): table 20 `validate=true`/`bills=200` vs `close_session=400`/`renew_qr=400`; leap `2024-02-29=200` vs `2026-02-29=400`; `validatePrice("0x10")="16.00"`, `validatePrice("10.995")="10.99"` vs `parseBaht=null`; `reports?range=invalid=200`; `delivered:false=403`; anon `checkSlugAvailability={available:false}`; `createStoreOnboarding` `ownerId` leak; `staff 23505=500` |
| `BEV-11` | Synthetic Fixture D | Isolated Node test (`exit 0`): `payment` 10 orders → `10` `UPDATE orders`; `kitchen finishAll` 5 items → `5` `UPDATE order_items`; `upload` `200`/`500` vs `menu` `503`; AI network `503 AI_NETWORK` + 1-shot fallback `200` (`1,259 ms`); parallel `POST /api/orders` returned `["new-5", "new-6"]` while `tests/helpers.mjs` silently overwrote one |
| `BEV-12` | Synthetic Fixture E | Isolated Node test (`exit 0`): `reconcileOrphanedUploads` on simulated Storage `503` returned `{ orphanCount: 0, removed: 0 }` with zero error indication |
| `BEV-13` | Bounded Local Timing | Local Ryzen 7 5800H / Node v24.12.0 in-memory fixture (50 bills `GET /api/bills`): cold `2.18 ms`, 10 warm `[1.71, 1.76, 1.33, 1.62, 1.34, 1.36, 1.46, 1.41, 1.42, 1.58] ms` (JS CPU only; ไม่ใช่ DB/field RTT) |
| `BEV-14` | Documentary Records | `docs/adr/0001-domain-services-and-migrations.md`, `docs/*.md`, `README.md`, `SECURITY-CODE-AUDIT.md`, `BUSINESS-LOGIC-AUDIT.md`, `ARCHITECTURE-AUDIT.md` |
| `BEV-15` | Platform Specs | Local Next.js 16 docs (`node_modules/next/dist/docs/01-app/03-api-reference/03-file-conventions/{proxy,route}.md`), Supabase Postgres Best Practices & Vercel Functions/Schedules specs |

### 5.2 ตารางบัญชีหลักฐานกลาง (Master Evidence Ledger — `BE-C01` ถึง `BE-C48`)

| Case ID | Primary Cat | Topic IDs | Requirement | Method and fixture | Expected | Actual | Status and reason | Evidence IDs |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `BE-C01` | 1. Architecture | `BE01` | Stateless layered architecture + `server-only` isolation (`ADR-001`) | Source inspection + `tests/architecture-fixes.test.mjs` | แยกชั้น `proxy` → routes/actions → `lib/services` → DB/Storage/AI พร้อม `server-only` guard | ครบตามโครงสร้าง 9 ไฟล์ server primitive มี `import "server-only"`, ไม่เก็บ mutable state ใน RAM | **Pass** — ยืนยันด้วยซอร์สและเทสต์ | `BEV-04`, `BEV-05`, `BEV-14` |
| `BE-C02` | 1. Architecture | `BE02` | Single domain ownership สำหรับกฎธุรกิจร่วม (`menu`, `store`, `billing`, `AI`) | Source inspection + `tests/architecture-fixes.test.mjs` | ไม่มีการเขียนกฎธุรกิจซ้ำขัดแย้งกันระหว่าง API และ Server Actions | `lib/services/menu.ts` และ `lib/services/store.ts` รวม logic เขียนร่วมของ menu/store และคืนผลสอดคล้องกัน | **Pass** — ยืนยันด้วยซอร์สและเทสต์ | `BEV-04`, `BEV-05` |
| `BE-C03` | 1. Architecture | `BE03` | โครงสร้างโฟลเดอร์ การตั้งชื่อ และเอกสาร onboarding ชัดเจน | Directory census + `README.md` + `ADR-001` | โครงสร้างแยกชัดตามหน้าที่ ไม่มี dead action/module ที่ค้างจากรอบก่อน | โครงสร้าง `app/api`, `app/actions`, `lib/services`, `db/`, `drizzle/`, `utils/supabase/` ชัดเจน | **Pass** — ยืนยันด้วย census และเอกสาร | `BEV-01`, `BEV-05`, `BEV-14` |
| `BE-C04` | 1. Architecture | `BE01`, `BE02` | บังคับทิศทาง import ทางเดียว ห้าม `app/api -> app/actions` และห้าม cycle | `eslint.config.mjs` + `npm run lint` + `architecture-fixes.test.mjs` | ESLint `no-restricted-imports` ผ่าน 0 error/warning และไม่พบ reverse/circular import | ESLint `--max-warnings=0` exit `0`, 0 reverse imports ใน `app/api/**`, 0 type cycles | **Pass** — ยืนยันด้วย lint และเทสต์ | `BEV-03`, `BEV-04`, `BEV-05` |
| `BE-C05` | 2. Code quality | `BE04` | Dependency manifest, lockfile และ Node runtime version สอดคล้องกัน | Manifest vs lockfile vs imports + CI/Vercel runtime check | แพ็กเกจตรง lockfile, ระบุ `engines.node` และ `@types/node` ตรง Node 24 | Lockfile ตรงแต่ไม่มี `engines.node` (เสี่ยง Vercel เปลี่ยนเป็น Node 26) และ `@types/node` เป็น `^20` (`20.19.43`) ขัดกับ Node 24 | **Fail** — `BFND-01` (Node version/types mismatch) | `BEV-01`, `BEV-05`, `BEV-06`, `BEV-15` |
| `BE-C06` | 2. Code quality | `BE05` | Configuration completeness & fail-fast startup env validation | Census `process.env.*` vs `.env.example` + inspect `db/index.ts`, `callback/route.ts`, `admin.ts` | ทุกตัวแปรมีเอกสารและ fail-fast ด้วย error/503 ที่ชัดเจนเมื่อ env ขาด | `.env.example` ครบ แต่ `db/index.ts:7` fallback `DATABASE_URL=""`, `app/auth/callback/route.ts:21` และ `admin.ts:5` ใช้ `!` โดยไม่ตรวจ env | **Fail** — `BFND-02` (ขาด startup validation และ non-null `!`) | `BEV-05`, `BEV-06`, `BEV-07` |
| `BE-C07` | 2. Code quality | `BE06`, `BE07` | ความสะอาดของโค้ด ความง่ายในการแก้ และผ่าน ESLint 0 warning | `npm run lint` + source review across 76 backend files | 0 lint errors/warnings, early returns ชัดเจน, ไม่มี dead helper | `eslint --max-warnings=0` exit `0`, กฎหลักรวมศูนย์ใน `lib/` ชัดเจน | **Pass** — ยืนยันด้วย lint และซอร์ส | `BEV-03`, `BEV-05` |
| `BE-C08` | 2. Code quality | `BE08` | TypeScript strict type safety ตลอดเส้นทาง backend | `tsconfig.json` + `tsc --noEmit --incremental false` + AST census | `strict: true`, 0 explicit `any`, typecheck exit `0` | `strict: true`, `0` explicit `any` ใน 76 ไฟล์ backend, `tsc` exit `0` | **Pass** — ยืนยันด้วย compiler และ census | `BEV-02`, `BEV-05` |
| `BE-C09` | 2. Code quality | `BE09` | Error taxonomy, PG/external translation และ sanitized logging | Source audit + synthetic fixtures (`staff 23505`, `upload Storage fail`) | แปล `23505 -> 409`, Storage outage `-> 503`, log เฉพาะ `safeErrorMeta` | `POST /api/staff` คืน `500` เมื่อเจอ `23505`, `POST /api/upload` คืน `500` (vs `503` ใน `/api/menu`), `lib/menu-upload-cleanup.ts:18` log raw `error` | **Fail** — `BFND-03` (error translation & raw error log) | `BEV-05`, `BEV-10`, `BEV-11` |
| `BE-C10` | 3. Business correctness | `BE10` | วงจรหลัก (เปิดโต๊ะ → สั่ง → ครัว → เสิร์ฟ → รับเงิน → ปิดโต๊ะ), สตางค์, ปีอธิกสุรทิน, เวลาไทย | `npm test` + synthetic leap-year/Bangkok fixtures | สตางค์แม่นยำ, ปิดโต๊ะไม่ได้ถ้ายังไม่เสิร์ฟ/จ่าย, `2024-02-29` ผ่าน, `2026-02-29` ถูกปฏิเสธ `400` | ผ่านครบทุก assertion (`2024-02-29=200`, `2026-02-29=400`, Bangkok midnight ถูกต้อง) | **Pass** — ยืนยันด้วยเทสต์และ fixture | `BEV-04`, `BEV-10` |
| `BE-C11` | 3. Business correctness | `BE10` | ความสอดคล้องของโต๊ะรุ่นเก่า `16–50` (`MAX_LEGACY_TABLE_NUMBER = 50`) | Synthetic fixture: โต๊ะ 20 ผ่าน `validate`, `bills`, `tables (close_session/renew_qr)` | โต๊ะ 20 ที่เปิดอยู่ต้องสามารถ `close_session` และ `renew_qr` ได้เหมือนโต๊ะ 1–15 | `validate` คืน `valid: true`, `bills` คืน `200`, แต่ `POST /api/tables` (`close_session` & `renew_qr`) คืน **`400`** (`isValidTableCount` ตันที่ 15) | **Fail** — `BFND-04` (โต๊ะเก่า 16–50 ปิดรอบไม่ได้) | `BEV-10` |
| `BE-C12` | 3. Business correctness | `BE11` | Input validation บน boundary (ราคา, UUID, Thai/Unicode, query range) | Synthetic boundary fixtures (`validatePrice`, `parseBaht`, `reports?range=`, Thai 500/501) | ปฏิเสธทศนิยม >2 ตำแหน่ง/เลขฐานสิบหก, ตรวจ UUID รูปแบบเต็ม, คืน `400` เมื่อ `range` ผิด | `validatePrice("0x10")="16.00"`, `validatePrice("10.995")="10.99"` (vs `parseBaht=null`), `LOOSE_UUID_RE` หลวม, `reports?range=invalid` คืน `200` fallback `"7d"` | **Fail** — `BFND-05` (validation divergence) | `BEV-10`, `BEV-11` |
| `BE-C13` | 3. Business correctness | `BE10`, `BE12` | Highest-impact write: failure before commit vs lost response after commit | Synthetic fixture B (`POST /api/orders` + `POST /api/bills/[id]/payment`) | ล้มเหลวก่อน commit ต้อง rollback 0 แถว; retry หลัง commit คืนออเดอร์เดิมโดยมี 1 durable effect และไม่รับเงินซ้ำ | Pre-commit fail = `0` orders/quota; post-commit retry = ID เดิม, `1` order, quota `1`; payment retry & dup `transferRef` = `409`, `1` payment | **Pass** — ยืนยันในขอบเขต simulated transaction | `BEV-09` |
| `BE-C14` | 3. Business correctness | `BE12` | ลำดับการล็อก (`stores -> tables -> orders`, `lockAccount`) และ bounded parallelism ในโค้ด | Source inspection across all transaction blocks | ลำดับล็อกสอดคล้องกันไม่สลับลำดับ (กัน deadlock) และไม่มี external HTTP call ใน DB transaction | ทุกเส้นทางล็อก `stores -> tables -> orders` หรือ `lockAccount`; Gemini และ Storage อยู่นอก DB tx | **Pass** — ยืนยันด้วยซอร์สทุก transaction | `BEV-05`, `BEV-07` |
| `BE-C15` | 3. Business correctness | `BE12` | Concurrency, MVCC, `FOR UPDATE` และ `pg_advisory_xact_lock` บน PostgreSQL จริง | Parallel session execution on live/ephemeral Postgres | คำขอพร้อมกันต้องถูก serialize จริงและไม่เกิด lost update/deadlock | ไม่สามารถเชื่อมต่อ PostgreSQL จริงใน offline sandbox และ in-memory mock ทำ `for("update")` เป็น no-op | **Blocked** — ไม่มี PostgreSQL instance แยก | `BEV-01`, `BEV-11` |
| `BE-C16` | 4. API | `BE13`, `BE16` | REST/Action boundaries และ backward compatibility ของ legacy fixtures | Source inspection + `business-logic-fixes.test.mjs`, `order-idempotency.test.mjs`, `menu-create.test.mjs` | รองรับ `unitPrice`/`price`, `servingRequired=false`, ออเดอร์ไร้ `requestId` และ QR เดิมโดยไม่ทำลายไคลเอนต์เก่า | สัญญา legacy ทั้งหมดยังคงทำงานและมี regression tests รองรับ | **Pass** — ยืนยันด้วยซอร์สและเทสต์ | `BEV-04`, `BEV-05` |
| `BE-C17` | 4. API | `BE14` | HTTP method & status code semantics ครบ 22 API + 2 Auth routes | Route census + synthetic fixtures (`upload`, `orders/[id]`, `signout`) | สร้าง resource ใหม่คืน `201`, input ผิดรูปแบบคืน `400`, method ห้ามใช้คืน `405` | `POST /api/upload` คืน `200` แทน `201`; `PATCH /api/orders/[id]` `{delivered:false}` จาก cashier คืน `403` แทน `400` | **Fail** — `BFND-06` (HTTP status semantics คลาดเคลื่อน) | `BEV-05`, `BEV-10`, `BEV-11` |
| `BE-C18` | 4. API | `BE15` | Request/response contract parity & field exposure control | Synthetic fixture comparing `createStoreOnboarding` vs `POST /api/store` | สัญญาตอบกลับร้านค้าต้องซ่อนฟิลด์ภายใน (`ownerId`) เหมือนกันทุกทางเข้า | `POST /api/store` ตัด `ownerId` ออกผ่าน `ownerStoreView` แต่ `createStoreOnboarding` คืน `store` ดิบที่มี `ownerId` | **Fail** — `BFND-07` (contract divergence & `ownerId` exposure) | `BEV-10` |
| `BE-C19` | 4. API | `BE17` | Pagination, filters, empty pages และ deterministic tie-breaker | Synthetic fixture A: 50 บิล timestamp เท่ากัน หน้า `1..4` | เรียงตรง reference 100%, ไม่มีซ้ำ/หาย, และหน้าเกินขอบเขต (`page=4`) คืนหน้าว่าง | หน้า `1..3` ตรง 50/50 ไร้ซ้ำ แต่ `page=4` clamp กลับไปคืนหน้า 3 ซ้ำ 10 บิล (`duplicatedPage3: true`) | **Fail** — `BFND-08` (out-of-range page clamping) | `BEV-08` |
| `BE-C20` | 4. API | `BE18` | API documentation (OpenAPI/Swagger/contract reference & error catalog) | Repository census (`hasOpenApi`) + `docs/` inspection | มีสเปก OpenAPI หรือเอกสารสัญญา API ระบุ request/response/auth/errors ครบทุก endpoint | ไม่พบ OpenAPI/Swagger หรือเอกสารสัญญา API กลางสำหรับ 22 routes + 2 auth routes | **Fail** — `BFND-09` (ขาด API contract docs / OpenAPI) | `BEV-05`, `BEV-14` |
| `BE-C21` | 5. Database integrity | `BE19`, `BE24` | Database schema types & DB-level `CHECK` / `UNIQUE` invariants | Inspect `db/schema.ts` + `0015_snapshot.json` + SQL migrations | คอลัมน์เงิน จำนวน และสถานะมี DB `CHECK` constraints ป้องกันข้อมูลผิดกฎหมาย | `bill_payments` และ `service_requests` มี `CHECK`, แต่ `menu_items.price`, `orders.total_amount`, `order_items.unit_price`, `order_items.quantity`, `order_items.status` ไม่มี `CHECK` และ `stores.owner_id` ไม่มี `UNIQUE`/index | **Fail** — `BFND-10` (ขาด DB CHECK constraints & `stores.owner_id` guard) | `BEV-07` |
| `BE-C22` | 5. Database integrity | `BE20` | Referential integrity, FK delete semantics และ orphan prevention | Inspect FKs in `db/schema.ts` + `0015_snapshot.json` + `bills.test.mjs` / `table-management.test.mjs` | ลบโต๊ะ/เมนูไม่ทำให้ประวัติออเดอร์เสีย (`SET NULL` + snapshot `table_number`/`menu_name`); ลบออเดอร์ cascade `order_items` | FK ทุกตัวตั้ง `CASCADE`/`SET NULL`/`NO ACTION` สอดคล้อง lifecycle และมีเทสต์ยืนยันการคงประวัติเมื่อลบโต๊ะ | **Pass** — ยืนยันด้วย schema และเทสต์ | `BEV-04`, `BEV-07` |
| `BE-C23` | 5. Database integrity | `BE21`, `BE22` | Query patterns (no N+1) และ Index coverage ของคิวรีหลัก | Source audit + synthetic write-count fixtures + `0015_snapshot.json` | ไม่ยิง N+1 `UPDATE` ในลูปใต้ lock และมี index รองรับ hot-path queries หลัก | `payment` ยิง `10` `UPDATE orders` แยก, `finishAll` ยิง `5` `UPDATE order_items` แยก; ขาด index `stores(owner_id)`, `bill_payments(store_id, created_at)`, `staff(lower(trim(email))) WHERE user_id IS NULL`; `reports` ยิง query เรียงลำดับ | **Fail** — `BFND-11` (N+1 locked updates + missing indexes) | `BEV-07`, `BEV-10`, `BEV-11` |
| `BE-C24` | 5. Database integrity | `BE21`, `BE22` | Native PostgreSQL `EXPLAIN` plans และ index selectivity | Read-only `EXPLAIN` จาก `tests/read-queries.sql.mjs` บน PostgreSQL | ยืนยัน index usage และประมาณการ cost บนข้อมูลจำลอง | ไม่มี PostgreSQL engine ใน offline audit sandbox | **Blocked** — ต้องรันบน PostgreSQL แยก | `BEV-01`, `BEV-07` |
| `BE-C25` | 5. Database integrity | `BE23`, `BE25` | ACID transaction scope & Drizzle migration journal/snapshot parity | `tests/architecture-fixes.test.mjs` + SQL inspection `0000`–`0015` | ไฟล์ SQL ตรง `_journal.json` และ snapshots 1:1, additive rollout safe, lock/statement timeout ใน DDL | 16/16 SQL files, journal entries และ snapshots ตรง 1:1; `0013`–`0015` กำหนด `lock_timeout=3s`, `statement_timeout=30s` | **Pass** — ยืนยันด้วยเทสต์และ SQL | `BEV-04`, `BEV-07` |
| `BE-C26` | 5. Database integrity | `BE26` | Serverless PostgreSQL pool config, timeouts และ shutdown cleanup | Inspect `db/index.ts` + `supabase-postgres-best-practices` + `vercel-functions` | ตั้ง `prepare: false`, pool cap, `idle_timeout`, `connect_timeout`, `max_lifetime`, statement/idle-tx timeout และ `SIGTERM` close | ตั้ง `prepare: false`, `max=5`, `idle_timeout=20`, `connect_timeout=10` แต่ขาด `max_lifetime`, ขาด statement/idle-tx timeout และไม่มี `SIGTERM` `client.end()` | **Fail** — `BFND-12` (pool lifecycle & shutdown ไม่ครบ) | `BEV-07`, `BEV-15` |
| `BE-C27` | 6. Defensive evidence | `BE27` | Authentication lifecycle (OAuth PKCE, `getUser()`, verified email, POST signout) | Source inspection + `auth-routing.test.mjs`, `signout.test.mjs`, `role-access.test.mjs` | ยืนยันตัวตนด้วย `getUser()` เสมอ, ปฏิเสธ anonymous, ตรวจ email confirmed, signout รับเฉพาะ POST same-origin | ผ่านทุกข้อกำหนดและมีเทสต์รองรับครบทุกเส้นทาง | **Pass** — ยืนยันด้วยซอร์สและเทสต์ | `BEV-04`, `BEV-05` |
| `BE-C28` | 6. Defensive evidence | `BE28` | Authorization RBAC matrix, tenant isolation และ Server Action auth | Role matrix + synthetic anon call to `checkSlugAvailability` | ทุก mutation และ action ภายในของเจ้าของร้านต้องตรวจสิทธิ์และขอบเขตร้าน | 22 API routes + RLS ผ่านครบ **แต่** `checkSlugAvailability` ใน `app/actions/owner-auth.ts:86` ไม่มี `requireUser()` และไม่มี rate limit | **Fail** — `BFND-13` (unauthenticated/unthrottled Server Action) | `BEV-04`, `BEV-05`, `BEV-10` |
| `BE-C29` | 6. Defensive evidence | `BE29` | Secure coding standards (parameterized SQL, upload decoding, CSRF, CodeQL) | Source inspection + `.github/workflows/codeql.yml` + `security-hardening.test.mjs` | ไม่มี raw interpolated SQL, ตรวจขนาด stream, decode ภาพด้วย `sharp`, CSRF `Origin`+`Sec-Fetch-Site`, CodeQL active | ครบตามมาตรฐาน; รายงาน `SECURITY-CODE-AUDIT.md` (29 ธ.ค. 2026) P1 ฝั่งโค้ดถูกปิดใน `5900b13` แล้ว | **Pass** — ยืนยันด้วยซอร์สและเทสต์ | `BEV-04`, `BEV-05`, `BEV-06`, `BEV-14` |
| `BE-C30` | 6. Defensive evidence | `BE30` | Secrets management, rotation verification และ secret scanning | Inspect `.env.example`, `.github/workflows/*`, `docs/roles-and-kitchen.md:50`, `SECURITY-CODE-AUDIT.md` | ไม่มี secret ใน tracked ปัจจุบัน, มีหลักฐานหมุนเวียน secret เก่าจาก Git history และมี scanner | ปัจจุบัน `.env.example` สะอาด แต่ไม่พบหลักฐานยืนยันการ rotate `service_role`/DB password จาก commit `13a4c7d`/`c078052` และไม่มี CI secret-scan workflow | **Blocked** — ขาดหลักฐานการ rotate จริงบน Supabase/Vercel | `BEV-06`, `BEV-14` |
| `BE-C31` | 6. Defensive evidence | `BE31` | Data privacy, PII minimization และ data retention/deletion lifecycle | Source inspection + `db/schema.ts` + `docs/` | ซ่อนข้อมูลลับ/PII จากสาธารณะ และมีนโยบาย/กลไก retention, pruning และ deletion | PII minimization ทำได้ดี (ไม่เก็บแชต, แยก `promptPayNumber`) **แต่** ไม่มีนโยบาย retention/deletion/export และ `chat_rate_limits` โตสะสมไม่จำกัดโดยไม่มี TTL cleanup | **Fail** — `BFND-14` (ขาด retention/pruning lifecycle) | `BEV-05`, `BEV-07`, `BEV-14` |
| `BE-C32` | 7. Performance & scalability | `BE32` | Runtime latency, throughput, GC/event-loop และ DB RTT ภายใต้โหลดจริง | Bounded local micro-timing (`BEV-13`) + ประเมินสภาพแวดล้อม | วัด latency (cold/warm) และ resource usage บน workload ที่เป็นตัวแทนพร้อม DB จริง | วัดได้เฉพาะ local JS mock (`2.18ms` cold / `1.33–1.76ms` warm); ไม่มี live Postgres/Vercel load telemetry | **Blocked** — ต้องวัดใน staging/isolated DB | `BEV-01`, `BEV-13` |
| `BE-C33` | 7. Performance & scalability | `BE33` | Caching policy, invalidation และ read-after-write consistency | Inspect `proxy.ts`, `menu/[id]/route.ts`, `actions/menu.ts` + fixture tests | ข้อมูลส่วนตัวส่ง `private, no-store`; แก้/ลบเมนูเรียก `revalidatePath("/dashboard/menu")` ทุกทางเข้า | ตรงตามนโยบายทุกเส้นทาง ไม่มี stale private cache (หมายเหตุ: public menu/cat ยังไม่ตั้ง public CDN cache) | **Pass** — ยืนยันด้วยซอร์สและเทสต์ | `BEV-04`, `BEV-05`, `BEV-15` |
| `BE-C34` | 7. Performance & scalability | `BE34` | Scalability limits & multi-instance contention | Source analysis of locking & query memory bounds across routes | โต๊ะอิสระในร้านเดียวกันทำงานขนานได้ และคิวรีรายงาน/บิลไม่โตแบบ unbounded ใน RAM | `stores FOR UPDATE` serialize ทุก write ข้ามโต๊ะ; `GET /api/reports?range=3m` โหลด `orders+items` 3 เดือนไร้ขีดจำกัดเข้า RAM; `GET /api/bills` ดึงสูงสุด 10,000 แถวจัดกลุ่มใน JS | **Fail** — `BFND-15` (store-wide lock contention & unbounded aggregation) | `BEV-05`, `BEV-07`, `BEV-15` |
| `BE-C35` | 7. Performance & scalability | `BE35` | Resource allocation & cleanup (streams, `sharp`, HTTP bodies, uploads) | Source inspection of `upload-policy.ts`, `request-body.ts`, `customer-ai.ts`, `menu-upload-cleanup.ts` | ปล่อย native memory, stream locks และ response bodies ใน `finally`/cancel paths | `image.destroy()` ใน `finally`, `reader.cancel()`+`releaseLock()`, `response.body?.cancel()`, `cleanupFailedMenuUpload` ครบถ้วน | **Pass** — ยืนยันด้วยซอร์สและเทสต์ | `BEV-04`, `BEV-05` |
| `BE-C36` | 8. Resilience & monitoring | `BE36` | Failure isolation, timeouts, backoff, fallback และ graceful degradation | Synthetic fixture D (`customer-ai.ts`) + `customer-ai.test.mjs` | AI ล้มเหลว/ช้าต้อง timeout ภายใน 20s, fallback 1 ครั้งเมื่อ 503, และไม่ทำให้การสั่งอาหารล่ม | Network fail → `503 AI_NETWORK`; `503` → สลับโมเดลสำรอง 1 ครั้งหลัง `1,256ms` → `200`; สั่งอาหารหลักทำงานอิสระ | **Pass** — ยืนยันด้วย synthetic fixture และเทสต์ | `BEV-04`, `BEV-11` |
| `BE-C37` | 8. Resilience & monitoring | `BE37` | Structured logging, correlation IDs, metrics และ health endpoint | Backend logging census (`BEV-05`) + inspect `lib/auth.ts`, all 22 API routes | สามารถสืบย้อน what/when/where/duration/scope ได้จาก sanitized logs และมี health check | นอก `/api/customer/chat` แล้ว 21 API routes ไม่มี correlation ID, `apiError` log แค่ `{ name, code }` ไร้ route/duration/scope, ไม่มี metrics และไม่มี `/api/health` | **Fail** — `BFND-16` (ขาด observability & health endpoint) | `BEV-05` |
| `BE-C38` | 8. Resilience & monitoring | `BE41` | Long-running job bounds, checkpointing, error visibility และ schedule hygiene | Source inspection + synthetic fixture E (`reconcileOrphanedUploads`) + `vercel.json` | Cron ต้องรายงาน error ของแต่ละโฟลเดอร์, เคารพ `getDeadline()`/checkpoint และใช้ schedule target ที่ปลอดภัย | `lib/storage-reconcile.ts:39` กลืน folder list error เงียบ, ไม่มี `getDeadline()`/checkpoint ภายใต้ `maxDuration=60`, `vercel.json` ใช้ legacy public `crons` | **Fail** — `BFND-17` (cron error suppression, no deadline/checkpoint, legacy `crons`) | `BEV-06`, `BEV-12`, `BEV-15` |
| `BE-C39` | 8. Resilience & monitoring | `BE36`, `BE37` | Live production logs, alerts, dashboards และ real failover verification | Operational telemetry review | ยืนยัน log retention, alerting และ incident reconstruction จาก production | ไม่สามารถเข้าถึง Vercel/Supabase runtime logs หรือ alert dashboards ใน offline audit | **Blocked** — ไม่มีสิทธิ์เข้าถึง live telemetry | `BEV-01`, `BEV-14` |
| `BE-C40` | 9. Tests | `BE38` | Automated unit/handler test suite & CI execution | `npm test` + route-to-test coverage census + `.github/workflows/ci.yml` | ชุดทดสอบผ่าน 100%, ครอบคลุมทุก route/action และรันอัตโนมัติใน CI | **473/473 pass** (`20.3s`, exit `0`), ครอบคลุม 22/22 API routes, 2/2 Auth routes, 2/2 Action files และรันใน CI | **Pass** — ยืนยันด้วยผลการรันและ census | `BEV-04`, `BEV-05`, `BEV-06` |
| `BE-C41` | 9. Tests | `BE38` | Concurrency/SQL integration test fidelity & CI automation | Inspect `tests/helpers.mjs:75`, `ci.yml` + parallel fixture D | Test harness ต้องไม่กลบ race condition และ SQL/DB integration tests ต้องรันอัตโนมัติ | `tests/helpers.mjs` ทำ `transaction()` ด้วย `structuredClone` ทับกัน + `for("update")` no-op (parallel `POST /api/orders` คืน 2 ID แล้วทับทิ้ง 1); สคริปต์ SQL/integration 5 ไฟล์ไม่รันใน CI | **Fail** — `BFND-18` (mock concurrency blind spot & non-CI DB tests) | `BEV-05`, `BEV-06`, `BEV-11` |
| `BE-C42` | 10. Deployment & recovery | `BE39` | Reproducible builds, CI pipeline, security headers และ serverless limits | Inspect `ci.yml`, `next.config.ts`, `drizzle.config.ts`, `package-lock.json` | CI ใช้ `npm ci` + pinned SHAs + `typegen`/`tsc`/`lint`/`test`/`build`; body limit ต่ำกว่า 4.5 MB ของ Vercel | ครบถ้วนทุกจุด (`bodySizeLimit = 4 MiB + 64 KiB`, `drizzle.config.ts` สลับ `:6543 -> :5432`) | **Pass** — ยืนยันด้วย config inspection | `BEV-06`, `BEV-15` |
| `BE-C43` | 10. Deployment & recovery | `BE39` | Live Vercel deployment health, cold start และ rollback verification | Deployment verification | ยืนยัน build/deploy/rollback จริงบน Vercel + Supabase | ห้าม deploy หรือทดสอบ production ในโหมด Audit Only | **Blocked** — อยู่นอกขอบเขต offline audit | `BEV-01`, `BEV-14` |
| `BE-C44` | 10. Deployment & recovery | `BE40` | Disaster recovery plan, RPO/RTO, backup scope (DB + Storage + Env) และ runbooks | Repository docs search (`RPO/RTO/backup/restore/runbook`) | มีเอกสาร DR กำหนดตาราง backup, retention, RPO/RTO, เจ้าของ incident และขั้นตอนกู้คืน DB/Storage/Release | ไม่พบแผน DR, RPO/RTO, นโยบาย backup Storage (`menu-photos`, `restaurant-logos`) หรือ runbook กู้คืนใด ๆ ใน repo | **Fail** — `BFND-19` (ขาด DR plan, RPO/RTO และ runbooks) | `BEV-05`, `BEV-14` |
| `BE-C45` | 10. Deployment & recovery | `BE40` | Verified backup restore drill (แยกจากเพียงมี backup) | Restore drill records / execution | มีหลักฐานการซ้อม restore DB + Storage ที่ผ่านการตรวจสอบความถูกต้องของข้อมูล | ไม่มีบันทึกการซ้อมกู้คืนในเอกสาร และไม่สามารถรัน restore drill ในโหมด Audit Only | **Blocked** — ขาดหลักฐานและสภาพแวดล้อม restore drill | `BEV-01`, `BEV-14` |
| `BE-C46` | 4. API | `BE13` | GraphQL, WebSocket & SSE transport checks | Route & dependency census | — | โปรเจกต์ใช้ REST Route Handlers, Server Actions และ client polling เท่านั้น ไม่มี GraphQL/WS/SSE | **N/A** — ไม่ได้ใช้งานโปรโตคอลดังกล่าว | `BEV-05`, `BEV-06` |
| `BE-C47` | 5. Database integrity | `BE26` | SQLite / MySQL engine-specific tuning (WAL, busy timeout) | `db/index.ts` & `drizzle.config.ts` | — | โปรเจกต์ใช้ PostgreSQL (`dialect: "postgresql"`) เท่านั้น | **N/A** — ไม่ได้ใช้ SQLite หรือ MySQL | `BEV-06`, `BEV-07` |
| `BE-C48` | 10. Deployment & recovery | `BE39` | VPS / Ubuntu / Nginx / PM2 / Docker Compose checks | Repo config & `vercel.json` | — | โปรเจกต์ deploy แบบ Serverless บน Vercel + Managed Supabase ไม่มี VPS/Docker Compose | **N/A** — ไม่ใช่สถาปัตยกรรม VPS | `BEV-01`, `BEV-06` |

---

## 6. การประเมินเชิงลึกตามหัวข้อผู้เชี่ยวชาญ (`BE01`–`BE41`)

### หมวด 1: Architecture (`BE01`–`BE03` — `BE-C01`..`BE-C04`) — `10.0 / 10.0`
- **จุดแข็งที่ยืนยันแล้ว:** ระบบดำเนินตามสถาปัตยกรรม Modular Stateless Monolith บน Next.js 16 App Router ได้สอดคล้องกับ `ADR-001` การแยก `proxy.ts` (CSRF + Page Auth), thin Route Handlers/Server Actions, domain services (`lib/services/{menu,store}.ts`) และ adapter `utils/supabase/storage-io.ts` ช่วยป้องกัน reverse dependency และ circular imports โดยมี ESLint `no-restricted-imports` และ `import "server-only"` คุ้มครอง 9 ไฟล์สำคัญ (`BE-C01`–`BE-C04`).

### หมวด 2: Code Quality (`BE04`–`BE09` — `BE-C05`..`BE-C09`) — `4.0 / 10.0`
- **จุดแข็งที่ยืนยันแล้ว:** `tsconfig.json` เปิด `strict: true`, ไม่มี explicit `any` ใน 76 ไฟล์ backend, `tsc --noEmit` และ `eslint --max-warnings=0` ผ่านหมด (`BE-C07`, `BE-C08`) และทุกตัวแปร `process.env.*` ในโค้ดแอปถูกบันทึกลง `.env.example` ครบถ้วน.
- **ช่องว่างที่ยืนยันแล้ว:**
  - `BE04` (`BFND-01`): `package.json` ไม่มี `"engines": { "node": "24.x" }` (ขณะที่ `ci.yml` ใช้ Node 24 และ Vercel Functions default ขยับเป็น Node 26 เมื่อไม่จำกัด `engines.node`) และ `@types/node` ยังเป็น `^20` (`20.19.43`).
  - `BE05` (`BFND-02`): [db/index.ts](file:///c:/project_scansip/db/index.ts#L7) กำหนด `DATABASE_URL || ""` แบบ lazy fail แทน fail-fast startup check, และ [app/auth/callback/route.ts](file:///c:/project_scansip/app/auth/callback/route.ts#L21) + [utils/supabase/admin.ts](file:///c:/project_scansip/utils/supabase/admin.ts#L5) ใช้ `!` non-null assertion กับ env vars.
  - `BE09` (`BFND-03`): [app/api/staff/route.ts](file:///c:/project_scansip/app/api/staff/route.ts#L53) ไม่แปล PG `23505` เป็น `409` (คืน `500`), [app/api/upload/route.ts](file:///c:/project_scansip/app/api/upload/route.ts#L28) คืน `500` เมื่อ Storage ล่มต่างจาก `503` ของ [app/api/menu/route.ts](file:///c:/project_scansip/app/api/menu/route.ts#L61), และ [lib/menu-upload-cleanup.ts](file:///c:/project_scansip/lib/menu-upload-cleanup.ts#L18) เรียก `console.error("Failed menu upload retained:", error)` โดยไม่ผ่าน `safeErrorMeta(error)`.

### หมวด 3: Business Correctness (`BE10`–`BE12` — `BE-C10`..`BE-C15`) — `7.5 / 12.5` (Applicable `15.0`, `BE-C15` Blocked)
- **จุดแข็งที่ยืนยันแล้ว:** วงจรโต๊ะ→สั่งอาหาร→ครัว→เสิร์ฟ→รับเงิน→ปิดโต๊ะถูกต้องตามข้อกำหนด, ยอดเงินคำนวณเป็นจำนวนเต็มสตางค์, `POST /api/orders` (`requestId`) และ `POST /api/bills/[id]/payment` (`expectedOrderIds`/`transferRef`) ผ่านการทดสอบ pre-commit rollback และ post-commit lost-response retry (`BE-C10`, `BE-C13`), การแยกเวลาไทย UTC+7 และปีอธิกสุรทิน `2024-02-29`/`2026-02-29` แม่นยำ, และลำดับล็อก `stores → tables → orders` ปราศจากการสลับลำดับ (`BE-C14`). หมายเหตุ: enum `payment_status` มีค่า `'refunded'` แต่ยังไม่มี API คืนเงินตามที่เอกสาร `docs/demo-features.md` ระบุไว้ชัดเจน.
- **ช่องว่างที่ยืนยันแล้ว:**
  - `BE10` (`BFND-04`): [app/api/tables/route.ts](file:///c:/project_scansip/app/api/tables/route.ts#L68-L70) ปฏิเสธ `tableNumber > 15` ด้วย `400` สำหรับ `close_session`/`renew_qr`/`open_session` ทำให้โต๊ะรุ่นเก่า `16–50` ปิดรอบไม่ได้.
  - `BE11` (`BFND-05`): [lib/menu-validation.ts](file:///c:/project_scansip/lib/menu-validation.ts#L20-L24) ใช้ `Number(value)` + `.toFixed(2)` จึงยอมรับ `"0x10"` (`"16.00"`) และปัด `"10.995"` เป็น `"10.99"` ต่างจาก `parseBaht` ใน `lib/payments.ts`; `LOOSE_UUID_RE` ยอมรับขีด 36 ตัว; และ [app/api/reports/route.ts](file:///c:/project_scansip/app/api/reports/route.ts#L15) กลืน `range` ผิดรูปแบบเป็น `"7d"` (`200`).

### หมวด 4: API (`BE13`–`BE18` — `BE-C16`..`BE-C20`, `BE-C46` N/A) — `2.0 / 10.0`
- **จุดแข็งที่ยืนยันแล้ว:** รองรับ legacy compatibility ได้ดี (`unitPrice`, `servingRequired=false`, optional `requestId`, `BE-C16`), ใช้ JSON envelope `{ success, data/error }` สม่ำเสมอ, และป้องกัน `GET /auth/signout` (`405`).
- **ช่องว่างที่ยืนยันแล้ว:** `POST /api/upload` คืน `200` แทน `201` และ `PATCH /api/orders/[id]` `{ delivered: false }` คืน `403` แทน `400` (`BFND-06`); `createStoreOnboarding` คืน `store.ownerId` ต่างจาก `ownerStoreView` ใน `POST /api/store` (`BFND-07`); `GET /api/bills` clamp หน้าเกินขอบเขตคืนข้อมูลหน้าสุดท้ายซ้ำแทนหน้าว่าง (`BFND-08`); และไม่มี OpenAPI หรือ API reference (`BFND-09`).

### หมวด 5: Database Integrity (`BE19`–`BE26` — `BE-C21`..`BE-C26`, `BE-C47` N/A) — `5.0 / 12.5` (Applicable `15.0`, `BE-C24` Blocked)
- **จุดแข็งที่ยืนยันแล้ว:** 10 ตารางใช้ UUID PK, `timestamptz`, FK ชัดเจนพร้อม snapshot เมื่อลบโต๊ะ/เมนู (`BE-C22`), 16 SQL migrations ซิงก์ 1:1 กับ `_journal.json` และ snapshots, `0013`–`0015` มี `lock_timeout`/`statement_timeout` (`BE-C25`), และ `db/index.ts` ตั้ง `prepare: false` รองรับ Supavisor transaction mode.
- **ช่องว่างที่ยืนยันแล้ว:** ขาด DB `CHECK` constraints บนคอลัมน์ราคา/ยอดรวม/จำนวน/สถานะรายเมนู (`menu_items`, `orders`, `order_items`) และ `stores.owner_id` ไม่มี `UNIQUE`/index (`BFND-10`); N+1 `UPDATE` ในลูปใต้ `FOR UPDATE` (`bills/[id]/payment`, `orders/[id]`), ขาด index บน `stores(owner_id)`, `bill_payments(store_id, created_at)`, `staff(lower(trim(email))) WHERE user_id IS NULL`, คิวรีรายงานรันเรียงลำดับแทน `Promise.all` และจับคู่ items แบบ `O(M × N)` ใน `bills` (`BFND-11`); และ `db/index.ts` ขาด `max_lifetime`, query/idle-tx timeout และ `SIGTERM` pool close (`BFND-12`).

### หมวด 6: Defensive Evidence (`BE27`–`BE31` — `BE-C27`..`BE-C31`) — `4.0 / 8.0` (Applicable `10.0`, `BE-C30` Blocked)
- **จุดแข็งที่ยืนยันแล้ว:** Auth ใช้ `getUser()` เสมอไม่เชื่อ `user_metadata`, ปิด Data API ครบ 10 ตาราง, CSRF ตรวจทั้ง `Origin` และ `Sec-Fetch-Site`, decode ภาพด้วย `sharp` และมี CodeQL `security-extended` (`BE-C27`, `BE-C29`).
- **ช่องว่างที่ยืนยันแล้ว:** `checkSlugAvailability` เป็น Server Action สาธารณะที่ไม่มี `requireUser()` และไม่มี rate limit (`BFND-13`); ขาดหลักฐานยืนยันการ rotate credentials เดิมใน Git history `13a4c7d`/`c078052` และไม่มี CI secret scan (`BE-C30` Blocked); และไม่มีนโยบาย/กลไก data retention, deletion, export หรือ TTL pruning สำหรับ `chat_rate_limits` (`BFND-14`). *หมายเหตุ: การตีความกฎหมาย PDPA/ภาษีให้ส่งต่อผู้รับผิดชอบด้านกฎหมาย/บัญชีตัดสินใจ.*

### หมวด 7: Performance and Scalability (`BE32`–`BE35` — `BE-C32`..`BE-C35`) — `5.0 / 7.5` (Applicable `10.0`, `BE-C32` Blocked)
- **จุดแข็งที่ยืนยันแล้ว:** `Cache-Control: private, no-store` และ `revalidatePath` สอดคล้องกัน (`BE-C33`); การคืนทรัพยากร native ของ `sharp`, stream readers และ fetch body ทำอย่างมีวินัย (`BE-C35`); local JS timing ในตัวจำลอง (50 บิล `GET /api/bills`) วัดได้ cold `2.18 ms` และ warm `1.33–1.76 ms` (`BEV-13` — ไม่นำไปอนุมานเป็น field latency).
- **ช่องว่างที่ยืนยันแล้ว (`BFND-15`):**
  - **User/Concurrency Growth (Hypothesis — ต้องวัดบน Postgres จริง):** `SELECT id FROM stores WHERE id = $1 FOR UPDATE` ทำให้ลูกค้าโต๊ะ 1–15 ในร้านเดียวกันไม่สามารถสั่งอาหาร เรียกพนักงาน ถาม AI และรับเงินพร้อมกันได้ หากมีการยิง N+1 update หรือ network latency สูงจะเกิด lock queue สะสม.
  - **Dataset Growth:** `GET /api/reports?range=3m` โหลดทุกออเดอร์และทุก `order_items` ใน 3 เดือนเข้าหน่วยความจำ Node.js โดยไม่ทำ SQL `GROUP BY`; `GET /api/bills` ดึง metadata สูงสุด 10,000 แถวเข้า JS ทุกครั้งที่เปิดหน้าประวัติบิล.

### หมวด 8: Resilience and Monitoring (`BE36`–`BE37`, `BE41` — `BE-C36`..`BE-C39`) — `2.5 / 7.5` (Applicable `10.0`, `BE-C39` Blocked)
- **จุดแข็งที่ยืนยันแล้ว:** เส้นทาง AI มีความทนทานสูง (`20s` shared `AbortSignal`, 1-shot fallback, เคารพ `Retry-After`, ไม่ทำลายการสั่งอาหารหลัก, มี `X-Chat-Request-Id` และ structured stage logs, `BE-C36`).
- **ช่องว่างที่ยืนยันแล้ว:** อีก 21 API routes ขาด correlation ID, route/method/duration/scope logging, metrics และ `/api/health` (`BFND-16`); `reconcileOrphanedUploads` กลืน error การ list โฟลเดอร์เงียบ, ขาด `getDeadline()`/checkpointing ภายใต้ `maxDuration=60`, และ `vercel.json` ยังใช้ legacy public `crons` (`BFND-17`).

### หมวด 9: Tests (`BE38` — `BE-C40`..`BE-C41`) — `2.5 / 5.0`
- **จุดแข็งที่ยืนยันแล้ว:** 473/473 tests ผ่านใน 20.3 วินาที ครอบคลุมทุก route/action และรันใน GitHub Actions CI (`BE-C40`).
- **ช่องว่างที่ยืนยันแล้ว (`BFND-18`):** `tests/helpers.mjs:75` จำลอง `transaction()` ด้วย `structuredClone` ที่ทับกันเมื่อรันพร้อมกันและไม่จำลอง `FOR UPDATE` ทำให้ไม่สามารถจับ race condition จริงได้ (ยืนยันด้วย parallel `POST /api/orders` คืน `["new-5", "new-6"]` แล้วทับหาย 1 แถว, `BEV-11`) และชุดทดสอบ SQL/PostgreSQL จริง 5 ไฟล์ไม่ได้เชื่อมต่อเข้า CI.

### หมวด 10: Deployment and Recovery (`BE39`–`BE40` — `BE-C42`..`BE-C45`, `BE-C48` N/A) — `1.25 / 2.5` (Applicable `5.0`, `BE-C43`/`BE-C45` Blocked)
- **จุดแข็งที่ยืนยันแล้ว:** CI pin SHA ของ GitHub Actions, รัน `npm ci` + `next typegen` + `tsc` + `lint` + `test` + `build`, `next.config.ts` ตั้ง security headers + `bodySizeLimit` สอดคล้อง Vercel 4.5 MB (`BE-C42`).
- **ช่องว่างที่ยืนยันแล้ว (`BFND-19`):** ไม่มีเอกสาร DR, RPO/RTO, นโยบายสำรอง/กู้คืน PostgreSQL + Supabase Storage + Env และไม่มี runbook สำหรับเหตุการณ์ลบข้อมูลผิดพลาด ข้อมูลเสีย release ล้มเหลว หรือผู้ให้บริการขัดข้อง รวมถึงไม่มีหลักฐานการซ้อม restore (`BE-C45` Blocked).

---

## 7. รายการข้อค้นพบที่ยืนยันแล้ว (Confirmed Findings — จัดกลุ่มตาม Root Cause)

> **เกณฑ์ความรุนแรง:** `P0` = confirmed release blocker (`0`), `P1` = major impact (`5`), `P2` = material friction (`11`), `P3` = minor polish (`3`) — รวม **19 ข้อค้นพบ (`BFND-01`–`BFND-19`)** สอดคล้อง 1:1 กับ 19 `Fail` cases โดยไม่มีการหักคะแนนซ้ำ

### กลุ่มความรุนแรง `P1` (Major Impact — 5 รายการ)

#### `BFND-04` (`P1` | Case `BE-C11` | `BE10`) — โต๊ะรุ่นเก่าหมายเลข `16–50` สั่งอาหารและดูบิลได้ แต่ปิดโต๊ะและต่ออายุ QR ไม่ได้
- **Affected Journey:** หน้าร้านปิดโต๊ะ (`close_session`) / ออก QR ใหม่ (`renew_qr`) สำหรับร้านเดิมที่เปิดโต๊ะหมายเลข `16–50` ก่อนปรับ `MAX_TABLE_COUNT = 15`
- **Business Impact:** โต๊ะรุ่นเก่าที่กำลังใช้งานอยู่จะติดค้างในสถานะ `occupied` ถาวร ไม่สามารถปิดรอบหรือออก QR ใหม่ผ่านระบบได้ ทั้งที่ลูกค้ายังสั่งอาหารและบิลยังแสดงผลปกติ
- **Evidence:** [app/api/tables/route.ts](file:///c:/project_scansip/app/api/tables/route.ts#L68-L70) ใช้ `isValidTableCount(tableNumber)` (`1..15`) ขณะที่ [lib/table-settings.ts](file:///c:/project_scansip/lib/table-settings.ts#L1-L6), [app/api/orders/route.ts](file:///c:/project_scansip/app/api/orders/route.ts#L44) และ [app/api/bills/route.ts](file:///c:/project_scansip/app/api/bills/route.ts#L25) รองรับถึง `MAX_LEGACY_TABLE_NUMBER = 50`; ยืนยันใน `BEV-10` (โต๊ะ 20: `validate=true`, `bills=200`, `close_session=400`, `renew_qr=400`)
- **Safe Reproduction:** เตรียมโต๊ะ `tableNumber: 20, status: "occupied"` ใน `tests/helpers.mjs` → เรียก `POST /api/tables` ด้วย `{ action: "close_session", tableNumber: 20, expectedSessionToken }` → ได้ HTTP `400`
- **Confidence:** สูงมาก (ยืนยันด้วยซอร์สและ synthetic execution)
- **Smallest Proposed Correction:** เพิ่ม helper `isValidOperationalTableNumber(v)` (`1..MAX_LEGACY_TABLE_NUMBER`) ใช้กับ `close_session`/`renew_qr` (และ `open_session` เฉพาะแถวที่มีอยู่จริงใน DB) โดยคง `isValidTableCount` (`1..15`) ไว้เฉพาะ `sync_tables`
- **Measurable Retest:** เพิ่ม test case โต๊ะ 20 ใน `tests/table-close-session.test.mjs` ให้ `close_session` และ `renew_qr` คืน `200`, `sync_tables` `count: 20` ยังคงคืน `400`

#### `BFND-11` (`P1` | Case `BE-C23` | `BE21`, `BE22`) — N+1 `UPDATE` ในลูปใต้ Store-Wide Lock และขาด Index บนคิวรีความถี่สูง
- **Affected Journey:** การยืนยันตัวตนทุกคำขอของพนักงาน/เจ้าของร้าน (`getAccessForUser`), การรับเงินรวมหลายออเดอร์ (`POST /api/bills/[id]/payment`), ครัวกดทำเสร็จทั้งหมด (`PATCH /api/orders/[id]`), การดูรายงาน (`GET /api/reports`) และรายการคำเชิญพนักงาน (`/workspace`)
- **Business Impact:** เพิ่มเวลาการถือแถวล็อก `stores FOR UPDATE` แบบเชิงเส้นตามจำนวนออเดอร์ (10 ออเดอร์ = 10 DB RTTs ใน transaction เดียว) เพิ่มโอกาส lock timeout ภายใต้โหลด และบังคับให้ PostgreSQL ทำ sequential scan บน `stores` ทุกคำขอที่ล็อกอิน และบน `bill_payments` ทุกครั้งที่เปิดรายงาน
- **Evidence:** [app/api/bills/[id]/payment/route.ts](file:///c:/project_scansip/app/api/bills/[id]/payment/route.ts#L75-L76) (`10` `UPDATE orders`, `BEV-10`); [app/api/orders/[id]/route.ts](file:///c:/project_scansip/app/api/orders/[id]/route.ts#L91-L94) (`5` `UPDATE order_items`, `BEV-11`); [db/schema.ts](file:///c:/project_scansip/db/schema.ts#L42-L53) & `0015_snapshot.json` (`stores` มี `0` index บน `owner_id`; `bill_payments` ไม่มี index `(store_id, created_at)`; `staff` ไม่มี partial index `lower(trim(email)) WHERE user_id IS NULL`, `BEV-07`); [app/api/reports/route.ts](file:///c:/project_scansip/app/api/reports/route.ts#L98-L115) ยิง `payments` แล้วค่อย `allOrders` แบบเรียงลำดับ; [app/api/bills/route.ts](file:///c:/project_scansip/app/api/bills/route.ts#L95) ใช้ `.filter()` ซ้อนในลูป
- **Safe Reproduction:** เรียก `POST /api/bills/[id]/payment` กับ 10 unpaid orders และนับ write operations → `updateOrdersStatements = 10`; ตรวจ `drizzle/meta/0015_snapshot.json` → `stores.indexes = {}`
- **Confidence:** สูงมาก
- **Smallest Proposed Correction:** เปลี่ยนลูป `UPDATE` เป็น batch `inArray` (แยกเป็น 2 batch max สำหรับ `completed` vs คงสถานะ), ใช้ `Promise.all` ใน `GET /api/reports` และ `Map` grouping ใน `GET /api/bills`, และสร้าง additive migration `0016` เพิ่ม index บน `stores(owner_id)`, `bill_payments(store_id, created_at)` และ `staff(lower(trim(email))) WHERE user_id IS NULL`
- **Measurable Retest:** นับคำสั่ง `update` ใน synthetic fixture ลดจาก `10` เหลือ `<=2` (`payment`) และจาก `5` เหลือ `1` (`finishAll`); ยืนยัน `EXPLAIN` บน PostgreSQL ใช้ index ใหม่ทั้ง 3 ตัวและผ่าน `_journal.json` sync test

#### `BFND-15` (`P1` | Case `BE-C34` | `BE34`) — คอขวดการขยายระบบ: Store-Wide `FOR UPDATE` Serialization และ Unbounded In-Memory Aggregation
- **Affected Journey:** ช่วงเวลาพีคที่มีลูกค้าสั่งอาหาร/ถาม AI/เรียกพนักงานพร้อมกันหลายโต๊ะควบคู่หน้าร้านรับเงิน, การเปิดรายงานยอดขาย 3 เดือน (`GET /api/reports?range=3m`) และการเปิดประวัติบิลของร้านที่เปิดมานาน (`GET /api/bills?view=history`)
- **Business Impact:** การล็อกแถว `stores FOR UPDATE` ในทุก write ของลูกค้าและหน้าร้านทำให้ปริมาณงานต่อร้านถูกบีบเป็นคอขวดเดียวแม้เป็นคนละโต๊ะ ส่วนรายงาน 3 เดือนที่โหลด `orders` + `order_items` ทั้งหมดเข้า RAM อาจทำให้ Vercel Function ใช้หน่วยความจำสูงหรือ timeout เมื่อยอดออเดอร์สะสมหลายหมื่นรายการ
- **Evidence:** `stores FOR UPDATE` ใน [lib/customer-session.ts](file:///c:/project_scansip/lib/customer-session.ts#L45), [app/api/orders/route.ts](file:///c:/project_scansip/app/api/orders/route.ts#L64), [app/api/bills/[id]/payment/route.ts](file:///c:/project_scansip/app/api/bills/[id]/payment/route.ts#L47), [app/api/tables/route.ts](file:///c:/project_scansip/app/api/tables/route.ts#L75); unbounded query ใน [app/api/reports/route.ts](file:///c:/project_scansip/app/api/reports/route.ts#L111-L119) (ไม่มี `limit`, ไม่มี SQL `GROUP BY`); และ 10,000-row JS scan ใน [app/api/bills/route.ts](file:///c:/project_scansip/app/api/bills/route.ts#L50-L57) (`BEV-05`, `BEV-07`)
- **Safe Reproduction:** ตรวจสอบซอร์สตามบรรทัดอ้างอิงและคำนวณ row fan-out เมื่อร้านมี 200 ออเดอร์/วัน × 90 วัน = ~18,000 ออเดอร์ + ~50,000 `order_items` ถูกดึงลง RAM ของฟังก์ชันเดียว
- **Confidence:** สูงสำหรับข้อเท็จจริงเชิงโครงสร้าง (ขนาด latency จริงภายใต้โหลดเป็นสมมติฐานที่ต้องวัดใน `BE-C32`)
- **Smallest Proposed Correction:** (1) แยก lock granularity: ให้ `sync_tables` เท่านั้นที่ถือ `FOR UPDATE` บน `stores` ส่วน operation ระดับโต๊ะ (`orders`, `requests`, `chat`, `payment`, `open/close/renew`) ใช้ `FOR SHARE` บน `stores` + `FOR UPDATE` บนแถว `tables` เฉพาะโต๊ะนั้น เพื่อให้โต๊ะ 1–15 ทำงานขนานกันได้โดยยังกัน race กับ `sync_tables`; (2) ย้ายการสรุปรายวัน/รายเดือนและ top-10 เมนูใน `GET /api/reports` ไปใช้ SQL `GROUP BY` / `SUM`
- **Measurable Retest:** ทดสอบ lock compatibility (`FOR SHARE` vs `FOR UPDATE`) บน PostgreSQL ด้วย 2 connection พร้อมกันให้โต๊ะ 1 และโต๊ะ 2 commit ขนานได้ไม่บล็อกกัน ขณะที่ `sync_tables` ยังรอจน tx โต๊ะจบ; ตรวจ payload/row count ของ `GET /api/reports` เหลือเฉพาะแถวสรุป (`<= 100` แถว)

#### `BFND-16` (`P1` | Case `BE-C37` | `BE37`) — ขาด Observability เชิงโครงสร้าง Correlation ID, Metrics และ Health Endpoint ใน 21 API Routes
- **Affected Journey:** การวิเคราะห์เหตุขัดข้อง production ของการสั่งอาหาร รับเงิน ปิดโต๊ะ อัปโหลด หรือ OAuth และระบบ uptime monitoring
- **Business Impact:** เมื่อเกิด `500` หรือความผิดปกติในเส้นทางเงิน/ออเดอร์ ทีมงานไม่สามารถระบุได้จาก log ว่าเกิดที่ route ใด HTTP method ใด ใช้เวลากี่มิลลิวินาที กระทบร้านใด หรือเชื่อมโยงคำขอจากผู้ใช้เข้ากับ log ฝั่งเซิร์ฟเวอร์ได้
- **Evidence:** [lib/auth.ts](file:///c:/project_scansip/lib/auth.ts#L90) log เพียง `console.error("Request failed:", safeErrorMeta(error))`; census ทั้ง 76 ไฟล์ backend (`BEV-05`) พบ `requestId` + `elapsedMs` เฉพาะใน `app/api/customer/chat/route.ts` และ `lib/customer-ai.ts`, ไม่มี `metric()` จาก `@vercel/functions` หรือ OTel และไม่มี `/api/health`
- **Safe Reproduction:** ตรวจผล log ใน `BEV-10` เมื่อ `POST /api/staff` เกิด `23505` → แสดงเพียง `Request failed: { name: 'object', code: '23505' }` ไม่มี path/method/requestId
- **Confidence:** สูงมาก
- **Smallest Proposed Correction:** สร้าง helper `logApiEvent` / ขยาย `apiError(error, { route, method, requestId, startedAt })` ให้ emit structured JSON (ปลอด PII/secrets) และคืน header `X-Request-Id` บนทุก error response พร้อมเพิ่ม `GET /api/health` (ตรวจ liveness + DB `SELECT 1` readiness แบบไม่เปิดเผยข้อมูลภายใน) และบันทึก business audit events สำคัญ (payment, cancel, table close, staff revoke)
- **Measurable Retest:** ทดสอบยิง error ใน route ตัวอย่างแล้ว assert JSON log มี `requestId`, `route`, `method`, `status`, `elapsedMs` และไม่มี token/email/SQL params; เรียก `GET /api/health` คืน `200` (หรือ `503` เมื่อ DB ล่ม) พร้อม `private, no-store`

#### `BFND-19` (`P1` | Case `BE-C44` | `BE40`) — ไม่มีแผน Disaster Recovery, เป้าหมาย RPO/RTO, นโยบาย Backup DB+Storage และ Incident Runbooks
- **Affected Journey:** การกู้คืนระบบเมื่อเกิดอุบัติเหตุลบข้อมูลร้าน/ออเดอร์, schema migration พลาด, Vercel release เสียหาย, หรือ Supabase/Storage ขัดข้อง
- **Business Impact:** ไม่มีความชัดเจนว่าข้อมูลยอดขายและรูปเมนูอาจสูญหายได้สูงสุดกี่ชั่วโมง (RPO), ต้องกู้คืนภายในกี่นาที (RTO), ใครเป็นผู้รับผิดชอบ, และรูปภาพใน Supabase Storage ถูกสำรองข้อมูลหรือไม่ ส่งผลให้เวลาหยุดชะงักยาวนานและเสี่ยงสูญเสียข้อมูลบัญชีร้าน
- **Evidence:** Repository census (`BEV-05`, `BEV-14`) พบ `0` เอกสาร DR/runbook/RPO/RTO; `docs/review-2026-10-26-postdeploy.md:128` ยืนยันชัดว่ายังไม่เคยทดสอบกู้คืน backup
- **Safe Reproduction:** ตรวจสารบัญเอกสาร `docs/*.md` และ `README.md` ทั้งหมด — ไม่พบ runbook กู้คืนหรือกำหนดค่า backup/PITR
- **Confidence:** สูงมาก
- **Smallest Proposed Correction:** จัดทำ `docs/disaster-recovery-runbook.md` ระบุเจ้าของเหตุการณ์, RPO/RTO เป้าหมาย, ขอบเขต backup (Supabase Postgres automated backup/PITR, รูปภาพใน `menu-photos`/`restaurant-logos`, env vars ที่ redacted), ขั้นตอน rollback Vercel + additive migration safety, และตารางซ้อม restore drill รายไตรมาสบน staging project แยก
- **Measurable Retest:** ตรวจ checklist เอกสารครบทั้ง 6 สถานการณ์ (`accidental delete`, `corruption`, `region/host loss`, `failed release`, `storage loss`, `config failure`) และบันทึกผล restore drill จริงอย่างน้อย 1 ครั้งเพื่อปิด `BE-C45`

---

### กลุ่มความรุนแรง `P2` (Material Friction — 11 รายการ)

#### `BFND-02` (`P2` | Case `BE-C06` | `BE05`) — ขาด Startup Env Validation และใช้ Non-Null Assertion (`!`) ใน DB/Auth Primitives
- **Affected Journey:** การตั้งค่า environment ใหม่ / deploy ที่ลืมตั้ง `DATABASE_URL` หรือ Supabase keys
- **Business Impact:** แทนที่จะ fail-fast ด้วยข้อความชัดเจนหรือคืน `503` อย่างสุภาพอย่างใน `proxy.ts`, [db/index.ts](file:///c:/project_scansip/db/index.ts#L7) สร้าง client ด้วย empty string `""` และ [app/auth/callback/route.ts](file:///c:/project_scansip/app/auth/callback/route.ts#L21) + [utils/supabase/admin.ts](file:///c:/project_scansip/utils/supabase/admin.ts#L5) ใช้ `!` ทำให้เกิด runtime exception ที่วินิจฉัยยาก
- **Evidence:** `db/index.ts:7`, `app/auth/callback/route.ts:21`, `utils/supabase/admin.ts:5` (`BEV-05`, `BEV-07`)
- **Safe Reproduction:** โหลด `app/auth/callback/route.ts` หรือ `db/index.ts` โดยไม่ตั้ง `DATABASE_URL` / `NEXT_PUBLIC_SUPABASE_URL`
- **Confidence:** สูงมาก
- **Smallest Proposed Correction:** สร้างโมดูล `lib/env.ts` (`server-only`) ตรวจและแคช required env (`DATABASE_URL`, `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`) และให้ `app/auth/callback/route.ts` redirect/คืน `503` อย่างปลอดภัยเมื่อ env ไม่ครบ
- **Measurable Retest:** เพิ่ม unit test จำลอง env ขาดให้ได้ error/status ที่กำหนด (`503` หรือ config error ชัดเจน) โดยไม่พิมพ์ค่าลับ

#### `BFND-03` (`P2` | Case `BE-C09` | `BE09`) — Error Translation ไม่สม่ำเสมอ (`23505 -> 500`, Storage `-> 500`) และ Log Raw Error Object
- **Affected Journey:** เพิ่มพนักงานพร้อมกัน (`POST /api/staff`), อัปโหลดรูปเมื่อ Storage ขัดข้อง (`POST /api/upload`), และ cleanup หลังบันทึกเมนูล้มเหลว (`lib/menu-upload-cleanup.ts`)
- **Business Impact:** ผู้ใช้ได้รับ `500` แทน `409 Conflict` / `503 Service Unavailable` และ raw error object ใน `lib/menu-upload-cleanup.ts:18` เสี่ยงพิมพ์รายละเอียดภายในของ driver ลง log
- **Evidence:** `POST /api/staff` คืน `500` เมื่อเกิด PG `23505` (`BEV-10`); `POST /api/upload` คืน `500` เมื่อ `uploadStorageFile` throw เทียบกับ `503` ใน `POST /api/menu` (`BEV-11`); [lib/menu-upload-cleanup.ts](file:///c:/project_scansip/lib/menu-upload-cleanup.ts#L18) log raw `error` (`BEV-05`)
- **Safe Reproduction:** ยิง `POST /api/staff` ที่ mock insert throw `{ code: "23505" }` → `500`; ยิง `POST /api/upload` ที่ mock Storage throw → `500`
- **Confidence:** สูงมาก
- **Smallest Proposed Correction:** แปล `23505` ใน `POST /api/staff` เป็น `409`, ครอบ `uploadStorageFile` ใน `POST /api/upload` เป็น `AccessError(..., 503)`, และเปลี่ยน `lib/menu-upload-cleanup.ts:18` ให้ใช้ `safeErrorMeta(error)`
- **Measurable Retest:** เพิ่ม assertion ใน `tests/staff-invitations.test.mjs`, `tests/menu-upload-quota.test.mjs`, และ `tests/menu-upload-cleanup.test.mjs` ยืนยัน `409`, `503` และ sanitized log

#### `BFND-05` (`P2` | Case `BE-C12` | `BE11`) — ความไม่สม่ำเสมอของการตรวจ Input (ราคา, UUID, และ `range` รายงาน)
- **Affected Journey:** เจ้าของร้านเพิ่ม/แก้ไขราคาเมนู (`POST/PATCH /api/menu`, `updateMenuItem`) และเปิดรายงาน (`GET /api/reports`)
- **Business Impact:** ราคาที่เป็นทศนิยม 3 ตำแหน่งอย่าง `"10.995"` ถูกปัดเงียบเป็น `"10.99"` (และรับค่า `"0x10"` -> `"16.00"`), ขณะที่ `GET /api/reports?range=typo` ไม่แจ้งข้อผิดพลาดแต่คืนข้อมูล `"7d"` ทำให้ไคลเอนต์เข้าใจผิด
- **Evidence:** [lib/menu-validation.ts](file:///c:/project_scansip/lib/menu-validation.ts#L20-L24) (`validatePrice("0x10")="16.00"`, `validatePrice("10.995")="10.99"` vs `parseBaht("10.995")=null`), [lib/http.ts](file:///c:/project_scansip/lib/http.ts#L5) (`LOOSE_UUID_RE`), [app/api/reports/route.ts](file:///c:/project_scansip/app/api/reports/route.ts#L15) (`range=invalid-999` คืน `200`, `BEV-10`)
- **Safe Reproduction:** เรียก `validatePrice("0x10")`, `validatePrice("10.995")` และ `GET /api/reports?range=invalid-999` ใน `BEV-10`
- **Confidence:** สูงมาก
- **Smallest Proposed Correction:** ใช้ `parseBaht` ใน `validatePrice` เพื่อบังคับรูปแบบทศนิยมฐานสิบไม่เกิน 2 ตำแหน่ง, แทน `LOOSE_UUID_RE` ด้วย `UUID_RE` ใน validation ใหม่ทั้งหมด (ตรวจความเข้ากันได้กับ ID ทดสอบก่อน), และคืน `400` เมื่อส่ง `range` ที่ไม่รองรับใน `/api/reports`
- **Measurable Retest:** ทดสอบ `"0x10"`, `"10.995"`, `"1e2"`, `"?range=invalid"` ทั้งหมดต้องคืน `400`

#### `BFND-07` (`P2` | Case `BE-C18` | `BE15`) — Contract ตอบกลับไม่ตรงกันและเปิดเผย `ownerId` ใน `createStoreOnboarding`
- **Affected Journey:** เจ้าของร้านสร้างร้านใหม่ผ่านหน้า `/owner/onboarding` (Server Action) เทียบกับ `POST /api/store` (REST)
- **Business Impact:** `createStoreOnboarding` ส่งคืน `store` ที่มี `ownerId` (`auth.users.id`) ทั้งที่ `POST`/`GET`/`PUT /api/store` จงใจตัด `ownerId` ออกผ่าน `ownerStoreView` เพื่อลดการเปิดเผย internal auth UUID ฝั่งเบราว์เซอร์
- **Evidence:** [app/actions/owner-auth.ts](file:///c:/project_scansip/app/actions/owner-auth.ts#L126) vs [app/api/store/route.ts](file:///c:/project_scansip/app/api/store/route.ts#L14-L28); ยืนยันใน `BEV-10` (`actionHasOwnerId: true`, `apiHasOwnerId: false`)
- **Safe Reproduction:** เรียก `createStoreOnboarding` และ `POST /api/store` ใน `tests/helpers.mjs` แล้วตรวจ `"ownerId" in result`
- **Confidence:** สูงมาก
- **Smallest Proposed Correction:** ย้าย `ownerStoreView` ไปไว้ใน `lib/services/store.ts` และให้ทั้ง `createStoreOnboarding` และ `app/api/store/route.ts` ใช้ projection เดียวกัน
- **Measurable Retest:** เพิ่ม assertion `assert.equal("ownerId" in result.store, false)` ใน `tests/store-onboarding.test.mjs`

#### `BFND-08` (`P2` | Case `BE-C19` | `BE17`) — Out-of-Range Pagination Clamping ใน `GET /api/bills` คืนข้อมูลหน้าสุดท้ายซ้ำแทนหน้าว่าง
- **Affected Journey:** หน้าประวัติบิล (`/frontdesk/orders`) หรือ API consumer ที่อ่านประวัติบิลแบบแบ่งหน้า
- **Business Impact:** เมื่อขอ `page > pageCount` (เช่น `page=4` จาก 3 หน้า) ระบบไม่คืน `data: []` แต่ clamp `currentPage = Math.min(page, pageCount)` คืนข้อมูลหน้า 3 ซ้ำทั้งหมด เสี่ยงทำให้ consumer ที่วนอ่านจนเจอหน้าว่างวนลูปไม่จบหรือเก็บข้อมูลซ้ำ
- **Evidence:** [app/api/bills/route.ts](file:///c:/project_scansip/app/api/bills/route.ts#L65-L66); ยืนยันใน `BEV-08` (`requestedPage: 4 -> returnedPage: 3, returnedCount: 10, duplicatedPage3: true`)
- **Safe Reproduction:** สร้าง 50 บิลใน fixture แล้วเรียก `GET /api/bills?view=history&page=4` → ได้ 10 บิลเดียวกับ `page=3`
- **Confidence:** สูงมาก
- **Smallest Proposed Correction:** คง `currentPage = page` และคืน `data: []` เมื่อ `page > pageCount` (พร้อม `page`, `pageCount`, `totalCount`) และปรับ UI ให้ใช้ `pageCount` หรือกลับหน้าสุดท้ายเมื่อจำเป็น (ตรวจ consumer ใน `components/bill-board.tsx` ควบคู่กัน)
- **Measurable Retest:** ทดสอบ `GET /api/bills?view=history&page=4` บนชุดข้อมูล 50 บิลต้องคืน `data: []`, `page: 4`, `pageCount: 3`

#### `BFND-09` (`P2` | Case `BE-C20` | `BE18`) — ไม่มีเอกสารสัญญา API (OpenAPI / Endpoint Reference)
- **Affected Journey:** การพัฒนาฟีเจอร์ใหม่ การเชื่อมต่อ frontend/client ใหม่ และการบำรุงรักษา API 22 routes
- **Business Impact:** นักพัฒนาต้องไล่อ่านซอร์สของทุก route เพื่อทราบ headers (`Authorization: Bearer`, `Origin`), body limits, status codes, pagination และ error codes ทำให้เสี่ยงเกิด contract drift เช่น `BFND-04`, `BFND-06`, `BFND-07`
- **Evidence:** Census `hasOpenApi: false` (`BEV-05`) และตรวจเอกสาร `docs/` ทั้งหมด (`BEV-14`)
- **Safe Reproduction:** ค้นหาไฟล์ OpenAPI/Swagger/API reference ใน repository → ไม่พบ
- **Confidence:** สูงมาก
- **Smallest Proposed Correction:** เพิ่ม `docs/api-reference.md` (หรือ `docs/openapi.yaml`) ครอบคลุม 22 API routes + 2 auth routes (auth scheme, body limits, query/body schema, response envelope, error codes, rate limits) และเชื่อมจาก `README.md`
- **Measurable Retest:** ตรวจเทียบทุก route ใน `app/api/**/route.ts` กับรายการในเอกสารต้องครอบคลุม 100% (22/22 routes)

#### `BFND-10` (`P2` | Case `BE-C21` | `BE19`, `BE24`) — ขาด DB-Level `CHECK` Constraints บนคอลัมน์การเงิน/จำนวน/สถานะ และ `stores.owner_id` Guard
- **Affected Journey:** การรักษาความถูกต้องของข้อมูลระดับฐานข้อมูลเมื่อมีการ migrate, backfill หรือเขียนข้อมูลผ่านสคริปต์/อนาคต
- **Business Impact:** หากมีบั๊กในแอปหรือคำสั่ง SQL ภายนอก ตาราง `menu_items`, `orders`, `order_items` จะยอมรับราคาติดลบ, `quantity <= 0` หรือ `order_items.status` ที่ไม่ถูกต้องได้ และตาราง `stores` ไม่มี constraint ป้องกัน 1 owner ถือหลายร้านระดับ DB
- **Evidence:** [db/schema.ts](file:///c:/project_scansip/db/schema.ts#L42-L202) และ `drizzle/meta/0015_snapshot.json` (`menu_items`, `orders`, `order_items`, `stores` มี `checks: []`, `BEV-07`)
- **Safe Reproduction:** ตรวจ `checkConstraints` ใน `0015_snapshot.json` — พบเฉพาะ `bill_payments`, `service_requests`, `chat_rate_limits`
- **Confidence:** สูงมาก
- **Smallest Proposed Correction:** เพิ่ม additive migration พร้อม `NOT VALID` + `VALIDATE CONSTRAINT` (ลด lock) สำหรับ `menu_items.price >= 0`, `orders.total_amount >= 0`, `order_items.unit_price >= 0`, `order_items.quantity > 0`, `order_items.status IN ('pending','preparing','ready')` และ `UNIQUE INDEX` บน `stores(owner_id)` (หลังตรวจว่าข้อมูลเดิมไม่มี owner ซ้ำ)
- **Measurable Retest:** รัน temp-table SQL probe พิสูจน์ว่า `INSERT` ราคาติดลบหรือ `quantity = 0` ถูก PostgreSQL ปฏิเสธด้วย `23514` (`check_violation`)

#### `BFND-12` (`P2` | Case `BE-C26` | `BE26`) — การจัดการ Serverless DB Pool ใน `db/index.ts` ยังขาด `max_lifetime`, Statement/Idle-Tx Timeout และ `SIGTERM` Drain
- **Affected Journey:** การทำงานระยะยาวบน Vercel Fluid Compute ที่ใช้ pool ร่วมกันหลายคำขอต่อ instance และช่วง scale-down
- **Business Impact:** connection เก่าอาจค้างหลัง Supavisor recycle, คิวรีหรือ transaction ที่ค้างไม่ถูกตัดเวลาอัตโนมัติ (holding locks), และเมื่อ instance ได้รับ `SIGTERM` (500ms window บน Vercel Functions) ไม่มีการปิด pool อย่างเรียบร้อย (`client.end()`)
- **Evidence:** [db/index.ts](file:///c:/project_scansip/db/index.ts#L22-L29) ตั้งเฉพาะ `prepare: false`, `max`, `idle_timeout: 20`, `connect_timeout: 10`; ไม่มี `max_lifetime` และไม่มี `process.once("SIGTERM", ...)` (`BEV-07`, `BEV-15`)
- **Safe Reproduction:** ตรวจสอบซอร์ส `db/index.ts` ทั้ง 37 บรรทัด
- **Confidence:** สูงมาก
- **Smallest Proposed Correction:** เพิ่ม `max_lifetime: 60 * 30` (30 นาที), ลงทะเบียน `process.once("SIGTERM", () => { void client.end({ timeout: 0.4 }); })` (ป้องกันลงทะเบียนซ้ำด้วย global flag), และตั้งค่า `statement_timeout` / `idle_in_transaction_session_timeout` ระดับ role บน Supabase (ตรวจความเข้ากันได้กับ Supavisor transaction mode `:6543`)
- **Measurable Retest:** ตรวจสอบ config options ใน unit test และตรวจ `SHOW statement_timeout` / `SHOW idle_in_transaction_session_timeout` บน staging DB

#### `BFND-13` (`P2` | Case `BE-C28` | `BE28`) — Server Action `checkSlugAvailability` ไม่มี Authentication และไม่มี Rate Limiting
- **Affected Journey:** หน้า `/owner/onboarding` และ `/dashboard/settings` (ตรวจชื่อ URL ร้านว่างหรือไม่)
- **Business Impact:** แม้ผู้ใช้หน้า UI ทั้งสองจะต้องล็อกอินก่อน แต่ Server Action `checkSlugAvailability` เป็น endpoint สาธารณะที่ผู้ไม่ระบุตัวตนสามารถเรียกยิงรัว ๆ เพื่อสแกนรายชื่อร้าน (slug enumeration) หรือสร้างโหลด DB โดยไม่มีโควตาจำกัด
- **Evidence:** [app/actions/owner-auth.ts](file:///c:/project_scansip/app/actions/owner-auth.ts#L86-L105) ไม่เรียก `requireUser()` และไม่เรียก `consumeWriteQuota`; ยืนยันใน `BEV-10` (`fixture("anonymous")` เรียก `checkSlugAvailability("cafe-a")` ได้ `{ available: false, slug: "cafe-a" }`)
- **Safe Reproduction:** เรียก `checkSlugAvailability("cafe-a")` ผ่าน `fixture("anonymous")` → ได้ผลลัพธ์ตรงจากตาราง `stores`
- **Confidence:** สูงมาก
- **Smallest Proposed Correction:** เพิ่ม `await requireUser()` ที่ต้น `checkSlugAvailability` (และพิจารณา rate limit ต่อ `user.id` หากจำเป็น)
- **Measurable Retest:** เพิ่ม test ใน `tests/role-access.test.mjs` หรือ `tests/store-identity.test.mjs` ยืนยันว่า `anonymous` เรียก `checkSlugAvailability` ไม่ได้ (คืน `available: false` โดย `0` DB queries)

#### `BFND-17` (`P2` | Case `BE-C38` | `BE41`) — งาน Cron เก็บกวาด Storage กลืน Error เงียบ, ไม่มี Deadline/Checkpoint และใช้ Legacy Public `crons`
- **Affected Journey:** งานประจำวัน `/api/internal/reconcile-storage` (`0 20 * * *` UTC) ลบไฟล์รูปค้างใน `restaurant-logos` และ `menu-photos`
- **Business Impact:** หาก Supabase Storage คืน error ระหว่าง list โฟลเดอร์ของเจ้าของร้าน โค้ดจะข้ามไปเงียบ ๆ และคืน `200 OK` ทำให้ไม่รู้ว่างานล้มเหลว; เมื่อจำนวนโฟลเดอร์โตขึ้น งานอาจชน `maxDuration = 60` กลางทางโดยไม่มี checkpoint; และ `vercel.json` ยังใช้ legacy `"crons"` ที่เปิด URL สาธารณะพร้อม static `CRON_SECRET` แทน private Vercel Schedules (`BEV-15`)
- **Evidence:** [lib/storage-reconcile.ts](file:///c:/project_scansip/lib/storage-reconcile.ts#L39-L41) (`catch { continue; }`), [app/api/internal/reconcile-storage/route.ts](file:///c:/project_scansip/app/api/internal/reconcile-storage/route.ts#L7), [vercel.json](file:///c:/project_scansip/vercel.json#L3-L8); ยืนยันใน `BEV-12` (Storage 503 → `{ orphanCount: 0, removed: 0 }`)
- **Safe Reproduction:** Mock `storage.list(folder)` คืน error ใน `BEV-12` → `reconcileOrphanedUploads` คืนผลสำเร็จที่ `0` errors/warnings
- **Confidence:** สูงมาก
- **Smallest Proposed Correction:** นับและคืน `skippedFolders` + บันทึก `console.warn` พร้อม `safeErrorMeta` (และคืน HTTP `207`/`500` เมื่อเกิด partial failure), ตรวจ `getDeadline()` จาก `@vercel/functions` เพื่อหยุดอย่างสุภาพก่อนหมด 60s พร้อมรายงาน `incomplete: true`, และวางแผนย้าย `crons` เป็น Vercel `schedules` (private `function` target + `handleSchedule`)
- **Measurable Retest:** ทดสอบจำลอง Storage list error → ต้องรายงาน `skippedFolders: 1` และ log warning; ทดสอบ deadline เหลือน้อย → ต้องหยุดก่อนหมดเวลาและคืน `incomplete: true`

#### `BFND-18` (`P2` | Case `BE-C41` | `BE38`) — In-Memory Test Harness กลบ Race Condition และชุดทดสอบ SQL/PostgreSQL จริงไม่รันใน CI
- **Affected Journey:** การประกันคุณภาพก่อน merge (GitHub Actions CI) สำหรับกฎ concurrency, advisory locks และ SQL constraints
- **Business Impact:** `tests/helpers.mjs` ทำ `transaction()` แบบโคลน state แยกกันแล้ว `Object.assign` ทับกันเมื่อรันขนาน ทำให้ไม่สามารถจับ race condition ได้จริง (พิสูจน์แล้วว่าการยิง `POST /api/orders` พร้อมกัน 2 คำขอด้วย `requestId` เดียวกันคืน ID ต่างกัน 2 ค่า `new-5` และ `new-6` แต่ถูกทับเหลือ 1 แถวโดยไม่ error) ขณะที่สคริปต์ทดสอบ PostgreSQL จริง 5 ไฟล์ต้องรันด้วยมือเท่านั้น
- **Evidence:** [tests/helpers.mjs](file:///c:/project_scansip/tests/helpers.mjs#L48,L75) (`for: () => q`, `transaction` ใช้ `structuredClone` + `Object.assign`); [.github/workflows/ci.yml](file:///c:/project_scansip/.github/workflows/ci.yml#L54-L79) ไม่รัน `*.sql`/`*.integration.mjs`; ยืนยันใน `BEV-11` (`parallelOrderIds: ["new-5", "new-6"]`, `durableOrdersAfterParallel: 1`)
- **Safe Reproduction:** เรียก `Promise.all([route.POST(req), route.POST(req)])` ด้วย `requestId` เดียวกันบน `tests/helpers.mjs` (`BEV-11`)
- **Confidence:** สูงมาก
- **Smallest Proposed Correction:** เพิ่ม mutex/queue จำลองการ serialize `transaction()` ใน `tests/helpers.mjs` (หรือเพิ่ม unique-index enforcement ใน mock) และเพิ่ม CI job ใช้ `services: postgres:16` รัน `drizzle-kit migrate` + `tests/database-hardening.sql` + `tests/staff-invitations.integration.mjs` + `tests/write-rate-limit.sql.mjs` + `tests/customer-qr-smoke.sql`
- **Measurable Retest:** รัน `Promise.all` สองคำขอ `requestId` เดียวกันต้องได้ Order ID เดียวกันทั้ง 2 response และ CI job ใหม่ผ่านบน ephemeral Postgres 16

---

### กลุ่มความรุนแรง `P3` (Minor Polish — 3 รายการ)

#### `BFND-01` (`P3` | Case `BE-C05` | `BE04`) — ไม่มี `engines.node` ใน `package.json` และ `@types/node` (`^20`) ล้าหลัง Node 24
- **Affected Journey:** ความสอดคล้องของ build/runtime ระหว่าง local, CI และ Vercel
- **Business Impact:** หาก Vercel เปลี่ยน default runtime เป็น Node 26 ตามนโยบายแพลตฟอร์ม (`BEV-15`) โดยไม่มี `engines.node`, พฤติกรรม runtime (เช่น built-in `fetch` HTTP/2 default) อาจเปลี่ยนโดยไม่ตั้งใจ และ TypeScript ไม่รู้จัก API ใหม่ของ Node 24
- **Evidence:** [package.json](file:///c:/project_scansip/package.json#L28-L39) (ไม่มี `engines`, `@types/node: "^20"` locked `20.19.43`) vs [.github/workflows/ci.yml](file:///c:/project_scansip/.github/workflows/ci.yml#L35) (`node-version: '24'`, `BEV-06`)
- **Safe Reproduction:** ตรวจสอบ `package.json` และ `ci.yml`
- **Confidence:** สูงมาก
- **Smallest Proposed Correction:** เพิ่ม `"engines": { "node": "24.x" }` และอัปเดต `@types/node` เป็น `^24` ในรอบ maintenance แพ็กเกจ
- **Measurable Retest:** `npm ci`, `tsc --noEmit`, `npm test` และ Vercel deploy logs ยืนยัน Node 24.x

#### `BFND-06` (`P3` | Case `BE-C17` | `BE14`) — HTTP Status Semantics คลาดเคลื่อนเล็กน้อยใน `POST /api/upload` และ `PATCH /api/orders/[id]`
- **Affected Journey:** เจ้าของร้านอัปโหลดรูป (`POST /api/upload`) และพนักงานหน้าร้านอัปเดตการเสิร์ฟ (`PATCH /api/orders/[id]`)
- **Business Impact:** `POST /api/upload` คืน `200` ต่างจาก `201 Created` ของ POST สร้าง resource อื่น ๆ และ `PATCH /api/orders/[id]` คืน `403 Forbidden` (ข้อความห้ามครัว) เมื่อ `cashier` ส่ง `{ delivered: false }` แทนที่จะคืน `400 Bad Request`
- **Evidence:** [app/api/upload/route.ts](file:///c:/project_scansip/app/api/upload/route.ts#L30) (`200`, `BEV-11`); [app/api/orders/[id]/route.ts](file:///c:/project_scansip/app/api/orders/[id]/route.ts#L68-L70) (`403`, `BEV-10`)
- **Safe Reproduction:** ยิง `POST /api/upload` สำเร็จ → `200`; ยิง `PATCH /api/orders/[id]` `{ delivered: false }` ด้วย role `cashier` → `403`
- **Confidence:** สูงมาก
- **Smallest Proposed Correction:** แยกเช็ก `role === "kitchen"` (`403`) ออกจาก `body.delivered !== true` (`400`) ใน `PATCH /api/orders/[id]` และคืน `201` ใน `POST /api/upload` (หลังตรวจว่า UI ใช้ `res.ok` ไม่ได้เช็ก `=== 200`)
- **Measurable Retest:** Unit tests ยืนยัน `{ delivered: false }` จาก `cashier` ได้ `400`, จาก `kitchen` ได้ `403`, และ `POST /api/upload` ได้ `201`

#### `BFND-14` (`P3` | Case `BE-C31` | `BE31`) — ขาดนโยบาย Data Retention / Deletion / Export และ `chat_rate_limits` โตสะสมโดยไม่มี TTL Pruning
- **Affected Journey:** การดูแลข้อมูลระยะยาว (PDPA / การปิดร้าน / การสะสมแถวในตาราง `chat_rate_limits`)
- **Business Impact:** แถวตัวนับใน `chat_rate_limits` (`table:<uuid>`, `write:orders:table:<uuid>:*`, `write:uploads:user:<uuid>:*`) จะไม่ถูกลบเลยแม้โต๊ะ/บัญชีจะเลิกใช้งานแล้ว และไม่มีเอกสารกำหนดระยะเวลาเก็บข้อมูลส่วนบุคคล (อีเมลพนักงาน, `cancelledByLabel`, ประวัติออเดอร์) หรือขั้นตอนลบ/ส่งออกเมื่อเจ้าของร้านขอยุติบริการ
- **Evidence:** [db/schema.ts](file:///c:/project_scansip/db/schema.ts#L121-L126), [lib/write-rate-limit.ts](file:///c:/project_scansip/lib/write-rate-limit.ts#L25-L47), [lib/storage-reconcile.ts](file:///c:/project_scansip/lib/storage-reconcile.ts) (ไม่มี job ล้าง `chat_rate_limits` เก่า); `docs/` ไม่มีนโยบาย retention/deletion (`BEV-07`, `BEV-14`)
- **Safe Reproduction:** ค้นหา `delete(chatRateLimits)` ในซอร์สโค้ดทั้งหมด → `0` รายการ
- **Confidence:** สูงมาก
- **Smallest Proposed Correction:** เพิ่มเอกสารนโยบาย retention/deletion/export (โดยให้ฝ่ายกฎหมาย/เจ้าของผลิตภัณฑ์ยืนยันระยะเวลาเก็บเอกสารทางการเงินตามกฎหมายไทย) และเพิ่มคำสั่งลบแถว `chat_rate_limits` ที่ `last_used_at < now() - interval '30 days'` ในงาน cron ประจำวัน
- **Measurable Retest:** เพิ่ม test ตรวจว่า pruning ลบเฉพาะแถวที่เก่ากว่า 30 วันและไม่กระทบตัวนับหน้าต่างปัจจุบัน

---

## 8. แผนลำดับความสำคัญในการแก้ไข (Prioritized Remediation Roadmap)

| ลำดับ | Finding IDs | ความรุนแรง | ผู้รับผิดชอบ (Role) | เหตุผลด้าน Effort (Effort Rationale) | ความเสี่ยงจากการแก้ (Change Risk) | แผน Rollback |
| :---: | --- | :---: | --- | --- | --- | --- |
| 1 | `BFND-04` | `P1` | Backend Engineer | เล็กมาก (~10 บรรทัด + 2 tests): แยก validator `1..50` สำหรับ `close_session`/`renew_qr` | ต่ำมาก — เปิดทางให้โต๊ะเก่าทำงานต่อโดยคง `sync_tables <= 15` | `git revert` ทันที |
| 2 | `BFND-11` | `P1` | Backend / DB Engineer | เล็ก–กลาง: batch `UPDATE inArray` ใน 2 routes + additive migration `0016` (3 indexes) + `Promise.all`/`Map` | ต่ำ — migration เป็น additive index เท่านั้น (ใช้ `CONCURRENTLY` เมื่อตารางโต) | Revert โค้ดแอป; คง additive indexes ไว้ได้ปลอดภัย |
| 3 | `BFND-16` | `P1` | Backend / SRE Engineer | กลาง: เพิ่ม request ID + structured logger ใน `apiError` + route `GET /api/health` + audit logs | ต่ำ — เพิ่ม metadata ใน log และ route ใหม่ ไม่เปลี่ยน response schema เดิม | `git revert` |
| 4 | `BFND-13`, `BFND-07`, `BFND-03`, `BFND-02` | `P2` | Backend Engineer | เล็ก: เพิ่ม `requireUser()` ใน `checkSlugAvailability`, ใช้ `ownerStoreView` ร่วมกัน, แก้ `23505`/`503`/raw error log, เพิ่ม `lib/env.ts` | ต่ำ — ตรวจ UI callers ทั้งหมดแล้วล้วนอยู่หลัง auth | `git revert` |
| 5 | `BFND-19` (+ ปิด `BE-C30`, `BE-C45`) | `P1` | Tech Lead / Ops | กลาง: จัดทำ DR runbook, ยืนยันการหมุนเวียน secret เก่า, ตั้ง Backup/PITR + ซ้อม restore บน staging | ต่ำมาก (งานเอกสารและปฏิบัติการนอก production path) | ไม่กระทบ runtime; เก็บ staging แยก |
| 6 | `BFND-15` | `P1` | Backend / DB Engineer | กลาง–สูง: ปรับ `stores FOR SHARE` + `tables FOR UPDATE` และย้าย `GET /api/reports` เป็น SQL `GROUP BY` | ปานกลาง — แตะ concurrency lock และ query ทางการเงิน ต้องทดสอบบน PostgreSQL จริงก่อน deploy | Feature-flag หรือ `git revert` พร้อม regression tests เทียบยอดเดิมทุกช่วงเวลา |
| 7 | `BFND-18` | `P2` | Backend / QA Engineer | กลาง: ปรับ `tests/helpers.mjs` serialize tx + เพิ่ม Postgres 16 service container ใน GitHub Actions CI | ต่ำ — กระทบเฉพาะ test/CI ไม่แตะ production code | ปิด CI job ใหม่หาก runner มีปัญหา |
| 8 | `BFND-10`, `BFND-12` | `P2` | DB / Backend Engineer | เล็ก–กลาง: เพิ่ม `CHECK` constraints แบบ `NOT VALID` + `VALIDATE`, ตั้ง `max_lifetime` & `SIGTERM` ใน `db/index.ts` | ต่ำ–ปานกลาง — ต้องตรวจข้อมูลเดิมใน production ก่อน validate constraints | `ALTER TABLE ... DROP CONSTRAINT` หากจำเป็น |
| 9 | `BFND-17`, `BFND-08`, `BFND-05`, `BFND-09` | `P2` | Backend Engineer | กลาง: เพิ่ม `skippedFolders` + `getDeadline()` ใน cron (และย้ายเป็น Vercel `schedules`), แก้ empty-page `GET /api/bills`, เข้มงวด `validatePrice`/`range`, เขียน OpenAPI/API docs | ต่ำ–ปานกลาง (`BFND-08` ต้องอัปเดต UI `bill-board.tsx` ควบคู่กัน; ย้าย `crons -> schedules` ต้องลบ `crons` ใน commit เดียวกัน) | `git revert` (และคงตาราง `crons` เดิมหากย้ายไม่สำเร็จ) |
| 10 | `BFND-01`, `BFND-06`, `BFND-14` | `P3` | Backend Engineer / Legal-PO | เล็ก: เพิ่ม `engines.node`, อัปเดต `@types/node`, ปรับ status `400`/`201`, เอกสาร retention + pruning `chat_rate_limits` | ต่ำมาก | `git revert` |

---

## 9. ความเห็นเชิงออกแบบและข้อเสนอแนะทางเลือก (Design Opinions & Optional Suggestions)

> *หัวข้อนี้แยกออกจากข้อค้นพบที่ยืนยันแล้วและไม่ส่งผลต่อคะแนน `SCORING RULES v3`*

1. **รวม Write Orchestration ของ `POST /api/menu` และ `PUT /api/store` เข้า `lib/services/`:** ปัจจุบันไม่มี dual-entry divergence (จึง `Pass` ใน `BE-C02`), แต่การย้าย create menu และ update store เข้า `lib/services/{menu,store}.ts` จะทำให้ทุก mutation ของ Menu/Store อยู่ใต้ service layer เดียวกันทั้งหมด
2. **เพิ่ม `Cache-Control: public, s-maxage=30, stale-while-revalidate=60` สำหรับ Public Catalog Reads:** ปัจจุบัน `GET /api/menu?store=`, `GET /api/categories?store=` และ `GET /api/store?store=` ได้รับ `private, no-store` จาก `proxy.ts` หากมีลูกค้าสแกนพร้อมกันจำนวนมาก การเปิด short CDN cache (เฉพาะ path สาธารณะที่มี `?store=` และไม่เปิดเผย `promptPayNumber`) จะลดโหลด DB ได้มากโดยไม่เสี่ยงรั่วข้อมูลส่วนตัว
3. **พิจารณา Cursor/Keyset Pagination หรือ SQL Aggregation สำหรับ `GET /api/bills?view=history`:** แทนการดึง 10,000 order metadata rows เข้า JS (`MAX_BILL_INDEX_ORDERS`) เมื่อร้านเปิดเกิน 1 ปี อาจสร้าง materialized/derived bill-round summary table (`table_rounds`) เพื่อรองรับ keyset pagination `(opened_at DESC, id ASC)` แบบ `O(1)` โดยไม่ต้องใช้ Redis หรือแยก microservice
4. **เพิ่ม Custom Metrics ด้วย `metric()` จาก `@vercel/functions`:** บันทึก latency และ outcome ของ `order.create`, `bill.payment`, `ai.chat` และ `cron.reconcile_storage` เพื่อให้เห็นแนวโน้มความช้าและ error rate โดยไม่ต้องเพิ่ม infrastructure ภายนอก
5. **เติม Drizzle `relations()` ให้ `billPayments` และ `serviceRequests`:** เพื่อความสมบูรณ์ของ schema metadata หากในอนาคตต้องการใช้ relational query builder (`db.query.*.findMany({ with: ... })`)
6. **ยังไม่ต้องนำ Redis, Kubernetes หรือ Microservices มาใช้:** ในสเกลร้านอาหาร/คาเฟ่ปัจจุบัน PostgreSQL + Vercel Fluid Compute + การลด lock contention (`FOR SHARE` บน `stores`) และ SQL `GROUP BY` เพียงพอและดูแลง่ายกว่ามาก

---

## 10. ข้อจำกัดและขั้นตอนการตรวจสอบถัดไป (Limitations & Next Verification Steps)

### ข้อจำกัดของการตรวจสอบนี้
- การตรวจสอบรันแบบ offline (`AUDIT ONLY`) จึงไม่มีการเชื่อมต่อ PostgreSQL จริง, Supabase Dashboard, Vercel Runtime Logs/Deployments, Google OAuth หรือ Gemini API จริง
- ผลลัพธ์ของ synthetic fixtures (`BEV-08`–`BEV-13`) พิสูจน์พฤติกรรมของ handler และ business logic ในขอบเขตที่จำลองเท่านั้น ไม่สามารถใช้แทนการทดสอบ MVCC concurrency หรือ latency บนฐานข้อมูลจริงได้

### ขั้นตอนการตรวจสอบถัดไป (Next Verification Steps)
1. **ปิด `BE-C15` และ `BE-C24` บน Staging/Ephemeral PostgreSQL:** รัน `tests/staff-invitations.integration.mjs`, `tests/database-hardening.sql`, `tests/write-rate-limit.sql.mjs`, `tests/customer-qr-smoke.sql`, และ SQL `EXPLAIN (ANALYZE, BUFFERS)` จาก `tests/read-queries.sql.mjs` พร้อมทดสอบ parallel `POST /api/orders` / `POST /api/bills/[id]/payment` บน PostgreSQL จริง
2. **ปิด `BE-C30`:** ยืนยันการหมุนเวียน `SUPABASE_SERVICE_ROLE_KEY` และรหัสผ่าน `DATABASE_URL` ที่เคยอยู่ใน Git history (`13a4c7d`/`c078052`), ตรวจ Supabase Dashboard Auth/Storage settings, และเพิ่ม secret scanning (เช่น gitleaks / GitHub Secret Scanning)
3. **ปิด `BE-C32`, `BE-C39`, `BE-C43`:** ทดสอบโหลดแบบจำกัดใน staging บน Vercel + Supabase เพื่อวัด cold/warm latency, pool utilization และ cron `/api/internal/reconcile-storage?dryRun=true`, พร้อมตรวจ alert/log retention
4. **ปิด `BE-C45`:** ดำเนินการซ้อม restore backup (PostgreSQL + Storage buckets) ลง staging project แยก แล้วบันทึก RPO/RTO จริงใน runbook

---

## 11. การสอบทานความถูกต้องของรายงานและสถานะไฟล์โปรเจกต์ (Reconciliation & Integrity Check)

- **ความสอดคล้องของ ID และตัวเลข:**
  - Unique Case IDs: `BE-C01`–`BE-C48` (**48** รายการ) = `19 Pass + 19 Fail + 7 Blocked + 0 Not tested + 3 N/A`
  - Coverage: `(19 + 19) / (19 + 19 + 7 + 0) = 38 / 45 = 84.4%`
  - Weighted Score v3: Earned `43.75` (`43.8`) / Evaluated Max `85.50` (`85.5`) / Applicable Max `100.0` (Blocked unscored `14.50`; `85.50 + 14.50 = 100.00`)
  - 1-to-1 Fail-to-Finding Mapping: `19 Fail` cases ↔ `19` unique findings (`BFND-01`–`BFND-19`: `0 P0`, `5 P1`, `11 P2`, `3 P3`; Zero duplicate deductions)
  - Topics Coverage: ครบทุกหัวข้อ `BE01`–`BE41` (41/41 topics)
  - Evidence Registry: `BEV-01`–`BEV-15` ถูกอ้างอิงจาก Master Ledger และหัวข้อผู้เชี่ยวชาญครบถ้วน
- **การรักษาสภาพไฟล์โปรเจกต์:** ยืนยันหลังเขียนไฟล์ด้วย `git status --short` และ `git diff --stat` ว่าไม่มีไฟล์เดิมถูกแก้ไขหรือลบ และสร้างเฉพาะไฟล์รายงานใหม่ [BACKEND-AUDIT.md](file:///c:/project_scansip/BACKEND-AUDIT.md) เพียงไฟล์เดียวเท่านั้น
