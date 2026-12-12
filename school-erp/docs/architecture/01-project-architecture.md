# 01 — Project Architecture

## 1.1 Business requirements

* 16 functional phases will be added over ~18 months by more than one engineer. The structure
  must let a new module be added **without touching another module's folder**.
* A module must be removable (feature toggle off) without dead imports elsewhere.
* Server-only code must be statically impossible to import into the browser bundle.
* A reviewer must be able to answer "where does this belong?" in under five seconds.

## 1.2 Layering rules (dependency direction)

```
app/            (routes, layouts — thin: auth + data fetch + compose)
  ↓ may import
features/<domain>/   (the module: schema, actions, queries, components)
  ↓ may import
components/     (design system + shared, domain-agnostic)
lib/            (cross-cutting: auth, supabase, actions, audit, files, notify, format)
types/          (generated + hand-written contracts)
```

Hard rules, enforced in review and by `eslint` `no-restricted-imports`:

| Rule | Meaning |
|---|---|
| R1 | `features/a` **must not** import from `features/b`. Shared logic moves to `lib/` or `components/`. |
| R2 | `components/**` must not import from `features/**` or from `lib/auth/session`. |
| R3 | Any file that reads a secret, a cookie, or the service-role key starts with `import 'server-only'`. |
| R4 | `app/**/page.tsx` contains no business logic — it authorises, fetches, and renders. |
| R5 | Client components never import a server action's module transitively for types; types live in `features/<d>/types.ts` or `lib/actions/types.ts`. |
| R6 | A `features/<d>/actions.ts` file only exports `async` functions marked `'use server'`. |

The existing repo already honours R3/R6 (`src/lib/actions/result.ts`, `src/lib/auth/session.ts`)
and R5 (`lib/actions/types.ts` split out from `result.ts` precisely so clients can import it).

## 1.3 Target folder structure

Existing paths are marked ✅; new paths are marked ➕.

```
src/
├── app/
│   ├── (auth)/                      ✅ login, forgot-password, reset-password, setup
│   │   ├── verify-otp/              ➕ phone/OTP step
│   │   ├── two-factor/              ➕ TOTP challenge
│   │   └── callback/                ➕ OAuth return (route handler)
│   ├── (dashboard)/                 ✅ the tenant shell (sidebar + header)
│   │   ├── dashboard/               ✅ role-aware widget board
│   │   ├── <module>/                ✅ admission, students, staff, attendance, fees, communication
│   │   ├── reports/                 ➕ report runner + builder
│   │   ├── files/                   ➕ document manager
│   │   └── settings/                ✅ 30+ settings screens
│   ├── (super)/                     ✅ vendor console: schools, plans, tenants, global audit
│   ├── (portal)/                    ➕ parent/student self-service shell (different chrome)
│   ├── api/
│   │   ├── webhooks/<provider>/     ➕ payment, SMS DLR, email bounce
│   │   ├── cron/<job>/              ➕ Vercel Cron entry points
│   │   └── v1/                      ➕ mobile REST surface (token-authenticated)
│   ├── layout.tsx                   ✅ providers root
│   ├── error.tsx / not-found.tsx    ➕ global error + 404 boundaries
│   └── globals.css                  ✅ Tailwind v4 + token layer
│
├── features/<domain>/               ✅ 22 domains exist
│   ├── schema.ts                    Zod: the single source of validation truth
│   ├── types.ts                     domain types, client-safe
│   ├── queries.ts                   ➕ server-side reads (RSC), cached
│   ├── actions.ts                   'use server' mutations
│   ├── constants.ts                 enums, labels, option lists
│   ├── permissions.ts               ➕ the page keys this domain owns
│   └── components/                  domain UI (client + server)
│
├── components/
│   ├── ui/                          ✅ shadcn primitives (27 today → 40, §07)
│   ├── shared/                      ✅ DataTable, RecordManager, FormFields, States …
│   ├── layout/                      ✅ sidebar, header, global search, notification bell
│   ├── charts/                      ➕ ChartCard + wrapped chart primitives
│   └── icons.ts                     ✅ single lucide re-export (keeps tree-shaking honest)
│
├── providers/                       ➕ extracted from app/layout.tsx
│   ├── query-provider.tsx           TanStack Query client
│   ├── theme-provider.tsx           next-themes + tenant theme injection
│   ├── session-provider.tsx         client mirror of SessionContext (read-only)
│   └── realtime-provider.tsx        Supabase channel lifecycle
│
├── hooks/                           ➕ useDebounce, useTableState, usePermission,
│                                      useRealtimeList, useOptimisticAction, useMediaQuery
│
├── lib/
│   ├── auth/                        ✅ permissions.ts, session.ts  (+ scope.ts ➕, mfa.ts ➕)
│   ├── supabase/                    ✅ client, server, middleware (+ admin.ts ➕ service-role)
│   ├── actions/                     ✅ crud.ts, result.ts, types.ts
│   ├── audit.ts                     ✅ (+ with-audit.ts ➕ wrapper)
│   ├── notify/                      ➕ inapp.ts, outbox.ts, templates.ts
│   ├── files/                       ➕ upload.ts, signed-url.ts, quota.ts
│   ├── reports/                     ➕ definition.ts, export-csv.ts, export-xlsx.ts, pdf.ts
│   ├── settings.ts                  ➕ typed settings resolver + cache
│   ├── features.ts                  ➕ feature-toggle resolver
│   ├── rate-limit.ts                ➕
│   ├── device.ts                    ✅
│   ├── env.ts / format.ts / forms.ts / utils.ts / navigation.ts   ✅
│   └── brand.ts                     ➕ vendor-facing product name/marks
│
├── services/                        ➕ outbound adapters, one file per provider
│   ├── email/{smtp,resend,ses}.ts
│   ├── sms/{msg91,twilio}.ts
│   ├── push/fcm.ts
│   ├── whatsapp/cloud-api.ts
│   ├── payments/{razorpay,stripe}.ts
│   └── storage/supabase.ts
│
├── emails/                          ➕ React Email templates (server-rendered to HTML)
└── types/
    ├── database.ts                  ✅ generated from Supabase
    └── app.ts                       ➕ hand-written cross-cutting types

supabase/
├── migrations/                      ✅ 0001–0016 (→ 0028, §16)
├── functions/                       ➕ Edge Functions
│   ├── message-worker/              outbox drain, retry/backoff
│   ├── report-render/               PDF/XLSX generation
│   ├── tenant-backup/               nightly per-tenant export
│   └── scheduled-jobs/              digests, quota rollups
└── seed/                            ➕ plans, permission groups, role templates

scripts/
├── seed-demo.mjs                    ✅
├── check-invariants.mjs             ➕ I1–I12 (§00.4)
├── check-drift.mjs                  ➕ compares live schema to migrations
└── gen-types.sh                     ➕ supabase gen types typescript
```

## 1.4 Route group contract

| Group | Chrome | Auth requirement | Redirect on failure |
|---|---|---|---|
| `(auth)` | Centred card, tenant logo by subdomain | none (public) | authenticated → role home |
| `(dashboard)` | Sidebar + header + command palette | `requireTenant()` | no session → `/login`; no school → `/setup`; super admin → `/schools` |
| `(super)` | Vendor console chrome | `requireSuperAdmin()` | non-super → `/dashboard` |
| `(portal)` | Minimal parent/student chrome | `requireTenant()` + role in `('parent','student')` | staff → `/dashboard` |
| `api/v1` | none | Bearer token (§04.9) | 401 JSON |
| `api/webhooks` | none | provider signature | 401 JSON, never a redirect |

This is already implemented for the first three groups in `src/lib/supabase/middleware.ts`;
`(portal)` and `api/*` extend the same switch.

## 1.5 File & symbol naming

| Thing | Convention | Example |
|---|---|---|
| Files | `kebab-case.ts(x)` | `notification-bell.tsx` |
| React components | `PascalCase` | `AuditTimeline` |
| Server actions | `verbNoun` | `createFeeStructure` |
| Zod schemas | `nounSchema` + `NounInput` type | `studentSchema`, `StudentInput` |
| DB tables | `snake_case`, plural | `fee_structure_items` |
| DB functions | `snake_case`, verb-first | `record_usage`, `can_do` |
| Page keys | `snake_case` singular domain | `student_letters` |
| Storage buckets | `<scope>-<kind>` | `tenant-documents` |
| Migrations | `NNNN_topic.sql`, 4-digit | `0017_soft_delete.sql` |

## 1.6 Data-access contract

Three and only three ways data moves:

1. **RSC read** — `features/<d>/queries.ts`, called from a `page.tsx` after `requirePage()`.
   Uses the request-scoped anon client (RLS applies). Wrapped in `cache()` when reused across
   components in one render (the pattern `getSession()` already uses).
2. **Server action write** — `features/<d>/actions.ts`, wrapped by `guardedAction` or produced
   by `makeCrudActions`. Authorises → validates → mutates → audits → `revalidatePath`.
3. **Client interactive read** — TanStack Query hitting a server action or a narrow route
   handler, only for search-as-you-type, infinite lists, and realtime-backed views.

The **service-role key is used in exactly four places**: user provisioning, the message worker,
the report renderer, and tenant backup. Each lives behind `lib/supabase/admin.ts` which
`throw`s if imported outside a server context, and every call site must pass an explicit
`schoolId` that it has already authorised.

## 1.7 Error handling architecture

| Layer | Mechanism | User sees |
|---|---|---|
| Zod | `invalid(err)` → `fieldErrors` | inline field messages |
| Server action | `ActionResult` union, never throws | toast + inline |
| Postgres | `describeError()` maps 23505/23503/23514/23P01/42501/PGRST116 | human sentence |
| RSC render | `error.tsx` per route group | recoverable error card with retry |
| Unhandled | root `error.tsx` + `global-error.tsx` | branded fallback + incident id |
| Not found | `not-found.tsx` per group | "record not found" with back link |

`ActionResult` and `describeError` are already implemented in `src/lib/actions/result.ts`;
the remaining work is the boundary files and an `incidentId` (a ULID logged with the error).

## 1.8 Acceptance criteria

- [ ] `eslint` fails on a `features/a → features/b` import.
- [ ] `eslint` fails on `supabase.from(...).insert(...)` outside `features/*/actions.ts` and `lib/`.
- [ ] Every route group has `loading.tsx`, `error.tsx`, `not-found.tsx`.
- [ ] `providers/` extracted; `app/layout.tsx` is under 40 lines.
- [ ] `npm run check:invariants` passes (I1–I12).
- [ ] A new module can be scaffolded from `scripts/new-feature.mjs` producing the 6 canonical files.

## 1.9 Future enhancements

* Turborepo split (`apps/web`, `apps/portal`, `packages/ui`, `packages/db`) once the mobile
  BFF lands — not before, the coordination cost is not yet paid for.
* Module manifest (`features/<d>/manifest.ts`) declaring pages, permissions, widgets,
  notification types and report definitions, so the sidebar, permission matrix and dashboard
  registry are all generated from one declaration instead of three hand-kept lists.
