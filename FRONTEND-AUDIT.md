# FRONTEND-AUDIT — รายงานการตรวจสอบ Frontend เชิงลึก (ScanSip)

> **โหมดการตรวจ:** `AUDIT ONLY` (อ่านอย่างเดียว ไม่แก้ไขซอร์สโค้ด/การตั้งค่า/dependency ไม่รันต่อ production ไม่ใช้ live credentials ไม่แตะข้อมูลจริง)  
> **วันที่ตรวจ:** 2026-12-30 | **Revision ที่ตรวจ:** `872b1818d2d7277baea9971c3f4dec1321e3be00` (`main`, clean working tree)  
> **ขอบเขตข้อสรุป:** จำกัดเฉพาะขอบเขตที่ตรวจได้แบบ static source inspection, CSS/WCAG contrast math, in-memory SSR DOM render, และชุด automated test แบบ synthetic fixture (`FEV-01`–`FEV-16`) **ไม่ออกคำตัดสินปล่อยขึ้นใช้งานทั้งระบบ (no site-wide release verdict)**

---

## 1. บทสรุปผู้บริหาร (Executive Summary)

### ข้อสรุปในขอบเขตที่ตรวจ (Conclusion)
Frontend ของ **ScanSip** (`Next.js 16.4.6` App Router + `React 19.2.8` + `Tailwind CSS 4` + `shadcn/Base UI`) มีรากฐานเชิงวิศวกรรมและการทำงานหลักที่แข็งแรงในส่วน Type safety (`tsc` ผ่าน 0 error), ESLint (`--max-warnings=0` ผ่าน 0 warning), ชุดทดสอบอัตโนมัติ (`465/465` ผ่าน), การจัดการ state ฝั่งลูกค้าแบบปลอดภัยต่อ hydration (`useSyncExternalStore`, `AbortController`, `requestId` idempotency, `bills.stale` guard) และความเคารพ `prefers-reduced-motion` รวมถึงอัตลักษณ์หน้าแรกแนว "เมนูกระดาษ" ที่สอดคล้องกับสเปก

อย่างไรก็ตาม ในขอบเขตที่ตรวจพบ **ข้อบกพร่องที่ยืนยันแล้ว 21 รายการ** (`P0 = 0`, `P1 = 6`, `P2 = 13`, `P3 = 2`) โดยกระจุกตัวหนักที่สุดใน **Accessibility (WCAG 2.2 AA)**, **Responsive บน `/dashboard/tables` ที่ความกว้าง iPad 1024px**, **Error/404 Boundaries**, **Asset/Font Payload (1.44 MB raw `.ttf` + raw `<img>`)**, **Web Audio resource leak**, และ **Design System Drift (Legacy Stitch vs shadcn)**

### ผลลัพธ์ยืนยันที่มีผลกระทบสูงสุด (Highest-Impact Verified Outcomes)
1. **โครงสร้าง Accessibility และ WCAG 2.2 AA ล้มเหลวอย่างเป็นระบบใน 4 มิติ (`FFND-01`, `FFND-02`, `FFND-03`, `FFND-04` — ทั้งหมดระดับ `P1`):**
   - `DashboardShell` + `SidebarInset` สร้าง **`<main>` ซ้อน `<main>`** และ **`<h1>` ซ้ำ 2 ตัว** บนทุกหน้า `/dashboard/*`; หน้าแรก `/` ปิด `</main>` หลังจบ Hero ทำให้ 5 `<section>` อยู่นอก `<main>`; `/access-denied` ไม่มีทั้ง `<main>` และ `<h1>`; `/frontdesk` ไม่มี `<h1>` (ยืนยันด้วย SSR `renderToStaticMarkup`, `FEV-04`).
   - คู่สีใช้งานจริง **16 จาก 61 คู่ ไม่ผ่าน WCAG 2.2 AA** (`FEV-05`) โดยเฉพาะปุ่มปฏิบัติการหลักที่พนักงานใช้ทั้งวัน: ปุ่มครัว `bg-emerald-600 text-white` (`3.67:1`), ปุ่มเสิร์ฟหน้าร้าน `bg-orange-600 text-white` (`3.59:1`), ป้าย/ปุ่มแจ้งเตือน `bg-amber-600 text-white` (`3.19:1`), ข้อความ error `text-destructive` บน `bg-destructive/10` ในโหมดสว่าง (`3.85:1`–`3.99:1`), และ `:root` `muted-foreground` บน `muted` (`4.34:1`).
   - ผู้ใช้คีย์บอร์ดไม่สามารถเปิดหน้าต่างรายละเอียดเมนูบนหน้าสั่งอาหารลูกค้าได้ (`<Card onClick>` ไม่ใช่ปุ่ม/ลิงก์), ช่องกรอก Slug ใน `/dashboard/settings` ไม่มี focus indicator (`outline-none` ไม่มี `focus-within`), `<Label>` ทั้ง 5 ช่องใน `/owner/onboarding` ไม่ผูก `htmlFor`/`id`, และหน้าต่างรายละเอียดเมนูลูกค้าไม่มี `<DialogTitle>`/`<DialogDescription>`.
2. **การทับซ้อนของ Breakpoint บน `/dashboard/tables` ที่ความกว้าง iPad 1024px (`FFND-05` — `P1`):** `FrontdeskBoard` ใช้ viewport breakpoint `lg:` (`>=1024px`) ทั้งที่อยู่ภายใน `DashboardShell` ที่มี Sidebar กว้าง `256px` ทำให้พื้นที่ผังโต๊ะ 4 คอลัมน์เหลือเพียง `364px` (~`83.5px` ต่อการ์ดโต๊ะ) และ `<section>` ไม่มี `overflow-y-auto` ภายในกล่องความสูงคงที่ `lg:h-[calc(100dvh-...)]`.
3. **ไม่มี Error Boundary และ Custom 404 (`FFND-06` — `P1`):** โปรเจกต์ไม่มี `app/error.tsx`, `app/global-error.tsx`, และ `app/not-found.tsx` ทำให้เมื่อเกิด uncaught render error หรือเข้าลิงก์ร้าน/โต๊ะผิด จะตกไปหน้า fallback ภาษาอังกฤษของ Next.js โดยไม่มีทางกู้คืนภาษาไทย.

### การลงมือทำลำดับแรก (First Action)
**เริ่มแก้ชุด `P1` ด้าน Accessibility + โครงสร้างหน้า + Error Boundaries ก่อนเปิดรับผู้ใช้จริงรอบถัดไป** โดยลงมือเป็นชุดแรกที่ให้ผลคุ้มค่าและเสี่ยงต่ำสุด:
1. แก้ Landmark/Heading ใน [components/dashboard-shell.tsx](file:///c:/project_scansip/components/dashboard-shell.tsx#L243-L256) (เปลี่ยน `<main>` ชั้นในเป็น `<div>`, เปลี่ยน `<h1` ใน header bar เป็น `<p>`/`<span>`) และขยับ `</main>` ใน [app/page.tsx](file:///c:/project_scansip/app/page.tsx#L284-L387) ให้ครอบทุก `<section>` ก่อน `<footer>` (`FFND-01`).
2. ปรับ shade สีปุ่มปฏิบัติการและ error surface เป็นระดับที่ผ่าน WCAG 2.2 AA `>= 4.5:1` (`bg-emerald-700`, `bg-orange-700`, `bg-amber-700`, ปรับ `--destructive` / alert tint ใน Light mode) (`FFND-02`).
3. แก้ keyboard & form a11y (`<DialogTitle>` ใน Item Detail modal, ปุ่มเปิดรายละเอียดเมนูที่โฟกัสได้, `htmlFor`/`id` บน `/owner/onboarding`, `focus-within:ring` บน Slug `/dashboard/settings`) (`FFND-03`, `FFND-04`).

### สรุปสถานะการทดสอบและคะแนนรวม (SCORING RULES v3)

| ตัวชี้วัด | ค่าที่วัดได้ | หมายเหตุ |
| --- | ---: | --- |
| จำนวน Case ทั้งหมดในแผน | **47** | `45` Applicable + `2` N/A (`FE-C46` WebGL, `FE-C47` Print) |
| **Pass** | **13** | มีหลักฐานตรงจาก static/SSR/automated tests |
| **Fail** | **21** | ยืนยันข้อบกพร่องแบบ 1:1 กับ `FFND-01`–`FFND-21` (ไม่หักคะแนนซ้ำ) |
| **Blocked** | **11** | ต้องการ live browser / isolated server / visual baseline |
| **Not tested** | **0** | ไม่มีการข้ามงานที่ทำได้ในขอบเขต |
| **N/A** | **2** | แยกออกจากตัวหาร Coverage และ Scoring อย่างมีเหตุผล |
| **Execution Coverage** | **75.6%** | `(13 + 21) / (13 + 21 + 11 + 0) = 34 / 45` |
| **คะแนนที่ได้ (Earned / Evaluated Max)** | **28.3 / 75.8** | ค่าจริง `28.25 / 75.75` (ปัดทศนิยม 1 ตำแหน่งเฉพาะผลรวม) |
| **คะแนนเต็มที่เกี่ยวข้อง (Applicable Max)** | **100.0** | **ไม่ปรับสเกล (Never scaled to 100)**; อีก `24.25` คะแนนอยู่ในสถานะ `Blocked` |

### ตารางคะแนนแยกตามหมวด (Weighted Frontend Score — SCORING RULES v3)

> จัดสรร Case ID แบบคงที่ก่อนเริ่มทดสอบ (1 Case ID ต่อ 1 หมวดหลัก ไม่มีปรับเปลี่ยนภายหลัง และไม่หักคะแนนซ้ำจากข้อสังเกตเดียวกัน)

| หมวด (Category) | Topics | น้ำหนัก | Applicable Cases | น้ำหนัก/Case | Pass | Fail | Blocked | N/A | Earned | Evaluated Max | Applicable Max | Case Coverage |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1. Visual hierarchy and composition | FE01, FE02, FE07, FE08 | 15 | 5 | 3.00 | 1 | 3 | 1 | 0 | 3.00 | 12.00 | 15.00 | 80.0% |
| 2. Typography and spacing | FE03, FE05 | 10 | 4 | 2.50 | 0 | 2 | 2 | 0 | 0.00 | 5.00 | 10.00 | 50.0% |
| 3. UX and navigation | FE09–11, FE13, FE14 | 10 | 5 | 2.00 | 3 | 2 | 0 | 0 | 6.00 | 10.00 | 10.00 | 100.0% |
| 4. Responsive and visual regression | FE15, FE18, FE26 | 10 | 5 | 2.00 | 1 | 1 | 3 | 1 | 2.00 | 4.00 | 10.00 | 40.0% |
| 5. Accessibility | FE04, FE16 | 10 | 5 | 2.00 | 0 | 4 | 1 | 0 | 0.00 | 8.00 | 10.00 | 80.0% |
| 6. Functional behavior | FE12, FE19 | 10 | 5 | 2.00 | 3 | 1 | 1 | 0 | 6.00 | 8.00 | 10.00 | 80.0% |
| 7. Performance | FE20 | 10 | 4 | 2.50 | 1 | 2 | 1 | 0 | 2.50 | 7.50 | 10.00 | 75.0% |
| 8. Code and architecture | FE21, FE22 | 10 | 4 | 2.50 | 2 | 2 | 0 | 0 | 5.00 | 10.00 | 10.00 | 100.0% |
| 9. Design system | FE06, FE23 | 5 | 2 | 2.50 | 0 | 2 | 0 | 0 | 0.00 | 5.00 | 5.00 | 100.0% |
| 10. Motion | FE17 | 5 | 2 | 2.50 | 1 | 0 | 1 | 1 | 2.50 | 2.50 | 5.00 | 50.0% |
| 11. SEO and reliability | FE24, FE25 | 5 | 4 | 1.25 | 1 | 2 | 1 | 0 | 1.25 | 3.75 | 5.00 | 75.0% |
| **รวม (Totals — ปัดทศนิยม 1 ตำแหน่ง)** | **FE01–FE26** | **100** | **45** | — | **13** | **21** | **11** | **2** | **28.3** | **75.8** | **100.0** | **75.6%** |

### สิ่งที่กลุ่มตัวอย่างและการตรวจรอบนี้ยังไม่ทราบ (What Remains Unknown)
- **พฤติกรรมเรนเดอร์จริงในเบราว์เซอร์:** ความล้นแนวนอนจริงที่ความกว้างกลาง (320–1440px), การตัดบรรทัดและสระ/วรรณยุกต์ภาษาไทย (`Prompt` และ `Noto Serif Thai`) ที่ขนาดเล็กและการซูม 200% (`1.4.4`) / Reflow `320px` (`1.4.10`), virtual keyboard บนมือถือ iOS/Android, และ optical alignment ของทุก section (`FE-C02`, `FE-C07`, `FE-C09`, `FE-C16`, `FE-C24`).
- **Core Web Vitals และ Profiling จริง:** ค่า LCP, FCP, CLS, TTFB, TBT, local interaction latency, main-thread long tasks, memory heap growth ระหว่าง polling ทั้งวัน, และ transition frame drops (`FE-C33`, `FE-C41`). Note: ไม่สามารถอนุมาน field INP percentiles จากการทดสอบเฉพาะเครื่องได้.
- **Cross-browser & Screen Reader Runtime:** การทำงานจริงบน Firefox และ WebKit/Safari (`FE-C18`), การอ่านออกเสียงของ NVDA/VoiceOver (`FE-C24`), console errors / unhandled rejections ระหว่าง live network interruption (`FE-C29`, `FE-C45`), และการเปรียบเทียบ Visual Regression กับ baseline ที่อนุมัติแล้ว (`FE-C19`).

---

## 2. ขอบเขต สภาพแวดล้อม และเอกสารอ้างอิง (Scope, Environment & Documentary Evidence)

### 2.1 ข้อมูลพื้นฐานของระบบ
- **Repository:** `c:\project_scansip` | **HEAD:** `872b1818d2d7277baea9971c3f4dec1321e3be00` (`main`)
- **สถานะ Local Changes ก่อนตรวจ:** Clean working tree (ไม่มีไฟล์แก้ไขค้าง, `FRONTEND-AUDIT.md` ยังไม่มีอยู่ก่อนเริ่ม)
- **สภาพแวดล้อมเครื่องตรวจ:** Windows (PowerShell 5.1), Node.js `v24.12.0`, npm `11.12.1`; ตรวจพบ `chrome.exe` และ `msedge.exe` ในเครื่อง แต่ไม่มี `firefox.exe`, `playwright`, `puppeteer`, หรือ `lighthouse` ในโปรเจกต์ (`FEV-01`)
- **Frontend Stack:** Next.js `16.4.6` (App Router + `proxy.ts`), React `19.2.8`, TypeScript `5`, Tailwind CSS `4`, `@base-ui/react` `1.9.0`, `shadcn` `4.22.1` (`style: base-nova`), `cn` `0.5.0` (verified `twMerge(clsx(...))`), `class-variance-authority` `0.7.1`, `lucide-react` `1.45.0`, `qrcode.react` `4.2.0`, `tw-animate-css` `1.4.0`, local Thai fonts (`Prompt` + `Noto Serif Thai`)
- **ผู้ใช้เป้าหมาย (Intended Users) และ Critical Outcomes:**
  1. **ลูกค้าในร้าน (Mobile Safari/Chrome, ไม่ล็อกอิน):** สแกน QR โต๊ะ → ดูเมนู/ค้นหา/ถาม AI → เพิ่มตะกร้าและใส่โน้ต → ส่งออเดอร์ซ้ำได้โดยไม่เกิดออเดอร์เบิ้ล → ติดตามสถานะอาหาร → เรียกพนักงาน/ขอเช็กบิล/สแกน PromptPay.
  2. **พนักงานหน้าร้าน (iPad แนวนอน 1024×768 หรือจอแคชเชียร์):** มองผังโต๊ะสูงสุด 15 โต๊ะในจอเดียว → เปิดรอบโต๊ะและแสดง QR → รับเรื่องคำขอลูกค้า → ยืนยันเสิร์ฟ → รับเงินสด/โอนอย่างปลอดภัยจากยอดเก่า (`stale` guard) → ปิดโต๊ะ.
  3. **พนักงานครัว (จอสัมผัสติดผนัง 1280×720+ โหมดมืดค่าเริ่มต้น):** อ่านออเดอร์จากระยะไกล → แตะปุ่มขนาดใหญ่ (`>=64px`) เริ่มทำ/เสร็จทีละรายการหรือทั้งใบ → ได้ยินเสียงเตือนออเดอร์ใหม่.
  4. **เจ้าของร้าน (Desktop & Mobile):** ลงทะเบียนร้าน (Onboarding) → จัดการเมนู/รูป/ราคา → เชิญและเปลี่ยนสิทธิ์พนักงาน → ดูแดชบอร์ด/รายงานยอดขายและรับเงินจริง/ส่งออก CSV → ตั้งค่าร้านและจำนวนโต๊ะ.

### 2.2 กติกาการสุ่มตัวอย่าง ข้อยกเว้น และความขัดแย้ง/ข้อสมมติฐาน
- **Sampling Rule:** ตรวจโค้ดแบบ **100% census** ครบทุกไฟล์ Frontend (`65` ไฟล์ภายใต้ `app/`, `components/`, `hooks/` + `app/globals.css`, `next.config.ts`, `proxy.ts`, `app/fonts/*`, `public/*`), รัน static/SSR/contrast/test แบบ read-only ครบทุกชุด
- **Exclusions & Unscoped:**
  - ไม่อ่าน `.env.local`, ไม่รัน `next dev`/`next build` ใน workspace (เพื่อไม่เขียนทับ `.next/`, `next-env.d.ts`, `AGENTS.md`), ไม่ติดต่อ production URL หรือ Supabase/Gemini จริง (`FEV-16`)
  - โฟลเดอร์ `.next/` ที่มีอยู่ในเครื่องมี `BUILD_ID` timestamp `2026-12-29T13:53:10Z` (เก่ากว่า `HEAD` `872b181` วันที่ `2026-12-30T11:27:34+07:00`) จึง**ไม่ใช้**ขนาด JS chunk จาก `.next/` เป็นหลักฐานของ `HEAD` และใช้ตรวจสอบเฉพาะข้อเท็จจริง CSS ที่ยืนยันตรงกับซอร์สปัจจุบันเท่านั้น (`FEV-11`)
  - Backend SQL/RLS/API security internals อยู่นอกขอบเขตหลัก (ตรวจแล้วใน `SECURITY-CODE-AUDIT.md`, `BUSINESS-LOGIC-AUDIT.md`, `ARCHITECTURE-AUDIT.md`)
- **ข้อขัดแย้งระหว่างสเปกกับโค้ด (Documented Conflicts):**
  1. `docs/superpowers/specs/2026-11-22-operations-screens-design.md` ระบุ Header หน้าร้านสูง `~56px` (บรรทัดเดียว) และ 15 โต๊ะครบในจอ `1024×768` แต่ [components/operations-shell.tsx](file:///c:/project_scansip/components/operations-shell.tsx#L26-L69) เรนเดอร์ header สองแถวสูง `~117px` บวกแถบเครื่องมือใน `FrontdeskBoard` (`FE-C03`, `FFND-12`).
  2. `docs/superpowers/specs/2026-11-22-theme-toggle-design.md` ระบุ "ใช้กับทั้ง 9 จุดที่เรียก `ThemeToggle`" แต่ใน `HEAD` มีการเรียกใช้งาน 7 จุด (`app/page.tsx`, `owner/login`, `owner/onboarding`, `access-denied`, `staff-invitations`, `dashboard-shell`, `operations-shell`) และหน้าลูกค้า `/r/[storeSlug]/table/[tableNumber]` ไม่มีปุ่ม `ThemeToggle` (ตามระบบธีมของเบราว์เซอร์/ค่าที่บันทึกไว้แทน).
  3. `docs/improvement-plan.md` ลำดับ 4 ระบุว่าแก้ slug race condition ในหน้าตั้งค่าแล้ว แต่ไม่ได้นำไปแก้ในหน้า `/owner/onboarding` ที่ใช้โค้ดแบบเดียวกัน (`FE-C27`, `FFND-13`).
- **ข้อสมมติฐาน (Assumptions):** คู่สี Tailwind v4 คำนวณจากค่า OKLCH จริงใน `node_modules/tailwindcss/theme.css` (`273` สี) แปลงเป็น sRGB ตามสเปก CSS Color 4 เพื่อคำนวณ WCAG 2.2 AA relative luminance (`FEV-05`).

### 2.3 การตรวจสอบหลักฐานเอกสาร (Documentary Evidence Check)

| เอกสาร | ขอบเขต (Scope) | วันที่ / Revision | กลุ่มเป้าหมาย | ข้อสังเกตความสอดคล้องกับโค้ด `872b181` |
| --- | --- | --- | --- | --- |
| [2026-11-21-landing-redesign-design.md](file:///c:/project_scansip/docs/superpowers/specs/2026-11-21-landing-redesign-design.md) | หน้าแรก `/` แนวเมนูกระดาษ | 2026-11-21 | Dev / Design | ตรงเกือบทั้งหมด (ธีม `.landing`, ฟอนต์, ข้อความจริง) ยกเว้นราคากาแฟ/ชาไทยในตัวอย่างไม่ตรงกัน (`฿65` vs `฿60`) และ `<main>` ครอบเฉพาะ Hero |
| [2026-11-22-operations-screens-design.md](file:///c:/project_scansip/docs/superpowers/specs/2026-11-22-operations-screens-design.md) | `/frontdesk`, `/dashboard/tables`, `/kitchen`, `/frontdesk/orders` | 2026-11-22 | Dev / Ops | ครบฟังก์ชันหลัก แต่ `OperationsShell` header ~117px เกินเป้า ~56px และ `/dashboard/tables` ที่ 1024px แคบเพราะ Sidebar `256px` |
| [2026-11-22-theme-toggle-design.md](file:///c:/project_scansip/docs/superpowers/specs/2026-11-22-theme-toggle-design.md) | `ThemeToggle` ปุ่มวงกลม + reduced-motion | 2026-11-22 | Dev | ตรงตามสเปกครบ (`data-ready`, CSS `.dark`, `aria-pressed`, `size-11`, reduced motion) |
| [docs/improvement-plan.md](file:///c:/project_scansip/docs/improvement-plan.md) | 9 ลำดับปรับปรุง (Skeleton, Cart, Chat motion ฯลฯ) | 2026-10-25 | Dev / QA | ระบุเองชัดว่า "ยังไม่ได้ทดสอบผ่านเบราว์เซอร์จริง" และพบว่า slug guard ถูกแก้เฉพาะ `settings` ไม่รวม `onboarding` |
| [docs/customer-cart.md](file:///c:/project_scansip/docs/customer-cart.md) & [customer-qr-expiry.md](file:///c:/project_scansip/docs/customer-qr-expiry.md) | ตะกร้าลูกค้า, `requestId`, QR 24 ชม. | 2026-10-24 | Dev / Ops | ตรงกับ `useCustomerCart`, `CustomerOrdering`, `useFloor` |
| [docs/roles-and-kitchen.md](file:///c:/project_scansip/docs/roles-and-kitchen.md) & [README.md](file:///c:/project_scansip/README.md) | สิทธิ์ 3 บทบาท, โฟลว์เชิญพนักงาน, Architecture | 2026-12-30 (`872b181`) | Public / Dev | อัปเดตตรงกับ `872b181` (44 suites, 465 tests, `lib/services/`, `proxy.ts`) |
| `node_modules/next/dist/docs/` (`16.4.6`) | API Next.js 16 (`fonts`, `images`, `metadata`, `error-handling`) | Next.js `16.4.6` | Dev / Agent | ยืนยันมาตรฐาน `error.tsx`/`not-found.tsx`/`robots.ts`/`sitemap.ts`/`next/image`/`next/font` |

---

## 3. รายการ Route, Layout, Overlay และ Critical Journeys (Frontend Inventory)

### 3.1 Inventory ของ 22 Routes, Templates และ Layouts

| Route | ไฟล์ | Render Mode | Layout / Theme Scope | Role / Access | หน้าที่หลัก & Overlays |
| --- | --- | --- | --- | --- | --- |
| `/` | [app/page.tsx](file:///c:/project_scansip/app/page.tsx) | RSC | Root + `.landing` | Public | หน้าแรกเมนูกระดาษ, Accordion FAQ |
| `/owner/login` | [app/owner/login/page.tsx](file:///c:/project_scansip/app/owner/login/page.tsx) | Client | Root + `.landing` | Public | ล็อกอิน Google OAuth |
| `/access-denied` | [app/access-denied/page.tsx](file:///c:/project_scansip/app/access-denied/page.tsx) | RSC | Root + `.landing` | Auth / Denied | แจ้งไม่มีสิทธิ์ + `LogoutButton` confirm dialog |
| `/workspace` | [app/workspace/page.tsx](file:///c:/project_scansip/app/workspace/page.tsx) | RSC + Client (`StaffInvitations`) | Root + `.landing` + `loading.tsx` | Auth (no store) | ยืนยัน/ปฏิเสธคำเชิญพนักงาน หรือไปสร้างร้าน |
| `/onboarding` | [app/onboarding/page.tsx](file:///c:/project_scansip/app/onboarding/page.tsx) | RSC Redirect | — | Auth | Redirect → `/owner/onboarding` |
| `/owner/onboarding` | [app/owner/onboarding/page.tsx](file:///c:/project_scansip/app/owner/onboarding/page.tsx) | Client (`520L`) | Root + `.landing` | Auth (no store) | ฟอร์มสร้างร้าน, ตรวจ Slug, อัปโหลดโลโก้, `LogoutButton` dialog |
| `/owner/dashboard` | [app/owner/dashboard/page.tsx](file:///c:/project_scansip/app/owner/dashboard/page.tsx) | RSC Redirect | — | Owner | Redirect → `/dashboard` |
| `/owner/tables` | [app/owner/tables/page.tsx](file:///c:/project_scansip/app/owner/tables/page.tsx) | RSC wrapper | `DashboardLayout` + `.paper-soft` | Owner | Legacy route เรนเดอร์ `FrontdeskBoard` |
| `/table/[tableNumber]` | [app/table/[tableNumber]/page.tsx](file:///c:/project_scansip/app/table/[tableNumber]/page.tsx) | RSC | Root + `.landing` | Public | แจ้งลิงก์เก่าไม่มีร้าน ให้สแกน QR ใหม่ |
| `/r/[storeSlug]` | [app/r/[storeSlug]/page.tsx](file:///c:/project_scansip/app/r/[storeSlug]/page.tsx) | RSC Redirect | — | Public | Redirect → `/r/[storeSlug]/table/[1..MAX]` |
| `/r/[storeSlug]/table/[tableNumber]` | [app/r/[storeSlug]/table/[tableNumber]/page.tsx](file:///c:/project_scansip/app/r/[storeSlug]/table/[tableNumber]/page.tsx) | Client (`912L`) | Root + `.landing` | Public (QR token) | เมนูลูกค้า, ค้นหา, `CustomerSessionPanel`, `CustomerChatbot` Dialog, Cart Dialog, Item Detail Dialog |
| `/dashboard` | [app/dashboard/page.tsx](file:///c:/project_scansip/app/dashboard/page.tsx) | Client (`498L`) | `DashboardLayout` (`DashboardShell` `.paper-soft`) | Owner | KPI 3 การ์ด, กราฟ SVG 7 วัน, ตารางออเดอร์ล่าสุด |
| `/dashboard/tables` | [app/dashboard/tables/page.tsx](file:///c:/project_scansip/app/dashboard/tables/page.tsx) | RSC → `FrontdeskBoard` | `DashboardLayout` + `.paper-soft` | Owner | ผังโต๊ะ + แผงบิล, QR Dialog, Payment Dialog, Cancel Dialog, Confirm Dialog, Mobile Bill Overlay |
| `/dashboard/menu` | [app/dashboard/menu/page.tsx](file:///c:/project_scansip/app/dashboard/menu/page.tsx) | Client (`648L`) + `EditMenuItemModal` (`424L`) | `DashboardLayout` + `.paper-soft` | Owner | ค้นหา/กรองหมวด, กริดการ์ดเมนู, Create Modal, Edit Modal, Delete Confirm Dialog |
| `/dashboard/orders` | [app/dashboard/orders/page.tsx](file:///c:/project_scansip/app/dashboard/orders/page.tsx) | RSC → `BillBoard mode="history"` | `DashboardLayout` + `.paper-soft` | Owner | ประวัติบิล, ตัวกรองโต๊ะ/วันที่, แบ่งหน้า, Payment & Cancel Dialogs |
| `/dashboard/staff` | [app/dashboard/staff/page.tsx](file:///c:/project_scansip/app/dashboard/staff/page.tsx) | Client (`417L`) | `DashboardLayout` + `.paper-soft` | Owner | เชิญอีเมล Google, เปลี่ยนบทบาท, ลบพนักงาน (Confirm Dialog) |
| `/dashboard/reports` | [app/dashboard/reports/page.tsx](file:///c:/project_scansip/app/dashboard/reports/page.tsx) | Client (`378L`) | `DashboardLayout` + `.paper-soft` | Owner | `ReceiptSummary`, กราฟแท่งยอดขาย, เมนูขายดี, ส่งออก CSV |
| `/dashboard/settings` | [app/dashboard/settings/page.tsx](file:///c:/project_scansip/app/dashboard/settings/page.tsx) | Client (`528L`) | `DashboardLayout` + `.paper-soft` | Owner | โลโก้, ชื่อร้าน, Slug, เวลาเปิด-ปิด, PromptPay, `TableCountSettings` + Confirm Dialog |
| `/frontdesk` | [app/frontdesk/page.tsx](file:///c:/project_scansip/app/frontdesk/page.tsx) | RSC → `FrontdeskBoard` | `FrontdeskLayout` (`OperationsShell` `:root`/`.dark`) | Owner, Cashier | ผังโต๊ะ + แผงบิล, ปุ่มคำขอลูกค้า, QR/Payment/Cancel/Confirm Dialogs |
| `/frontdesk/orders` | [app/frontdesk/orders/page.tsx](file:///c:/project_scansip/app/frontdesk/orders/page.tsx) | RSC → `BillBoard mode="history"` | `FrontdeskLayout` (`OperationsShell`) | Owner, Cashier | ประวัติบิลหน้าร้าน |
| `/kitchen` | [app/kitchen/page.tsx](file:///c:/project_scansip/app/kitchen/page.tsx) | RSC → `OrderBoard mode="kitchen"` | `KitchenLayout` (`OperationsShell`, default `.dark`) | Owner, Kitchen | ใบออเดอร์ครัว, ตัวกรองสถานะ, เมนูเสียงเตือน |
| *(Special Routes)* | `error.tsx` / `global-error.tsx` / `not-found.tsx` / `robots.ts` / `sitemap.ts` | **ขาดทั้งหมด** | — | — | ดู `FFND-06`, `FFND-11` |

### 3.2 Integrations & Overlays ที่พบ
- **Overlays / Portals (10 จุด):** `Dialog` (`@base-ui/react`) สำหรับ Cart, Item Detail, CustomerChatbot, QR Code, Payment, Cancel Order, Create Menu, Edit Menu, `useConfirmation`; `Sheet` สำหรับ Mobile Sidebar ใน `DashboardShell`; Custom fixed `<aside>` บนมือถือใน `FrontdeskBoard`; Custom dropdown `soundMenu` ใน `OrderBoard`.
- **Integrations ฝั่ง Client:** REST APIs (`/api/store`, `/api/categories`, `/api/menu`, `/api/tables`, `/api/tables/validate`, `/api/orders`, `/api/bills`, `/api/service-requests`, `/api/customer/*`, `/api/dashboard/stats`, `/api/reports`, `/api/staff`, `/api/upload`), Server Actions (`signInWithGoogleOwner`, `createStoreOnboarding`, `checkSlugAvailability`, `updateMenuItem`, `deleteMenuItem`), Supabase Browser Client (`utils/supabase/client.ts` ใน `onboarding` และ fallback ของ `DashboardShell`), Browser APIs (`localStorage`, `matchMedia`, `AudioContext`, `navigator.clipboard`, `navigator.onLine`, `URL.createObjectURL`, `document.cookie`).

---

## 4. ตาราง Route × Viewport × State (Basic + Extended Matrix)

> แยกหลักฐานอย่างเคร่งครัดระหว่าง **Static/SSR/Test-Verified** (ตรวจสอบจากซอร์ส, CSS math, SSR DOM, และ `tests/*.test.mjs`) กับ **Live Browser Runtime** (ทำเครื่องหมาย `Blocked` พร้อมเหตุผลใน `FEV-16` เพราะไม่มี live isolated browser server)

| Route (Template) | Viewport / Mode | State ที่ตรวจ | ผลจากการตรวจ Static / SSR / Test | ผล Live Browser Runtime | Evidence IDs |
| --- | --- | --- | --- | --- | --- |
| `/` (Landing) | 375 / 768 / 1440, Light & Dark, Reduced motion | Default, FAQ expand, Auth CTA | **Partial Fail:** Art direction/copy/contrast หลักผ่าน (`FE-C01`), แต่ 5 `<section>` อยู่นอก `<main>` (`FFND-01`), ราคาชาไทยในเดโมไม่ตรงกัน (`FFND-20`), ฟอนต์ `.ttf` 1.44MB (`FFND-08`) | **Blocked** (`FE-C02`, `FE-C07`, `FE-C16`, `FE-C19`, `FE-C33`) | `FEV-03`, `FEV-04`, `FEV-05`, `FEV-10`, `FEV-16` |
| `/owner/login` | 375 / 768 / 1440, Light & Dark | Default, Error alert, Pending | **Partial Fail:** `<main>`/`<h1>`/ARIA alert ครบ, แต่ Light error alert `text-destructive` บน `bg-destructive/10` ได้ `3.85:1` (`FFND-02`), title สืบทอด "แดชบอร์ดเจ้าของร้าน" (`FFND-11`) | **Blocked** (`FE-C02`, `FE-C16`, `FE-C29`) | `FEV-03`, `FEV-05`, `FEV-06`, `FEV-16` |
| `/access-denied` | 375 / 1440 | Default, Logout confirm | **Fail:** ไม่มี `<main>` และไม่มี `<h1>` (`FFND-01`) | **Blocked** (`FE-C16`, `FE-C24`) | `FEV-04`, `FEV-06`, `FEV-16` |
| `/workspace` | 375 / 768 / 1440 | Loading (`loading.tsx`), Empty, Invitations, Error | **Pass (Static/SSR/Test):** `<main>`/`<h1>`/Skeleton/Error/Retry ครบ (`FE-C11`, `FE-C25`), ยกเว้น title จาก root (`FFND-11`) | **Blocked** (`FE-C16`, `FE-C29`) | `FEV-03`, `FEV-04`, `FEV-16` |
| `/owner/onboarding` | 375 / 768 / 1440 | Default, Slug checking/conflict, Upload error, Submit | **Fail:** ไม่มี `<main>` (`FFND-01`), 5 `<Label>` ไม่ผูก `htmlFor`/`id` + error ไม่มี `role="alert"` (`FFND-04`), slug race condition (`FFND-13`), badge `emerald-600` ได้ `3.48:1` (`FFND-02`) | **Blocked** (`FE-C16`, `FE-C24`, `FE-C29`) | `FEV-05`, `FEV-06`, `FEV-07`, `FEV-12`, `FEV-16` |
| `/r/[slug]/table/[n]` (Customer Critical Journey) | 320×568, 375×812, 390×844, 768, 1440, 200% zoom, Long Thai | Loading, Blocked/Expired QR, Menu browse/search, Item Detail, Cart, AI Chat, Error/Retry, Offline | **Fail:** `<Card onClick>` กดด้วยคีย์บอร์ดไม่ได้ (`FFND-03`), ช่องค้นหาไม่มี label + Item Detail modal ไม่มี `<DialogTitle>` (`FFND-04`), ข้าม `h1→h3` (`FFND-01`), raw `<img>` ไม่มี lazy/fallback (`FFND-07`), client fetch waterfall (`FFND-14`); ตะกร้า/idempotency/AI timeout ผ่าน (`FE-C11`, `FE-C25`, `FE-C28`) | **Blocked** (Keyboard/Touch emulation + Long Thai + 200% zoom + Offline runtime: `FE-C07`, `FE-C09`, `FE-C16`, `FE-C24`, `FE-C29`, `FE-C45`) | `FEV-03`, `FEV-05`, `FEV-06`, `FEV-07`, `FEV-14`, `FEV-16` |
| `/frontdesk` (Ops iPad) | 390×844, 768×1024, **1024×768**, 1440×900, Light & Dark | Loading, Empty, 15 tables, Requests open, QR modal, Payment/Cancel, Stale/Error/Retry | **Fail:** ไม่มี `<h1>` (`FFND-01`), ปุ่มเสิร์ฟ `bg-orange-600` (`3.59:1`) & แจ้งเตือน `bg-amber-600` (`3.19:1`) (`FFND-02`), `OperationsShell` header ~117px เกินสเปก 56px (`FFND-12`), mobile bill overlay ไม่มี focus trap/Escape (`FFND-10`), `AudioContext` leak + polling restart (`FFND-09`), render-phase `setSelected` (`FFND-16`) | **Blocked** (15-table fit check at 1024×768, 390px overflow sweep: `FE-C02`, `FE-C16`, `FE-C19`, `FE-C29`) | `FEV-03`, `FEV-04`, `FEV-05`, `FEV-08`, `FEV-12`, `FEV-15`, `FEV-16` |
| `/dashboard/tables` | **1024×768** (Sidebar expanded), 1280×800, 1440×900 | 15 tables + Bill panel | **Fail:** Nested `<main>` (`FFND-01`), **Sidebar 256px + aside 360px เหลือ 364px สำหรับ 4 คอลัมน์ (~83.5px/การ์ด)** + ไม่มี `overflow-y-auto` (`FFND-05`) | **Blocked** (`FE-C16`, `FE-C19`) | `FEV-04`, `FEV-08`, `FEV-16` |
| `/kitchen` (Ops Wall) | 390×844, **1280×720**, 1440×900, **Dark (default)** & Light | Loading, Empty, Active/Served filter, Sound menu, Error/Retry | **Fail:** ปุ่มหลัก `bg-emerald-600 text-white` (`3.67:1`) & Light mode `text-amber-600` (`3.19:1`) (`FFND-02`), `AudioContext` leak & polling restart (`FFND-09`), `soundMenu` ไม่มี Escape/outside-click (`FFND-10`); Dark default & `min-h-16` (64px) ปุ่มผ่าน | **Blocked** (`FE-C02`, `FE-C16`, `FE-C18`, `FE-C29`) | `FEV-03`, `FEV-05`, `FEV-12`, `FEV-15`, `FEV-16` |
| `/dashboard` | 375 / 768 / 1440, Light & Dark | Loading, Loaded, Error/Stale/Retry | **Fail:** Nested `<main>` + 2 `<h1>` (`FFND-01`), SVG chart ไม่มี `aria-label` (`FFND-04`) และ `preserveAspectRatio="none"` บิดเบี้ยววงกลม (`FFND-21`), `text-emerald-600` `3.58:1` (`FFND-02`) | **Blocked** (`FE-C02`, `FE-C16`, `FE-C33`) | `FEV-04`, `FEV-05`, `FEV-07`, `FEV-14`, `FEV-16` |
| `/dashboard/menu` | 375 / 768 / 1440 | Loading, Empty, Grid, Create modal, Edit modal, Delete confirm | **Fail:** Nested `<main>` + 2 `<h1>` (`FFND-01`), ช่องค้นหาไม่มี label + ปุ่มลบรูปตัวอย่างไม่มี `aria-label` (`FFND-04`), Edit modal ใช้ Legacy Stitch แตกต่างจาก Create modal (`FFND-18`), `status-success` `2.16:1` (`FFND-02`), ปุ่มดิบไม่ผ่าน 44px touch target (`FFND-19`) | **Blocked** (`FE-C16`, `FE-C29`) | `FEV-04`, `FEV-05`, `FEV-06`, `FEV-07`, `FEV-13`, `FEV-16` |
| `/dashboard/settings` | 375 / 768 / 1440 | Loading, LoadError, Saved, Slug check, Table count | **Fail:** Nested `<main>` + 2 `<h1>` (`FFND-01`), Slug input `outline-none` ไม่มี focus ring (`FFND-03`), banner ขาด `role="status"`/`role="alert"` (`FFND-04`), `setTimeout` ไม่ cleanup (`FFND-13`), บันทึกแล้ว Header sidebar ไม่รีเฟรช (`FFND-16`) | **Blocked** (`FE-C16`, `FE-C29`) | `FEV-04`, `FEV-07`, `FEV-12`, `FEV-16` |
| `/dashboard/staff`, `/dashboard/reports`, `/dashboard/orders`, `/frontdesk/orders` | 375 / 768 / 1440 | Loading, Empty, Table scroll, Filters, Pagination, CSV export | **Partial Fail:** Nested `<main>` + 2 `<h1>` บน `/dashboard/*` (`FFND-01`), `BillBoard` live mode เป็น dead code (`FFND-15`); แต่ตารางรับเงินจริง, keyboard bar chart บน `/dashboard/reports`, และตัวกรอง/แบ่งหน้ามีโครงสร้างดี (`FE-C25`, `FE-C26`) | **Blocked** (`FE-C16`, `FE-C29`) | `FEV-03`, `FEV-04`, `FEV-14`, `FEV-16` |

---

## 5. Master Evidence Ledger และ Evidence Registry

### 5.1 Evidence Registry (`FEV-01` – `FEV-16`)

| Evidence ID | แหล่งที่มา / คำสั่งที่รัน | ผลลัพธ์ / สรุปหลักฐาน (Redacted) |
| --- | --- | --- |
| `FEV-01` | `git rev-parse HEAD; git status --short; Test-Path FRONTEND-AUDIT.md; node --version; npm --version` + local binary/module check | `exit 0`; HEAD `872b1818d2d7277baea9971c3f4dec1321e3be00`, clean tree, `FRONTEND-AUDIT.md = False`, Node `v24.12.0`, npm `11.12.1`; `chrome.exe`/`msedge.exe` true, `firefox.exe`/`playwright`/`lighthouse` false, `axe-core` true |
| `FEV-02` | `npx --no-install tsc --noEmit --incremental false` & `npm run lint` (`eslint --max-warnings=0`) | `TSC_EXIT=0`, `LINT_EXIT=0` (0 errors, 0 warnings, ไม่แก้ไข `tsconfig.tsbuildinfo`) |
| `FEV-03` | `npm test` (`node --test tests/*.test.mjs`) | `TEST_EXIT=0`; **465/465 passed**, `0 failed`, `0 skipped` ใน `18,850.5ms` (44 suites, synthetic fixtures, offline) |
| `FEV-04` | In-memory SSR DOM render (`react-dom/server` `renderToStaticMarkup` ผ่าน `tests/helpers.mjs`) | ยืนยัน HTML จริง: `/` มี `sectionsOutsideMain:5`; `/access-denied` มี `<main>:0 h1:0`; `DashboardShell+h1` มี `<main>:2 nestedMain:true h1:2`; `OperationsShell+FrontdeskBoard` มี `h1:0 h2:1`; `/table/5` และ `/workspace` มี `<main>:1 h1:1` |
| `FEV-05` | WCAG 2.2 AA Contrast Calculator (Node script บนค่า OKLCH จาก `node_modules/tailwindcss/theme.css` + `app/globals.css`) | `exit 0`; ทดสอบ 61 คู่สีจริงของแอป: **45 PASS, 16 FAIL** (ดูตารางละเอียดใน `FE04`) |
| `FEV-06` | Static UI Inventory Script across 65 UI files + `public/` + `app/fonts/` | `exit 0`; Client 38 / Server-Shared 27; Metadata เฉพาะ 2 ไฟล์; `<img>` 9 จุด (`eslint-disable` 6 ไฟล์); `public/*.svg` 5 ไฟล์ ref=0; `app/fonts/*.ttf` 8 ไฟล์ = `1,470.9 KB`; `font-light`/`font-black` 0 usage; `tabs.tsx` 0 ref; `WebGL`/`print` 0 ref; English SR strings 4 จุด |
| `FEV-07` | Static A11y, Focus, Dialog, Dead CSS & Lifecycle Scanner | `exit 0`; Dead CSS/animations ใน `globals.css` 12 คลาส; Clickable `<Card onClick>` 1 จุด; Unlabeled inputs 7 จุด; `outline-none` ไม่มี focus ring 4 จุด; Dialog ขาด `DialogTitle` 1 จุด; Icon buttons ไม่มี `aria-label`; `AudioContext` 2 จุด; `setTimeout` & `startVisiblePolling` map ครบ |
| `FEV-08` | Source inspection & layout math: [frontdesk-board.tsx](file:///c:/project_scansip/components/frontdesk-board.tsx), [dashboard-shell.tsx](file:///c:/project_scansip/components/dashboard-shell.tsx), [operations-shell.tsx](file:///c:/project_scansip/components/operations-shell.tsx), [sidebar.tsx](file:///c:/project_scansip/components/ui/sidebar.tsx) | ที่ `1024px` ใน `DashboardShell`: `1024 - 256 (sidebar) = 768px` → `768 - 360 (aside) - 32 (padding) - 12 (gap) = 364px` ÷ 4 cols (~`83.5px/tile`); `OperationsShell` header 2 แถวสูง `~117px` vs สเปก `~56px`; `<section>` ไม่มี `overflow-y-auto` |
| `FEV-09` | Next.js App Router special files check & `node_modules/next/dist/docs/` (`16.4.6`) | `error.tsx`, `global-error.tsx`, `not-found.tsx`, `loading.tsx` (root), `robots.ts`, `sitemap.ts`, `opengraph-image.*`, `manifest.*` = `false` ทั้งหมด |
| `FEV-10` | Source & asset inspection: [app/layout.tsx](file:///c:/project_scansip/app/layout.tsx), [app/fonts/serif-thai.ts](file:///c:/project_scansip/app/fonts/serif-thai.ts), `app/fonts/*/OFL.txt`, [next.config.ts](file:///c:/project_scansip/next.config.ts) | `Prompt` 7 `.ttf` (`preload: false`) + `NotoSerifThai-Variable.ttf` (`285.3 KB`, default preload); `OFL.txt` ครบทั้ง 2 ฟอนต์; `next.config.ts` `remotePatterns` มีเฉพาะ `lh3.googleusercontent.com` ไม่มี `*.supabase.co`; Security Headers & CSP ครบ 5 header |
| `FEV-11` | Read-only inspection ของ `.next/static/` เดิม (`BUILD_ID` `o0KF_RtxCQuk44DJkVXJt`, `2026-12-29T13:53:10Z`) | ยืนยันใน compiled CSS เดิม (`134.1 KB`): `has @media print: false`, `has font-body-md: false`, `has font-label-md: false`, `has p-stack-md: true` (หมายเหตุ: build ก่อน `872b181` จึงไม่ใช้อ้างอิงขนาด JS ปัจจุบัน) |
| `FEV-12` | Source inspection: [order-board.tsx](file:///c:/project_scansip/components/order-board.tsx), [use-service-requests.ts](file:///c:/project_scansip/hooks/use-service-requests.ts), [onboarding/page.tsx](file:///c:/project_scansip/app/owner/onboarding/page.tsx), [settings/page.tsx](file:///c:/project_scansip/app/dashboard/settings/page.tsx), [use-bills.tsx](file:///c:/project_scansip/hooks/use-bills.tsx), [use-floor.ts](file:///c:/project_scansip/hooks/use-floor.ts), [use-customer-cart.ts](file:///c:/project_scansip/hooks/use-customer-cart.ts), [use-confirmation.tsx](file:///c:/project_scansip/hooks/use-confirmation.tsx), [visible-polling.ts](file:///c:/project_scansip/lib/visible-polling.ts) | ยืนยัน `new AudioCtx()` ไม่ปิด, polling `useEffect` ผูก `soundEnabled`/`selectedSound`, `onboarding` slug race, `settings` uncleaned `setTimeout`, `useConfirmation` + `requestId` + `stale` guards ครบ |
| `FEV-13` | Source inspection: [app/globals.css](file:///c:/project_scansip/app/globals.css), [menu/page.tsx](file:///c:/project_scansip/app/dashboard/menu/page.tsx), [EditMenuItemModal.tsx](file:///c:/project_scansip/app/dashboard/menu/EditMenuItemModal.tsx), `components/ui/*`, [theme-toggle.tsx](file:///c:/project_scansip/components/theme-toggle.tsx), [lib/theme.ts](file:///c:/project_scansip/lib/theme.ts), `node_modules/cn` | ยืนยัน ~145 บรรทัด Stitch tokens/classes ใช้เฉพาะ `EditMenuItemModal.tsx`; `cn@0.5.0` คือ `twMerge(clsx(...))`; `@media (pointer: coarse)` ครอบเฉพาะ `[data-slot="button"]` ไม่ครอบ raw `<button>` |
| `FEV-14` | Source inspection: [table/[tableNumber]/page.tsx](file:///c:/project_scansip/app/r/[storeSlug]/table/[tableNumber]/page.tsx), [customer-session-panel.tsx](file:///c:/project_scansip/components/customer-session-panel.tsx), [customer-chatbot.tsx](file:///c:/project_scansip/components/customer-chatbot.tsx), [dashboard/page.tsx](file:///c:/project_scansip/app/dashboard/page.tsx), [reports/page.tsx](file:///c:/project_scansip/app/dashboard/reports/page.tsx), [staff/page.tsx](file:///c:/project_scansip/app/dashboard/staff/page.tsx), [bill-board.tsx](file:///c:/project_scansip/components/bill-board.tsx), [receipt-summary.tsx](file:///c:/project_scansip/components/receipt-summary.tsx), [refresh-status.tsx](file:///c:/project_scansip/components/refresh-status.tsx), [table-count-settings.tsx](file:///c:/project_scansip/components/table-count-settings.tsx), [owner/login/page.tsx](file:///c:/project_scansip/app/owner/login/page.tsx) | ยืนยัน client monoliths (912L, 648L, 528L, 520L, 498L), 4+ post-mount client fetches, SVG `preserveAspectRatio="none"`, `CustomerChatbot` 55s timeout/504 guard, `ReceiptSummary` & keyboard bar chart |
| `FEV-15` | Documentary check ของ `docs/superpowers/specs/*.md`, `docs/improvement-plan.md`, `docs/*.md`, `README.md` | ยืนยันข้อกำหนดความสูง header ~56px, 15 โต๊ะใน 1024×768, ปุ่ม iPad 44px / ครัว 64px, เลขอารบิก, โหมดมืดครัว, แผนปรับปรุง 9 ลำดับ |
| `FEV-16` | AUDIT ONLY isolation boundary verification | ห้ามรัน `next dev`/`next build` ใน workspace, ห้ามใช้ `.env.local` live credentials หรือ production URL, ไม่มี Playwright/Lighthouse/Firefox/WebKit และไม่มี approved visual baseline ใน repo → เหตุผลของ 11 `Blocked` runtime cases |

### 5.2 Master Evidence Ledger (ครบทั้ง 47 Case IDs — 1 Case ID ต่อ 1 หมวดหลัก)

| Case ID | Primary Cat | Topic IDs | Requirement | Method and fixture | Expected | Actual | Status and reason | Evidence IDs |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `FE-C01` | CAT-01 (3.0) | FE01, FE07 | สเปก Landing `2026-11-21` (เมนูกระดาษ, CTA เด่น, ข้อเท็จจริงตรงระบบ, เลขอารบิก) | Source + SSR render + `tests/landing-page.test.mjs` | Hero H1 + value prop + CTA + MenuCard ครบ ใช้สีเน้นเดียว ไม่มีคำอ้างเกินจริง | ตรงสเปก: `.landing`, `--l-accent` สีเดียว, เลขอารบิก 1-2-3, ข้อความเรื่อง QR/PromptPay/AI ตรงจริง, เทสต์ผ่าน | **Pass** — ยืนยันตรงสเปกทั้งซอร์สและเทสต์ | `FEV-03`, `FEV-04`, `FEV-15` |
| `FE-C02` | CAT-01 (3.0) | FE01, FE02 | First-viewport focal points, reading order & measured section edges ที่ 375/768/1440 px | Live browser render + computed bounding-box overlay | โครงสร้างชัดเจนไม่เบี้ยวและวัดขอบ section ตรงกัน | ไม่สามารถรัน live browser ต่อแอปในโหมด `AUDIT ONLY` | **Blocked** — ขาด isolated live server & Playwright | `FEV-01`, `FEV-16` |
| `FE-C03` | CAT-01 (3.0) | FE02 | สเปก Ops `2026-11-22`: Header หน้าร้าน ~56px และจัดองค์ประกอบ 15 โต๊ะในจอเดียว | Source & CSS vertical height budget analysis | Header ราว 56px เหลือพื้นที่แนวตั้งให้ 15 โต๊ะใน 1024×768 | `OperationsShell` เรนเดอร์ header 2 แถวสูง ~117px (เกินเป้า >2×) บวก status bar ใน `FrontdeskBoard` ~56px (`FFND-12`) | **Fail** — Header สูงเกินสเปก (`FFND-12`) | `FEV-08`, `FEV-15` |
| `FE-C04` | CAT-01 (3.0) | FE08 | การส่งรูปภาพ (`next/image`, `width`/`height`, lazy, `remotePatterns`, fallback, `public/` สะอาด) | Static scan 65 UI files + `next.config.ts` + `public/` | ใช้ `next/image` หรือมีขนาด/lazy/fallback ครบ และไม่มี asset ค้าง | พบ `<img>` ดิบ 9 จุด (`eslint-disable` 6 ไฟล์) ไม่มี `width`/`height`/`loading="lazy"`/`onError`, ขาด `*.supabase.co` ใน `remotePatterns`, และมี SVG boilerplate ไม่ใช้ 5 ไฟล์ใน `public/` (`FFND-07`) | **Fail** — รูปไม่ optimize และมีไฟล์ขยะใน `public/` (`FFND-07`) | `FEV-06`, `FEV-10` |
| `FE-C05` | CAT-01 (3.0) | FE08, FE07 | Licensing records (`OFL.txt`), icon stroke & SVG rendering hygiene | Asset license check + SVG markup inspection | มีใบอนุญาตฟอนต์ครบ และ SVG เรนเดอร์ไม่บิดเบี้ยว | `OFL.txt` ครบทั้ง 2 ฟอนต์, Lucide & `QRCodeSVG` เรียบร้อย แต่กราฟ 7 วันใน `dashboard/page.tsx:369` ใช้ `preserveAspectRatio="none"` ทำให้ `<circle r="4">` และเส้น stroke ยืดบิดเบี้ยว (`FFND-21`) | **Fail** — SVG chart บิดเบี้ยว (`FFND-21`) | `FEV-06`, `FEV-10`, `FEV-14` |
| `FE-C06` | CAT-02 (2.5) | FE03 | การโหลดฟอนต์ไทยอย่างประหยัด (`woff2`, น้ำหนักที่ใช้จริง, `preload`, typography classes ใช้งานได้จริง) | Static audit `app/layout.tsx`, `app/fonts/*`, `globals.css`, `.next` CSS | โหลดเฉพาะน้ำหนักที่ใช้ในรูปแบบบีบอัด และไม่มี dead font class | ส่งไฟล์ `.ttf` ดิบ 8 ไฟล์รวม `1,470.9 KB` (`Prompt-Light`/`Black` ไม่ถูกใช้เลยแต่โหลดใน config, `Prompt` ตั้ง `preload: false` ขณะที่ `NotoSerifThai-Variable.ttf` 285KB preload), และมี dead class `font-body-md`/`font-label-md` (`FFND-08`) | **Fail** — ฟอนต์ `.ttf` 1.44MB + dead classes (`FFND-08`) | `FEV-06`, `FEV-10`, `FEV-11` |
| `FE-C07` | CAT-02 (2.5) | FE03 | การเรนเดอร์สระ/วรรณยุกต์ไทย, fallback vs loaded font swap และ mixed baseline ที่ 375px / 200% | Live browser screenshot + computed font metrics | วรรณยุกต์ไม่โดนตัดและ baseline ไทย-อังกฤษสมดุล | ต้องตรวจด้วยเบราว์เซอร์จริงพร้อมฟอนต์โหลดจริง | **Blocked** — ขาด live browser runtime | `FEV-01`, `FEV-16` |
| `FE-C08` | CAT-02 (2.5) | FE05 | ความสม่ำเสมอของ spacing และขนาด touch target (`>=44px` ตามสเปก iPad/coarse pointer) | Source & CSS cascade audit (`globals.css` + ปุ่มทุกหน้า) | ปุ่มสัมผัสทุกจุดมีขนาด `>=44px` บนอุปกรณ์สัมผัสและสม่ำเสมอข้ามหน้า | `@media (pointer: coarse)` ครอบเฉพาะ `[data-slot="button"]` ทำให้ raw `<button>` ใน `EditMenuItemModal` (`h-9`, `p-1` ~22px), `menu/page.tsx:491` (`p-1` ~20px), และ `DashboardShell` Logout (collapsed `size-8` ไม่มี `data-slot`) หลุดเกณฑ์ 44px; Item Detail ใช้ `size-8` ต่างจาก Cart `size-11` (`FFND-19`) | **Fail** — ปุ่มดิบหลุดเกณฑ์ 44px touch target (`FFND-19`) | `FEV-07`, `FEV-13`, `FEV-15` |
| `FE-C09` | CAT-02 (2.5) | FE05, FE03 | Spacing rhythm, crowding & long Thai wrapping across 375/768/1440 px | Live browser layout measurement with long Thai text | ไม่มีอาการเบียดซ้อนหรือระยะห่างแกว่ง | ต้องวัดระยะพิกเซลจริงในเบราว์เซอร์ | **Blocked** — ขาด live browser runtime | `FEV-16` |
| `FE-C10` | CAT-03 (2.0) | FE09, FE10 | IA ตามบทบาท, Active nav state (`aria-current`), และเส้นทางสั้นสุดจาก deep/legacy links | Source inspection (`DashboardShell`, `OperationsShell`, redirect pages) + `auth-routing`/`role-access` tests | แต่ละบทบาทเห็นเมนูเฉพาะงาน, มี `aria-current="page"`, ลิงก์เก่าพาไปยังหน้าที่ถูกต้อง | ครบถ้วน: `DashboardShell` และ `OperationsShell` ตั้ง `aria-current="page"`, deep links (`/r/[slug]`, `/table/[n]`, `/owner/dashboard`, `/onboarding`, `/workspace`) พาไปยังปลายทางหรือข้อความแนะนำที่ถูกต้อง | **Pass** — IA และ routing สอดคล้องบทบาทและผ่านเทสต์ | `FEV-03`, `FEV-08`, `FEV-15` |
| `FE-C11` | CAT-03 (2.0) | FE10, FE11 | การรีเฟรชกลางโฟลว์ การย้อนกลับ และคงสถานะงาน (Cart, Selected table, Invitations, Logout) | Source + `customer-cart`, `frontdesk-board`, `staff-invitations-ui`, `signout` tests | รีเฟรชแล้วตะกร้า/`requestId` ยังอยู่, poll ไม่เปลี่ยนโต๊ะที่เลือก, ออกจากระบบมี confirm | ยืนยันในโค้ดและเทสต์: `useCustomerCart` เก็บ draft+`requestId` ต่อรอบใน `localStorage`, `FrontdeskBoard` ปักหมุดโต๊ะที่เลือก, `LogoutButton` มี confirm dialog, `StaffInvitations` มีปุ่มโหลดใหม่ | **Pass** — สถานะและกู้คืนกลางโฟลว์ทำงานตรงตามเทสต์ | `FEV-03`, `FEV-12` |
| `FE-C12` | CAT-03 (2.0) | FE11 | การปิดและควบคุม Custom Overlays / Popovers ด้วยคีย์บอร์ดและพอยน์เตอร์ | Source inspection (`FrontdeskBoard` mobile aside, `OrderBoard` soundMenu) | Overlay/Popover ปิดได้ด้วย Escape และคลิกนอกกรอบ และคุมโฟกัสได้ | Mobile bill overlay `<aside className="fixed inset-0 z-40">` ใน `frontdesk-board.tsx:224` ไม่มี `role="dialog"`/Escape/focus trap และ `soundMenu` ใน `order-board.tsx:174` ไม่มี Escape/outside-click close (`FFND-10`) | **Fail** — Custom overlays ขาด Escape/outside-click/focus trap (`FFND-10`) | `FEV-07`, `FEV-08`, `FEV-12` |
| `FE-C13` | CAT-03 (2.0) | FE13 | ภาษาไทยที่สม่ำเสมอ (รวมข้อความ SR/alt) และความถูกต้องของข้อความตัวอย่าง | Static scan UI files + copy audit | ข้อความ UI, SR, alt เป็นภาษาไทยสม่ำเสมอ และข้อเท็จจริงไม่ขัดกันเอง | พบ SR ภาษาอังกฤษค้างใน `sheet.tsx:75` ("Close") และ `sidebar.tsx:199,200,275,287,290` ("Sidebar"/"Toggle Sidebar"), `alt` ภาษาอังกฤษ 4 จุด, และราคาตัวอย่าง "ชาไทยเย็น" บน `/` ไม่ตรงกัน (`฿65` vs `฿60`) (`FFND-20`) | **Fail** — ข้อความ SR/alt ปนอังกฤษและราคาตัวอย่างขัดกัน (`FFND-20`) | `FEV-06`, `FEV-07` |
| `FE-C14` | CAT-03 (2.0) | FE14 | CTA hierarchy, ความโปร่งใส (ไม่มี dark patterns), และขั้นตอนสุดท้ายก่อนยืนยัน | Source inspection (`/`, `/owner/login`, `/owner/onboarding`, `/r/[slug]/table/[n]`, `useBills`) | Value prop ชัด ไม่หลอกลวง มีการเปิดเผยข้อจำกัด AI/PromptPay และ confirm ชัดก่อนส่ง/จ่าย/ปิดโต๊ะ | ครบถ้วน: `/` แจ้งตรงว่า QR รายรอบ 24 ชม., AI ต้องตั้งค่า, พนักงานตรวจโอนเอง; การสั่งซื้อ/รับเงิน/ยกเลิก/ปิดโต๊ะมีสรุปยอดและปุ่มยืนยันชัดเจน | **Pass** — Flow และ CTA โปร่งใส ไม่มี dark pattern | `FEV-12`, `FEV-14`, `FEV-15` |
| `FE-C15` | CAT-04 (2.0) | FE15 | Responsive breakpoints และพื้นที่คอนเทนเนอร์ที่ iPad 1024×768 (`/dashboard/tables`) | Layout math & CSS inspection (`DashboardShell` + `FrontdeskBoard`) | ผังโต๊ะ 4 คอลัมน์มีพื้นที่อ่านได้และเลื่อนดูได้เมื่อเกินความสูงจอ | ที่ `1024px` ใน `DashboardShell` (sidebar `256px`), `FrontdeskBoard` ยึด `lg:` viewport ทำให้เหลือ `364px` แบ่ง 4 คอลัมน์ (`~83.5px/tile`) และ `<section>` ไม่มี `overflow-y-auto` ใน `lg:h-[calc(100dvh-...)]` (`FFND-05`) | **Fail** — Sidebar collision ที่ 1024px + ขาด vertical scroll (`FFND-05`) | `FEV-08`, `FEV-15` |
| `FE-C16` | CAT-04 (2.0) | FE15 | Multi-viewport live sweep (320–1440px), virtual keyboard, sticky overlap & 200% zoom reflow | Live browser viewport sweep (Basic + Extended) | ไม่มี horizontal overflow หรือการบังจากคีย์บอร์ด/sticky | ต้องวัด DOM geometry จริงในเบราว์เซอร์ | **Blocked** — ขาด live browser runtime | `FEV-01`, `FEV-16` |
| `FE-C17` | CAT-04 (2.0) | FE18 | Browser compatibility & progressive enhancement static audit | Source & `tests/browser-preferences.test.mjs`, `theme-toggle.test.mjs` | มี fallback สำหรับ `webkitAudioContext`, `clipboard`, blocked `localStorage`, `<select>` dark theme | ครบถ้วน: `globals.css:518-532` กำหนดสี `<select>/<option>`, `useStoredPreference`/`useCustomerCart`/`ThemeToggle` มี in-memory fallback เมื่อ storage ถูกบล็อก, `useFloor` catch clipboard error, รองรับทั้ง `AudioContext` และ `webkitAudioContext` (หมายเหตุ `:has()`/`oklch()` รองรับใน modern evergreen browsers 2023+) | **Pass** — Progressive fallbacks ครบและผ่านเทสต์ | `FEV-03`, `FEV-12`, `FEV-13` |
| `FE-C18` | CAT-04 (2.0) | FE18 | Cross-browser runtime parity (Chromium, Firefox, WebKit) | Live execution on Chromium, Firefox, WebKit | แสดงผลและโต้ตอบตรงกันข้าม engine | เครื่องไม่มี Firefox/WebKit และไม่มี isolated live app | **Blocked** — ขาดเบราว์เซอร์ข้าม engine & live server | `FEV-01`, `FEV-16` |
| `FE-C19` | CAT-04 (2.0) | FE26 | Visual regression comparison against approved baseline | Compare rendered captures vs repo baseline | ไม่มีความเปลี่ยนแปลงภาพโดยไม่ได้ตั้งใจ | ไม่มี approved baseline screenshots ใน repo และไม่มี live capture | **Blocked** — ไม่มี visual baseline (unknown regression evidence) | `FEV-01`, `FEV-16` |
| `FE-C20` | CAT-05 (2.0) | FE04 | WCAG 2.2 AA foreground/background contrast (`>=4.5:1` ปกติ, `>=3:1` ใหญ่/UI) + non-color cues | OKLCH/hex → relative luminance math (61 คู่สีจริง) | ทุกข้อความและปุ่มหลักผ่าน AA และมีข้อความ/ไอคอนร่วมกับสี | **16/61 คู่ไม่ผ่าน AA**: ปุ่มครัว `bg-emerald-600` (`3.67:1`), ปุ่มเสิร์ฟ `bg-orange-600` (`3.59:1`), แจ้งเตือน `bg-amber-600` (`3.19:1`), Light error `bg-destructive/10` (`3.85–3.99:1`), `:root muted-fg/muted` (`4.34:1`), Light kitchen `amber-600` (`3.19:1`), `status-success` (`2.16:1`), `emerald-600` บนการ์ด (`3.33–3.58:1`) (`FFND-02`) | **Fail** — 16 คู่สีไม่ผ่าน WCAG 2.2 AA (`FFND-02`) | `FEV-05` |
| `FE-C21` | CAT-05 (2.0) | FE16 | Landmarks (`<main>`, `<header>`, `<nav>`, skip link) และลำดับ Heading (`h1`–`h6`) ทุก route | SSR `renderToStaticMarkup` + static scan 22 routes | 1 `<main>` ไม่ซ้อนกัน, 1 `<h1>` ไม่ข้ามระดับ, มี skip link | `DashboardShell`+`SidebarInset` มี `<main>` ซ้อน 2 ชั้น & `<h1>` 2 ตัว; `/` มี 5 `<section>` นอก `<main>`; `/access-denied` ไม่มี `<main>`/`<h1>`; `/frontdesk` ไม่มี `<h1>`; `/owner/onboarding` ไม่มี `<main>`; ลูกค้าข้าม `h1→h3`; ไม่มี skip link (`FFND-01`) | **Fail** — Landmark & heading ผิดมาตรฐานหลาย route (`FFND-01`) | `FEV-04`, `FEV-06` |
| `FE-C22` | CAT-05 (2.0) | FE16 | Form labels, Dialog ARIA title/desc, live regions (`role="alert"`/`status`) & accessible names | Static a11y scanner + source inspection | ทุก input มี label, ทุก Dialog มี `DialogTitle`, ทุก alert มี live role, ปุ่มไอคอน/กราฟมีชื่อเข้าถึงได้ | `/owner/onboarding` 5 `<Label>` ไม่ผูก `htmlFor`/`id` + error ไม่มี `role="alert"`; ลูกค้า search ไม่มี label + Item Detail modal ไม่มี `<DialogTitle>`/`<DialogDescription>`; `menu` search ไม่มี label + ปุ่มลบรูปไม่มี `aria-label`; `settings` banner ไม่มี `role="status"`/`alert`; `dashboard` SVG chart ไม่มี `aria-label` (`FFND-04`) | **Fail** — ขาด accessible names, labels, DialogTitle, live regions (`FFND-04`) | `FEV-06`, `FEV-07` |
| `FE-C23` | CAT-05 (2.0) | FE16 | WCAG 2.1.1 Keyboard operability & 2.4.7 Focus Visible | Static scanner (`onClick` non-button, `outline-none`) + source inspection | ทุก action ใช้งานด้วยคีย์บอร์ดได้และเห็น focus ring ชัดทุกช่อง | Customer `<Card onClick>` (`page.tsx:533`) ไม่สามารถเปิดด้วยคีย์บอร์ด; `settings/page.tsx:405-416` slug input `outline-none` ไม่มี `focus-within` ring; `EditMenuItemModal.tsx:383` switch ใช้ `focus:outline-none` (`FFND-03`) | **Fail** — คีย์บอร์ดเปิดรายละเอียดเมนูไม่ได้ & ช่อง slug ไร้ focus (`FFND-03`) | `FEV-07`, `FEV-14` |
| `FE-C24` | CAT-05 (2.0) | FE16 | Runtime WCAG 2.2 AA: browser axe-core, screen reader (NVDA/VoiceOver), 1.4.4 Resize 200%, 1.4.10 Reflow 320px | Live browser + axe-core + AT | ผ่านการอ่านออกเสียงและการขยาย/reflow จริง | ต้องรันเบราว์เซอร์จริงและเครื่องมือช่วยอ่านหน้าจอ | **Blocked** — ขาด live browser & AT runtime | `FEV-01`, `FEV-16` |
| `FE-C25` | CAT-06 (2.0) | FE12 | ความครอบคลุมของ UI States (Loading skeletons, Empty, Error, Offline, Disabled/Busy, Timeout/Retry) | Source inspection + `dashboard-ui`, `service-panels`, `customer-chatbot`, `visible-polling` tests | มี Skeleton ไม่หลอกกด, แยก offline/error, ปุ่มล็อกระหว่างส่ง, มี retry ไม่ค้าง error เก่า | ครบถ้วน: `SkeletonRegion` + `loading.tsx`, `RefreshStatus` แยก offline/failed/updatedAt, `CustomerChatbot` แยก slow 8s / timeout 55s / 504 / expired + retry, empty/error states ครบทุกหน้า | **Pass** — UI state matrix ครอบคลุมและผ่านเทสต์ | `FEV-03`, `FEV-12`, `FEV-14` |
| `FE-C26` | CAT-06 (2.0) | FE19 | ชุด Automated Tests ของ UI และพฤติกรรมฝั่ง Frontend ทั้งหมด | `npm test` (`node --test tests/*.test.mjs`) | ผ่านทั้งหมด 0 fail (ภายใต้ synthetic fixture boundary) | **465/465 passed** (`exit 0`, `18.85s`) ครอบคลุม cart, chatbot, QR UI, dashboard UI, dialogs, frontdesk, kitchen, landing, login, staff invitations, settings, theme toggle, image upload | **Pass** — 465/465 ผ่าน (simulated fixture boundary) | `FEV-03` |
| `FE-C27` | CAT-06 (2.0) | FE19 | ความถูกต้องของ Client async forms และ timer cleanup | Source inspection (`onboarding/page.tsx`, `settings/page.tsx`) | ไม่มี stale async overwrite, ไม่ให้ submit ระหว่าง checking, cleanup timer เมื่อ unmount | `onboarding/page.tsx:147-180` ไม่มี `cancelled` flag ใน `checkSlugAvailability` และไม่บล็อก submit ระหว่าง `slugStatus === "checking"`; `settings/page.tsx:211` `setTimeout(..., 3500)` ไม่ถูก clear (`FFND-13`) | **Fail** — Slug race condition & uncleaned save timer (`FFND-13`) | `FEV-07`, `FEV-12` |
| `FE-C28` | CAT-06 (2.0) | FE19, FE12 | การป้องกันการกดพลาด (Destructive confirm), Idempotency (`requestId`), Payment `stale` guard & Upload validation | Source + `dialogs`, `customer-cart`, `bills`, `image-upload-ui`, `table-close-session` tests | ป้องกัน double submit, ล็อกรับเงินเมื่อบิลเก่า, ยืนยันก่อนลบ/ปิดโต๊ะ/ออกจากระบบ, ตรวจไฟล์ก่อนอัปโหลด | ยืนยันครบ: `useConfirmation`, `beginCheckout`/`releaseCheckout`, `bills.stale` + `paymentValid`, `imageUploadProblem` | **Pass** — กลไกกันพลาดและ idempotency ครบและผ่านเทสต์ | `FEV-03`, `FEV-12` |
| `FE-C29` | CAT-06 (2.0) | FE19, FE12 | Live E2E interactive journey, console errors & rejected promises ในเบราว์เซอร์จริง | Live browser E2E + console/network listener | ไม่มี console error หรือ unhandled rejection ตลอดเส้นทาง | ต้องรันในเบราว์เซอร์จริงต่อแอป | **Blocked** — ขาด live isolated app & browser | `FEV-16` |
| `FE-C30` | CAT-07 (2.5) | FE20 | Client runtime resource lifecycle (`AudioContext`) & polling stability | Source inspection (`order-board.tsx`, `use-service-requests.ts`) | ปิด/ใช้ซ้ำ `AudioContext` และไม่รีสตาร์ท polling เมื่อแค่กดสลับเสียง | สร้าง `new AudioContext()` ใหม่ทุกครั้งโดยไม่ `.close()` (เสี่ยงชนลิมิต 6 context ของเบราว์เซอร์) และใส่ `soundEnabled`/`selectedSound` ใน `load` deps ทำให้สลับเสียงแล้วรื้อ polling + ยิง fetch ใหม่ทันที (`FFND-09`) | **Fail** — `AudioContext` leak + polling restart (`FFND-09`) | `FEV-07`, `FEV-12` |
| `FE-C31` | CAT-07 (2.5) | FE20 | Code splitting (`next/dynamic`) & Client-side data fetching waterfalls | Static scan (`next/dynamic`, `"use client"` pages) + source trace | แยกโหลด modal/QR/AI หนักๆ และลด client waterfall บนหน้าสำคัญ | `next/dynamic`: **0 จุด** ทั้งแอป (`QRCodeSVG`, `CustomerChatbot`, `EditMenuItemModal` รวมใน bundle หลัก); หน้าลูกค้าและแดชบอร์ดทุกหน้าเป็น `"use client"` ยิง 3–5 client fetch หลัง mount แทน RSC initial load (`FFND-14`) | **Fail** — ไม่มี dynamic splitting & มี client waterfalls (`FFND-14`) | `FEV-06`, `FEV-14` |
| `FE-C32` | CAT-07 (2.5) | FE20 | Polling cadence, tab-visibility pause & offline throttling ตามงบสเปก | Source inspection (`visible-polling.ts`, hooks) + `visible-polling.test.mjs` | หยุด polling เมื่อซ่อนแท็บ/ออฟไลน์, ปลุกเมื่อกลับมา, ไม่ยิงถี่กว่าสเปก (5s/8s/10s/15s) | ครบถ้วน: `startVisiblePolling` หยุดเมื่อ `hidden`/`offline`, รีเฟรชเมื่อ `online`/`visibilitychange`, แชร์ `pendingRead` กันซ้อน, ความถี่ตรงสเปกทุกจุด และผ่านเทสต์ | **Pass** — Polling cadence และ throttling ตรงสเปก | `FEV-03`, `FEV-12`, `FEV-15` |
| `FE-C33` | CAT-07 (2.5) | FE20 | Live Core Web Vitals (LCP, FCP, CLS, TTFB, TBT), local interaction latency, Lighthouse & memory profile | Live Lighthouse / Chrome DevTools trace | วัดค่าจริงและตรวจสอบ main-thread / memory | ไม่มี live server และไม่มี Lighthouse ในเครื่อง (และไม่พึ่ง `.next` เก่า) | **Blocked** — ขาด live server & Lighthouse/DevTools trace | `FEV-01`, `FEV-11`, `FEV-16` |
| `FE-C34` | CAT-08 (2.5) | FE21 | Static TypeScript check & ESLint zero-warning compliance | `tsc --noEmit --incremental false` & `npm run lint` | `exit 0`, 0 errors, 0 warnings | `TSC_EXIT=0`, `LINT_EXIT=0` (0 errors, 0 warnings) | **Pass** — TypeScript และ ESLint สะอาด 100% | `FEV-02` |
| `FE-C35` | CAT-08 (2.5) | FE21 | Code maintainability, dead UI modules, monolith size & transport consistency | Static ref scan + LOC inventory across 65 UI files | ไม่มี dead UI modules, หน้าไม่เป็น monolith เกินจัดการ, transport สม่ำเสมอ | พบ Client monoliths (`912L`, `648L`, `528L`, `520L`, `498L`), หน้าเมนูผสม `fetch` POST กับ Server Action PATCH/DELETE, มี dead UI (`tabs.tsx`, `TableCardsSkeleton`, `service-request-board.tsx`, `BillBoard` live mode, `OrderBoard` frontdesk mode), และ import `cn` 2 ทาง (`FFND-15`) | **Fail** — Monoliths, dead UI modules & mixed transport (`FFND-15`) | `FEV-06`, `FEV-14` |
| `FE-C36` | CAT-08 (2.5) | FE22 | React render purity & cross-component state ownership (`FrontdeskBoard`, `DashboardShell`) | Source inspection (`frontdesk-board.tsx`, `dashboard-shell.tsx`, `settings/page.tsx`) | ไม่เรียก `setState` ระหว่าง render และ state ชื่อ/โลโก้ร้านใน shell ซิงก์หลังบันทึกตั้งค่า | `frontdesk-board.tsx:57` เรียก `setSelected(fallback)` ระหว่าง render; `dashboard-shell.tsx:86-87` แคช `initialStore` ครั้งเดียวไม่ซิงก์เมื่อ `/dashboard/settings` บันทึกชื่อ/โลโก้ใหม่ (`FFND-16`) | **Fail** — Render-phase `setState` & stale shell state (`FFND-16`) | `FEV-08`, `FEV-12` |
| `FE-C37` | CAT-08 (2.5) | FE22, FE21 | Hydration safety (`useSyncExternalStore`) & Server/Client shell boundaries | Source inspection + `browser-preferences`, `theme-toggle`, `architecture-fixes` tests | ไม่มี hydration mismatch บน theme/mobile/cart/preferences และ RSC ส่ง props แทน client fetch ซ้ำ | ครบถ้วน: `ThemeToggle`, `useIsMobile`, `useCustomerCart`, `useStoredPreference`, `RefreshStatus` ใช้ `useSyncExternalStore` พร้อม server snapshot; `DashboardLayout` ส่ง `initialStore`/`initialUser`; `AbortController` cleanup ครบ | **Pass** — Hydration safety & RSC shell contract แข็งแรง | `FEV-03`, `FEV-12`, `FEV-13` |
| `FE-C38` | CAT-09 (2.5) | FE23 | ความสะอาดของ Design Token Architecture และ CSS ใน `app/globals.css` | Static scan `app/globals.css` vs UI usage | ระบบ token เดียวชัดเจน ไม่มี dead animations/legacy tokens กองค้าง | `globals.css` มี ~145 บรรทัดของ Legacy Stitch `@theme`/`.text-*`/aliases ซ้อนทับ shadcn + `.landing` + `.paper-soft` และมีคลาส animation ไม่ถูกใช้ถึง 12 คลาส (`.step-container`, `.skeleton-shimmer`, `.animate-floatSlow` ฯลฯ) (`FFND-17`) | **Fail** — Token ซ้ำซ้อน & dead CSS 12 คลาส (`FFND-17`) | `FEV-06`, `FEV-07`, `FEV-13` |
| `FE-C39` | CAT-09 (2.5) | FE06 | ความสม่ำเสมอของ Control ข้ามหน้า/ข้าม Modal (`Create` vs `Edit` menu modals) | Side-by-side comparison (`menu/page.tsx` vs `EditMenuItemModal.tsx`) | Modal ที่อยู่ในหน้าเดียวกันใช้ primitive, input, button, spacing, error style เดียวกัน | Create modal ใช้ shadcn `<Input>`/`<Button>`/`<Label>` ส่วน Edit modal (`EditMenuItemModal.tsx`) ใช้ `<input>`/`<button>`/`role="switch"` ดิบและคลาส Stitch แตกต่างกันชัดเจน (`FFND-18`) | **Fail** — Create vs Edit modal ใช้คนละระบบ UI (`FFND-18`) | `FEV-06`, `FEV-13` |
| `FE-C40` | CAT-10 (2.5) | FE17 | Motion choreography, GPU-composited animations & `prefers-reduced-motion` | Source inspection (`globals.css`, `theme-toggle.tsx`, `customer-chatbot.tsx`, `skeleton.tsx`) + `theme-toggle.test.mjs` | รองรับ `prefers-reduced-motion`, ไม่เล่นอนิเมชันตอนโหลดครั้งแรก, ใช้ `transform`/`opacity` | ครบถ้วน: `globals.css:358` ลด duration เป็น `0.01ms`, `theme-toggle` & chat ใช้ `no-preference` + `data-ready` mount guard, `Skeleton`/`Dialog` มี `motion-reduce:animate-none` และผ่านเทสต์ | **Pass** — กฎ motion และ reduced-motion สมบูรณ์ | `FEV-03`, `FEV-13` |
| `FE-C41` | CAT-10 (2.5) | FE17 | Live scroll, rapid route change, transition interruption & frame-rate profiling | Live browser performance trace | ไม่มี jank, layout thrashing หรือ animation ค้างเมื่อสลับหน้าเร็ว | ต้องวัด frame timing จริงในเบราว์เซอร์ | **Blocked** — ขาด live browser profiler | `FEV-16` |
| `FE-C42` | CAT-11 (1.25) | FE24 | SEO metadata รายเส้นทาง (`title`, `description`, canonical, OG, `robots.ts`, `sitemap.ts`, private noindex) | Static scan metadata exports + Next special files check | หน้าสาธารณะมี metadata/OG/canonical/robots/sitemap ครบ; หน้าส่วนตัว/ล็อกอิน/QR ตั้ง `noindex` และไม่รั่ว title ผิดหน้า | มี `metadata` แค่ `layout.tsx` และ `page.tsx`; อีก 20 routes (รวมหน้าสั่งอาหารลูกค้าและ `/owner/login`) สืบทอด `<title>ScanSip - แดชบอร์ดเจ้าของร้าน</title>`, ไม่มี `robots.ts`, `sitemap.ts`, `metadataBase`, `canonical`, `openGraph`, หรือ `noindex` (`FFND-11`) | **Fail** — Metadata รั่วข้ามหน้า & ขาด SEO/robots/sitemap (`FFND-11`) | `FEV-06`, `FEV-09` |
| `FE-C43` | CAT-11 (1.25) | FE24, FE25 | App Router Error Boundaries (`error.tsx`, `global-error.tsx`) & Custom 404 (`not-found.tsx`) | File convention check against Next.js 16 docs | มี error boundary ภาษาไทยพร้อมปุ่มลองใหม่ และหน้า 404 ภาษาไทย | ไม่มี `app/error.tsx`, `app/global-error.tsx`, และ `app/not-found.tsx` เลย (`FFND-06`) | **Fail** — ขาด error boundary และ custom 404 (`FFND-06`) | `FEV-09` |
| `FE-C44` | CAT-11 (1.25) | FE25 | Defensive frontend controls (safe HTML, image URL sanitize, CSP/headers, `noopener`, timeouts/abort, storage fallback) | Source inspection (`layout.tsx`, `next.config.ts`, `image-upload.ts`, `customer-chatbot.tsx`, `frontdesk-board.tsx`) + `security-hardening.test.mjs` | ไม่มี XSS sink ที่รับ user input, มี CSP/headers, ลิงก์นอกมี `noopener noreferrer`, มี abort/timeout/fallback | ผ่านเกณฑ์หลักทุกข้อ: `themeInitScript` เป็น static constant, `safeImagePreviewSrc` กัน URL แปลกปลอม, CSP + 4 security headers ครบ, `rel="noopener noreferrer"` ครบ, `CustomerChatbot` มี 55s abort & 504 non-JSON guard, storage fallback ครบ (มีข้อสังเกตเล็กเรื่อง `sidebar_state` cookie ที่ไม่ได้ใช้งานใน §8) | **Pass** — Defensive controls หลักครบและผ่านเทสต์ | `FEV-03`, `FEV-10`, `FEV-12` |
| `FE-C45` | CAT-11 (1.25) | FE24, FE25 | Live initial HTML vs hydrated DOM, HTTP status codes (200/307/404) & mocked network drop recovery | Live browser + network throttling/interception | HTML แรกสอดคล้อง DOM, status code ถูก, และกู้คืนได้เมื่อเน็ตหลุด | ต้องรัน live server + browser network interception | **Blocked** — ขาด live isolated server & browser | `FEV-16` |
| `FE-C46` | CAT-10 (excl.) | FE17 | WebGL / 3D rendering audit (draw calls, shaders, DPR, disposal) | Codebase grep (`webgl`, `three`, `canvas`) | N/A หากไม่มีฟีเจอร์ 3D/WebGL | `webgl` = 0, `three` = 0 ในโค้ด production (`canvas` พบเฉพาะคำว่า `offcanvas` ใน `sidebar.tsx`) | **N/A** — แอปไม่มี WebGL/3D | `FEV-06` |
| `FE-C47` | CAT-04 (excl.) | FE26 | Print preview & `@media print` stylesheets | Codebase & docs scan (`window.print`, `@media print`, คำว่า "พิมพ์") | N/A หากระบบไม่รองรับการพิมพ์ | ไม่มีฟีเจอร์พิมพ์ (`window.print` = 0, `@media print` = 0), รายงานส่งออกเป็น CSV, และ [app/page.tsx](file:///c:/project_scansip/app/page.tsx#L90) ระบุชัดไม่ให้พิมพ์ QR รายรอบติดโต๊ะถาวร | **N/A** — ระบบไม่ได้รองรับ print workflow | `FEV-06`, `FEV-07`, `FEV-11` |

---

## 6. การวิเคราะห์เชิงลึกครบทุกหัวข้อ (`FE01`–`FE26`)

### 6.1 Visual Hierarchy, Composition, Art Direction & Assets (`FE01`, `FE02`, `FE07`, `FE08`) — Ref: `FE-C01`..`FE-C05`
- **จุดแข็งที่ยืนยัน (`FE01`, `FE07`):** [app/page.tsx](file:///c:/project_scansip/app/page.tsx) ออกแบบแนว "เมนูกระดาษ" ได้มีเอกลักษณ์จริงจัง พ้นจากเทมเพลต AI ทั่วไป ใช้ฟอนต์มีเชิง `Noto Serif Thai` คู่ `Prompt`, พื้นหลังสีครีมกระดาษ (`#f4ecdf`) / กาแฟคั่ว (`#1a110a`), สีเน้นส้มอิฐสีเดียว (`--l-accent`), การ์ดเมนูเอียงเล็กน้อย (`rotate-[1.2deg]`), และใบออเดอร์บาร์ที่เล่าเรื่องเชื่อมโยงกับงานร้านจริง โดยไม่มีการอ้างฟีเจอร์เกินจริง (`FE-C01` Pass).
- **ข้อบกพร่องด้าน Composition (`FE02`):** ใน [components/operations-shell.tsx](file:///c:/project_scansip/components/operations-shell.tsx#L26-L69) ส่วน `<header>` แยกชื่อร้าน/ปุ่มออกจากระบบไว้แถวบน (`py-3` + `min-h-11` ≈ 68px) และยก `<nav className="w-full ...">` ลงมาอีกแถว (`min-h-11` + `pt-1` ≈ 49px) รวมสูง **~117px** เกินเป้าหมาย **~56px** ในสเปก `2026-11-22-operations-screens-design.md` กว่า 2 เท่า (`FFND-12`). เมื่อรวมแถบสถานะใน `FrontdeskBoard` (~56px) และ padding (32px) ทำให้พื้นที่แนวตั้งบน iPad `1024×768` เหลือจำกัดมาก หากมี banner error หรือเปิดแผงคำขอลูกค้า โต๊ะแถวที่ 4 จะล้นลงล่างทันที.
- **ข้อบกพร่องด้าน Assets & Iconography (`FE08`):**
  - พบ `<img>` ดิบพร้อม `eslint-disable @next/next/no-img-element` ถึง **9 ตำแหน่งใน 6 ไฟล์** ([EditMenuItemModal.tsx:227](file:///c:/project_scansip/app/dashboard/menu/EditMenuItemModal.tsx#L227), [menu/page.tsx:359,490](file:///c:/project_scansip/app/dashboard/menu/page.tsx#L359), [onboarding/page.tsx:412](file:///c:/project_scansip/app/owner/onboarding/page.tsx#L412), [table/[tableNumber]/page.tsx:372,552,811](file:///c:/project_scansip/app/r/[storeSlug]/table/[tableNumber]/page.tsx#L552), [customer-chatbot.tsx:118](file:///c:/project_scansip/components/customer-chatbot.tsx#L118), [dashboard-shell.tsx:148,208](file:///c:/project_scansip/components/dashboard-shell.tsx#L148)) โดย**ไม่มี** `width`/`height` attribute, **ไม่มี** `loading="lazy"` บนการ์ดเมนูใต้ fold, **ไม่มี** `srcset` และ **ไม่มี** `onError` fallback เมื่อ URL จาก Supabase โหลดไม่ได้; ขณะที่ [next.config.ts:29-36](file:///c:/project_scansip/next.config.ts#L29-L36) เปิด `images.remotePatterns` แค่ `lh3.googleusercontent.com` ไม่รวม `*.supabase.co` (`FFND-07`).
  - โฟลเดอร์ `public/` มีไฟล์ boilerplate เริ่มต้นของ Next.js ที่ไม่มีการอ้างอิงเลย 5 ไฟล์ (`file.svg`, `globe.svg`, `next.svg`, `vercel.svg`, `window.svg`) (`FEV-06`).
  - ใบอนุญาตฟอนต์ `OFL.txt` มีครบทั้ง `app/fonts/prompt/OFL.txt` และ `app/fonts/noto-serif-thai/OFL.txt` (ยืนยันสิทธิ์ชัดเจน ไม่ขาด attribution); อย่างไรก็ตาม กราฟ 7 วันใน [app/dashboard/page.tsx:369](file:///c:/project_scansip/app/dashboard/page.tsx#L369) ตั้ง `preserveAspectRatio="none"` บน `<svg viewBox="0 0 800 220">` ทำให้จุดวงกลม `<circle r="4">` และเส้นกราฟยืดบิดเบี้ยวตามความกว้างจอ (`FFND-21`).

### 6.2 Typography & Spacing (`FE03`, `FE05`) — Ref: `FE-C06`..`FE-C09`
- **Font Delivery & Weights (`FE03`):**

| ไฟล์ฟอนต์ใน `app/fonts/` | น้ำหนัก | ขนาด (KB) | จำนวนคลาส `font-*` ที่ใช้จริงในโค้ด | ข้อสังเกต |
| --- | --- | ---: | ---: | --- |
| `Prompt-Light.ttf` | 300 | 158.2 | **0** | ประกาศใน `app/layout.tsx:11` แต่ไม่ได้ใช้เลย |
| `Prompt-Regular.ttf` | 400 | 165.0 | default + 5 | ไฟล์ `.ttf` ดิบ (`preload: false`) |
| `Prompt-Medium.ttf` | 500 | 172.3 | 47 | ไฟล์ `.ttf` ดิบ |
| `Prompt-SemiBold.ttf` | 600 | 171.2 | 73 | ไฟล์ `.ttf` ดิบ |
| `Prompt-Bold.ttf` | 700 | 174.6 | 74 | ไฟล์ `.ttf` ดิบ |
| `Prompt-ExtraBold.ttf` | 800 | 172.0 | 5 | ใช้เฉพาะตัวเลข KPI 5 จุด |
| `Prompt-Black.ttf` | 900 | 172.3 | **0** | ประกาศใน `app/layout.tsx:17` แต่ไม่ได้ใช้เลย |
| `NotoSerifThai-Variable.ttf` | 100–900 | 285.3 | `.font-display` / `.paper-soft h1` | ไฟล์ `.ttf` ดิบ (default `preload: true`) |
| **รวมทั้งหมด** | **8 ไฟล์** | **1,470.9 KB (1.44 MB)** | — | `next/font/local` ไม่แปลง `.ttf` เป็น `.woff2` อัตโนมัติ (`FFND-08`) |

  - นอกจากนี้ `app/layout.tsx:39` ใส่คลาส `font-body-md` บน `<body>` และ `EditMenuItemModal.tsx` ใส่ `font-label-md`, `font-headline-md`, `font-body-md` ซึ่งไม่มีใน `@theme` และตรวจสอบใน compiled CSS (`FEV-11`) แล้วว่าไม่สร้าง CSS rule ใดๆ; ส่วน `.text-label-md`–`.text-headline-xl` ใน [app/globals.css:69-120](file:///c:/project_scansip/app/globals.css#L69-L120) ใช้หน่วย `px` คงที่แทน `rem`.
- **Spacing & Touch Targets (`FE05`):**
  - แอปตั้งใจเพิ่ม safety net `@media (pointer: coarse)` ใน [app/globals.css:550-564](file:///c:/project_scansip/app/globals.css#L550-L564) บังคับ `min-height: 44px; min-width: 44px` ให้ `[data-slot="button"]` และ `font-size: 16px` ให้ input/select/textarea (ป้องกัน iOS auto-zoom ได้ดี).
  - **ช่องโหว่ที่พบ:** ปุ่ม `<button>` ดิบที่ไม่ได้ผ่าน shadcn `<Button>` จะ**ไม่มี `data-slot="button"`** จึงหลุดออกจากกฎ 44px ทั้งหมด ได้แก่ ปุ่มลบรูปตัวอย่างใน [menu/page.tsx:491](file:///c:/project_scansip/app/dashboard/menu/page.tsx#L491) (`p-1` + `size-3` ≈ `20×20px`), ปุ่มลบรูป/อัปโหลด/บันทึก/ยกเลิกใน [EditMenuItemModal.tsx:232,262,398,406](file:///c:/project_scansip/app/dashboard/menu/EditMenuItemModal.tsx#L232) (`22px` และ `h-9` `36px`), และปุ่มออกจากระบบใน [dashboard-shell.tsx:232](file:///c:/project_scansip/components/dashboard-shell.tsx#L232) (ใช้ `<LogoutButton>` ไม่มี `variant` → เรนเดอร์ `<button>` ดิบ และย่อเป็น `size-8` `32×32px` เมื่อ sidebar หุบ). นอกจากนี้ปุ่ม `-`/`+` ในหน้าต่างรายละเอียดเมนูลูกค้า ([table/[tableNumber]/page.tsx:866,878](file:///c:/project_scansip/app/r/[storeSlug]/table/[tableNumber]/page.tsx#L866)) ใช้ `size-8` ต่างจากตะกร้าที่ใช้ `size-11` (`FFND-19`).

### 6.3 Color System & Accessibility — WCAG 2.2 AA (`FE04`, `FE16`) — Ref: `FE-C20`..`FE-C24`

#### ตารางผลคำนวณ WCAG 2.2 AA Contrast ที่ไม่ผ่านเกณฑ์ (16 รายการจาก 61 คู่สีจริง, `FEV-05`)

| พื้นที่ / คอมโพเนนต์ | Foreground / Background (ค่าจริงที่เรนเดอร์) | อัตราส่วนที่คำนวณได้ | เกณฑ์ WCAG 2.2 AA | สถานะ |
| --- | --- | ---: | ---: | --- |
| Kitchen ปุ่ม "เสร็จ" / "ทำเสร็จทั้งใบ" (`order-board.tsx:213,219`) | `#ffffff` บน `emerald-600` (`#009966`) | **3.67:1** | 4.5:1 (16px / 18px semibold) | **FAIL** |
| Frontdesk ปุ่ม "เสิร์ฟแล้ว" (`frontdesk-board.tsx:139`) | `#ffffff` บน `orange-600` (`#f54900`) | **3.59:1** | 4.5:1 (14px) | **FAIL** |
| Frontdesk ปุ่ม & ป้าย 🔔 คำขอลูกค้า (`frontdesk-board.tsx:98,196`) | `#ffffff` บน `amber-600` (`#e17100`) | **3.19:1** | 4.5:1 (12px–14px) | **FAIL** |
| Kitchen Light mode หมายเหตุ & "กำลังทำ" (`order-board.tsx:208,209`) | `amber-600` (`#e17100`) บน `#ffffff` | **3.19:1** | 4.5:1 (14px–16px) | **FAIL** |
| Light `:root` Error alert & `<Button variant="destructive">` (`button.tsx:18`) | `--destructive` (`#e7000b`) บน `destructive/10` (`#fde5e7`) | **3.99:1** | 4.5:1 | **FAIL** |
| `.landing` Light Error alert (`owner/login:74`, `onboarding:261`) | `--destructive` (`#e7000b`) บน `destructive/10` บน `#fffaf2` (`#fde1db`) | **3.85:1** | 4.5:1 | **FAIL** |
| Light `:root` `muted-foreground` บน `muted` (`/frontdesk`, `/kitchen`) | `#737373` บน `#f5f5f5` | **4.34:1** | 4.5:1 | **FAIL** |
| Dashboard % เติบโต (`dashboard/page.tsx:284`) | `emerald-600` (`#009966`) บน `.paper-soft` card (`#fffcf7`) | **3.58:1** | 4.5:1 (12px) | **FAIL** |
| Onboarding badge "ใช้ได้" (`onboarding/page.tsx:310`) | `emerald-600` (`#009966`) บน `emerald-50` (`#ecfdf5`) | **3.48:1** | 4.5:1 (11px) | **FAIL** |
| Settings "ว่าง" (`settings/page.tsx:421`) | `emerald-600` (`#009966`) บน `muted/40` (`#f9f3eb`) | **3.33:1** | 4.5:1 (11px) | **FAIL** |
| EditMenuItemModal success banner (`EditMenuItemModal.tsx:198`) | `#10b981` บน `status-success/15` (`#dbf2e5`) | **2.16:1** | 4.5:1 (14px) | **FAIL** |
| BillBoard live unpaid amount (`bill-board.tsx:114`) | `amber-600` (`#e17100`) บน `muted/30` (`#fcfcfc`) | **3.11:1** | 4.5:1 (18px bold < 18.67px) | **FAIL** |
| Customer blocked icon (`table/[n]/page.tsx:329`) | `amber-600` (`#e17100`) บน `amber-500/10` บน `#fffaf2` (`#fff0da`) | **2.85:1** | 3.0:1 (Non-text UI) | **FAIL** |
| Menu "ไม่มีคำอธิบายเพิ่มเติม" (`menu/page.tsx:403`) | `muted-fg/50` (`#b5a99e`) บน `#fffcf7` | **2.25:1** | 4.5:1 (12px) | **FAIL** |
| Customer menu placeholder icon (`table/[n]/page.tsx:558`) | `muted-fg/40` (`#b3a494`) บน `#eee3d2` | **1.91:1** | 3.0:1 (Non-text UI) | **FAIL** |
| Dashboard `emerald-600` บนพื้นขาว (`#ffffff`) | `#009966` บน `#ffffff` | **3.67:1** | 4.5:1 | **FAIL** |

*(หมายเหตุเชิงบวก: พื้นสีหลักของ `.landing` ทั้งสว่าง/มืด `4.65:1`–`15.13:1`, `.paper-soft` ทั้งสว่าง/มืด `5.59:1`–`14.77:1`, และป้ายสถานะการ์ดโต๊ะ `sky-700`/`orange-700`/`emerald-700`/`emerald-800` และ Dark `*-300`/`*-200` `4.93:1`–`12.36:1` ผ่าน AA ทั้งหมด และทุกสถานะมีข้อความ/ไอคอนร่วมกับสี ไม่พึ่งสีอย่างเดียว)*

#### ผลตรวจ SSR Landmarks, Headings, Forms & Keyboard (`FE16`, `FEV-04`, `FEV-07`)
- **Landmarks & Headings (`FFND-01`):**
  - `DashboardShell` ([components/dashboard-shell.tsx:243-256](file:///c:/project_scansip/components/dashboard-shell.tsx#L243-L256)) ห่อเนื้อหาด้วย `<SidebarInset>` (ซึ่งเรนเดอร์ `<main>` ใน [sidebar.tsx:307](file:///c:/project_scansip/components/ui/sidebar.tsx#L307)) แล้วใส่ `<header><h1>{pageTitle}</h1></header>` และ `<main>{children}</main>` ซ้อนด้านใน → SSR ยืนยัน `<main>:2 nestedMain:true` และ `<h1>:2` บน 6 หน้าแดชบอร์ด!
  - [app/page.tsx:284-387](file:///c:/project_scansip/app/page.tsx#L284-L387) ปิด `</main>` ที่บรรทัด `307` ทำให้ `<section id="preview">`, `#features`, `#how-it-works`, `#faq`, และ CTA ท้ายหน้า (รวม 5 sections) หลุดอยู่นอก `<main>`.
  - [app/access-denied/page.tsx](file:///c:/project_scansip/app/access-denied/page.tsx) ไม่มี `<main>` และไม่มี `<h1>` (`CardTitle` คือ `<div>`); [app/owner/onboarding/page.tsx](file:///c:/project_scansip/app/owner/onboarding/page.tsx) ไม่มี `<main>`; `/frontdesk` ไม่มี `<h1>` (เริ่มที่ `<h2>โต๊ะ XX</h2>`); หน้าลูกค้าข้ามจาก `<h1>` ไป `<h3>` (การ์ดเมนู) และ `<h4>` (ตะกร้า); ทั้งแอปไม่มี skip-to-content link.
- **Labels, Dialogs, Live Regions (`FFND-04`):**
  - `/owner/onboarding` ([page.tsx:270-386](file:///c:/project_scansip/app/owner/onboarding/page.tsx#L270-L386)): `<Label>` ทั้ง 5 ช่องไม่มี `htmlFor` และ `<Input>`/`<input>` ไม่มี `id`/`aria-label`; alert ที่บรรทัด `260` และ `483` ไม่มี `role="alert"`; ปุ่มลบโลโก้บรรทัด `438` มีแค่ `title` ไม่มี `aria-label`.
  - หน้าสั่งอาหารลูกค้า ([page.tsx:441,804-825](file:///c:/project_scansip/app/r/[storeSlug]/table/[tableNumber]/page.tsx#L804-L825)): ช่องค้นหาไม่มี `<label>`/`aria-label`; Item Detail `<DialogContent>` ใช้ `<h3>` แทน `<DialogTitle>` และไม่มี `<DialogDescription>`.
  - `/dashboard/menu` ([page.tsx:265,491](file:///c:/project_scansip/app/dashboard/menu/page.tsx#L491)): ช่องค้นหาไม่มี label และปุ่ม `<button>` กากบาทลบรูปตัวอย่างไม่มีทั้ง `aria-label` และ `title`; `EditMenuItemModal.tsx:232` มีแค่ `title`.
  - `/dashboard/settings` ([page.tsx:266,274,347,429](file:///c:/project_scansip/app/dashboard/settings/page.tsx#L266-L280)): Success/Error/Logo/Slug banners ไม่มี `role="status"` หรือ `role="alert"`.
  - `/dashboard` ([page.tsx:369-385](file:///c:/project_scansip/app/dashboard/page.tsx#L369-L385)): กราฟ `<svg>` 7 วันไม่มี `role="img"`, `<title>`, หรือ `aria-label`.
- **Keyboard & Focus Visible (`FFND-03`):**
  - [app/r/[storeSlug]/table/[tableNumber]/page.tsx:533-539](file:///c:/project_scansip/app/r/[storeSlug]/table/[tableNumber]/page.tsx#L533-L539): `<Card onClick={...}>` เป็น `<div>` ที่ไม่มี keyboard trigger (ผู้ใช้คีย์บอร์ดยังกดปุ่ม `+` เพิ่มลงตะกร้าได้ แต่เปิดดูคำอธิบายเต็ม/ใส่โน้ตก่อนเพิ่มจาก Item Detail modal ไม่ได้).
  - [app/dashboard/settings/page.tsx:405-416](file:///c:/project_scansip/app/dashboard/settings/page.tsx#L405-L416): `<input id="store-slug" className="... outline-none ...">` อยู่ใน `<div>` ที่ไม่มี `focus-within:ring` ต่างจาก `onboarding/page.tsx:321` → โฟกัสด้วย Tab แล้วมองไม่เห็นเส้นโฟกัสเลย (ผิด WCAG 2.4.7).
  - [EditMenuItemModal.tsx:383](file:///c:/project_scansip/app/dashboard/menu/EditMenuItemModal.tsx#L383): ปุ่ม `role="switch"` ใส่ `focus:outline-none` โดยไม่มีคลาส `focus-visible:ring` ทดแทน.

### 6.4 UX, Navigation, Interaction, Microcopy & Conversion (`FE09`–`FE11`, `FE13`, `FE14`) — Ref: `FE-C10`..`FE-C14`
- **IA & Navigation (`FE09`, `FE10` — `FE-C10`, `FE-C11` Pass):** เส้นทางหลักชัดเจนตาม 3 บทบาท (`owner`, `cashier`, `kitchen`), มี `aria-current="page"`, ลิงก์เก่าทุกเส้น (`/r/[slug]`, `/table/[n]`, `/owner/dashboard`, `/onboarding`, `/owner/tables`) พาไปปลายทางปลอดภัยโดยไม่เกิด dead end, และความต่อเนื่องกลางโฟลว์ (ตะกร้าใน `localStorage` พร้อม `requestId`, ปักหมุดโต๊ะที่เลือกใน `FrontdeskBoard`, confirm ก่อนออกจากระบบ) ทำงานได้ครบตามเทสต์ (`FEV-03`).
- **Interaction Design (`FE11` — `FE-C12` Fail):**
  - แผงบิลบนมือถือของ `FrontdeskBoard` ([frontdesk-board.tsx:224-228](file:///c:/project_scansip/components/frontdesk-board.tsx#L224-L228)) ใช้ `<aside className="fixed inset-0 z-40 flex">` แทน `Sheet`/`Dialog` จึงไม่มี `role="dialog"`, `aria-modal="true"`, การปิดด้วยปุ่ม `Escape`, focus trap, หรือการคืนโฟกัสกลับไปยังปุ่มโต๊ะเมื่อปิด (`FFND-10`).
  - เมนูเลือกเสียงใน `OrderBoard` ([order-board.tsx:174-182](file:///c:/project_scansip/components/order-board.tsx#L174-L182)) เป็น `<div>` absolute ไม่มี listener ปิดเมื่อกด `Escape` หรือคลิกนอกกรอบ (`FFND-10`).
- **Content & Microcopy (`FE13` — `FE-C13` Fail):** ข้อความภาษาไทยโดยรวมเข้าใจง่าย สุภาพ ตรงประเด็น และอธิบายวิธีแก้ต่อเมื่อเกิดข้อผิดพลาด แต่พบข้อความ SR ภาษาอังกฤษค้างใน [components/ui/sheet.tsx:75](file:///c:/project_scansip/components/ui/sheet.tsx#L75) (`"Close"`) และ [components/ui/sidebar.tsx:199,200,275,287,290](file:///c:/project_scansip/components/ui/sidebar.tsx#L199-L200) (`"Sidebar"`, `"Displays the mobile sidebar."`, `"Toggle Sidebar"`), `alt` ภาษาอังกฤษ 4 จุด (`"Preview"`, `"Menu item preview"`, `"Logo Preview"`, `"Store Logo"`), และความขัดแย้งในข้อมูลเดโมบนหน้าแรก [app/page.tsx:27 vs 33](file:///c:/project_scansip/app/page.tsx#L27-L33) (`"ชาไทยเย็น"` ราคา `65` ใน `MENU_TODAY` แต่เป็น `60` ใน `CART`) (`FFND-20`).
- **Conversion & CTA (`FE14` — `FE-C14` Pass):** ลำดับ CTA โปร่งใส ปราศจาก dark patterns, เปิดเผยข้อจำกัด PromptPay/AI อย่างซื่อสัตย์บนหน้าแรก, และขั้นตอนสุดท้ายก่อนส่งออเดอร์/รับเงิน/ปิดโต๊ะมีสรุปยอดและปุ่มยืนยันชัดเจน.

### 6.5 Responsive Design, Browser Compatibility & Visual Regression (`FE15`, `FE18`, `FE26`) — Ref: `FE-C15`..`FE-C19`, `FE-C47`
- **Responsive Breakpoint Collision (`FE15` — `FE-C15` Fail):**
  - บน `/dashboard/tables` และ `/owner/tables`, `FrontdeskBoard` ถูกเรนเดอร์ใน `DashboardShell` ซึ่งเปิด Sidebar กว้าง `16rem` (`256px`) เป็นค่าเริ่มต้นที่ `md` (`>=768px`).
  - ที่ความกว้างหน้าจอ **`1024px`** (iPad แนวนอน): พื้นที่ `SidebarInset` เหลือเพียง **`768px`** แต่คลาส `lg:flex-row`, `lg:w-[360px]`, และ `lg:grid-cols-4` ใน [components/frontdesk-board.tsx:188-226](file:///c:/project_scansip/components/frontdesk-board.tsx#L188-L226) ยังคงทำงานเพราะ Tailwind `lg:` อิง viewport (`1024px`) ไม่ใช่ container width!
  - ผลคำนวณความกว้างจริง: `768px - 360px (aside) - 32px (p-4) - 12px (gap-3) = 364px` สำหรับกริด 4 คอลัมน์ (`gap-2.5` × 3 = `30px`) → เหลือเพียง **`83.5px` ต่อการ์ดโต๊ะ**! ทำให้ข้อความ `"เปิดแล้ว ยังไม่สั่ง"`, `"เปิด 14:02 ฿1,250.00"` และป้าย 🔔 แออัด/ตัดบรรทัดหลายชั้นและดันความสูงทะลุกรอบ.
  - ยิ่งไปกว่านั้น `<section aria-label="ผังโต๊ะ">` (`frontdesk-board.tsx:189`) **ไม่มี `overflow-y-auto`** ภายใน container ความสูงคงที่ `lg:h-[calc(100dvh-var(--shell-header,8.25rem))]` ทำให้เมื่อการ์ดสูงเกินหรือเปิดกล่องคำขอลูกค้า เนื้อหาผังโต๊ะจะล้นทับขอบล่าง (`FFND-05`).
- **Browser Compatibility (`FE18` — `FE-C17` Pass, `FE-C18` Blocked):** โค้ดมี fallback ครบสำหรับ `AudioContext || webkitAudioContext`, `navigator.clipboard` error catch, `localStorage` blocked memory fallback, สี `<select>/<option>` ในโหมดมืด (`globals.css:518-532`), และ `safe-area-inset-bottom`. หมายเหตุ: `:has()` และ `oklch()` ต้องการเบราว์เซอร์สมัยใหม่ (Chrome 111+, Safari 15.4+, Firefox 121+) ซึ่งสอดคล้องกับเป้าหมาย iPad/Mobile รุ่นปัจจุบัน แต่ยังไม่ได้ทดสอบจริงบน Firefox/WebKit (`FE-C18` Blocked).
- **Visual Regression & Print (`FE26` — `FE-C19` Blocked, `FE-C47` N/A):** ไม่มี approved visual baseline ใน repo จึงถือเป็น unknown regression evidence (`FE-C19` Blocked); ส่วน Print (`FE-C47`) เป็น `N/A` เนื่องจากไม่มีฟีเจอร์พิมพ์ในแอปและเอกสารหน้าแรกห้ามพิมพ์ QR รายรอบติดถาวร.

### 6.6 UI States & Functional Correctness (`FE12`, `FE19`) — Ref: `FE-C25`..`FE-C29`
- **จุดแข็งที่ยืนยัน (`FE-C25`, `FE-C26`, `FE-C28` Pass):**
  - `npm test` ผ่านครบ **465/465 tests** (`FEV-03`).
  - Skeletons (`components/loading-skeletons.tsx` + `app/workspace/loading.tsx`) มี `role="status"` + `sr-only` + `aria-hidden="true"` และไม่มีปุ่มปลอมที่กดได้.
  - การป้องกันความเสียหายทำงานครบ: `useConfirmation` ล็อกไม่ให้เปิดซ้อนและโฟกัสปุ่ม "ยกเลิก" ก่อน (`initialFocus={cancelRef}`), ตะกร้าลูกค้ามี `requestId` คงอยู่เมื่อเน็ตหลุดและปล่อยเมื่อ 400/403/404, และ `useBills` ล็อกปุ่มรับเงินด้วย `bills.stale` + `paymentValid`.
- **ข้อบกพร่องที่ยืนยัน (`FE-C27` Fail — `FFND-13`):**
  - [app/owner/onboarding/page.tsx:147-166](file:///c:/project_scansip/app/owner/onboarding/page.tsx#L147-L166): `useEffect` เรียก `checkSlugAvailability(slug)` **ไม่มี `cancelled` flag** เมื่อผู้ใช้พิมพ์เร็ว คำตอบเก่าที่ช้ากว่าสามารถทับสถานะของ slug ล่าสุดได้ และ `handleSubmit` (`:180`) + ปุ่ม Submit (`:492`) **ไม่บล็อกการกดส่งระหว่าง `slugStatus === "checking"`** (ต่างจาก `settings/page.tsx:102-116,174` ที่แก้ไว้แล้ว).
  - [app/dashboard/settings/page.tsx:211](file:///c:/project_scansip/app/dashboard/settings/page.tsx#L211): `setTimeout(() => setSaved(false), 3500)` ไม่เก็บ timer ref เพื่อ `clearTimeout` เมื่อกดบันทึกซ้ำหรือ unmount.

### 6.7 Performance (`FE20`) — Ref: `FE-C30`..`FE-C33`
- **จุดแข็งที่ยืนยัน (`FE-C32` Pass):** `startVisiblePolling` ([lib/visible-polling.ts](file:///c:/project_scansip/lib/visible-polling.ts)) หยุดยิง request เมื่อแท็บถูกซ่อนหรือออฟไลน์ รีเฟรชทันทีเมื่อกลับมาออนไลน์/เปิดแท็บ แชร์ `pendingRead` กันคำขอซ้อนทับ และรักษางบความถี่ตามสเปก (5s / 8s / 10s / 15s).
- **ข้อบกพร่องที่ยืนยัน (`FE-C30`, `FE-C31` Fail):**
  1. **Web Audio `AudioContext` Leak & Polling Restart (`FFND-09`):** ทั้ง [components/order-board.tsx:32](file:///c:/project_scansip/components/order-board.tsx#L32) และ [hooks/use-service-requests.ts:13](file:///c:/project_scansip/hooks/use-service-requests.ts#L13) เรียก `new AudioCtx()` ทุกครั้งที่มีเสียงแจ้งเตือนหรือลองกดฟังเสียง โดยไม่ปิด (`ctx.close()`) และไม่นำกลับมาใช้ซ้ำ (reuse singleton `AudioContext`) เสี่ยงชนขีดจำกัด hardware audio context ของเบราว์เซอร์ (~6 ตัว) ระหว่างเปิดจอค้างทั้งวัน; นอกจากนี้ทั้งคู่ใส่ `soundEnabled`/`selectedSound` ไว้ใน dependency array ของ `load` (`order-board.tsx:130`, `use-service-requests.ts:82`) ทำให้การกดเปิด/ปิดหรือเปลี่ยนเสียงรื้อ `useEffect` และยิง API refetch ซ้ำโดยไม่จำเป็น.
  2. **Zero Dynamic Code Splitting & Client Data Waterfalls (`FFND-14`):** ไม่มี `next/dynamic` แม้แต่จุดเดียว (`QRCodeSVG`, `CustomerChatbot`, `EditMenuItemModal` ถูก bundle รวมตลอด); หน้าลูกค้า (`/r/[storeSlug]/table/[tableNumber]`) และหน้าแดชบอร์ด 5 หน้า (`/dashboard`, `menu`, `settings`, `staff`, `reports`) เป็น `"use client"` เต็มหน้า ทำให้ต้องรอ JS hydrate ก่อนแล้วค่อยยิง 3–5 HTTP fetch (waterfall) ต่างจาก `DashboardLayout` ที่โหลด `initialStore`/`initialUser` จาก Server Component แล้ว.
  - *(หมายเหตุ: ปัญหาขนาดฟอนต์ 1.44MB `.ttf` และ raw `<img>` ถูกนับคะแนนแล้วใน `FE-C06`/`FE-C04` จึงไม่หักคะแนนซ้ำในหมวด Performance ตาม SCORING RULES v3).*

### 6.8 Code Quality & Component Architecture (`FE21`, `FE22`) — Ref: `FE-C34`..`FE-C37`
- **จุดแข็ง (`FE-C34`, `FE-C37` Pass):** `tsc --noEmit --incremental false` (`exit 0`) และ `eslint --max-warnings=0` (`exit 0`, 0 warnings); Hydration safety ด้วย `useSyncExternalStore` และ RSC auth/shell props ใน `DashboardLayout` / `OperationsShell` / `WorkspacePage` ออกแบบได้เรียบร้อย.
- **ข้อบกพร่องด้าน Code Quality (`FE-C35` Fail — `FFND-15`):**
  - **Client Monoliths:** `app/r/[storeSlug]/table/[tableNumber]/page.tsx` (`912 LOC`), `app/dashboard/menu/page.tsx` (`648 LOC`) + `EditMenuItemModal.tsx` (`424 LOC`), `app/dashboard/settings/page.tsx` (`528 LOC`), `app/owner/onboarding/page.tsx` (`520 LOC`), `app/dashboard/page.tsx` (`498 LOC`).
  - **Dead UI Code:** [components/ui/tabs.tsx](file:///c:/project_scansip/components/ui/tabs.tsx) (`0` refs ทั้ง prod และ test), `TableCardsSkeleton` (`0` prod refs), [components/service-request-board.tsx](file:///c:/project_scansip/components/service-request-board.tsx) + `ServiceRequestsSkeleton`, `BillBoard` `"live"` mode, และ `OrderBoard` `"frontdesk"` mode (ไม่มี route ใดในแอปเรียกโหมดเก่านี้แล้ว).
  - **Transport & Import Inconsistency:** หน้าจัดการเมนูใช้ `fetch("/api/menu", POST)` ตอนสร้าง แต่ใช้ Server Actions (`updateMenuItem`, `deleteMenuItem`) ตอนแก้ไข/ลบ; และไฟล์ `components/ui/*` import `{ cn } from "cn"` ขณะที่ฟีเจอร์อื่น import `{ cn } from "@/lib/utils"`.
- **ข้อบกพร่องด้าน Component Architecture (`FE-C36` Fail — `FFND-16`):**
  - [components/frontdesk-board.tsx:57](file:///c:/project_scansip/components/frontdesk-board.tsx#L57) เรียก `setSelected(fallback)` ตรงๆ ในจังหวะ render body แทนการคำนวณ effective selection หรือซิงก์ใน effect.
  - [components/dashboard-shell.tsx:86-87](file:///c:/project_scansip/components/dashboard-shell.tsx#L86-L87) เก็บ `initialStore.name` / `logoUrl` ใน `useState` ครั้งเดียว เมื่อเจ้าของร้านแก้ชื่อร้านหรือโลโก้ใน `/dashboard/settings` แล้วกดบันทึก Header/Sidebar ยังแสดงชื่อและโลโก้เดิมจนกว่าจะ hard refresh.

### 6.9 Design System & Visual Consistency (`FE06`, `FE23`) — Ref: `FE-C38`..`FE-C39`
- **Token & CSS Bloat (`FE23` — `FE-C38` Fail, `FFND-17`):** [app/globals.css](file:///c:/project_scansip/app/globals.css) มีระบบสี/ตัวแปรซ้อนกันถึง 4 ชั้น: Legacy Stitch `@theme` (`lines 6–66`, ~55 tokens), `.text-*` Stitch (`lines 69–120`), shadcn `:root`/`.dark` + Stitch alias overrides (`lines 368–503`), `.landing`/`.dark .landing`, และ `:root:has(.paper-soft)`. การสแกนทั้งโปรเจกต์ (`FEV-06`, `FEV-07`) ยืนยันว่า ~145 บรรทัดของ Stitch tokens ถูกใช้เฉพาะในไฟล์เดียวคือ `EditMenuItemModal.tsx` และมีคลาส animation ที่ไม่มีใครเรียกใช้เลย **12 คลาส** (`.step-container`, `.hidden-step`, `.active-step`, `.skeleton-shimmer`, `.animate-scaleUp`, `.animate-pulseGlow`, `.animate-floatSlow`, `.animate-floatSlowReverse`, `.animate-gentleBob`, `.animation-delay-150`, `.animation-delay-300` และ `.text-body-sm`/`.text-body-lg`/`.text-headline-lg*`/`.text-headline-xl`).
- **Cross-Modal Divergence (`FE06` — `FE-C39` Fail, `FFND-18`):** ในหน้า `/dashboard/menu` เดียวกัน Modal เพิ่มเมนู ([menu/page.tsx:461-620](file:///c:/project_scansip/app/dashboard/menu/page.tsx#L461-L620)) ใช้ shadcn `<CardHeader>`, `<Input>`, `<Label>`, `<Button>`, `border-border`, `text-destructive` ส่วน Modal แก้ไขเมนู ([EditMenuItemModal.tsx:162-419](file:///c:/project_scansip/app/dashboard/menu/EditMenuItemModal.tsx#L162-L419)) ใช้ raw `<input>`, `<button>`, custom `role="switch"`, คลาส Stitch `p-stack-md`, `border-border-subtle`, `bg-surface-bright`, `text-status-success` ทำให้หน้าตา ขนาด และสไตล์ error/focus ของสองหน้าต่างที่อยู่ติดกันขัดแย้งกันชัดเจน.

### 6.10 Motion (`FE17`) — Ref: `FE-C40`, `FE-C41`, `FE-C46`
- **จุดแข็งที่ยืนยัน (`FE-C40` Pass):** กฎ `@media (prefers-reduced-motion: reduce)` ใน [app/globals.css:358-365](file:///c:/project_scansip/app/globals.css#L358-L365) ปิด animation/transition ทั่วแอป, `ThemeToggle` ใช้ `data-ready` เพื่อไม่ให้หมุนตอนโหลดครั้งแรกและทดสอบแล้วใน `tests/theme-toggle.test.mjs`, `CustomerChatbot` จำกัด animation เฉพาะ `prefers-reduced-motion: no-preference` และใช้ `transform`/`opacity` (GPU-composited), ส่วน `Skeleton` และ spinner มี `motion-reduce:animate-none`. WebGL/3D ไม่มีในแอป (`FE-C46` N/A); การจับเฟรมเรตจริงขณะเลื่อน/สลับหน้ายัง `Blocked` (`FE-C41`).

### 6.11 SEO, Semantics & Defensive Reliability (`FE24`, `FE25`) — Ref: `FE-C42`..`FE-C45`
- **SEO & Metadata (`FE24` — `FE-C42` Fail, `FFND-11`):**
  - มี `export const metadata` แค่ 2 ไฟล์คือ [app/layout.tsx:24-27](file:///c:/project_scansip/app/layout.tsx#L24-L27) (`title: "ScanSip - แดชบอร์ดเจ้าของร้าน"`) และ [app/page.tsx:16-20](file:///c:/project_scansip/app/page.tsx#L16-L20).
  - ผลกระทบ: หน้าสั่งอาหารลูกค้า `/r/[storeSlug]/table/[tableNumber]`, `/owner/login`, `/access-denied`, `/workspace`, `/frontdesk`, `/kitchen`, และ `/dashboard/*` ทั้งหมดแสดง `<title>ScanSip - แดชบอร์ดเจ้าของร้าน</title>` บนแท็บเบราว์เซอร์!
  - ขาด `app/robots.ts` (หรือ `public/robots.txt`), `app/sitemap.ts`, `metadataBase`, `alternates.canonical`, `openGraph`, `twitter`, และไม่ได้กำหนด `robots: { index: false, follow: false }` ให้หน้า private/login/QR session.
- **Error Boundaries & 404 (`FE24`, `FE25` — `FE-C43` Fail, `FFND-06`):** ขาด `app/error.tsx`, `app/global-error.tsx`, และ `app/not-found.tsx` ทำให้เกิด unbranded English Next.js error/404 page เมื่อเกิด error นอก `try/catch` หรือเข้า URL ผิด (`FEV-09`).
- **Defensive Engineering (`FE25` — `FE-C44` Pass):** การป้องกันฝั่ง client แข็งแรงมาก: `dangerouslySetInnerHTML` มีจุดเดียวคือ static `themeInitScript` (`lib/theme.ts`), preview URL ผ่าน `safeImagePreviewSrc`, Security headers 5 ตัวครบใน `next.config.ts`, ลิงก์ `target="_blank"` ทุกจุดมี `rel="noopener noreferrer"`, `CustomerChatbot` มี 55s `AbortController` + รองรับ 504 HTML/plain-text response, และ `useStoredPreference`/`useCustomerCart` ไม่พังเมื่อ `localStorage` ถูกบล็อก. *(ข้อสังเกตเล็ก: `components/ui/sidebar.tsx:86` เขียน `document.cookie` `sidebar_state` โดยไม่มี `SameSite=Lax` และไม่เคยอ่านค่ากลับ — บันทึกไว้ใน §8 เป็น optional hardening).*

---

## 7. ข้อบกพร่องที่ยืนยันแล้วแยกตาม Root Cause (`FFND-01` – `FFND-21`)

> เรียงตามระดับความรุนแรง (`P0 = 0`, `P1 = 6`, `P2 = 13`, `P3 = 2`) แต่ละ Finding ID แยกขาดจาก Case ID (`FE-C*`) และ Evidence ID (`FEV-*`)

### ระดับ P1 — Major Impact (6 รายการ)

#### `FFND-01` (`P1`) — โครงสร้าง HTML Landmarks (`<main>` ซ้อนกัน/หลุดนอก `<main>`) และลำดับ Heading (`<h1>` ซ้ำ/หาย/ข้ามระดับ)
- **Affected Journey:** ทุกหน้า `/dashboard/*`, หน้าแรก `/`, `/frontdesk`, `/access-denied`, `/owner/onboarding`, และหน้าสั่งอาหารลูกค้า `/r/[storeSlug]/table/[tableNumber]`
- **Business Impact:** ผู้ใช้โปรแกรมอ่านหน้าจอและผู้ใช้คีย์บอร์ดสับสนโครงสร้างเอกสาร (nested `<main>` ผิด HTML5/WCAG 1.3.1), หน้าแรก `/` วางเนื้อหาสำคัญ 5 section ไว้นอก `<main>`, และหน้า `/frontdesk` กับ `/access-denied` ไม่มีหัวข้อหลัก `<h1>`
- **Evidence:** `FEV-04`, `FEV-06` — [components/dashboard-shell.tsx:243-256](file:///c:/project_scansip/components/dashboard-shell.tsx#L243-L256) + [components/ui/sidebar.tsx:307](file:///c:/project_scansip/components/ui/sidebar.tsx#L307); [app/page.tsx:284-387](file:///c:/project_scansip/app/page.tsx#L284-L387); [app/access-denied/page.tsx:10-26](file:///c:/project_scansip/app/access-denied/page.tsx#L10-L26); [components/frontdesk-board.tsx:148](file:///c:/project_scansip/components/frontdesk-board.tsx#L148); [app/owner/onboarding/page.tsx:220](file:///c:/project_scansip/app/owner/onboarding/page.tsx#L220); [app/r/[storeSlug]/table/[tableNumber]/page.tsx:565](file:///c:/project_scansip/app/r/[storeSlug]/table/[tableNumber]/page.tsx#L565)
- **Safe Reproduction:** รัน `renderToStaticMarkup` บน `DashboardShell`, `HomePage`, `AccessDeniedPage`, `OperationsShell+FrontdeskBoard` (`FEV-04`) จะพบ `nestedMain:true`, `h1(2)`, `sectionsOutsideMain:5`, และ `h1(0)` ทันที
- **Confidence:** High (ยืนยันตรงจาก SSR HTML)
- **Smallest Proposed Correction:** (1) ใน `DashboardShell` เปลี่ยน `<main>` ชั้นในเป็น `<div>` และเปลี่ยน `<h1` ใน top bar เป็น `<p>` (ยกเว้นหน้า `/dashboard/tables` ให้เพิ่ม `<h1 className="sr-only">ผังโต๊ะอาหาร</h1>` ใน `FrontdeskBoard` เพื่อครอบคลุมทั้ง `/frontdesk` และ `/dashboard/tables`); (2) ใน `app/page.tsx` ย้าย `</main>` ไปไว้ก่อน `<footer>`; (3) ห่อเนื้อหาใน `access-denied` และ `onboarding` ด้วย `<main>` และใช้ `<h1>` ใน `access-denied`; (4) เพิ่ม skip link (`ข้ามไปยังเนื้อหาหลัก`) และปรับหัวข้อรายการเมนูลูกค้าให้เรียง `h1 → h2 → h3`
- **Measurable Retest:** รันสคริปต์ SSR assert ทุก route: `<main> === 1`, `nestedMain === false`, `sectionsOutsideMain === 0`, `<h1> === 1`, และไม่มีการข้ามระดับ heading (`h1→h3`)

#### `FFND-02` (`P1`) — คู่สี 16 รายการไม่ผ่าน WCAG 2.2 AA Contrast โดยเฉพาะปุ่มปฏิบัติการหลักในครัวและหน้าร้าน
- **Affected Journey:** `/kitchen`, `/frontdesk`, `/dashboard`, `/dashboard/menu`, `/dashboard/settings`, `/owner/login`, `/owner/onboarding`, `/r/[storeSlug]/table/[tableNumber]`
- **Business Impact:** พนักงานครัวมองจอจากระยะไกลและแคชเชียร์ทำงานกลางแสงจ้าอ่านข้อความบนปุ่มสีเขียว/ส้ม/เหลืองอำพัน (`3.19:1`–`3.67:1`) และข้อความเตือน error โหมดสว่าง (`3.85:1`–`3.99:1`) ได้ยากขึ้น เพิ่มโอกาสกดพลาดในชั่วโมงเร่งด่วน และไม่ผ่านมาตรฐาน WCAG 2.2 AA (1.4.3 / 1.4.11)
- **Evidence:** `FEV-05` — [components/order-board.tsx:208,209,213,219](file:///c:/project_scansip/components/order-board.tsx#L208-L219), [components/frontdesk-board.tsx:98,139,196](file:///c:/project_scansip/components/frontdesk-board.tsx#L98-L196), [app/globals.css:395,402](file:///c:/project_scansip/app/globals.css#L395-L402), [components/ui/button.tsx:18](file:///c:/project_scansip/components/ui/button.tsx#L18), [app/dashboard/page.tsx:284](file:///c:/project_scansip/app/dashboard/page.tsx#L284), [app/owner/onboarding/page.tsx:310](file:///c:/project_scansip/app/owner/onboarding/page.tsx#L310), [app/dashboard/settings/page.tsx:421](file:///c:/project_scansip/app/dashboard/settings/page.tsx#L421), [app/dashboard/menu/EditMenuItemModal.tsx:198](file:///c:/project_scansip/app/dashboard/menu/EditMenuItemModal.tsx#L198), [app/dashboard/menu/page.tsx:403](file:///c:/project_scansip/app/dashboard/menu/page.tsx#L403)
- **Safe Reproduction:** รันสคริปต์คำนวณ OKLCH/hex luminance จาก `app/globals.css` + `node_modules/tailwindcss/theme.css` (`FEV-05`)
- **Confidence:** High (คำนวณคณิตศาสตร์ตรงจากค่าสีจริง)
- **Smallest Proposed Correction:** เปลี่ยนปุ่มพื้นทึบเป็น shade 700 (`bg-emerald-700` = `5.36:1`, `bg-orange-700` = `5.20:1`, `bg-amber-700` = `5.02:1`), เปลี่ยนข้อความ `text-emerald-600`/`text-amber-600` บนพื้นสว่างเป็น `text-emerald-700`/`text-amber-700` (หรือ `amber-800`), เข้มค่า `--muted-foreground` ใน `:root` จาก `0.556` เป็น `~0.48`, ปรับ `--destructive` ใน Light mode ให้เข้มขึ้น (เช่น `oklch(0.505 0.213 27.5)` เพื่อให้บน `bg-destructive/10` >= `4.5:1`), และเลิกใช้ `text-status-success` (`#10B981`) กับ `text-muted-foreground/50`
- **Measurable Retest:** รันสคริปต์ contrast เดิม (`FEV-05`) ให้ผล **61/61 PASS** (`0 FAIL`) ทั้ง Light และ Dark

#### `FFND-03` (`P1`) — ช่องโหว่ Keyboard Operability และ Focus Visible (WCAG 2.1.1 / 2.4.7)
- **Affected Journey:** หน้าสั่งอาหารลูกค้า `/r/[storeSlug]/table/[tableNumber]`, `/dashboard/settings`, `/dashboard/menu` (Edit Modal)
- **Business Impact:** ผู้ใช้คีย์บอร์ดไม่สามารถเปิดหน้าต่างรายละเอียดเมนูเพื่ออ่านคำอธิบายเต็ม/ระบุจำนวน/ใส่โน้ตก่อนเพิ่มลงตะกร้าได้ และเมื่อ Tab มายังช่อง Slug ใน `/dashboard/settings` ไม่มีกรอบโฟกัสแสดงให้รู้ว่าเคอร์เซอร์อยู่ที่ไหน
- **Evidence:** `FEV-07`, `FEV-14` — [app/r/[storeSlug]/table/[tableNumber]/page.tsx:533-539](file:///c:/project_scansip/app/r/[storeSlug]/table/[tableNumber]/page.tsx#L533-L539); [app/dashboard/settings/page.tsx:405-416](file:///c:/project_scansip/app/dashboard/settings/page.tsx#L405-L416); [app/dashboard/menu/EditMenuItemModal.tsx:383](file:///c:/project_scansip/app/dashboard/menu/EditMenuItemModal.tsx#L383)
- **Safe Reproduction:** ตรวจ `<Card onClick>` ที่ไม่มีปุ่ม/tabIndex/key handler ใน `table/[tableNumber]/page.tsx:533` และ `<input id="store-slug" className="... outline-none">` ภายใน `<div>` ที่ไม่มี `focus-within:*` ใน `settings/page.tsx:405`
- **Confidence:** High
- **Smallest Proposed Correction:** (1) เปลี่ยนชื่อ/รูปการ์ดเมนูลูกค้าให้มี `<button type="button" onClick={openDetail}>` แยกจากปุ่ม `+` (ไม่ซ้อนปุ่มในปุ่ม); (2) เพิ่ม `focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/50` ให้ wrapper ของ `store-slug` ใน `settings/page.tsx`; (3) เปลี่ยน `focus:outline-none` บน switch ใน `EditMenuItemModal.tsx:383` เป็น `focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2`
- **Measurable Retest:** กด Tab + Enter บนการ์ดเมนูลูกค้าเปิด Item Detail Modal ได้, กด Tab บน `/dashboard/settings` เห็น focus ring ชัดบนช่อง `store-slug`, และสคริปต์ static scanner รายงาน `CLICKABLE_NON_BTN = 0` และ `OUTLINE_NONE = 0`

#### `FFND-04` (`P1`) — ขาด Form Labels, `<DialogTitle>`, Live Regions และ Accessible Names ในหลายหน้าหลัก
- **Affected Journey:** `/owner/onboarding`, `/r/[storeSlug]/table/[tableNumber]`, `/dashboard/menu`, `/dashboard/settings`, `/dashboard`
- **Business Impact:** Screen reader อ่านช่องกรอกทั้ง 5 ช่องของหน้าลงทะเบียนร้านไม่ออกว่าคือฟิลด์อะไร, ไม่ประกาศข้อความ error/saved ใน onboarding/settings, ไม่ประกาศชื่อ Dialog รายละเอียดเมนูลูกค้า (เสี่ยง error ของ Base UI/ARIA), และปุ่มกากบาทลบรูปเมนูไม่มีชื่อเข้าถึงได้เลย
- **Evidence:** `FEV-06`, `FEV-07` — [app/owner/onboarding/page.tsx:260,270-386,438,483](file:///c:/project_scansip/app/owner/onboarding/page.tsx#L260-L386); [app/r/[storeSlug]/table/[tableNumber]/page.tsx:441,804-825](file:///c:/project_scansip/app/r/[storeSlug]/table/[tableNumber]/page.tsx#L804-L825); [app/dashboard/menu/page.tsx:265,491](file:///c:/project_scansip/app/dashboard/menu/page.tsx#L491); [app/dashboard/menu/EditMenuItemModal.tsx:232](file:///c:/project_scansip/app/dashboard/menu/EditMenuItemModal.tsx#L232); [app/dashboard/settings/page.tsx:266,274,347,429](file:///c:/project_scansip/app/dashboard/settings/page.tsx#L266-L280); [app/dashboard/page.tsx:369](file:///c:/project_scansip/app/dashboard/page.tsx#L369)
- **Safe Reproduction:** รันสคริปต์ `UNLABELED` + `DIALOG` + `ICON_BTN_NO_ARIA` (`FEV-07`)
- **Confidence:** High
- **Smallest Proposed Correction:** ผูก `htmlFor`/`id` ครบ 5 ฟิลด์ใน `onboarding`, เพิ่ม `aria-label` ให้ช่องค้นหา 2 หน้า + ปุ่มลบรูป 3 จุด + กราฟ `<svg role="img" aria-label="...">`, เปลี่ยน `<h3>` ใน Item Detail Modal เป็น `<DialogTitle>` + เพิ่ม `<DialogDescription className="sr-only">`, และเพิ่ม `role="alert"`/`role="status"` ให้แบนเนอร์ error/success ใน `onboarding` และ `settings`
- **Measurable Retest:** รัน static a11y scanner (`FEV-07`) ได้ `UNLABELED = 0`, `DIALOG Title:false = 0`, `ICON_BTN_NO_ARIA = 0` และผ่าน axe-core ในเบราว์เซอร์จริง

#### `FFND-05` (`P1`) — `/dashboard/tables` การ์ดโต๊ะถูกบีบเหลือ ~83.5px ที่ iPad 1024px และผังโต๊ะขาด Vertical Scroll
- **Affected Journey:** เจ้าของร้านจัดการผังโต๊ะที่ `/dashboard/tables` และ `/owner/tables` บน iPad แนวนอน (`1024×768`) หรือจอโน้ตบุ๊กขนาดเล็ก
- **Business Impact:** เมื่อ Sidebar เปิดอยู่ (`256px`), คลาส viewport `lg:flex-row` + `lg:w-[360px]` + `lg:grid-cols-4` ทำให้พื้นที่ผังโต๊ะเหลือ `364px` (~`83.5px`/คอลัมน์) จนชื่อสถานะ/เวลา/ยอดเงิน/ป้ายแจ้งเตือนเบียดล้น และ `<section>` ไม่มี `overflow-y-auto` ทำให้การ์ดล้นขอบล่างของ `lg:h-[calc(100dvh-...)]`
- **Evidence:** `FEV-08`, `FEV-15` — [components/frontdesk-board.tsx:188-228](file:///c:/project_scansip/components/frontdesk-board.tsx#L188-L228), [components/ui/sidebar.tsx:28,229](file:///c:/project_scansip/components/ui/sidebar.tsx#L28)
- **Safe Reproduction:** คำนวณความกว้างจาก CSS จริงที่ viewport `1024px`: `1024 - 256 (sidebar) - 360 (aside) - 32 (padding) - 12 (gap) = 364px` ÷ 4 cols (`gap-2.5`) = `83.5px/tile`; ตรวจ `<section aria-label="ผังโต๊ะ">` บรรทัด `189` ไม่มี `overflow-y-auto`
- **Confidence:** High (คณิตศาสตร์ CSS กำหนดตายตัวจากคลาส Tailwind)
- **Smallest Proposed Correction:** ใช้ Tailwind v4 container queries (`@container` บน wrapper ของ `FrontdeskBoard`, เช่น `@[880px]:flex-row` และ `@[520px]:grid-cols-4` / `@[360px]:grid-cols-3`) แทน viewport `lg:`, เพิ่ม `min-h-0 overflow-y-auto` ให้ `<section aria-label="ผังโต๊ะ">`, หรือตั้งค่าเริ่มต้นยุบ sidebar บน `/dashboard/tables`
- **Measurable Retest:** เปิด `/dashboard/tables` ที่ `1024×768` (Sidebar เปิดและปิด) วัดความกว้างการ์ดโต๊ะ `>= 140px`, ไม่มี horizontal overflow และเลื่อนดูได้เมื่อแผงคำขอเปิดอยู่

#### `FFND-06` (`P1`) — ไม่มี App Router Error Boundaries (`error.tsx` / `global-error.tsx`) และ Custom 404 (`not-found.tsx`)
- **Affected Journey:** ทุกเส้นทางเมื่อเกิด runtime render exception หรือลูกค้า/พนักงานพิมพ์ลิงก์ผิด
- **Business Impact:** แอปหลุดไปหน้า Next.js default error/404 ภาษาอังกฤษที่ไม่แสดงแบรนด์ ไม่มีปุ่มลองใหม่หรือทางกลับหน้าทำงานที่เข้าใจง่าย
- **Evidence:** `FEV-09` — ตรวจสอบไฟล์ `app/error.tsx`, `app/global-error.tsx`, `app/not-found.tsx` ทั้งหมดเป็น `false`
- **Safe Reproduction:** `Test-Path app/error.tsx; Test-Path app/global-error.tsx; Test-Path app/not-found.tsx` คืน `False` ทั้งหมด
- **Confidence:** High
- **Smallest Proposed Correction:** สร้าง `app/not-found.tsx` และ `app/error.tsx` (Client Component รับ `reset()`) + `app/global-error.tsx` ภาษาไทยใช้ธีม `.landing` มี `<main>`, `<h1>`, ปุ่ม "ลองอีกครั้ง" และลิงก์กลับหน้าหลักโดยไม่แสดง stack trace
- **Measurable Retest:** เข้า URL ที่ไม่มีอยู่จริงได้ HTTP `404` พร้อมหน้าภาษาไทย และจำลอง component throw error ใน test/browser แล้วกด "ลองอีกครั้ง" กู้คืนได้

---

### ระดับ P2 — Material Friction (13 รายการ)

#### `FFND-07` (`P2`) — รูปภาพใช้ `<img>` ดิบ 9 จุด (ไม่ใช้ `next/image` ไม่มี lazy/fallback) และมีไฟล์ขยะ 5 ไฟล์ใน `public/`
- **Affected Journey:** หน้าสั่งอาหารลูกค้า (4G/มือถือ), `/dashboard/menu`, `/owner/onboarding`, `DashboardShell`
- **Business Impact:** รูปเมนูที่อัปโหลดขนาดใหญ่ (สูงสุด 4 MiB) ถูกดาวน์โหลดเต็มขนาดโดยไม่ย่อตาม DPR/ความกว้างจอและไม่แปลงเป็น WebP/AVIF ไม่ทำ lazy loading ใต้ fold และไม่มี fallback เมื่อรูปเสีย ทำให้โหลดช้าและเปลืองเน็ตลูกค้า
- **Evidence:** `FEV-06`, `FEV-10` — [next.config.ts:29-36](file:///c:/project_scansip/next.config.ts#L29-L36), 9 `<img>` across 6 files, `public/{file,globe,next,vercel,window}.svg` (0 refs)
- **Safe Reproduction:** ตรวจ `remotePatterns` ใน `next.config.ts` และ grep `<img` + `public/*.svg` (`FEV-06`)
- **Confidence:** High
- **Smallest Proposed Correction:** เพิ่ม `{ protocol: "https", hostname: "**.supabase.co" }` ใน `next.config.ts` แล้วเปลี่ยน `<img>` ของรูปเมนู/โลโก้/อวาตาร์เป็น `next/image` (พร้อม `sizes`, `fill` หรือ `width`/`height`, fallback เมื่อ error) และลบ SVG boilerplate 5 ไฟล์ใน `public/`
- **Measurable Retest:** `eslint` ไม่มี `eslint-disable @next/next/no-img-element` เหลือสำหรับรูป remote, `public/` ไม่มีไฟล์ค้าง, และ Network tab ส่งรูปผ่าน `/_next/image` แบบ WebP/AVIF

#### `FFND-08` (`P2`) — ส่งไฟล์ฟอนต์ `.ttf` ดิบรวม `1.44 MB` พร้อมน้ำหนักที่ไม่ใช้และคลาสฟอนต์ตาย
- **Affected Journey:** ทุกเส้นทาง (โดยเฉพาะ First load บนมือถือของหน้า `/` และ `/r/[storeSlug]/table/[tableNumber]`)
- **Business Impact:** `Prompt` 7 ไฟล์ (`1,185.6 KB`, รวมถึง `Light`/`Black` ที่ไม่ถูกใช้เลย) และ `NotoSerifThai-Variable.ttf` (`285.3 KB`) ถูกเสิร์ฟเป็น `.ttf` ไม่บีบอัด ทำให้เบราว์เซอร์ต้องโหลดฟอนต์เกือบ ~1 MB ก่อนแสดงผลครบและเกิด FOIT/FOUT นานขึ้น
- **Evidence:** `FEV-06`, `FEV-10`, `FEV-11` — [app/layout.tsx:9-22,39](file:///c:/project_scansip/app/layout.tsx#L9-L22), [app/fonts/serif-thai.ts](file:///c:/project_scansip/app/fonts/serif-thai.ts), `app/fonts/*`
- **Safe Reproduction:** วัดขนาดไฟล์ใน `app/fonts/` (`1,470.9 KB`) และตรวจ `font-light`/`font-black` usage = 0, `font-body-md` ใน compiled CSS = false
- **Confidence:** High
- **Smallest Proposed Correction:** แปลงฟอนต์เป็น `.woff2` (subset `thai` + `latin`), ตัดน้ำหนัก `300` (`Light`) และ `900` (`Black`) ออกจาก `app/layout.tsx`, เปิด `preload: true` เฉพาะน้ำหนักหลัก (`400`, `600`/`700`), และลบคลาสตาย `font-body-md` บน `<body>`
- **Measurable Retest:** ขนาดฟอนต์รวมที่โอนย้ายบน First load ลดลง >= 55% (เป้าหมาย `< 300 KB` WOFF2) และ `Prompt` regular/semibold ถูก preload

#### `FFND-09` (`P2`) — `AudioContext` Hardware Leak และ Polling รื้อสร้างใหม่ทุกครั้งที่กดสลับเสียง
- **Affected Journey:** `/kitchen` และ `/frontdesk` (เปิดหน้าจอค้างตลอดกะ 8–12 ชั่วโมง)
- **Business Impact:** เบราว์เซอร์จำกัดจำนวน `AudioContext` ที่เปิดค้าง (~6 ตัว) ทำให้หลังมีออเดอร์หรือคำขอเข้าครบโควตา เสียงเตือนอาจเงียบไปโดยไม่แจ้งเตือน และทุกครั้งที่กดเปิด/ปิดหรือลองเสียง ระบบรื้อ timer polling และยิง `GET /api/orders` หรือ `/api/service-requests` ซ้ำทันที
- **Evidence:** `FEV-07`, `FEV-12` — [components/order-board.tsx:28-33,130](file:///c:/project_scansip/components/order-board.tsx#L28-L33), [hooks/use-service-requests.ts:9-14,82](file:///c:/project_scansip/hooks/use-service-requests.ts#L9-L14)
- **Safe Reproduction:** อ่าน `playOrderSound`/`playServiceBellSound` (สร้าง `new AudioCtx()` ไม่มี `.close()`) และตรวจ dependency `[router, soundEnabled, selectedSound]` / `[soundEnabled]` ใน `useCallback` ที่ส่งเข้า `useEffect`
- **Confidence:** High
- **Smallest Proposed Correction:** ใช้ shared singleton `AudioContext` (หรือปิดด้วย `ctx.close()` หลังจบโน้ตสุดท้าย) และเก็บ `soundEnabled`/`selectedSound` ใน `useRef` เพื่อไม่ให้การเปลี่ยนเสียงไปเป็น dependency ของ `load`/`useEffect`
- **Measurable Retest:** เพิ่ม unit test ยืนยันว่า (1) เรียก `playOrderSound` 20 ครั้งสร้าง `AudioContext` ไม่เกิน 1 ตัว (หรือ close ทุกครั้ง) และ (2) กดสลับเสียงไม่ยิง `fetch` เพิ่ม

#### `FFND-10` (`P2`) — Custom Overlays (`FrontdeskBoard` Mobile Bill & `OrderBoard` Sound Menu) ขาด Escape / Outside-Click / Focus Trap
- **Affected Journey:** `/frontdesk` บนมือถือ (`<1024px`) และ `/kitchen` เมนูตั้งค่าเสียง
- **Business Impact:** ผู้ใช้คีย์บอร์ดหรือแท็บเล็ตต่อคีย์บอร์ดกด `Escape` เพื่อปิดแผงบิลหรือเมนูเสียงไม่ได้ โฟกัส Tab ทะลุไปยังผังโต๊ะด้านหลัง และเมนูเสียงเปิดค้างบังใบออเดอร์หากไม่กดปุ่มเดิมซ้ำ
- **Evidence:** `FEV-07`, `FEV-08`, `FEV-12` — [components/frontdesk-board.tsx:224-228](file:///c:/project_scansip/components/frontdesk-board.tsx#L224-L228), [components/order-board.tsx:174-182](file:///c:/project_scansip/components/order-board.tsx#L174-L182)
- **Safe Reproduction:** ตรวจ JSX ของ `<aside className="... fixed inset-0 z-40">` และ `{soundMenu && <div ...>}` ไม่พบ `keydown`/`Escape`/`pointerdown` หรือ `Sheet`/`Dialog` primitive
- **Confidence:** High
- **Smallest Proposed Correction:** ใช้ `Sheet` (`components/ui/sheet.tsx`) สำหรับแผงบิลมือถือใน `FrontdeskBoard` และเพิ่ม `Escape` + outside-click close (หรือใช้ Base UI Popover/Menu) ให้ `soundMenu` ใน `OrderBoard`
- **Measurable Retest:** ทดสอบเปิดแผงบิลมือถือและ `soundMenu` แล้วกด `Escape` หรือคลิกนอกกรอบต้องปิดและคืนโฟกัสให้ปุ่ม trigger

#### `FFND-11` (`P2`) — Route Metadata รั่วข้ามหน้าและขาด `robots.ts`, `sitemap.ts`, Canonical และ Open Graph
- **Affected Journey:** ทุกเส้นทาง (โดยเฉพาะแท็บเบราว์เซอร์ของลูกค้า `/r/[storeSlug]/table/[tableNumber]` และการแชร์ลิงก์/Search indexing ของ `/`)
- **Business Impact:** ลูกค้าที่สแกน QR สั่งอาหารเห็นชื่อแท็บว่า `"ScanSip - แดชบอร์ดเจ้าของร้าน"`, หน้าแชร์ `/` ไม่มีภาพ/การ์ด OG, และไม่มี `robots.txt` / `noindex` ป้องกัน search engine มาเก็บหน้า `/owner/login`, `/access-denied`, หรือลิงก์โต๊ะ
- **Evidence:** `FEV-06`, `FEV-09` — [app/layout.tsx:24-27](file:///c:/project_scansip/app/layout.tsx#L24-L27), [app/page.tsx:16-20](file:///c:/project_scansip/app/page.tsx#L16-L20), 20 route อื่นไม่มี `metadata`
- **Safe Reproduction:** ตรวจ `METADATA EXPORTS` (`FEV-06`) และ `app/robots.ts`/`app/sitemap.ts` (`FEV-09`)
- **Confidence:** High
- **Smallest Proposed Correction:** ใช้ `title: { default: "ScanSip", template: "%s | ScanSip" }`, กำหนด `metadataBase`, `openGraph`, `alternates.canonical` บน `/`, เพิ่ม `metadata` (พร้อม `robots: { index: false, follow: false }`) ให้ layout ของ `/dashboard`, `/frontdesk`, `/kitchen`, `/owner`, `/r/[storeSlug]/table/[tableNumber]`, และสร้าง `app/robots.ts` + `app/sitemap.ts`
- **Measurable Retest:** ตรวจ `<title>`, `<meta name="robots">`, `/robots.txt`, `/sitemap.xml` บนทุกกลุ่มเส้นทาง

#### `FFND-12` (`P2`) — `OperationsShell` Header สูง ~117px เกินงบสเปก ~56px ลดพื้นที่แนวตั้งบน iPad 1024×768
- **Affected Journey:** `/frontdesk` และ `/kitchen` บน iPad `1024×768`
- **Business Impact:** แถบ header สองแถว (~117px) บวกแถบสถานะของ `FrontdeskBoard` (~56px) กินพื้นที่แนวตั้งไป ~173px (>22% ของความสูง `768px`) ทำให้เมื่อมีแจ้งเตือน error หรือเปิดคำขอลูกค้า ผังโต๊ะ 15 โต๊ะไม่พอดีในจอเดียวตามเป้าหมายสเปก
- **Evidence:** `FEV-08`, `FEV-15` — [components/operations-shell.tsx:26-69](file:///c:/project_scansip/components/operations-shell.tsx#L26-L69), [2026-11-22-operations-screens-design.md:49-53](file:///c:/project_scansip/docs/superpowers/specs/2026-11-22-operations-screens-design.md#L49-L53)
- **Safe Reproduction:** ตรวจโครง flex-wrap ใน `OperationsShell` (`<nav className="flex w-full ... pt-1 border-t">`) ที่บังคับขึ้นบรรทัดใหม่เสมอแม้บนจอ `>=1024px` และไม่ตั้ง `--shell-header` CSS variable
- **Confidence:** High
- **Smallest Proposed Correction:** บนจอ `lg:` (`>=1024px`) ยุบ `<header>` ของ `OperationsShell` เป็นแถวเดียวสูง `56px` (`h-14`) โดยวาง `<nav>` ตรงกลางระหว่างชื่อร้านกับ ThemeToggle/Logout และกำหนด `--shell-header: 3.5rem` (สำหรับ `lg:`)
- **Measurable Retest:** วัดความสูง `<header>` ที่ `1024×768` ได้ `<= 64px` และ 15 โต๊ะแสดงครบโดยไม่เลื่อนแนวตั้ง

#### `FFND-13` (`P2`) — Race Condition ในการตรวจ Slug บน `/owner/onboarding` และ `setTimeout` ที่ไม่ Cleanup บน `/dashboard/settings`
- **Affected Journey:** เจ้าของร้านลงทะเบียนร้านใหม่ (`/owner/onboarding`) และบันทึกตั้งค่าร้าน (`/dashboard/settings`)
- **Business Impact:** หากเจ้าของร้านพิมพ์เปลี่ยน Slug เร็ว คำตอบเก่าจาก `checkSlugAvailability` อาจกลับมาทับผลล่าสุดและอนุญาตให้กดส่งระหว่าง `checking` ทำให้เจอ error ซ้ำ; ส่วน `settings` หากกดบันทึกซ้ำใน 3.5 วินาที ข้อความ "บันทึกเรียบร้อยแล้ว" จะหายเร็วกว่ากำหนดจาก timer ตัวแรก
- **Evidence:** `FEV-07`, `FEV-12` — [app/owner/onboarding/page.tsx:147-184,492](file:///c:/project_scansip/app/owner/onboarding/page.tsx#L147-L184), [app/dashboard/settings/page.tsx:211](file:///c:/project_scansip/app/dashboard/settings/page.tsx#L211)
- **Safe Reproduction:** เปรียบเทียบ `onboarding/page.tsx:147-166` (ไม่มี `cancelled` flag และไม่บล็อก `slugStatus === "checking"`) กับ `settings/page.tsx:102-116,174`
- **Confidence:** High
- **Smallest Proposed Correction:** นำ pattern `slugCheck` + `cancelled` flag + บล็อก submit เมื่อ `slugStatus === "checking"` จาก `settings/page.tsx` มาใช้ใน `onboarding/page.tsx` (หรือแยกเป็น hook `useSlugAvailability` ใช้ร่วมกัน) และเก็บ `savedTimerRef` เพื่อ `clearTimeout` ก่อนตั้งใหม่และตอน unmount ใน `settings/page.tsx`
- **Measurable Retest:** เพิ่ม unit test จำลอง response `checkSlugAvailability` สลับลำดับบน `onboarding` และยืนยันว่าคำตอบเก่าไม่ทับค่าใหม่ + ปุ่ม disabled ระหว่าง checking

#### `FFND-14` (`P2`) — ไม่มี Dynamic Code Splitting (`next/dynamic`) และเกิด Client-Side Fetch Waterfalls บนหน้าสำคัญ
- **Affected Journey:** หน้าสั่งอาหารลูกค้า `/r/[storeSlug]/table/[tableNumber]` และหน้า `/dashboard/*`
- **Business Impact:** โหลดโค้ด modal/QR/AI chatbot ที่ลูกค้าหรือพนักงานอาจยังไม่เปิดมารวมใน initial bundle ทั้งหมด และทุกหน้าต้องรอ download + hydrate JS ก่อนจึงค่อยเริ่มยิง API (หน้าลูกค้ายิง 5 endpoint หลัง mount: validate, store, categories, menu, session)
- **Evidence:** `FEV-06`, `FEV-14` — `next/dynamic = 0`, 6 หน้าหลักเป็น `"use client"` เต็มหน้า ([table/[tableNumber]/page.tsx](file:///c:/project_scansip/app/r/[storeSlug]/table/[tableNumber]/page.tsx), [dashboard/page.tsx](file:///c:/project_scansip/app/dashboard/page.tsx), [menu/page.tsx](file:///c:/project_scansip/app/dashboard/menu/page.tsx), [settings/page.tsx](file:///c:/project_scansip/app/dashboard/settings/page.tsx), [staff/page.tsx](file:///c:/project_scansip/app/dashboard/staff/page.tsx), [reports/page.tsx](file:///c:/project_scansip/app/dashboard/reports/page.tsx))
- **Safe Reproduction:** ตรวจ `CLIENT VS SERVER PAGES` และ `REF "next/dynamic": prod=0` (`FEV-06`)
- **Confidence:** High
- **Smallest Proposed Correction:** โหลด `CustomerChatbot`, `EditMenuItemModal`, และ QR/Payment Dialog แบบ lazy (`next/dynamic` เมื่อเปิดใช้งาน) และพิจารณาให้หน้า `/r/[storeSlug]/table/[tableNumber]` โหลด `store + categories + menu` จาก Server Component wrapper ส่งเป็น `initialData`
- **Measurable Retest:** ตรวจ `next build` route chunk manifest ยืนยัน initial JS payload ของหน้าลูกค้าและ `/dashboard/menu` ลดลง และลดจำนวน waterfall request หลัง hydration

#### `FFND-15` (`P2`) — Client Monoliths, Dead UI Modules และความไม่สม่ำเสมอของ Transport ในหน้าเมนู
- **Affected Journey:** การดูแลรักษาและต่อยอดฟีเจอร์ของทีมพัฒนาในหน้าลูกค้า (`/r/.../table/[n]`), เมนู (`/dashboard/menu`), และหน้าบิล/ครัว
- **Business Impact:** ไฟล์เดียวขนาด 500–912 บรรทัดรวม fetch, validation, state, และหลาย modal ทำให้แก้จุดหนึ่งกระทบจุดอื่นง่าย; dead UI code (`tabs.tsx`, `TableCardsSkeleton`, `service-request-board.tsx`, `BillBoard` live mode, `OrderBoard` frontdesk mode) สร้างภาระบำรุงรักษาและอาจทำให้ทีมแก้ผิดไฟล์
- **Evidence:** `FEV-06`, `FEV-14` — `table/[tableNumber]/page.tsx` (912L), `menu/page.tsx` (648L) + `EditMenuItemModal.tsx` (424L), `components/ui/tabs.tsx` (0 refs), `TableCardsSkeleton` (0 prod refs), `components/service-request-board.tsx` (เฉพาะ dead `BillBoard` live mode)
- **Safe Reproduction:** รันสคริปต์ `UNUSED COMPONENTS/EXPORTS` และ `CLIENT VS SERVER PAGES` (`FEV-06`)
- **Confidence:** High
- **Smallest Proposed Correction:** แยก `CustomerOrdering` ออกเป็น `CustomerMenuList`, `CustomerCartDialog`, `MenuItemDetailDialog`; ลบ `components/ui/tabs.tsx`, `TableCardsSkeleton`, `ServiceRequestBoard`, และโหมดเก่า `live`/`frontdesk` (หลังอัปเดตเทสต์ที่อ้างอิง); และรวมการ import `cn` ผ่าน `@/lib/utils` ทางเดียว
- **Measurable Retest:** ไม่มีไฟล์หน้า UI เกิน ~350 LOC, `tabs.tsx`/`ServiceRequestBoard` ถูกนำออกโดยที่ `tsc`, `lint`, และ `npm test` ผ่าน 100%

#### `FFND-16` (`P2`) — เรียก `setState` ระหว่าง Render ใน `FrontdeskBoard` และ Header `DashboardShell` ไม่ซิงก์หลังแก้ตั้งค่าร้าน
- **Affected Journey:** `/frontdesk` และ `/dashboard/settings` → `/dashboard/*`
- **Business Impact:** การเรียก `setSelected(fallback)` ระหว่าง render เป็น anti-pattern ที่ทำให้เกิด synchronous double-render และเสี่ยง React 19 concurrent warning; ส่วนการแก้ชื่อร้าน/โลโก้ใน `/dashboard/settings` ไม่สะท้อนบน Sidebar/Header ทำให้เจ้าของร้านเข้าใจผิดว่าการบันทึกไม่สำเร็จ
- **Evidence:** `FEV-08`, `FEV-12` — [components/frontdesk-board.tsx:57](file:///c:/project_scansip/components/frontdesk-board.tsx#L57), [components/dashboard-shell.tsx:86-87](file:///c:/project_scansip/components/dashboard-shell.tsx#L86-L87), [app/dashboard/settings/page.tsx:205-211](file:///c:/project_scansip/app/dashboard/settings/page.tsx#L205-L211)
- **Safe Reproduction:** อ่าน `frontdesk-board.tsx:57` (`if (selected === null && ...) setSelected(fallback)`) และตรวจ `dashboard-shell.tsx` ไม่ sync เมื่อ `initialStore` prop เปลี่ยน + `settings/page.tsx` ไม่เรียก `router.refresh()`
- **Confidence:** High
- **Smallest Proposed Correction:** ใน `FrontdeskBoard` แทนที่ render-phase `setSelected` ด้วยการ derive `activeTable = selected ?? fallback` (หรือปักหมุดใน `useEffect` เมื่อโหลดเสร็จ); ใน `SettingsPage` เรียก `router.refresh()` หลัง `PUT /api/store` สำเร็จ และให้ `DashboardShell` อ่านจาก `initialStore` prop โดยตรง (หรือ sync state เมื่อ prop เปลี่ยน)
- **Measurable Retest:** เพิ่ม test ยืนยัน `FrontdeskBoard` ไม่เรียก `setState` ระหว่าง render และยืนยันว่า `DashboardShell` อัปเดตชื่อ/โลโก้เมื่อ `initialStore` prop เปลี่ยนหลัง `router.refresh()`

#### `FFND-17` (`P2`) — Legacy Stitch Tokens ซ้อนทับ 4 ชั้น และ Dead CSS Animation Classes 12 คลาสใน `app/globals.css`
- **Affected Journey:** ทุกหน้า (โหลด CSS stylesheet ร่วมกันทั้งแอป) และการดูแล Design System
- **Business Impact:** นักพัฒนาสับสนระหว่าง `--color-on-surface` (Stitch), `--foreground` (shadcn), `--l-ink` (`.landing`), และ `:root:has(.paper-soft)` รวมถึงเสียเวลาเดบักคลาสตาย 12 คลาสใน `globals.css` ที่ไม่มีคอมโพเนนต์ใดใช้แล้ว
- **Evidence:** `FEV-06`, `FEV-07`, `FEV-13` — [app/globals.css:6-195,212-270,371-460](file:///c:/project_scansip/app/globals.css#L6-L120)
- **Safe Reproduction:** รันสคริปต์ `DEAD ANIMATION / CSS CLASSES` และ `LEGACY STITCH CSS CLASS USAGE` (`FEV-07`)
- **Confidence:** High
- **Smallest Proposed Correction:** หลังย้าย `EditMenuItemModal.tsx` ไปใช้ shadcn (`FFND-18`) ให้ลบ Stitch `@theme` tokens (`--color-on-*`, `--spacing-stack-*`), Stitch `:root`/`.dark` aliases, `.text-label-md`/`.text-body-*`/`.text-headline-*` แบบ fixed-px, และ dead animation classes 12 ตัวออกจาก `app/globals.css`
- **Measurable Retest:** ลดขนาด `app/globals.css` ลง >250 บรรทัด, ตรวจ grep คลาส Stitch = 0, และ `tsc`/`lint`/`test` ผ่าน

#### `FFND-18` (`P2`) — หน้าต่างแก้ไขเมนู (`EditMenuItemModal`) แตกต่างด้าน UI และ Primitive จากหน้าต่างเพิ่มเมนูอย่างชัดเจน
- **Affected Journey:** เจ้าของร้านจัดการเมนูที่ `/dashboard/menu`
- **Business Impact:** สองหน้าต่างในหน้าเดียวกันมีขนาดช่องกรอก สีพื้นหลัง ขอบ ระยะห่าง ปุ่ม และสไตล์แจ้งเตือนไม่เหมือนกัน ลดความน่าเชื่อถือและบังคับให้ต้องแบก Stitch CSS ไว้ทั้งระบบเพื่อไฟล์เดียว
- **Evidence:** `FEV-06`, `FEV-13` — [app/dashboard/menu/page.tsx:461-620](file:///c:/project_scansip/app/dashboard/menu/page.tsx#L461-L620) vs [app/dashboard/menu/EditMenuItemModal.tsx:162-419](file:///c:/project_scansip/app/dashboard/menu/EditMenuItemModal.tsx#L162-L419)
- **Safe Reproduction:** เปิดเทียบโค้ด JSX ของ Create modal (`<Input>`, `<Button>`, `<Label>`, `border-border`) กับ Edit modal (`<input>`, `<button>`, `p-stack-md`, `border-border-subtle`, `bg-surface-bright`)
- **Confidence:** High
- **Smallest Proposed Correction:** รีแฟกเตอร์ `EditMenuItemModal.tsx` ให้ใช้ `<Input>`, `<Button>`, `<Label>`, `DialogHeader`, `DialogFooter` และ semantic tokens ของ shadcn ชุดเดียวกับ Create modal (หรือรวม form body เป็น `<MenuItemForm>` ใช้ร่วมกันทั้ง Create และ Edit)
- **Measurable Retest:** `EditMenuItemModal.tsx` มี `0` คลาส Stitch, ใช้ shadcn controls เหมือน Create modal 100%

#### `FFND-19` (`P2`) — ปุ่ม `<button>` ดิบหลุดออกจากกฎ Touch Target 44px (`@media (pointer: coarse)`)
- **Affected Journey:** `/dashboard/menu` (Create & Edit modal) และ `DashboardShell` (เมื่อหุบ Sidebar) บน iPad/แท็บเล็ตสัมผัส
- **Business Impact:** ปุ่มลบรูปตัวอย่าง (`~20×20px`), ปุ่มบันทึก/ยกเลิก/อัปโหลดใน `EditMenuItemModal` (`36px`), และปุ่มออกจากระบบตอน Sidebar หุบ (`32×32px`) เล็กกว่าเกณฑ์ `44×44px` บนจอสัมผัสเพราะไม่มี `data-slot="button"`
- **Evidence:** `FEV-07`, `FEV-13`, `FEV-15` — [app/globals.css:550-564](file:///c:/project_scansip/app/globals.css#L550-L564), [app/dashboard/menu/page.tsx:491](file:///c:/project_scansip/app/dashboard/menu/page.tsx#L491), [app/dashboard/menu/EditMenuItemModal.tsx:232,262,398,406](file:///c:/project_scansip/app/dashboard/menu/EditMenuItemModal.tsx#L232), [components/dashboard-shell.tsx:232](file:///c:/project_scansip/components/dashboard-shell.tsx#L232), [app/r/[storeSlug]/table/[tableNumber]/page.tsx:866,878](file:///c:/project_scansip/app/r/[storeSlug]/table/[tableNumber]/page.tsx#L866)
- **Safe Reproduction:** ตรวจ selector `[data-slot="button"]` ใน `globals.css:558` เทียบกับ raw `<button>` ที่ไม่มี `data-slot` และ `group-data-[collapsible=icon]:size-8` ใน `dashboard-shell.tsx:232`
- **Confidence:** High
- **Smallest Proposed Correction:** เปลี่ยนปุ่ม raw `<button>` ทั้งหมดเป็น `<Button>` (ซึ่งมี `data-slot="button"`), ปรับปุ่มลบรูปและ Item Detail `-`/`+` เป็น `min-h-11 min-w-11` (หรือ `size-10`/`size-11`), และคง `min-h-11 min-w-11` สำหรับ `LogoutButton` บน touch devices
- **Measurable Retest:** ตรวจ computed size บน coarse pointer emulation ได้ทุกปุ่ม interactive `>= 44×44px`

---

### ระดับ P3 — Minor Polish (2 รายการ)

#### `FFND-20` (`P3`) — ข้อความ Screen Reader & `alt` ปนภาษาอังกฤษ และราคาตัวอย่างหน้าแรกขัดแย้งกัน
- **Affected Journey:** หน้าแรก `/`, Sidebar มือถือ, และหน้าอัปโหลดรูปภาพในแดชบอร์ด
- **Business Impact:** โปรแกรมอ่านหน้าจอภาษาไทย (`lang="th"`) สลับอ่านคำอังกฤษ `"Close"`, `"Sidebar"`, `"Toggle Sidebar"`, `"Preview"` และผู้ใช้ช่างสังเกตเห็นราคา `"ชาไทยเย็น"` ไม่ตรงกัน (`฿65` ในการ์ดเมนู vs `฿60` ในตัวอย่างตะกร้า)
- **Evidence:** `FEV-06`, `FEV-07` — [components/ui/sheet.tsx:75](file:///c:/project_scansip/components/ui/sheet.tsx#L75), [components/ui/sidebar.tsx:199,200,275,287,290](file:///c:/project_scansip/components/ui/sidebar.tsx#L199-L290), [app/page.tsx:27,33](file:///c:/project_scansip/app/page.tsx#L27-L33), [menu/page.tsx:490](file:///c:/project_scansip/app/dashboard/menu/page.tsx#L490), [EditMenuItemModal.tsx:229](file:///c:/project_scansip/app/dashboard/menu/EditMenuItemModal.tsx#L229), [onboarding/page.tsx:414](file:///c:/project_scansip/app/owner/onboarding/page.tsx#L414), [settings/page.tsx:297](file:///c:/project_scansip/app/dashboard/settings/page.tsx#L297)
- **Safe Reproduction:** ดู `EN_SR_ONLY`/`EN_SHEET_A11Y` (`FEV-06`) และ `app/page.tsx:27,33`
- **Confidence:** High
- **Smallest Proposed Correction:** แปล `sr-only`/`SheetTitle`/`aria-label`/`alt` เป็นภาษาไทยให้ครบ และปรับราคา `"ชาไทยเย็น"` ใน `CART` (`app/page.tsx:33`) เป็น `65` ให้ตรงกับ `MENU_TODAY`
- **Measurable Retest:** รัน scanner `EN_SR_ONLY` = 0 และตรวจราคาใน `app/page.tsx` ตรงกัน

#### `FFND-21` (`P3`) — กราฟยอดขาย SVG ในหน้าแดชบอร์ดบิดเบี้ยวจาก `preserveAspectRatio="none"`
- **Affected Journey:** เจ้าของร้านดูแนวโน้มยอดขาย 7 วันใน `/dashboard`
- **Business Impact:** จุดข้อมูล `<circle r="4">` และเส้นโค้งถูกยืดเป็นวงรี/หนาบางไม่เท่ากันเมื่อขนาดการ์ดเปลี่ยนจากมือถือไปจอใหญ่
- **Evidence:** `FEV-14` — [app/dashboard/page.tsx:369-385](file:///c:/project_scansip/app/dashboard/page.tsx#L369-L385)
- **Safe Reproduction:** อ่าน `<svg className="w-full h-full" preserveAspectRatio="none" viewBox="0 0 800 220">` ร่วมกับ `<circle cx={pt.x} cy={pt.y} r="4" />`
- **Confidence:** High
- **Smallest Proposed Correction:** เพิ่ม `vectorEffect="non-scaling-stroke"` บน `<path>` และเรนเดอร์จุดข้อมูลเป็น HTML dot overlay (หรือใช้ `preserveAspectRatio="xMidYMid meet"` ร่วมกับ `aspect-[800/220]`) พร้อม tooltip ค่าตัวเลขเมื่อ hover/focus
- **Measurable Retest:** ตรวจจุดข้อมูลบน 375px และ 1440px คงรูปวงกลมสมมาตรและอ่านค่าได้เมื่อ focus

---

## 8. แผนการจัดลำดับการแก้ไข (Prioritized Remediation Plan)

| ลำดับ | Finding IDs | ระดับ | ผู้รับผิดชอบ | เหตุผลความพยายาม (Effort Rationale) | ความเสี่ยงจากการแก้ | แผนย้อนกลับ (Rollback) |
| --- | --- | --- | --- | --- | --- | --- |
| **1** | `FFND-01`, `FFND-03`, `FFND-04` | **P1** | Frontend Eng | **ต่ำ (0.5–1 วัน):** แก้ semantic HTML, `htmlFor`/`id`, `<DialogTitle>`, ปุ่มเปิดรายละเอียดเมนู, focus-within และ `role="alert"` โดยไม่เปลี่ยน API | ต่ำ — ปรับเฉพาะ markup & tests ที่จับ DOM tag | `git revert` รายไฟล์คอมโพเนนต์ได้ทันที |
| **2** | `FFND-02` | **P1** | Frontend / Design | **ต่ำ (0.5 วัน):** ปรับ shade Tailwind `*-600` → `*-700` และ token `:root` `--muted-foreground` / `--destructive` แล้วรันสคริปต์ contrast ตรวจซ้ำ | ต่ำ — เปลี่ยนเฉพาะสี ไม่กระทบ logic | `git revert` `globals.css` & class สี |
| **3** | `FFND-05`, `FFND-12`, `FFND-10` | **P1/P2** | Frontend Eng | **กลาง (1 วัน):** เปลี่ยน `FrontdeskBoard` เป็น `@container` queries + `overflow-y-auto` + ใช้ `Sheet` บนมือถือ, ยุบ `OperationsShell` header เป็น 1 แถวที่ `lg:`, เพิ่ม Escape/outside-click ให้ `soundMenu` | กลาง — ต้องตรวจภาพจริงบน 390px และ 1024×768 ทั้ง `/frontdesk` และ `/dashboard/tables` | `git revert` 3 คอมโพเนนต์ layout |
| **4** | `FFND-06`, `FFND-11` | **P1/P2** | Frontend Eng | **ต่ำ (0.5 วัน):** เพิ่ม `app/error.tsx`, `global-error.tsx`, `not-found.tsx`, `robots.ts`, `sitemap.ts`, และ `metadata` รายกลุ่ม route | ต่ำ — ไฟล์ใหม่แบบ additive ไม่กระทบ route logic | ลบไฟล์ convention ใหม่ / revert `layout.tsx` |
| **5** | `FFND-09`, `FFND-13`, `FFND-16` | **P2** | Frontend Eng | **ต่ำ (0.5–1 วัน):** Singleton `AudioContext` + `useRef` สำหรับ sound prefs, แยก `useSlugAvailability` ให้ `onboarding`, cleanup timer ใน `settings` + `router.refresh()`, แก้ render-phase `setSelected` | ต่ำ–กลาง — ต้องรัน `npm test` (465+ tests) ยืนยันไม่กระทบ polling/slug tests | `git revert` hook/page เฉพาะจุด |
| **6** | `FFND-07`, `FFND-08`, `FFND-14` | **P2** | Frontend Perf | **กลาง (1–2 วัน):** แปลงฟอนต์เป็น `.woff2` ตัด `Light`/`Black`, เปิด `remotePatterns` สำหรับ `*.supabase.co` + `next/image`, เพิ่ม `next/dynamic` สำหรับ modals/QR/chatbot, ลบ `public/*.svg` | กลาง — ต้องทดสอบโหลดรูปจาก Supabase จริงและตรวจ CSP `img-src` | Revert `next.config.ts` & font imports |
| **7** | `FFND-18`, `FFND-17`, `FFND-19`, `FFND-15` | **P2** | Frontend Eng | **กลาง–สูง (2–3 วัน):** รีแฟกเตอร์ `EditMenuItemModal` เป็น shadcn, ลบ ~145L Stitch CSS & 12 dead animations, ลบ dead UI (`tabs`, `ServiceRequestBoard`, `TableCardsSkeleton`), แยก 912L customer monolith | กลาง — ต้องอัปเดตเทสต์ที่อ้าง `ServiceRequestBoard`/`TableCardsSkeleton` | แยกทำเป็น PR ย่อยทีละโมดูลเพื่อ revert ราย PR ได้ |
| **8** | `FFND-20`, `FFND-21` | **P3** | Frontend Eng | **ต่ำ (0.25 วัน):** แปล SR/alt เป็นไทย, แก้ราคาชาไทยเดโม, ปรับ SVG chart ไม่ให้วงกลมบิดเบี้ยว | ต่ำมาก | `git revert` รายบรรทัด |

---

## 9. ความเห็นด้านการออกแบบและข้อเสนอแนะเพิ่มเติม (Separate Design Opinions & Optional Suggestions)

> ส่วนนี้**แยกออกจากข้อบกพร่องที่ยืนยันแล้ว (`FFND-*`)** และ**ไม่ถูกหักคะแนน**ใน SCORING RULES v3

1. **Unused `sidebar_state` Cookie Hardening (`FE25`):** [components/ui/sidebar.tsx:86](file:///c:/project_scansip/components/ui/sidebar.tsx#L86) เขียน `document.cookie = "sidebar_state=..."` โดยไม่ระบุ `SameSite=Lax` (และ `Secure` บน HTTPS) ทั้งที่ `SidebarProvider` ไม่เคยอ่านคุกกี้นี้กลับมาเป็นค่าเริ่มต้น — แนะนำให้ลบบรรทัดเขียนคุกกี้ออก หรืออ่านค่าอย่างปลอดภัยพร้อมตั้ง `SameSite=Lax` (หรือใช้ `localStorage` แทน).
2. **CSP `script-src 'unsafe-inline'` Nonce Upgrade (`FE25`):** ปัจจุบัน [next.config.ts:12](file:///c:/project_scansip/next.config.ts#L12) ใช้ `'unsafe-inline'` เพื่อรองรับ `themeInitScript` และ Next.js hydration scripts — ในอนาคตหากต้องการยกระดับ CSP สามารถเปลี่ยนไปใช้ per-request nonce ผ่าน `proxy.ts` ได้ (แลกกับการปิด static caching บางส่วน).
3. **Mobile Navigation บนหน้าแรก `/` (`FE09`):** ปัจจุบันลิงก์ anchor (`ทำงานยังไง`, `ร้านได้อะไร`, `คำถาม`) ถูกซ่อนด้วย `hidden md:flex` บนมือถือ (`app/page.tsx:271`) ซึ่งสอดคล้องกับหน้าสั้นที่เลื่อนอ่านลงมาได้ แต่สามารถเพิ่มแถบลิงก์ย่อยแนวนอนหรือเมนูย่อบนมือถือได้หากเจ้าของร้านมักข้ามไปดู FAQ ทันที.
4. **ปุ่มสลับธีมบนหน้าลูกค้า (`FE06`):** ปัจจุบันหน้าลูกค้า `/r/[storeSlug]/table/[tableNumber]` ใช้ธีม `.landing` ตามค่า OS/localStorage โดยไม่มี `ThemeToggle` ใน header (เพื่อลดความรกบนมือถือ) — เป็นการตัดสินใจที่สมเหตุสมผล แต่หากพบลูกค้าในร้านแสงสลัวต้องการสลับเอง สามารถวางปุ่มไว้ใน footer หรือเมนูย่อยได้.
5. **Interactive Tooltip บนกราฟ 7 วันหน้าแดชบอร์ด (`FE11`):** หน้า `/dashboard/reports` มีกราฟแท่งที่รองรับ hover/focus แสดงยอดเงินรายวันได้ดีมากแล้ว การเพิ่มความสามารถเดียวกันให้กราฟเส้น 7 วันบน `/dashboard` จะช่วยให้เจ้าของร้านอ่านตัวเลขรายวันได้ทันทีโดยไม่ต้องกดเข้าไปหน้ารายงาน.

---

## 10. ข้อจำกัดและขั้นตอนการตรวจยืนยันรอบถัดไป (Limitations & Next Verification Steps)

### ข้อจำกัดของการตรวจรอบนี้
- **ไม่มีการแก้ไขไฟล์หรือรัน server ที่ใช้ live credentials:** เพื่อรักษาหลัก `AUDIT ONLY` อย่างสมบูรณ์ จึงไม่ได้รัน `next dev`/`next build` ใน workspace, ไม่ได้อ่าน `.env.local`, และไม่ได้ทดสอบกับ `https://project-scansip.vercel.app` (`FEV-16`).
- **ขาดเครื่องมือ E2E/Visual/Cross-Browser ในโปรเจกต์:** ไม่มี `playwright`, `lighthouse`, `firefox.exe`, หรือ WebKit runtime และไม่มี visual regression baseline ใน repo ทำให้ 11 Runtime Cases (`FE-C02`, `FE-C07`, `FE-C09`, `FE-C16`, `FE-C18`, `FE-C19`, `FE-C24`, `FE-C29`, `FE-C33`, `FE-C41`, `FE-C45`) ต้องบันทึกเป็น **`Blocked`** อย่างซื่อสัตย์ (คิดเป็น `24.25` จาก `100` คะแนนที่ยังไม่ประเมิน).

### ขั้นตอนการตรวจยืนยันรอบถัดไปเพื่อปลดล็อก 11 `Blocked` Cases
1. **ตั้ง Isolated Staging / Disposable Preview ด้วย Synthetic Seed Data:** รัน `npm run build && npm run start` บน staging/branch environment ที่แยกจาก production พร้อมข้อมูลจำลอง 15 โต๊ะ + เมนูภาษาไทยชื่อยาว (`40–80` ตัวอักษร) + รายการที่มีรูปและไม่มีรูป.
2. **รัน Playwright + `@axe-core/playwright` (Chromium + Firefox + WebKit):**
   - จับภาพและตรวจ `document.documentElement.scrollWidth <= window.innerWidth` ที่ความกว้าง Basic (`375×812`, `768×1024`, `1440×900`) และ Extended (`320×568`, `390×844`, `1024×768`, `1280×800`) ทั้ง Light/Dark และ `prefers-reduced-motion: reduce` (`FE-C02`, `FE-C07`, `FE-C09`, `FE-C16`, `FE-C18`).
   - ทดสอบ End-to-End Critical Journey ของลูกค้าด้วยคีย์บอร์ดและ touch emulation พร้อมข้อความไทยยาว + จำลอง network offline/504/retry + ตรวจ zero console errors / unhandled rejections (`FE-C29`, `FE-C45`).
   - ทดสอบ WCAG 1.4.4 Resize Text 200% แยกจาก 1.4.10 Reflow `320 CSS px` + ตรวจ NVDA/VoiceOver (`FE-C24`).
   - บันทึกชุดภาพที่ผ่านการอนุมัติเป็น Visual Regression Baseline (`FE-C19`).
3. **รัน Lighthouse & Chrome DevTools Performance/Memory Trace:** วัด LCP, FCP, CLS, TTFB, TBT, local interaction latency, และ heap snapshot หลังเปิดหน้า `/frontdesk` และ `/kitchen` polling ต่อเนื่อง 15–30 นาที (`FE-C33`, `FE-C41`).

---

## 11. การตรวจสอบความถูกต้องของตัวเลขและสถานะไฟล์ (Reconciliation & Integrity Check)

- **Case IDs:** `FE-C01`–`FE-C47` รวม **47** Case ID ไม่ซ้ำกัน (`45` Applicable + `2` N/A: `FE-C46`, `FE-C47`).
- **Status Reconciliation:** `Pass (13) + Fail (21) + Blocked (11) + Not tested (0) = 45 Applicable`; `+ N/A (2) = 47 Total`.
- **Execution Coverage:** `(13 + 21) / 45 = 34 / 45 = 75.6%`.
- **Finding IDs:** `FFND-01`–`FFND-21` รวม **21** Findings (`0 P0`, `6 P1`, `13 P2`, `2 P3`), ผูก **1-to-1** กับ `21 Fail` Cases (ไม่มีการหักคะแนนซ้ำ).
- **Scoring Rules v3 Reconciliation:**
  - ผลรวมน้ำหนัก 11 หมวด = `15 + 10 + 10 + 10 + 10 + 10 + 10 + 10 + 5 + 5 + 5 = 100`.
  - ผลรวม Earned exact = `3.00 + 0 + 6.00 + 2.00 + 0 + 6.00 + 2.50 + 5.00 + 0 + 2.50 + 1.25 = 28.25` → ปัด 1 ตำแหน่ง **`28.3`**.
  - ผลรวม Evaluated Max exact = `12.00 + 5.00 + 10.00 + 4.00 + 8.00 + 8.00 + 7.50 + 10.00 + 5.00 + 2.50 + 3.75 = 75.75` → ปัด 1 ตำแหน่ง **`75.8`**.
  - ผลรวม Unscored (`Blocked`) = `3.00 + 5.00 + 0 + 6.00 + 2.00 + 2.00 + 2.50 + 0 + 0 + 2.50 + 1.25 = 24.25` (`75.75 + 24.25 = 100.00`).
- **Privacy & Secret Check:** ไม่มีการอ่าน `.env.local` ไม่มี credentials, cookies, tokens, หรือข้อมูลส่วนบุคคล/อีเมลจริงในรายงาน.
- **Workspace Integrity:** คงไฟล์ซอร์ส การตั้งค่า dependencies และรายงานก่อนหน้าทั้งหมดไว้ครบถ้วน โดยบันทึกเพิ่มเฉพาะไฟล์ [FRONTEND-AUDIT.md](file:///c:/project_scansip/FRONTEND-AUDIT.md) นี้เท่านั้น.
