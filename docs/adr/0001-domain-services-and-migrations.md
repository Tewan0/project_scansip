# ADR-001: Domain Service Layer, Unidirectional Transport Boundaries, and Migration Journal Integrity

- **Status:** Accepted
- **Date:** 2026-12-29
- **Context:** See [ARCHITECTURE-AUDIT.md](../../ARCHITECTURE-AUDIT.md) (`AFND-01`–`AFND-10`)

## Context

ScanSip serves both REST Route Handlers (`app/api/**`) and Next.js Server Actions (`app/actions/**`) on a stateless Next.js 16 + Drizzle ORM + Supabase PostgreSQL/Storage architecture. Over successive feature iterations, four architectural drift issues emerged:

1. **Migration Journal Drift:** `drizzle/0014_transfer_ref_and_staff_guards.sql` was added manually without updating `drizzle/meta/_journal.json` or generating `0014_snapshot.json`, while runtime queries selected `bill_payments.transfer_ref` unconditionally.
2. **Split Write Ownership & Reverse Dependencies:** Menu edits (`updateMenuItem` vs `PATCH /api/menu/[id]`) and store onboarding (`createStoreOnboarding` vs `POST /api/store`) diverged in Storage cleanup, relation projections, and HTTP conflict status codes, and two API routes imported `"use server"` actions in reverse (`app/api -> app/actions`).
3. **Unwired Background Reconciliation & Auth Fan-Out:** `lib/storage-reconcile.ts` had zero runtime callers and no pagination/chunking; `proxy.ts` invoked `supabase.auth.getUser()` on every `/api/*` request even though Route Handlers already validate/refresh sessions via `cookies()` or QR tokens; `DashboardLayout` discarded resolved `store`/`user` data forcing `DashboardShell` to re-fetch.
4. **Module & Provider Boundary Leakage:** Type cycle between `EditMenuItemModal.tsx` and `app/dashboard/menu/page.tsx`, missing `import "server-only"` on DB/admin primitives, direct `createAdminClient().storage` calls across 6 files, and hardcoded `project-scansip.vercel.app` strings in UI components.

## Decision

1. **Single Domain Service Layer (`lib/services/`):** Shared write business logic for menu (`lib/services/menu.ts`) and store creation (`lib/services/store.ts`) lives in `server-only` services. Both `app/api/**` and `app/actions/**` act strictly as thin transport wrappers (auth, CSRF/body parsing, HTTP status or `revalidatePath`).
2. **Enforced Unidirectional Imports:** ESLint `no-restricted-imports` prevents `app/api/**` from importing `@/app/actions/*` or bypassing `@/utils/supabase/storage-io` to call `@/utils/supabase/admin`. Shared UI/domain types (`Category`, `MenuItem`) live in `lib/menu-fields.ts`, and `AccessError` lives in leaf module `lib/access-error.ts`.
3. **Drizzle Migration Parity & Hot-Path Indexes:** Every SQL migration must be generated/journaled in `drizzle/meta/_journal.json` with a matching snapshot, verified automatically by unit test (`tests/architecture-fixes.test.mjs`). `package.json` exposes `"db:migrate": "drizzle-kit migrate"`. Hot-path indexes on `tables(current_qr_token / current_session_token)` and `orders(store_id, created_at / status / session_token)` are tracked in `0015_hot_path_indexes.sql`.
4. **Self-Authenticating APIs & Fail-Closed Proxy:** `utils/supabase/middleware.ts` enforces `Cache-Control: private, no-store` and same-origin CSRF checks on mutating `/api/*` routes, skips duplicate `supabase.auth.getUser()` on known self-authenticating API routes, and fails closed (`503`) on protected page paths when Supabase env vars are absent. `DashboardLayout` passes `initialStore` and `initialUser` props to `DashboardShell`.
5. **Paginated Storage Reconciliation Cron:** `lib/storage-reconcile.ts` paginates all bucket entries (`utils/supabase/storage-io.ts`) and removes orphans in 100-item chunks, triggered daily by `vercel.json` via the `CRON_SECRET`-authenticated `/api/internal/reconcile-storage` route.
6. **Portable Origin & Compact Serverless DB Pool:** UI store-link previews use `lib/public-origin.ts` (`NEXT_PUBLIC_APP_ORIGIN` or `/r/`), and `db/index.ts` caches its pool globally with a compact serverless default (`max: 5`, overridable via `DB_POOL_MAX`).

## Alternatives Considered

- **Status quo (documentation-only discipline):** Rejected because dual entry points had already diverged in production code and manual SQL files had already drifted from `_journal.json`.
- **Delete all Server Actions and rewrite forms to REST:** Rejected because existing Server Action forms (`EditMenuItemModal`, `OwnerOnboardingPage`, `OwnerLoginPage`) and their test coverage work reliably; thin wrappers over `lib/services/` achieve consistency at a fraction of the risk.
- **Full platform migration away from Supabase/Vercel:** Rejected as premature for current café scale; isolating Storage I/O and removing hardcoded hostnames delivers most portability benefits without downtime or data-transfer risk.

## Tradeoffs

- **Pros:** Single source of truth for menu/store mutations, zero circular imports, ~50% fewer Supabase Auth round-trips on staff polling, fail-closed proxy misconfiguration handling, automated orphan-upload cleanup, and CI-verified Drizzle journal integrity.
- **Cons:** Introduces one additional internal layer (`lib/services/` and `utils/supabase/storage-io.ts`) and requires setting `CRON_SECRET` in production to activate automated storage cleanup (defaults to fail-closed `503` when unset).

## Migration & Reversal Point

1. Apply additive migrations `0014` and `0015` on PostgreSQL (`npm run db:migrate`) before deploying code that reads `transfer_ref`.
2. Deploy updated application code; optionally configure `CRON_SECRET`, `NEXT_PUBLIC_APP_ORIGIN`, and `DB_POOL_MAX`.
3. **Reversal Point:** All application refactors preserve existing public routes, Server Action names, and additive DB columns, so application changes can be rolled back cleanly via `git revert` while leaving additive columns/indexes (`0014`, `0015`) safely in place.
