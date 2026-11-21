# Landing Redesign ("เมนูกระดาษ") Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** เขียนหน้าแรก `app/page.tsx` ใหม่เป็นแนว "เมนูกระดาษ" พร้อมโหมดมืดสีกาแฟคั่ว โดยไม่กระทบหน้าอื่น

**Architecture:** ตัวแปรสีชุดใหม่อยู่ใต้ class `.landing` (และ `.dark .landing`) ใน `app/globals.css` · ฟอนต์หัวข้อ Noto Serif Thai โหลดด้วย `next/font/local` ใน `app/page.tsx` · logic เช็กผู้ใช้/ร้านคงเดิม

**Tech Stack:** Next.js 16.4.6 (App Router, server component), Tailwind v4, shadcn (base-ui) Accordion, `node --test` + `tests/helpers.mjs` fixture

**Spec:** `docs/superpowers/specs/2026-11-21-landing-redesign-design.md`

## Global Constraints
- แตะได้แค่ `app/page.tsx`, `app/globals.css` (เพิ่มบล็อก `.landing` เท่านั้น), `app/fonts/noto-serif-thai/*`, `tests/landing-page.test.mjs`
- ห้ามแก้ `:root` / `.dark` เดิม
- สีสว่าง: bg `#f4ecdf` · ink `#2b1d12` · muted `#5a4636` · accent `#a4532a` · mark `#e9b98f` · card `#fffaf2` · card-rule `#d8c6ad`
- สีมืด: bg `#1a110a` · ink `#f3e6d3` · muted `#c9b49c` · accent `#eba66d` · card `#2c1d12`
- ห้ามมี `emerald`, `bg-gradient`, `backdrop-blur`, `CheckCircle2`, คำว่า `ฟรี`, เมนู `ราคา` ในหน้าแรก
- ข้อเท็จจริง: QR แยกตามรอบโต๊ะ (พนักงานเปิดรอบ), `MIN_TABLE_COUNT`–`MAX_TABLE_COUNT` โต๊ะ, PromptPay เมื่อร้านตั้งค่า, AI ต้องตั้งค่าก่อน, เพิ่มพนักงานด้วยอีเมล Google
- CTA: ไม่ล็อกอิน → `/owner/login` "เริ่มต้นใช้งาน" · ล็อกอินไม่มีร้าน → `/workspace` · มีร้าน → `/owner/dashboard`

## Review Focus
1. ผู้ใช้ล็อกอินแล้ว → ปุ่มหลักต้องพาไปแดชบอร์ด ไม่ใช่หน้า login (เทสต์ใน Task 2)
2. ไม่ได้ตั้งค่า Supabase env → หน้ายัง render ได้ ไม่ throw (เทสต์ใน Task 2)
3. จอมือถือ 375px → การ์ดเมนูอยู่ใต้หัวข้อ ไม่ล้นแนวนอน (เช็กด้วย screenshot ใน Task 3)
4. โหมดมืด → ตัวหนังสือทุกส่วนอ่านได้ ไม่มีสีเข้มบนพื้นเข้ม (screenshot ใน Task 3)
5. หน้าอื่น (เช่น `/owner/login`) หน้าตาไม่เปลี่ยน (screenshot ใน Task 3)

---

### Task 1: ฟอนต์และตัวแปรสีเฉพาะหน้าแรก

**Files:**
- Create: `app/fonts/noto-serif-thai/NotoSerifThai-Variable.ttf`, `app/fonts/noto-serif-thai/OFL.txt`
- Modify: `app/globals.css` (ต่อท้ายไฟล์)
- Test: `tests/landing-page.test.mjs`

**Interfaces:**
- Produces: class `.landing` ที่ตั้ง CSS vars `--l-bg --l-ink --l-muted --l-accent --l-mark --l-card --l-card-rule --l-card-shadow --l-rule --l-btn --l-btn-ink`, พื้นหลัง texture/แสง, และ utility `.font-display { font-family: var(--font-serif-thai), serif }`

- [ ] **Step 1: เทสต์** `"landing theme tokens are scoped to .landing with spec colors"` — อ่าน `app/globals.css`, assert มีบล็อก `.landing {` ที่มีค่า light ทั้งหมดใน Global Constraints และ `.dark .landing {` ที่มีค่า dark ทั้งหมด; assert บล็อก `:root` เดิมไม่มี `#f4ecdf`
- [ ] **Step 2:** `npm test` → FAIL (ไม่มี `.landing`)
- [ ] **Step 3:** ดาวน์โหลด `NotoSerifThai[wdth,wght].ttf` + `OFL.txt` จาก `github.com/google/fonts/ofl/notoserifthai` ลง `app/fonts/noto-serif-thai/`; เพิ่มบล็อก CSS ตามด้านบน
- [ ] **Step 4:** `npm test` → PASS
- [ ] **Step 5:** commit `"เพิ่มฟอนต์และธีมสีสำหรับหน้าแรก"`

### Task 2: เขียนหน้าแรกใหม่

**Files:**
- Modify: `app/page.tsx` (เขียนส่วน JSX ใหม่ทั้งหมด; คง `metadata` และ logic หา `primaryCtaHref/primaryCtaText` บรรทัด 74–111)
- Test: `tests/landing-page.test.mjs`

**Interfaces:**
- Consumes: `.landing`, `.font-display`, vars `--l-*` จาก Task 1
- Produces: `export default async function HomePage()` (เหมือนเดิม); root element มี class `landing` และ `${notoSerifThai.variable}`; `const notoSerifThai = localFont({ src: "./fonts/noto-serif-thai/NotoSerifThai-Variable.ttf", weight: "100 900", variable: "--font-serif-thai", display: "swap" })`

- [ ] **Step 1: เทสต์** (render ด้วย `fixture(role, { "next/link": {default:"Link"}, "next/font/local": {default: () => ({ variable: "font-serif-thai" })}, "@/components/theme-toggle": {ThemeToggle:"ThemeToggle"}, ...ui mocks })`, ขยาย function component ภายในด้วยการเรียกเป็นฟังก์ชัน แล้วรวม text + className):
  - `"anonymous visitor sees start CTA to owner login"` — role `"anonymous"`: มี Link `href="/owner/login"` ที่ข้อความ "เริ่มต้นใช้งาน"
  - `"owner with store gets dashboard CTA"` — role `"owner"` (fixture มีร้าน `ownerId: "owner"`): มี Link `href="/owner/dashboard"`
  - `"page renders without Supabase env"` — ลบ `NEXT_PUBLIC_SUPABASE_URL` ชั่วคราว: render ได้และ CTA เป็น `/owner/login`
  - `"copy states real facts and no template tells"` — text มี "รอบโต๊ะ", "PromptPay" หรือ "พร้อมเพย์", ตัวเลข `MIN_TABLE_COUNT` และ `MAX_TABLE_COUNT`; text ไม่มี "ฟรี", nav ไม่มี "ราคา"; className รวมไม่มี `emerald`, `bg-gradient`, `backdrop-blur`; root className มี `landing`
  - `"has every section anchor"` — มี id `how-it-works`, `features`, `faq`
- [ ] **Step 2:** `npm test` → FAIL
- [ ] **Step 3:** เขียน JSX ใหม่ตามโครงใน spec (Header · Hero + การ์ดเมนู · ตัวอย่างมือถือ+ใบออเดอร์ · ความสามารถ 6 ข้อแบบรายการ · ขั้นตอน 1 2 3 · FAQ ใช้ Accordion เดิม · ปิดท้าย · Footer) ใช้สีผ่าน `var(--l-*)` เท่านั้น; มือถือ: grid เป็นคอลัมน์เดียว การ์ดอยู่ใต้หัวข้อ; ลบ import ที่ไม่ใช้
- [ ] **Step 4:** `npm test` → PASS ทั้งไฟล์ และเทสต์อื่นยังผ่าน
- [ ] **Step 5:** commit `"ออกแบบหน้าแรกใหม่แนวเมนูกระดาษ พร้อมโหมดมืด"`

### Task 3: ตรวจรับ

- [ ] **Step 1:** `npm run lint` → ไม่มี error ใหม่ใน `app/page.tsx`
- [ ] **Step 2:** `npm run build` → ผ่าน
- [ ] **Step 3:** screenshot `/` ที่ 1280px และ 375px ทั้งสว่าง/มืด (ตั้ง localStorage theme) + `/owner/login` เทียบก่อน/หลัง → ตรง Review Focus 3–5
- [ ] **Step 4:** แก้สิ่งที่เจอ แล้ว commit ถ้ามีการแก้
