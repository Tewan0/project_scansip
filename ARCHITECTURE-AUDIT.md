# รายงานตรวจสอบสถาปัตยกรรมระบบ (ARCHITECTURE-AUDIT)

**โครงการ:** `project-scansip` (ScanSip — ระบบสั่งอาหารผ่าน QR ประจำรอบโต๊ะ, จอครัว, จอหน้าร้าน, การรับเงิน และผู้ช่วยเลือกเมนู AI)  
**วันที่ตรวจสอบ:** 29 ธันวาคม 2026 (เวลาไทย UTC+7)  
**Revision ที่ตรวจ:** `e573aa79e0d7002ab3777dcdf8f372bd8fcae2ff` (branch `main`, working tree สะอาดก่อนสร้างรายงานนี้)  
**โหมดการตรวจสอบ:** Audit Only — ไม่แก้ไขซอร์สโค้ด ค่าตั้งค่า dependencies หรือข้อมูลถาวร ไม่ติดตั้งแพ็กเกจ ไม่รัน migration ไม่ติดต่อ live endpoints/DB/API และไม่เปิดอ่านไฟล์ความลับ (`.env.local`)

---

## 1. บทสรุปผู้บริหาร (Executive Summary)

### ข้อสรุปภายใต้ขอบเขตที่ตรวจ (Reviewed Scope Conclusion)
ในขอบเขตซอร์สโค้ดทั้ง 131 ไฟล์ เอกสารโครงการ 26 ไฟล์ SQL migrations 15 ไฟล์ ชุดทดสอบอัตโนมัติ 43 ไฟล์ (459 กรณี) การตรวจ static type/lint และชุดจำลองสถาปัตยกรรมในหน่วยความจำ 5 กรณี พบว่า **โครงสร้างแกนหลักด้านความปลอดภัยของข้อมูลและสถานะข้าม instance ของ ScanSip ออกแบบได้ถูกต้องตามแนวคิด server-mediated stateless web app** — ทุกตารางแอป 10 ตารางเปิด RLS และถอนสิทธิ์เข้าถึงตรงจากเบราว์เซอร์, สถานะ rate limit/idempotency/lock อยู่ที่ PostgreSQL ทั้งหมดโดยไม่มี mutable server memory, ลำดับการล็อกฐานข้อมูลในเส้นทางธุรกิจหลัก (`stores → tables → orders` และ `lockAccount`) สอดคล้องกัน และความล้มเหลวของ Gemini AI ถูกกักขอบเขตไม่ให้กระทบการสั่งอาหารหลัก

อย่างไรก็ตาม พบ **ข้อบกพร่องเชิงสถาปัตยกรรมที่ยืนยันแล้ว 10 รายการ** (`P0: 0`, `P1: 4`, `P2: 6`, `P3: 0`) จาก 13 กรณีที่ล้มเหลว (`Fail`) และมี **3 กรณีที่ถูกบล็อก (`Blocked`)** ได้แก่ การทดสอบ concurrency/connection pool บน PostgreSQL จริง, production build ในสำเนาแยกที่ไม่เขียนทับ `.next/`, และการทดสอบปลายทาง live ของ Vercel/Supabase/Gemini

> [!IMPORTANT]
> ข้อสรุปนี้จำกัดเฉพาะขอบเขตซอร์สโค้ด เอกสาร และผลรันบนตัวจำลองที่ตรวจสอบได้ ณ commit `e573aa7` เท่านั้น **ไม่ออกคำตัดสินปล่อยขึ้นระบบทั้งเว็บไซต์ (no site-wide release verdict)**

### ผลลัพธ์ที่มีผลกระทบสูงสุดที่ยืนยันแล้ว (Highest-Impact Verified Outcomes)
1. **Drizzle Migration Journal และ Snapshot หลุดจากกันสำหรับ Migration `0014` (`AFND-01`, P1):** `drizzle/0014_transfer_ref_and_staff_guards.sql` ถูกเพิ่มด้วยมือโดยไม่อยู่ใน `drizzle/meta/_journal.json` และไม่มี `0014_snapshot.json` ขณะที่ `db/schema.ts`, `GET /api/bills` และ `POST /api/bills/[id]/payment` อ้างคอลัมน์ `transfer_ref` ทันที หาก deploy โดยใช้ Drizzle migrator หรือยังไม่ได้รัน SQL `0014` ด้วยมือ ระบบบิลและการรับเงินจะคืน HTTP `500` ทั้งหมด (`ARC-C07`, `REPRO_D_MIGRATION_0014`)
2. **ความเป็นเจ้าของกฎธุรกิจแตกกระจายและ Dual Entry Points ให้ผลไม่สอดคล้องกันพร้อม Reverse Edge `app/api → app/actions` (`AFND-02`, P1):** การแก้ไขเมนูมี 2 ทางเข้า (`updateMenuItem` vs `PATCH /api/menu/[id]`) ที่ผลลัพธ์ต่างกันทั้งการคืน `category` การลบรูปเดิมใน Storage และการ `revalidatePath` และการสร้างร้านมี 2 ทางเข้า (`createStoreOnboarding` vs `POST /api/store`) ที่สถานะตอบกลับเมื่อมีร้านอยู่แล้วขัดแย้งกัน (`success: false` vs HTTP `200 success: true`), กลืน HTTP `409`/DB error เป็น `400`, และเรียก `supabase.auth.getUser()` ซ้ำ 2 ครั้งต่อคำขอ (`ARC-C01`, `ARC-C02`, `ARC-C05`, `ARC-C06`)
3. **ระบบเก็บกวาดไฟล์อัปโหลดค้าง (`lib/storage-reconcile.ts`) ไม่ได้ผูกกับ Cron/Job ใดเลยและไม่มี Pagination (`AFND-03`, P1):** `reconcileOrphanedUploads()` มีผู้เรียกใช้ในซอร์ส production เท่ากับ **0 จุด** (ไม่มี `vercel.json` cron หรือ API/CLI trigger) ทำให้ไฟล์ที่ค้างจากการอัปโหลดแล้วไม่บันทึกหรือ instance crash ระหว่าง Upload→DB สะสมใน Supabase Storage ถาวร และโค้ดเองจำกัด `limit: 1000` โดยไม่แบ่งหน้า (`ARC-C10`)
4. **การตรวจ Auth/Session ซ้ำซ้อนหลายชั้นบนเส้นทาง Polling หลัก (`proxy.ts` → Route/Layout → `DashboardShell`) และ Proxy Fail-Open เมื่อขาด Env (`AFND-04`, P1):** `utils/supabase/middleware.ts` เรียก `supabase.auth.getUser()` บนทุก `/api/*` (ข้ามเฉพาะ `/api/customer/chat`) ส่งผลให้ iPad หน้าร้าน 1 เครื่องที่ poll 3 endpoint (5/8/10 วินาที) ยิง `getUser()` ซ้ำราว ~51 ครั้ง/นาที, `DashboardLayout` ทิ้งค่า `store`/`user` ให้ `DashboardShell` ไปเรียก `supabase.auth.getUser()` + `GET /api/store` ซ้ำอีก 2 รอบ, และเมื่อไม่มี `NEXT_PUBLIC_SUPABASE_URL` ตัว proxy จะปล่อยผ่าน HTTP `200` (`ARC-C12`)

### การดำเนินการแรกที่แนะนำ (First Action)
1. **ซิงก์ `drizzle/0014_transfer_ref_and_staff_guards.sql` เข้า `drizzle/meta/_journal.json` + snapshot และเพิ่ม `db:migrate` / CI check ตรวจ journal drift (`AFND-01`)** พร้อมตรวจยืนยันสถานะคอลัมน์ `transfer_ref` และ unique indexes บนฐานข้อมูลเป้าหมายก่อน deploy ทุกครั้ง
2. **จัดตั้ง Domain Service Layer ขนาดเล็กใน `lib/services/` สำหรับ Menu และ Store (`AFND-02`)** เพื่อยุบจุดซ้ำซ้อนและตัด reverse import `app/api → app/actions`, **ส่ง props `store`/`user` จาก `DashboardLayout` ลง `DashboardShell` และจำกัดขอบเขต auth ใน `proxy.ts` (`AFND-04`)**, และ **เชื่อม `reconcileOrphanedUploads` เข้ากับ scheduled job ที่ปลอดภัยพร้อม pagination (`AFND-03`)**

### สรุปจำนวนกรณีตรวจและความครอบคลุม (Status Counts & Execution Coverage)

| สถานะ (Status) | จำนวน (Count) | รายการ Case ID |
| --- | ---: | --- |
| **Pass** | 4 | `ARC-C04`, `ARC-C08`, `ARC-C11`, `ARC-C13` |
| **Fail** | 13 | `ARC-C01`, `ARC-C02`, `ARC-C03`, `ARC-C05`, `ARC-C06`, `ARC-C07`, `ARC-C09`, `ARC-C10`, `ARC-C12`, `ARC-C14`, `ARC-C15`, `ARC-C16`, `ARC-C17` |
| **Blocked** | 3 | `ARC-C18`, `ARC-C19`, `ARC-C20` |
| **Not tested** | 0 | — |
| **N/A** | 0 | — |
| **รวม (Unique Cases)** | **20** | `ARC-C01` ถึง `ARC-C20` (นับแต่ละ Case ID เพียง 1 ครั้ง) |

- **Execution coverage** = `(Pass + Fail) / (Pass + Fail + Blocked + Not tested)` = `(4 + 13) / (4 + 13 + 3 + 0)` = `17 / 20` = **`85.0%`**
- **สิ่งที่การสุ่มตรวจและขอบเขตนี้ยังไม่ทราบ (What the sample leaves unknown):**
  1. พฤติกรรมจริงของ PostgreSQL MVCC, `pg_advisory_xact_lock`, `FOR UPDATE`/`FOR SHARE` และ Supavisor transaction pooler (`:6543`) ภายใต้โหลดหลาย instance พร้อมกัน รวมถึงสถานะจริงว่า migration `0014` ถูก apply บน Supabase production แล้วหรือไม่ (`ARC-C18`)
  2. ขนาด bundle จริงและการแยก runtime chunk ระหว่าง `proxy.ts` กับ Route Handlers รวมถึง transport `serverActions.bodySizeLimit` หลัง `next build` จริง (`ARC-C19`)
  3. ค่าตั้งค่าจริงบน Vercel (region, maxDuration, serverless concurrency, environment variables), Supabase Dashboard (Storage bucket limits/policies, connection limits) และ latency/503 rate จริงของ Gemini API (`ARC-C20`)

---

## 2. ขอบเขต สภาพแวดล้อม ข้อกำหนด และหลักฐานเอกสาร (Scope & Documentary Audit)

### 2.1 Revision, Local Changes, สภาพแวดล้อม และ Stack
| รายการ | รายละเอียดที่ตรวจสอบได้ |
| --- | --- |
| **Git Revision & Branch** | `e573aa79e0d7002ab3777dcdf8f372bd8fcae2ff` (`main`) |
| **Local Changes ก่อนเริ่มตรวจ** | ไม่มีไฟล์ tracked ที่ถูกแก้ไข (`git status --short` ว่างเปล่า); พบไฟล์/โฟลเดอร์ที่ถูก gitignore ในเครื่อง (`.env.local` ไม่ได้เปิดอ่าน, `.next/`, `build/verification-1792936165148/`, `scratch/`, `.superpowers/`, `next-env.d.ts`, `tsconfig.tsbuildinfo`, `node_modules/`) ทั้งหมดถูกรักษาไว้โดยไม่แตะต้อง |
| **Environment** | Windows (PowerShell 5.1), Node.js `v24.12.0`, npm `11.12.1`, รันใน offline sandbox ไม่มีสิทธิ์ออกเครือข่าย |
| **Tech Stack** | Next.js `16.4.6` (App Router, `proxy.ts`, Server Actions), React `19.2.8`, TypeScript `5`, Tailwind CSS `4`, `@base-ui/react` `1.9.0` + `shadcn` `4.22.1` + `cn` `0.5.0`, Drizzle ORM `0.45.2` + `postgres` `3.4.9`, `@supabase/ssr` `0.12.5` + `@supabase/supabase-js` `2.115.0`, `sharp` `0.35.5`, `qrcode.react` `4.2.0`, Google Gemini `generateContent` REST API |
| **กลุ่มผู้ใช้เป้าหมาย (Intended Users)** | 1) เจ้าของร้าน (`owner`) จัดการร้าน เมนู พนักงาน โต๊ะ รายงาน และช่วยงานหน้าร้าน/ครัว; 2) พนักงานหน้าร้าน (`cashier`) เปิด/ปิดโต๊ะ แสดง QR เสิร์ฟ รับเงิน ยกเลิกออเดอร์ รับคำขอบริการ; 3) พนักงานครัว (`kitchen`) อัปเดตสถานะอาหารรายเมนู/ทั้งใบ; 4) ลูกค้าที่โต๊ะ (unauthenticated พร้อม QR token) ดูเมนู สั่งอาหาร ติดตามออเดอร์ เรียกพนักงาน ถาม AI |
| **ผลลัพธ์วิกฤต (Critical Outcomes)** | แยกข้อมูลข้ามร้านและข้ามรอบโต๊ะเด็ดขาด; ยอดบิล/การรับเงิน/การปิดโต๊ะไม่คลาดเคลื่อนแม้มีการส่งซ้ำหรือหลายคำขอพร้อมกัน; ความล้มเหลวของ AI หรือ Storage ไม่ทำให้การสั่งอาหาร/รับเงินหลักล่ม; การขยายหลาย instance และการอัปเดต schema ไม่ทำให้บริการหยุดชะงัก |

### 2.2 การตรวจสอบหลักฐานเอกสาร (Documentary Evidence Check)
> หลักการ: การทำงานของโค้ดเพียงอย่างเดียวไม่สามารถพิสูจน์เจตนาของระบบได้ จึงตรวจสอบเอกสารโครงการทั้งหมดเพื่อเทียบขอบเขต วันที่/รุ่นที่มีผล กลุ่มผู้อ่าน และความสอดคล้องกับซอร์ส ณ `e573aa7`

| เอกสาร | ขอบเขต (Scope) | วันที่ / รุ่นที่มีผล | กลุ่มผู้อ่าน (Audience) | สถานะเทียบกับโค้ด `e573aa7` |
| --- | --- | --- | --- | --- |
| [README.md](file:///c:/project_scansip/README.md) | ภาพรวมระบบ, tech stack, ผังสถาปัตยกรรม, onboarding scripts, env vars | Commit `c4b9ca3` (9 ธ.ค. 2026) | นักพัฒนาใหม่ / ผู้ประเมิน | **คลาดเคลื่อน 4 จุด:** ระบุ 14 migrations (จริงมี 15 SQL / 14 journaled), 435 tests (จริง 459), แนะนำ `db:push` ไม่มี `db:migrate`, ผังแสดง Owner→Server Actions→API |
| [AGENTS.md](file:///c:/project_scansip/AGENTS.md) / [CLAUDE.md](file:///c:/project_scansip/CLAUDE.md) | กฎ Next.js 16 (ให้อ่าน `node_modules/next/dist/docs/` ก่อนแก้โค้ด) | อัตโนมัติจาก `next dev` | Coding agents / นักพัฒนา | สอดคล้องกับ Next.js `16.4.6`; ใช้ตรวจยืนยันข้อกำหนด `proxy.md` |
| [docs/roles-and-kitchen.md](file:///c:/project_scansip/docs/roles-and-kitchen.md) | RBAC 3 บทบาท, คำเชิญ, ผังโต๊ะ, ครัว, RLS `0001`–`0003` | 20 & 23 ต.ค. 2026 | เจ้าของร้าน / ทีมพัฒนา | สอดคล้องกับ RBAC/API; ระบุชัดว่ายังใช้ polling ยังไม่เชื่อม Supabase Realtime |
| [docs/demo-features.md](file:///c:/project_scansip/docs/demo-features.md) | เสิร์ฟ รับเงิน สตางค์ และ AI ฝั่งลูกค้า | อัปเดต 21 & 23 ต.ค. 2026 + แก้ใน `e6f2e3e` | ผู้สาธิต / ทีมพัฒนา | สอดคล้องกับ `lib/customer-ai.ts` หลังแก้ใน `e6f2e3e` (timeout 55s, fallback 1 ครั้ง, budget retry 1 ครั้ง) |
| [docs/customer-cart.md](file:///c:/project_scansip/docs/customer-cart.md) | ตะกร้าลูกค้า, idempotency, ประวัติ, บิล, คำขอ | 20–24 ต.ค. 2026 | ทีมพัฒนา / ผู้ทดสอบ | สอดคล้องส่วนใหญ่ แต่ระบุว่าอ่านสรุปออเดอร์ครบก่อนแบ่งหน้า ขณะที่ `/api/bills` ใช้ safety cap `10,000` ออเดอร์ |
| [docs/customer-qr-expiry.md](file:///c:/project_scansip/docs/customer-qr-expiry.md) | กติกา QR 24 ชม., นำปุ่ม `renew_qr` ออกจาก UI | 24 ต.ค. 2026 | ทีมพัฒนา / ปฏิบัติการ | สอดคล้องกับ `lib/customer-qr.ts` และ `app/api/tables/route.ts` |
| [docs/write-abuse-protection.md](file:///c:/project_scansip/docs/write-abuse-protection.md) | โควตาออเดอร์/อัปโหลด, body caps, bucket limits | 24 & 26 ต.ค. 2026 | ทีมพัฒนา / ความปลอดภัย | สอดคล้องกับ `lib/write-rate-limit.ts`, `lib/request-body.ts`, `lib/upload-policy.ts`; อัปเดต `e6f2e3e` เพิ่มโควตา staff/category/invitation ซึ่งยังไม่ได้เพิ่มในเอกสาร |
| [docs/security-maintenance.md](file:///c:/project_scansip/docs/security-maintenance.md) | แพ็กเกจ, `0012`–`0013`, Supabase Advisors | 25 ต.ค. 2026 (`f6993ee`) | ทีมพัฒนา / ความปลอดภัย | สอดคล้องกับ `0012`–`0013`; ยังไม่ครอบคลุม `0014` และ CodeQL workflow ที่เพิ่มใน `e6f2e3e` |
| [docs/chatbot-troubleshooting.md](file:///c:/project_scansip/docs/chatbot-troubleshooting.md) | ปัญหาแชทบน Vercel, fallback, structured logging | 27 ต.ค. & 2 ธ.ค. 2026 + `e6f2e3e` | ทีมพัฒนา / Ops | สอดคล้องกับ `app/api/customer/chat/route.ts` และ `lib/customer-ai.ts` |
| [docs/superpowers/specs/2026-11-22-operations-screens-design.md](file:///c:/project_scansip/docs/superpowers/specs/2026-11-22-operations-screens-design.md) | สเปกหน้า `/frontdesk` และ `/kitchen` | 22 พ.ย. 2026 + `e6f2e3e` | ทีมพัฒนา / ออกแบบ | สอดคล้องกับ `FrontdeskBoard`/`OrderBoard`; ข้อ non-goal เรื่องไม่รวม `/owner/dashboard` ถูกแทนที่แล้วโดย commit `f0162c6` |
| [AI-CODE-AUDIT.md](file:///c:/project_scansip/AI-CODE-AUDIT.md), [BUSINESS-LOGIC-AUDIT.md](file:///c:/project_scansip/BUSINESS-LOGIC-AUDIT.md), [SECURITY-CODE-AUDIT.md](file:///c:/project_scansip/SECURITY-CODE-AUDIT.md) | รายงาน audit 3 ด้านก่อน commit `e6f2e3e` | 29 ธ.ค. 2026 (`2ca58a0` + working tree) | ทีมพัฒนา / ผู้ตรวจสอบ | เป็นหลักฐานประวัติการแก้ปัญหาใน `e6f2e3e` (ไม่ใช่สถานะปัจจุบันของ `e573aa7` ทั้งหมด); ใช้ตรวจสอบย้อนหลังและเทียบ regression |

### 2.3 ข้อขัดแย้ง สมมติฐาน กฎการสุ่ม และข้อยกเว้น
- **Conflicts:**
  1. `README.md` แสดงผังว่า Owner Dashboard เรียก Server Actions แล้วค่อยไป API แต่โค้ดจริงกลับด้านกัน (`app/api/menu/[id]/route.ts` และ `app/api/store/route.ts` import `app/actions/*`) และหน้า Dashboard ส่วนใหญ่เรียก REST API ตรง
  2. `drizzle/0014_transfer_ref_and_staff_guards.sql` ระบุคอมเมนต์ให้ apply บน Supabase ก่อน deploy แต่ `drizzle/meta/_journal.json` ไม่ได้ลงทะเบียนไฟล์นี้ และ `package.json` ไม่มีสคริปต์ `db:migrate`
  3. `node_modules/next/dist/docs/01-app/03-api-reference/03-file-conventions/proxy.md` ระบุว่า `proxy.ts` ควรทำงานแยกจาก render code และไม่พึ่ง shared globals แต่ `proxy.ts` import `utils/supabase/middleware.ts` → `lib/auth.ts` → `db/index.ts` (เปิด connection pool แยกและยิง `getUser()` ทุก `/api/*` ยกเว้นแชท)
- **Assumptions:** ให้ลำดับความสำคัญความเสี่ยงตามผลกระทบทางธุรกิจและการดำเนินงาน (ระบบบิลล่ม/ไฟล์ค้าง/สิทธิ์และ auth bottleneck > ความสะอาดของโครงสร้างและ portability); ยึดเอกสารที่มีวันที่ใหม่กว่าประกอบโค้ดและเทสต์ แต่ระบุข้อขัดแย้งทุกจุดเพื่อรอการตัดสินใจของเจ้าของโครงการ
- **Sampling Rule:** ตรวจสอบซอร์สโค้ด **100%** ของทั้ง 131 ไฟล์ (`app/`, `components/`, `hooks/`, `lib/`, `utils/`, `db/`, `proxy.ts`, `next.config.ts`, `drizzle.config.ts`), migration SQL ทั้ง 15 ไฟล์ + Drizzle metadata, รัน `tsc`, `eslint`, `npm test` (43 ไฟล์ / 459 กรณี) และรันชุดจำลองสถาปัตยกรรม 5 กรณีแบบ in-memory
- **Exclusions & Unscoped Work:** ไม่เชื่อมต่อ PostgreSQL/Supabase จริง, ไม่รัน `tests/*.sql*` หรือ `tests/staff-invitations.integration.mjs`, ไม่รัน `next build` ทับ `.next/` ใน workspace, ไม่เรียก Gemini API หรือตรวจ Vercel Dashboard/Logs จริง และไม่ทำ penetration testing

---

## 3. บัญชีหลักฐานกลาง (Master Evidence Ledger)

> ตารางหลักฐานกลางหนึ่งเดียว (Single Evidence Ledger) ที่ทุกหัวข้อผู้เชี่ยวชาญ (`ARC01`–`ARC09`) อ้างอิงกลับ

| Case ID | Topic IDs | Requirement | Method and fixture | Expected | Actual | Status and reason | Evidence IDs |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `ARC-C01` | ARC01 | ผังสถาปัตยกรรมและขอบเขตผู้ถือครองข้อมูลในเอกสารต้องตรงกับ interaction จริงในซอร์ส | Static import/fetch scan ครบ 131 ไฟล์ เทียบกับ `README.md` | ทิศทางการเรียกจาก UI/Owner และ data owner ตรงกับ `README.md` | แกน server-mediated DB ตรงตามเอกสาร แต่ `README.md` แสดง Owner→Server Actions→API ขัดกับโค้ดจริงที่ Owner เรียกทั้ง REST/Actions, `app/api` เรียก `app/actions` ย้อนทาง และ 2 ไฟล์ client (`dashboard-shell.tsx`, `owner/onboarding/page.tsx`) เรียก Supabase Auth ตรง | **Fail** — ขัดแย้งโดยตรงระหว่างเอกสารระบบกับเส้นทางเรียกจริง (`AFND-02`, `AFND-07`) | `AEV-01`, `AEV-02`, `AEV-08` |
| `ARC-C02` | ARC02 | กราฟโมดูลต้องไม่มี circular import และรักษาลำดับชั้นแบบทิศทางเดียว | Static AST/import graph analyzer ครบ 131 ไฟล์ | 0 cycles, ไม่มี reverse layer edge จาก API ไป Actions หรือ coupling สองทาง | พบ **1 import cycle** (`EditMenuItemModal.tsx:24` ↔ `app/dashboard/menu/page.tsx:20`), **2 reverse edges** (`app/api` → `app/actions`), **2 upward edges** (`components` → `app/fonts/serif-thai.ts`), และ mutual coupling `lib/` ↔ `utils/` (5 + 4 edges) | **Fail** — ยืนยัน cycle และ layer inversion ด้วย import path จริง (`AFND-02`, `AFND-05`) | `AEV-02`, `AEV-03` |
| `ARC-C03` | ARC02, ARC05 | โมดูลที่เข้าถึง DB หรือ admin credentials ต้องมี `import "server-only"` และห้าม `"use client"` import โมดูลฝั่ง server (Boundary) | Static directive/import scan (`"use client"`, `"use server"`, `"server-only"`) + `tsc`/`eslint` | ไม่มี client import server และทุก DB/admin primitive มี `import "server-only"` | ไม่มี `"use client"` import DB/admin (`TSC_EXIT=0`, `LINT_EXIT=0`) แต่ `db/index.ts`, `utils/store.ts`, `utils/supabase/admin.ts`, `utils/supabase/server.ts`, `utils/supabase/middleware.ts` **ไม่มี `import "server-only"`** | **Fail** — ขาด compile-time guard บน 5 โมดูลฐานราก (`AFND-05`) | `AEV-02`, `AEV-11` |
| `ARC-C04` | ARC03 | เส้นทางเขียนข้อมูลวิกฤตต้องล็อกตามลำดับคงที่ (`stores → tables → orders` / `lockAccount`) และไม่เรียก external HTTP ใน DB transaction | Source audit ทุก route/action ที่ใช้ `db.transaction` + `npm test` (43 ไฟล์) | ลำดับ lock สอดคล้องกันทุกจุดและ external Gemini/Storage อยู่นอก transaction | เส้นทางหลัก (`orders`, `tables`, `bills/payment`, `customer/chat`, `customer/requests`, `owner-auth`, `staff-invitations`) ล็อกตามลำดับคงที่และแยก external HTTP ออกนอก transaction; `npm test` ผ่าน `459/459` (`TEST_EXIT=0`) | **Pass** — ยืนยันจากซอร์สและ simulated boundary (ไม่ครอบคลุม live Postgres contention ดู `ARC-C18`) | `AEV-04`, `AEV-11` |
| `ARC-C05` | ARC03 | ทางเข้าแก้ไขเมนูทั้ง 2 ช่องทาง (`updateMenuItem` vs `PATCH /api/menu/[id]`) ต้องให้ผลลัพธ์และ side effects สอดคล้องกัน (Boundary) | Isolated in-memory repro `REPRO_A_MENU_EDIT` บน handler/action จริงพร้อม mock DB & Storage | ทั้ง 2 ช่องทางคืนโครงสร้างเมนูพร้อม `category`, ลบรูปเดิมใน Storage เมื่อเปลี่ยน/ลบ และ invalidate cache | `updateMenuItem` คืน `category` และลบ `owner/old.png` (`["owner/old.png"]`) + `revalidatePath`; `PATCH /api/menu/[id]` ไม่คืน `category` (`false`), ไม่ลบรูปเดิม (`[]`), และไม่ `revalidatePath` (exit 0) | **Fail** — ยืนยันผลลัพธ์และ Storage cleanup ขัดแย้งกันระหว่าง 2 entry points (`AFND-02`) | `AEV-04`, `AEV-12` |
| `ARC-C06` | ARC03 | ทางเข้าสร้างร้านทั้ง 2 ช่องทาง (`createStoreOnboarding` vs `POST /api/store`) ต้องให้สถานะและความหมายสอดคล้องกันโดยไม่เรียก Auth ซ้ำ (Boundary) | Isolated in-memory repro `REPRO_B_STORE_CREATE` บน route/action จริงพร้อมนับ `getUser()` | พฤติกรรมเมื่อมีร้านแล้วและรหัสสถานะ conflict ตรงกัน; เรียก `getUser()` ครั้งเดียว | เมื่อมีร้านอยู่แล้ว action คืน `{ success: false }` แต่ API คืน HTTP `200 { success: true }`; slug conflict ถูกกลืนเป็น HTTP `400`; `POST /api/store` เรียก `getUser()` **2 ครั้ง** ในคำขอเดียว (exit 0) | **Fail** — ยืนยันความไม่สอดคล้องของสัญญา, status loss และ double auth (`AFND-02`) | `AEV-04`, `AEV-13` |
| `ARC-C07` | ARC04, ARC06 | Drizzle `_journal.json`, snapshots, `db/schema.ts` และ migration `0014` ต้องซิงก์กันและรองรับการ deploy อย่างปลอดภัย (Boundary) | ตรวจ `drizzle/` metadata + `REPRO_D_MIGRATION_0014` จำลอง Postgres `42703` เมื่อยังไม่มีคอลัมน์ `transfer_ref` | ทุก SQL migration ลงทะเบียนใน `_journal.json` พร้อม snapshot; ไม่เกิด outage หาก deploy ผ่าน migrator | พบ 15 SQL files แต่ `_journal.json` และ snapshots มีเพียง 14 รายการ (`0000`–`0013`) ขาด `0014_transfer_ref_and_staff_guards.sql`; เมื่อ DB ไม่มี `transfer_ref` เส้นทาง `GET /api/bills` ตอบ HTTP `500` (exit 0) | **Fail** — ยืนยัน journal desync และ rollout outage risk (`AFND-01`) | `AEV-05`, `AEV-15` |
| `ARC-C08` | ARC04 | การจำลองผลกระทบจากการเปลี่ยนแปลงตัวแทนในประวัติ (`e6f2e3e` ฟีเจอร์ `transferRef`) ต้องตามรอยได้ครบทุกชั้น | `git show --stat e6f2e3e` + อ่านโค้ดทั้ง 10 ไฟล์ที่เกี่ยวข้อง + `npm test` | ระบุขอบเขต schema, API, client hook, UI และ regression tests ได้ครบถ้วน | ตามรอยได้ครบทั้ง 10 ไฟล์ (+554/-59 บรรทัด) และชุดทดสอบ `tests/business-logic-fixes.test.mjs` ผ่านครบใน `npm test` (`TEST_EXIT=0`) | **Pass** — ตามรอยการเปลี่ยนแปลงจริงครบทุกชั้น (ปัญหา journal แยกบันทึกที่ `ARC-C07`) | `AEV-05`, `AEV-11` |
| `ARC-C09` | ARC05 | สัญญาข้อมูล JSON ของ API ต้องแยกจาก presentation layer และควบคุมขนาด/origin อย่างสม่ำเสมอ | Source audit ทุก API route + `lib/request-body.ts`, `lib/report-export.ts` | API ส่ง domain primitives ไม่มี CSS class หรือสตริงที่ client ต้อง regex แกะกลับ | `request-body`/`request-origin` คุมได้ดี แต่ `GET /api/dashboard/stats` ส่ง Tailwind class (`statusClass`) และเวลาสัมพัทธ์ภาษาไทย ส่วน `GET /api/reports` ส่งสตริง `฿` + `heightPct` จน `report-export.ts:20` ต้อง strip `฿,` กลับเป็นตัวเลข | **Fail** — presentation coupling รั่วใน JSON API contract (`AFND-06`) | `AEV-06` |
| `ARC-C10` | ARC05 | กลไกเก็บกวาดไฟล์ค้าง (background reconciliation) ต้องเชื่อมกับ trigger/schedule จริงและรองรับข้อมูลโต (Recovery) | Non-test caller scan ทั่ว repo + อ่าน `lib/storage-reconcile.ts` | มี cron/schedule/endpoint ที่ปลอดภัยเรียก `reconcileOrphanedUploads` พร้อม pagination | พบ **0 non-test callers**, ไม่มี `vercel.json` หรือ cron ใดเรียกใช้; `storage.list(..., { limit: 1000 })` ไม่มี pagination, `menuItems` scan ทั้งตาราง และ `storage.remove(orphans)` ไม่แบ่ง chunk | **Fail** — background cleanup ถูกเขียนแต่ไม่เคยถูกเชื่อมให้ทำงานจริง (`AFND-03`) | `AEV-07`, `AEV-08` |
| `ARC-C11` | ARC05 | เมื่อผู้ให้บริการ Gemini AI ไม่พร้อมหรือไม่มี API key การสั่งอาหารหลักต้องทำงานได้ตามปกติ (Recovery) | Isolated in-memory repro `REPRO_E_AI_ISOLATION` + `tests/customer-ai.test.mjs` | `/api/customer/chat` ตอบ `503` พร้อม `X-Chat-Request-Id` โดยไม่กระทบ `POST /api/orders` (`201`) | `REPRO_E_AI_ISOLATION` (exit 0): `chatStatus=503`, `chatHasRequestId=true`, `orderStatus=201`; ชุดทดสอบ AI ใน `npm test` ผ่านครบ (`TEST_EXIT=0`) | **Pass** — พิสูจน์การกักขอบเขตความล้มเหลวของ AI บน simulated boundary | `AEV-11`, `AEV-16` |
| `ARC-C12` | ARC05, ARC06 | `proxy.ts` และ layout/shell ต้องไม่ทำ auth/DB lookup ซ้ำซ้อนบนเส้นทาง polling และต้อง fail-closed เมื่อขาด env หรือ DB ล่ม (Boundary + Recovery) | Isolated in-memory repro `REPRO_C_PROXY` บน `utils/supabase/middleware.ts` + อ่าน `DashboardLayout`/`DashboardShell` | ไม่ยิง `getUser()` ซ้ำบนทุก API poll; fail-closed เมื่อขาด env หรือ DB ล่ม; Layout ส่ง props แทนการ fetch ซ้ำ | `REPRO_C_PROXY` (exit 0): DB ล่มคืน `503` (ดี) แต่ขาด `NEXT_PUBLIC_SUPABASE_URL` คืน `200` (fail-open); `proxy.ts` ยิง `getUser()` บน `/api/bills` และ `/api/customer/session` (ข้ามเฉพาะ `/api/customer/chat`); `DashboardLayout` ทิ้ง `store`/`user` ให้ `DashboardShell` ยิง `getUser()` + `GET /api/store` ซ้ำ | **Fail** — ยืนยัน auth fan-out ซ้ำซ้อนบน hot path และ fail-open เมื่อขาด env (`AFND-04`) | `AEV-06`, `AEV-08`, `AEV-14` |
| `ARC-C13` | ARC06 | กระบวนการฝั่งเซิร์ฟเวอร์ต้องเป็น stateless ไม่มี mutable in-memory state ที่เสียหายเมื่อ restart หรือมีหลาย instance | Static scan `let`/`globalThis`/`Map`/`Set`/`setInterval` ทั่ว server files + `npm test` | สถานะ session, rate limit, lock และ idempotency ทั้งหมดอยู่ใน PostgreSQL | ไม่พบ mutable request/quota state ในหน่วยความจำเซิร์ฟเวอร์ (มีเฉพาะค่าคงที่และ DB pool ใน `db/index.ts`); โควตาอยู่ใน `chat_rate_limits` พร้อม advisory lock (`TEST_EXIT=0`) | **Pass** — ยืนยัน statelessness ระดับโค้ดและ simulated boundary | `AEV-09`, `AEV-11` |
| `ARC-C14` | ARC06 | การตั้งค่า DB connection pool และ database indexes ต้องรองรับ multi-instance serverless และความถี่ polling (Boundary) | Source audit `db/index.ts`, `db/schema.ts`, `proxy.ts`, `app/api/orders/[id]/route.ts`, `proxy.md` | Pool size เหมาะกับ serverless pooler และ query ที่รันบ่อย/ข้ามร้านมี index รองรับ | `db/index.ts:17` ตั้ง `max: 10` ต่อ production bundle และ `proxy.ts` โหลด pool แยกตามคำเตือน `proxy.md:19-20`; `GET /api/orders/[id]?token=...` scan ตาราง `tables` ด้วย `current_qr_token`/`current_session_token` โดยไม่มี index; `orders` ขาด composite index `(store_id, created_at)`, `(store_id, status)`, `(store_id, session_token)` | **Fail** — พบความเสี่ยง pool exhaustion และ missing hot-path indexes (`AFND-08`) | `AEV-05`, `AEV-09`, `AEV-10` |
| `ARC-C15` | ARC07 | โครงสร้างโค้ดต้องคุม DRY, SOLID, KISS และไม่สะสม dead production UI/actions ที่เพิ่มภาระบำรุงรักษา | Static duplication scan + LOC analysis + non-test caller scan ทั่ว 131 ไฟล์ | ไม่มีการทำซ้ำกฎเงิน/เวลา/polling กระจายหลายจุด, ไม่มีหน้า monolith เกินคุม และไม่มี dead UI path | พบซ้ำ: แปลงสตางค์ 9 ไฟล์, UTC+7 4 ไฟล์, polling guard 5 ไฟล์, `PRIVATE_HEADERS` 27 ไฟล์, slug regex 3 ไฟล์, UUID regex 7 ไฟล์; 5 หน้า Client ยาว 497–912 LOC; dead UI/actions: `ServiceRequestBoard`, `BillBoard` โหมด `live`, `OrderBoard` โหมด `frontdesk`, `getCurrentOwnerStore`, `POST /api/store`, `GET/DELETE /api/menu/[id]`, enum `reserved`/`refunded`/`manager` | **Fail** — ยืนยันภาระ DRY/monolith/dead code เชิงปริมาณ (`AFND-09`) | `AEV-02`, `AEV-08`, `AEV-09` |
| `ARC-C16` | ARC08 | โครงการต้องมี Decision Records (ADRs) และเอกสาร onboarding สอดคล้องกับซอร์สและชุดทดสอบปัจจุบัน | Documentary inventory 26 ไฟล์ `.md` เทียบกับ `package.json`, `drizzle/`, `tests/` | มี ADR ที่เป็นระบบและ `README.md`/scripts ตรงกับ HEAD `e573aa7` | พบ **0 ADRs** อย่างเป็นทางการ (การตัดสินใจกระจายใน 26 ไฟล์); `README.md` คลาดเคลื่อน 4 จุด (จำนวน migration, จำนวน test `435` vs `459`, แนะนำ `db:push` ไม่มี `db:migrate`, ผังสถาปัตยกรรมไม่ตรงจริง) | **Fail** — ขาด ADR ทางการและเอกสาร onboarding ล้าหลัง (`AFND-07`) | `AEV-01`, `AEV-09` |
| `ARC-C17` | ARC09 | ขอบเขตการพึ่งพาผู้ให้บริการ (vendor coupling) ต้องถูกกักไว้หลัง adapter และไม่ฝัง URL/hostname เฉพาะ environment | Vendor coupling scan ทั่ว 131 ไฟล์ + ตรวจ schema/UI strings | แยก Storage/Auth/AI ไว้หลัง adapter; ไม่เก็บ full provider URL หรือ hardcode hostname ใน UI | Supabase Auth/Storage ผูก 20 ไฟล์, Storage path/bucket hardcode 11 ไฟล์และเก็บเต็ม `https://<project>.supabase.co/...` ใน DB, Postgres SQL เฉพาะ 14 ไฟล์, `createAdminClient().storage` กระจาย 6 ไฟล์, และ hardcode `project-scansip.vercel.app` ใน 3 หน้า UI | **Fail** — พบการผูกติดผู้ให้บริการและ hostname โดยไม่มี adapter boundary (`AFND-10`) | `AEV-09` |
| `ARC-C18` | ARC03, ARC06 | ตรวจ PostgreSQL locking จริง (`pg_advisory_xact_lock`, `FOR UPDATE`), สถานะ migration `0014` และ Supavisor `:6543` pool ภายใต้ concurrent load (Runtime Boundary) | งดเชื่อมต่อ live DB ตามนโยบาย AUDIT ONLY; ตรวจสคริปต์ SQL ใน `tests/` | ยืนยัน zero deadlock, index usage และ `0014` บน PostgreSQL จริง | ไม่สามารถรันกับฐานข้อมูลจริงได้และไม่มี isolated local Postgres ใน sandbox | **Blocked** — ขาดฐานข้อมูล PostgreSQL ทดสอบแยกส่วนที่ได้รับอนุญาต | `AEV-05`, `AEV-10` |
| `ARC-C19` | ARC02, ARC05, ARC06 | ตรวจ production build (`next typegen` + `next build`), การแยก chunk ของ `proxy.ts` และ `serverActions.bodySizeLimit` ผ่าน HTTP จริง (Runtime) | ตรวจ `tsc` (`TSC_EXIT=0`), `eslint` (`LINT_EXIT=0`), และข้อจำกัด `.next/` ใน sandbox | `next build` ผ่าน exit 0 และยืนยันขนาด/แยก bundle จริง | ห้ามรัน `next build` ทับ `.next/` ใน workspace และไม่มีกลไกสร้าง isolated build copy แบบไม่ติดตั้ง dependency ใน sandbox | **Blocked** — ขาดสภาพแวดล้อมแยกสำหรับรัน `next build` โดยไม่แก้ไข workspace | `AEV-11`, `AEV-01` |
| `ARC-C20` | ARC01, ARC05, ARC09 | ตรวจพฤติกรรมจริงบน Vercel multi-instance, Supabase Auth/Storage buckets และ Gemini API latency/fallback (Runtime Recovery) | งดติดต่อ live endpoints และไม่ใช้ live credentials ตามนโยบาย AUDIT ONLY | ยืนยัน cold start, bucket policy จริง และ Gemini live response | ไม่ได้ติดต่อปลายทางภายนอกหรือเข้าดู dashboard production | **Blocked** — นโยบาย AUDIT ONLY ห้ามใช้ live credentials และห้ามติดต่อ live endpoints | `AEV-01`, `AEV-16` |

### ดัชนีหลักฐาน (Evidence Index)
- **`AEV-01`:** [README.md](file:///c:/project_scansip/README.md#L45-L95), [package.json](file:///c:/project_scansip/package.json#L1-L49), [.env.example](file:///c:/project_scansip/.env.example#L1-L13), [AI-CODE-AUDIT.md](file:///c:/project_scansip/AI-CODE-AUDIT.md#L1-L50), [BUSINESS-LOGIC-AUDIT.md](file:///c:/project_scansip/BUSINESS-LOGIC-AUDIT.md#L1-L50), [SECURITY-CODE-AUDIT.md](file:///c:/project_scansip/SECURITY-CODE-AUDIT.md#L1-L50)
- **`AEV-02`:** ผล static AST/import graph analyzer ครบ 131 ไฟล์ (exit 0: `Total source files: 131`, `Cycles found: 1`, layer edge counts, fan-in, LOC และ directive matrix)
- **`AEV-03`:** [app/dashboard/menu/EditMenuItemModal.tsx](file:///c:/project_scansip/app/dashboard/menu/EditMenuItemModal.tsx#L23-L25), [app/dashboard/menu/page.tsx](file:///c:/project_scansip/app/dashboard/menu/page.tsx#L19-L22), [app/api/menu/[id]/route.ts](file:///c:/project_scansip/app/api/menu/%5Bid%5D/route.ts#L1-L53), [app/api/store/route.ts](file:///c:/project_scansip/app/api/store/route.ts#L1-L111), [components/dashboard-shell.tsx](file:///c:/project_scansip/components/dashboard-shell.tsx#L36), [components/staff-invitations.tsx](file:///c:/project_scansip/components/staff-invitations.tsx#L8)
- **`AEV-04`:** [app/actions/menu.ts](file:///c:/project_scansip/app/actions/menu.ts#L1-L78), [app/actions/owner-auth.ts](file:///c:/project_scansip/app/actions/owner-auth.ts#L1-L220), [app/api/orders/route.ts](file:///c:/project_scansip/app/api/orders/route.ts#L64-L108), [app/api/orders/[id]/route.ts](file:///c:/project_scansip/app/api/orders/%5Bid%5D/route.ts#L17-L162), [app/api/bills/[id]/payment/route.ts](file:///c:/project_scansip/app/api/bills/%5Bid%5D/payment/route.ts#L25-L85), [app/api/tables/route.ts](file:///c:/project_scansip/app/api/tables/route.ts#L53-L170), [lib/account-lock.ts](file:///c:/project_scansip/lib/account-lock.ts#L1-L10)
- **`AEV-05`:** [db/schema.ts](file:///c:/project_scansip/db/schema.ts#L85-L222), [drizzle/0014_transfer_ref_and_staff_guards.sql](file:///c:/project_scansip/drizzle/0014_transfer_ref_and_staff_guards.sql#L1-L13), [drizzle/meta/_journal.json](file:///c:/project_scansip/drizzle/meta/_journal.json#L1-L104), ผลตรวจ `drizzle/meta/0013_snapshot.json` และ `git show --stat e6f2e3e` (exit 0)
- **`AEV-06`:** [app/api/dashboard/stats/route.ts](file:///c:/project_scansip/app/api/dashboard/stats/route.ts#L139-L179), [app/api/reports/route.ts](file:///c:/project_scansip/app/api/reports/route.ts#L173-L209), [lib/report-export.ts](file:///c:/project_scansip/lib/report-export.ts#L10-L23), [app/dashboard/layout.tsx](file:///c:/project_scansip/app/dashboard/layout.tsx#L1-L7), [components/dashboard-shell.tsx](file:///c:/project_scansip/components/dashboard-shell.tsx#L63-L110), [app/frontdesk/layout.tsx](file:///c:/project_scansip/app/frontdesk/layout.tsx#L1-L7)
- **`AEV-07`:** [lib/storage-reconcile.ts](file:///c:/project_scansip/lib/storage-reconcile.ts#L1-L69), [lib/menu-upload-cleanup.ts](file:///c:/project_scansip/lib/menu-upload-cleanup.ts#L1-L22)
- **`AEV-08`:** ผล non-test caller scan ทั่ว repo (exit 0: `storage-reconcile: 0`, `getCurrentOwnerStore: 1 (definition only)`, `ServiceRequestBoard: 3 (via unused BillBoard live)`, `renew_qr: 2 (API only)`, `utils/supabase/client: 2`), [components/bill-board.tsx](file:///c:/project_scansip/components/bill-board.tsx#L19-L35), [components/order-board.tsx](file:///c:/project_scansip/components/order-board.tsx#L73-L75), [app/owner/onboarding/page.tsx](file:///c:/project_scansip/app/owner/onboarding/page.tsx#L174-L181)
- **`AEV-09`:** ผล server-state scan, vendor-coupling scan, duplication scan และ hardcoded Vercel URL scan (exit 0: [app/dashboard/settings/page.tsx:411](file:///c:/project_scansip/app/dashboard/settings/page.tsx#L411), [app/owner/onboarding/page.tsx:333](file:///c:/project_scansip/app/owner/onboarding/page.tsx#L333), [components/staff-invitations.tsx:64](file:///c:/project_scansip/components/staff-invitations.tsx#L64))
- **`AEV-10`:** [db/index.ts](file:///c:/project_scansip/db/index.ts#L1-L32), [drizzle.config.ts](file:///c:/project_scansip/drizzle.config.ts#L1-L19), [proxy.ts](file:///c:/project_scansip/proxy.ts#L1-L19), [utils/supabase/middleware.ts](file:///c:/project_scansip/utils/supabase/middleware.ts#L1-L72), `node_modules/next/dist/docs/01-app/03-api-reference/03-file-conventions/proxy.md` (บรรทัด 19–20, 770–805)
- **`AEV-11`:** ผลรัน read-only checks ณ `e573aa7`: `npx --no-install tsc --noEmit --incremental false` (`TSC_EXIT=0`), `npm run lint` (`LINT_EXIT=0`), `npm test` (`TEST_EXIT=0`, 459/459 passed ใน 43 ไฟล์, 17.8s)
- **`AEV-12`:** Isolated repro `REPRO_A_MENU_EDIT` (exit 0): `{"patchStatus":200,"patchHasCategory":false,"patchDeletedOldFiles":[],"actionSuccess":true,"actionHasCategory":true,"actionDeletedOldFiles":["owner/old.png"]}`
- **`AEV-13`:** Isolated repro `REPRO_B_STORE_CREATE` (exit 0): `{"actionWhenAlreadyOwned":{"success":false,"redirectUrl":"/dashboard"},"apiWhenAlreadyOwned":{"status":200,"success":true},"apiSlugConflictStatus":400,"apiGetUserCallCount":2}`
- **`AEV-14`:** Isolated repro `REPRO_C_PROXY` (exit 0): `apiBills.getUserCalls=1`, `apiCustomerSession.getUserCalls=1`, `apiCustomerChat.getUserCalls=0`, `dashboardMissingEnv.status=200`, `dashboardDbError.status=503`
- **`AEV-15`:** Isolated repro `REPRO_D_MIGRATION_0014` (exit 0): `sqlFileCount=15`, `journalEntryCount=14`, `snapshotCount=14`, `unregisteredSqlFiles=["0014_transfer_ref_and_staff_guards.sql"]`, `billsStatusWithout0014=500`
- **`AEV-16`:** Isolated repro `REPRO_E_AI_ISOLATION` (exit 0): `{"chatStatus":503,"chatHasRequestId":true,"orderStatus":201}` และ [app/api/customer/chat/route.ts](file:///c:/project_scansip/app/api/customer/chat/route.ts#L1-L77), [lib/customer-ai.ts](file:///c:/project_scansip/lib/customer-ai.ts#L50-L204)

---

## 4. ARC01. SYSTEM CONTEXT — บริบทระบบ ผู้เกี่ยวข้อง และความเป็นเจ้าของข้อมูล

### 4.1 ผู้เกี่ยวข้อง ระบบภายนอก และเจ้าของข้อมูล (Actors, External Systems & Data Owners)
| องค์ประกอบ | ประเภท | บทบาท / ความรับผิดชอบ | เจ้าของข้อมูล (Data Owner) | ช่องทางติดต่อที่ตรวจพบในซอร์ส |
| --- | --- | --- | --- | --- |
| **Customer (QR Phone)** | Actor | ดูเมนู จัดตะกร้า สั่งอาหาร ติดตามออเดอร์ เรียกพนักงาน ถาม AI | ตะกร้าชั่วคราวใน `localStorage` (`scansip-cart:v1:*`) | REST API (`/api/store?store=`, `/api/menu?store=`, `/api/categories?store=`, `/api/tables/validate`, `/api/orders`, `/api/customer/*`) |
| **Kitchen Staff** | Actor | อัปเดตสถานะอาหารรายเมนู/ทั้งใบ | ค่าเสียง/ธีมใน `localStorage` | `GET /api/orders` (poll 8s), `PATCH /api/orders/[id]` |
| **Frontdesk (`cashier`)** | Actor | เปิด/ปิดโต๊ะ แสดง QR เสิร์ฟ รับเงิน ยกเลิกออเดอร์ รับคำขอ | ค่าเสียง/ธีมใน `localStorage` | `/api/tables` (10s), `/api/bills` (8s), `/api/service-requests` (5s), `/api/bills/[id]/payment`, `/api/orders/[id]` |
| **Owner (`owner`)** | Actor | ตั้งค่าร้าน เมนู พนักงาน จำนวนโต๊ะ รายงาน และช่วยงานหน้าร้าน/ครัว | — | REST API (`/api/*`) + Server Actions (`app/actions/menu.ts`, `app/actions/owner-auth.ts`) + **Browser Supabase Auth โดยตรงใน 2 ไฟล์** |
| **ScanSip Web App (Next.js 16)** | System | Proxy (`proxy.ts`), RSC Pages/Layouts, REST Route Handlers, Server Actions | ไม่มีข้อมูลธุรกิจถาวรใน process | Node.js runtime (inferred hosting: Vercel ตาม `README.md`, `maxDuration = 45`, `UPLOAD_BODY_BYTES`) |
| **Supabase PostgreSQL (via Drizzle)** | External System | จัดเก็บข้อมูลธุรกิจ 10 ตาราง + โควตา + lock ข้าม instance | **Authoritative Owner** ของ `stores`, `categories`, `menu_items`, `tables`, `orders`, `order_items`, `bill_payments`, `service_requests`, `staff`, `chat_rate_limits` | `postgres-js` over `DATABASE_URL` (`:6543` transaction pooler / `:5432` สำหรับ Drizzle Kit CLI) |
| **Supabase Auth + Google OAuth** | External System | ยืนยันตัวตนพนักงาน/เจ้าของร้านและออก session cookies | **Authoritative Owner** ของ `auth.users` & OAuth sessions | `@supabase/ssr` ฝั่ง server (`proxy.ts`, `lib/auth.ts`, `app/auth/*`, `owner-auth.ts`) และ browser (`dashboard-shell.tsx`, `owner/onboarding/page.tsx`) |
| **Supabase Storage** | External System | เก็บไฟล์รูปเมนู (`menu-photos`) และโลโก้ร้าน (`restaurant-logos`) | **Authoritative Owner** ของ image binaries (public read URLs) | Server-only `createAdminClient()` (`SUPABASE_SERVICE_ROLE_KEY`) สำหรับ upload/remove; เบราว์เซอร์โหลดรูปตรงผ่าน HTTPS public URL |
| **Google Gemini API** | External System | สร้างคำแนะนำเมนูและโครงสร้าง JSON ภายใต้ guardrail | Stateless external inference (ไม่เก็บแชตใน DB แอป) | Server-only `fetch()` ใน `lib/customer-ai.ts` (`x-goog-api-key`) |

### 4.2 ผังบริบทระบบ (System Context Diagram — ระบุขอบที่สังเกตได้จริงและขอบที่อนุมาน)

```mermaid
flowchart LR
    Cust["Customer Phone\n(QR + localStorage Cart)"]
    Staff["Kitchen / Frontdesk\n(Touch Screen / iPad)"]
    Owner["Owner Browser\n(Dashboard + Settings)"]

    subgraph App["ScanSip Next.js 16 App (Inferred Host: Vercel)"]
        Proxy["proxy.ts\n(CSRF Origin + Supabase Auth + Role Redirect)"]
        Pages["RSC Layouts & Client Pages"]
        API["REST Route Handlers\n(21 route files)"]
        Actions["Server Actions\n(menu.ts, owner-auth.ts)"]
    end

    PG[("Supabase PostgreSQL\n(10 RLS Tables, Drizzle ORM)")]
    Auth["Supabase Auth /\nGoogle OAuth"]
    Storage["Supabase Storage\n(menu-photos, restaurant-logos)"]
    Gemini["Google Gemini API\n(generateContent REST)"]
    GH["GitHub Actions\n(CI + CodeQL)"]

    Cust -->|"Observed: HTTPS REST + Bearer QR"| Proxy
    Staff -->|"Observed: HTTPS REST Polling 5-10s"| Proxy
    Owner -->|"Observed: HTTPS REST + Server Actions"| Proxy
    Owner -->|"Observed: Direct Browser getUser (2 files)"| Auth
    Cust -.->|"Observed: Public img src HTTPS"| Storage
    Owner -.->|"Observed: Public img src HTTPS"| Storage

    Proxy --> Pages
    Proxy --> API
    Proxy --> Actions
    Proxy -->|"Observed: getUser on all non-chat routes"| Auth
    Proxy -->|"Observed: getAccessForUser on protected pages"| PG

    Pages -->|"Observed: requirePageAccess / HomePage query"| PG
    API -->|"Observed: Drizzle SQL + Locks"| PG
    Actions -->|"Observed: Drizzle SQL + Locks"| PG
    API -->|"Observed: Reverse call (2 routes)"| Actions
    API -->|"Observed: Server getUser"| Auth
    Actions -->|"Observed: Server getUser / OAuth"| Auth
    API -->|"Observed: Admin SDK upload/remove"| Storage
    Actions -->|"Observed: Admin SDK upload/remove"| Storage
    API -->|"Observed: Server REST (20s deadline)"| Gemini

    GH -.->|"Inferred: Git push triggers deploy"| App
```

> **หมายเหตุการติดป้ายขอบที่อนุมาน (Inferred Edges):** การ deploy บน Vercel (จาก `README.md`, `docs/chatbot-troubleshooting.md`, `maxDuration = 45` และ `UPLOAD_BODY_BYTES`), การตั้งค่า Storage bucket limits ภายนอก repo (`docs/maintenance-plan-2026-10-26.md`), และความเชื่อมโยง GitHub → Vercel deploy เป็นข้อมูลที่ได้จากเอกสารและค่า config ใน repo ไม่ได้สังเกตจาก live infrastructure (`ARC-C20`)

---

## 5. ARC02. MODULE GRAPH — โครงสร้างชั้นโมดูล เส้นทางฟีเจอร์ และ Dependency Cycles

### 5.1 ชั้นภายในและทิศทางการ Import (131 Source Files)
จากการวิเคราะห์กราฟ import ทั้ง 131 ไฟล์ (`AEV-02`) ระบบแบ่งออกเป็น 11 โฟลเดอร์/ชั้น:

| ชั้น (Layer) | จำนวนไฟล์ | หน้าที่หลักและ Public Interface | ทิศทาง Import ที่พบ (Edge Count) | ข้อสังเกตเชิงสถาปัตยกรรม |
| --- | ---: | --- | --- | --- |
| `root` (`proxy.ts`, `next.config.ts`, `drizzle.config.ts`) | 3 | Entry proxy, Next config, Drizzle CLI | `→ utils` (1), `→ lib` (1) | `next.config.ts` แชร์ `UPLOAD_BODY_BYTES` จาก `lib/image-upload.ts` (ดี) |
| `app/pages` | 28 | Layouts, RSC pages, Client pages, local fonts | `→ components/ui` (46), `→ components` (24), `→ lib` (20), `→ app/pages` (10), `→ app/actions` (5), `→ hooks` (3), `→ db` (2), `→ utils` (2) | `app/page.tsx` query `db` ตรง; `app/dashboard/menu/page.tsx` สร้าง cycle กับ modal ลูก |
| `app/api` | 21 | REST Route Handlers (29 HTTP methods) | `→ lib` (83), `→ db` (36), `→ utils` (11), **`→ app/actions` (2)** | **Layer inversion:** 2 API routes (`menu/[id]`, `store`) import `"use server"` actions |
| `app/actions` | 2 | Server Actions (`menu.ts`, `owner-auth.ts`) | `→ lib` (9), `→ utils` (5), `→ db` (4) | ผสม transport (`FormData`, `revalidatePath`, `redirect`) กับ domain transaction |
| `app/auth` | 2 | OAuth callback & POST signout | `→ lib` (3), `→ utils` (1) | สะอาด ชัดเจน |
| `components` | 15 | Feature UI boards, shells, dialogs | `→ components/ui` (23), `→ lib` (22), `→ components` (14), `→ hooks` (10), **`→ app/pages` (2)**, `→ utils` (1) | **Upward edge:** `dashboard-shell.tsx` และ `staff-invitations.tsx` import `app/fonts/serif-thai.ts` |
| `components/ui` | 15 | shadcn / Base UI primitives | `→ components/ui` (8), `→ hooks` (1) | `sidebar.tsx` (724 LOC) ใช้ `hooks/use-mobile.ts` |
| `hooks` | 7 | Client polling, cart, confirmation, preferences | `→ lib` (9), `→ components/ui` (4), `→ hooks` (1) | `use-bills.tsx` และ `use-confirmation.tsx` คืน JSX `<Dialog>` จาก hook |
| `lib` | 30 | Domain logic, validation, auth, AI, quota, body limits | `→ lib` (25), `→ db` (16), **`→ utils` (5)** | ผสมทั้ง pure shared primitives (`billing`, `payments`, `customer-qr`) กับ server-only DB/AI modules |
| `utils` | 6 | Store lookup & Supabase adapters (`server`, `client`, `admin`, `middleware`, `storage`) | **`→ lib` (4)**, `→ db` (2), `→ utils` (1) | **Mutual layer coupling** กับ `lib/` และ 5 ไฟล์ฐานราก (`db/index.ts`, `utils/store.ts`, `admin.ts`, `server.ts`, `middleware.ts`) ไม่มี `import "server-only"` |
| `db` | 2 | Drizzle client (`index.ts`) & schema (`schema.ts`) | `→ db` (1) | Fan-in สูงสุดอันดับ 2–3 (`db/schema.ts`: 31, `db/index.ts`: 30) |

**Shared Primitives ที่มี Fan-In สูงสุด:** `lib/auth.ts` (37), `db/schema.ts` (31), `db/index.ts` (30), `components/ui/button.tsx` (22), `lib/request-body.ts` (16), `lib/request-origin.ts` (14), `lib/permissions.ts` (12), `lib/table-settings.ts` (9), `lib/write-rate-limit.ts` (8), `lib/image-upload.ts` (7), `lib/payments.ts` (7)

### 5.2 Dependency Diagram (ระดับชั้นและขอบผิดทิศทางที่ตรวจพบ)

```mermaid
flowchart TD
    Root["root: proxy.ts / next.config.ts"]
    Pages["app/pages (28)"]
    Comp["components (15)"]
    Hooks["hooks (7)"]
    UI["components/ui (15)"]
    API["app/api (21)"]
    Actions["app/actions (2)"]
    AuthR["app/auth (2)"]
    Lib["lib (30)\n(Domain + Pure + Server Primitives)"]
    Utils["utils (6)\n(Supabase + Store Lookup)"]
    DB["db (2)\n(Drizzle Client + Schema)"]

    Root --> Utils
    Root --> Lib
    Pages --> Comp
    Pages --> Hooks
    Pages --> UI
    Pages --> Actions
    Pages --> Lib
    Pages --> DB
    Pages --> Utils
    Comp --> Hooks
    Comp --> UI
    Comp --> Lib
    Comp --> Utils
    Comp -. "Upward Edge (2): app/fonts/serif-thai.ts" .-> Pages
    Hooks --> Lib
    Hooks --> UI
    UI --> Hooks

    API -. "Reverse Edge (2): menu/[id], store" .-> Actions
    API --> Lib
    API --> Utils
    API --> DB
    Actions --> Lib
    Actions --> Utils
    Actions --> DB
    AuthR --> Lib
    AuthR --> Utils

    Lib <-->|"Mutual Layer Coupling (5 vs 4 edges)"| Utils
    Lib --> DB
    Utils --> DB
```

### 5.3 การตรวจจับ Circular Dependencies (ระบุเฉพาะ Actual Import Paths)
จากการทำ DFS ครบทุก node ในกราฟ 131 ไฟล์ (`AEV-02`) พบ **1 cycle จริง** และ **0 runtime value cycles**:
- **Cycle #1 (Type-only compile-time cycle):**
  `app/dashboard/menu/EditMenuItemModal.tsx` (บรรทัด 24: `import type { Category, MenuItem } from "./page"`)  
  `→ app/dashboard/menu/page.tsx` (บรรทัด 20: `import EditMenuItemModal from "./EditMenuItemModal"`)  
  `→ app/dashboard/menu/EditMenuItemModal.tsx`
- **สาเหตุและผลกระทบ:** แม้ TypeScript จะลบ `import type` ตอนคอมไพล์จึงไม่เกิด runtime circular initialization แต่การ export domain UI types ออกมาจาก App Router `page.tsx` ผูก modal ลูกกลับเข้ากับ route page ทำให้ย้ายหรือ refactor หน้าเมนูแยกไฟล์ได้ยาก และเสี่ยงต่อข้อจำกัดการ export ของ Next.js App Router หากมีผู้เปลี่ยนเป็น value export ในอนาคต
- **หมายเหตุ:** ระหว่าง `lib/` และ `utils/` มี **layer-level mutual dependency** (`lib/auth.ts → utils/supabase/server.ts`, `lib/storage-reconcile.ts → utils/supabase/storage.ts`, ขณะที่ `utils/supabase/storage.ts → lib/auth.ts` และ `utils/supabase/middleware.ts → lib/auth.ts, lib/permissions.ts, lib/request-origin.ts`) แต่ยัง **ไม่เกิด single-file cycle** เพราะ `storage-reconcile.ts` ไม่ได้ถูก `auth.ts` หรือ `storage.ts` import กลับ

### 5.4 Trace ของ 2 ฟีเจอร์หลักตั้งแต่ต้นทางจนถึงฐานข้อมูล (Two-Feature Trace)
1. **Feature 1 — Customer QR Order Submission (Idempotent Write):**
   - `app/r/[storeSlug]/table/[tableNumber]/page.tsx` (912 LOC, `"use client"`) → `hooks/use-customer-cart.ts` → `lib/customer-cart.ts` (`beginCheckout()` ออก `requestId` UUID v4 ลง `localStorage`)
   - HTTP `POST /api/orders` → `proxy.ts` → `utils/supabase/middleware.ts` (`assertSameOrigin` + **เรียก `supabase.auth.getUser()` แม้เป็นเส้นทางลูกค้า**)
   - `app/api/orders/route.ts` → `lib/request-body.ts` (`readLimitedJson(80 KiB)`) → `utils/store.ts` (`getStoreBySlugOrId` / `getStoreById`) → `db.transaction` ล็อก `stores → tables` (`FOR UPDATE`) → `lib/customer-session.ts` (`assertCustomerQr` → `lib/customer-qr.ts`) → replay check `orders.requestKey` + `requestHash` → คำนวณยอดสตางค์เทียบ `lib/payments.ts` (`MAX_PAYMENT_CENTS`) รวมยอดค้างในรอบ → `lib/write-rate-limit.ts` (`consumeWriteQuota`, `pg_advisory_xact_lock` + `chat_rate_limits`) → insert `orders` + `order_items` ใน `db/schema.ts`
2. **Feature 2 — Owner Menu Edit with Image Replacement (Dual Transport):**
   - `app/dashboard/menu/page.tsx` → `app/dashboard/menu/EditMenuItemModal.tsx` (client check ผ่าน `lib/image-upload.ts` + `lib/menu-fields.ts`) → Server Action `updateMenuItem` ใน `app/actions/menu.ts`
   - `app/actions/menu.ts` → `lib/auth.ts` (`requireStoreAccess(["owner"])` → `utils/supabase/server.ts` + `db`) → `lib/request-body.ts` (`checkFormSize`) → `lib/menu-validation.ts` → `lib/upload-policy.ts` (`reserveUploadQuota` commit Tx #1 + `validateImageUpload` decode ผ่าน `sharp`) → `utils/supabase/admin.ts` (upload `menu-photos`) → `db.update(menuItems)` (หากพังเรียก `lib/menu-upload-cleanup.ts`) → `utils/supabase/storage.ts` (`deleteStorageFile` ลบรูปเก่า) → `revalidatePath("/dashboard/menu")` → คืน `{ ...updated, category }`
   - *(เปรียบเทียบกับปุ่มสลับพร้อมจำหน่ายบนหน้าเดียวกัน: `app/dashboard/menu/page.tsx:225` กลับเรียก REST `PATCH /api/menu/[id]` แทน Server Action!)*

---

## 6. ARC03. OWNERSHIP — ขอบเขต Domain Rules, Transactions และ Alternate Entry Points

### 6.1 จุดเริ่มต้นและสิ้นสุดของ Domain Rules และ Transactions
- **Transaction & Lock Ownership ที่แข็งแรง (`ARC-C04` — Pass):**
  - ลำดับล็อกทรัพยากรร้าน/โต๊ะ/ออเดอร์: `stores (FOR UPDATE) → tables (FOR UPDATE) → orders (ORDER BY id ASC FOR UPDATE)` ถูกใช้สม่ำเสมอใน `POST /api/orders`, `POST /api/tables`, `POST /api/bills/[id]/payment`, `POST /api/customer/chat` และ `POST /api/customer/requests`
  - ลำดับล็อกระดับบัญชีผู้ใช้: `lockAccount(tx, userId)` (`pg_advisory_xact_lock`) ถูกใช้ร่วมกันทั้ง `createStoreOnboarding` และ `acceptStaffInvitation` เพื่อกันบัญชีเดียวได้สิทธิ์สองร้านพร้อมกัน
  - **จุดอ่อนของ Transaction Boundary:** ตรรกะธุรกิจไม่ได้รวมศูนย์อยู่ใน Domain Service แต่เขียนฝังไว้ใน Route Handlers (`app/api/*`) และ Server Actions (`app/actions/*`) โดยตรง ทำให้เมื่อมีทางเข้ามากกว่าหนึ่งทาง กฎและผลข้างเคียง (Storage cleanup, cache invalidation, status code, response projection) เริ่มแยกทางกัน

### 6.2 การเปรียบเทียบ Alternate Entry Points สำหรับกฎเดียวกัน (Observed Divergences)

| กฎธุรกิจ (Domain Rule) | ทางเข้า A (Primary UI) | ทางเข้า B (Alternate Entry) | ความแตกต่าง / ผลลัพธ์ที่ไม่สอดคล้องที่ยืนยันแล้ว | Case / Finding |
| --- | --- | --- | --- | --- |
| **แก้ไขเมนูอาหาร (Menu Update)** | Server Action `updateMenuItem` ([app/actions/menu.ts:30](file:///c:/project_scansip/app/actions/menu.ts#L30-L78)) — เรียกจาก `EditMenuItemModal` | REST `PATCH /api/menu/[id]` ([app/api/menu/[id]/route.ts:24](file:///c:/project_scansip/app/api/menu/%5Bid%5D/route.ts#L24-L46)) — UI ใช้สลับ `isAvailable` แต่ API เปิดรับแก้ทุก field (`name`, `price`, `categoryId`, `description`, `imageUrl`) | 1) `updateMenuItem` คืน `{ ...updated, category }` แต่ `PATCH` คืนแถวเปล่าไม่มี `category` (`patchHasCategory: false`)<br>2) `updateMenuItem` ลบรูปเก่าใน Storage (`["owner/old.png"]`) เมื่อเปลี่ยน/ลบรูป แต่ `PATCH` ไม่เรียก `deleteStorageFile` ทำให้รูปเก่าค้างถาวร (`[]`)<br>3) `updateMenuItem` เรียก `revalidatePath("/dashboard/menu")` แต่ `PATCH` ไม่เรียก<br>4) Error contract ต่างกัน (HTTP 200 + `{ status }` vs HTTP 4xx/5xx) | `ARC-C05` (`REPRO_A_MENU_EDIT`), `AFND-02` |
| **สร้างร้านใหม่ (Store Onboarding)** | Server Action `createStoreOnboarding` ([app/actions/owner-auth.ts:119](file:///c:/project_scansip/app/actions/owner-auth.ts#L119-L220)) — เรียกจาก `/owner/onboarding` | REST `POST /api/store` ([app/api/store/route.ts:62](file:///c:/project_scansip/app/api/store/route.ts#L62-L76)) — ไม่มี UI caller แต่เรียก `createStoreOnboarding` ย้อนทาง (`app/api → app/actions`) | 1) เมื่อเจ้าของมีร้านอยู่แล้ว Action คืน `{ success: false, redirectUrl: "/dashboard" }` แต่ API คืน HTTP `200 { success: true, data }` (idempotent success)<br>2) ชื่อ field ต่างกัน (`promptpayNumber` vs `promptPayNumber`)<br>3) Action กลืน `409 Conflict` / `23505` / `500` เป็น `{ success: false, error }` ไม่มี status ทำให้ `POST /api/store` แปลงทุกความผิดพลาดเป็น HTTP **`400`**<br>4) `POST /api/store` เรียก `supabase.auth.getUser()` **2 ครั้ง** และ `getAccessForUser` หลายรอบใน 1 คำขอ | `ARC-C06` (`REPRO_B_STORE_CREATE`), `AFND-02` |
| **ลบเมนูอาหาร (Menu Delete)** | Server Action `deleteMenuItem` ([app/actions/menu.ts:17](file:///c:/project_scansip/app/actions/menu.ts#L17-L28)) — เรียกจาก `/dashboard/menu` | REST `DELETE /api/menu/[id]` ([app/api/menu/[id]/route.ts:47](file:///c:/project_scansip/app/api/menu/%5Bid%5D/route.ts#L47-L52)) — 0 UI callers | `DELETE` เรียก `deleteMenuItem` (reverse edge `app/api → app/actions`); Action catch error ทั้งหมดรวม unexpected DB error แล้วคืน `{ status: 500 }` โดยข้าม `apiError()` logging (`safeErrorMeta`) | `ARC-C02`, `AFND-02` |
| **บันทึกการชำระเงิน (Order Payment)** | `POST /api/bills/[id]/payment` ([route.ts:25](file:///c:/project_scansip/app/api/bills/%5Bid%5D/payment/route.ts#L25-L85)) — ใช้งานจริงทุกออเดอร์ใหม่ | `PATCH /api/orders/[id]` `{ paymentStatus: "paid" }` ([route.ts:123](file:///c:/project_scansip/app/api/orders/%5Bid%5D/route.ts#L123-L143)) — เฉพาะออเดอร์เก่า `servingRequired=false` | เส้นทาง legacy ข้าม `stores → tables` lock (ล็อกเฉพาะ `orders`), ไม่รับ `transferRef` (`null` เสมอ), ไม่คำนวณเงินทอน (`changeCents = 0`) และไม่ตรวจ `expectedOrderIds`/`expectedTotalCents` (จำกัดความเสี่ยงไว้ที่ออเดอร์เก่า `servingRequired=false` เท่านั้น) | `ARC-C04` (noted boundary) |

---

## 7. Change-Impact Table (End-to-End Rule Trace) และ ARC04. CHANGE SIMULATION

### 7.1 การตามรอยกฎหนึ่งข้อจาก Entry Point ถึง Persistence (Change-Impact Table: กฎแก้ไขเมนูอาหารและรูปภาพ)
ตารางด้านล่างตามรอยกฎ **"เจ้าของร้านแก้ไขข้อมูลและรูปภาพเมนูอาหาร"** ตั้งแต่ต้นทางจนถึงฐานข้อมูล/Storage เพื่อแสดงภาระเมื่อกฎถูกแยกอยู่ 2 ทางเข้า:

| ชั้น (Layer) | ไฟล์ที่ได้รับผลกระทบ | หน้าที่ในกฎนี้ | Import Edges | จุดเสี่ยงเมื่อแก้กฎในสภาพปัจจุบัน |
| --- | --- | --- | --- | --- |
| **UI Entry & Client Validation** | [app/dashboard/menu/page.tsx](file:///c:/project_scansip/app/dashboard/menu/page.tsx#L222-L243), [EditMenuItemModal.tsx](file:///c:/project_scansip/app/dashboard/menu/EditMenuItemModal.tsx#L23-L150) | ฟอร์มแก้ไขเมนู (ส่ง Server Action) + ปุ่มสลับสถานะ (ส่ง `PATCH /api/menu/[id]`); ตรวจ MIME/ขนาด/ความยาวคำอธิบาย | `EditMenuItemModal ↔ page.tsx` (cycle), `→ lib/image-upload`, `→ lib/menu-fields`, `→ app/actions/menu` | หากเพิ่มฟิลด์ใหม่ (เช่น `allergens` หรือ `sortOrder`) ต้องแก้ทั้งหน้าหลัก (type export) และ modal ภายใต้ import cycle |
| **Edge/Proxy Guard** | [proxy.ts](file:///c:/project_scansip/proxy.ts), [utils/supabase/middleware.ts](file:///c:/project_scansip/utils/supabase/middleware.ts#L15-L40) | ตรวจ `assertSameOrigin` บน `PATCH /api/menu/[id]` และเรียก `getUser()`; ส่วน Server Action ใช้กลไก Origin ของ Next.js | `proxy → middleware → lib/request-origin, lib/auth` | เส้นทาง `PATCH` เสีย `getUser()` ซ้ำใน proxy + handler; เส้นทาง Server Action ถูกจำกัดด้วย `next.config.ts` `bodySizeLimit` |
| **Transport / Entry** | [app/actions/menu.ts](file:///c:/project_scansip/app/actions/menu.ts#L30-L78) **และ** [app/api/menu/[id]/route.ts](file:///c:/project_scansip/app/api/menu/%5Bid%5D/route.ts#L24-L46) | 2 Entry points สำหรับอัปเดต `menu_items` | `route.ts → app/actions/menu.ts` (DELETE), ทั้งสอง `→ lib/auth, lib/menu-validation, utils/supabase/storage` | **จุดแตกแยกหลัก:** แก้ validation, side-effect ลบรูปเก่า, หรือ response shape ต้องแก้ซ้ำ 2 แห่ง และปัจจุบันผลลัพธ์ต่างกันแล้ว (`AFND-02`) |
| **Domain / Policy Lib** | [lib/menu-validation.ts](file:///c:/project_scansip/lib/menu-validation.ts), [lib/upload-policy.ts](file:///c:/project_scansip/lib/upload-policy.ts), [lib/menu-upload-cleanup.ts](file:///c:/project_scansip/lib/menu-upload-cleanup.ts) | ตรวจชื่อ ราคา หมวดหมู่ คำอธิบาย, จองโควตาอัปโหลด, decode ภาพด้วย `sharp`, cleanup เมื่อ DB fail | `→ db`, `→ lib/write-rate-limit`, `→ utils/supabase/admin` | ใช้งานได้ดีเมื่อถูกเรียก แต่ `PATCH /api/menu/[id]` ไม่ได้ผ่าน `deleteStorageFile` หลังอัปเดตรูป |
| **Persistence (DB + Storage)** | [db/schema.ts](file:///c:/project_scansip/db/schema.ts#L70-L83) (`menu_items`, `chat_rate_limits`), [utils/supabase/storage.ts](file:///c:/project_scansip/utils/supabase/storage.ts) | อัปเดตแถว `menu_items`, บันทึกตัวนับใน `chat_rate_limits`, upload/delete บน bucket `menu-photos` | `db/index.ts → postgres`, `storage.ts → admin.ts` | DB เก็บเต็ม public URL ของ Supabase Storage; หากอัปโหลดสำเร็จแล้ว process ตายก่อน `db.update` ไม่มี cron เก็บกวาดไฟล์ค้าง (`AFND-03`) |

**เปรียบเทียบต้นทุน: คงสภาพเดิม vs Refactor ขนาดเล็ก (Tradeoff Analysis)**
- **คงสภาพเดิม (Leave in place):** ต้นทุนระยะสั้น = 0 แต่ทุกการเปลี่ยนกฎเมนู (เช่น เพิ่มฟิลด์, เปลี่ยนกติกาลบรูป, เพิ่ม audit log) ต้องแก้และทดสอบ 2 ช่องทางพร้อมเสี่ยงพฤติกรรมหลุดซิงก์แบบที่เกิดแล้วกับ `PATCH /api/menu/[id]` (รูปค้าง + ไม่มี `category`) และ `POST /api/store` (`400` ทับ `409`)
- **Refactor ขนาดเล็ก (Extract `lib/services/menu-service.ts` + ย้าย `MenuItem`/`Category` type ออกมาที่ `lib/menu-fields.ts`):** แก้ ~4 ไฟล์ (`lib/menu-fields.ts`, `lib/services/menu-service.ts`, `app/actions/menu.ts`, `app/api/menu/[id]/route.ts`, `EditMenuItemModal.tsx`), คง HTTP/Action contract เดิม 100%, ปิด import cycle, ลบ reverse edge `app/api → app/actions` และทำให้ `PATCH` ลบรูปเก่า/คืน `category` ตรงกันทันที — **Tradeoff:** เพิ่มความซับซ้อนเล็กน้อย 1 ไฟล์ service (ประมาณ 100–130 บรรทัด) และต้องปรับ mock path ใน test บางไฟล์หากแยกโมดูล แต่ให้ผลตอบแทนคุ้มค่าที่สุดโดยไม่ต้องรื้อระบบ

### 7.2 ARC04. Change Simulation — การตามรอยการเปลี่ยนแปลงตัวแทนจาก Git History
> **เหตุผลในการเลือกกรณีตามลำดับความสำคัญของ ARC04:** แผนงานทั้งหมดใน `docs/improvement-plan.md` (9 ลำดับ) และ `docs/maintenance-plan-2026-10-26.md` (6 ลำดับ) ดำเนินการเสร็จแล้ว ส่วนทิศทางอนาคตที่กล่าวถึงในเอกสาร (หน้าเจ้าของร้านกลุ่ม 3, Supabase Realtime, ระบบคืนเงิน/VAT ใน `BUSINESS-LOGIC-AUDIT.md`) ยังไม่มีสเปกหรือการตัดสินใจทางธุรกิจที่อนุมัติแล้ว จึงใช้ **การเปลี่ยนแปลงตัวแทนล่าสุดจากประวัติ Git ที่เข้าถึงได้** คือ **การเพิ่มฟีเจอร์ `transferRef` (เลขอ้างอิงการโอนกันสลิปซ้ำ) และ DB uniqueness guards ใน commit `e6f2e3e` (29 ธ.ค. 2026)** โดยแยก **Observed Edits** ออกจาก **Forward Estimates** อย่างชัดเจน

#### ก. Observed Edits (ข้อมูลที่สังเกตได้จริงจาก `git show --stat e6f2e3e` — `AEV-05`)
การเพิ่มฟิลด์เดียว (`transferRef`) ที่ไหลจากฐานข้อมูลถึงหน้าจอต้องแตะ **10 ไฟล์ (+554 / -59 บรรทัด)** across 6 layers:
1. **Schema & DDL (2 ไฟล์):**
   - [db/schema.ts](file:///c:/project_scansip/db/schema.ts#L112-L117): เพิ่มคอลัมน์ `transferRef: text("transfer_ref")` และ partial unique index `bill_payments_store_transfer_ref_unique(store_id, transfer_ref) WHERE transfer_ref IS NOT NULL` + unique indexes บน `staff` (`staff_user_id_unique`, `staff_store_email_unique`)
   - [drizzle/0014_transfer_ref_and_staff_guards.sql](file:///c:/project_scansip/drizzle/0014_transfer_ref_and_staff_guards.sql): SQL migration 13 บรรทัด พร้อม `SET LOCAL lock_timeout = '3s'` และ `statement_timeout = '30s'` *(**ข้อบกพร่องที่พบ:** ไม่ได้อัปเดต `drizzle/meta/_journal.json` และ `0014_snapshot.json` — `AFND-01`)*
2. **Shared Contract (1 ไฟล์):** [lib/billing.ts](file:///c:/project_scansip/lib/billing.ts#L15) เพิ่ม `transferRef?: string | null` ใน type `Bill["payments"]`
3. **API Write & Read Routes (3 ไฟล์):**
   - [app/api/bills/[id]/payment/route.ts](file:///c:/project_scansip/app/api/bills/%5Bid%5D/payment/route.ts#L13-L84): เพิ่ม `parseTransferRef()`, pre-check duplicate ใน transaction, insert `transferRef` และจับ `pgErrorCode(error) === "23505"` คืน `409`
   - [app/api/bills/route.ts](file:///c:/project_scansip/app/api/bills/route.ts#L95-L101): ส่ง `transferRef: transferRef ?? null` ใน `bill.payments`
   - [app/api/orders/[id]/route.ts](file:///c:/project_scansip/app/api/orders/%5Bid%5D/route.ts#L130-L139): สร้างแถว `bill_payments` พร้อม `transferRef: null` สำหรับ legacy settlement
4. **Client Hook & UI (3 ไฟล์):** [hooks/use-bills.tsx](file:///c:/project_scansip/hooks/use-bills.tsx#L38-L163) (state + input field + payload), [components/frontdesk-board.tsx](file:///c:/project_scansip/components/frontdesk-board.tsx#L149) และ [components/bill-board.tsx](file:///c:/project_scansip/components/bill-board.tsx#L83) (แสดงเลขอ้างอิงในประวัติรับเงิน — ต้องแก้ UI ซ้ำ 2 ไฟล์ + 2 โหมดใน `BillBoard`!)
5. **Tests (1 ไฟล์ + fixture):** [tests/business-logic-fixes.test.mjs](file:///c:/project_scansip/tests/business-logic-fixes.test.mjs) (+305 บรรทัด) และเพิ่มคอลัมน์ `transferRef` ใน mock schema ของ [tests/helpers.mjs](file:///c:/project_scansip/tests/helpers.mjs#L12)
6. **Compatibility Obligations ที่สังเกตได้:**
   - **Backward compatibility ของข้อมูลเก่า:** คอลัมน์เป็น `nullable` + partial unique index (`WHERE transfer_ref IS NOT NULL`) จึงไม่ชนกับใบเสร็จเก่าที่เป็น `NULL`
   - **Expand-and-contract ordering ที่เปราะบาง:** โค้ดใหม่ query `billPayments` ทุกคอลัมน์ผ่าน Drizzle `findMany` ทันที ทำให้ **ต้อง apply SQL `0014` ก่อน deploy โค้ดใหม่เสมอ** มิฉะนั้น `GET /api/bills` จะพังด้วย Postgres `42703` (`REPRO_D_MIGRATION_0014` ยืนยัน HTTP `500`) และโค้ดเก่าที่รันขนานกันระหว่าง rolling deploy จะยัง insert `transfer_ref = NULL` ได้ปกติ

#### ข. Forward Estimate (การประเมินแยกส่วน — ไม่ใช่การแก้ไขที่เกิดขึ้นจริง)
หากต้องการปิดความเสี่ยงของ `0014` และเพิ่มตัวเลือกให้ร้านบังคับกรอก `transferRef` ในอนาคต:
- **ขั้นที่ 1 (ปิด `AFND-01` — ประเมินต่ำ ~1–2 ชม.):** สร้าง `0014_snapshot.json` และลงทะเบียน `0014` ใน `drizzle/meta/_journal.json`, เพิ่มสคริปต์ `db:migrate` และเพิ่ม test ตรวจว่าจำนวน/ชื่อไฟล์ใน `drizzle/*.sql` ตรงกับ `_journal.json` ทุกครั้งใน CI
- **ขั้นที่ 2 (ถ้าเพิ่ม setting `requireTransferRef` ต่อร้าน — ประเมินปานกลาง):** ต้องแตะ `db/schema.ts` + migration ใหม่ (additive `boolean default false`), `lib/store-validation.ts`, `app/api/store/route.ts`, `app/api/bills/[id]/payment/route.ts`, `hooks/use-bills.tsx`, `app/dashboard/settings/page.tsx` และ `tests/helpers.mjs` — สังเกตว่าการไม่มี shared DTO schema ทำให้ต้องอัปเดต `tests/helpers.mjs` schema list ด้วยมือทุกครั้งที่เพิ่มคอลัมน์ DB

---

## 8. ARC05. BOUNDARIES — สัญญาข้อมูล, Client/Server Execution, Background Jobs และ Failure Domains

### 8.1 Serializable Contracts และ Client/Server Execution Boundaries
- **จุดแข็งที่ยืนยันแล้ว:**
  - `lib/request-body.ts` อ่าน stream แบบ bounded byte-by-byte ป้องกันการปลอมหรือละ `Content-Length` และใช้ค่าคงที่ `UPLOAD_BODY_BYTES` ร่วมกับ `next.config.ts` (`experimental.serverActions.bodySizeLimit`)
  - `lib/request-origin.ts` ตรวจ `Sec-Fetch-Site` + `Origin` เทียบ `Host` โดยไม่เชื่อ `X-Forwarded-Host`/`X-Forwarded-Proto`
  - ไม่มีไฟล์ `"use client"` ใด import `@/db` หรือโมดูล `server-only` (`ARC-C03`)
- **ช่องโหว่ของ Boundary ที่ยืนยันแล้ว:**
  1. **Missing `import "server-only"` (`AFND-05`):** `db/index.ts`, `utils/store.ts`, `utils/supabase/admin.ts`, `utils/supabase/server.ts`, และ `utils/supabase/middleware.ts` ไม่มี `import "server-only"` หากนักพัฒนาเผลอ import `utils/store.ts` (เช่น `DEFAULT_STORE_CATEGORIES`) ใน Client Component จะไม่ถูกหยุดด้วย boundary guard ทันทีแต่จะดึง `db/index.ts` และ `postgres` เข้า client build
  2. **Presentation Coupling ใน JSON API (`AFND-06`):** `GET /api/dashboard/stats` ส่ง `statusClass` เป็นคลาส Tailwind (`"bg-surface-container text-on-surface"`) และเวลาภาษาไทย (`"5 นาทีที่แล้ว"`); `GET /api/reports` ส่งสตริงราคาที่มี `฿` และ `heightPct` จน `lib/report-export.ts:20` ต้อง strip `฿,` กลับเป็นตัวเลขเพื่อส่งออก CSV
  3. **Browser Supabase Client รั่วอยู่ใน 2 จุดที่ไม่จำเป็น (`AFND-04`):** มีเพียง `components/dashboard-shell.tsx:64` และ `app/owner/onboarding/page.tsx:174` ที่ import `@/utils/supabase/client` เพียงเพื่ออ่านชื่อ/อีเมล/รูปโปรไฟล์ผู้ใช้ ทั้งที่ Server Component (`DashboardLayout` และ Server wrapper ของ onboarding) มีข้อมูล `user` และ `store` อยู่แล้ว
  4. **Redundant Proxy Execution (`AFND-04`):** `utils/supabase/middleware.ts` เรียก `supabase.auth.getUser()` บนทุก `/api/*` ยกเว้น `/api/customer/chat` เท่านั้น (`REPRO_C_PROXY` ยืนยัน `apiBills.getUserCalls=1`, `apiCustomerSession.getUserCalls=1`) ทั้งที่ทุก staff API handler เรียก `requireUser()` (`getUser()`) ซ้ำอีกรอบ และ customer API ใช้ QR Bearer token ไม่ใช้ Supabase Auth cookies; อีกทั้งเมื่อขาด `NEXT_PUBLIC_SUPABASE_URL` ตัว proxy คืน `200` (fail-open) แทนที่จะ fail-closed

### 8.2 Background Jobs และ Asynchronous Reconciliation
- **ข้อค้นพบสำคัญ (`AFND-03`, P1):** โครงการ **ไม่มีระบบ background job, queue หรือ cron schedule ใดเลย** (ไม่มี `vercel.json` `crons`, ไม่มี `/api/cron/*`, ไม่มี worker)
- ฟังก์ชัน [reconcileOrphanedUploads()](file:///c:/project_scansip/lib/storage-reconcile.ts#L20-L68) ถูกเขียนขึ้นใน `e6f2e3e` เพื่อแก้ปัญหาไฟล์ค้างจาก 2-step upload (`POST /api/upload` ที่ผู้ใช้ปิดหน้าก่อนบันทึก) หรือกรณี crash ระหว่าง `storage.upload` กับ `db.insert`/`db.update` แต่:
  1. มี **0 non-test callers** — ไม่เคยถูกรันใน production
  2. `storage.list("", { limit: 1000 })` และ `storage.list(folder.name, { limit: 1000 })` **ไม่มี loop pagination** (เมื่อร้านหรือไฟล์เกิน 1,000 จะมองไม่เห็นไฟล์ส่วนเกิน)
  3. โหลด URL อ้างอิงทั้งหมดจาก `menu_items` เข้าหน่วยความจำพร้อมกัน และเรียก `storage.remove(orphans)` ก้อนเดียวโดยไม่แบ่ง batch/chunk

### 8.3 การตามรอย Dependency ที่ไม่พร้อมใช้งาน (Unavailable Dependency Failure Domain & Recovery Boundary)

| Dependency ที่ล่ม/ไม่พร้อม | จุดแรกที่รับผลกระทบ | Failure Domain (ขอบเขตความเสียหาย) | พฤติกรรมที่ยืนยันได้ | Recovery Boundary & ช่องโหว่ |
| --- | --- | --- | --- | --- |
| **Google Gemini API** (503/timeout/ไม่มี key) | `lib/customer-ai.ts` → `POST /api/customer/chat` | **จำกัดเฉพาะหน้าต่างแชต AI** — ไม่กระทบเมนู ตะกร้า สั่งอาหาร ครัว หน้าร้าน หรือรับเงิน | `REPRO_E_AI_ISOLATION` (exit 0): chat คืน `503` + `X-Chat-Request-Id`; `POST /api/orders` คืน `201` ปกติ; กรณี 404/5xx สลับโมเดลสำรอง 1 ครั้งในกรอบ 20 วินาที (`maxDuration=45`, client timeout 55s) | **ดี:** กักขอบเขตสมบูรณ์; หมายเหตุ: หากล่มหลังตัดโควตาใน Tx #1 โควตาจะไม่คืน (ตั้งใจกัน abuse) |
| **Supabase PostgreSQL / Pooler** (unreachable / timeout / schema mismatch `42703`) | `db/index.ts` → `proxy.ts`, ทุก API route และ Server Actions | **ทั้งระบบหยุดทำงาน (Total Outage)** — ยกเว้นหน้า `/` ที่ catch error แล้วแสดง static landing พร้อม CTA `/owner/login` | `REPRO_C_PROXY` (exit 0): `proxy.ts` คืน `503` (`private, no-store`) บน protected pages (fail-closed); `REPRO_D_MIGRATION_0014`: ขาดคอลัมน์ `transfer_ref` ทำให้ `GET /api/bills` คืน `500` | **ปานกลาง:** ตะกร้าลูกค้ายังคงอยู่ใน `localStorage` พร้อม `requestId` เดิมให้ retry หลัง DB กลับมา; แต่ client polling ไม่มี exponential backoff (ยังคงยิงทุก 5/8/10 วินาทีขณะ DB ล่ม) |
| **Supabase Storage** (upload/delete error) | `POST /api/upload`, `POST /api/menu`, `updateMenuItem`, `PUT /api/store`, `deleteMenuItem` | **เฉพาะการอัปโหลด/ลบรูป** — การแก้ข้อความเมนู/ตั้งค่าร้านที่ไม่แนบรูปและเส้นทางสั่งอาหาร/รับเงินทำงานต่อได้ | Upload ล้มเหลวคืน `503`/`500` โดยโควตายังถูกตัด; Delete รูปเก่าล้มเหลวถูก catch ไม่ทำให้การบันทึก DB ล้มเหลว (ดี) | **จุดอ่อน (`AFND-03`):** หาก Storage upload สำเร็จแล้ว process ตายก่อน DB commit หรือ delete รูปเก่าล้มเหลว ไฟล์จะค้างถาวรเพราะไม่มี cron เรียก `reconcileOrphanedUploads` |
| **Supabase Auth / Missing Env Vars** | `proxy.ts` (`utils/supabase/middleware.ts`), `lib/auth.ts`, `app/auth/*` | **ทุกเส้นทางพนักงาน/เจ้าของร้านหยุดทำงาน**; ส่วนลูกค้า QR ยังใช้งานได้ **หาก** `proxy.ts` ไม่ค้างบน cookie เก่า | `REPRO_C_PROXY` (exit 0): เมื่อขาด `NEXT_PUBLIC_SUPABASE_URL` ตัว `proxy.ts` คืน `200` (fail-open) ก่อนไปชน error ใน `utils/supabase/server.ts` ของ Layout/API แทนการคืน `503` ที่ขอบระบบ | **จุดอ่อน (`AFND-04`):** ขาด env ทำให้ proxy fail-open; และถ้า Supabase Auth ช้า จะชะลอทุก staff API poll 2 เท่า (proxy + handler) |

---

## 9. ARC06. DEPLOYMENT MODEL — โครงสร้าง Process, ความเป็นเจ้าของสถานะ และ Scenario หลาย Instance / Restart

### 9.1 Process Topology เทียบกับ State Ownership
| โหนด / กระบวนการ (Process) | Runtime / Lifecycle | สถานะที่ถือครอง (State Ownership) | ความทนทานต่อ Restart / Multi-Instance |
| --- | --- | --- | --- |
| **Next.js Proxy (`proxy.ts`)** | Node.js runtime แยก invocation ตาม Next.js 16 (`proxy.md:19-20`) | ไม่มี business state; **เปิด `postgres-js` pool แยกของตัวเอง (`max: 10`)** | Stateless แต่เพิ่ม connection pool fan-out เมื่อขยายหลาย instance (`AFND-08`) |
| **Next.js App Server / Route Handlers** | Serverless Node.js Functions (inferred: Vercel); `maxDuration = 45` เฉพาะ `/api/customer/chat`, อื่น ๆ ใช้ค่าเริ่มต้นแพลตฟอร์ม | ไม่มี in-memory session/quota (`ARC-C13`); ถือเฉพาะ `postgres-js` pool (`max: 10`, `prepare: false`, `idle_timeout: 20`) | **ปลอดภัยด้านความถูกต้องของข้อมูล** (quota/locks อยู่ใน DB) แต่เสี่ยง pool exhaustion เมื่อ concurrency สูง (`AFND-08`) |
| **Supabase PostgreSQL + Supavisor (`:6543`)** | Managed persistent database + transaction pooler | Authoritative state ทั้งหมด: 10 ตาราง + `chat_rate_limits` + `pg_advisory_xact_lock` + `FOR UPDATE` | Single source of truth ข้าม instance; ข้อควรระวัง: `pg_advisory_xact_lock` ทำงานได้ถูกต้องกับ transaction pooler (`:6543`) เพราะปลดล็อกเมื่อจบ transaction |
| **Supabase Storage (`menu-photos`, `restaurant-logos`)** | Managed object store (public read) | ไฟล์รูปภาพ | ทนทานต่อ app restart แต่ขาด async orphan GC (`AFND-03`) |
| **Browser Client** | อุปกรณ์ลูกค้า / iPad หน้าร้าน / จอครัว | ตะกร้า (`scansip-cart:v1:*`), ธีม (`scansip-theme`), เสียงเตือน, React state, Polling timers | รอดการรีเฟรชหน้า (ตะกร้า + `requestId`); แชต AI อยู่ใน RAM และหายเมื่อรีเฟรช (ตามเจตนาใน `docs/demo-features.md`) |

### 9.2 Walkthrough: Scenario เมื่อมี Instance ที่ 2 (Horizontal Scaling) และเมื่อ Process Restart
1. **Scenario A — เพิ่ม Instance ที่ 2 (2+ Concurrent Serverless Instances):**
   - **สิ่งที่ทำงานได้ถูกต้อง:**
     - ลูกค้ากดส่งออเดอร์ซ้ำด้วย `requestId` เดียวกันตกคนละ instance → ทั้งสองเข้า `db.transaction` ล็อก `stores → tables` เรียงคิวกัน + มี unique index `orders_request_key_unique` จึงคืนออเดอร์เดิมไม่เบิ้ล
     - โควตาออเดอร์/อัปโหลด/แชต AI ถูกเก็บในตาราง `chat_rate_limits` พร้อม `pg_advisory_xact_lock` → นับรวมข้าม instance ตรงกัน
     - การรับเงินพร้อมกันจาก 2 iPad ตกคนละ instance → ล็อก `stores → tables → orders` ตัวที่สองเจอ `expectedOrderIds`/`expectedTotalCents` เปลี่ยนแล้วตอบ `409`
   - **ความเสี่ยงที่เกิดขึ้นจริงจากสถาปัตยกรรมปัจจุบัน:**
     - **Connection Pool Multiplication (`AFND-08`):** `db/index.ts:17` ตั้ง `max: 10` ใน production (และ `globalForDb` ไม่ถูก cache ใน production แม้ Node module cache จะแชร์ภายใน bundle เดียว แต่ `proxy.ts` และ Route Handlers แยก invocation/bundle กัน) หากมี 10 warm instances + proxy containers จะเปิด connection ได้ถึง `100+` connections พร้อมกัน กดดันโควตา connection ของ Supabase tier เริ่มต้น
     - **Auth Rate & Latency Fan-Out (`AFND-04`):** iPad หน้าร้าน 1 เครื่องยิง 3 polling endpoints (`5s`, `8s`, `10s` = ~25.5 req/min) → ทุกคำขอผ่าน `proxy.ts` (`getUser()`) + Route Handler (`getUser()` + `getAccessForUser()`) = **~51 Supabase Auth round-trips/นาที/เครื่อง** เมื่อขยายร้านและอุปกรณ์พร้อมกันจะกลายเป็นคอขวดก่อน DB
     - **Rolling Deployment / Version Skew (`AFND-01`):** ระหว่าง deploy เวอร์ชัน `e6f2e3e` หากโค้ดใหม่ขึ้นก่อนรัน `0014` ด้วยมือ (เพราะ `_journal.json` ไม่มี `0014`) instance ใหม่ทุกตัวจะพัง HTTP `500` บน `/api/bills` และ `/api/bills/[id]/payment` ทันที
2. **Scenario B — Process Restart / Cold Start / Mid-Request Crash:**
   - **Restart ปกติ:** ไม่มี in-memory session หรือ rate limit ที่หาย; ลูกค้า/พนักงานที่ polling อยู่จะฟื้นตัวในรอบ poll ถัดไป (5–10 วินาที) โดยอัตโนมัติ
   - **Crash กลางคันระหว่าง Multi-System Write (Storage → DB):** ใน `POST /api/menu` และ `updateMenuItem` หาก instance ถูก kill/OOM/timeout หลัง `storage.upload()` สำเร็จแต่ก่อน `db.insert`/`db.update` (หรือหลัง `db.update` ก่อน `deleteStorageFile`) ไฟล์รูปจะค้างใน Storage ตลอดกาลเพราะ `reconcileOrphanedUploads` ไม่ได้ถูกตั้งเวลาทำงาน (`AFND-03`)
   - **Crash กลางคันระหว่าง Gemini Call (`POST /api/customer/chat`):** Tx #1 ตัดโควตาไปแล้ว, client รอครบ 55s หรือได้ HTTP 504 จาก Vercel gateway แล้วแสดงข้อความให้ลูกค้ากดส่งใหม่พร้อมเก็บคำถามเดิมไว้ (recovery boundary ชัดเจน)

---

## 10. ARC07. MAINTAINABILITY — การประเมิน DRY, SOLID, KISS, YAGNI และต้นทุนการบำรุงรักษา

### 10.1 การประเมินผ่านหลักฐานและภาระงานนักพัฒนา (Concrete Developer Effort)
| หลักการ | หลักฐานที่วัดได้ในซอร์ส (`AEV-02`, `AEV-08`, `AEV-09`) | ภาระงานจริงที่เกิดขึ้นกับนักพัฒนา |
| --- | --- | --- |
| **DRY** | • `Math.round(Number(...) * 100)` ซ้ำใน **9 ไฟล์**<br>• การเลื่อนเวลาไทย `+ 7 * 60 * 60 * 1000` ซ้ำใน **4 ไฟล์**<br>• รูปแบบ polling guard (`pendingRead` + `version` + `mounted`) ซ้ำใน **5 ไฟล์** (`use-floor`, `use-bills`, `use-service-requests`, `order-board`, `customer-session-panel`)<br>• `PRIVATE_HEADERS = { "Cache-Control": "private, no-store" }` ซ้ำใน **27 ไฟล์**<br>• `formatSlug` / slug regex ซ้ำใน **3 ไฟล์** (`settings`, `onboarding`, `store-validation`)<br>• UUID regex ซ้ำใน **7 ไฟล์** (บางไฟล์เป็น `[0-9a-f-]{36}` แบบหลวม บางไฟล์เป็น strict 8-4-4-4-12) | จาก commit `e6f2e3e` พบว่าเมื่อแก้ bug floating-point หรือเพิ่ม `transferRef` ต้องตามไล่แก้ซ้ำหลายจุด (`dashboard/stats`, `reports`, `bills-server`, `customer-session-view`; และแก้ UI แสดงผล `transferRef` ทั้ง `frontdesk-board.tsx` และ `bill-board.tsx`) และเคยเกิด bug polling overlap ซ้ำถึง 4 หน้าพร้อมกันใน `docs/review-2026-10-27.md` |
| **SOLID** | • **SRP Violation:** หน้า Client ขนาดมหึมาผสม state, fetch, validation, modal และ JSX ในไฟล์เดียว: `app/r/[storeSlug]/table/[tableNumber]/page.tsx` (**912 LOC**), `app/dashboard/menu/page.tsx` (**665 LOC**), `app/dashboard/settings/page.tsx` (**533 LOC**), `app/owner/onboarding/page.tsx` (**526 LOC**), `app/dashboard/page.tsx` (**497 LOC**), `EditMenuItemModal.tsx` (**425 LOC**)<br>• **DIP Violation:** Route handlers และ Actions เรียก `db`, `createAdminClient().storage` และ `createClient()` ตรงโดยไม่มี adapter ทำให้ `tests/helpers.mjs` ต้องจำลอง Drizzle AST ด้วย in-memory `vm` + monkey-patch module loader | การแก้ UI หรือเพิ่มฟิลด์ในหน้าลูกค้า (912 LOC) หรือหน้าเมนู (665 LOC) มีความเสี่ยง regression สูงและรีวิว PR ยาก; ทุกครั้งที่เพิ่มคอลัมน์หรือ operator ใหม่ใน Drizzle ต้องอัปเดต `tests/helpers.mjs` ตามไปด้วย |
| **KISS** | • จุดที่ดี: การแยก pure functions ใน `lib/table-board.ts`, `lib/permissions.ts`, `lib/customer-qr.ts`, `lib/customer-cart.ts`, `lib/receipt-report.ts` อ่านง่ายและทดสอบได้เร็ว<br>• จุดที่ซับซ้อนเกินจำเป็น: `hooks/use-bills.tsx` ผสม data-fetching hook เข้ากับ JSX ของ 2 Modal Dialogs (`dialogs`); และ 2 transport ซ้อนทับกัน (REST API + Server Actions) สำหรับ entity เดียวกัน (Menu และ Store) | นักพัฒนาใหม่ต้องคอยเช็กว่า mutation ไหนใช้ Server Action (`updateMenuItem`, `deleteMenuItem`, `createStoreOnboarding`) และ mutation ไหนใช้ REST (`POST /api/menu`, `PATCH /api/menu/[id]`, `PUT /api/store`) |
| **YAGNI & Dead Surface** | • UI ที่ไม่มี route ใดเรียกใช้จริง: `components/service-request-board.tsx` (122 LOC), `BillBoard` โหมด `live` (~60 LOC), `OrderBoard` โหมด `frontdesk`<br>• Server Action / API ที่ 0 UI callers: `getCurrentOwnerStore` (`owner-auth.ts:88`), `POST /api/store`, `GET/DELETE /api/menu/[id]`, `action: "renew_qr"` (`api/tables`)<br>• Unwired job: `lib/storage-reconcile.ts` (69 LOC, 0 callers)<br>• Unused schema enums: `table_status = "reserved"`, `payment_status = "refunded"`, `staff_role = "manager"` | โค้ดที่ไม่ถูกเรียกใน production ยังต้องถูกแก้ตามทุกครั้งที่มีการเปลี่ยนสัญญา (เช่น `e6f2e3e` ต้องแก้ `BillBoard` ทั้งโหมด `history` และ `live` ที่ไม่มีผู้ใช้จริง และแก้ `tests/service-panels.test.mjs` สำหรับ `ServiceRequestBoard`) |

### 10.2 เปรียบเทียบต้นทุนการบำรุงรักษา: โค้ดปัจจุบัน vs Small Extraction vs Structural Rewrite

| มิติการเปรียบเทียบ | 1. คงโค้ดปัจจุบัน (Status Quo) | 2. Small Targeted Extraction *(แนะนำ)* | 3. Structural Rewrite (รื้อแยก BFF / Monorepo / Clean Arch เต็มรูป) |
| --- | --- | --- | --- |
| **ขอบเขตงาน (Effort)** | 0 วัน | ~3–5 วันทำงาน (ทำเป็น PR ย่อยทีละชั้นได้) | ~3–6 สัปดาห์ + ต้องเขียน test suite 459 กรณีใหม่เกือบทั้งหมด |
| **ผลต่อการเพิ่มฟีเจอร์ถัดไป** | ทุกฟีเจอร์ใหม่ยังต้องแก้ซ้ำทั้ง REST + Action + 2 UI views + `helpers.mjs` | ลดจุดแก้ซ้ำเหลือ 1 service/helper ต่อกฎ; ลบ dead UI ~200+ LOC และตัด cycle/reverse edges | สถาปัตยกรรมสะอาดมาก แต่ over-engineered สำหรับขนาดทีมและขอบเขตคาเฟ่ 1–15 โต๊ะ |
| **รายการสกัดขนาดเล็กที่คุ้มค่า** | — | 1) `lib/money.ts` + `lib/bangkok-time.ts` + `lib/http.ts` (`PRIVATE_HEADERS`, UUID)<br>2) `lib/services/menu.ts` & `store.ts` (ตัด reverse edge + แก้ dual divergence)<br>3) `hooks/use-polled-resource.ts` รวม `pendingRead`/`version` guard<br>4) ย้าย `MenuItem`/`Category` types ออกจาก `page.tsx` + ลบ `BillBoard` live/`ServiceRequestBoard`<br>5) ส่ง props `store`/`user` จาก `DashboardLayout` ลง `DashboardShell` | แยกเป็น Hexagonal/Repository + tRPC/OpenAPI + Realtime WebSocket + separate worker service |
| **ความเสี่ยง Regression & Rollback** | ต่ำทันที แต่สะสม bug divergence สูงขึ้นเรื่อย ๆ | **ต่ำมาก** — รักษา URL, DB schema และ test 459 ข้อเดิมไว้ทั้งหมด; rollback ได้ราย PR | **สูงมาก** — เสี่ยงทำลาย invariant การล็อกบิล/โควตา/idempotency ที่ผ่านการทดสอบมาแล้ว 459 กรณี |

---

## 11. ARC08. DECISION RECORD — การเปรียบเทียบกับ ADRs/Onboarding และร่าง ADR-001

### 11.1 การเปรียบเทียบ Implementation กับ ADRs, Tests และ Onboarding Instructions
1. **ไม่มี Formal ADR Repository (`AFND-07`):** ในบรรดาไฟล์ Markdown ทั้ง 26 ไฟล์ ไม่มีโฟลเดอร์ `docs/adr/` หรือเอกสาร Decision Record ที่สรุปบริบท ทางเลือกที่ตัดออก และจุดย้อนกลับ ทำให้เหตุผลสำคัญ (เช่น ทำไมจึงเลือก polling แทน Supabase Realtime, ทำไมปิด Data API ทั้งหมด, ทำไมใช้ `chat_rate_limits` เก็บ write quota, ทำไมมีทั้ง REST และ Server Actions) ถูกฝังกระจัดกระจายในไฟล์ review/troubleshooting ลงวันที่ต่างกัน
2. **ความคลาดเคลื่อนของ Onboarding (`README.md` vs HEAD `e573aa7`):**
   - `README.md:52` ระบุ `"14 versioned SQL migrations"` แต่ใน `drizzle/` มี 15 SQL files (`0000`–`0014`) โดย 14 ไฟล์อยู่ใน `_journal.json` และ `0014` หลุดจาก journal
   - `README.md:55` ระบุ `"435 automated tests"` แต่ผลรันจริง `npm test` คือ **459 tests** ใน 43 ไฟล์
   - `README.md:88` สอน onboarding ด้วย `npm run db:push` ขณะที่ไม่มีสคริปต์ `db:migrate` ใน `package.json` ซึ่งไม่ตรงกับการใช้ versioned SQL migrations (`drizzle/0000`–`0014`) บน production
   - `README.md:62` วาดผัง `Owner dashboard → Server Actions → API` ซึ่งขัดกับซอร์สจริงที่ Owner dashboard เรียก REST API โดยตรงเป็นส่วนใหญ่ และ `app/api` กลับ import `app/actions`
3. **ความสอดคล้องของ Tests:** ชุดทดสอบใน `tests/*.test.mjs` แข็งแรงมากด้าน business invariant (459/459 ผ่าน) แต่ยังยึดติดกับ dead UI (`ServiceRequestBoard`, `BillBoard` live) และใช้ custom VM mock ใน `tests/helpers.mjs` ที่ต้องบำรุงรักษา schema list ด้วยมือ ทำให้ไม่จับ Drizzle `_journal.json` desync

### 11.2 ร่าง Decision Record (ADR-001)

> **ADR-001: รวมศูนย์ Write Domain Services ใต้ `lib/services/`, บังคับทิศทาง Transport แบบทางเดียว และคุมความสอดคล้องของ Drizzle Migration Journal**
>
> - **สถานะ (Status):** Proposed (29 ธันวาคม 2026)
> - **บริบท (Context):** ปัจจุบันกฎแก้ไขเมนูและสร้างร้านถูกแยกอยู่ระหว่าง `app/actions/*` และ `app/api/*` จนเกิดพฤติกรรมขัดแย้ง (`REPRO_A`, `REPRO_B`), มี reverse dependency `app/api → app/actions`, และ migration `0014` ถูกเขียนแยกจาก `drizzle/meta/_journal.json` จนเสี่ยงทำให้ `GET /api/bills` ล่ม HTTP `500` หาก deploy ผ่าน migrator (`REPRO_D`)
> - **ทางเลือกที่พิจารณา (Alternatives):**
>   1. *คงโครงสร้างคู่ REST + Server Actions ตามเดิมและเขียนเอกสารเตือนนักพัฒนา:* ไม่แก้สาเหตุรากเหง้า ความเสี่ยง divergence และ journal drift ยังคงเกิดซ้ำได้
>   2. *รวมทุก mutation มาใช้ REST API อย่างเดียวและลบ Server Actions ทั้งหมด:* สะอาดที่สุดด้าน transport แต่ต้องแก้ฝั่ง UI (`EditMenuItemModal`, `menu/page.tsx`, `owner/onboarding/page.tsx`, `owner/login/page.tsx`) และปรับชุดทดสอบจำนวนมาก
>   3. *(แนะนำ) แยก Domain Services ไว้ที่ `lib/services/` + บังคับให้ทั้ง `app/api/*` และ `app/actions/*` เป็น thin transport wrappers ที่เรียก `lib/services/*` ทางเดียว + เพิ่ม CI guard ตรวจ `drizzle/meta/_journal.json`:* แก้สาเหตุรากเหง้าโดยคง client transport เดิมที่ใช้งานได้ดีอยู่แล้ว
> - **ข้อแลกเปลี่ยน (Tradeoffs):**
>   - *ข้อดี:* Single source of truth สำหรับ validation, DB transaction และ Storage cleanup; ตัด reverse import `app/api → app/actions`; ป้องกัน `POST /api/store` เรียก `getUser()` ซ้ำและกลืน status `409`; ป้องกัน migration หลุด journal ใน CI
>   - *ข้อเสีย:* เพิ่มชั้น indirection 1 ชั้น (`lib/services/*`) และต้องรักษาทั้ง REST + Server Action wrappers สำหรับ endpoints ที่ยังมีผู้ใช้ (หรือค่อย deprecate endpoints ที่ไม่มี UI caller เช่น `POST /api/store` และ `DELETE /api/menu/[id]` ในขั้นถัดไป)
> - **ลำดับการย้าย (Migration Sequence):**
>   1. ซิงก์ `drizzle/0014` เข้า `_journal.json` + สร้าง `0014_snapshot.json` + เพิ่ม `db:migrate` และ test ตรวจ journal/SQL parity ใน CI
>   2. สร้าง `lib/services/menu.ts` (รวม `updateMenuItemCore`, `deleteMenuItemCore` พร้อม `import "server-only"`) ให้ทั้ง `app/actions/menu.ts` และ `app/api/menu/[id]/route.ts` เรียกใช้ และย้าย `MenuItem`/`Category` types ไปที่ `lib/menu-fields.ts`
>   3. สร้าง `lib/services/store.ts` (รวม `createStoreCore` ที่ throw `AccessError` พร้อม status code จริง เช่น `409`) ให้ `app/actions/owner-auth.ts` และ `app/api/store/route.ts` เรียกใช้โดยเรียก `requireUser()` เพียงครั้งเดียว
>   4. เพิ่ม ESLint `no-restricted-imports` ห้าม `app/api/**` import จาก `@/app/actions/*` และห้าม `components/**` import จาก `@/app/*`
> - **จุดย้อนกลับ (Reversal Point):** แต่ละขั้นใน 1–4 เป็น additive/internal refactor ที่ไม่เปลี่ยน HTTP URL, payload หลัก หรือ DB schema จึงสามารถ `git revert` ราย commit ได้ทันทีโดยไม่กระทบข้อมูล production (ยกเว้นหลังรัน `0014` บน DB แล้ว ให้คงคอลัมน์ `transfer_ref` ไว้แบบ additive และ revert เฉพาะโค้ดแอป)

---

## 12. ARC09. TECHNICAL DEBT AND PORTABILITY — หนี้ทางเทคนิค การผูกติดผู้ให้บริการ และทางเลือกย้ายระบบ

### 12.1 หนี้ทางเทคนิคที่ผูกโยงกับภาระงานและเหตุการณ์จริงในประวัติโครงการ
| รายการหนี้ทางเทคนิค | หลักฐานภาระงาน / เหตุการณ์จริงที่เคยเกิด | ความเสี่ยง/ต้นทุนสะสม |
| --- | --- | --- |
| **1. ขาด Migration Automation & Journal Check (`AFND-01`)** | ใน `e6f2e3e` ต้องเขียน `0014` ด้วยมือและคอมเมนต์เตือนให้ apply ก่อน deploy; ใน `docs/customer-qr-expiry.md` และ `docs/roles-and-kitchen.md` ต้องย้ำเตือนห้ามรัน migration ซ้ำด้วยมือ | เสี่ยง production outage HTTP `500` ทุกครั้งที่มี schema change และ `drizzle-kit generate` รอบถัดไปจะสร้าง DDL ซ้ำ |
| **2. Unwired Storage Orphan Cleanup (`AFND-03`)** | เกิดปัญหาไฟล์ค้างซ้ำ 2 รอบใน `review-2026-10-26-postdeploy.md` และ `review-2026-10-27.md`; แก้ด้วยการเพิ่ม `lib/storage-reconcile.ts` ใน `e6f2e3e` แต่ยังไม่ผูก cron | ค่าพื้นที่ Storage โตเงียบ ๆ จากการอัปโหลดแล้วไม่บันทึกหรือ crash ระหว่าง Upload→DB |
| **3. Polling Architecture + Double Auth Overhead (`AFND-04`, `AFND-08`)** | เคยเกิด bug polling overlap ใน 4 หน้าจอ (`review-2026-10-27.md`) และปัญหาแชทช้าเพราะ middleware เรียก `getUser()` (`chatbot-troubleshooting.md`) แต่แก้ข้าม auth เฉพาะ `/api/customer/chat` | เมื่อร้านโตหรือมีหลาย iPad พร้อมกัน Auth/DB request fan-out และ connection pool (`max: 10` แยกต่อ bundle) จะเป็นคอขวดหลัก |
| **4. Monolithic Client Pages + Dead UI (`AFND-09`)** | `AI-CODE-AUDIT.md` พบว่า dead UI (`ServiceRequestBoard`, `BillBoard` live) ทำให้เทสต์ลวงและกินแรงแก้ทุกครั้งที่เปลี่ยนบิล (เช่น `e6f2e3e` ต้องแก้ทั้ง 2 บอร์ด) | เพิ่มเวลาแก้ฟีเจอร์และโอกาสเกิด bug แบบ `FND-01`/`FND-02` ในอดีต |
| **5. Persisted Provider URLs & Scattered SDK Calls (`AFND-10`)** | 6 ไฟล์เรียก `createAdminClient().storage` ตรง, 11 ไฟล์ hardcode bucket/URL path, 3 หน้าจอ hardcode `project-scansip.vercel.app`, DB เก็บเต็ม URL `https://<project>.supabase.co/...` | ย้ายโปรเจกต์ Supabase, เปลี่ยนโดเมน หรือเปลี่ยน Storage เป็น S3/R2 จะต้องทำ DB URL migration + แก้หลายไฟล์พร้อมกัน |

### 12.2 แผนที่การผูกติดผู้ให้บริการ (Provider Lock-In & Portability Surface — `AEV-09`)
| ผู้ให้บริการ / แพลตฟอร์ม | จำนวนไฟล์ที่ผูกติด | API / รูปแบบข้อมูล / Operational Dependency ที่จำกัดความสามารถในการย้าย | ระดับความยากในการย้าย |
| --- | ---: | --- | --- |
| **Next.js 16 (App Router / Actions / `proxy.ts`)** | 75 ไฟล์ | File-based routing, `NextRequest`/`NextResponse`, `"use server"`, `revalidatePath`, `next/headers`, `next/font/local` | **สูงมาก** (Framework core — ย้ายได้เฉพาะเมื่อเปลี่ยนเฟรมเวิร์ก) |
| **Supabase Auth (`@supabase/ssr`, `@supabase/supabase-js`)** | 20 ไฟล์ | Cookie session handling, `exchangeCodeForSession`, `signInWithOAuth`, `auth.users.id` UUID อ้างอิงใน `stores.owner_id`, `staff.user_id`, `bill_payments.received_by`, `orders.cancelled_by` | **สูง** (UUID ของผู้ใช้ผูกกับคอลัมน์ audit/ownership ใน DB) |
| **Supabase Storage** | 11 ไฟล์ | `createAdminClient().storage`, path `/storage/v1/object/public/<bucket>/`, bucket limits ตั้งนอก repo (`updateBucket`), และ **DB เก็บเต็ม public URL** | **ปานกลาง–สูง** (ง่ายขึ้นมากหากเปลี่ยนเก็บเป็น relative key + adapter) |
| **PostgreSQL-specific SQL** | 14 ไฟล์ | `pg_advisory_xact_lock`, `hashtextextended`, `FOR UPDATE`/`FOR SHARE`, `pgErrorCode` (`23505`, `22P02`), `enableRLS()`, `rls_auto_enable()` (`0012`), partial unique indexes | **ปานกลาง** (ย้ายข้าม Postgres host เช่น Neon/RDS/Cloud SQL ง่ายมาก; ย้ายออกนอก Postgres ยากมาก) |
| **Vercel Platform** | 7 ไฟล์ | `export const maxDuration = 45`, `UPLOAD_BODY_BYTES` ใต้เพดาน 4.5 MB, สตริง hardcode `project-scansip.vercel.app` ใน 3 หน้า UI | **ต่ำ** (ย้ายไป Node.js container/Cloud Run/Railway ได้ง่ายหลังถอด hardcoded hostname และปรับ pool/timeouts) |
| **Google Gemini REST API** | 2 ไฟล์ | `generativelanguage.googleapis.com`, `thinkingConfig`, `responseFormat` JSON schema, `GEMINI_MODEL`/`GEMINI_FALLBACK_MODEL` | **ต่ำมาก** (กักอยู่ใน `lib/customer-ai.ts` ไฟล์เดียวแล้ว — ยอดเยี่ยม!) |
| **Thailand Business Locale** | 18 ไฟล์ | `UTC+7` (`7 * 60 * 60 * 1000`), `Asia/Bangkok`, บังคับ `THB`, PromptPay EMVCo (`A000000677010111`) | **ปานกลาง** (เหมาะกับตลาดเป้าหมายปัจจุบัน หากขยายต่างประเทศต้องแยก timezone/currency config) |

### 12.3 เปรียบเทียบทางเลือก: อยู่ต่อ (Stay) vs แยก Boundary (Extract) vs ย้ายแพลตฟอร์ม (Migrate)
> **สมมติฐานที่เปิดเผย (Explicit Assumptions):** ฐานข้อมูลปัจจุบันยังเป็นขนาดร้านคาเฟ่ขนาดเล็ก–กลาง (ตาม `docs/security-maintenance.md` ระบุขนาดตาราง ~8 KiB ในช่วงตรวจ), ทีมพัฒนามีขนาดเล็ก (1–3 คน), และไม่มีข้อกำหนดทางกฎหมายหรือราคาที่บังคับให้ออกจาก Vercel/Supabase ในทันที จึง **ไม่ประดิษฐ์ตัวเลขงบประมาณหรือชั่วโมงที่ไม่มีข้อมูลรองรับ**

| มิติเปรียบเทียบ | 1. อยู่ต่อบน Stack เดิม (Stay) | 2. แยก Boundary เฉพาะจุดเสี่ยง (Extract Boundary) *(แนะนำ)* | 3. ย้ายแพลตฟอร์ม (Migrate: เช่น Supabase → AWS RDS+S3+Cognito / Self-host Docker) |
| --- | --- | --- | --- |
| **การถ่ายโอนข้อมูล (Data Transfer)** | ไม่มี | ไม่มีทันที (เก็บ object key ใหม่แบบ backward-compatible คู่กับ URL เก่า) | ต้องทำ `pg_dump`/`pg_restore` (ลบ/ข้าม `0012` Supabase-only RLS event trigger), sync image objects จาก 2 buckets ไป S3/R2, และ **rewrite ทุกแถว `stores.logo_url` + `menu_items.image_url`** + map `auth.users.id` ใหม่ |
| **ความเข้ากันได้ (Compatibility)** | 100% ตามปัจจุบัน แต่ยังติดปัญหา `project-scansip.vercel.app` และ URL ผูก project ref | 100% backward-compatible: `StorageAdapter` รองรับทั้ง legacy full URL และ relative key; ใช้ `APP_ORIGIN` แทน hardcoded host | ต้องแก้โค้ดอย่างน้อย 20–31 ไฟล์ (Auth + Storage + Pooler + Hosting) และเปลี่ยน OAuth Redirect URL ใน Google Cloud Console |
| **Downtime** | ไม่มี (เว้นแต่ deploy พลาดจาก `AFND-01`) | ไม่มี (deploy แบบ additive) | มี maintenance window ระหว่าง freeze writes → dump/restore DB → cutover DNS/OAuth (หลีกเลี่ยงไม่ได้หากไม่ตั้ง logical replication) |
| **การฝึกอบรมทีม (Retraining)** | ไม่มี | ต่ำมาก (เรียนรู้เฉพาะ interface `lib/services/*` และ `lib/storage-adapter.ts`) | สูง (ต้องดูแล DB backup, connection pooler, Auth provider, CDN/bucket policies, SSL และ container ops เอง) |
| **ต้นทุนการย้อนกลับ (Reversal Cost)** | N/A | **ต่ำมาก** — revert ราย PR ได้โดยไม่มี data migration | **สูงมาก** — หลังลูกค้า/พนักงานสร้างออเดอร์หรือ login บนระบบใหม่แล้ว ต้อง sync ข้อมูลย้อนกลับและเปลี่ยน OAuth/DNS คืน |
| **คำแนะนำเชิงกลยุทธ์** | เหมาะเฉพาะช่วงเร่งด่วนหลังปิด `AFND-01`–`AFND-04` | **คุ้มค่าที่สุด:** คง Postgres + Vercel + Supabase ต่อไป แต่หุ้ม Storage ด้วย adapter, ถอด hardcoded domain, และย้าย Browser Supabase Auth ออกจาก UI | ยังไม่คุ้มค่าในระยะปัจจุบัน ยกเว้นเกิดข้อจำกัดด้านราคา/compliance หรือย้ายไป Postgres-compatible host ที่คง Drizzle + RLS ไว้ได้ |

---

## 13. รายละเอียดข้อค้นพบที่ยืนยันแล้ว (Confirmed Findings Grouped by Root Cause)

> **สรุปตามระดับความรุนแรง:** `P0 = 0`, `P1 = 4` (`AFND-01`–`AFND-04`), `P2 = 6` (`AFND-05`–`AFND-10`), `P3 = 0` — รวม **10 รายการ** (แยกจาก Case IDs และ Evidence IDs อย่างชัดเจน)

### ระดับ P1 — Major Impact (4 รายการ)

#### `AFND-01` (P1) — Drizzle Migration Journal & Snapshot Desync สำหรับ Migration `0014` เสี่ยงระบบบิลล่มตอน Deploy
- **Root Cause:** `drizzle/0014_transfer_ref_and_staff_guards.sql` ถูกเขียนด้วยมือใน commit `e6f2e3e` โดยไม่ลงทะเบียนใน `drizzle/meta/_journal.json` และไม่สร้าง `drizzle/meta/0014_snapshot.json` ขณะที่โค้ด runtime (`GET /api/bills`, `POST /api/bills/[id]/payment`) อ้างคอลัมน์ `transfer_ref` ทันทีผ่าน `db/schema.ts`
- **Affected Journey:** หน้าร้านดูบิล/รับเงิน (`/frontdesk`, `/frontdesk/orders`, `/dashboard/orders`) และขั้นตอน DB migration ของทีมพัฒนา
- **Business Impact:** หาก deploy โค้ดนี้โดยใช้ Drizzle migrator หรือยังไม่ได้รัน `0014` ด้วยมือ ระบบอ่านบิลและรับเงินทั้งร้านจะล้มเหลวด้วย HTTP `500` (Postgres `42703`) และครั้งถัดไปที่รัน `npm run db:generate` จะได้ migration ซ้ำซ้อน
- **Evidence & Safe Reproduction:** `ARC-C07`, `AEV-05`, `AEV-15` — `REPRO_D_MIGRATION_0014` (exit 0) ยืนยัน `sqlFileCount=15`, `journalEntryCount=14`, `unregisteredSqlFiles=["0014_transfer_ref_and_staff_guards.sql"]` และ `billsStatusWithout0014=500`
- **Confidence:** High (ยืนยันจากไฟล์จริง + reproduction)
- **Smallest Proposed Correction:** สร้าง `drizzle/meta/0014_snapshot.json` และเพิ่ม entry `idx: 14` (`0014_transfer_ref_and_staff_guards`) ใน `drizzle/meta/_journal.json`, เพิ่มสคริปต์ `"db:migrate": "drizzle-kit migrate"` ใน `package.json` และเพิ่ม unit test ตรวจว่าไฟล์ `drizzle/*.sql` ทุกไฟล์ต้องตรงกับ `_journal.json` 1:1
- **Measurable Retest:** รัน `npx drizzle-kit check` / test ตรวจ parity ระหว่าง `drizzle/*.sql` กับ `_journal.json` ให้ผ่าน (0 unregistered files) และตรวจบน staging DB ว่ารัน migration ซ้ำแบบ idempotent แล้ว `GET /api/bills` คืน `200`

#### `AFND-02` (P1) — ความเป็นเจ้าของกฎธุรกิจแตกกระจาย, Dual Entry Points ให้ผลขัดแย้ง และ Reverse Edge `app/api → app/actions`
- **Root Cause:** ไม่มี Domain Service Layer กลาง ทำให้กฎแก้ไขเมนู (`updateMenuItem` vs `PATCH /api/menu/[id]`) และสร้างร้าน (`createStoreOnboarding` vs `POST /api/store`) แยกอยู่ 2 transport ที่ดูแลไม่เท่ากัน และ `app/api` import `"use server"` actions ย้อนทิศทาง
- **Affected Journey:** เจ้าของร้านแก้ไข/ลบรูปเมนู (`/dashboard/menu`) และสร้างร้านผ่าน API/Onboarding (`/owner/onboarding`, `/api/store`)
- **Business Impact:** 1) การเปลี่ยน/ลบรูปผ่าน `PATCH /api/menu/[id]` ทิ้งไฟล์รูปเดิมค้างใน Storage และไม่คืน `category`; 2) `POST /api/store` คืน HTTP `200` แทนที่จะปฏิเสธเมื่อมีร้านแล้ว, กลืน HTTP `409`/DB error เป็น `400`, และยิง `supabase.auth.getUser()` ซ้ำ 2 รอบต่อคำขอ; 3) เพิ่มโอกาสที่การแก้กฎในอนาคตจะตกหล่นอีกทางเข้าหนึ่ง
- **Evidence & Safe Reproduction:** `ARC-C01`, `ARC-C02`, `ARC-C05`, `ARC-C06`, `AEV-02`, `AEV-03`, `AEV-04`, `AEV-12`, `AEV-13` — `REPRO_A_MENU_EDIT` (exit 0) และ `REPRO_B_STORE_CREATE` (exit 0)
- **Confidence:** High (ยืนยันด้วยการรัน handler/action จริงทั้ง 2 คู่)
- **Smallest Proposed Correction:** สกัด `lib/services/menu.ts` และ `lib/services/store.ts` (ใส่ `import "server-only"`) ให้ทั้ง `app/actions/*` และ `app/api/*` เรียกใช้เป็น thin wrapper ทางเดียว; ให้ `PATCH /api/menu/[id]` ใช้ logic ลบรูปเก่า/คืน `category` เดียวกัน และให้ `POST /api/store` คืน status code จริง (`409`/`500`) โดยเรียก `requireUser()` เพียงครั้งเดียว
- **Measurable Retest:** รัน test เปรียบเทียบทั้งสอง entry points ยืนยัน: `PATCH /api/menu/[id]` ลบรูปเก่าและคืน `category`; `POST /api/store` คืน `409` เมื่อ slug ซ้ำและเรียก `getUser()` = `1` ครั้ง; static import graph มี `app/api -> app/actions` = `0` edges

#### `AFND-03` (P1) — ระบบเก็บกวาดไฟล์อัปโหลดค้าง (`lib/storage-reconcile.ts`) ไม่ได้ถูกผูกกับ Job/Cron จริงและขาด Pagination
- **Root Cause:** `reconcileOrphanedUploads()` ถูกสร้างเป็นฟังก์ชันเดี่ยวใน `lib/storage-reconcile.ts` โดยไม่มี scheduler (`vercel.json` crons หรือ admin trigger) และเขียน `storage.list(..., { limit: 1000 })` / `storage.remove(orphans)` แบบไม่แบ่งหน้า/ไม่แบ่ง batch
- **Affected Journey:** การอัปโหลดโลโก้ร้านและรูปเมนู (`/owner/onboarding`, `/dashboard/settings`, `/dashboard/menu`) และต้นทุน Storage ของระบบ
- **Business Impact:** ไฟล์ที่ผู้ใช้อัปโหลดผ่าน `POST /api/upload` แล้วปิดหน้าก่อนกดบันทึก หรือไฟล์ที่ค้างจากการ crash ระหว่าง `storage.upload` กับ `db.insert`/`db.update` หรือ `deleteStorageFile` ล้มเหลว จะสะสมใน Supabase Storage ถาวรไม่มีวันถูกลบ
- **Evidence & Safe Reproduction:** `ARC-C10`, `AEV-07`, `AEV-08` — Non-test caller scan ยืนยัน `0` callers ใน production และ [lib/storage-reconcile.ts:39-63](file:///c:/project_scansip/lib/storage-reconcile.ts#L39-L63) มี `limit: 1000` ตายตัวไม่มี loop offset/cursor และไม่มี chunking ตอน remove
- **Confidence:** High (ยืนยันจาก caller scan และโค้ดจริง)
- **Smallest Proposed Correction:** เพิ่ม pagination (`offset`/`limit`) ใน `storage.list`, แบ่ง chunk ตอน `storage.remove` (เช่น ครั้งละ 100 path), และผูกเข้ากับ secured scheduled endpoint (เช่น `/api/internal/reconcile-storage` ที่ตรวจ `CRON_SECRET` ด้วย constant-time compare + `vercel.json` cron รายวัน หรือ CLI operational script ที่มีคู่มือรันชัดเจน)
- **Measurable Retest:** Unit test จำลองไฟล์ > 1,000 รายการใน bucket ยืนยันการลบครบทุกหน้าและเรียก `remove` เป็น chunk; และตรวจ config cron + auth guard (`401` เมื่อไม่มี/ผิด `CRON_SECRET`)

#### `AFND-04` (P1) — Auth & Session Lookup ซ้ำซ้อนหลายชั้นบนเส้นทาง Polling หลัก และ Proxy Fail-Open เมื่อขาด Env
- **Root Cause:** 1) `utils/supabase/middleware.ts` เรียก `supabase.auth.getUser()` บนทุก `/api/*` (ยกเว้น `/api/customer/chat` เท่านั้น) ทั้งที่ route handlers เรียก `requireUser()` ซ้ำ และ customer API ไม่ใช้ auth cookie; 2) `app/dashboard/layout.tsx` เรียก `requirePageAccess(["owner"])` แล้วทิ้ง `store`/`user` ทำให้ `components/dashboard-shell.tsx` ยิง browser `supabase.auth.getUser()` + `fetch("/api/store")` ซ้ำอีก 2 รอบ; 3) บรรทัด 28 ของ `middleware.ts` คืน `response` (HTTP `200`) เมื่อขาด Supabase env vars
- **Affected Journey:** จอหน้าร้าน (`/frontdesk`), จอครัว (`/kitchen`), แดชบอร์ดเจ้าของร้าน (`/dashboard/*`) และลูกค้าที่เปิด QR บนอุปกรณ์ที่มีคุกกี้พนักงาน
- **Business Impact:** เพิ่ม latency และจำนวน Supabase Auth requests เป็น **2 เท่า** บนทุก polling request (~51 `getUser()` calls/นาทีต่อ iPad หน้าร้าน 1 เครื่อง) เสี่ยงชน Auth rate limit เมื่อร้านขยายจำนวนอุปกรณ์; เพิ่ม latency โหลดหน้า Dashboard; และเกิด fail-open ที่ขอบ proxy หากตั้งค่า env ผิดพลาด
- **Evidence & Safe Reproduction:** `ARC-C12`, `AEV-06`, `AEV-08`, `AEV-14` — `REPRO_C_PROXY` (exit 0) ยืนยัน `apiBills.getUserCalls=1`, `apiCustomerSession.getUserCalls=1`, `dashboardMissingEnv.status=200`; [app/dashboard/layout.tsx:5](file:///c:/project_scansip/app/dashboard/layout.tsx#L5) และ [components/dashboard-shell.tsx:63-107](file:///c:/project_scansip/components/dashboard-shell.tsx#L63-L107)
- **Confidence:** High (ยืนยันด้วย reproduction และ source inspection)
- **Smallest Proposed Correction:** 1) ใน `utils/supabase/middleware.ts`: ข้าม `getUser()` สำหรับ public/customer QR routes (`/api/customer/*`, `/api/orders` POST, `/api/tables/validate`, `/api/store?store=...`, `/api/menu?store=...`, `/api/categories?store=...`) และให้คืน `503` เมื่อขาด Supabase env บน `protectedPath`; 2) ส่ง `storeName`, `storeLogoUrl` และ `userSummary` จาก `DashboardLayout` เป็น props เข้า `DashboardShell` แบบเดียวกับ `FrontdeskLayout → OperationsShell` (ลด browser `getUser()` + `GET /api/store` เหลือ 0 ในการเปิดหน้า Dashboard)
- **Measurable Retest:** รัน test บน `updateSession` ยืนยัน `dashboardMissingEnv` คืน `503` และ customer API routes มี `getUserCalls=0`; รัน component test ของ `DashboardShell` ยืนยันไม่เรียก `createClient()` หรือ `fetch("/api/store")` เมื่อรับ props จาก layout

---

### ระดับ P2 — Material Friction (6 รายการ)

#### `AFND-05` (P2) — Import Cycle ในหน้าเมนู, ขาด `import "server-only"` บน DB/Admin Primitives และ Mutual Coupling `lib/` ↔ `utils/`
- **Root Cause:** `EditMenuItemModal.tsx` import types จาก `app/dashboard/menu/page.tsx` ก่อให้เกิด cycle; โมดูลฐานรากฝั่ง server 5 ไฟล์ (`db/index.ts`, `utils/store.ts`, `utils/supabase/admin.ts`, `utils/supabase/server.ts`, `utils/supabase/middleware.ts`) ไม่มี `import "server-only"`; `lib/` และ `utils/` อ้างอิงกลับไปมา (5 + 4 edges) และ `components/` import font จาก `app/fonts/`
- **Affected Journey:** Developer workflow ในการ refactor หน้าเมนูและแชร์ค่าคงที่ฝั่ง client/server
- **Business Impact:** เสี่ยง accidental server-module leak เข้า client bundle หากเผลอ import `DEFAULT_STORE_CATEGORIES` จาก `utils/store.ts` ใน Client Component และเพิ่มความเปราะบางเวลาแยกหน้าเมนู
- **Evidence & Safe Reproduction:** `ARC-C02`, `ARC-C03`, `AEV-02`, `AEV-03` — Static AST analyzer (exit 0): `CYCLE: app/dashboard/menu/EditMenuItemModal.tsx -> app/dashboard/menu/page.tsx -> app/dashboard/menu/EditMenuItemModal.tsx` และ `UTILS_MISSING_SERVER_ONLY: utils/store.ts, utils/supabase/middleware.ts`
- **Confidence:** High
- **Smallest Proposed Correction:** ย้าย `Category`/`MenuItem` types ไปที่ `lib/menu-fields.ts`, แยก `DEFAULT_STORE_CATEGORIES` ออกจาก `utils/store.ts`, เติม `import "server-only"` ใน `db/index.ts`, `utils/store.ts`, `utils/supabase/admin.ts`, `utils/supabase/server.ts` และย้าย error/types พื้นฐาน (`AccessError`) ออกมาเป็น leaf module เพื่อลดการไขว้กันของ `lib/` ↔ `utils/`
- **Measurable Retest:** รัน static import graph check ยืนยัน `Cycles found: 0`, `MISSING_SERVER_ONLY: 0`, `tsc --noEmit` และ `npm test` ผ่านครบ

#### `AFND-06` (P2) — Presentation Coupling รั่วใน JSON Contracts ของ `/api/dashboard/stats` และ `/api/reports`
- **Root Cause:** Route handler สร้าง Tailwind CSS class (`statusClass`), ข้อความเวลาสัมพัทธ์ และสตริงราคาที่มีสัญลักษณ์ `฿` แทนที่จะส่งข้อมูลดิบ (numeric satang / enum status / ISO timestamp) ให้ client จัดรูปแบบเอง
- **Affected Journey:** หน้าแดชบอร์ด (`/dashboard`) และหน้ารายงาน/ส่งออก CSV (`/dashboard/reports`)
- **Business Impact:** เปลี่ยนธีม/design token หรือรูปแบบแสดงผลต้องแก้ backend API; `lib/report-export.ts:20` ต้อง parse สตริง `฿1,200.00` กลับเป็นตัวเลขด้วย regex ซึ่งเปราะบางหากเปลี่ยน locale
- **Evidence & Safe Reproduction:** `ARC-C09`, `AEV-06` — [app/api/dashboard/stats/route.ts:139-157](file:///c:/project_scansip/app/api/dashboard/stats/route.ts#L139-L157), [app/api/reports/route.ts:173-191](file:///c:/project_scansip/app/api/reports/route.ts#L173-L191), [lib/report-export.ts:20](file:///c:/project_scansip/lib/report-export.ts#L20)
- **Confidence:** High
- **Smallest Proposed Correction:** เพิ่มฟิลด์ domain เชิงตัวเลข (`totalCents`, `revenueCents`, `needsServing`) ใน response ของ `/api/dashboard/stats` และ `/api/reports`, ย้าย mapping Tailwind badge classes ไปไว้ใน UI component และให้ `report-export.ts` อ่าน `revenueCents` ตรง (คงฟิลด์เดิมชั่วคราวหรือย้ายพร้อม UI ใน PR เดียว)
- **Measurable Retest:** ตรวจ `reports.test.mjs` และ `dashboard-ui.test.mjs` ยืนยันไม่มีคลาส CSS ใน API response และ `reportCsv` คำนวณจาก `revenueCents` โดยไม่ใช้ `.replace(/[฿,]/g, "")`

#### `AFND-07` (P2) — ขาด Formal ADRs และเอกสาร Onboarding (`README.md`) คลาดเคลื่อนจากระบบจริง
- **Root Cause:** ไม่มีกระบวนการบันทึก ADR เมื่อตัดสินใจเชิงสถาปัตยกรรม และไม่มี checklist อัปเดต `README.md` หลัง commit ใหญ่ (`e6f2e3e`)
- **Affected Journey:** การ onboarding นักพัฒนาใหม่, การ deploy/migrate ฐานข้อมูล และการสื่อสารสถาปัตยกรรม
- **Business Impact:** นักพัฒนาใหม่ที่ทำตาม `README.md` (`npm run db:push`) อาจทำให้ schema แตกต่างจาก migration history หรือเข้าใจผิดว่า Owner Dashboard ผ่าน Server Actions ทั้งหมด
- **Evidence & Safe Reproduction:** `ARC-C01`, `ARC-C16`, `AEV-01`, `AEV-09` — 0 ADRs จาก 26 `.md` files; `README.md:52,55,62,88` ขัดแย้งกับ `drizzle/`, `package.json`, `npm test` (459) และกราฟเรียกจริง
- **Confidence:** High
- **Smallest Proposed Correction:** สร้าง `docs/adr/0001-domain-services-and-migrations.md` (จากร่างในหัวข้อ 11.2) และปรับ `README.md` ให้ตรงกับจำนวน migrations/tests, ผัง call topology จริง และวิธีรัน migration (`db:migrate` vs `db:push` สำหรับ dev)
- **Measurable Retest:** ตรวจ `README.md` และ `docs/adr/` เทียบกับผล `npm test` และ `drizzle/meta/_journal.json` ให้ตรงกัน 100%

#### `AFND-08` (P2) — DB Connection Pool Sizing (`max: 10` แยกต่อ Serverless Bundle) และ Missing Hot-Path Indexes
- **Root Cause:** `db/index.ts:17` ตั้ง `max: 10` ต่อ production instance และถูกโหลดแยกทั้งใน `proxy.ts` และ Route Handlers; ขณะเดียวกัน `db/schema.ts` ไม่มี index บน `tables(current_qr_token)`/`tables(current_session_token)` (ทำให้ `GET /api/orders/[id]` ทำ full table scan `FOR SHARE` ข้ามร้าน) และไม่มี composite index บน `orders(store_id, created_at)`, `orders(store_id, status)`, `orders(store_id, session_token)`
- **Affected Journey:** การขยายร้าน/อุปกรณ์หลายเครื่องพร้อมกัน และการ polling ทุก 5–10 วินาทีเมื่อประวัติออเดอร์สะสมมากขึ้น
- **Business Impact:** เสี่ยงชน connection limit ของ Supabase เมื่อมี concurrent serverless instances สูง และ query latency บน `orders`/`tables` จะเสื่อมลงเชิงเส้นตามจำนวนแถวสะสม
- **Evidence & Safe Reproduction:** `ARC-C14`, `AEV-05`, `AEV-09`, `AEV-10` — [db/index.ts:14-21](file:///c:/project_scansip/db/index.ts#L14-L21), [app/api/orders/[id]/route.ts:28-31](file:///c:/project_scansip/app/api/orders/%5Bid%5D/route.ts#L28-L31), [db/schema.ts:85-158](file:///c:/project_scansip/db/schema.ts#L85-L158)
- **Confidence:** High (ระดับสถาปัตยกรรมและ schema; ผลวัด latency จริงต้องตรวจบน Postgres ใน `ARC-C18`)
- **Smallest Proposed Correction:** 1) ทำให้ `DB_POOL_MAX` ปรับค่าได้ผ่าน env โดยค่าเริ่มต้น production สำหรับ serverless transaction pooler อยู่ที่ `3`–`5` และ cache `globalForDb.conn` ใน production ด้วยเพื่อกันซ้ำภายใน Node process เดียวกัน; 2) เพิ่ม additive migration (ผ่าน `drizzle-kit generate`) สำหรับ partial indexes `tables(current_qr_token)`, `tables(current_session_token)` และ composite indexes `orders(store_id, created_at DESC)`, `orders(store_id, status)`, `orders(store_id, session_token)`
- **Measurable Retest:** รัน `EXPLAIN` บน staging PostgreSQL (ต่อจาก `tests/read-queries.sql.mjs`) ยืนยันการใช้ Index Scan ใน `GET /api/orders/[id]`, `GET /api/orders`, `GET /api/bills?scope=active` และ `GET /api/reports`

#### `AFND-09` (P2) — ภาระการบำรุงรักษาจากการทำซ้ำ (DRY), Monolithic Client Pages และ Dead UI/API Surface
- **Root Cause:** ขาด shared primitives สำหรับ money/time/polling/HTTP headers, ขยายหน้า Client เดิมจนยาว 497–912 LOC แทนการแยก sub-components, และเก็บ UI/actions เก่าไว้หลังรีดีไซน์หน้าหน้าร้าน (`ServiceRequestBoard`, `BillBoard` โหมด `live`, `OrderBoard` โหมด `frontdesk`, `getCurrentOwnerStore`)
- **Affected Journey:** ความเร็วและความแม่นยำในการพัฒนา/แก้ไขฟีเจอร์ใหม่ของทีม
- **Business Impact:** เพิ่มเวลาแก้ไขและรีวิว PR, เสี่ยงแก้ไม่ครบทุกจุดที่ซ้ำซ้อน และต้องดูแลเทสต์สำหรับ UI ที่ไม่มีผู้ใช้งานจริง
- **Evidence & Safe Reproduction:** `ARC-C15`, `AEV-02`, `AEV-08`, `AEV-09` — ตัวเลขซ้ำซ้อนที่นับได้ (9/4/5/27/3/7 ไฟล์), 5 หน้า Client ยาว 497–912 LOC และ 0 production callers ของ dead surface
- **Confidence:** High
- **Smallest Proposed Correction:** สกัด `lib/money.ts` (`bahtToCents`) และ `lib/bangkok-time.ts`, ลบ `ServiceRequestBoard`, `BillBoard` โหมด `live`, `OrderBoard` โหมด `frontdesk` และ `getCurrentOwnerStore` (พร้อมย้าย/ลบเทสต์ที่ผูกกับโหมดเก่าหลังยืนยันกับเจ้าของโครงการ) และแยก sub-components ของหน้าสั่งอาหารลูกค้า (`912 LOC`) เป็น 3 ส่วน (MenuBrowser, CartDrawer, ItemDetailDialog)
- **Measurable Retest:** `npm test`, `npm run lint`, `tsc --noEmit` ผ่านครบ; จำนวนไฟล์ที่มี `Math.round(Number(...)*100)` ลดจาก 9 เหลือ 1 (`lib/money.ts`) และไม่พบ unreachable component ใน caller scan

#### `AFND-10` (P2) — การผูกติด Storage URL/SDK และ Hardcoded Production Hostname (`project-scansip.vercel.app`)
- **Root Cause:** โค้ดเรียก `createAdminClient().storage` กระจาย 6 ไฟล์, บันทึกเต็ม URL `https://<project>.supabase.co/storage/v1/object/public/...` ลง DB แทน relative object key และ hardcode `project-scansip.vercel.app` ใน 3 หน้า UI
- **Affected Journey:** การตั้งค่า staging/preview environment, การใช้ custom domain หรือการย้ายโปรเจกต์ Supabase/Storage ในอนาคต
- **Business Impact:** หน้า Settings/Onboarding/Invitations แสดงโดเมน `project-scansip.vercel.app` ผิดพลาดเมื่อรันบน custom domain หรือ staging; และการย้าย Supabase project ต้องแก้ URL ในทุกแถวของ `stores` และ `menu_items`
- **Evidence & Safe Reproduction:** `ARC-C17`, `AEV-09` — [app/dashboard/settings/page.tsx:411](file:///c:/project_scansip/app/dashboard/settings/page.tsx#L411), [app/owner/onboarding/page.tsx:333](file:///c:/project_scansip/app/owner/onboarding/page.tsx#L333), [components/staff-invitations.tsx:64](file:///c:/project_scansip/components/staff-invitations.tsx#L64), และ vendor scan (11 ไฟล์ Storage path/bucket)
- **Confidence:** High
- **Smallest Proposed Correction:** 1) แทนที่สตริง `project-scansip.vercel.app` ด้วย display origin จาก `NEXT_PUBLIC_APP_ORIGIN` / `window.location.host` (fallback เป็น `/r/...`); 2) รวมคำสั่ง `upload`/`remove`/`getPublicUrl` ไว้ใน `utils/supabase/storage.ts` (Storage adapter เดียว) แทนการเรียก `createAdminClient().storage` กระจาย 6 ไฟล์
- **Measurable Retest:** กวาดซอร์สหา `vercel\.app` ใน `app/` และ `components/` ได้ `0` matches และตรวจ import `createAdminClient` เหลือเฉพาะใน `utils/supabase/storage.ts`

---

## 14. แผนการจัดลำดับการแก้ไข (Prioritized Remediation Plan)

| ลำดับ | Finding ID | Severity | ผู้รับผิดชอบ (Role) | เหตุผลด้าน Effort (Effort Rationale) | ความเสี่ยงจากการแก้ (Change Risk) | แผน Rollback |
| :---: | :---: | :---: | :--- | :--- | :---: | :--- |
| **1** | `AFND-01` | **P1** | Backend / DB Engineer | **ต่ำ (S):** สร้าง snapshot/journal entry `0014` + เพิ่ม `db:migrate` และ CI parity test | ต่ำ (ไม่เปลี่ยน SQL เดิม; ตรวจ DB จริงก่อน deploy) | `git revert` metadata; คงคอลัมน์ additive `transfer_ref` ใน DB |
| **2** | `AFND-04` | **P1** | Full-Stack / Security Engineer | **ต่ำ–ปานกลาง (S–M):** ปรับเงื่อนไข `proxy.ts` + fail-closed `503` + ส่ง props จาก `DashboardLayout` ลง `DashboardShell` | ปานกลาง (แตะเส้นทาง auth/proxy — ต้องรัน `auth-routing.test.mjs` และ `role-access.test.mjs` ครบ) | `git revert` PR เดียว คืนพฤติกรรม proxy/shell เดิมทันที |
| **3** | `AFND-02` | **P1** | Backend Engineer | **ปานกลาง (M):** สกัด `lib/services/menu.ts` & `store.ts` ให้ API/Action ใช้ร่วมกันและลบ reverse edge | ปานกลาง (แตะ write paths หลัก — มี regression tests ครอบคลุมแล้ว) | `git revert` PR เดียว; HTTP/Action contract หลักคงเดิม |
| **4** | `AFND-03` | **P1** | Backend / Platform Engineer | **ต่ำ–ปานกลาง (S–M):** เพิ่ม pagination/chunking ใน `lib/storage-reconcile.ts` + ผูก cron/secured endpoint | ต่ำ–ปานกลาง (เริ่มรันโหมด `dryRun: true` 1 รอบก่อนเปิดลบจริงเพื่อกันลบไฟล์ผิด) | ปิด cron schedule หรือสลับกลับ `dryRun: true` ทันที |
| **5** | `AFND-08` | **P2** | Backend / DB Engineer | **ต่ำ (S):** ปรับ `db/index.ts` pool max + additive migration สำหรับ indexes ของ `tables` และ `orders` | ต่ำ (additive index พร้อม `lock_timeout = '3s'`) | ปรับ env `DB_POOL_MAX` คืน / `DROP INDEX CONCURRENTLY` หากจำเป็น |
| **6** | `AFND-05` | **P2** | Full-Stack Engineer | **ต่ำ (S):** ย้าย types ออกจาก `page.tsx`, เติม `import "server-only"`, แยก `DEFAULT_STORE_CATEGORIES` | ต่ำ (compile-time boundary refactor) | `git revert` ทันที |
| **7** | `AFND-07` | **P2** | Tech Lead / Maintainer | **ต่ำ (S):** เพิ่ม `docs/adr/0001-*.md` และอัปเดต `README.md` ให้ตรง `e573aa7` | ต่ำมาก (เอกสารเท่านั้น) | `git revert` ทันที |
| **8** | `AFND-10` | **P2** | Full-Stack Engineer | **ต่ำ (S):** ถอด hardcoded `project-scansip.vercel.app` และรวม Storage calls ไว้ใน adapter เดียว | ต่ำ (ไม่เปลี่ยน URL format ใน DB ในขั้นนี้) | `git revert` ทันที |
| **9** | `AFND-06` | **P2** | Full-Stack Engineer | **ต่ำ–ปานกลาง (S–M):** ย้าย Tailwind badge map ไป UI และให้ CSV ใช้ `revenueCents` | ต่ำ (ส่งคู่ทั้งฟิลด์เก่าและใหม่ได้ในช่วงเปลี่ยนผ่าน) | `git revert` ทันที |
| **10** | `AFND-09` | **P2** | Full-Stack Engineer | **ปานกลาง (M):** สกัด `lib/money.ts`/`bangkok-time.ts`, ลบ dead UI/actions และแตกหน้าลูกค้า 912 LOC | ปานกลาง (ต้องปรับ test ที่อ้าง dead UI หลังได้รับอนุมัติลบ) | ทำแยกเป็น PR ย่อยและ `git revert` ราย PR |

---

## 15. ความเห็นเชิงออกแบบและข้อเสนอเสริม (Design Opinions & Optional Suggestions)

> ส่วนนี้แยกออกจาก Confirmed Findings อย่างชัดเจน เป็นข้อเสนอเสริมที่ไม่ใช่ข้อบกพร่องในขอบเขตปัจจุบัน

1. **Realtime vs Polling สำหรับจอหน้าร้าน/ครัว:** Polling แบบ visibility-aware (5/8/10 วินาที) มีความเรียบง่ายและทนทานกว่า WebSocket สำหรับร้าน 1–15 โต๊ะ ควรคง polling ไว้ก่อนแต่ควร **ลดจำนวน Auth call ใน `proxy.ts` (`AFND-04`)** และพิจารณาเพิ่ม **exponential backoff เมื่อเกิด error ต่อเนื่อง** เพื่อไม่ให้ทุก iPad ยิงซ้ำถี่ ๆ ระหว่าง DB/network สะดุด
2. **การรวม Request ฝั่งหน้าหน้าร้าน (`/frontdesk`):** ปัจจุบัน `FrontdeskBoard` ใช้ 3 hooks แยกกัน (`/api/tables`, `/api/bills?scope=active`, `/api/service-requests`) หากในอนาคตมีหลายอุปกรณ์ต่อร้าน สามารถพิจารณาสร้าง BFF snapshot endpoint เดียว (`/api/frontdesk/snapshot`) เพื่อลด HTTP/Auth overhead ลง 3 เท่าใน 1 รอบ poll
3. **การยกระดับ Storage Key Model ในระยะยาว:** หากมีแผนเปิด multi-region หรือเปลี่ยน Storage provider ในอนาคต การเก็บ `imageKey` แบบ relative (`<ownerId>/<uuid>.webp`) คู่กับ base URL จาก env จะลดต้นทุน data migration ลงอย่างมาก (แต่ไม่จำเป็นต้อง migrate ข้อมูลเก่าในทันที)
4. **ESLint Architectural Fitness Functions:** เพิ่มกฎ `no-restricted-imports` เพื่อล็อกกติกาที่แก้แล้วไม่ให้ถดถอย (ห้าม `app/api/**` import `app/actions/*`, ห้าม `components/**` import `app/**`, และห้าม Client files import `@/utils/supabase/client` นอกขอบเขตที่อนุญาต)

---

## 16. ข้อจำกัดและขั้นตอนการทวนสอบถัดไป (Limitations & Next Verification Steps)

### ข้อจำกัดของการตรวจสอบนี้
1. เป็นการตรวจสอบในโหมด **Audit Only** บน offline sandbox: ไม่ได้รัน `next build` ทับ `.next/` ใน workspace (`ARC-C19`), ไม่ได้เชื่อมต่อ PostgreSQL/Supabase จริง (`ARC-C18`), และไม่ได้ติดต่อ Vercel หรือ Gemini API จริง (`ARC-C20`)
2. ชุดทดสอบอัตโนมัติ 459 กรณีและชุดจำลอง `REPRO_A`–`REPRO_E` พิสูจน์พฤติกรรมบน simulated in-memory boundary ของ `tests/helpers.mjs` เท่านั้น ไม่สามารถพิสูจน์พฤติกรรม MVCC locking หรือ connection pool ภายใต้โหลดจริงของ PostgreSQL ได้

### ขั้นตอนการทวนสอบถัดไป (Next Verification Steps)
1. **ยืนยันสถานะ Migration `0014` บน Supabase Staging/Production:** ตรวจด้วย read-only SQL ว่าตาราง `bill_payments` มีคอลัมน์ `transfer_ref` และ unique indexes ทั้ง 3 ตัว (`bill_payments_store_transfer_ref_unique`, `staff_user_id_unique`, `staff_store_email_unique`) พร้อมใช้งานจริงแล้วก่อน/หลังซิงก์ `_journal.json` (`ARC-C07`, `ARC-C18`)
2. **รัน CI Production Build (`next typegen` + `next build`) และ CodeQL บน GitHub Actions:** ใช้ workflow `.github/workflows/ci.yml` และ `codeql.yml` บน runner สะอาดเพื่อปิด `ARC-C19`
3. **รัน SQL Integration & EXPLAIN Checks บน Staging PostgreSQL:** รัน `tests/database-hardening.sql`, `tests/read-queries.sql.mjs`, `tests/receipt-report.sql.mjs`, `tests/write-rate-limit.sql.mjs` และ `tests/staff-invitations.integration.mjs` บนฐานข้อมูลทดสอบแยกส่วนเพื่อยืนยัน lock, index usage และ pool behavior (`ARC-C18`)
4. **ตรวจ Live Smoke Test หลัง Deploy:** ทดสอบ Google OAuth, การเปิด/ปิดโต๊ะ, รับเงินโอนพร้อม `transferRef` ซ้ำ, อัปโหลดรูปใกล้ 4 MiB และแชต AI ผ่าน Vercel logs (`[customer-chat]` / `[customer-ai]`) เพื่อปิด `ARC-C20`

---

## 17. การตรวจสอบความสอดคล้องและการรักษาสภาพโครงการ (Reconciliation & Integrity Check)
- **การตรวจยอด Case IDs:** รวม 20 unique cases (`ARC-C01`–`ARC-C20`) = `Pass (4) + Fail (13) + Blocked (3) + Not tested (0) + N/A (0) = 20`; Execution coverage = `17 / 20 = 85.0%` ตรงกันทุกหัวข้อ
- **การตรวจยอด Findings & Evidence:** Confirmed Findings = 10 รายการ (`AFND-01`–`AFND-10`: `P0=0, P1=4, P2=6, P3=0`), ครอบคลุมทุกกรณี Fail ทั้ง 13 กรณีโดยไม่มี finding ลอยหรือกรณี fail ที่ตกหล่น; Evidence IDs = `AEV-01`–`AEV-16` อ้างอิงครบถ้วน
- **การรักษาสภาพไฟล์โครงการ:** ไม่มีการแก้ไขไฟล์ซอร์ส ค่าตั้งค่า dependencies หรือข้อมูลใด ๆ มีเพียงการสร้างไฟล์รายงาน [ARCHITECTURE-AUDIT.md](file:///c:/project_scansip/ARCHITECTURE-AUDIT.md) เพียงไฟล์เดียว (ยืนยันหลังสร้างไฟล์ด้วย `git status --short`)
