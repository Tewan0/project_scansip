# คู่มือผู้ดูแลระบบแพลตฟอร์ม ScanSip (`/admin`)

เอกสารนี้สรุปขั้นตอนการตั้งค่าและดูแลระบบแพลตฟอร์มสำหรับเจ้าของเว็บ (Platform Admin) เพื่อควบคุมการอนุมัติร้านค้า โควตาโต๊ะ/AI ระบบป้องกันบอท และการแจ้งเตือนร้านสมัครใหม่

---

## 1. วิธีตั้งสิทธิ์เจ้าของเว็บ (Platform Admin)

ระบบรองรับการกำหนดสิทธิ์ผู้ดูแลแพลตฟอร์ม 2 วิธี โดยจะตรวจสอบกับตาราง `public.platform_admins` ในฐานข้อมูลก่อน หากไม่มีแถวข้อมูลจึงตรวจสอบตัวแปร `PLATFORM_ADMIN_EMAILS`

### วิธีที่ 1: ตั้งค่าเร็วผ่าน Environment Variable บน Vercel (`PLATFORM_ADMIN_EMAILS`)

เหมาะสำหรับเริ่มต้นใช้งานทันที:

1. เปิดโปรเจกต์บน **Vercel Dashboard → Settings → Environment Variables**
2. เพิ่มตัวแปร `PLATFORM_ADMIN_EMAILS` ใส่อีเมลผู้ดูแลระบบ (คั่นด้วยเครื่องหมายจุลภาค `,` หากมีหลายคน):
   ```env
   PLATFORM_ADMIN_EMAILS=owner@example.com,ops@example.com
   ```
3. บันทึกและ **Redeploy**
4. ผู้ใช้ต้องเข้าสู่ระบบด้วยบัญชี Google หรือบัญชีอีเมลที่ยืนยันอีเมลแล้วเท่านั้น จากนั้นเข้าใช้งานได้ที่ `/admin` (หรือคลิกเมนู **ผู้ดูแลแพลตฟอร์ม** ในแถบข้างแดชบอร์ดหากบัญชีนี้มีร้านของตัวเองด้วย)

### วิธีที่ 2: ผูกสิทธิ์ถาวรในฐานข้อมูล Supabase (`public.platform_admins`)

แนะนำสำหรับการใช้งานจริงระยะยาว และใช้เมื่อต้องการกำหนดบทบาท `ops_reviewer` หรือเพิกถอนสิทธิ์รายคน:

1. เปิด **Supabase Dashboard → SQL Editor**
2. ค้นหา `id` ของผู้ใช้จาก `auth.users` และเพิ่มเข้าตาราง `public.platform_admins`:
   ```sql
   INSERT INTO public.platform_admins (user_id, email, role)
   SELECT id, email, 'super_admin'::platform_admin_role
   FROM auth.users
   WHERE lower(email) = lower('owner@example.com')
   ON CONFLICT (user_id) DO UPDATE
   SET email = EXCLUDED.email,
       role = EXCLUDED.role,
       disabled_at = NULL;
   ```
   - บทบาทที่รองรับ: `'super_admin'` (ผู้ดูแลสูงสุด) หรือ `'ops_reviewer'` (ผู้ตรวจสอบร้านค้า)
3. **วิธีเพิกถอนสิทธิ์ทันที:** ตั้งค่า `disabled_at = now()` ในตาราง `public.platform_admins` — แถวที่ถูกปิดในฐานข้อมูลจะมีผลทับ `PLATFORM_ADMIN_EMAILS` เสมอ:
   ```sql
   UPDATE public.platform_admins
   SET disabled_at = now()
   WHERE lower(email) = lower('ops@example.com');
   ```

---

## 2. โหมดการสมัครร้านใหม่ (`STORE_SIGNUP_MODE`)

ควบคุมสถานะเริ่มต้นของร้านเมื่อผู้ใช้สร้างร้านใหม่ที่ `/owner/onboarding`:

| ค่าของ `STORE_SIGNUP_MODE` | สถานะเริ่มต้น | พฤติกรรมของระบบ |
| --- | --- | --- |
| ไม่ตั้งค่า หรือ `pending_review` **(ค่าเริ่มต้น)** | `pending_review` | เจ้าของร้านเข้าแดชบอร์ดเพื่อเพิ่มเมนู ตั้งค่าร้าน และจัดผังโต๊ะล่วงหน้าได้ แต่หน้าสั่งอาหาร QR ลูกค้า การเปิดโต๊ะ/รับออเดอร์ และผู้ช่วย AI จะยังไม่เปิดใช้งานจนกว่าผู้ดูแลจะกด **อนุมัติเปิดร้าน** ที่ `/admin` |
| `auto_active` | `active` | ร้านที่สมัครใหม่เปิดใช้งานได้ทันทีโดยไม่ต้องรออนุมัติ |

### สถานะร้านค้าและโควตาที่จัดการได้ใน `/admin`

- **อนุมัติเปิดร้าน (`approve`)**: เปลี่ยนจาก `pending_review` เป็น `active` เปิดหน้า QR ลูกค้าและผู้ช่วย AI ทันที
- **ปฏิเสธ & คืนลิงก์ (`reject`)**: ต้องระบุเหตุผล (1–500 ตัวอักษร) ระบบจะเปลี่ยน slug เป็น `rejected-<id>-<old-slug>` เพื่อคืนลิงก์เดิมให้ร้านอื่นใช้งานได้
- **ระงับชั่วคราว (`suspend`)**: ต้องระบุเหตุผล ปิดการแก้ไขข้อมูลแดชบอร์ด การรับออเดอร์ หน้า QR ลูกค้า และผู้ช่วย AI ชั่วคราว
- **เปิดใช้งานอีกครั้ง (`reactivate`)**: คืนสถานะร้านจาก `suspended` หรือ `rejected` กลับเป็น `active`
- **แพ็กเกจ / โควตา (`update_quota`)**: เลือกแพ็กเกจ `free` (15 โต๊ะ / AI 100), `starter` (25 โต๊ะ / AI 200), `pro` (50 โต๊ะ / AI 500) หรือกำหนดเอง (`maxTables` 1–50, `dailyAiLimit` 0–100,000 โดย **ใส่ `0` เพื่อปิดผู้ช่วย AI ของร้านนั้น**) พร้อมกำหนดวันหมดอายุแพ็กเกจได้

---

## 3. วิธีเปิดใช้ Cloudflare Turnstile (ฟรี) ป้องกันบอทสมัครร้าน

Cloudflare Turnstile ช่วยกันบอทสมัครร้านในหน้า `/owner/onboarding` โดยไม่มีค่าใช้จ่าย และทำงานแบบทางเลือก (หากไม่ตั้งค่า ระบบจะไม่โหลดสคริปต์ภายนอกใดๆ)

1. เข้าสู่ **Cloudflare Dashboard → Turnstile → Add Widget**
2. ระบุโดเมนของแอป (เช่น `your-app.vercel.app` หรือโดเมนจริง) และเลือกโหมด **Managed** (แนะนำ)
3. คัดลอก **Site Key** และ **Secret Key** ไปตั้งค่าใน **Vercel → Settings → Environment Variables**:
   ```env
   NEXT_PUBLIC_TURNSTILE_SITE_KEY=0x4AAAAAAA...
   TURNSTILE_SECRET_KEY=0x4AAAAAAA...
   ```
4. กด **Redeploy** (จำเป็นสำหรับตัวแปร `NEXT_PUBLIC_*` เพื่อให้หน้า Onboarding แสดงวิดเจ็ตและให้ `next.config.ts` เปิด CSP สำหรับ `https://challenges.cloudflare.com` โดยอัตโนมัติ)
5. เมื่อตั้ง `TURNSTILE_SECRET_KEY` แล้ว เซิร์ฟเวอร์จะตรวจสอบโทเค็นแบบ fail-closed หากไม่มีโทเค็นหรือยืนยันไม่ผ่านจะปฏิเสธคำขอทันที

---

## 4. วิธีเปิดแจ้งเตือนร้านสมัครใหม่ฟรีผ่าน Discord Webhook

ให้ระบบส่งข้อความแจ้งเตือนเข้าช่อง Discord ทันทีเมื่อมีร้านใหม่สมัครเข้ามาในสถานะ `pending_review`:

1. เปิด Discord Server ที่ต้องการรับแจ้งเตือน → เลือกห้องแชท (เช่น `#new-stores`) → คลิก **Edit Channel (ไอคอนเฟือง)**
2. ไปที่ **Integrations → Webhooks → New Webhook**
3. ตั้งชื่อ Webhook แล้วกด **Copy Webhook URL** (ต้องขึ้นต้นด้วย `https://`)
4. เพิ่มตัวแปรใน **Vercel → Settings → Environment Variables**:
   ```env
   ADMIN_NOTIFY_WEBHOOK_URL=https://discord.com/api/webhooks/...
   ```
5. บันทึกและ **Redeploy**

> **หมายเหตุ:** ระบบส่ง Webhook เฉพาะเมื่อร้านใหม่เข้าสถานะ `pending_review` เท่านั้น และทำงานแบบไม่บล็อกคำขอ (หาก Discord ล่มหรือตอบช้าเกิน 4 วินาที เจ้าของร้านยังคงสร้างร้านได้ตามปกติ)
