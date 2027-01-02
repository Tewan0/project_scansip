import Link from "next/link";
import type { ReactNode } from "react";
import { eq } from "drizzle-orm";
import { ThemeToggle } from "@/components/theme-toggle";
import { notoSerifThai } from "@/app/fonts/serif-thai";
import { createClient } from "@/utils/supabase/server";
import { db } from "@/db";
import { stores } from "@/db/schema";
import { MIN_TABLE_COUNT, MAX_TABLE_COUNT } from "@/lib/table-settings";
import {
  Accordion,
  AccordionItem,
  AccordionTrigger,
  AccordionContent,
} from "@/components/ui/accordion";

export const metadata = {
  title: { absolute: "ScanSip - สั่งอาหารผ่าน QR และจัดการร้าน" },
  description:
    "ระบบสั่งอาหารผ่าน QR ตามรอบโต๊ะสำหรับคาเฟ่ ลูกค้าสั่งเองจากโต๊ะ ออเดอร์ส่งตรงถึงบาร์ จัดการเมนู บิล และยอดขายได้ในที่เดียว",
  alternates: { canonical: "/" },
  openGraph: {
    type: "website",
    locale: "th_TH",
    siteName: "ScanSip",
    title: "ScanSip - สั่งอาหารผ่าน QR และจัดการร้าน",
    description:
      "ระบบสั่งอาหารผ่าน QR ตามรอบโต๊ะสำหรับคาเฟ่ ลูกค้าสั่งเองจากโต๊ะ ออเดอร์ส่งตรงถึงบาร์ จัดการเมนู บิล และยอดขายได้ในที่เดียว",
    url: "/",
  },
};

const MENU_TODAY = [
  { name: "Dirty Coffee", price: 85 },
  { name: "ลาเต้มะพร้าว", price: 90 },
  { name: "ครัวซองต์อัลมอนด์", price: 75 },
  { name: "ชาไทยเย็น", price: 65 },
];

const CART = [
  { name: "Dirty Coffee", note: "หวานน้อย", qty: 1, price: 85 },
  { name: "ครัวซองต์อัลมอนด์", note: "อุ่นร้อน", qty: 1, price: 75 },
  { name: "ชาไทยเย็น", note: "ไม่ใส่น้ำแข็ง", qty: 1, price: 65 },
];

const TICKETS = [
  { no: "0142", time: "14:02", table: 3, items: [["Dirty Coffee", 1], ["ครัวซองต์", 2]], note: "หวานน้อย", status: "รอทำ" },
  { no: "0143", time: "14:04", table: 7, items: [["ลาเต้เย็น", 2]], note: null, status: "กำลังทำ" },
  { no: "0144", time: "14:05", table: 1, items: [["ชาไทย", 1]], note: "ไม่ใส่น้ำแข็ง", status: "รอเสิร์ฟ" },
] as const;

const FEATURES = [
  {
    title: "QR แยกตามรอบโต๊ะ",
    body: (
      <>
        เปิดโต๊ะทีไรได้ QR ใหม่ของรอบนั้น ทุกคนในโต๊ะสแกนสั่งเพิ่มเข้าบิลเดียวกันได้ ปิดโต๊ะแล้ว QR เดิมหมดอายุเอง
        ตั้งได้ {MIN_TABLE_COUNT}–{MAX_TABLE_COUNT} โต๊ะต่อร้าน
      </>
    ),
  },
  {
    title: "ออเดอร์ถึงบาร์พร้อมโน้ต",
    body: "หน้าครัวดึงออเดอร์ใหม่ให้เป็นระยะ กดเริ่มทำ กดเสร็จ แล้วหน้าร้านยืนยันว่าเสิร์ฟแล้ว สถานะอาหารแยกจากสถานะรับเงิน",
  },
  {
    title: "แก้เมนูได้จากมือถือ",
    body: "เพิ่ม ลบ ปรับราคา หรือปิดเมนูที่ของหมดได้ทันที ขึ้นราคาเมื่อไหร่ก็ไม่ต้องพิมพ์เล่มเมนูใหม่",
  },
  {
    title: "ยอดขายและเมนูขายดี",
    body: "เลือกช่วงวันที่ ดูยอดขาย กราฟ และเมนูที่ขายดีที่สุด ส่งออกเป็นไฟล์ CSV ไปเปิดใน Excel ต่อได้",
  },
  {
    title: "แบ่งหน้าที่ให้ทีม",
    body: "เพิ่มพนักงานด้วยอีเมล Google แล้วเลือกว่าใครดูแลหน้าร้าน ใครอยู่ครัว แต่ละคนเห็นเฉพาะงานของตัวเอง",
  },
  {
    title: "ผู้ช่วยแนะนำเมนู",
    body: "ลูกค้าถามหาเมนูตามรสนิยมหรืองบได้จากหน้าสั่งอาหาร โดยอ้างอิงเมนูที่ร้านเปิดขาย ต้องตั้งค่าบริการ AI ก่อนใช้งาน",
  },
];

const STEPS = [
  { mark: "1", title: "ตั้งร้าน", body: "ลงทะเบียนร้านด้วยบัญชี Google แล้วใส่เมนู ราคา รูป และหมวดหมู่" },
  { mark: "2", title: "เปิดรอบโต๊ะ", body: "ลูกค้านั่งปุ๊บ พนักงานเปิดรอบโต๊ะแล้วให้สแกน QR ของรอบนั้น ใช้ได้ 24 ชั่วโมง หรือจนกว่าจะปิดโต๊ะ" },
  { mark: "3", title: "ทำ เสิร์ฟ เก็บเงิน", body: "บาร์ทำตามออเดอร์ หน้าร้านเสิร์ฟและรับเงินสดหรือพร้อมเพย์ ตรวจยอดโอนเองแล้วปิดโต๊ะ" },
];

const FAQ = [
  {
    q: "ลูกค้าต้องโหลดแอปไหม?",
    a: "ไม่ต้อง ลูกค้าสแกน QR ของรอบโต๊ะแล้วเปิดในเบราว์เซอร์ได้เลย เลือกเมนู ใส่จำนวน เขียนโน้ต แล้วกดส่ง ตอนนี้ยังไม่มีตัวเลือกท็อปปิ้งที่บวกราคาเพิ่มให้อัตโนมัติ",
  },
  {
    q: "ตั้งได้กี่โต๊ะ แล้ว QR ใช้ซ้ำได้ไหม?",
    a: (
      <>
        ตั้งได้ {MIN_TABLE_COUNT}–{MAX_TABLE_COUNT} โต๊ะต่อร้าน QR ใช้ได้เฉพาะรอบที่เปิดอยู่สูงสุด 24 ชั่วโมง พอปิดโต๊ะหรือครบเวลา QR เดิมก็หมดอายุ
        รอบต่อไปจะได้ QR ใหม่ เลยไม่ควรพิมพ์ QR ของรอบใดรอบหนึ่งไปติดโต๊ะถาวร
      </>
    ),
  },
  {
    q: "รับเงินและเช็กยอดโอนยังไง?",
    a: "ถ้าร้านตั้งหมายเลขพร้อมเพย์ไว้ ระบบจะแสดงยอดบิลพร้อม QR พร้อมเพย์ ลูกค้าควรเช็กยอดกับพนักงานก่อนโอน และพนักงานต้องดูเงินเข้าบัญชีร้านแล้วกดยืนยันเอง ระบบยังไม่ตรวจสลิปอัตโนมัติ ส่วนเงินสดกรอกยอดที่รับมาเพื่อคิดเงินทอนได้",
  },
  {
    q: "แบ่งหน้าที่พนักงานได้ไหม?",
    a: "ได้ เพิ่มทีมด้วยอีเมล Google แล้วแบ่งเป็นหน้าร้านหรือครัว เจ้าของร้านดูยอดขายกับการตั้งค่า และเข้าไปช่วยได้ทั้งสองฝั่ง",
  },
  {
    q: "ผู้ช่วยแนะนำเมนูใช้ได้ทันทีไหม?",
    a: "ต้องตั้งค่าบริการ AI ก่อน และอาจมีค่าใช้จ่ายตามผู้ให้บริการ ผู้ช่วยแค่แนะนำ ลูกค้ายังเลือกและกดส่งออเดอร์เอง ถ้า AI ยังไม่พร้อม ลูกค้าก็สั่งจากเมนูได้ตามปกติ",
  },
];

const baht = (value: number) => `฿${value.toLocaleString("th-TH")}`;

function QrPattern({ className = "" }: { className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={`block border-4 border-[var(--l-card)] outline outline-1 outline-[var(--l-ink)] ${className}`}
      style={{
        background:
          "conic-gradient(var(--l-ink) 25%, transparent 0 50%, var(--l-ink) 0 75%, transparent 0) 0 0 / 25% 25%",
      }}
    />
  );
}

function MenuCard() {
  return (
    <div className="relative mx-auto w-full max-w-sm rotate-[1.2deg] border border-[var(--l-card-rule)] bg-[var(--l-card)] px-6 py-6 shadow-[6px_8px_0_var(--l-card-shadow)]">
      <p className="font-display text-center text-lg font-bold tracking-[0.06em]">เมนูวันนี้</p>
      <p className="mt-1 text-center text-xs text-[var(--l-muted)]">โต๊ะ 05 · สแกน QR ของรอบนี้เพื่อสั่ง</p>
      <ul className="mt-5 space-y-2.5 text-[15px]">
        {MENU_TODAY.map((item) => (
          <li key={item.name} className="flex items-end">
            <span>{item.name}</span>
            <span className="landing-leader" aria-hidden="true" />
            <span className="tabular-nums">{item.price}</span>
          </li>
        ))}
      </ul>
      <div className="mt-6 flex items-center justify-between gap-4 text-xs text-[var(--l-muted)]">
        <span>จ่ายเงินสดหรือพร้อมเพย์ได้ที่เคาน์เตอร์</span>
        <QrPattern className="size-12 shrink-0" />
      </div>
    </div>
  );
}

function PhonePreview() {
  const total = CART.reduce((sum, item) => sum + item.price * item.qty, 0);
  return (
    <div className="mx-auto w-full max-w-[300px] rounded-[28px] border border-[var(--l-card-rule)] bg-[var(--l-card)] p-3 shadow-[6px_8px_0_var(--l-card-shadow)]">
      <div className="rounded-[20px] border border-[var(--l-rule)] px-4 pb-4 pt-5">
        <p className="font-display text-base font-bold">ร้านตัวอย่าง</p>
        <p className="text-xs text-[var(--l-muted)]">โต๊ะ 05 · กำลังสั่ง</p>
        <ul className="mt-4 divide-y divide-[var(--l-rule)] border-y border-[var(--l-rule)] text-sm">
          {CART.map((item) => (
            <li key={item.name} className="flex items-start justify-between gap-3 py-3">
              <span>
                <span className="block font-medium">{item.name}</span>
                <span className="block text-xs text-[var(--l-muted)]">โน้ต: {item.note}</span>
              </span>
              <span className="tabular-nums">{baht(item.price)}</span>
            </li>
          ))}
        </ul>
        <div className="mt-3 flex justify-between text-sm font-semibold">
          <span>รวม</span>
          <span className="tabular-nums">{baht(total)}</span>
        </div>
        <span className="mt-4 block rounded-md bg-[var(--l-btn)] py-2.5 text-center text-sm font-semibold text-[var(--l-btn-ink)]">
          ส่งออเดอร์ไปที่บาร์
        </span>
      </div>
    </div>
  );
}

function OrderTickets() {
  const tilt = ["rotate-[-1deg]", "rotate-[1.5deg] sm:translate-y-5", "rotate-[-0.5deg] sm:translate-y-1.5"];
  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
      {TICKETS.map((ticket, index) => (
        <div
          key={ticket.no}
          className={`border border-[var(--l-card-rule)] bg-[var(--l-card)] px-4 pb-5 pt-4 text-sm shadow-[4px_5px_0_var(--l-card-shadow)] ${tilt[index]}`}
        >
          <p className="font-mono text-xs text-[var(--l-muted)]">
            #{ticket.no} · {ticket.time}
          </p>
          <p className="font-display mt-1.5 text-2xl font-bold">โต๊ะ {ticket.table}</p>
          <ul className="mt-3 space-y-1">
            {ticket.items.map(([name, qty]) => (
              <li key={name} className="flex justify-between">
                <span>{name}</span>
                <span className="tabular-nums">×{qty}</span>
              </li>
            ))}
          </ul>
          {ticket.note ? <p className="mt-2 text-[var(--l-accent)]">“{ticket.note}”</p> : null}
          <p className="mt-3 inline-block border-t border-dashed border-[var(--l-rule)] pt-2 text-xs font-medium text-[var(--l-muted)]">
            {ticket.status}
          </p>
        </div>
      ))}
    </div>
  );
}

function SectionHeading({ kicker, title, children }: { kicker: string; title: string; children?: ReactNode }) {
  return (
    <div className="max-w-2xl">
      <p className="text-sm font-medium text-[var(--l-accent)]">{kicker}</p>
      <h2 className="font-display mt-2 text-balance text-3xl font-bold leading-snug sm:text-4xl">{title}</h2>
      {children ? <p className="mt-4 text-base leading-relaxed text-[var(--l-muted)]">{children}</p> : null}
    </div>
  );
}

export default async function HomePage() {
  const isConfigured = Boolean(
    process.env.NEXT_PUBLIC_SUPABASE_URL &&
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  );

  let user = null;
  let userStore = null;

  if (isConfigured) {
    try {
      const supabase = await createClient();
      const {
        data: { user: authUser },
      } = await supabase.auth.getUser();

      if (authUser) {
        user = authUser;
        const store = await db.query.stores.findFirst({
          where: eq(stores.ownerId, authUser.id),
        });
        if (store) {
          userStore = store;
        }
      }
    } catch {
      user = null;
      userStore = null;
    }
  }

  const primaryCtaHref = user
    ? userStore
      ? "/dashboard"
      : "/workspace"
    : "/owner/login";

  const primaryCtaText = user
    ? userStore
      ? "เข้าสู่แดชบอร์ดร้าน"
      : "เข้าสู่พื้นที่ทำงาน"
    : "เริ่มต้นใช้งาน";

  const primaryButton =
    "inline-flex h-12 items-center justify-center rounded-md bg-[var(--l-btn)] px-6 text-[15px] font-semibold text-[var(--l-btn-ink)] transition-opacity hover:opacity-90";

  return (
    <div className={`landing ${notoSerifThai.variable} flex min-h-dvh flex-col`}>
      <header className="landing-glow mx-auto w-full max-w-6xl px-5 pt-[env(safe-area-inset-top)] sm:px-8">
          <div className="flex min-h-16 items-center justify-between gap-2 border-b border-[var(--l-ink)]/80 py-2 sm:gap-4">
            <Link href="/" className="inline-flex min-h-11 shrink-0 items-center font-display text-xl font-bold">
              ScanSip
            </Link>
            <nav className="hidden items-center gap-6 text-sm text-[var(--l-muted)] md:flex">
              <a href="#how-it-works" className="inline-flex min-h-11 items-center hover:text-[var(--l-ink)]">ทำงานยังไง</a>
              <a href="#features" className="inline-flex min-h-11 items-center hover:text-[var(--l-ink)]">ร้านได้อะไร</a>
              <a href="#faq" className="inline-flex min-h-11 items-center hover:text-[var(--l-ink)]">คำถาม</a>
            </nav>
            <div className="flex items-center gap-2 sm:gap-3">
              <Link href={primaryCtaHref} className="inline-flex min-h-11 items-center text-xs font-semibold underline-offset-4 hover:underline sm:text-sm">
                {user ? primaryCtaText : "เข้าสู่ระบบ"}
              </Link>
              <ThemeToggle />
            </div>
          </div>
        </header>

        <main id="main-content" className="flex-1">
          <div className="landing-glow">
            <section className="mx-auto grid max-w-6xl items-center gap-12 px-5 pb-20 pt-12 sm:px-8 md:grid-cols-[1.25fr_1fr] md:pt-16">
              <div>
                <h1 className="font-display text-[1.75rem] font-bold leading-[1.3] min-[375px]:text-4xl sm:text-5xl">
                  ให้ลูกค้าสั่งจากโต๊ะ
                  <br />
                  คุณได้<span className="landing-mark">ชงกาแฟ</span>ต่อ
                </h1>
                <p className="mt-5 max-w-[32em] text-[17px] leading-[1.75] text-[var(--l-muted)]">
                  ลูกค้านั่งแล้ว เปิดรอบโต๊ะ ยื่น QR ให้สแกน เขาเลือกเมนูและเขียนโน้ตเอง <span className="whitespace-nowrap">ออเดอร์</span>ส่งตรงถึงบาร์
                  ไม่ต้องเดินจด และลูกค้าไม่ต้องโหลดแอป
                </p>
                <div className="mt-8 flex flex-wrap items-center gap-x-6 gap-y-4">
                  <Link href={primaryCtaHref} className={primaryButton}>
                    {primaryCtaText}
                  </Link>
                  <a href="#preview" className="inline-flex min-h-11 items-center text-[15px]">
                    <span className="border-b border-current pb-0.5">ดูหน้าที่ลูกค้าเห็น</span>
                  </a>
                </div>
              </div>
              <MenuCard />
            </section>
          </div>

      <section id="preview" className="scroll-mt-6 border-t border-[var(--l-rule)]">
        <div className="mx-auto max-w-6xl px-5 py-20 sm:px-8">
          <SectionHeading kicker="ตัวอย่าง" title="ลูกค้ากดส่งที่โต๊ะ บาร์เห็นทันที">
            โน้ตอย่าง “หวานน้อย” หรือ “ไม่ใส่น้ำแข็ง” ไปถึงคนชงครบ ไม่ต้องจำ ไม่ต้องตะโกนถามซ้ำ
          </SectionHeading>
          <div className="mt-12 grid items-start gap-10 lg:grid-cols-[300px_1fr] lg:gap-14">
            <div className="min-w-0">
              <p className="mb-4 text-sm text-[var(--l-muted)]">มือถือลูกค้า</p>
              <PhonePreview />
            </div>
            <div className="min-w-0">
              <p className="mb-4 text-sm text-[var(--l-muted)]">หน้าจอที่บาร์</p>
              <OrderTickets />
            </div>
          </div>
        </div>
      </section>

      <section id="features" className="scroll-mt-6 border-t border-[var(--l-rule)]">
        <div className="mx-auto max-w-6xl px-5 py-20 sm:px-8">
          <SectionHeading kicker="ร้านได้อะไร" title="ของที่ใช้จริงทุกวัน ตั้งแต่รับออเดอร์ถึงปิดโต๊ะ" />
          <dl className="mt-12 grid gap-x-14 md:grid-cols-2">
            {FEATURES.map((feature) => (
              <div key={feature.title} className="border-t border-[var(--l-rule)] py-6">
                <dt className="font-display text-lg font-bold">{feature.title}</dt>
                <dd className="mt-2 leading-relaxed text-[var(--l-muted)]">{feature.body}</dd>
              </div>
            ))}
          </dl>
        </div>
      </section>

      <section id="how-it-works" className="scroll-mt-6 border-t border-[var(--l-rule)]">
        <div className="mx-auto max-w-6xl px-5 py-20 sm:px-8">
          <SectionHeading kicker="ทำงานยังไง" title="สามขั้น เริ่มได้ในบ่ายเดียว" />
          <ol className="mt-12 grid gap-10 md:grid-cols-3">
            {STEPS.map((step) => (
              <li key={step.mark}>
                <span className="font-display block text-6xl font-bold leading-none text-[var(--l-accent)]" aria-hidden="true">
                  {step.mark}
                </span>
                <p className="font-display mt-4 text-xl font-bold">{step.title}</p>
                <p className="mt-2 leading-relaxed text-[var(--l-muted)]">{step.body}</p>
              </li>
            ))}
          </ol>
        </div>
      </section>

      <section id="faq" className="scroll-mt-6 border-t border-[var(--l-rule)]">
        <div className="mx-auto grid max-w-6xl gap-10 px-5 py-20 sm:px-8 md:grid-cols-[1fr_1.6fr]">
          <SectionHeading kicker="คำถาม" title="ที่เจ้าของร้านถามบ่อย" />
          <Accordion className="border-t border-[var(--l-rule)]">
            {FAQ.map((item, index) => (
              <AccordionItem key={item.q} value={`faq-${index}`} className="border-b border-[var(--l-rule)]">
                <AccordionTrigger className="py-5 text-base font-semibold">{item.q}</AccordionTrigger>
                <AccordionContent className="pb-5 text-[15px] leading-relaxed text-[var(--l-muted)]">
                  {item.a}
                </AccordionContent>
              </AccordionItem>
            ))}
          </Accordion>
        </div>
      </section>

      <section className="border-t border-[var(--l-rule)]">
        <div className="mx-auto max-w-6xl px-5 py-24 text-center sm:px-8">
          <h2 className="font-display text-3xl font-bold leading-snug sm:text-4xl">เริ่มจากใส่เมนูของร้านคุณ</h2>
          <p className="mx-auto mt-4 max-w-xl leading-relaxed text-[var(--l-muted)]">
            ตั้งร้าน ใส่เมนู เพิ่มทีม แล้วเปิดรอบโต๊ะแรกได้เลย
          </p>
          <Link href={primaryCtaHref} className={`${primaryButton} mt-8`}>
            {primaryCtaText}
          </Link>
        </div>
      </section>
      </main>

      <footer className="mt-auto border-t border-[var(--l-rule)] pb-[max(2rem,env(safe-area-inset-bottom))]">
        <div className="mx-auto flex max-w-6xl flex-col gap-3 px-5 pt-8 text-sm text-[var(--l-muted)] sm:flex-row sm:items-center sm:justify-between sm:px-8">
          <span>
            <span className="font-display font-bold text-[var(--l-ink)]">ScanSip</span> © {new Date().getFullYear()}
          </span>
          <div className="flex flex-wrap gap-x-5 gap-y-1">
            <a href="#features" className="inline-flex min-h-11 items-center hover:text-[var(--l-ink)]">ร้านได้อะไร</a>
            <a href="#faq" className="inline-flex min-h-11 items-center hover:text-[var(--l-ink)]">คำถาม</a>
            <Link href="/owner/login" className="inline-flex min-h-11 items-center hover:text-[var(--l-ink)]">เข้าสู่ระบบเจ้าของร้าน</Link>
          </div>
        </div>
      </footer>
    </div>
  );
}
