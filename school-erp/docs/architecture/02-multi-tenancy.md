# 02 — Multi-Tenant Architecture

## 2.1 Business requirements

| # | Requirement |
|---|---|
| BR-1 | One deployment serves every customer. A tenant is created in < 60 seconds, self-serve or by the vendor. |
| BR-2 | No query, export, report, search result, notification or file may ever cross a tenant boundary. Isolation is proven, not assumed. |
| BR-3 | A trust may run several **campuses** (physically separate schools sharing a licence) and each campus several **branches** (wings/shifts: Morning/Evening, Primary/Senior). |
| BR-4 | All operational data is scoped to an **academic session**; switching session changes the whole app's frame of reference without a page reload of the shell. |
| BR-5 | Each tenant gets `<slug>.eduorbiq.com` immediately and may attach a custom domain later. |
| BR-6 | Logo, colours, favicon, report header/footer, login banner and product name are per-tenant. |
| BR-7 | Timezone, locale, date format, currency, week start, financial-year start are per-tenant and respected in every render, export and scheduled job. |
| BR-8 | SMTP, SMS, WhatsApp, payment gateway and storage credentials are per-tenant, encrypted, and testable from the UI. |
| BR-9 | Plan tier gates modules and quotas (students, staff, storage, SMS, email). Exceeding a quota is refused with a clear upsell, never silently truncated. |
| BR-10 | A tenant can export its complete data (GDPR/DPDP portability) and the vendor takes a nightly per-tenant backup. |
| BR-11 | Tenant suspension (non-payment) makes the app read-only, not deleted; deletion is a 30-day soft window then a purge. |

## 2.2 The tenancy model

```
schools (TENANT ROOT — the RLS key)
  ├── campuses            ➕  physical school under one licence
  │     └── branches      🟡  exists; re-parented to campus
  ├── academic_sessions   ✅  2026-27, with terms ✅
  ├── school_settings     ✅  1:1 configuration
  ├── school_domains      ➕  subdomain ✅ (on schools) + custom domains
  ├── school_integrations ✅  credentials per kind
  ├── school_subscriptions✅ → subscription_plans ✅
  ├── tenant_usage        ✅  monthly metering
  └── tenant_backups      ➕  export artefacts
```

**ADR-08 restated:** `school_id` is the *only* RLS key. Campus and branch are **scope filters**
layered on top via the permission scope engine (§04.6), not additional RLS predicates. Adding a
second mandatory key to 63 tables' policies would double policy cost on every row for a
requirement (cross-campus admins) that most tenants want anyway.

### 2.2.1 Session (academic year) resolution

The active session is **not** a column on `profiles` — two users at different desks may be
working in different sessions during a rollover. Resolution order:

1. `?session=<id>` search param (deep links, printed report footers)
2. `eo_session` cookie (set by the session switcher, `httpOnly=false`, 1 year)
3. `academic_sessions.is_current = true` for the tenant
4. most recent `start_date` ≤ today

Implemented once in `lib/session-context.ts` → `getActiveSession()`, `cache()`d per request, and
**every** module query takes `academicSessionId` as an explicit argument. A query that reads
session-scoped data without that argument is a review failure.

## 2.3 Database tables

### Built (verify only)
`schools` ✅ · `school_settings` ✅ · `school_integrations` ✅ + `school_integration_status` view ✅ ·
`subscription_plans` ✅ · `school_subscriptions` ✅ · `tenant_usage` ✅ · `academic_sessions` ✅ ·
`terms` ✅ · `branches` 🟡 · `holidays` ✅ · `working_days` ✅

### New — `0017`/`0027`

```sql
-- Campus: a physical school inside a group licence.
create table if not exists public.campuses (
  id          uuid primary key default gen_random_uuid(),
  school_id   uuid not null references public.schools(id) on delete cascade,
  name        text not null,
  code        text not null,
  address     text,
  phone       text,
  email       text,
  timezone    text,                       -- null → inherit school_settings.timezone
  is_primary  boolean not null default false,
  is_active   boolean not null default true,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (school_id, code)
);

-- Exactly one primary campus per tenant.
create unique index if not exists idx_campuses_primary
  on public.campuses (school_id) where is_primary;

-- Re-parent the existing branches table onto campuses.
alter table public.branches add column if not exists campus_id uuid
  references public.campuses(id) on delete cascade;
alter table public.branches add column if not exists shift text
  check (shift is null or shift in ('morning', 'afternoon', 'evening', 'general'));

-- Custom + vanity domains.
create table if not exists public.school_domains (
  id            uuid primary key default gen_random_uuid(),
  school_id     uuid not null references public.schools(id) on delete cascade,
  domain        text not null unique,     -- 'erp.dpsvasant.edu.in'
  kind          text not null default 'custom' check (kind in ('subdomain', 'custom')),
  is_primary    boolean not null default false,
  verify_token  text not null default encode(gen_random_bytes(16), 'hex'),
  verified_at   timestamptz,
  ssl_status    text not null default 'pending'
                  check (ssl_status in ('pending', 'issued', 'failed')),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create unique index if not exists idx_school_domains_primary
  on public.school_domains (school_id) where is_primary;
create index if not exists idx_school_domains_school on public.school_domains(school_id);

-- Tenant backup artefacts.
create table if not exists public.tenant_backups (
  id           uuid primary key default gen_random_uuid(),
  school_id    uuid not null references public.schools(id) on delete cascade,
  kind         text not null check (kind in ('scheduled', 'manual', 'pre_purge', 'portability')),
  status       text not null default 'queued'
                 check (status in ('queued', 'running', 'ready', 'failed', 'expired')),
  storage_path text,
  size_bytes   bigint,
  table_counts jsonb not null default '{}'::jsonb,
  error        text,
  requested_by uuid references public.profiles(id) on delete set null,
  expires_at   timestamptz,
  created_at   timestamptz not null default now(),
  completed_at timestamptz
);
create index if not exists idx_tenant_backups_school
  on public.tenant_backups(school_id, created_at desc);

-- Lifecycle on the tenant itself.
alter table public.schools add column if not exists status text not null default 'active'
  check (status in ('trial', 'active', 'past_due', 'suspended', 'pending_delete', 'archived'));
alter table public.schools add column if not exists trial_ends_at timestamptz;
alter table public.schools add column if not exists purge_after timestamptz;
alter table public.schools add column if not exists group_id uuid;   -- trust/group grouping
```

### Relations

| Parent | Child | Cardinality | On delete |
|---|---|---|---|
| `schools` | everything tenant-scoped | 1:N | cascade |
| `schools` | `campuses` | 1:N | cascade |
| `campuses` | `branches` | 1:N | cascade |
| `schools` | `academic_sessions` | 1:N | cascade |
| `academic_sessions` | `terms` | 1:N | cascade |
| `schools` | `school_settings` | 1:1 | cascade |
| `schools` | `school_subscriptions` | 1:1 | cascade |
| `subscription_plans` | `school_subscriptions` | 1:N | restrict |
| `schools` | `school_domains` | 1:N | cascade |

### Indexes

| Index | Table | Purpose |
|---|---|---|
| `idx_schools_subdomain` ✅ | `schools(lower(subdomain)) where subdomain is not null` | host → tenant lookup |
| `idx_profiles_school` ✅ | `profiles(school_id)` | RLS helper + user lists |
| `idx_tenant_usage_period` ✅ | `tenant_usage(period desc)` | billing rollup |
| `idx_campuses_primary` ➕ | partial unique | one primary campus |
| `idx_school_domains_primary` ➕ | partial unique | one primary domain |
| `idx_<table>_school_created` | every high-volume tenant table `(school_id, created_at desc)` | the default list query |
| `idx_<table>_school_session` | session-scoped tables `(school_id, academic_session_id)` | session frame |

**Composite ordering rule:** `school_id` first in every composite index. RLS injects
`school_id = …` into every plan, so a leading `school_id` makes the index usable for both the
policy predicate and the query filter.

## 2.4 API design

Server actions (`features/organization/actions.ts`, `features/settings/actions.ts`):

```ts
provisionTenant(input: TenantProvisionInput): ActionResult<{ schoolId: string }>   // super admin
updateTenantProfile(input: SchoolProfileInput): ActionResult<void>
createCampus / updateCampus / archiveCampus
createBranch  / updateBranch  / archiveBranch
setActiveSession(sessionId: string): ActionResult<void>                            // sets eo_session cookie
addCustomDomain(domain: string): ActionResult<{ verifyToken: string }>
verifyCustomDomain(id: string): ActionResult<{ verified: boolean }>
requestTenantBackup(kind: 'manual' | 'portability'): ActionResult<{ backupId: string }>
suspendTenant / resumeTenant / schedulePurge                                       // super admin
```

Postgres functions:

| Function | State | Signature |
|---|---|---|
| `current_school_id()` | ✅ | `→ uuid`, stable, security definer |
| `is_super_admin()` | ✅ | `→ boolean` |
| `is_school_admin()` | ✅ | `→ boolean` |
| `school_by_subdomain(text)` | ✅ | `→ tenant row` for the login screen |
| `record_usage(kind, delta)` | ✅ | increments `tenant_usage` |
| `usage_remaining(kind)` | ✅ | `→ integer`, null = unlimited |
| `assert_quota(kind, delta)` | ➕ | raises `EO_QUOTA_EXCEEDED` — **this is the missing enforcement** |
| `school_by_host(text)` | ➕ | resolves subdomain **or** custom domain |
| `provision_tenant(jsonb)` | ➕ | transactional: school + settings + session + roles + admin |

### Quota enforcement (the F10 gap)

```sql
create or replace function public.assert_quota(p_kind text, p_delta integer default 1)
returns void language plpgsql stable security definer set search_path = public as $$
declare v_left integer;
begin
  v_left := public.usage_remaining(p_kind);
  if v_left is not null and v_left < p_delta then
    raise exception 'EO_QUOTA_EXCEEDED:%', p_kind
      using hint = 'Upgrade the subscription plan to add more ' || p_kind;
  end if;
end $$;
```

Called from `before insert` triggers on `students`, `staff`, from `lib/files/upload.ts`
(storage MB), and from the message worker (SMS/email credits). `describeError()` gains a
mapping so `EO_QUOTA_EXCEEDED:students` renders as *"Your plan allows 500 students. Upgrade to
add more."* with a link to `/settings/subscription`.

## 2.5 User flows

**Tenant provisioning (vendor)**
`/schools → New School` → name, code, subdomain (live availability check), plan, admin name +
email → `provision_tenant()` in one transaction: `schools` row → `seed_tenant_settings()` (✅
already triggered by `trg_school_settings_seed`) → default academic session → 8 system roles
from permission-group templates → admin `auth.users` invite → welcome email → audit
`create/school`.

**Self-serve trial**: same, minus the vendor, with `status='trial'`, `trial_ends_at = now()+14d`,
plan = `trial`, and a banner counting down.

**Custom domain**: Settings → Branding → Domains → enter domain → show `CNAME eo-verify.<token>` →
poll `verifyCustomDomain` → on success register with Vercel Domains API → `ssl_status='issued'` →
set primary → old subdomain keeps working as a permanent redirect.

**Session rollover**: Settings → Academic Sessions → New → dates + terms → Promotion run moves
students (`promotion_runs` ✅) → `is_current` flips → every user's next request resolves the new
session; a toast announces the change.

**Suspension**: payment fails → `status='past_due'` (banner, full access) → +7 days →
`status='suspended'`: middleware allows only `/settings/subscription`, `/login`, exports and
read-only lists; every server action returns `EO_TENANT_SUSPENDED`.

### 2.5.1 Host routing — the address IS the tenant

`schools.subdomain` resolves a tenant before anybody signs in (`school_by_subdomain`,
`security definer`, callable by `anon`). For a long time that was the *only* thing it did:
it chose the crest on the sign-in card and narrowed the door list, and from the moment a
session existed nothing looked at the address again.

The tenant a request could read came from `profiles.school_id` alone. So one school's
session worked at **every** school's address — serving its own rows under somebody else's
banner. Nothing leaked; RLS was never fooled. That is precisely why it went unnoticed:
every row was correct, and only the name above them was wrong.

`lib/tenant-scope.ts` closes it. An address resolves to one of four scopes, and
`hostVerdict()` — a pure function, so the whole table is asked directly in
`scripts/ci/routing.mjs` (G10) — decides what a session may do there:

| Scope | Address | Verdict |
|---|---|---|
| `neutral` | `localhost`, previews, `app.` / `www.`, the apex | pass — the profile decides, as before |
| `master` | `master.<domain>` | operators pass to `/master`; everyone else → `APP_HOST` |
| `tenant` | a registered, **active** school | that school's sessions pass; an operator → `MASTER_HOST`; any other school → `/choose-school` |
| `unknown` | names a school that does not exist | **404**, whoever is asking |

Four rules that hold the whole thing together:

1. **Resolved after the public prefixes.** Payment webhooks, attendance terminals and the
   cron sweeper arrive with no session and no tenant in the address. Refusing them because
   a hostname did not resolve is the failure `PUBLIC_PREFIXES` has already learned three
   times.
2. **A failed lookup is `neutral`, never `unknown`.** No answer is not a negative answer —
   reading a slow query as "there is no such school" turns one blip into every tenant's
   address answering 404 at once.
3. **The verdict is applied after `/choose-school` is let through and before the role
   rules.** Before the chooser, it redirects that page to itself; after the role rules, an
   operator is routed correctly to an address that must not serve them.
4. **The chooser is a dead end, not a bounce.** A session with no door at the school in the
   address gets a refusal with a reason and two ways out. Answering it with a landing route
   is an unbreakable loop.

Enforcement is only the *second* half. `signIn` already refuses these pairings at the door
(an operator at a tenant address, a non-operator at the master one, anybody holding no door
at the school named). What was missing is that a session, once issued, was never asked the
question again.

A cross-host redirect asks for the password again unless auth cookies are scoped to the
whole domain — which is the honest ending, since both cases are a session standing at a
door it was not issued for.

Deactivating a school stops its address serving the app: `school_by_subdomain` filters on
`is_active`, so the scope becomes `unknown`. That is deactivation, not the `suspended`
lockout in §2.5, which is still read-only-with-a-banner and does not touch routing.

## 2.6 UI layout

| Screen | Route | Layout |
|---|---|---|
| Tenant list (vendor) | `/schools` ✅ | DataTable: name, code, plan, students, status, MRR; row → tenant detail |
| Tenant detail (vendor) | `/schools/[id]` ➕ | Tabs: Overview · Subscription · Usage · Admins · Audit · Danger zone |
| School profile | `/settings/school-profile` ✅ | Two-column form; logo uploader; preview card |
| Campuses & branches | `/settings/academic-structure` 🟡 | Tree: campus → branch → classes → sections |
| Sessions & terms | `/settings/academic-sessions` ✅ | Timeline of sessions, term chips, "Set current" |
| Branding | `/settings/branding` ✅ | Live preview pane (login card + report header + sidebar) beside the token form |
| Localisation | `/settings/localisation` ✅ | Timezone/locale/currency/date-format with a live "This is how 1 Aug 2026 and ₹12,345.00 look" strip |
| Integrations | `/settings/integrations` ✅ | Card per kind; masked secrets; **Test** button per provider; status badge from the redacted view |
| Subscription & usage | `/settings/subscription` ✅ | Plan card, quota meters (students/staff/storage/SMS/email), invoice list, upgrade CTA |
| Domains | `/settings/branding#domains` ➕ | Domain rows with verification state and DNS instructions |
| Backups | `/settings/backup` ➕ | Backup history table, "Export everything" button, retention note |

**Session switcher** lives in `app-header.tsx` beside the campus switcher; both are
`<Select>`s that write a cookie and `router.refresh()`.

## 2.7 Component breakdown

`TenantSwitcher` · `CampusSwitcher` · `SessionSwitcher` · `SubdomainField` (debounced
availability) · `BrandingPreview` · `ThemeTokenEditor` · `QuotaMeter` · `PlanCard` ·
`IntegrationCard` (masked input + test) · `DomainVerificationCard` · `BackupHistoryTable` ·
`TenantStatusBanner` (trial/past-due/suspended) · `ProvisionTenantWizard` (4 steps).

## 2.8 Validation

| Field | Rule |
|---|---|
| `schools.code` | `^[A-Z0-9]{3,10}$`, globally unique, immutable after first student |
| `subdomain` | `^[a-z0-9]([a-z0-9-]{1,61}[a-z0-9])?$`, not in reserved list ✅ (DB constraint), unique case-insensitively ✅ |
| custom domain | valid FQDN, not an `eduorbiq.com` suffix, not already claimed |
| `timezone` | must be in the IANA list (validated against `Intl.supportedValuesOf('timeZone')`) |
| `currency` | ISO-4217 |
| academic session | `end_date > start_date`; no overlap with another session of the same tenant (`btree_gist` exclusion constraint — the extension is already installed in `0001`) |
| term | must lie inside its session's range |
| campus `code` | unique per tenant |
| plan downgrade | refused if current usage exceeds the target plan's quota; the error names the offending metric |

## 2.9 Permissions

| Action | Page key | Notes |
|---|---|---|
| Edit school profile | `settings` edit | school admin |
| Campuses/branches | `academics` edit | |
| Sessions/terms | `academics` edit | "Set current" additionally requires `approve` |
| Branding | `settings` edit | |
| Integrations | `integrations` edit | **plus** `is_school_admin()` at the RLS layer ✅ |
| Subscription | `subscription` view/edit | edit only for school admin |
| Backups | `settings` export | |
| Provision/suspend/purge tenant | super admin only | RLS `is_super_admin()` ✅ |

## 2.10 Notifications

| Event | Channel | Recipient |
|---|---|---|
| Tenant provisioned | email | new admin (credentials + first-login link) |
| Trial ends in 3 days / today | email + in-app | admins |
| Quota at 80% / 100% | in-app + email | admins |
| Payment failed / tenant past due | email + in-app banner | admins |
| Domain verified | in-app | requester |
| Backup ready | in-app + email (signed link, 24h) | requester |
| Session set current | in-app | all staff |

## 2.11 Automation

* `trg_school_settings_seed` ✅ — settings row on tenant insert.
* `touch_updated_at` ✅ on every settings table.
* Nightly cron `tenant-backup` — per-tenant JSONL export to `tenant-backups` bucket, 30-day retention.
* Hourly cron — trial expiry, past-due escalation, quota threshold notifications.
* Monthly cron — roll `tenant_usage` into an invoice line; snapshot student/staff counts on day 1.
* Daily cron — purge tenants whose `purge_after < now()` after a final `pre_purge` backup.

## 2.12 Audit logs

`entity_type` values: `school`, `campus`, `branch`, `academic_session`, `school_settings`,
`school_integration`, `school_subscription`, `school_domain`, `tenant_backup`.
Integration writes record **which keys changed, never the values** — `changes` stores
`{"before":{"api_key":"***"},"after":{"api_key":"***"}}`.
Tenant suspend/resume/purge are logged in the vendor's global audit with the operator's identity.

## 2.13 Edge cases

| Case | Handling |
|---|---|
| User's `school_id` is null (fresh admin) | `requireTenant()` → `/setup` ✅ |
| Super admin has no tenant | `/schools`, and `current_school_id()` returns null so tenant policies deny by default ✅ |
| Two sessions overlap | exclusion constraint rejects; UI shows the conflicting session |
| Subdomain reused after tenant deletion | released only at purge, never during the soft window |
| Custom domain points at us but DNS is removed later | daily re-verification; `ssl_status='failed'` + banner, subdomain still works |
| Clock/timezone: a school in `Asia/Kolkata` running a scheduled job on a UTC server | all scheduling stored in UTC, rendered in tenant timezone; cron computes the tenant's local wall clock via `timezone(settings.timezone, now())` |
| Plan downgrade below current usage | refused with the offending metric named |
| Storage quota hit mid-upload | upload rejected before the object is written (quota checked against declared `size`, then reconciled after) |
| Tenant deleted while a user is signed in | middleware sees `status='archived'` → sign out with an explanatory screen |
| Cross-tenant admin (a person working at two schools) | one `auth.users`, N `profiles` rows is **not** supported by the current PK (`profiles.id = auth.users.id`). Documented limitation; the future fix is a `memberships` table (§2.15). |

## 2.14 Error handling

| Code | Meaning | UI |
|---|---|---|
| `EO_QUOTA_EXCEEDED:<kind>` | plan limit | dialog with metric, current, limit, upgrade CTA |
| `EO_TENANT_SUSPENDED` | past-due lockout | full-page state, billing link, support email |
| `EO_SESSION_LOCKED` | writing to a closed academic session | inline: "2025-26 is closed. Switch session to edit." |
| `EO_DOMAIN_TAKEN` | domain claimed | field error |
| `42501` | RLS denial ✅ | "You do not have permission…" ✅ |

## 2.15 Acceptance criteria

- [ ] A leak test signs in as tenant A and asserts 0 rows returned for every one of the 63 tables filtered to tenant B (automated, runs in CI against a seeded 2-tenant database).
- [ ] `provision_tenant()` creates a usable tenant — settings, session, roles, admin — in one transaction; a failure leaves no partial tenant.
- [ ] Host resolution works for subdomain and custom domain, with the correct logo on the login screen before authentication.
- [x] A session scoped to tenant A cannot render any page at tenant B's address, and an address naming no school answers 404 (§2.5.1, `npm run ci:routing`).
- [ ] Every session-scoped query takes an explicit `academicSessionId`; a grep for session tables without it returns nothing.
- [ ] Creating student #501 on a 500-student plan is refused with `EO_QUOTA_EXCEEDED` at the **database** level, not just the UI.
- [ ] Suspending a tenant makes every server action fail closed while reads still work.
- [ ] A nightly backup produces a restorable artefact; a manual portability export downloads as a single archive.
- [ ] Changing timezone changes attendance cut-off, report timestamps and scheduled-message send time consistently.

## 2.16 Future enhancements

* `memberships` table (user ↔ tenant N:N) for group staff and vendor support impersonation.
* Region pinning (EU/IN data residency) via a second Supabase project + a tenant→region router.
* Per-tenant read replica for analytics on the largest tenants.
* Tenant clone ("copy last year's setup into a new school").
* Reseller/partner hierarchy above `group_id`.
