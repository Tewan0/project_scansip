# ScanSip API & Server Actions Reference

เอกสารสัญญาการเชื่อมต่อกลางของ Backend สำหรับ **ScanSip** (`Next.js 16` App Router) ครอบคลุม **23 REST API Route Handlers** (`app/api/**`), **2 Auth Route Handlers** (`app/auth/**`) และ **5 Server Actions** (`app/actions/**`)

> สำหรับสเปกเครื่องอ่านได้ (Machine-Readable Specification) ดูที่ [openapi.yaml](openapi.yaml)

---

## 1. ภาพรวมและมาตรฐานร่วม (Global Conventions)

### 1.1 Response Envelope
API ทุกเส้นทางตอบกลับเป็น JSON ด้วยโครงสร้างมาตรฐาน:

- **สำเร็จ (Success):**
  ```json
  { "success": true, "data": { } }
  ```
  *(บางเส้นทาง เช่น `GET /api/bills`, `GET /api/tables`, `POST /api/upload`, `GET /api/health` หรือ `DELETE /api/menu/[id]` มีฟิลด์ระดับบนเพิ่มเติมตามที่ระบุในหัวข้อของเส้นทางนั้น)*
- **เกิดข้อผิดพลาด (Error):**
  ```json
  { "success": false, "error": "ข้อความอธิบายข้อผิดพลาดภาษาไทยที่ปลอดภัย" }
  ```
  - กรณีเกินโควตา (`429`): เพิ่มฟิลด์ `"retryAfter": <seconds>` และ Header `Retry-After: <seconds>`
  - กรณี QR หรือรอบโต๊ะไม่ถูกต้อง/หมดอายุ (`403` ในเส้นทางลูกค้า): เพิ่มฟิลด์ `"sessionExpired": true`

### 1.2 Error Tracing & Correlation Headers
| Header | เส้นทางที่ส่งกลับ | วัตถุประสงค์ |
| --- | --- | --- |
| `X-Request-Id` | Error responses จาก API Route Handlers (`apiError`) | UUID ประจำคำขอสำหรับไล่จับคู่กับ Structured JSON logs ฝั่งเซิร์ฟเวอร์ (ระบุ `route`, `method`, `status`, `elapsedMs` โดยไม่มี PII/secrets) |
| `X-Chat-Request-Id` | Error responses จาก `POST /api/customer/chat` | UUID ประจำคำขอสำหรับไล่จับคู่กับ `[customer-chat]` และ `[customer-ai]` logs (ดู [chatbot-troubleshooting.md](chatbot-troubleshooting.md)) |

### 1.3 Caching Policy (`Cache-Control`)
- `proxy.ts` (`utils/supabase/middleware.ts`) และ `PRIVATE_HEADERS` (`lib/http.ts`) กำหนด **`Cache-Control: private, no-store`** ให้กับทุกเส้นทาง `/api/*`, `/auth/*` และหน้า protected (`/owner`, `/dashboard`, `/frontdesk`, `/kitchen`, `/workspace`, `/onboarding`, `/r`) เพื่อป้องกันเบราว์เซอร์หรือ CDN แคชข้อมูลส่วนบุคคล ข้อมูลร้าน หรือสถานะออเดอร์ข้ามคำขอ

---

## 2. การยืนยันตัวตน, สิทธิ์ และ CSRF (Authentication, RBAC & CSRF)

### 2.1 รูปแบบการยืนยันตัวตน (Authentication Schemes)
| Scheme | กลไก | รายละเอียดและการตรวจสอบ |
| --- | --- | --- |
| **Supabase Session Cookie** (`SupabaseCookieAuth`) | HTTP Cookie ที่ออกโดย Supabase Auth (Google OAuth PKCE) | ฝั่งเซิร์ฟเวอร์เรียก `supabase.auth.getUser()` เสมอ ปฏิเสธบัญชี `anonymous` จากนั้นอ่านสิทธิ์ปัจจุบันจากตาราง `stores` / `staff` ใน PostgreSQL ทุกคำขอ (`lib/auth.ts`) **ไม่เชื่อ `user_metadata` หรือ query parameters** |
| **Customer QR Bearer Token** (`CustomerQrBearer`) | `Authorization: Bearer <qr_token>` | ใช้ยืนยันตัวตนลูกค้าประจำโต๊ะโดยไม่ต้องล็อกอิน อายุ QR สูงสุด **24 ชั่วโมง** (`CUSTOMER_QR_LIFETIME_MS`) นับจาก `qrExpiresAt` (หรือ `sessionStartedAt` สำหรับรอบเก่า) และหมดอายุทันทีเมื่อปิดโต๊ะ รองรับ fallback `?token=` เฉพาะ `GET /api/tables/validate` กับ `GET /api/orders/[id]` และรับ `sessionToken` ใน JSON body สำหรับ `POST /api/orders` กับ `POST /api/customer/requests` |
| **Cron / Schedule Bearer** (`CronBearer`) | `Authorization: Bearer <CRON_SECRET>` | ใช้เฉพาะงานภายใน `/api/internal/reconcile-storage` เปรียบเทียบแบบ constant-time (`timingSafeEqual` บน SHA-256) หากไม่ได้ตั้งค่า `CRON_SECRET` จะ fail-closed ด้วย `503` |

### 2.2 การป้องกัน CSRF (Same-Origin Enforcement)
- `proxy.ts` ตรวจ `assertSameOrigin(request)` (`lib/request-origin.ts`) บนทุก mutating `/api/*` (`POST`, `PUT`, `PATCH`, `DELETE`) ก่อนส่งเข้า Route Handler และทุก mutating Route Handler ยืนยันซ้ำ (Defense-in-Depth):
  1. หากมี Header `Sec-Fetch-Site` ต้องมีค่าเป็น `same-origin` เท่านั้น
  2. หากมี Header `Origin` ต้องตรงกับ origin ที่คำนวณจาก Header `Host` ของคำขอ (ไม่เชื่อ `X-Forwarded-Host` หรือ `X-Forwarded-Proto` จากภายนอก)
  3. เส้นทาง `POST /auth/signout` ใช้ `{ requireOrigin: true }` บังคับต้องมี Header `Origin` ที่ตรงโดเมนเสมอ
- คำขอที่ละเมิดเงื่อนไขจะถูกปฏิเสธด้วย **`403 Forbidden`**

### 2.3 ตารางสิทธิ์ตามบทบาท (Role Matrix)
- บทบาทในระบบที่ใช้งานได้มี 3 บทบาท: `owner`, `cashier` (หน้าร้าน), `kitchen` (ครัว) — ค่า enum `manager` เดิมไม่มีสิทธิ์เข้าใช้งานและไม่อนุญาตให้เพิ่มใหม่
- บัญชีที่เพิ่งล็อกอินและยังไม่มีร้าน/สิทธิ์ (`no-store user`) สามารถสร้างร้านใหม่ (`POST /api/store`, `createStoreOnboarding`), อัปโหลด/ลบโลโก้ร้าน (`POST`/`DELETE /api/upload` เฉพาะ bucket `restaurant-logos`), ตรวจความว่างของ slug (`checkSlugAvailability`) และตอบรับ/ปฏิเสธคำเชิญพนักงาน (`/api/staff/invitations`)

---

## 3. ขีดจำกัดขนาดคำขอ (Request Body Byte Caps)

`lib/request-body.ts` ตรวจทั้ง `Content-Type` (คืน `415` เมื่อผิดชนิด), `Content-Length` และ **นับจำนวนไบต์จริงขณะอ่าน stream** เพื่อตัดคำขอด้วย `413 Payload Too Large` ทันทีแม้ไคลเอนต์ไม่ส่งหรือปลอม `Content-Length`

| ค่าคงที่ (`lib/request-body.ts`) | ขนาดสูงสุด | ชนิดเนื้อหา | เส้นทางที่ใช้ |
| --- | ---: | --- | --- |
| `INVITATION_BODY_BYTES` | `4 KiB` (`4,096 B`) | `application/json` | `POST`/`DELETE /api/staff/invitations` |
| `SERVICE_REQUEST_BODY_BYTES` | `8 KiB` (`8,192 B`) | `application/json` | `POST /api/customer/requests`, `PATCH /api/service-requests/[id]` |
| `UPLOAD_DELETE_BODY_BYTES` | `8 KiB` (`8,192 B`) | `application/json` | `DELETE /api/upload` |
| `STAFF_BODY_BYTES` | `8 KiB` (`8,192 B`) | `application/json` | `POST /api/staff`, `PATCH /api/staff/[id]` |
| `CATEGORY_BODY_BYTES` | `8 KiB` (`8,192 B`) | `application/json` | `POST /api/categories` |
| `TABLE_BODY_BYTES` | `8 KiB` (`8,192 B`) | `application/json` | `POST /api/tables` |
| `ORDER_PATCH_BODY_BYTES` | `8 KiB` (`8,192 B`) | `application/json` | `PATCH /api/orders/[id]` |
| `STORE_BODY_BYTES` | `16 KiB` (`16,384 B`) | `application/json` | `POST /api/store`, `PUT /api/store` |
| `CHAT_BODY_BYTES` | `24,000 B` | `application/json` | `POST /api/customer/chat` |
| `MENU_BODY_BYTES` | `64 KiB` (`65,536 B`) | `application/json` | `POST /api/menu` (JSON), `PATCH /api/menu/[id]` |
| `ORDER_BODY_BYTES` | `80 KiB` (`81,920 B`) | `application/json` | `POST /api/orders` |
| `PAYMENT_BODY_BYTES` | `512 KiB` (`524,288 B`) | `application/json` | `POST /api/bills/[id]/payment` |
| `UPLOAD_FILE_BYTES` | `4 MiB` (`4,194,304 B`) | ไฟล์ภาพเดี่ยว | JPEG, PNG, WebP, GIF (≤ 10,000 px/ด้าน, ≤ 25M px, ≤ 100 เฟรม, decode จริงด้วย `sharp`) |
| `UPLOAD_BODY_BYTES` | `4 MiB + 64 KiB` (`4,259,840 B`) | `multipart/form-data` | `POST /api/upload`, `POST /api/menu` (multipart), `updateMenuItem` (`serverActions.bodySizeLimit`) |

---

## 4. การจำกัดอัตราการเรียก (Rate Limits)

ตัวนับทั้งหมดเก็บในตาราง PostgreSQL `chat_rate_limits` ภายใต้ `pg_advisory_xact_lock` หรือ `SELECT ... FOR UPDATE` เพื่อแชร์โควตาข้ามทุก Vercel serverless instances (รายละเอียดเพิ่มเติมใน [write-abuse-protection.md](write-abuse-protection.md)) และแถวที่ไม่ได้ใช้งานเกิน 30 วันจะถูกลบอัตโนมัติในงานรายวัน `/api/internal/reconcile-storage`

| โควตา (`lib/write-rate-limit.ts` / route) | ขอบเขต (Scope / Key) | เพดาน | เส้นทางที่ใช้ |
| --- | --- | --- | --- |
| `ORDER_LIMITS` | ต่อโต๊ะ (`write:orders:table:<tableId>`) | 6 ครั้ง / 60 วินาที และ 60 ครั้ง / 60 นาที | `POST /api/orders` *(ไม่นับการ replay ด้วย `requestId` เดิม)* |
| `OWNER_UPLOAD_LIMITS` | ต่อบัญชีเจ้าของร้าน (`write:uploads:user:<userId>`) | 10 ครั้ง / 60 วินาที และ 100 ครั้ง / 24 ชม. | `POST /api/upload`, `POST /api/menu` (มีรูป), `updateMenuItem` (มีรูป) |
| `ONBOARDING_UPLOAD_LIMITS` | ต่อบัญชีที่ยังไม่มีร้าน (`write:uploads:user:<userId>`) | 3 ครั้ง / 60 วินาที และ 10 ครั้ง / 24 ชม. | `POST /api/upload` (`bucket=restaurant-logos` เท่านั้น) |
| `STAFF_WRITE_LIMITS` | ต่อร้าน (`write:staff:store:<storeId>`) | 30 ครั้ง / 60 วินาที และ 300 ครั้ง / 24 ชม. | `POST /api/staff` |
| `CATEGORY_WRITE_LIMITS` | ต่อร้าน (`write:categories:store:<storeId>`) | 30 ครั้ง / 60 วินาที และ 300 ครั้ง / 24 ชม. | `POST /api/categories` |
| `INVITATION_WRITE_LIMITS` | ต่อบัญชี (`write:invitations:user:<userId>`) | 20 ครั้ง / 60 วินาที และ 100 ครั้ง / 24 ชม. | `POST`/`DELETE /api/staff/invitations` |
| AI Chat Per-Table & Cooldown | ต่อโต๊ะ (`table:<tableId>`, hash รอบโต๊ะ) | เว้น 5 วินาที/ครั้ง และสูงสุด 40 ครั้ง / รอบโต๊ะ | `POST /api/customer/chat` |
| AI Chat Per-Store Daily | ต่อร้านต่อวันเวลาไทย (`store:<storeId>`) | `CHAT_DAILY_STORE_LIMIT` (ค่าเริ่มต้น `100`, ช่วง `1–100,000`) | `POST /api/customer/chat` |
| Service Request Cooldown | ต่อ `(tableId, sessionToken, kind)` | Deduplicate คำขอ `pending` เดิม + cooldown 30 วินาที | `POST /api/customer/requests` |

---

## 5. การแบ่งหน้าและลำดับที่แน่นอน (Pagination Semantics)

ใช้กับ `GET /api/bills`:
- **ขนาดหน้า (Page Size):** คงที่ `20` บิลต่อหน้า (`page` เป็นจำนวนเต็ม `1..100000`, ค่าเริ่มต้น `1`)
- **การเรียงลำดับที่แน่นอน (Deterministic Ordering):** เรียงตามเวลาล่าสุด `COALESCE(openedAt, firstOrderedAt) DESC` และใช้ **`id ASC`** เป็น tie-breaker เสมอ เพื่อให้การเลื่อนหน้าไม่เกิดบิลซ้ำหรือหายเมื่อ timestamp เท่ากัน
- **หน้าเกินขอบเขต (Out-of-Range Page):** เมื่อร้องขอ `page > pageCount` ระบบคืน **`data: []`** (อาร์เรย์ว่าง) พร้อม `page` ที่ร้องขอ, `pageCount`, `totalCount`, `currentCount`, `historyCount` (ไม่ clamp กลับไปคืนข้อมูลหน้าสุดท้ายซ้ำ)
- **เพดานความปลอดภัย:** `MAX_BILL_INDEX_ORDERS = 10,000` (หาก `scope=all` อ่านออเดอร์ชนเพดานจะตั้ง `truncated: true`; หน้าหน้าร้านที่ poll ถี่ควรส่ง `scope=active&view=current`)

---

## 6. รหัสสถานะ HTTP มาตรฐาน (HTTP Status Codes)

| Status | ความหมายและการใช้งานใน ScanSip |
| :---: | --- |
| `200 OK` | อ่านข้อมูลสำเร็จ, อัปเดต (`PATCH`/`PUT`), ลบ (`DELETE`), รับเงิน (`POST /api/bills/[id]/payment`), จัดการโต๊ะ (`POST /api/tables`), แชต AI, health check ปกติ |
| `201 Created` | สร้างทรัพยากรใหม่สำเร็จ: `POST /api/orders`, `POST /api/menu`, `POST /api/categories`, `POST /api/store`, `POST /api/staff`, **`POST /api/upload`** |
| `303` / `307` | Redirect หลัง `POST /auth/signout` (`303` → `/owner/login`) หรือ `GET /auth/callback` (`307` → หน้าตามบทบาท) |
| `400 Bad Request` | ข้อมูล/รูปแบบพารามิเตอร์ไม่ถูกต้อง เช่น JSON พัง, UUID/PG `22P02`, ราคาไม่ถูกต้อง (ต้องเป็นทศนิยมฐานสิบ ≤ 2 ตำแหน่ง), `GET /api/reports?range=` ไม่ใช่ค่าที่รองรับ, `PATCH /api/orders/[id]` `{ delivered: false }` จาก cashier/owner, ไฟล์ภาพไม่ผ่านตรวจ signature/`sharp` |
| `401 Unauthorized` | ยังไม่ล็อกอิน, session หมดอายุ, บัญชี `anonymous` หรือ `CRON_SECRET` ไม่ถูกต้อง |
| `403 Forbidden` | สิทธิ์บทบาทไม่เพียงพอ, ละเมิด CSRF (`Origin`/`Sec-Fetch-Site`), QR ไม่ตรง/หมดอายุ/โต๊ะปิด (`sessionExpired: true`), อีเมลยังไม่ยืนยัน |
| `404 Not Found` | ไม่พบร้านค้า, โต๊ะ, เมนู, บิล, พนักงาน, คำเชิญ หรือออเดอร์ภายในร้านของตน |
| `405 Method Not Allowed` | เรียก HTTP method ที่เส้นทางไม่รองรับ (เช่น `GET` หรือ `HEAD` ที่ `/auth/signout`) |
| `409 Conflict` | ข้อมูลขัดแย้ง: `requestId` ซ้ำแต่ payload ต่างกัน, ยอด/รายการบิลเปลี่ยนก่อนรับเงิน, `transferRef` ซ้ำในร้าน, อีเมลพนักงานซ้ำ (รวม PG `23505`), URL slug ซ้ำ, ปิดโต๊ะที่มีอาหาร/เสิร์ฟ/เงินค้าง, `expectedSessionToken`/`expectedQrToken` เก่า, บัญชีมีร้าน/สิทธิ์แล้ว |
| `413 Payload Too Large` | ขนาด request body เกินเพดานของ `lib/request-body.ts` หรือ `serverActions.bodySizeLimit` |
| `415 Unsupported Media Type` | Header `Content-Type` ไม่ตรงกับที่เส้นทางกำหนด (`application/json` หรือ `multipart/form-data`) |
| `429 Too Many Requests` | เกินโควตาอัตราการเรียก (มี `Retry-After` และ `retryAfter` สำหรับ write rate limits) หรือ Gemini ตอบ `429` |
| `500 Internal Server Error` | ข้อผิดพลาดระบบภายในที่ไม่คาดคิด (มี `X-Request-Id` และ log เฉพาะ `safeErrorMeta`) |
| `503 Service Unavailable` | บริการปลายทางหรือการตั้งค่าไม่พร้อม: ฐานข้อมูลล่มใน `GET /api/health`, ขาด env Supabase/DB, Supabase Storage ล่ม (`POST /api/upload`, `POST /api/menu`), Gemini API ล่ม/timeout/ไม่ได้ตั้ง key, `CRON_SECRET` ไม่ได้ตั้งค่า, Supabase `signOut` ล้มเหลว |

---

## 7. รายละเอียด REST API Routes ทั้งหมด (23 Routes)

### 7.1 System & Health (1 Route)

#### 1) `GET /api/health`
- **Auth:** Public (ไม่ต้องล็อกอิน)
- **Headers:** `Cache-Control: private, no-store`, `X-Request-Id`
- **การทำงาน:** ตรวจ Liveness ของแอปและ Readiness ของ PostgreSQL ด้วยคิวรีเบา (`SELECT 1`, timeout 3 วินาที) โดยไม่เปิดเผย connection string, schema หรือข้อมูลภายใน
- **Response `200 OK`:**
  ```json
  { "success": true, "status": "ok", "db": "ok", "timestamp": "2026-12-30T13:30:00.000Z" }
  ```
- **Response `503 Service Unavailable`:** เมื่อเชื่อมต่อ PostgreSQL ไม่สำเร็จ, timeout เกิน 3 วินาที หรือขาดการตั้งค่า DB (`{ "success": false, "status": "degraded", "db": "unavailable", "timestamp": "..." }`)

---

### 7.2 Orders & Kitchen (2 Routes)

#### 2) `GET /api/orders` & `POST /api/orders`
- **`GET /api/orders`**
  - **Auth:** `SupabaseCookieAuth` (`owner`, `cashier`, `kitchen`)
  - **การทำงาน:** ดึงออเดอร์ที่ยังเปิดอยู่ทั้งหมด (`pending`, `preparing`, `served`) โดยไม่ตกหล่น + (เฉพาะ `owner`/`cashier`) ประวัติ `completed`/`cancelled` ล่าสุด 200 รายการ เรียงจากใหม่ไปเก่า
  - **Response `200`:**
    - สำหรับ `kitchen`: คืนฟิลด์จำกัดเฉพาะหน้าครัว (`id`, `orderNumber`, `billNumber`, `tableNumber`, `status`, `customerNote`, `createdAt`, `items[{ id, menuName, quantity, specialInstruction, status }]`)
    - สำหรับ `owner`/`cashier`: คืนออเดอร์พร้อม `items` โดยตัดฟิลด์ภายใน (`sessionToken`, `requestKey`, `requestHash`)
- **`POST /api/orders`**
  - **Auth:** `CustomerQrBearer` (ผ่าน `sessionToken` ใน JSON body) · **CSRF:** Same-Origin · **Body Cap:** `80 KiB` · **Rate Limit:** `ORDER_LIMITS` (6/นาที, 60/ชม. ต่อโต๊ะ)
  - **Request Body (`application/json`):**
    - `storeSlug` หรือ `storeId` (`string`, อย่างใดอย่างหนึ่ง)
    - `tableNumber` (`integer`, `1..50` ตาม `MAX_LEGACY_TABLE_NUMBER`)
    - `sessionToken` (`string`, QR token ปัจจุบัน)
    - `requestId` (`string`, optional UUIDv4 สำหรับ Idempotency)
    - `customerNote` (`string | null`, optional, สูงสุด 500 ตัวอักษร)
    - `items` (`array`, `1..50` รายการ): `{ menuItemId: uuid, quantity: 1..99, specialInstruction?: string (≤ 300) }`
  - **พฤติกรรมสำคัญ:**
    - ล็อกแบบ `stores` → `tables` ตรวจ QR และตรวจ replay ของ `requestId` ก่อนตรวจเมนู/โควตา: ส่งซ้ำด้วย `requestId` + payload เดิมคืน `201` พร้อมออเดอร์เดิมโดยไม่หักโควตาและไม่สร้างซ้ำ; ส่ง `requestId` เดิมแต่ payload ต่างคืน `409`
    - อ่านราคาจากฐานข้อมูลเสมอ ตรวจยอดต่อออเดอร์และยอดค้างสะสมของรอบโต๊ะไม่เกิน `MAX_PAYMENT_CENTS` (`2,000,000,000` สตางค์ = 20,000,000 บาท)
    - ตั้ง `servingRequired = true` และซ่อนฟิลด์ภายใน (`sessionToken`, `requestKey`, `requestHash`, `cancelledBy*`) ในคำตอบ
  - **Responses:** `201 Created`, `400`, `403` (`sessionExpired: true`), `404`, `409`, `413`, `415`, `429`, `500`

#### 3) `GET /api/orders/[id]` & `PATCH /api/orders/[id]`
- **`GET /api/orders/[id]`**
  - **Auth:** สองโหมด
    1. **Customer:** ส่ง `Authorization: Bearer <qr_token>` (แนะนำ) หรือ `?token=<qr_token>` — ยืนยัน QR กับตาราง `tables` ก่อนค้นหา `orders` เพื่อป้องกัน cross-tenant ID oracle (ID ที่ไม่มีอยู่จริงหรือของโต๊ะ/ร้านอื่นจะคืน `403` เหมือนกัน; ออเดอร์คนละรอบโต๊ะคืน `404`) และซ่อน `cancelledBy*`/`sessionToken`/`requestKey`/`requestHash`
    2. **Staff:** `SupabaseCookieAuth` (`owner`, `cashier`) — อ่านออเดอร์ภายในร้านตนเอง (`404` หากไม่พบ)
- **`PATCH /api/orders/[id]`**
  - **Auth:** `SupabaseCookieAuth` (`owner`, `cashier`, `kitchen` แยกสิทธิ์ตาม action) · **CSRF:** Same-Origin · **Body Cap:** `8 KiB`
  - **โหมดการอัปเดต (`application/json`):**
    1. **ยืนยันเสิร์ฟ (`owner`, `cashier`):** `{ "delivered": true }` (ส่งคีย์อื่นร่วมไม่ได้; หากส่ง `{ "delivered": false }` หรือค่าไม่ถูกต้องจาก `cashier`/`owner` คืน `400`, จาก `kitchen` คืน `403`; ต้องรอครัวทำเสร็จ `status = served` ก่อน มิฉะนั้นคืน `409`; หากจ่ายเงินแล้วจะเปลี่ยนเป็น `completed` อัตโนมัติ)
    2. **สถานะการทำอาหาร (`owner`, `kitchen`):** `{ "itemId": "<uuid>", "itemStatus": "pending" | "preparing" | "ready" }` หรือ `{ "finishAll": true }` (ห้ามย้อนสถานะรายการที่ทำแล้ว คืน `409`; อัปเดตสถานะรวมของออเดอร์อัตโนมัติ)
    3. **ยกเลิกออเดอร์ (`owner`, `cashier`):** `{ "status": "cancelled", "cancellationReason": "1–300 ตัวอักษร" }` (ยกเลิกออเดอร์ที่รับเงินหรือเสิร์ฟแล้วไม่ได้ คืน `409`; บันทึก `cancelledBy`, `cancelledByLabel`, `cancelledAt`)
    4. **สถานะ/รับเงินแบบ Legacy (`owner`, `cashier` / `kitchen` เฉพาะ `preparing`/`served`):** `{ "status"?: "preparing"|"served"|"completed", "paymentStatus"?: "paid", "method"?: "cash"|"transfer" }` (ออเดอร์ใหม่ที่ `servingRequired=true` ต้องรับเงินผ่าน `POST /api/bills/[id]/payment` เท่านั้น มิฉะนั้นคืน `400`)
  - **Responses:** `200`, `400`, `401`, `403`, `404`, `409`, `413`, `415`, `500`

---

### 7.3 Bills & Payments (2 Routes)

#### 4) `GET /api/bills`
- **Auth:** `SupabaseCookieAuth` (`owner`, `cashier`)
- **Query Parameters:**
  - `view`: `"current"` (default) หรือ `"history"`
  - `scope`: `"all"` (default) หรือ `"active"` (เมื่อคู่กับ `view=current` จะคิวรีเฉพาะรอบโต๊ะที่เปิดอยู่)
  - `page`: จำนวนเต็ม `1..100000` (default `1`)
  - `table`: หมายเลขโต๊ะ `1..50` (optional)
  - `date`: วันที่เวลาไทยรูปแบบ `YYYY-MM-DD` (ตรวจวันจริงตามปฏิทิน รวมปีอธิกสุรทิน เช่น `2026-02-29` คืน `400`)
- **Response `200`:**
  ```json
  {
    "success": true,
    "data": [ /* Bill[] (สูงสุด 20 บิล/หน้า; คืน [] เมื่อ page > pageCount) */ ],
    "totalCount": 50,
    "currentCount": 3,
    "historyCount": 50,
    "page": 1,
    "pageCount": 3,
    "truncated": false
  }
  ```
- **Responses:** `200`, `400`, `401`, `403`, `500`

#### 5) `POST /api/bills/[id]/payment`
- **Auth:** `SupabaseCookieAuth` (`owner`, `cashier`) · **CSRF:** Same-Origin · **Body Cap:** `512 KiB`
- **Path Parameter:** `id` = Bill ID แบบ SHA-256 hex 64 ตัวอักษร (`^[0-9a-f]{64}$`)
- **Request Body (`application/json`):**
  - `anchorOrderId` (`uuid`): หนึ่งในออเดอร์ของบิลเพื่อยืนยันความตรงกันของรอบโต๊ะ
  - `expectedOrderIds` (`string[]`, `1..10000` ไม่ซ้ำ): รายการ ID ของออเดอร์ที่ยังค้างชำระทั้งหมดใน snapshot ที่พนักงานเห็น
  - `expectedTotalCents` (`integer >= 0`): ยอดค้างชำระรวมเป็นสตางค์
  - `method`: `"cash"` หรือ `"transfer"`
  - `receivedCents` (`integer`, `0..2,000,000,000`): ยอดเงินที่รับ (เงินสดต้อง `>= amount`, เงินโอนต้อง `=== amount`)
  - `transferRef` (`string | null`, optional): ใช้ได้เฉพาะ `method="transfer"` สูงสุด 80 ตัวอักษร (`^[A-Z0-9._:/#-]+$` หลัง trim+uppercase); ระบบป้องกันการใช้สลิปซ้ำภายในร้านด้วย unique index (`409`)
- **Response `200`:** `{ success: true, data: { billId, paidOrderCount, paidCents, method, receivedCents, changeCents, transferRef } }`
- **Responses:** `200`, `400`, `401`, `403`, `404`, `409` (ยอด/รายการเปลี่ยน, จ่ายซ้ำ หรือ `transferRef` ซ้ำ), `413`, `415`, `500`

---

### 7.4 Tables & Customer QR (5 Routes)

#### 6) `GET /api/tables` & `POST /api/tables`
- **`GET /api/tables`**
  - **Auth:** `SupabaseCookieAuth` (`owner`, `cashier`)
  - **Response `200`:** `{ success: true, data: Table[], canManageTables: boolean, store: { id, name, slug } }` (`409` หากพบหมายเลขโต๊ะซ้ำใน DB)
- **`POST /api/tables`**
  - **Auth:** `SupabaseCookieAuth` (`owner`, `cashier`; โดย `sync_tables` เฉพาะ `owner`) · **CSRF:** Same-Origin · **Body Cap:** `8 KiB`
  - **Actions (`application/json`):**
    1. `sync_tables` (`owner` only): `{ action: "sync_tables", count: 1..15, storeSlug?: string }` — เพิ่ม/ลดจำนวนโต๊ะ (`MAX_TABLE_COUNT = 15`); ห้ามลดโต๊ะที่เปิดอยู่ จองอยู่ หรือมีออเดอร์/ยอดค้างชำระ (`409`)
    2. `open_session` (`owner`, `cashier`): `{ action: "open_session", tableNumber: 1..50 }` — เปิดรอบโต๊ะใหม่และออก `currentSessionToken` + `currentQrToken` (อายุ 24 ชม.); หากเปิดอยู่แล้วคืนแถวเดิมแบบ idempotent ไม่ทับ QR เดิม
    3. `renew_qr` (`owner`, `cashier`): `{ action: "renew_qr", tableNumber: 1..50, expectedQrToken: string }` — ออก QR ใหม่โดยคงรอบบิลเดิม (`currentSessionToken` เดิม); ปฏิเสธด้วย `409` หากโต๊ะยังไม่เปิดหรือ `expectedQrToken` เก่า
    4. `close_session` (`owner`, `cashier`): `{ action: "close_session", tableNumber: 1..50, expectedSessionToken: string }` — ปิดรอบโต๊ะ ล้าง QR ทันที และปิดคำขอบริการที่ค้างอยู่; ปฏิเสธด้วย `409` หาก `expectedSessionToken` ไม่ตรง หรือยังมีอาหารทำไม่เสร็จ/ยังไม่เสิร์ฟ/ยังไม่รับเงิน
  - *หมายเหตุโต๊ะรุ่นเก่า:* `open_session`, `renew_qr` และ `close_session` รองรับหมายเลขโต๊ะ `1..50` (`MAX_LEGACY_TABLE_NUMBER`) สำหรับโต๊ะที่มีอยู่จริงในร้านเดิม ขณะที่ `sync_tables` คงเพดาน `1..15`
  - **Responses:** `200`, `400`, `401`, `403`, `404`, `409`, `413`, `415`, `500`

#### 7) `GET /api/tables/validate`
- **Auth:** `CustomerQrBearer` (`Authorization: Bearer <qr_token>` หรือ query `?token=`)
- **Query Parameters:** `store` (slug หรือ UUID, ≤ 200), `table` (`1..50`), `token` (optional หากส่งผ่าน Bearer header)
- **Response `200`:**
  - ผ่าน: `{ success: true, valid: true, table: { id, tableNumber, sessionStartedAt, qrExpiresAt } }`
  - ไม่ผ่าน: `{ success: true, valid: false, reason: "table_closed" | "session_expired" | "qr_expired", message: "..." }`
- **Responses:** `200`, `400`, `404`, `500`

#### 8) `GET /api/customer/session`
- **Auth:** `CustomerQrBearer` (`Authorization: Bearer <qr_token>`)
- **Query Parameters:** `store` (slug/id), `table` (`1..50`)
- **Response `200`:** `{ success: true, data: { promptPayNumber, orders: [...], requests: [...] } }` (รวมคำขอ `pending` ทั้งหมด + `resolved` ล่าสุด 10 รายการของรอบโต๊ะนี้ และเป็นช่องทางเดียวที่ลูกค้าได้รับ `promptPayNumber`)
- **Responses:** `200`, `403` (`sessionExpired: true`), `404`, `500`

#### 9) `POST /api/customer/requests`
- **Auth:** `CustomerQrBearer` (ผ่าน `sessionToken` ใน JSON body) · **CSRF:** Same-Origin · **Body Cap:** `8 KiB` · **Rate Limit:** Cooldown 30 วินาทีต่อประเภทคำขอ + deduplicate คำขอ `pending`
- **Request Body:** `{ storeSlug: string, tableNumber: 1..50, sessionToken: string, kind: "assistance" | "bill" }`
- **Response `200`:** `{ success: true, data: { id, kind, status, createdAt, resolvedAt } }`
- **Responses:** `200`, `400`, `403` (`sessionExpired: true`), `404`, `413`, `415`, `429`, `500`

#### 10) `POST /api/customer/chat`
- **Auth:** `CustomerQrBearer` (`Authorization: Bearer <qr_token>`) · **CSRF:** Same-Origin · **Body Cap:** `24,000 B` · **Timeout:** `maxDuration = 45s` (Gemini provider timeout `20s`, 1-shot model fallback เมื่อ 404/5xx, 1-shot budget retry)
- **Rate Limit:** เว้น 5 วินาที, สูงสุด 40 ครั้ง/รอบโต๊ะ และ `CHAT_DAILY_STORE_LIMIT` (default 100) ครั้ง/ร้าน/วันเวลาไทย
- **Request Body:** `{ storeSlug: string, tableNumber: 1..50, messages: [{ role: "user" | "assistant", content: "1..1,200 chars" }] (1..9 ข้อความ, ข้อความสุดท้ายต้องเป็น "user") }`
- **Response `200`:** `{ success: true, data: { answer: string, recommendations: [{ id, name, price }] } }` (กรองเฉพาะเมนูที่ขายจริงจากฐานข้อมูล และ **ไม่บันทึกข้อความแชตลง DB**)
- **Responses:** `200`, `400`, `403` (`sessionExpired: true`), `404`, `413`, `415`, `429`, `500`, `503` (พร้อม Header `X-Chat-Request-Id`)

---

### 7.5 Service Requests (2 Routes)

#### 11) `GET /api/service-requests`
- **Auth:** `SupabaseCookieAuth` (`owner`, `cashier`)
- **Response `200`:** `{ success: true, data: [{ id, kind, tableNumber, createdAt }] }` (เฉพาะสถานะ `pending` เรียงจากเก่าสุดก่อน)

#### 12) `PATCH /api/service-requests/[id]`
- **Auth:** `SupabaseCookieAuth` (`owner`, `cashier`) · **CSRF:** Same-Origin · **Body Cap:** `8 KiB`
- **Request Body:** `{ "status": "resolved" }`
- **Response `200`:** `{ success: true, data: { id } }` (`409` หากถูกดำเนินการแล้วหรือไม่พบในร้าน)

---

### 7.6 Menu, Categories & Uploads (4 Routes)

#### 13) `GET /api/menu` & `POST /api/menu`
- **`GET /api/menu`**
  - **Auth:** Public เมื่อส่ง `?store=<slug|uuid>` หรือ `SupabaseCookieAuth` (`owner`) เมื่อไม่ส่ง `store`
  - **Response `200`:** `{ success: true, data: MenuItem[] }` (พร้อม `category`, สูงสุด 500 รายการ เรียงจากสร้างล่าสุด)
- **`POST /api/menu`**
  - **Auth:** `SupabaseCookieAuth` (`owner`) · **CSRF:** Same-Origin · **Body Cap:** `64 KiB` (JSON) หรือ `4 MiB + 64 KiB` (`multipart/form-data`) · **Rate Limit:** `OWNER_UPLOAD_LIMITS` (เฉพาะเมื่อแนบไฟล์รูป `image`)
  - **Fields:** `name` (`1..200`), `price` (ทศนิยมฐานสิบ ≥ 0 ไม่เกิน 2 ตำแหน่ง สูงสุด `20,000,000`), `description?` (≤ 1,000), `categoryId?` (UUID ของร้าน), `isAvailable?` (`boolean`), `imageUrl?` (URL ภายใต้ `<userId>/` ใน `menu-photos`) หรือ `image` (ไฟล์ภาพใน multipart)
  - **พฤติกรรม:** หากอัปโหลดรูปสำเร็จแต่ DB insert ล้มเหลว จะทำความสะอาดไฟล์ใหม่ผ่าน `cleanupFailedMenuUpload`; หาก Storage ล่มคืน `503`
  - **Responses:** `201 Created`, `400`, `401`, `403`, `413`, `415`, `429`, `500`, `503`

#### 14) `GET /api/menu/[id]`, `PATCH /api/menu/[id]`, `DELETE /api/menu/[id]`
- **Auth:** `SupabaseCookieAuth` (`owner`) · **CSRF:** Same-Origin (`PATCH`, `DELETE`) · **Body Cap:** `64 KiB` (`PATCH`)
- **`GET`:** คืน `{ success: true, data: MenuItem }` (`404` หากไม่พบในร้าน)
- **`PATCH`:** แก้ไขบางส่วนผ่าน `lib/services/menu.ts` (`name`, `price`, `categoryId`, `description`, `imageUrl`, `isAvailable`), ลบรูปเก่าเมื่อเปลี่ยน `imageUrl` และเรียก `revalidatePath("/dashboard/menu")` → `200`
- **`DELETE`:** ลบเมนู (คงประวัติใน `order_items` ผ่าน `ON DELETE SET NULL` + snapshot `menu_name`), ลบรูปใน Storage และเรียก `revalidatePath("/dashboard/menu")` → `200` `{ success: true }`

#### 15) `GET /api/categories` & `POST /api/categories`
- **`GET /api/categories`:** Public เมื่อส่ง `?store=<slug|uuid>` หรือ `SupabaseCookieAuth` (`owner`) เมื่อไม่ส่ง `store`; คืนสูงสุด 200 หมวดหมู่เรียงตาม `sortOrder ASC`
- **`POST /api/categories`:** `SupabaseCookieAuth` (`owner`) · **CSRF:** Same-Origin · **Body Cap:** `8 KiB` · **Rate Limit:** `CATEGORY_WRITE_LIMITS` (30/นาที, 300/24 ชม.)
  - **Request Body:** `{ name: "1..200 chars", sortOrder?: integer }` → **`201 Created`**

#### 16) `POST /api/upload` & `DELETE /api/upload`
- **`POST /api/upload`**
  - **Auth:** `SupabaseCookieAuth` (`owner` สำหรับ `menu-photos` & `restaurant-logos`; บัญชีที่ยังไม่มีร้านเฉพาะ `restaurant-logos`; `cashier`/`kitchen` → `403`) · **CSRF:** Same-Origin · **Body Cap:** `4 MiB + 64 KiB` (`multipart/form-data`) · **Rate Limit:** `OWNER_UPLOAD_LIMITS` หรือ `ONBOARDING_UPLOAD_LIMITS`
  - **Form Fields:** `file` (JPG/PNG/WebP/GIF ≤ 4 MiB, ตรวจ magic bytes + decode `sharp`), `bucket` (`"menu-photos"` default หรือ `"restaurant-logos"`)
  - **Response `201 Created`:** `{ success: true, url: "https://...", path: "<userId>/<uuid>.<ext>" }`
  - **Errors:** `400`, `401`, `403`, `413`, `415`, `429`, `500`, `503` (เมื่อ Storage ล่ม)
- **`DELETE /api/upload`**
  - **Auth:** `SupabaseCookieAuth` (สิทธิ์เหมือน `POST` และต้องเป็นเจ้าของ prefix `<userId>/`) · **CSRF:** Same-Origin · **Body Cap:** `8 KiB`
  - **Request Body:** `{ url: string, bucket?: "restaurant-logos" | "menu-photos" }`
  - **Response `200`:** `{ success: boolean }`

---

### 7.7 Store & Staff Management (4 Routes)

#### 17) `GET /api/store`, `POST /api/store`, `PUT /api/store`
- **`GET /api/store`**
  - เมื่อส่ง `?store=<slug|uuid>` (Public): คืนข้อมูลสาธารณะ `{ id, name, slug, logoUrl, openingTime, closingTime, currency }` (**ตัด `promptPayNumber` และ `ownerId` ออก**)
  - เมื่อไม่ส่ง `store` (`SupabaseCookieAuth`, `owner`): คืน `ownerStoreView` `{ id, name, slug, logoUrl, promptPayNumber, openingTime, closingTime, currency, createdAt, updatedAt }` (**ตัด `ownerId` ออก**)
- **`POST /api/store`**
  - **Auth:** `SupabaseCookieAuth` (`no-store user`, ปฏิเสธพนักงาน `403` และเจ้าของร้านเดิม `409`) · **CSRF:** Same-Origin · **Body Cap:** `16 KiB`
  - **Request Body:** `{ name, slug?, promptPayNumber? / promptpayNumber?, openingTime?, closingTime?, logoUrl? }` (ห้าม `slug` รูปแบบ UUID; `currency` รองรับเฉพาะ `"THB"`)
  - **Response `201 Created`:** `{ success: true, data: ownerStoreView }` (สร้างร้าน + สิทธิ์ `owner` + หมวดหมู่เริ่มต้นใน transaction ภายใต้ `lockAccount`)
- **`PUT /api/store`**
  - **Auth:** `SupabaseCookieAuth` (`owner`) · **CSRF:** Same-Origin · **Body Cap:** `16 KiB`
  - **Request Body:** Patch เฉพาะฟิลด์ที่ส่ง (`name`, `slug`, `promptPayNumber` [เบอร์โทร 10 หลักขึ้นต้น 0 / 13 หลัก / 15 หลัก หรือ null], `openingTime`, `closingTime` รูปแบบ `HH:mm`, `currency: "THB"`, `logoUrl`)
  - **Response `200`:** `{ success: true, data: ownerStoreView }` (`409` หาก `slug` ซ้ำรวม PG `23505`; ลบโลโก้เก่าใน Storage แบบ best-effort หลังบันทึก DB สำเร็จ)

#### 18) `GET /api/staff` & `POST /api/staff`
- **`GET /api/staff`:** `SupabaseCookieAuth` (`owner`) → คืนรายชื่อพนักงานสูงสุด 200 คน `{ id, storeId, name, email, role, accepted, createdAt }`
- **`POST /api/staff`:** `SupabaseCookieAuth` (`owner`) · **CSRF:** Same-Origin · **Body Cap:** `8 KiB` · **Rate Limit:** `STAFF_WRITE_LIMITS` (30/นาที, 300/24 ชม.)
  - **Request Body:** `{ email: "≤ 254 chars", role: "cashier" | "kitchen", name?: "≤ 200 chars" }` (ห้ามเพิ่มอีเมลเจ้าของร้านเอง `400`)
  - **Response `201 Created`:** `{ success: true, data: { id, storeId, name, email, role, accepted: false, userId: null, createdAt } }`
  - **Errors:** `400`, `401`, `403`, `409` (อีเมลซ้ำในร้าน รวมกรณีแข่งกันสร้าง PG `23505`), `413`, `415`, `429`, `500`

#### 19) `PATCH /api/staff/[id]` & `DELETE /api/staff/[id]`
- **Auth:** `SupabaseCookieAuth` (`owner`) · **CSRF:** Same-Origin · **Body Cap:** `8 KiB` (`PATCH`)
- **`PATCH`:** `{ role: "cashier" | "kitchen" }` → `200` พร้อมข้อมูลพนักงาน (ห้ามเปลี่ยนบทบาทเจ้าของร้าน คืน `404`)
- **`DELETE`:** ลบพนักงานหรือเพิกถอนคำเชิญ → `200` `{ success: true }` (มีผลในการเรียก API ครั้งถัดไปทันที; ห้ามลบเจ้าของร้าน คืน `404`)

#### 20) `POST /api/staff/invitations` & `DELETE /api/staff/invitations`
- **Auth:** `SupabaseCookieAuth` (ต้องเป็นบัญชีที่ยืนยันอีเมลแล้ว `email_confirmed_at` และยังไม่มีร้าน/สิทธิ์) · **CSRF:** Same-Origin · **Body Cap:** `4 KiB` · **Rate Limit:** `INVITATION_WRITE_LIMITS` (20/นาที, 100/24 ชม. ต่อผู้ใช้)
- **`POST` (ยืนยันเข้าร้าน):** `{ invitationId: uuid, storeId: string, role: "cashier" | "kitchen" }` → `200` `{ success: true, data: { redirectUrl: "/frontdesk" | "/kitchen" } }` (`409` หากบัญชีมีร้านแล้วหรือข้อมูลคำเชิญเปลี่ยน, `404` หากไม่พบคำเชิญ)
- **`DELETE` (ปฏิเสธคำเชิญ):** `{ invitationId: uuid }` → `200` `{ success: true }` (`404` หากไม่พบคำเชิญที่รอยืนยัน)

---

### 7.8 Dashboard & Reports (2 Routes)

#### 21) `GET /api/dashboard/stats`
- **Auth:** `SupabaseCookieAuth` (`owner`)
- **Response `200`:** `{ success: true, data: { todaySalesCents, todaySales, yesterdaySalesCents, yesterdaySales, growthPercent, totalOrdersCount, todayOrdersCount, completedOrdersCount, topMenu: { name, count }, chartData: [{ dateStr, dayLabel, salesCents, sales }], recentOrders: [...] } }` (คำนวณตามวันปฏิทินเวลาไทย `Asia/Bangkok` ในหน่วยสตางค์)

#### 22) `GET /api/reports`
- **Auth:** `SupabaseCookieAuth` (`owner`)
- **Query Parameters:** `range` = `"7d"` (default) | `"month"` | `"month-1"` | `"month-2"` | `"month-3"` | `"3m"`
  - **Strict Validation:** ค่า `range` อื่นที่ไม่ใช่ 6 ค่าข้างต้นคืน **`400 Bad Request`** (ไม่ fallback เป็น `"7d"` เงียบ ๆ)
- **Response `200`:** `{ success: true, data: { range, totalRevenueCents, totalRevenue, totalOrdersCount, dailySales: [...], topItems: [... (สูงสุด 10 เมนู)], receipts: { cashCents, transferCents, totalCents, paymentCount, periods: [...] }, truncated: boolean } }` (`truncated: true` เมื่อยอดออเดอร์ในช่วงเวลาชนเพดาน `MAX_REPORT_ORDERS = 20,000`)

---

### 7.9 Internal Scheduled Job (1 Route)

#### 23) `GET /api/internal/reconcile-storage` & `POST /api/internal/reconcile-storage`
- **Auth:** `CronBearer` (`Authorization: Bearer <CRON_SECRET>`) · **Timeout:** `maxDuration = 60s` (soft deadline budget `50s`)
- **Schedule:** ตั้งเวลาด้วย Vercel Schedules ใน `vercel.json` (`schedules.reconcile-storage`: `0 20 * * *` UTC = `03:00 น.` เวลาไทย, `GET`)
- **Query Parameters:** `dryRun=true` (optional — ตรวจสอบจำนวนไฟล์ค้างโดยไม่ลบไฟล์หรือแถวโควตาจริง)
- **การทำงาน:**
  1. อ่านรายการ URL ที่ยังใช้งานอยู่ใน `stores.logo_url` และ `menu_items.image_url` ก่อน (Fail-safe: หาก DB ล่มจะหยุดทันทีโดยไม่ลบไฟล์ใด)
  2. กวาดทั้ง `restaurant-logos` และ `menu-photos` แบบแบ่งหน้า ลบเฉพาะไฟล์ที่ไม่มีการอ้างอิงและมีอายุมากกว่า 24 ชั่วโมง (`DEFAULT_ORPHAN_GRACE_MS`) เป็นชุดละ 100 ไฟล์ พร้อมรายงานโฟลเดอร์ที่อ่านไม่สำเร็จ (`skippedFolders`) และหยุดอย่างสุภาพหากชน deadline (`incomplete`)
  3. **Automated Quota Pruning:** ลบแถวใน `chat_rate_limits` ที่ `last_used_at < now() - interval '30 days'` เพื่อป้องกันตารางโตสะสม (ดู [data-retention-and-privacy.md](data-retention-and-privacy.md))
- **Response `200`:** `{ success: true, dryRun, degraded, skippedFolders, incomplete, rateLimitsPruned, results: [{ bucket, referencedCount, orphanCount, removed, skippedFolders, incomplete }] }`
- **Responses:** `200`, `401`, `500`, `503` (เมื่อไม่ตั้งค่า `CRON_SECRET`)

---

## 8. Auth Route Handlers (2 Routes)

| Method & Path | Auth / CSRF | พฤติกรรมและคำตอบ |
| --- | --- | --- |
| `GET /auth/callback` | Public OAuth PKCE callback (`?code=...`) | แลก OAuth `code` เป็น Supabase session cookie พร้อม `Cache-Control: private, no-store` แล้วตรวจสิทธิ์จาก DB (`getAccessForUser`) เพื่อ redirect (`307`) ไป `/dashboard`, `/frontdesk`, `/kitchen` หรือ `/workspace` (หากยังไม่รับคำเชิญ/ยังไม่มีร้าน); หาก `code` หาย/แลกไม่สำเร็จ redirect ไป `/owner/login?error=...`; หากบัญชีสิทธิ์ขัดแย้ง redirect ไป `/access-denied`; หากขาด Supabase env จะ fail-closed (`503`/redirect ปลอดภัย) |
| `POST /auth/signout` | `SupabaseCookieAuth` + CSRF **`requireOrigin: true`** | ล้าง session ด้วย `supabase.auth.signOut()` แล้วคืน **`303 See Other`** ไป `/owner/login` พร้อม `Cache-Control: private, no-store`; ปฏิเสธ cross-origin หรือคำขอที่ไม่มี `Origin` ด้วย `403`; คืน `503` เมื่อ Supabase ล่ม; **`GET`/`HEAD` คืน `405 Method Not Allowed`** โดยไม่ออกจากระบบ |

---

## 9. Server Actions (5 Actions)

Server Actions ทั้งหมดรันบน Next.js Server Actions transport (ใช้เพดาน `experimental.serverActions.bodySizeLimit = 4 MiB + 64 KiB` ใน `next.config.ts`) และแชร์ domain logic กับ REST API ผ่าน `lib/services/`

| Action & File | Auth & Role | Input | Output / Behavior |
| --- | --- | --- | --- |
| `deleteMenuItem(menuItemId)`<br>`app/actions/menu.ts` | `requireStoreAccess(["owner"])` | `menuItemId: string` | ลบเมนูของร้านตนเองผ่าน `deleteMenuItemForStore`, ลบรูปใน `menu-photos` และเรียก `revalidatePath("/dashboard/menu")` คืน `{ success: true }` หรือ `{ success: false, error, status }` |
| `updateMenuItem(menuItemId, form)`<br>`app/actions/menu.ts` | `requireStoreAccess(["owner"])` | `menuItemId: string`, `form: FormData` (`name`, `unitPrice` หรือ `price`, `description`, `categoryId`, `isAvailable`, `removeImage`, `image`/`file`/`photo`) | ตรวจขนาด `checkFormSize` (≤ 4 MiB + 64 KiB), หากแนบไฟล์รูปจะหัก `OWNER_UPLOAD_LIMITS` + decode `sharp` + cleanup รูปใหม่หาก DB ล้มเหลว และเรียก `revalidatePath("/dashboard/menu")` คืน `{ success: true, data }` หรือ `{ success: false, error, status, retryAfter? }` |
| `signInWithGoogleOwner()`<br>`app/actions/owner-auth.ts` | Public (หน้าเข้าสู่ระบบ) | — | คำนวณ origin ที่เชื่อถือได้จาก `APP_ORIGIN` หรือ `Host` (ไม่เชื่อ `X-Forwarded-Host`), เรียก `supabase.auth.signInWithOAuth({ provider: "google", redirectTo: "<origin>/auth/callback" })` และ `redirect(data.url)` หรือคืน `{ success: false, error }` |
| `checkSlugAvailability(slug)`<br>`app/actions/owner-auth.ts` | **`requireUser()`** (ต้องล็อกอินแล้ว เพื่อป้องกัน unauthenticated slug enumeration) | `slug: string` | ตรวจรูปแบบ slug ผ่าน `validateStoreSettings` (ห้าม UUID) และตรวจว่ามีในตาราง `stores` หรือไม่ คืน `{ available: boolean, slug: string, error?: string }` |
| `createStoreOnboarding(data)`<br>`app/actions/owner-auth.ts` | `requireUser()` (ต้องยังไม่มีร้าน/สิทธิ์พนักงาน) | `FormData` หรือ `CreateStoreInput` (`name`, `slug`, `promptpayNumber`, `openingTime`, `closingTime`, `logoUrl`) | สร้างร้าน + แถว `staff` บทบาท `owner` + หมวดหมู่เริ่มต้นผ่าน `createStoreForUser` ภายใต้ `lockAccount`; คืน `{ success: true, store: ownerStoreView, redirectUrl: "/dashboard" }` (**ซ่อน `ownerId` เช่นเดียวกับ `POST /api/store`**) หรือ `{ success: false, error, redirectUrl? }` |
