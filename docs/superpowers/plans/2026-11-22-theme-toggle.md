# Theme Toggle (ปุ่มกลม พระอาทิตย์→พระจันทร์) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** เปลี่ยน `ThemeToggle` เป็นปุ่มวงกลม 44px ที่ไอคอนหมุนและแปลงจากพระอาทิตย์เป็นพระจันทร์พร้อมวงแหวนกระเพื่อมตอนกด ใช้ได้ทั้ง 9 จุดเดิม

**Architecture:** markup อยู่ใน `components/theme-toggle.tsx` (SVG เขียนเอง ใช้ `<mask>` กัดดวง, id จาก `useId`) · หน้าตาและอนิเมชันอยู่ในบล็อก `.theme-toggle` ใน `app/globals.css` ผูกกับ `.dark` บน `<html>` · transition เปิดหลัง mount ผ่าน `data-ready` เพื่อไม่ให้เล่นตอนโหลด · วงแหวนเป็น `<span>` ที่ remount ด้วย `key` ทุกครั้งที่กด

**Tech Stack:** Next.js 16.4.6, React 19 client component, Tailwind v4 (`@custom-variant dark`), `node --test` + `tests/helpers.mjs` fixture

**Spec:** `docs/superpowers/specs/2026-11-22-theme-toggle-design.md`

## Global Constraints
- ห้ามแก้ `ThemeController`, `getPreference`, `applyTheme`, `subscribe`, `getSnapshot`, `THEME_STORAGE_KEY`, event `scansip-theme-change`
- prop คงเดิม: `ThemeToggle({ className = "" }: { className?: string })`
- ขนาดปุ่ม `size-11` (44px), `rounded-full`, `shrink-0`
- คง `type="button"`, `aria-label`/`title` = `"เปลี่ยนเป็นโหมดสว่าง"` (มืด) / `"เปลี่ยนเป็นโหมดมืด"` (สว่าง), `aria-pressed={theme === "dark"}`
- สี: พื้น `var(--l-card, var(--background))` · ขอบ `var(--l-card-rule, var(--border))` · ไอคอน `currentColor` · วงแหวน `var(--l-accent, var(--primary))`
- อนิเมชันทั้งหมดอยู่ใต้ `@media (prefers-reduced-motion: no-preference)`; ใช้ `transform`/`opacity` เท่านั้น (ไม่ใช้ CSS `r`/`cx` เพราะ Safari)
- ตัวเลขเป็นเลขอารบิก

## Review Focus
1. โหลดหน้าครั้งแรกในโหมดมืด → ไอคอนเป็นพระจันทร์ทันที ไม่หมุน (เช็กด้วย screenshot ทันทีหลังโหลดใน Task 2)
2. หลายปุ่มในหน้าเดียว → mask id ไม่ชนกัน (เทสต์ "mask id is unique per instance" ใน Task 1)
3. เปิด reduced-motion → ไม่มี transition/animation (เทสต์ CSS ใน Task 1)
4. หน้า dashboard (ธีม shadcn ไม่มี `--l-*`) → ปุ่มมีพื้นและขอบมองเห็นได้ (screenshot ใน Task 2)
5. กดรัวๆ → วงแหวนเล่นใหม่ทุกครั้ง ไอคอนจบตรงกับธีม (เช็กด้วยมือ/Playwright ใน Task 2)

---

### Task 1: ปุ่มใหม่ + สไตล์

**Files:**
- Modify: `components/theme-toggle.tsx:57-73` (เฉพาะ `ThemeToggle`)
- Modify: `app/globals.css` (ต่อท้ายไฟล์ บล็อก `.theme-toggle`)
- Test: `tests/theme-toggle.test.mjs` (ใหม่)

**Interfaces:**
- Produces: `<button class="theme-toggle ...">` มี `data-ready` (`"true"` หลัง mount), ลูก `<svg class="theme-toggle-icon">` ที่มี `<mask id={id}>`, `circle.theme-toggle-core` (r=9, `mask="url(#id)"`), `circle.theme-toggle-bite` (ใน mask, r=8, cx=19, cy=6), `g.theme-toggle-rays`; และ `<span class="theme-toggle-ring">` เมื่อกดแล้วอย่างน้อย 1 ครั้ง (key = จำนวนครั้งที่กด)

- [ ] **Step 1: เทสต์** (render ผ่าน `fixture("anonymous", { react: mock })` โดย mock `useSyncExternalStore: () => theme`, `useId: () => ":r1:"`, `useState`, `useEffect`)
  - `"toggle is a round 44px button with theme-aware label"` — `type === "button"`, className มี `theme-toggle`, `size-11`, `rounded-full`; theme light → `aria-label` `"เปลี่ยนเป็นโหมดมืด"`, `aria-pressed === false`; theme dark → `"เปลี่ยนเป็นโหมดสว่าง"`, `aria-pressed === true`; `title === aria-label`
  - `"icon draws sun core, bite mask and rays"` — มี `mask` id `:r1:` (หรือที่ทำให้ปลอดภัยใน url), `circle` className `theme-toggle-core` ที่ `mask` อ้าง id เดียวกัน, `circle.theme-toggle-bite`, `g.theme-toggle-rays`; svg มี `aria-hidden`
  - `"mask id is unique per instance"` — render 2 ครั้งด้วย `useId` คืน `":r1:"` แล้ว `":r2:"` → id ไม่ซ้ำ
  - `"click persists and applies the opposite theme"` — stub `document.documentElement.classList`, `localStorage`, `window.dispatchEvent`; เรียก `onClick` ตอน light → `localStorage["scansip-theme"] === "dark"` และ toggle `dark` เป็น true
  - `"styles respect reduced motion and fall back outside landing"` — อ่าน `app/globals.css`: มี `.theme-toggle` ที่ใช้ `var(--l-card, var(--background))`, `var(--l-card-rule, var(--border))`; ทุก `transition`/`animation` ของ `.theme-toggle` อยู่ในบล็อก `@media (prefers-reduced-motion: no-preference)`; มี selector `.dark .theme-toggle`; transition อยู่ใต้ `[data-ready="true"]`
- [ ] **Step 2:** `node --test tests/theme-toggle.test.mjs` → FAIL
- [ ] **Step 3:** เขียน `ThemeToggle` ใหม่: `<button>` ธรรมดา (ไม่ใช้ shadcn `Button`) + `focus-visible:ring-[3px] focus-visible:ring-ring/50 outline-none`; `useState(false)` ready → `useEffect` ตั้ง true; `useState(0)` pulse → เพิ่มใน onClick; ลบ import `Moon`, `Sun`, `Button` ที่ไม่ใช้
- [ ] **Step 4:** เขียน CSS: สถานะสว่าง core `scale(.55)`, bite `translate(11px,-12px)`, rays ปกติ · `.dark` core `scale(1)`, bite `translate(0,0)`, rays `rotate(90deg) scale(.4)` opacity 0, icon `rotate(360deg)` · transform-origin กลาง viewBox (`12px 12px`, `transform-box: view-box`) · transition ~0.5–0.6s (icon ใช้ easing เด้ง) · ring keyframe opacity .7→0, scale 1→1.8 ใน .6s · `:active` scale .92
- [ ] **Step 5:** `npm test` → PASS ทั้งหมด (รวมเทสต์เดิมที่ mock `ThemeToggle`)
- [ ] **Step 6:** commit `"เปลี่ยนปุ่มสลับโหมดเป็นปุ่มกลมพร้อมอนิเมชันพระอาทิตย์เป็นพระจันทร์"`

### Task 2: ตรวจรับ

- [ ] **Step 1:** `npx eslint components/theme-toggle.tsx` → ไม่มี error
- [ ] **Step 2:** Playwright: screenshot ปุ่มใน `/`, `/owner/login` และหน้าที่ใช้ธีม shadcn (`/access-denied` ถ้า dashboard ต้องล็อกอิน) ทั้งสว่าง/มืด ที่ 1280px และ 375px; screenshot ทันทีหลังโหลดโหมดมืด (Review Focus 1); กดปุ่ม 3 ครั้งติดกันแล้วธีมสุดท้ายต้องเป็นมืดและไอคอนเป็นพระจันทร์; เปิด `reducedMotion: "reduce"` แล้ว computed `transition-duration` ของ core = `0s`
- [ ] **Step 3:** หยุด dev → `npm run build` ผ่าน → เปิด dev กลับ
- [ ] **Step 4:** แก้สิ่งที่เจอ แล้ว commit ถ้ามีการแก้
