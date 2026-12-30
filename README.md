# ScanSip — QR Table Ordering for Restaurants

> ระบบสั่งอาหารผ่าน QR Code สำหรับร้านอาหาร: ลูกค้าสแกนสั่งเองที่โต๊ะ ครัวรับออเดอร์ทันที หน้าร้านเสิร์ฟและรับเงินได้ในจอเดียว

ScanSip is a full-stack web app that runs a restaurant's whole table cycle: the staff opens a table, customers scan a QR code to browse the menu and order from their phones, the kitchen works through tickets on a touch screen, and the front desk serves, takes cash or PromptPay payment, and closes the bill.

![CI](https://github.com/Tewan0/project_scansip/actions/workflows/ci.yml/badge.svg)

<!-- Add screenshots here, e.g. ![Customer menu](docs/screenshots/customer-menu.png) -->

## Features

**Customers (no app or login, just a QR scan)**
- Browse the menu by category, build a cart and send orders; reorder into the same bill
- Live order status: waiting, cooking, ready, served
- Call staff or request the bill from the table
- **AI menu assistant** (Google Gemini) that suggests dishes within a budget; names and prices always come from the database, never from the model

**Kitchen**
- Touch-friendly ticket board, oldest first, colour-coded by waiting time
- Mark single items or a whole order as cooking or done

**Front desk**
- Table map showing each table's state (free, ordering, waiting for kitchen, ready to serve, awaiting payment)
- Combined bill per table session, cash with change calculation, PromptPay QR transfers
- Payment history per bill; a table only closes once everything is served and paid

**Owner**
- Menu and category management with image upload
- Staff invitations by Google account with three roles: owner, front desk, kitchen
- Store settings, table count and sales reports with export

## Tech stack

| Layer | Tools |
| --- | --- |
| Frontend | Next.js 16 (App Router), React 19, TypeScript, Tailwind CSS 4, shadcn/ui |
| Backend | Next.js Route Handlers (REST API + `GET /api/health`), Server Actions, and `lib/services/` domain layer |
| Database | PostgreSQL on Supabase, Drizzle ORM, 17 journaled SQL migrations (`0000`–`0016`) |
| Auth & storage | Supabase Auth (Google OAuth), Supabase Storage (via `utils/supabase/storage-io.ts` + daily orphan & quota pruning) |
| AI | Google Gemini API with structured outputs |
| Testing | Node.js test runner (automated unit/handler suites + PostgreSQL SQL smoke checks) |
| CI | GitHub Actions: type check, lint (zero warnings), tests, production build, and CodeQL |
| Hosting | Vercel (with daily Vercel Schedules in `vercel.json`) |

## Architecture

```mermaid
flowchart LR
    C["Customer phone (QR page)"] -->|REST| Proxy["proxy.ts (CSRF + page auth)"]
    K["Kitchen screen"] -->|REST| Proxy
    F["Front desk"] -->|REST| Proxy
    O["Owner dashboard"] -->|REST & Server Actions| Proxy
    Proxy --> Routes["Route Handlers & Server Actions"]
    Routes --> Svc["lib/services & domain libs"]
    Svc -->|Drizzle ORM| DB[("PostgreSQL (Supabase)")]
    Svc -->|Storage adapter| ST["Supabase Storage (menu images)"]
    Svc --> AI["Gemini API"]
```

Every read and write goes through the server. Row Level Security is on for all tables and direct Data API access is revoked, so the browser can never query the database by itself. Each API route checks the signed-in user's role and store before touching data.

## Security and reliability

Designed with the OWASP Top 10 in mind:

- **Access control:** role and store checks in every route handler, with tests for cross-role and cross-store requests
- **Expiring QR codes:** each table session gets a new QR token valid for 24 hours; closing the table invalidates it at once
- **Rate limiting:** limits on orders per table, uploads per account and AI questions per table and store, stored in PostgreSQL so they hold across serverless instances
- **Idempotent orders:** a request ID stops double-tapped or retried orders from being created twice
- **Concurrency:** PostgreSQL transaction and advisory locks for opening and closing tables, payments and staff invitations
- **Input limits:** request bodies are size-checked while streaming; uploads are checked by file signature and decoded, not just by extension
- **Money in satang:** amounts are stored as integers and re-checked on the server before a payment is saved
- **AI guardrails:** the model only sees the store's public menu, has no tools to change data, and its suggested item IDs are filtered against the real menu

## Getting started

Requirements: Node.js 24 and a Supabase project with Google sign-in enabled.

```bash
git clone https://github.com/Tewan0/project_scansip.git
cd project_scansip
npm ci
cp .env.example .env.local   # fill in your Supabase and Gemini keys
npm run db:migrate           # apply versioned SQL migrations (or db:push for throwaway dev DB)
npm run dev
```

Open http://localhost:3000.

| Variable | Purpose |
| --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Supabase project (public) |
| `SUPABASE_SERVICE_ROLE_KEY` | Server-only key for storage uploads |
| `DATABASE_URL` | PostgreSQL connection string used by Drizzle |
| `GEMINI_AI_API_KEY` | Optional. Without it the AI assistant reports it is unavailable and ordering still works |
| `CHAT_DAILY_STORE_LIMIT` | Optional. AI questions per store per day (default 100) |
| `APP_ORIGIN`, `NEXT_PUBLIC_APP_ORIGIN` | Optional. Canonical OAuth origin and public display origin for store links |
| `DB_POOL_MAX` | Optional. Per-instance PostgreSQL pool size in serverless environments (1–20, default 5) |
| `CRON_SECRET` | Optional. Bearer secret for `/api/internal/reconcile-storage` daily orphan cleanup |

## Scripts

| Command | What it does |
| --- | --- |
| `npm run dev` | Start the dev server |
| `npm test` | Run the test suite |
| `npm run lint` | Run ESLint |
| `npm run build` | Production build |
| `npm run db:generate` | Generate a migration from `db/schema.ts` |
| `npm run db:migrate` | Apply journaled SQL migrations (`drizzle/meta/_journal.json`) |
| `npm run db:studio` | Open Drizzle Studio |

## Project structure

```
app/          pages and API routes (customer, kitchen, frontdesk, dashboard, api/)
components/   UI components
db/           Drizzle schema and database client
drizzle/      SQL migrations
lib/          business logic: billing, payments, permissions, rate limits, QR, AI
tests/        automated tests and SQL smoke checks
docs/         design notes and guides (Thai)
```

## Documentation

- [API reference](docs/api-reference.md) & [OpenAPI 3.1 spec](docs/openapi.yaml): 23 REST routes, 2 Auth routes, 5 Server Actions, limits, and error codes
- [Disaster recovery runbook](docs/disaster-recovery-runbook.md): RPO/RTO targets, backup policy, 6 recovery scenarios, and quarterly restore drill
- [Data retention and privacy](docs/data-retention-and-privacy.md): PII inventory, 30-day counter pruning, export/offboarding, and PDPA/accounting sign-off
- [Roles and kitchen](docs/roles-and-kitchen.md): permission table and staff flow
- [Demo guide](docs/demo-features.md): serving, payments and the AI assistant
- [QR expiry](docs/customer-qr-expiry.md)
- [Order and upload limits](docs/write-abuse-protection.md)
- [Security maintenance](docs/security-maintenance.md)
- [ADR-001: Domain services & migrations](docs/adr/0001-domain-services-and-migrations.md)
