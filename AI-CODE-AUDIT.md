# รายงานตรวจสอบฟีเจอร์และโค้ดเชิงหลักฐาน (AI-CODE-AUDIT)

**โครงการ:** `project-scansip` (ScanSip — ระบบสั่งอาหารผ่าน QR ตามรอบโต๊ะและการจัดการร้านคาเฟ่)  
**วันที่ตรวจสอบ:** 29 ธันวาคม 2026  
**Revision ที่ตรวจ:** `2ca58a0` (branch `main...origin/main`, สถานะ working tree สะอาดก่อนสร้างรายงานนี้)  
**โหมดการตรวจสอบ:** Audit Only (ไม่แก้ไขซอร์สโค้ด ไม่ติดตั้ง dependency ไม่ติดต่อ live endpoints/DB/API และไม่ใช้ live credentials)

---

## 1. บทสรุปผู้บริหาร (Executive Summary)

### ข้อสรุปตามขอบเขตที่ตรวจ (Reviewed Scope Conclusion)
ในขอบเขตซอร์สโค้ด เอกสารโครงการ ชุดทดสอบจำลอง (`tests/*.test.mjs`) การตรวจ TypeScript/ESLint และ synthetic reproductions แบบแยกส่วน พบว่าโครงสร้างแกนหลักด้าน backend ของ `project-scansip` (การตรวจสิทธิ์ตามบทบาท, store isolation, การป้องกันออเดอร์ซ้ำด้วย `requestId`, การตรวจยอดบิลกัน stale payment ด้วย transaction lock, และโควตา/การกรองเมนูฝั่งเซิร์ฟเวอร์ของแชตบอต AI) ถูกออกแบบและเขียนเชื่อมต่อจริง ไม่ใช่โค้ดจำลองปลอม (mock-only) อย่างไรก็ตาม **ยังไม่สามารถสรุปว่าฟีเจอร์ทั้งหมดสมบูรณ์ตรงตามคำสัญญาได้** เนื่องจากพบ **ข้อบกพร่องที่ยืนยันแล้ว 8 รายการ** (`P1: 2`, `P2: 5`, `P3: 1`; `P0: 0`) รวมถึงช่องโหว่ความน่าเชื่อถือของชุดทดสอบที่ทำให้ปุ่มที่มองไม่เห็น/ถูกซ่อนผ่านการทดสอบได้ และมี **4 กรณีที่ถูกบล็อก (`Blocked`)** ได้แก่ production build ในสำเนาแยก, การตรวจฐานข้อมูล PostgreSQL/Supabase จริง, การทดสอบโมเดล Gemini จริง และ E2E บนเบราว์เซอร์/OAuth จริง

> รายงานนี้จำกัดข้อสรุปเฉพาะขอบเขตที่ตรวจสอบได้เท่านั้น **ไม่ออกคำตัดสินปล่อยขึ้นระบบทั้งเว็บไซต์ (no site-wide release verdict)**

### ผลลัพธ์ที่มีผลกระทบสูงสุดที่ยืนยันแล้ว (Highest-Impact Verified Outcomes)
1. **ปุ่มออกจากระบบบนหน้า `/workspace` ว่างเปล่าและมองไม่เห็น (`FND-01`, P1):** `components/staff-invitations.tsx` เรียก `<LogoutButton />` โดยไม่ส่ง `children`, `className` หรือ `aria-label` ทำให้ render เป็น `<button type="button"></button>` ว่างเปล่า พนักงานหรือผู้ใช้ที่ล็อกอินผิดบัญชี Google ไม่สามารถเห็นหรือกดเปลี่ยนบัญชีได้ และเทสต์พลาดเพราะ mock `LogoutButton`
2. **ปุ่ม "อัปเดตสถานะ" ของลูกค้าถูกซ่อนด้วย `className="hidden"` ขัดกับคำสัญญาและข้อความแจ้งเตือน (`FND-02`, P1):** `components/customer-session-panel.tsx` ซ่อนปุ่มอัปเดตสถานะด้วย `className="hidden"` แต่ข้อความเมื่อโหลดข้อมูล/ส่งคำขอล้มเหลวยังสั่งให้ลูกค้า `"กดอัปเดตสถานะเพื่อลองใหม่"` ขณะที่ `tests/service-panels.test.mjs` คลิกปุ่มที่ซ่อนอยู่นี้ผ่าน mock React tree โดยไม่ตรวจ visibility

### การดำเนินการแรกที่แนะนำ (First Action)
**แก้ไข `FND-01` และ `FND-02` ทันทีในรอบถัดไปพร้อมเพิ่ม regression assertions ที่ตรวจการมีข้อความ/accessible label และห้ามมี class `hidden`** จากนั้นตรวจ production build (`next typegen` + `next build`) และรันการทดสอบบนฐานข้อมูล/เบราว์เซอร์จริงใน staging ตามลำดับในหัวข้อ 6 และ 8

### สรุปจำนวนกรณีตรวจและความครอบคลุม (Status Counts & Execution Coverage)

| สถานะ (Status) | จำนวน (Count) | รายการ Case ID |
| --- | ---: | --- |
| **Pass** | 5 | `TC-04`, `TC-05`, `TC-06`, `TC-11`, `TC-12` |
| **Fail** | 7 | `TC-01`, `TC-02`, `TC-03`, `TC-08`, `TC-09`, `TC-10`, `TC-13` |
| **Blocked** | 4 | `TC-07`, `TC-14`, `TC-15`, `TC-16` |
| **Not tested** | 0 | — |
| **N/A** | 0 | — |
| **รวม (Unique Cases)** | **16** | `TC-01` ถึง `TC-16` |

- **Execution coverage** = `(Pass + Fail) / (Pass + Fail + Blocked + Not tested)` = `(5 + 7) / (5 + 7 + 4 + 0)` = `12 / 16` = **`75.0%`**
- **สิ่งที่การสุ่มตรวจและขอบเขตนี้ยังไม่ทราบ (What remains unknown):**
  1. ผล `next build` / prerender จริงของ revision `2ca58a0` (ติดข้อจำกัด sandbox ไม่สามารถสร้าง directory junction `node_modules` ในสำเนาแยกได้ และเอกสารเดิมระบุว่าเคยติด `EPERM` บน Windows)
  2. สถานะ migration, RLS, constraints, advisory lock และข้อมูลจริงบน Supabase project ปัจจุบันเทียบกับ `db/schema.ts`
  3. การตอบรับจริงของ Google Gemini API ต่อ payload `generationConfig.responseFormat` กับโมเดล `gemini-3.5-flash-lite` / `gemini-3.1-flash-lite`, คุณภาพคำตอบ, อัตรา hallucination, grounding และ latency จริงบน Vercel
  4. การทำงานจริงของ Google OAuth callback, cookies, layout responsive บนมือถือ/iPad/จอครัว และเสียงเตือน Web Audio API บนเบราว์เซอร์จริง

---

## 2. ขอบเขตการตรวจสอบ สภาพแวดล้อม และหลักฐานเอกสาร (Scope, Environment & Documentary Audit)

### ข้อมูลสภาพแวดล้อมและชุดเทคโนโลยี
- **Revision & Branch:** Commit `2ca58a0` (`main...origin/main`)
- **การเปลี่ยนแปลงในเครื่องก่อนตรวจ:** ไม่มีไฟล์ tracked ที่ถูกแก้ไข (`git status --short` ว่างเปล่า); ไฟล์/โฟลเดอร์ที่ถูก gitignore ซึ่งพบในเครื่อง ได้แก่ `.env.local` (ไม่ได้เปิดอ่านเพื่อปกป้องความลับ), `.next/`, `.superpowers/`, `build/`, `next-env.d.ts`, `node_modules/`, `tsconfig.tsbuildinfo`
- **Environment:** Windows, Node.js `v24.12.0`, npm `11.12.1`, รันคำสั่งใน sandbox แบบออฟไลน์ไม่มีสิทธิ์เข้าเครือข่ายภายนอก
- **Stack:** Next.js `16.4.6` (App Router + `proxy.ts`), React `19.2.8`, TypeScript `5`, Tailwind CSS `4`, `@base-ui/react` `1.9.0` + `shadcn` `4.22.1` + `cn` `0.5.0`, Drizzle ORM `0.45.2` + `postgres` `3.4.9`, `@supabase/ssr` `0.12.5` + `@supabase/supabase-js` `2.115.0`, `sharp` `0.35.5`, `qrcode.react` `4.2.0`, Google Gemini `generateContent` REST API
- **กลุ่มผู้ใช้เป้าหมาย (Intended Users):**
  1. เจ้าของร้าน (`owner`): ตั้งร้าน จัดการเมนู พนักงาน จำนวนโต๊ะ รายงานยอดขาย/รับเงิน และช่วยงานหน้าร้าน/ครัว
  2. พนักงานหน้าร้าน (`cashier`): เปิด/ปิดรอบโต๊ะ แสดง QR รับเรื่องคำขอลูกค้า ยืนยันเสิร์ฟ รับเงินสด/โอน ยกเลิกออเดอร์ที่ยังไม่ชำระ ดูประวัติบิล
  3. พนักงานครัว (`kitchen`): ดูคิวออเดอร์ ปรับสถานะอาหารรายเมนู (`pending` → `preparing` → `ready`) หรือทำเสร็จทั้งใบ
  4. ลูกค้าที่โต๊ะ (unauthenticated with QR token): ดูเมนู จัดตะกร้า ส่งออเดอร์ ติดตามสถานะ เรียกพนักงาน ขอเช็กบิล ดู QR พร้อมเพย์ ถามผู้ช่วย AI
- **ผลลัพธ์วิกฤต (Critical Outcomes):** แยกข้อมูลข้ามร้านและข้ามรอบโต๊ะได้เด็ดขาด, ป้องกันออเดอร์ซ้ำ/รับเงินยอดเก่า/ปิดโต๊ะก่อนเสิร์ฟและจ่ายครบ, บังคับสิทธิ์ตามบทบาทที่เซิร์ฟเวอร์ทุกคำขอ, คุมค่าใช้จ่ายและป้องกัน prompt/data leakage ในผู้ช่วย AI

### การตรวจสอบหลักฐานเอกสาร (Documentary Evidence Check)

| เอกสาร | ขอบเขต (Scope) | วันที่/รุ่นที่มีผล | กลุ่มผู้อ่าน (Audience) | สถานะเทียบกับโค้ด `2ca58a0` |
| --- | --- | --- | --- | --- |
| [README.md](file:///c:/project_scansip/README.md) | สคริปต์เริ่มต้น, env AI, ฟอนต์ท้องถิ่น, ลิงก์คู่มือ | ไม่ระบุวันที่ (อ้าง `gemini-3.5-flash-lite`) | นักพัฒนา / ผู้ deploy | สอดคล้องส่วนใหญ่ แต่ `.env.example` ขาด `GEMINI_MODEL` |
| [docs/demo-features.md](file:///c:/project_scansip/docs/demo-features.md) | การเสิร์ฟ รับเงิน และ AI แนะนำเมนู | อัปเดต 21 & 23 ต.ค. 2026 | ผู้สาธิต / นักพัฒนา | **ขัดแย้งกับโค้ดปัจจุบัน** เรื่อง timeout 25s (โค้ด 55s) และไม่ส่งซ้ำอัตโนมัติ (โค้ดมี fallback 1 ครั้ง + budget retry 1 ครั้ง) |
| [docs/chatbot-troubleshooting.md](file:///c:/project_scansip/docs/chatbot-troubleshooting.md) | ปัญหาแชทบน Vercel, timeout, model fallback, logging | อัปเดต 27 ต.ค. & 2 ธ.ค. 2026 | นักพัฒนา / ผู้ดูแลระบบ | สอดคล้องกับโค้ด `lib/customer-ai.ts` และ `customer-chatbot.tsx` มากที่สุด แต่ยังไม่มีคำอธิบาย budget retry ของ commit `2ca58a0` |
| [docs/customer-cart.md](file:///c:/project_scansip/docs/customer-cart.md) | ตะกร้าลูกค้า, idempotency, ประวัติ, คำขอ, บิล | 20–24 ต.ค. 2026 | ทีมพัฒนา / ผู้ทดสอบ | **ขัดแย้งกับโค้ด** ข้อ `"มีปุ่มอัปเดตเอง"` เพราะปุ่มถูกใส่ `className="hidden"` |
| [docs/customer-qr-expiry.md](file:///c:/project_scansip/docs/customer-qr-expiry.md) | กติกา QR อายุ 24 ชม. และการนำปุ่ม `renew_qr` ออก | อัปเดต 24 ต.ค. 2026 | ทีมพัฒนา / ผู้ปฏิบัติงาน | สอดคล้องกับโค้ด แต่ขัดแย้งกับสเปก `2026-11-22-operations-screens-design.md` |
| [docs/roles-and-kitchen.md](file:///c:/project_scansip/docs/roles-and-kitchen.md) | สิทธิ์ 3 บทบาท, คำเชิญ, ผังโต๊ะ, ครัว | 20 & 23 ต.ค. 2026 | เจ้าของร้าน / ทีมพัฒนา | สอดคล้องกับ API/RBAC; แจ้งชัดว่า build Windows ติด `EPERM` |
| [docs/write-abuse-protection.md](file:///c:/project_scansip/docs/write-abuse-protection.md) | Rate limit ออเดอร์/อัปโหลด และเพดานขนาด body | 24 & 26 ต.ค. 2026 | ทีมพัฒนา / ความปลอดภัย | สอดคล้องกับ `lib/write-rate-limit.ts`, `lib/request-body.ts`, `lib/upload-policy.ts` |
| [docs/security-maintenance.md](file:///c:/project_scansip/docs/security-maintenance.md) | แพ็กเกจ, RLS, FK indexes, Supabase Advisors | 25 ต.ค. 2026 (ต่อจาก `f6993ee`) | ทีมพัฒนา / ความปลอดภัย | สอดคล้องกับ `db/schema.ts`, `drizzle/0012`–`0013` และ `package.json` |
| [docs/review-2026-10-27.md](file:///c:/project_scansip/docs/review-2026-10-27.md) | รีวิว polling overlap และ menu upload cleanup | 27 ต.ค. 2026 (commit `73cd450`) | ทีมพัฒนา | ข้อแก้ไขทั้งสองรายการถูกนำเข้าโค้ดปัจจุบันแล้ว |
| [docs/superpowers/specs/2026-11-21-landing-redesign-design.md](file:///c:/project_scansip/docs/superpowers/specs/2026-11-21-landing-redesign-design.md) | สเปกหน้าแรกแนวเมนูกระดาษ | 21 พ.ย. 2026 | ทีมออกแบบ / พัฒนา | สอดคล้องกับ `app/page.tsx` และ `app/globals.css` |
| [docs/superpowers/specs/2026-11-22-operations-screens-design.md](file:///c:/project_scansip/docs/superpowers/specs/2026-11-22-operations-screens-design.md) | สเปกหน้าหน้าร้านจอเดียวและหน้าครัว | 22 พ.ย. 2026 | ทีมออกแบบ / พัฒนา | **ขัดแย้งกับโค้ด** 2 จุด: ระบุ `renew_qr` ห้ามหาย และใบครัวแสดง `"ครั้งที่ n"` |
| [docs/superpowers/specs/2026-11-22-theme-toggle-design.md](file:///c:/project_scansip/docs/superpowers/specs/2026-11-22-theme-toggle-design.md) | สเปกปุ่มสลับธีมแบบวงกลม | 22 พ.ย. 2026 | ทีมออกแบบ / พัฒนา | สอดคล้องกับ `components/theme-toggle.tsx` และ `app/globals.css` |

### ข้อขัดแย้งและสมมติฐาน (Conflicts & Assumptions)
- **Conflict 1 (AI Timeout & Retry):** `docs/demo-features.md` (23 ต.ค.) ระบุ timeout ฝั่งเบราว์เซอร์ 25 วินาทีและไม่ส่งคำขอซ้ำอัตโนมัติ ขัดกับ `docs/chatbot-troubleshooting.md` (27 ต.ค. / 2 ธ.ค.) และโค้ดจริงที่ใช้ 55 วินาที มี model fallback 1 ครั้ง (สำหรับ 404/5xx) และมี budget retry 1 ครั้ง
- **Conflict 2 (QR Renewal & Kitchen Round Index):** สเปก `2026-11-22-operations-screens-design.md` (22 พ.ย.) ระบุให้คง `renew_qr` ใน UI และแสดง `"ครั้งที่ n"` บนใบครัว ขัดกับ `docs/customer-qr-expiry.md` (24 ต.ค.) และ `tests/kitchen-board-ui.test.mjs` ที่ยืนยันการถอดทั้งสองรายการออกโดยตั้งใจ
- **Conflict 3 (Env Documentation):** `.env.example` ไม่ระบุ `GEMINI_MODEL` และ `GEMINI_FALLBACK_MODEL` แม้เอกสารการตั้งค่าบน Vercel อ้างถึง
- **Assumption:** ยึดหลักฐานเอกสารที่มีวันที่ใหม่กว่าประกอบกับเทสต์และโค้ดเป็นข้อมูลอ้างอิงเบื้องต้น แต่ไม่ถือว่าโค้ดเพียงอย่างเดียวพิสูจน์เจตนาได้ จึงแจ้งข้อขัดแย้งทุกจุดเพื่อให้เจ้าของโครงการยืนยันเอกสารทางการ

### กฎการสุ่ม ข้อยกเว้น และงานที่อยู่นอกขอบเขต (Sampling, Exclusions & Unscoped Work)
- **Sampling rule:** ตรวจสอบซอร์สโค้ดแอปทั้งหมด 100% (`app/`, `components/`, `hooks/`, `lib/`, `utils/`, `db/`, `proxy.ts`, config files), รัน unit test ทั้งหมด 40 ไฟล์ (435 กรณี), และเจาะลึกโค้ดทดสอบหลัก 8 ไฟล์เพื่อตรวจความน่าเชื่อถือของ assertions/mocks
- **Exclusions & Unscoped:** ไม่เชื่อมต่อ PostgreSQL/Supabase จริง, ไม่รัน `tests/staff-invitations.integration.mjs` หรือ `tests/*.sql*`, ไม่เรียก Gemini API จริง, ไม่ตรวจ live Vercel logs/env/deployment, ไม่ทำ penetration testing หรือ scan ภายนอก และไม่ตรวจ Git history ย้อนหลังเพื่อหาความลับใน commit เก่า

---

## 3. บัญชีหลักฐานกลาง (Master Evidence Ledger)

| Case ID | Topic IDs | Requirement | Method and fixture | Expected | Actual | Status and reason | Evidence IDs |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `TC-01` | AI01, AI09 | เอกสารโครงการ สเปก และ `.env.example` ต้องสอดคล้องกันและตรงกับโค้ดปัจจุบัน | Source & documentary review เปรียบเทียบ 12 เอกสาร + `.env.example` กับซอร์สโค้ด | ไม่มีข้อขัดแย้งเรื่องพฤติกรรมฟีเจอร์ timeout/fallback/ปุ่ม UI/env | พบข้อขัดแย้ง 3 กลุ่ม (`demo-features.md` vs `chatbot-troubleshooting.md`, สเปก 22 พ.ย. vs `customer-qr-expiry.md`/โค้ด, `.env.example` ขาดตัวแปรโมเดล AI) | **Fail** — มีหลักฐานขัดแย้งโดยตรงระหว่างเอกสารและโค้ด (`FND-07`) | `EV-01`, `EV-02`, `EV-03` |
| `TC-02` | AI02, AI09 | ทุกปุ่มหลักในเส้นทางลูกค้า (เมนู ตะกร้า สั่งอาหาร แชต AI เรียกบริการ และอัปเดตสถานะ) ต้องเข้าถึงได้จริง | Source trace + isolated synthetic render (`repro.mjs` #2 บน `CustomerSessionPanel`) | ปุ่มควบคุมหลักรวมถึงปุ่มอัปเดตสถานะต้องมองเห็นและกดได้จริง | ปุ่ม `"อัปเดตสถานะ"` ใน `customer-session-panel.tsx:90-97` มี `className="hidden"` ทั้งที่ error alert แสดง `"กดอัปเดตสถานะเพื่อลองใหม่"` | **Fail** — ยืนยันด้วย repro ว่าปุ่มถูกซ่อนด้วย CSS `hidden` (`FND-02`) | `EV-04`, `EV-10` |
| `TC-03` | AI02, AI06 | ทุกปุ่มหลักในเส้นทางพนักงาน/เจ้าของร้านต้องเข้าถึงได้ และไม่มี dead UI path ค้างที่ทำให้สับสน | Source trace across `app/` + isolated render (`repro.mjs` #1 บน `StaffInvitations` + `LogoutButton` จริง) | ปุ่มออกจากระบบใน `/workspace` แสดงข้อความ/ไอคอนชัดเจน; components ที่ใช้อยู่สอดคล้องกับ routes | `/workspace` render `<LogoutButton />` เป็น `<button type="button"></button>` ว่างเปล่าไม่มีข้อความ/aria-label; พบ dead UI (`BillBoard` live, `ServiceRequestBoard`, `OrderBoard` frontdesk) และ `renew_qr` ไม่มีปุ่ม UI | **Fail** — ยืนยันด้วย repro ว่าปุ่ม logout ว่างเปล่าและมี dead UI path (`FND-01`, `FND-06`) | `EV-05`, `EV-09`, `EV-11` |
| `TC-04` | AI03 | โค้ดเส้นทางใช้งานจริงต้องไม่มี TODO/placeholder handler/console-only/fake success และแยก static preview ชัดเจน | Static scan ทั่ว `app/`, `components/`, `hooks/`, `lib/`, `utils/` + ตรวจ `app/page.tsx` | ไม่พบ fake handler ใน production path; ตัวอย่างหน้าแรกเป็น static preview ตามสเปก | ไม่พบ TODO/FIXME/fake success ใน production handler; ข้อมูล `MENU_TODAY`/`CART`/`TICKETS` บนหน้าแรกตรงตามสเปก static preview (พบเพียง fallback placeholder URL ของ Supabase client ใน `FND-08`) | **Pass** — ไม่พบการจำลองปลอมในเส้นทาง production | `EV-06` |
| `TC-05` | AI03, AI09 | เมื่อไม่มี `GEMINI_AI_API_KEY` หรือ Gemini ตอบ error/429 ต้องแจ้งไม่พร้อมอย่างตรงไปตรงมา ห้ามตอบจำลองเป็น AI | Executed unit tests (`tests/customer-ai.test.mjs`, `tests/customer-chatbot.test.mjs` ผ่าน `npm test`) บน mocked provider | คืน 503/429 ไม่ตัดโควตาเมื่อไม่มี key, ไม่แสดงคำตอบปลอม, เก็บคำถามไว้ให้ลองใหม่ | ผ่านทุกกรณีในชุดทดสอบ AI/chatbot บน simulated boundary (`TEST_EXIT=0`) | **Pass** — พิสูจน์บน simulated boundary (ยังไม่รวม live Gemini endpoint) | `EV-07`, `EV-14` |
| `TC-06` | AI04 | Imports, `package.json`, installed types และ Next.js 16 conventions ต้องถูกต้องและผ่าน typecheck/lint | Script `depcheck.mjs` + ตรวจ `node_modules/next/dist/docs` + รัน `tsc --noEmit --incremental false` และ `npm run lint -- --max-warnings=0` | exit code 0 ทั้ง TypeScript และ ESLint; imports ทุกตัว resolve ได้ถูกต้องตาม Next.js 16 | `TSC_EXIT=0`, `LINT_EXIT=0`; `proxy.ts`, built-in `server-only`, `cn@0.5.0`, `@base-ui/react@1.9.0`, `experimental.serverActions.bodySizeLimit` ตรงตาม Next.js 16.4.6 | **Pass** — ผ่านการตรวจ static type, lint และ dependency resolution | `EV-08`, `EV-15` |
| `TC-07` | AI04, AI09 | Production build (`next typegen` + `next build --webpack`) ต้องคอมไพล์และ build ผ่าน | พยายามรันในสำเนาแยก (disposable copy) ใต้ scratch เพื่อไม่เขียนทับ `.next` ใน workspace | `next typegen` และ `next build --webpack` จบด้วย exit 0 | `mklink /J` สำหรับเชื่อม `node_modules` ถูก sandbox ปฏิเสธ (`Access is denied`) และ `npx --no-install` หา `next` ไม่พบ (exit 1); ห้ามรันทับ workspace จริง | **Blocked** — ขาดกลไกแยก `node_modules` แบบเขียนทับไม่ได้ใน sandbox | `EV-16` |
| `TC-08` | AI05 | ไม่มีการกลืน error, type cast หรือ lint suppression ที่ซ่อนความผิดพลาดเชิงพฤติกรรม | Static scan `catch`/`as`/`eslint-disable` + isolated repro (`repro.mjs` #3, #5) | ทุก error แจ้งผู้ใช้หรือ fail-closed อย่างถูกต้อง ไม่มี cast ซ่อน field ที่หาย | พบ `as MenuItem` ซ่อนการขาด `category`, `DashboardShell` `.catch(() => {})` + redirect `/onboarding` เมื่อ `/api/store` คืน 500, หน้าเมนูกลืน fetch error เป็นรายการว่าง, และ `eslint.config.mjs` ลด `set-state-in-effect` เป็น `warn` | **Fail** — ยืนยันผลกระทบจริงของ suppression/cast (`FND-03`, `FND-05`, `FND-08`) | `EV-06`, `EV-12`, `EV-13` |
| `TC-09` | AI06 | Handler/schema/การคำนวณที่ซ้อนทับกันต้องให้ผลสอดคล้องกัน | Source comparison + isolated repro (`repro.mjs` #3, #4, #6) | การสร้างร้าน, แก้เมนู, แสดงสถานะออเดอร์ และคำนวณงบ AI สอดคล้องกันทุกเส้นทาง | `POST /api/store` ทิ้ง `logoUrl`; `updateMenuItem` ไม่แนบ `category`; `dashboard/page.tsx` แสดงป้ายสีเขียวให้ `pending`/`cancelled`; `customer-ai.ts` ใช้ float (`90.30000000000001`) และ `statedBudget` จับตัวเลขผิดบริบท | **Fail** — ยืนยันความไม่สอดคล้องด้วย repro 4 กรณี (`FND-03`, `FND-04`, `FND-05`, `FND-06`) | `EV-12`, `EV-13` |
| `TC-10` | AI07 | ชุดทดสอบอัตโนมัติต้องรันผ่านและ assertions ต้องจับความล้มเหลวของเส้นทางจริงได้ ไม่ overmocked | รัน `npm test` (40 ไฟล์ 435 กรณี) + ตรวจโค้ดทดสอบ 8 ไฟล์เชิงลึก | เทสต์ผ่านทั้งหมดและสามารถตรวจจับปุ่มที่ถูกซ่อนหรือปุ่มที่ว่างเปล่าได้ | `npm test` ผ่าน `435/435` (`TEST_EXIT=0`) แต่ `service-panels.test.mjs` คลิกปุ่ม `className="hidden"`, `staff-invitations-ui.test.mjs` mock `LogoutButton` จนพลาดปุ่มว่างเปล่า, และเทสต์หลายข้อทดสอบ `ServiceRequestBoard`/`BillBoard` live ที่ไม่ถูก route ใดใช้งาน | **Fail** — ชุดทดสอบผ่านแต่มี blind spot ระดับ overmocking/unreachable target (`FND-01`, `FND-02`, `FND-06`) | `EV-07`, `EV-10`, `EV-11`, `EV-14` |
| `TC-11` | AI08 | ตะกร้าลูกค้าและ `requestId` ต้องคงอยู่หลังรีเฟรช แยกตามร้าน/โต๊ะ/รอบ QR และส่งซ้ำไม่เกิดออเดอร์เบิ้ล (boundary & recovery) | Executed tests (`tests/customer-cart.test.mjs`, `tests/order-idempotency.test.mjs`) บน mocked storage/DB | Draft รอด reload, lock edit ระหว่าง retry, replay คืนออเดอร์เดิม, แก้ payload คืน 409 | ผ่านทุกกรณีในชุดทดสอบบน simulated boundary (`TEST_EXIT=0`) | **Pass** — พิสูจน์บน simulated storage/DB boundary | `EV-14` |
| `TC-12` | AI08 | สถานะธุรกิจฝั่งเซิร์ฟเวอร์ (บิล รับเงิน สิทธิ์ โควตา ปิดโต๊ะ) ต้องคงทน ป้องกัน stale write และ rollback เมื่อเกิดข้อผิดพลาด | Executed tests (`bills.test.mjs`, `serving-payments.test.mjs`, `table-management.test.mjs`, `role-access.test.mjs`, `staff-invitations.test.mjs`, `write-abuse.test.mjs`) บน mocked DB | Stale payment คืน 409, ปิดโต๊ะถูกบล็อกถ้ายังเสิร์ฟ/จ่ายไม่ครบ, ยกเลิกสิทธิ์มีผลรอบถัดไป, failure rollback transaction | ผ่านทุกกรณีในชุดทดสอบบน simulated transaction boundary (`TEST_EXIT=0`) | **Pass** — พิสูจน์บน simulated DB boundary | `EV-14` |
| `TC-13` | AI08 | หลังแก้ไขเมนูผ่าน UI สถานะที่แสดงทันทีต้องตรงกับสถานะที่บันทึกถาวร (boundary: client update vs post-refresh) | Isolated repro (`repro.mjs` #3 บน `updateMenuItem` + ตรวจ `app/dashboard/menu/page.tsx:629-636`) | รายการหลังบันทึกยังคงแสดงชื่อหมวดหมู่เดิม/ใหม่และไม่หลุดจากตัวกรองหมวดหมู่ | `updateMenuItem` คืนแถวที่ไม่มี `category` ทำให้ UI ก่อนรีเฟรชแสดง `"ทั่วไป"` และหายจากตัวกรองจนกว่าจะรีเฟรชหน้า | **Fail** — สถานะชั่วคราวฝั่ง client ขัดกับสถานะถาวร (`FND-03`) | `EV-12` |
| `TC-14` | AI08, AI09 | RLS, constraints, advisory locks และ SQL smoke tests ต้องผ่านบน PostgreSQL/Supabase จริง | Documentary check ของ `drizzle/0000`–`0013` และ `tests/*.sql*` / `*.integration.mjs` (งดรันกับ live DB) | ยืนยัน schema, RLS, constraints บน DB จริงของ revision `2ca58a0` | ไม่ได้รันเพราะนโยบาย AUDIT ONLY ห้ามเชื่อมต่อฐานข้อมูลจริงหรือใช้ live credentials | **Blocked** — ขาดฐานข้อมูลทดสอบแยกส่วนที่ได้รับอนุญาต | `EV-03`, `EV-14` |
| `TC-15` | AI09 | ผู้ช่วย AI ต้องทำงานกับ Google Gemini API จริงได้ (รวม schema `responseFormat`), ตอบตรงข้อมูลเมนู และไม่หลุดงบ | Source review `lib/customer-ai.ts` + ตรวจ `docs/chatbot-troubleshooting.md` (งดเรียก live endpoint) | ยืนยัน HTTP 200, structured JSON acceptance, คุณภาพคำตอบ และ grounding จริง | ไม่ได้เรียก Gemini API จริงภายใต้ AUDIT ONLY; บันทึกในเอกสารเป็นผลทดสอบเดิมก่อน commit `2ca58a0` | **Blocked** — ห้ามใช้ live API key หรือติดต่อ live endpoint | `EV-02`, `EV-07` |
| `TC-16` | AI02, AI09 | เส้นทางหลักบนเบราว์เซอร์จริง (มือถือ/iPad/จอครัว) และ Google OAuth flow ทำงานได้ครบถ้วน | Source review + isolated mock render (งดใช้ live OAuth/browser) | ยืนยัน layout, touch target, audio, OAuth cookie/redirect จริง | ไม่ได้ทดสอบบนเบราว์เซอร์จริงหรือบัญชี Google จริงภายใต้ AUDIT ONLY | **Blocked** — ห้ามใช้ live credentials และไม่ได้รัน live browser E2E | `EV-01`, `EV-02` |

### ดัชนีหลักฐาน (Evidence Index)
- **`EV-01`:** [docs/demo-features.md](file:///c:/project_scansip/docs/demo-features.md#L27-L44), [docs/customer-cart.md](file:///c:/project_scansip/docs/customer-cart.md#L47), [docs/roles-and-kitchen.md](file:///c:/project_scansip/docs/roles-and-kitchen.md#L50-L65)
- **`EV-02`:** [docs/chatbot-troubleshooting.md](file:///c:/project_scansip/docs/chatbot-troubleshooting.md#L11-L74), [README.md](file:///c:/project_scansip/README.md#L26-L32), [.env.example](file:///c:/project_scansip/.env.example#L1-L8)
- **`EV-03`:** [docs/superpowers/specs/2026-11-22-operations-screens-design.md](file:///c:/project_scansip/docs/superpowers/specs/2026-11-22-operations-screens-design.md#L93-L115), [docs/customer-qr-expiry.md](file:///c:/project_scansip/docs/customer-qr-expiry.md#L11-L20), [drizzle/meta/_journal.json](file:///c:/project_scansip/drizzle/meta/_journal.json#L1-L104)
- **`EV-04`:** [components/customer-session-panel.tsx](file:///c:/project_scansip/components/customer-session-panel.tsx#L70-L98) และ [components/customer-session-panel.tsx](file:///c:/project_scansip/components/customer-session-panel.tsx#L125-L132)
- **`EV-05`:** [components/staff-invitations.tsx](file:///c:/project_scansip/components/staff-invitations.tsx#L42-L46), [components/logout-button.tsx](file:///c:/project_scansip/components/logout-button.tsx#L35-L107)
- **`EV-06`:** Static regex scan ทั่ว tracked source files (`app/`, `components/`, `hooks/`, `lib/`, `utils/`, `proxy.ts`, `next.config.ts`), [eslint.config.mjs](file:///c:/project_scansip/eslint.config.mjs#L8-L13), [utils/supabase/server.ts](file:///c:/project_scansip/utils/supabase/server.ts#L7-L10), [utils/supabase/client.ts](file:///c:/project_scansip/utils/supabase/client.ts#L4-L7), [app/page.tsx](file:///c:/project_scansip/app/page.tsx#L21-L39)
- **`EV-07`:** [lib/customer-ai.ts](file:///c:/project_scansip/lib/customer-ai.ts#L26-L155), [app/api/customer/chat/route.ts](file:///c:/project_scansip/app/api/customer/chat/route.ts#L10-L77), [components/customer-chatbot.tsx](file:///c:/project_scansip/components/customer-chatbot.tsx#L40-L79), [tests/customer-ai.test.mjs](file:///c:/project_scansip/tests/customer-ai.test.mjs#L1-L526)
- **`EV-08`:** [package.json](file:///c:/project_scansip/package.json#L1-L49), [proxy.ts](file:///c:/project_scansip/proxy.ts#L1-L19), [next.config.ts](file:///c:/project_scansip/next.config.ts#L1-L18), [lib/utils.ts](file:///c:/project_scansip/lib/utils.ts#L1), ผลการตรวจ `node_modules/cn/package.json`, `node_modules/next/types/global.d.ts`, `node_modules/next/dist/docs/01-app/03-api-reference/03-file-conventions/proxy.md`
- **`EV-09`:** [components/bill-board.tsx](file:///c:/project_scansip/components/bill-board.tsx#L19-L35), [components/service-request-board.tsx](file:///c:/project_scansip/components/service-request-board.tsx#L14-L30), [components/order-board.tsx](file:///c:/project_scansip/components/order-board.tsx#L73-L75), [app/api/tables/route.ts](file:///c:/project_scansip/app/api/tables/route.ts#L112-L122), [app/dashboard/orders/page.tsx](file:///c:/project_scansip/app/dashboard/orders/page.tsx#L1-L2), [app/frontdesk/orders/page.tsx](file:///c:/project_scansip/app/frontdesk/orders/page.tsx#L1-L2), [app/kitchen/page.tsx](file:///c:/project_scansip/app/kitchen/page.tsx#L1-L2)
- **`EV-10`:** Isolated synthetic repro `REPRO2_HIDDEN_REFRESH` (exit 0: `{"found":true,"className":"hidden","text":"อัปเดตสถานะ","alertText":"โหลดไม่สำเร็จ · กดอัปเดตสถานะเพื่อลองใหม่"}`) + [tests/service-panels.test.mjs](file:///c:/project_scansip/tests/service-panels.test.mjs#L54-L90)
- **`EV-11`:** Isolated synthetic repro `REPRO1_LOGOUT` (exit 0: `{"logoutProps":{},"btnType":"button","btnText":"","btnClass":null,"btnAriaLabel":null}`) + [tests/staff-invitations-ui.test.mjs](file:///c:/project_scansip/tests/staff-invitations-ui.test.mjs#L10-L15)
- **`EV-12`:** Isolated synthetic repro `REPRO3_MENU_EDIT` (exit 0: `{"success":true,"categoryId":"11111111-1111-4111-8111-111111111111","hasCategoryProp":false,"categoryValue":null}`) + [app/actions/menu.ts](file:///c:/project_scansip/app/actions/menu.ts#L53-L67), [app/dashboard/menu/EditMenuItemModal.tsx](file:///c:/project_scansip/app/dashboard/menu/EditMenuItemModal.tsx#L140-L145), [app/dashboard/menu/page.tsx](file:///c:/project_scansip/app/dashboard/menu/page.tsx#L625-L636)
- **`EV-13`:** Isolated synthetic repros `REPRO4_AI_BUDGET` (`floatAnswer: "แนะนำ 2 เมนูนี้ค่ะ ยอดรวม 90.30000000000001 บาทค่ะ"`, `collisionRecs: []`), `REPRO5_SHELL_500_REDIRECT` (`{"pushed":["/onboarding"]}`), `REPRO6_POST_STORE_LOGO` (`{"status":201,"savedLogoUrl":null}`) + [components/dashboard-shell.tsx](file:///c:/project_scansip/components/dashboard-shell.tsx#L88-L101), [app/dashboard/menu/page.tsx](file:///c:/project_scansip/app/dashboard/menu/page.tsx#L84-L108), [app/dashboard/page.tsx](file:///c:/project_scansip/app/dashboard/page.tsx#L432-L448), [app/api/store/route.ts](file:///c:/project_scansip/app/api/store/route.ts#L30-L41)
- **`EV-14`:** ผลรันคำสั่ง `npm test` (`node --test tests/*.test.mjs`): `435 pass, 0 fail, 0 skipped`, `TEST_EXIT=0`, duration `15.87s`
- **`EV-15`:** ผลรันคำสั่ง `npx --no-install tsc --noEmit --incremental false` (`TSC_EXIT=0`) และ `npm run lint -- --max-warnings=0` (`LINT_EXIT=0`); ยืนยัน `tsconfig.tsbuildinfo` timestamp ไม่เปลี่ยนแปลง (`2026-12-02 16:48:00 UTC`) และ `git status --short` ว่างเปล่า
- **`EV-16`:** ผลพยายามรัน `next typegen` และ `next build --webpack` ในสำเนาแยกใต้ disposable scratch: `mklink /J` ถูกปฏิเสธด้วย `Access is denied`, `TYPEGEN_EXIT=1`, `BUILD_EXIT=1` (E403 offline npm registry lookup เนื่องจากไม่มี `node_modules` ในสำเนาแยก)

---

## 4. ตารางวิเคราะห์เฉพาะทาง (Specialist Tables: AI01–AI09)

### 4.1 AI01 & AI09 — บัญชีคำกล่าวอ้าง ฟีเจอร์ × Implementation × ผลลัพธ์จริง และการจำแนกสถานะ (Delivery Matrix)

> การจำแนกสถานะคำกล่าวอ้าง (`Complete` / `Partial` / `Simulated` / `Unreachable` / `Contradicted` / `Unverified`) แยกต่างหากจากสถานะ Case ใน Evidence Ledger โดยอ้างอิงโหมดที่ตั้งใจและหลักฐานความเข้าถึงได้จริง

| Claim ID | ฟีเจอร์ที่สัญญา (Requirement Source) | Intended Mode & Active Flags | Reachable Entry Point | Adapter / Persistence | Test Assertions & Observed Outcome | Classification | Ledger Ref |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `CLM-01` | หน้าแรกแนวเมนูกระดาษ + สลับธีมสว่าง/มืดทั่วเว็บ + ครัวเริ่มต้นมืด (`2026-11-21`, `2026-11-22-theme-toggle`) | Production; static preview บนหน้าแรกตามสเปก; flag `scansip-theme` ใน `localStorage` | `/`, `<ThemeToggle />`, `<ThemeController />` | Client `localStorage` + CSS `.landing` / `.dark` | `landing-page.test.mjs`, `theme-toggle.test.mjs` ผ่านครบ; โค้ดและ CSS ตรงสเปก (ยังไม่ตรวจภาพหน้าจอบนเบราว์เซอร์จริง) | **Complete** (ในขอบเขตโค้ด/unit test) | `TC-04`, `TC-16` |
| `CLM-02` | เข้าสู่ระบบ Google OAuth, สร้างร้าน onboarding, และยืนยัน/ปฏิเสธคำเชิญพนักงาน (`roles-and-kitchen.md`) | Production; `NEXT_PUBLIC_SUPABASE_*`, `DATABASE_URL` | `/owner/login` → `/auth/callback` → `/workspace` / `/owner/onboarding` | Supabase Auth + Drizzle `stores`, `staff`, `categories` | Backend & invitation tests ผ่านบน mock แต่ `/workspace` render `<LogoutButton />` ว่างเปล่า (`FND-01`) และ `POST /api/store` ทิ้ง `logoUrl` (`FND-06`) | **Partial** | `TC-03`, `TC-09`, `TC-12`, `TC-16` |
| `CLM-03` | ตะกร้าลูกค้าคงอยู่หลังรีเฟรช + กันออเดอร์ซ้ำ (`requestId`) + QR อายุ 24 ชม. (`customer-cart.md`, `customer-qr-expiry.md`) | Production; `DATABASE_URL` | `/r/[storeSlug]/table/[tableNumber]?token=...` | `localStorage` + `POST /api/orders` + Drizzle `orders`, `order_items`, `tables` | `customer-cart.test.mjs`, `order-idempotency.test.mjs`, `customer-qr.test.mjs` ผ่านครบ แต่ยืนยันได้เฉพาะบน simulated boundary ยังไม่รันบน DB/เบราว์เซอร์จริง | **Simulated** | `TC-11`, `TC-14`, `TC-16` |
| `CLM-04` | แผงออเดอร์ลูกค้า, เรียกพนักงาน, ขอเช็กบิล, PromptPay QR และ **ปุ่มอัปเดตสถานะเอง** (`customer-cart.md`) | Production; `promptPayNumber` ของร้าน | `/r/[storeSlug]/table/[tableNumber]` → `CustomerSessionPanel` | `GET /api/customer/session`, `POST /api/customer/requests`, local EMVCo PromptPay | ประวัติ/คำขอ/PromptPay เชื่อมจริง แต่ปุ่ม `"อัปเดตสถานะ"` มี `className="hidden"` ขัดกับเอกสารและข้อความ error ที่สั่งให้กด (`FND-02`) | **Contradicted** | `TC-02`, `TC-10` |
| `CLM-05` | ผู้ช่วย AI แนะนำเมนูตามความชอบและไม่เกินงบ (`demo-features.md`, `chatbot-troubleshooting.md`, `2ca58a0`) | Production (optional); `GEMINI_AI_API_KEY`, `GEMINI_MODEL`, `GEMINI_FALLBACK_MODEL`, `CHAT_DAILY_STORE_LIMIT` | ปุ่ม `"ถาม AI ช่วยเลือกเมนู"` → `CustomerChatbot` → `POST /api/customer/chat` | `lib/customer-ai.ts` → Gemini REST API; โควตาใน `chat_rate_limits` (ไม่เก็บข้อความแชต) | **แยกหลักฐาน:** (1) *Adapter wiring* เชื่อมครบพร้อมโควตา/fallback/menu filter บน mock แต่มีบั๊ก float total และ false budget collision (`FND-04`) + เอกสาร timeout ขัดแย้ง (`FND-07`); (2) *Model quality / grounding / live schema* = **Unverified** (ไม่ได้เรียก live Gemini) | **Partial** (Model quality: **Unverified**) | `TC-01`, `TC-05`, `TC-09`, `TC-15` |
| `CLM-06` | หน้าจอหน้าร้านจอเดียว: ผังโต๊ะ 6 สถานะ, แผงบิล, เสิร์ฟรายออเดอร์, รับเงินสด/โอน, ปิดโต๊ะ (`demo-features.md`, `2026-11-22-ops`) | Production; `DATABASE_URL` | `/frontdesk`, `/dashboard/tables`, `/owner/tables` → `FrontdeskBoard` | `/api/tables`, `/api/bills`, `/api/bills/[id]/payment`, `/api/orders/[id]`, `/api/service-requests` | `frontdesk-board.test.mjs`, `bills.test.mjs`, `serving-payments.test.mjs` ผ่านครบทุกงานบน simulated boundary ยังไม่ได้ทดสอบบน DB/iPad จริง | **Simulated** | `TC-12`, `TC-16` |
| `CLM-07` | ต่ออายุ QR (`renew_qr`) จากหน้าผังโต๊ะ (`2026-11-22-operations-screens-design.md:94`) | ขัดแย้งกับ `customer-qr-expiry.md:11` (ระบุถอดจาก UI) | **ไม่มีใน UI** (มีเฉพาะ `POST /api/tables { action: "renew_qr" }`) | Drizzle `tables` (`currentQrToken`, `qrExpiresAt`) | API ผ่าน unit test (`customer-qr.test.mjs`) แต่เข้าไม่ถึงจาก `FrontdeskBoard` หรือ `useFloor` | **Unreachable** | `TC-01`, `TC-03` |
| `CLM-08` | หน้าครัว: ใบออเดอร์เรียงรอนานสุด, แถบสีเวลารอ, ปุ่ม 64px, อัปเดตรายเมนู/ทั้งใบ (`roles-and-kitchen.md`, `2026-11-22-ops`) | Production | `/kitchen` → `OrderBoard(mode="kitchen")` | `GET /api/orders`, `PATCH /api/orders/[id]` | ฟังก์ชันหลักผ่านบน mock แต่ไม่มีป้าย `"ครั้งที่ n"` ตามสเปก 22 พ.ย. (จงใจตัดออกโดยไม่อัปเดตสเปก) และยังไม่ทดสอบบน DB/จอครัวจริง | **Partial** | `TC-01`, `TC-12`, `TC-16` |
| `CLM-09` | จัดการเมนูและอัปโหลดรูปภาพ (CRUD, `sharp` decode, โควตา, cleanup) (`write-abuse-protection.md`) | Production; `SUPABASE_SERVICE_ROLE_KEY`, `DATABASE_URL` | `/dashboard/menu` → `POST /api/menu`, `PATCH /api/menu/[id]`, Server Actions `menu.ts` | Supabase Storage (`menu-photos`) + Drizzle `menu_items`, `chat_rate_limits` | สร้าง/ลบ/ตรวจไฟล์/cleanup ผ่านบน mock แต่การแก้ไขเมนู (`updateMenuItem`) ไม่คืน `category` ทำให้ป้ายเพี้ยน/หายจากตัวกรอง (`FND-03`) และหน้าเมนูกลืน fetch error เป็นรายการว่าง (`FND-05`) | **Partial** | `TC-08`, `TC-09`, `TC-13` |
| `CLM-10` | แดชบอร์ดภาพรวม รายงานยอดขาย/รับเงินจริง และส่งออก CSV (`demo-features.md`, `README.md`) | Production | `/dashboard`, `/dashboard/reports` | `GET /api/dashboard/stats`, `GET /api/reports` → Drizzle `orders`, `bill_payments` | รายงานรับเงินและ CSV ผ่านบน mock แต่ `DashboardShell` redirect `/onboarding` เมื่อ `/api/store` คืน 500 และตารางออเดอร์ล่าสุดแสดงป้ายสีเขียวให้ `pending`/`cancelled` (`FND-05`) | **Partial** | `TC-08`, `TC-09` |
| `CLM-11` | จัดการพนักงาน RBAC และตั้งค่าร้าน/จำนวนโต๊ะ (`roles-and-kitchen.md`, `2026-11-22-ops`) | Production | `/dashboard/staff`, `/dashboard/settings` | `/api/staff*`, `/api/store`, `/api/tables` (`sync_tables`) | `role-access.test.mjs`, `store-settings.test.mjs`, `table-count-settings.test.mjs` ผ่านบน simulated boundary ยังไม่ทดสอบบน DB จริง | **Simulated** | `TC-12`, `TC-14` |
| `CLM-12` | Production build พร้อมใช้งาน (`README.md`, สเปกตรวจรับ) | Release build (`next typegen` + `next build`) | CLI `npm run build` / `npm run build -- --webpack` | Next.js Webpack/Turbopack bundler | Blocked ในสำเนาแยกเพราะ sandbox ห้าม `mklink /J` และเอกสารเดิมระบุ Windows ติด `EPERM` มาตั้งแต่ ต.ค. 2026 | **Unverified** | `TC-07` |

---

### 4.2 AI02 & AI06 — ตาราง Reachability และความซ้อนทับของโค้ด/เส้นทาง (Reachability & Consistency)

| Component / Endpoint | ถูกเรียกใช้จาก Route จริงหรือไม่ | เส้นทางที่ใช้งานจริงแทนที่ | ความไม่สอดคล้องที่พบ | Ref |
| --- | --- | --- | --- | --- |
| `CustomerSessionPanel` ปุ่ม `"อัปเดตสถานะ"` ([customer-session-panel.tsx:90-97](file:///c:/project_scansip/components/customer-session-panel.tsx#L90-L97)) | **ไม่ (ซ่อนด้วย `className="hidden"`)** | Auto-polling ทุก 5 วินาที | ข้อความ error L71, L131 ยังสั่งให้ผู้ใช้กดปุ่มที่มองไม่เห็น | `FND-02`, `TC-02` |
| `StaffInvitations` `<LogoutButton />` ([staff-invitations.tsx:45](file:///c:/project_scansip/components/staff-invitations.tsx#L45)) | **Render แต่ว่างเปล่า (0 text/icon/label)** | หน้าอื่นทุกหน้าส่ง `children` ให้ `LogoutButton` | หน้า `/workspace` ไม่มีปุ่มออกจากระบบที่เห็นหรือเข้าถึงได้ | `FND-01`, `TC-03` |
| `BillBoard` (`mode="live"`) & `ServiceRequestBoard` ([bill-board.tsx:19-30](file:///c:/project_scansip/components/bill-board.tsx#L19-L30), [service-request-board.tsx](file:///c:/project_scansip/components/service-request-board.tsx#L14)) | **ไม่ (Unreachable)** | `FrontdeskBoard` (`/frontdesk`, `/dashboard/tables`); route ประวัติส่ง `mode="history"` เท่านั้น | `tests/service-panels.test.mjs` ยังทดสอบ UI เก่านี้หลายข้อแทน/คู่กับ `FrontdeskBoard` | `FND-06`, `TC-03`, `TC-10` |
| `OrderBoard` (`mode="frontdesk"`) ([order-board.tsx:73-74](file:///c:/project_scansip/components/order-board.tsx#L73-L74)) | **ไม่ (Unreachable)** | `/kitchen` ส่ง `mode="kitchen"` เท่านั้น | ชี้ไปยัง `<BillBoard />` (`live` mode) ที่ไม่ได้ใช้แล้ว | `FND-06`, `TC-03` |
| `POST /api/tables` (`action: "renew_qr"`) ([app/api/tables/route.ts:112-122](file:///c:/project_scansip/app/api/tables/route.ts#L112-L122)) | **ไม่จาก UI** (เรียกได้เฉพาะ API ตรง) | ปิดโต๊ะแล้วเปิดรอบใหม่ตาม `docs/customer-qr-expiry.md` | ขัดแย้งกับสเปก 22 พ.ย. 2026 ที่ยังระบุว่าเป็นฟีเจอร์ห้ามหาย | `FND-06`, `FND-07` |
| `POST /api/store` ([app/api/store/route.ts:30-41](file:///c:/project_scansip/app/api/store/route.ts#L30-L41)) | **ไม่จาก UI** | `/owner/onboarding` เรียก Server Action `createStoreOnboarding` โดยตรง | `POST /api/store` ไม่ส่งต่อ `logoUrl` (`REPRO6_POST_STORE_LOGO`) | `FND-06`, `TC-09` |
| `POST /api/categories`, `GET /api/menu/[id]`, `DELETE /api/menu/[id]`, `GET /api/orders/[id]` | **ไม่จาก UI** | สร้างหมวดเริ่มต้นตอน onboarding; ลบเมนูผ่าน Server Action `deleteMenuItem`; โหลดออเดอร์ผ่าน `/api/customer/session` & `/api/bills` | มี API ซ้ำซ้อน/ไม่ได้ผูกกับ UI แต่ยังมี auth guard ครบ | `FND-06` |
| `updateMenuItem` vs `POST /api/menu` ([app/actions/menu.ts:53-67](file:///c:/project_scansip/app/actions/menu.ts#L53-L67) vs [app/api/menu/route.ts:44-75](file:///c:/project_scansip/app/api/menu/route.ts#L44-L75)) | **ใช่ทั้งคู่** (`/dashboard/menu`) | — | `POST /api/menu` แนบ `category` แต่ `updateMenuItem` ไม่แนบ ทำให้การ์ดหลังแก้ไขเพี้ยนเป็น `"ทั่วไป"` | `FND-03`, `TC-09`, `TC-13` |
| `dashboard/stats` `statusClass` vs `dashboard/page.tsx` ([stats/route.ts:131-137](file:///c:/project_scansip/app/api/dashboard/stats/route.ts#L131-L137) vs [dashboard/page.tsx:432-448](file:///c:/project_scansip/app/dashboard/page.tsx#L432-L448)) | **ใช่** (`/dashboard`) | — | API ส่ง `statusClass` แยกสี `cancelled` (rose) และ `pending` แต่ UI ละเลยและแสดงสีเขียว `<CheckCheck />` ให้ทั้ง `pending`, `completed`, `cancelled` | `FND-05`, `TC-09` |
| การคิดเงิน `lib/customer-ai.ts` vs `lib/payments.ts` & `lib/bills-server.ts` | **ใช่** (`/api/customer/chat`) | — | ฝั่งบิลคิดเป็นสตางค์ (`integer cents`) แต่ `setTotal` ใน `customer-ai.ts` ใช้ floating-point (`90.30000000000001`) | `FND-04`, `TC-09` |

---

### 4.3 AI03 & AI05 — ตาราง Simulation/Placeholder และ Suppressions

| ประเภท | ตำแหน่งไฟล์และบรรทัด | สิ่งที่ตรวจพบ | พฤติกรรมที่ถูกซ่อน / ผลกระทบ | การประเมิน |
| --- | --- | --- | --- | --- |
| Static Demo Preview | [app/page.tsx:21-39](file:///c:/project_scansip/app/page.tsx#L21-L39) | `MENU_TODAY`, `CART`, `TICKETS` แบบคงที่ | ใช้เป็นตัวอย่างหน้าจอในหน้า landing เท่านั้น | **ตั้งใจตามสเปก** (`2026-11-21-landing-redesign`) |
| Env Placeholder Fallback | [utils/supabase/server.ts:7-10](file:///c:/project_scansip/utils/supabase/server.ts#L7-L10), [utils/supabase/client.ts:4-7](file:///c:/project_scansip/utils/supabase/client.ts#L4-L7) | `"https://placeholder.supabase.co"` / `"placeholder-anon-key"` | หาก env ขาดและถูกเรียกตรง จะไม่ fail-fast แต่พยายามเรียกโดเมน placeholder | **P3 (`FND-08`)** |
| Unsafe Type Assertion | [app/dashboard/menu/EditMenuItemModal.tsx:142](file:///c:/project_scansip/app/dashboard/menu/EditMenuItemModal.tsx#L142) | `onSuccess(result.data as MenuItem)` | ซ่อนความจริงที่ `updateMenuItem` ไม่ได้คืนฟิลด์ `category` จนทำให้ UI เพี้ยนหลังแก้เมนู | **P2 (`FND-03`)** |
| Swallowed Fetch Error + Bad Fallback | [components/dashboard-shell.tsx:89-100](file:///c:/project_scansip/components/dashboard-shell.tsx#L89-L100) | `.catch(() => {})` และ `else if (!json.data) router.push("/onboarding")` | กลืน network error และเมื่อ `/api/store` คืน 500 จะดีดเจ้าของร้านที่มีร้านอยู่แล้วไป `/onboarding` | **P2 (`FND-05`)** |
| Swallowed Load Error as Empty State | [app/dashboard/menu/page.tsx:84-108](file:///c:/project_scansip/app/dashboard/menu/page.tsx#L84-L108) | `catch` ทำเพียง `console.error` โดยไม่ตั้ง error state | เมื่อโหลด `/api/menu` ล้มเหลว เจ้าของร้านเห็น `"ไม่พบรายการอาหารในหมวดนี้"` ราวกับเมนูถูกลบหมด | **P2 (`FND-05`)** |
| Silent Auth Fallback on Home | [app/page.tsx:241-244](file:///c:/project_scansip/app/page.tsx#L241-L244) | `catch { user = null; userStore = null; }` | หาก Supabase/DB ล่มขณะเปิดหน้าแรก จะลดระดับเป็นปุ่ม `"เข้าสู่ระบบ"` อย่างเงียบ (ยอมรับได้สำหรับ public landing แต่ไม่ log สาเหตุ) | หมายเหตุเชิงปฏิบัติการ |
| Swallowed Retry Error (Logged Inside) | [lib/customer-ai.ts:62-65](file:///c:/project_scansip/lib/customer-ai.ts#L62-L65) | `catch { // Fall through ... }` รอบ budget retry | รอบ retry ถูก log ภายใน `requestMenuAnswer` ก่อน throw แล้วตกไปตอบข้อความปลอดภัย `"ยังจัดชุดให้พอดีงบไม่ได้"` (ข้อสังเกต: คอมเมนต์ระบุว่า first failure was logged แม้รอบแรกสำเร็จแต่เกินงบ) | ยอมรับได้ (fail-safe) |
| Downgraded Lint Rule & Img Suppress | [eslint.config.mjs:10](file:///c:/project_scansip/eslint.config.mjs#L10) + 4 จุด `eslint-disable @next/next/no-img-element` | `"react-hooks/set-state-in-effect": "warn"` | หากผู้พัฒนารัน `npm run lint` โดยไม่ใส่ `--max-warnings=0` จะไม่ block commit เมื่อเกิด `set-state-in-effect` ใหม่; `no-img-element` ใช้กับรูปที่ผู้ใช้/ร้านอัปโหลด | **P3 (`FND-08`)** |

---

### 4.4 AI04 — Dependency Reality & Framework Conventions

| รายการตรวจ | หลักฐานที่ตรวจพบ | สถานะ |
| --- | --- | --- |
| `package.json` vs Imports | แพ็กเกจใน `dependencies` ทั้ง 14 ตัวติดตั้งใน `node_modules` ตรงรุ่นและถูกใช้งานจริง (`@base-ui/react@1.9.0` ผ่าน subpaths ใน `components/ui/*`, `cn@0.5.0` จาก `shadcn-ui/cn` แทน `clsx`+`tailwind-merge` ใน `lib/utils.ts`) | **Pass** |
| `import "server-only"` (13 ไฟล์ใน `lib/` และ `utils/`) | ไม่มีแพ็กเกจ `server-only` ใน `package.json` หรือ `node_modules` แต่ตรวจสอบใน `node_modules/next/types/global.d.ts:49-59` ยืนยันว่า **Next.js 16.4.6 ให้การรองรับ `server-only` ระดับ compiler/types ในตัว** | **Pass** (ไม่ใช่ phantom bug) |
| Next.js 16.4.6 `proxy.ts` & `next.config.ts` | [proxy.ts](file:///c:/project_scansip/proxy.ts#L1-L19) export `proxy` + `config.matcher` ตรงตาม `node_modules/next/dist/docs/01-app/03-api-reference/03-file-conventions/proxy.md`; `experimental.serverActions.bodySizeLimit` ตรงตาม `config-shared.d.ts:1088-1092` | **Pass** |
| TypeScript & ESLint Checks | `npx --no-install tsc --noEmit --incremental false` → **Exit 0**; `npm run lint -- --max-warnings=0` → **Exit 0** (0 errors, 0 warnings) | **Pass** |
| Production Build Check (`next build`) | พยายามรันในสำเนาแยกถูก sandbox ปฏิเสธ `mklink /J` (`Access is denied`) จึงยืนยันผล build ของ revision `2ca58a0` ไม่ได้ | **Blocked** (`TC-07`) |

---

### 4.5 AI07 — Test Credibility (ความน่าเชื่อถือของชุดทดสอบ)

ชุดทดสอบที่มีอยู่ใน `npm test` (`tests/*.test.mjs`, 40 ไฟล์, 435 กรณี) มีจุดแข็งชัดเจนในฝั่ง **business logic & API boundary** (ไม่พบ assertion ว่างเปล่าแบบ `assert.ok(true)` และตรวจ error status, rollback, rate limit, CSRF, store isolation ได้ละเอียด) แต่พบ **ข้อจำกัดและช่องโหว่เชิงโครงสร้าง 4 ประการ** จากการใช้ custom mock React + in-memory DB fixture ([tests/helpers.mjs](file:///c:/project_scansip/tests/helpers.mjs)):

| ไฟล์ทดสอบ | สิ่งที่ตรวจจับได้จริง | สิ่งที่หลุดรอด / Unverified | หลักฐานยืนยัน |
| --- | --- | --- | --- |
| [tests/service-panels.test.mjs](file:///c:/project_scansip/tests/service-panels.test.mjs#L54-L160) | polling serialization, stale payment 409, cancellation reason, PromptPay TLV/CRC | **พลาดปุ่ม `className="hidden"`:** เรียก `button(tree, "อัปเดตสถานะ").props.onClick()` 4 จุดโดยไม่ตรวจว่าปุ่มถูกซ่อนด้วย CSS และยังทดสอบ `ServiceRequestBoard` กับ `BillBoard` live mode ที่ไม่มี route ใดใช้งานแล้ว | `EV-10`, `FND-02`, `FND-06` |
| [tests/staff-invitations-ui.test.mjs](file:///c:/project_scansip/tests/staff-invitations-ui.test.mjs#L12) | ป้องกัน double-click, ปฏิเสธ external redirect, DELETE decline | **Overmocked child component:** mock `"@/components/logout-button": { LogoutButton: "LogoutButton" }` ทำให้ไม่เห็นว่า `<LogoutButton />` ถูกเรียกแบบไม่มี `children`/label จน render เป็นปุ่มว่างเปล่า | `EV-11`, `FND-01` |
| [tests/customer-ai.test.mjs](file:///c:/project_scansip/tests/customer-ai.test.mjs#L1-L526) | โควตา, การกรองเมนูต่างร้าน/ของหมด, fallback 503, Retry-After, budget retry กับจำนวนเต็ม | **Simulated provider เท่านั้น:** ไม่ได้ทดสอบราคาทศนิยมสตางค์ (`45.10 + 45.20`), ไม่ได้ทดสอบเลขที่ไม่ใช่งบในข้อความ (`"มา 2 คน"`), และไม่พิสูจน์ว่า Gemini API จริงยอมรับ schema หรือคุณภาพคำตอบ | `EV-13`, `FND-04`, `TC-15` |
| [tests/helpers.mjs](file:///c:/project_scansip/tests/helpers.mjs#L1-L105) + 40 ไฟล์ `*.test.mjs` | ตรรกะ handler, role/store check, state machine | **ไม่ครอบคลุม PostgreSQL จริง, Next.js SSR/routing จริง และ DOM/CSS จริง:** ไม่ตรวจ SQL constraints/indexes/RLS จริง, ไม่ตรวจ `EditMenuItemModal` → `MenuManagementPage` state merge หลัง `updateMenuItem` (`FND-03`), และไม่ตรวจ `DashboardShell` เมื่อ `/api/store` คืน 500 (`FND-05`) | `EV-12`, `EV-13`, `TC-14`, `TC-16` |

---

### 4.6 AI08 — Persistence & Client-vs-Durable State

| เส้นทาง / ฟีเจอร์ | สถานะชั่วคราว (Client State) | สถานะถาวร (Durable State) | พฤติกรรมหลังรีเฟรช / ทำซ้ำ | ผลการตรวจ |
| --- | --- | --- | --- | --- |
| ตะกร้าลูกค้า + ส่งออเดอร์ (`useCustomerCart`, `POST /api/orders`) | `localStorage` แยกตาม `[store, table, session]` + `requestId` | `orders`, `order_items` (unique index `orders_request_key_unique`) | รีเฟรชแล้วยังอยู่; ส่งซ้ำด้วย `requestId` เดิมคืนออเดอร์เดิมไม่เบิ้ล; ล้างเมื่อส่งสำเร็จหรือโต๊ะปิด | **Pass บน simulated boundary** (`TC-11`) |
| รับเงินรวมบิล + ปิดโต๊ะ (`useBills`, `POST /api/bills/[id]/payment`, `POST /api/tables`) | `stale` flag ปิดปุ่มรับเงินจนโหลดล่าสุดสำเร็จ | `bill_payments`, `orders.payment_status`, `tables` (ล็อก `stores → tables → orders`) | ยอดเปลี่ยนระหว่างตรวจคืน 409 ไม่บันทึกบางส่วน; ปิดโต๊ะไม่ได้จนทำ เสิร์ฟ และรับเงินครบ | **Pass บน simulated boundary** (`TC-12`) |
| แก้ไขเมนู (`EditMenuItemModal` → `updateMenuItem`) | `MenuManagementPage` แทนที่รายการใน `items` ด้วย `result.data` | `menu_items.category_id` บันทึกลง DB ถูกต้อง | **ก่อนรีเฟรช:** `updated.category` เป็น `undefined` → ป้ายกลายเป็น `"ทั่วไป"` และหายจากตัวกรองหมวดหมู่; **หลังรีเฟรช:** กลับมาถูกต้อง | **Fail** (`TC-13`, `FND-03`) |
| แชตบอต AI (`CustomerChatbot`, `/api/customer/chat`) | ประวัติแชตอยู่ใน React memory เท่านั้น (หายเมื่อรีเฟรชตามเอกสาร) | เก็บเฉพาะตัวนับโควตาใน `chat_rate_limits` (ไม่เก็บข้อความแชต) | รีเฟรชล้างประวัติแชตแต่โควตาคงอยู่ข้าม instance และข้ามการออก QR ใหม่ | **Pass บน simulated boundary** (`TC-05`) |

---

## 5. ข้อค้นพบที่ยืนยันแล้ว จัดกลุ่มตามสาเหตุราก (Confirmed Findings)

### `FND-01` — ปุ่มออกจากระบบในหน้า `/workspace` ว่างเปล่าและเข้าถึงไม่ได้
- **Severity:** `P1` (Major impact)
- **Affected journey:** พนักงานที่เพิ่งล็อกอิน Google หรือผู้ใช้ที่เข้า `/workspace` แล้วต้องการออกจากระบบ/เปลี่ยนบัญชี Google
- **Business impact:** พนักงานที่ล็อกอินผิดบัญชี Google (เช่น เครื่อง iPad ใช้ร่วมกันในร้าน) ไม่เห็นปุ่มออกจากระบบบน `/workspace` ทำให้ติดค้างอยู่ที่หน้าเลือกคำเชิญและสลับบัญชีไม่ได้
- **Evidence:** [components/staff-invitations.tsx:45](file:///c:/project_scansip/components/staff-invitations.tsx#L45) เรียก `<LogoutButton />` โดยไม่ส่ง props ใดๆ ขณะที่ [components/logout-button.tsx:97-106](file:///c:/project_scansip/components/logout-button.tsx#L97-L106) render `<button type="button">{children}</button>` ไม่มีค่าเริ่มต้น; [tests/staff-invitations-ui.test.mjs:12](file:///c:/project_scansip/tests/staff-invitations-ui.test.mjs#L12) mock `LogoutButton` จึงไม่พบข้อบกพร่อง (`EV-05`, `EV-11`)
- **Safe reproduction:** Render `StaffInvitations` ด้วย `LogoutButton` ตัวจริง (ไม่ mock) ใน isolated Node harness → ได้ผล `{"logoutProps":{},"btnType":"button","btnText":"","btnClass":null,"btnAriaLabel":null}`
- **Confidence:** High (ยืนยันทั้งซอร์สโค้ดและ runtime reproduction)
- **Smallest proposed correction:** ส่ง label/ไอคอนและสไตล์ให้ `<LogoutButton>` ใน `components/staff-invitations.tsx` (เช่น `variant="outline"` พร้อมข้อความ `"ออกจากระบบ"`) และกำหนดค่าเริ่มต้น `children = "ออกจากระบบ"` ใน `components/logout-button.tsx` เพื่อกันการลืมในอนาคต
- **Measurable retest:** เพิ่ม test ใน `tests/staff-invitations-ui.test.mjs` ที่ไม่ mock `LogoutButton` (หรือตรวจ props ที่ส่งเข้า) แล้วยืนยันว่ามีปุ่มที่มีข้อความหรือ `aria-label` ไม่ว่าง และเปิด dialog ยืนยันออกจากระบบได้จริง

### `FND-02` — ปุ่ม "อัปเดตสถานะ" ของลูกค้าถูกซ่อนด้วย `className="hidden"` ขัดกับคำสัญญาและข้อความแจ้งเตือน
- **Severity:** `P1` (Major impact)
- **Affected journey:** ลูกค้าติดตามสถานะออเดอร์/คำขอพนักงานเมื่อเกิดข้อผิดพลาดเครือข่ายหรือหลังส่งคำขอเรียกพนักงาน/เช็กบิล
- **Business impact:** เมื่อการโหลดประวัติออเดอร์หรือส่งคำขอล้มเหลว ระบบแสดงข้อความแจ้งเตือนสั่งให้ลูกค้า `"กดอัปเดตสถานะเพื่อลองใหม่"` แต่ปุ่มนั้นถูกซ่อนด้วย `display: none` ลูกค้าไม่สามารถกดรีเฟรชเองได้ตามคำแนะนำและตามที่ระบุใน [docs/customer-cart.md:47](file:///c:/project_scansip/docs/customer-cart.md#L47)
- **Evidence:** [components/customer-session-panel.tsx:90-97](file:///c:/project_scansip/components/customer-session-panel.tsx#L90-L97) ใส่ `className="hidden"` ให้ปุ่ม `"อัปเดตสถานะ"`, บรรทัด [71](file:///c:/project_scansip/components/customer-session-panel.tsx#L71) และ [131](file:///c:/project_scansip/components/customer-session-panel.tsx#L131) อ้างอิงให้ลูกค้ากดปุ่มนั้น, และ [tests/service-panels.test.mjs:54,73,86,89](file:///c:/project_scansip/tests/service-panels.test.mjs#L54-L90) คลิกปุ่มที่ซ่อนอยู่โดยไม่ตรวจ class `hidden` (`EV-04`, `EV-10`)
- **Safe reproduction:** Render `CustomerSessionPanel` ด้วย mocked fetch คืน 500 ใน isolated Node harness → ได้ผล `{"found":true,"className":"hidden","text":"อัปเดตสถานะ","alertText":"โหลดไม่สำเร็จ · กดอัปเดตสถานะเพื่อลองใหม่"}`
- **Confidence:** High (ยืนยันทั้งซอร์สโค้ดและ runtime reproduction)
- **Smallest proposed correction:** นำ `className="hidden"` ออกจากปุ่ม `"อัปเดตสถานะ"` ใน `components/customer-session-panel.tsx` (ปรับเป็นปุ่ม `variant="outline"` ขนาด `min-h-11` อย่างน้อยเมื่อแสดง error หรือแสดงตลอดตามเอกสาร) หรือหากตั้งใจตัดปุ่มออกให้ลบปุ่มและเพิ่มปุ่ม `"ลองอีกครั้ง"` เฉพาะตอน error พร้อมอัปเดตข้อความบรรทัด 71, 131 และ `docs/customer-cart.md` ให้ตรงกัน
- **Measurable retest:** เพิ่ม assertion ใน `tests/service-panels.test.mjs` ว่าปุ่ม `"อัปเดตสถานะ"` (หรือปุ่ม retry ตอน error) ต้องไม่มี class `hidden` / `sr-only` และเมื่อกดต้องยิง `GET /api/customer/session` ใหม่สำเร็จ

### `FND-03` — การแก้ไขเมนู (`updateMenuItem`) ไม่คืนข้อมูล `category` ทำให้ป้ายหมวดหมู่เพี้ยนเป็น "ทั่วไป" และหายจากตัวกรอง
- **Severity:** `P2` (Material friction)
- **Affected journey:** เจ้าของร้านแก้ไขชื่อ ราคา รูปภาพ หรือหมวดหมู่ของเมนูใน `/dashboard/menu`
- **Business impact:** ทันทีที่กดบันทึกการแก้ไข ป้ายหมวดหมู่บนการ์ดเมนูเปลี่ยนเป็น `"ทั่วไป"` และหากเจ้าของร้านกำลังเปิดแท็บกรองหมวดหมู่อยู่ เมนูที่เพิ่งแก้จะหายไปจากหน้าจอทันที สร้างความสับสนว่าข้อมูลหายหรือหมวดหมู่หลุดจนกว่าจะรีเฟรชหน้า
- **Evidence:** [app/actions/menu.ts:53-67](file:///c:/project_scansip/app/actions/menu.ts#L53-L67) คืนเฉพาะ `saved` ไม่มี `category`; [app/dashboard/menu/EditMenuItemModal.tsx:142](file:///c:/project_scansip/app/dashboard/menu/EditMenuItemModal.tsx#L142) ใช้ `as MenuItem`; [app/dashboard/menu/page.tsx:117,375,632](file:///c:/project_scansip/app/dashboard/menu/page.tsx#L625-L636) อ้าง `item.category?.name` (`EV-12`)
- **Safe reproduction:** เรียก `updateMenuItem` ผ่าน `tests/helpers.mjs` ด้วย `categoryId` ที่มีอยู่จริง → ได้ผล `{"success":true,"categoryId":"11111111-1111-4111-8111-111111111111","hasCategoryProp":false,"categoryValue":null}`
- **Confidence:** High (ยืนยันทั้งซอร์สโค้ดและ runtime reproduction)
- **Smallest proposed correction:** ให้ `updateMenuItem` ใน `app/actions/menu.ts` แนบ `category` (เหมือน `POST /api/menu` ที่ `app/api/menu/route.ts:44,75`) และ/หรือให้ `onSuccess` ใน `app/dashboard/menu/page.tsx` map `category` จาก `categoriesList` ด้วย `updated.categoryId` โดยเลิกใช้ `as MenuItem`
- **Measurable retest:** เพิ่ม regression test สำหรับ `updateMenuItem` + `MenuManagementPage` ยืนยันว่า `result.data.category.name` ตรงกับ `categoryId` ที่บันทึก และเมนูยังคงอยู่ใน `filteredItems` ของหมวดนั้นโดยไม่ต้องรีเฟรช

### `FND-04` — แชตบอต AI คำนวณยอดรวมแบบ floating-point และ `statedBudget` จับคู่ตัวเลขที่ไม่ใช่งบประมาณได้
- **Severity:** `P2` (Material friction)
- **Affected journey:** ลูกค้าใช้แชตบอต AI ช่วยเลือกเมนูตามงบหรือระบุจำนวนคน/ตัวเลขอื่นในคำถาม
- **Business impact:** (1) ร้านที่มีราคาสตางค์ (เช่น `45.10 + 45.20`) จะแสดงข้อความ `"ยอดรวม 90.30000000000001 บาทค่ะ"` ต่อหน้าลูกค้า; (2) หากลูกค้าพิมพ์ `"มา 2 คน แนะนำเมนูหน่อย"` แล้วโมเดลใส่ `budget: 2` ฟังก์ชัน `statedBudget` จะจับคู่เลข `2` ในข้อความว่าเป็นงบ 2 บาท ทำให้ระบบสั่ง retry เสียโควตา Gemini เพิ่มและลบการ์ดเมนูแนะนำทั้งหมดออก
- **Evidence:** [lib/customer-ai.ts:26-45](file:///c:/project_scansip/lib/customer-ai.ts#L26-L45) ใช้ `Number(item.price) * item.quantity` โดยไม่ปัดเป็นสตางค์ และดึงตัวเลขทั้งหมดจากทุกข้อความ `user` ในประวัติ (`EV-07`, `EV-13`)
- **Safe reproduction:** เรียก `answerMenuQuestion` ใน isolated Node harness ด้วยราคา `45.10` + `45.20` งบ `100` → ได้ `"แนะนำ 2 เมนูนี้ค่ะ ยอดรวม 90.30000000000001 บาทค่ะ"`; เรียกด้วย `"มา 2 คน แนะนำเมนูหน่อย"` และโมเดลคืน `budget: 2` → เกิด `budget_retry` และคืน `recommendations: []`
- **Confidence:** High (ยืนยันด้วย runtime reproduction บนฟังก์ชันจริง)
- **Smallest proposed correction:** คำนวณ `setTotal` เป็นจำนวนเต็มสตางค์ (`Math.round(Number(item.price) * 100) * item.quantity`) แล้ว format ทศนิยมสะอาด (เช่น ตัด `.00` หรือแสดง 2 ตำแหน่ง); ปรับ `statedBudget` ให้ตรวจบริบทงบหรือจำกัดเฉพาะข้อความที่มีคำบ่งชี้งบ/เงิน (เช่น `งบ`, `บาท`, `ไม่เกิน`, `budget`, `baht`, `฿`) และรองรับทศนิยม
- **Measurable retest:** เพิ่ม test ใน `tests/customer-ai.test.mjs` สำหรับราคา `45.10 + 45.20` (ต้องได้ `"90.30"` ไม่ใช่ `90.30000000000001`) และกรณี `"มา 2 คน"` ที่โมเดลคืน `budget: 2` (ต้องไม่ถือเป็นงบ 2 บาท)

### `FND-05` — การจัดการ Error และสถานะ UI ในหน้าเจ้าของร้านผิดพลาด (`DashboardShell` redirect ผิด, หน้าเมนูกลืน error, ตารางออเดอร์ล่าสุดแสดงสีผิด)
- **Severity:** `P2` (Material friction)
- **Affected journey:** เจ้าของร้านเปิด `/dashboard` หรือ `/dashboard/menu` ขณะเครือข่าย/DB ขัดข้องชั่วคราว หรือดูตาราง "ออเดอร์ล่าสุด"
- **Business impact:** (1) เมื่อ `/api/store` คืน HTTP 500 ชั่วคราว `DashboardShell` ดีดเจ้าของร้านไป `/onboarding` ซึ่งจะถูก `proxy.ts` ดีดกลับมา `/dashboard` เกิดอาการหน้าจอกระพริบ/หลุดจากงาน; (2) เมื่อ `/api/menu` ล้มเหลว เจ้าของร้านเห็นว่าไม่มีเมนูเลยโดยไม่มีปุ่มลองใหม่; (3) ออเดอร์ที่ `cancelled` และ `pending` ในตารางออเดอร์ล่าสุดแสดงป้ายสีเขียวพร้อมเครื่องหมายถูกคู่ (`<CheckCheck />`) ทำให้เข้าใจผิดว่าเสร็จสิ้นแล้ว
- **Evidence:** [components/dashboard-shell.tsx:89-100](file:///c:/project_scansip/components/dashboard-shell.tsx#L89-L100), [app/dashboard/menu/page.tsx:84-108](file:///c:/project_scansip/app/dashboard/menu/page.tsx#L84-L108), [app/dashboard/page.tsx:432-448](file:///c:/project_scansip/app/dashboard/page.tsx#L432-L448), [app/api/dashboard/stats/route.ts:131-137](file:///c:/project_scansip/app/api/dashboard/stats/route.ts#L131-L137) (`EV-13`)
- **Safe reproduction:** Render `DashboardShell` ด้วย mocked fetch `/api/store` คืน 500 `{ success: false }` → ได้ `{"pushed":["/onboarding"]}` (`REPRO5_SHELL_500_REDIRECT`); อ่านโค้ดเงื่อนไข `statusKey` ที่ `app/dashboard/page.tsx:432-448`
- **Confidence:** High
- **Smallest proposed correction:** (1) ใน `DashboardShell` ให้ redirect ไป `/onboarding` เฉพาะเมื่อ response เป็น 404/ยืนยันว่าไม่มีร้าน (`res.ok && json.success && !json.data`) ไม่ใช่เมื่อ 500; (2) เพิ่ม `loadError` + ปุ่มลองใหม่ใน `app/dashboard/menu/page.tsx`; (3) แยก badge สีของ `pending` (neutral/slate) และ `cancelled` (destructive/rose) ใน `app/dashboard/page.tsx`
- **Measurable retest:** เพิ่ม unit test จำลอง `/api/store` คืน 500 (ต้องไม่เรียก `router.push`), `/api/menu` คืน 500 (ต้องแสดง `role="alert"` ไม่ใช่ `"ไม่พบรายการอาหาร"`), และ `recentOrders` ที่มี `pending`/`cancelled` (ต้องไม่ใช้ class สีเขียว `emerald`)

### `FND-06` — โค้ด UI และ API เก่าที่เข้าไม่ถึงค้างในระบบ และ `POST /api/store` ไม่ส่งต่อ `logoUrl`
- **Severity:** `P2` (Material friction)
- **Affected journey:** การบำรุงรักษาโค้ด การทดสอบ regression และผู้เรียกใช้ `POST /api/store`
- **Business impact:** `tests/service-panels.test.mjs` ยังใช้เวลาตรวจ `ServiceRequestBoard` และ `BillBoard` live mode ซึ่งไม่ถูก render ใน route ใดเลย เสี่ยงให้ทีมเข้าใจผิดว่าหน้าหน้าร้านจริงได้รับความคุ้มครองครบ ขณะที่ `POST /api/store` ที่ยังเปิดอยู่ตอบ 201 แต่ทิ้ง `logoUrl` เงียบๆ
- **Evidence:** [components/bill-board.tsx:19-30](file:///c:/project_scansip/components/bill-board.tsx#L19-L30), [components/service-request-board.tsx](file:///c:/project_scansip/components/service-request-board.tsx#L14), [components/order-board.tsx:73-74](file:///c:/project_scansip/components/order-board.tsx#L73-L74), [app/api/store/route.ts:37](file:///c:/project_scansip/app/api/store/route.ts#L37) (`EV-09`, `EV-13`)
- **Safe reproduction:** เรียก `POST /api/store` พร้อม `logoUrl` ที่ถูกต้องใน isolated harness → ได้ `{"status":201,"savedLogoUrl":null}` (`REPRO6_POST_STORE_LOGO`); ตรวจ grep ทั่ว `app/` ยืนยันไม่มีหน้าใด render `BillBoard` (live), `ServiceRequestBoard`, หรือ `OrderBoard("frontdesk")`
- **Confidence:** High
- **Smallest proposed correction:** ส่งต่อ `logoUrl: body.logoUrl` ใน `app/api/store/route.ts:37` (หรือถอด route ที่ไม่ได้ใช้); ตัดสินใจลบหรือย้ายเทสต์ที่ผูกกับ `BillBoard` live/`ServiceRequestBoard` ไปทดสอบผ่าน `FrontdeskBoard` แทน และทำความสะอาด dead UI branch
- **Measurable retest:** ทดสอบ `POST /api/store` ส่ง `logoUrl` แล้ว `json.data.logoUrl` ต้องตรงตามค่าที่ส่ง; ตรวจว่าทุก UI test ใน `tests/` ทดสอบ component ที่ถูก import จาก `app/` จริง

### `FND-07` — เอกสาร สเปก และ `.env.example` ขัดแย้งกันและไม่เป็นปัจจุบันกับโค้ด `2ca58a0`
- **Severity:** `P2` (Material friction)
- **Affected journey:** การตั้งค่า environment บน Vercel, การสาธิตระบบ และการตรวจรับฟีเจอร์โดยทีมงาน
- **Business impact:** ผู้ปฏิบัติงานอาจเข้าใจพฤติกรรม timeout (25s vs 55s), fallback/budget retry ของ AI, การมี/ไม่มีปุ่ม `renew_qr`, หัวใบครัว `"ครั้งที่ n"` และตัวแปร `GEMINI_MODEL` / `GEMINI_FALLBACK_MODEL` คลาดเคลื่อนเมื่อตั้งค่าหรือแก้ปัญหาใน production
- **Evidence:** [docs/demo-features.md:30](file:///c:/project_scansip/docs/demo-features.md#L30) vs [components/customer-chatbot.tsx:43](file:///c:/project_scansip/components/customer-chatbot.tsx#L43) & [docs/chatbot-troubleshooting.md:14-16](file:///c:/project_scansip/docs/chatbot-troubleshooting.md#L14-L16); [docs/superpowers/specs/2026-11-22-operations-screens-design.md:94,111](file:///c:/project_scansip/docs/superpowers/specs/2026-11-22-operations-screens-design.md#L94-L115) vs [docs/customer-qr-expiry.md:11-17](file:///c:/project_scansip/docs/customer-qr-expiry.md#L11-L17) & [tests/kitchen-board-ui.test.mjs:51](file:///c:/project_scansip/tests/kitchen-board-ui.test.mjs#L51); [.env.example](file:///c:/project_scansip/.env.example#L1-L8) (`EV-01`, `EV-02`, `EV-03`)
- **Safe reproduction:** เปรียบเทียบเอกสารและไฟล์โค้ดตามบรรทัดอ้างอิงข้างต้นโดยตรง
- **Confidence:** High
- **Smallest proposed correction:** อัปเดต `docs/demo-features.md` ให้ตรงกับ timeout 55 วินาที/fallback/budget retry, ระบุหมายเหตุตัดสินใจในสเปก `2026-11-22-operations-screens-design.md` เรื่องการตัดปุ่ม `renew_qr` และ `"ครั้งที่ n"`, และเพิ่มคอมเมนต์ตัวแปร optional `GEMINI_MODEL` และ `GEMINI_FALLBACK_MODEL` ใน `.env.example`
- **Measurable retest:** ตรวจ checklist เอกสารเทียบกับ constants ใน `components/customer-chatbot.tsx`, `lib/customer-ai.ts`, `hooks/use-floor.ts` และ `.env.example` ให้ตรงกัน 100%

### `FND-08` — Placeholder fallback ของ Supabase client และระดับความเข้มของ ESLint rule `set-state-in-effect`
- **Severity:** `P3` (Minor polish)
- **Affected journey:** การตั้งค่าสภาพแวดล้อมใหม่และการพัฒนาต่อในอนาคต
- **Business impact:** หากเผลอเรียก Supabase client โดยไม่ได้ตั้งค่า `NEXT_PUBLIC_SUPABASE_URL`/`ANON_KEY` ระบบจะพยายามเชื่อมต่อ `https://placeholder.supabase.co` แทนการแจ้ง error ชัดเจนตั้งแต่ต้น และหากนักพัฒนารัน `npm run lint` โดยไม่ใส่ `--max-warnings=0` จะไม่ถูกเตือนจนล้มเหลวเมื่อมี `react-hooks/set-state-in-effect` ใหม่
- **Evidence:** [utils/supabase/server.ts:7-10](file:///c:/project_scansip/utils/supabase/server.ts#L7-L10), [utils/supabase/client.ts:4-7](file:///c:/project_scansip/utils/supabase/client.ts#L4-L7), [eslint.config.mjs:10](file:///c:/project_scansip/eslint.config.mjs#L10) (`EV-06`, `EV-15`)
- **Safe reproduction:** อ่านซอร์สไฟล์ทั้งสามตำแหน่งตามบรรทัดอ้างอิง
- **Confidence:** High
- **Smallest proposed correction:** คง `npm run lint` ใน `package.json` ให้รวม `--max-warnings=0` (ให้ตรงกับ CI `.github/workflows/ci.yml:47`) หรือยกระดับ `react-hooks/set-state-in-effect` กลับเป็น `error` หลังตรวจแล้วว่าปัจจุบันมี 0 warnings; พิจารณา fail-fast เมื่อขาด Supabase env ใน runtime path ที่ต้องใช้ Auth
- **Measurable retest:** รัน `npm run lint` โดยไม่ส่ง flag เพิ่มต้องบังคับ 0 warnings และผ่าน exit 0

---

## 6. การจัดลำดับความสำคัญในการแก้ไข (Fix Prioritization)

| ลำดับ | Finding ID | Severity | ผู้รับผิดชอบ (Role) | เหตุผลด้านขนาดงาน (Effort Rationale) | ความเสี่ยงจากการแก้ (Change Risk) | แนวทาง Rollback |
| :---: | --- | :---: | --- | --- | --- | --- |
| 1 | `FND-01` | `P1` | Frontend Engineer | เล็กมาก (แก้ 2 ไฟล์ + 1 test; < 15 บรรทัด) | ต่ำมาก — กระทบเฉพาะปุ่ม logout ใน `/workspace` และ default children | Revert commit ของ `staff-invitations.tsx` / `logout-button.tsx` |
| 2 | `FND-02` | `P1` | Frontend Engineer | เล็กมาก (แก้ 1 ไฟล์ + อัปเดต test/doc) | ต่ำ — ปรับการมองเห็นปุ่มรีเฟรชใน `CustomerSessionPanel` | Revert commit ของ `customer-session-panel.tsx` |
| 3 | `FND-03` | `P2` | Full-stack Engineer | เล็ก (เพิ่ม query `category` 1 บรรทัดใน `updateMenuItem` + ตัด cast + เพิ่ม test) | ต่ำ — เพิ่มฟิลด์ใน response ของ Server Action แบบ backward-compatible | Revert `app/actions/menu.ts` และ `EditMenuItemModal.tsx` |
| 4 | `FND-04` | `P2` | Backend / AI Engineer | เล็ก–กลาง (เปลี่ยน `setTotal` เป็นสตางค์ + ปรับ heuristic `statedBudget` + เพิ่ม unit tests) | ต่ำ–กลาง — ต้องตรวจไม่ให้พลาดประโยคระบุงบแบบภาษาไทย/อังกฤษที่เคยผ่าน | Revert `lib/customer-ai.ts` |
| 5 | `FND-05` | `P2` | Frontend Engineer | เล็ก (แก้เงื่อนไข redirect, เพิ่ม error state หน้าเมนู, แยกสี badge หน้าแดชบอร์ด + tests) | ต่ำ — กระทบเฉพาะ error/display path ของหน้าเจ้าของร้าน | Revert 3 ไฟล์ UI ใน `components/` และ `app/dashboard/` |
| 6 | `FND-06` | `P2` | Full-stack Engineer | กลาง (แก้ `POST /api/store` + ทยอยย้าย test และลบ dead UI) | กลาง — ต้องตรวจว่าไม่มี bookmark/import ภายนอกอ้างถึง `ServiceRequestBoard` หรือ `BillBoard` live | แยก commit ระหว่างแก้ `POST /api/store` กับการลบ dead code เพื่อ revert อิสระ |
| 7 | `FND-07` | `P2` | Tech Lead / Product Owner | เล็ก (อัปเดตเอกสาร 3 ไฟล์ + `.env.example` หลังยืนยันการตัดสินใจ `renew_qr`) | ต่ำมาก — เฉพาะเอกสารและไฟล์ตัวอย่าง | Revert docs commit |
| 8 | `FND-08` | `P3` | Frontend / DevOps | เล็กมาก (ปรับ script/lint config; ตรวจผลกระทบ build/test กับ fallback env) | ต่ำ — หากลบ placeholder env ต้องแน่ใจว่า `next build` แบบไม่มี env ยังผ่าน | Revert `eslint.config.mjs` / `utils/supabase/*` |

---

## 7. ข้อเสนอแนะเชิงออกแบบและทางเลือกเสริม (Optional Suggestions — แยกจากข้อค้นพบ)

รายการต่อไปนี้เป็นข้อคิดเห็นเชิงออกแบบ ไม่ใช่ข้อบกพร่องที่ขัดข้อกำหนด:
1. **รวม Design Tokens ของ `EditMenuItemModal.tsx` เข้ากับ shadcn tokens:** ปัจจุบัน `EditMenuItemModal.tsx` ใช้ token เก่าชุด Stitch (`bg-surface-bright`, `text-on-surface`, `p-stack-md`) ซึ่งยังทำงานได้เพราะมี alias ใน `app/globals.css` แต่ต่างจาก modal และหน้าอื่นทั้งหมดที่ใช้ shadcn tokens
2. **ลดโดเมน hardcode ใน UI:** `app/owner/onboarding/page.tsx:323`, `app/dashboard/settings/page.tsx:419` และ `components/staff-invitations.tsx:56` แสดง prefix คงที่ `project-scansip.vercel.app/r/` หากเปลี่ยน custom domain ในอนาคตอาจดึงจาก `window.location.host` หรือตัวแปร public config แทน
3. **พิจารณาเพิ่ม Integration Test ที่รันบน Ephemeral Postgres / Playwright:** ชุดทดสอบ 435 กรณีปัจจุบันเร็วมาก (15.8s) แต่เป็น mocked runtime ทั้งหมด การเพิ่ม smoke test จริงเพียง 3–5 flow (login/workspace, customer order+refresh, frontdesk serve+pay+close) จะปิดช่องโหว่ CSS visibility และ DB schema drift ได้ถาวร

---

## 8. ข้อจำกัดและขั้นตอนการตรวจสอบถัดไป (Limitations & Next Verification Steps)

### ข้อจำกัดของการตรวจรอบนี้
- ไม่สามารถยืนยัน `next build` ในสำเนาแยกได้เนื่องจากข้อจำกัดสิทธิ์ `mklink /J` ของ sandbox (และไม่รันทับ workspace เพื่อรักษาไฟล์เดิม 100%)
- ไม่มีการเชื่อมต่อฐานข้อมูล Supabase จริง, Google OAuth จริง หรือ Google Gemini API จริงตามข้อกำหนด AUDIT ONLY

### ขั้นตอนการตรวจสอบถัดไปที่แนะนำ (หลังแก้ไข P1/P2)
1. **ยืนยัน Production Build:** รัน `npx next typegen && npm run build` (หรือ `npm run build -- --webpack` บนสภาพแวดล้อมนอก sandbox / GitHub Actions / Vercel Preview) บน revision หลังแก้ `FND-01`–`FND-05`
2. **ยืนยัน Database & Rollback-Safe SQL Checks บน Staging/Supabase:** รัน `tests/database-hardening.sql`, `tests/customer-qr-smoke.sql`, `tests/write-rate-limit.sql.mjs`, `tests/receipt-report.sql.mjs`, `tests/read-queries.sql.mjs` และ `tests/staff-invitations.integration.mjs` ในสภาพแวดล้อมที่ได้รับอนุญาต
3. **ยืนยัน Live Gemini AI Endpoint & Grounding:** ทดสอบ `POST /api/customer/chat` บน Vercel Preview ด้วยคีย์จริง (ไม่บันทึก key) เพื่อยืนยันว่า Gemini API ยอมรับ `generationConfig.responseFormat` กับ `gemini-3.5-flash-lite` และ `gemini-3.1-flash-lite`, ตรวจผลลัพธ์กรณีงบประมาณที่มีทศนิยมสตางค์และกรณีประโยคที่มีตัวเลขอื่น
4. **ยืนยัน E2E บนเบราว์เซอร์และอุปกรณ์จริง:** ทดสอบ Google OAuth, ปุ่มออกจากระบบใน `/workspace`, ปุ่มอัปเดตสถานะในหน้าลูกค้าบนมือถือ, ผังโต๊ะ 15 โต๊ะบน iPad 1024×768 และหน้าครัว 1280×720 ทั้งโหมดสว่างและมืด

---

## 9. การยืนยันการคงสภาพไฟล์โครงการ (Workspace Integrity Verification)

- ไม่มีไฟล์ซอร์สโค้ด การตั้งค่า dependency หรือฐานข้อมูลใดถูกแก้ไขในระหว่างการตรวจสอบ
- บันทึกเฉพาะไฟล์รายงาน `AI-CODE-AUDIT.md` ไฟล์เดียวใน workspace
- ไม่มีข้อมูลลับ API key, cookie, รหัสผ่าน หรืออีเมลส่วนบุคคลปรากฏในรายงานนี้
