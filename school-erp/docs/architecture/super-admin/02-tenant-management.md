# M2 — Tenant Management

The core module of the console. Everything else exists to serve a tenant's lifecycle.

## M2.1 Business requirements

| # | Requirement |
|---|---|
| BR-1 | A tenant is provisioned, usable, and branded in under 60 seconds — by sales, by support, or self-serve. |
| BR-2 | The full lifecycle is modelled explicitly: trial → active → past due → suspended → pending delete → archived → purged. No boolean flags standing in for a state machine. |
| BR-3 | Every destructive action is reversible or delayed. Deletion is never immediate (ADR-P7). |
| BR-4 | An operator can see everything about a tenant on one screen without opening the tenant's own app. |
| BR-5 | Cross-tenant reads by operators are logged. Support looking at a school's data is a recorded event. |
| BR-6 | Bulk operations over 500 tenants complete without a timeout and report per-row outcomes. |
| BR-7 | Cloning a tenant (setup, not data) makes onboarding a school group a one-click job. |
| BR-8 | Ownership transfer (a school changes its admin) is a supervised, audited workflow — never a manual `profiles` edit. |

## M2.2 Functional requirements

**List** — search, quick filters, advanced filters, saved views, grouping, column control, bulk
actions, export, import, create.
**Create** — 4-step wizard: identity → plan → admin → branding, with a live subdomain check and a
dry-run summary before commit.
**Lifecycle** — activate, suspend (reason + effective date), resume, archive, restore, schedule
delete, cancel delete, purge (owner + typed confirmation + 30-day delay).
**Structural** — clone tenant (choose what to copy), copy settings from tenant A→B, move
subscription between tenants, transfer ownership to a new admin.
**Detail** — 12 tabs: Overview · Profile · Subscription · Usage · Users · Domains · Features ·
Billing · Activity · Audit · Tickets · Notes/Danger.
**Support tooling** — read-only tenant preview, impersonation request, "why can't they log in?"
diagnostic, force password reset for a tenant admin, resend welcome email.

## M2.3 User stories

| As a | I want | So that |
|---|---|---|
| Sales | to provision a trial in one wizard with the admin invited automatically | the prospect is inside the product during the demo call |
| Support L1 | to open a tenant and see plan, usage, last login, open tickets and recent errors | I answer the first question without escalating |
| Support L2 | to impersonate a school admin for 30 minutes with a visible banner | I reproduce their bug without asking for their password |
| Billing | to suspend a tenant 7 days after the invoice goes overdue, automatically | dunning does not depend on someone remembering |
| Owner | deletion to require a typed confirmation and a 30-day window | no one can destroy a customer's data with a mis-click |
| Onboarding | to clone a configured school into 12 branches of a trust | a group deployment takes an hour, not a week |
| Compliance officer | every operator view of tenant data logged | I can answer "who looked at this school's records?" |

## M2.4 UI wireframe description

**List** — the standard `ConsoleListShell` (§0.5) with tenant-specific columns:

```
Stat strip: Total 1,284 · Active 1,190 · Trial 62 · Past due 21 · Suspended 11
Saved views: All · Trials ending 7d · Past due · Enterprise · Churn risk · Recently created
Columns: ☐ | School (logo+name+code) | Plan | Status | Students | Staff | Storage | MRR |
         Last login | Renews | Created | Owner CSM | ⋯
Group by: Plan | Status | Region | Board | Created month
Row hover → quick peek popover: plan, usage bars, last login, open tickets
Bulk: Suspend · Resume · Change plan · Extend trial · Send broadcast · Add tag · Export
```

**Detail header**

```
┌ 🏫 DPS Vasant Kunj    [●Active]  [Pro · yearly]  [dpsvk.eduorbiq.com ↗]      ┐
│ 1,240 students · 96 staff · 812 MB · MRR ₹24,800 · renews 12 Sep 2026        │
│ CSM: Priya  ·  Created 12 Mar 2024  ·  Last login 2 hours ago                 │
│                        [Impersonate] [Send message] [⋯ More actions]          │
├ Overview │ Profile │ Subscription │ Usage │ Users │ Domains │ Features │ …   ┤
```

**Overview tab** — 2-column: left = health of this tenant (usage meters, quota headroom, error
rate, adoption of modules); right = timeline of the last 20 material events. Below: open invoices,
open tickets, active operators who touched it.

**Danger tab** — red-bordered cards, each with its own typed confirmation and a preview of
consequences: Suspend · Archive · Transfer ownership · Schedule deletion · Purge now (owner only,
requires a second operator's approval).

## M2.5 Navigation flow

```
/tenants ──┬─ row click ──→ /tenants/[id]            (Overview)
           ├─ [+ New] ────→ /tenants/new             (wizard, 4 steps, resumable draft)
           ├─ bulk bar ───→ confirm dialog → platform.jobs → progress toast → results drawer
           └─ export ─────→ report run (§M12)

/tenants/[id] ─┬─ tabs (URL-synced, lazy data)
               ├─ Impersonate → approval (if L1) → /tenants/[id]/impersonate → tenant app w/ banner
               ├─ Subscription tab → Change plan → §M3 flow → returns here
               ├─ Billing tab → invoice → /billing/invoices/[id]
               ├─ Domains tab → §M5 verification flow
               ├─ Danger → schedule delete → job with 30-day countdown → cancellable
               └─ audit drawer (key `a`) → filtered platform audit for this tenant
```

## M2.6 Database tables

```sql
-- Explicit lifecycle. Replaces the schools.is_active boolean as the source of truth.
alter table public.schools add column if not exists status text not null default 'trial'
  check (status in ('trial','active','past_due','suspended','pending_delete','archived','purged'));
alter table public.schools add column if not exists status_reason text;
alter table public.schools add column if not exists status_changed_at timestamptz;
alter table public.schools add column if not exists purge_after timestamptz;
alter table public.schools add column if not exists group_id uuid;      -- trust / school group
alter table public.schools add column if not exists region text;
alter table public.schools add column if not exists csm_operator_id uuid;
alter table public.schools add column if not exists onboarded_at timestamptz;
alter table public.schools add column if not exists last_activity_at timestamptz;
alter table public.schools add column if not exists tags text[] not null default '{}';

create index if not exists idx_schools_status on public.schools(status);
create index if not exists idx_schools_group on public.schools(group_id) where group_id is not null;
create index if not exists idx_schools_tags on public.schools using gin(tags);
-- Keep is_active in sync so existing code keeps working during migration.
create or replace function public.sync_school_active()
returns trigger language plpgsql as $$
begin
  new.is_active := new.status in ('trial','active','past_due');
  if new.status is distinct from old.status then
    new.status_changed_at := now();
  end if;
  return new;
end $$;
create trigger trg_schools_sync_active before update on public.schools
  for each row execute function public.sync_school_active();

-- Groups (a trust owning many schools).
create table if not exists platform.tenant_groups (
  id          uuid primary key default gen_random_uuid(),
  name        text not null,
  code        text not null unique,
  billing_mode text not null default 'per_school'
                 check (billing_mode in ('per_school','consolidated')),
  primary_contact_name text, primary_contact_email text, primary_contact_phone text,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

-- Every lifecycle transition, with the operator and the reason.
create table if not exists platform.tenant_lifecycle (
  id           uuid primary key default gen_random_uuid(),
  school_id    uuid not null references public.schools(id) on delete cascade,
  from_status  text, to_status text not null,
  reason       text,
  effective_at timestamptz not null default now(),
  reverts_at   timestamptz,               -- for scheduled/temporary states
  operator_id  uuid references platform.operators(id) on delete set null,
  is_automatic boolean not null default false,
  created_at   timestamptz not null default now()
);
create index if not exists idx_tenant_lifecycle_school
  on platform.tenant_lifecycle(school_id, created_at desc);

-- Long-running / destructive operations (ADR-P7).
create table if not exists platform.jobs (
  id           uuid primary key default gen_random_uuid(),
  kind         text not null,     -- 'tenant_clone'|'tenant_delete'|'tenant_purge'|'bulk_update'
                                  -- |'settings_copy'|'ownership_transfer'|'export'
  status       text not null default 'scheduled'
                 check (status in ('scheduled','queued','running','succeeded','failed','cancelled')),
  school_id    uuid references public.schools(id) on delete cascade,
  payload      jsonb not null default '{}'::jsonb,
  preview      jsonb not null default '{}'::jsonb,   -- what will change, shown before commit
  result       jsonb not null default '{}'::jsonb,   -- per-row outcomes for bulk jobs
  progress     smallint not null default 0 check (progress between 0 and 100),
  scheduled_for timestamptz,                          -- delay window for destructive jobs
  requires_approval boolean not null default false,
  approved_by  uuid references platform.operators(id) on delete set null,
  approved_at  timestamptz,
  error        text,
  requested_by uuid references platform.operators(id) on delete set null,
  created_at   timestamptz not null default now(),
  started_at   timestamptz, completed_at timestamptz
);
create index if not exists idx_jobs_pending
  on platform.jobs (scheduled_for) where status in ('scheduled','queued');
create index if not exists idx_jobs_school on platform.jobs(school_id, created_at desc);

-- CRM-style notes on a tenant.
create table if not exists platform.tenant_notes (
  id          uuid primary key default gen_random_uuid(),
  school_id   uuid not null references public.schools(id) on delete cascade,
  operator_id uuid references platform.operators(id) on delete set null,
  body        text not null,
  kind        text not null default 'note' check (kind in ('note','call','meeting','escalation')),
  is_pinned   boolean not null default false,
  created_at  timestamptz not null default now()
);
create index if not exists idx_tenant_notes_school
  on platform.tenant_notes(school_id, created_at desc);

-- ADR-P3: every operator read of tenant-scoped data.
create table if not exists platform.access_logs (
  id          uuid primary key default gen_random_uuid(),
  operator_id uuid references platform.operators(id) on delete set null,
  school_id   uuid references public.schools(id) on delete cascade,
  surface     text not null,        -- 'tenant_detail' | 'tenant_users' | 'impersonation' | 'export'
  entity_type text, entity_id uuid,
  row_count   integer,
  reason      text,                 -- required for PII surfaces
  ticket_id   uuid,                 -- links the read to a support ticket
  ip_address  inet, user_agent text,
  created_at  timestamptz not null default now()
);
create index if not exists idx_access_logs_school
  on platform.access_logs(school_id, created_at desc);
create index if not exists idx_access_logs_operator
  on platform.access_logs(operator_id, created_at desc);
```

## M2.7 Relationships

```
platform.tenant_groups 1──N public.schools           (group_id, soft)
public.schools 1──N platform.tenant_lifecycle        cascade
public.schools 1──N platform.jobs                    cascade
public.schools 1──N platform.tenant_notes            cascade
public.schools 1──N platform.access_logs             cascade
public.schools 1──1 public.school_settings ✅        cascade
public.schools 1──1 public.school_subscriptions ✅   cascade
public.schools 1──N public.tenant_usage ✅           cascade
public.schools 1──N platform.domains (§M5)           cascade
public.schools 1──N platform.invoices (§M4)          restrict (never lose financial history)
public.schools 1──N platform.tickets (§M9)           cascade
platform.operators 1──N schools (csm_operator_id)    set null
```

Note the deliberate asymmetry: notes, tickets and lifecycle cascade on tenant deletion, but
**invoices do not** — financial records outlive the tenant (statutory retention, §M4.16).

## M2.8 Indexes

Declared inline. The list screen's default query is
`select … from schools where status = any($1) order by created_at desc limit 50` — served by
`idx_schools_status` plus a covering index
`create index idx_schools_list on public.schools (status, created_at desc) include (name, code, subdomain)`.
Search uses the existing trigram approach: `create index idx_schools_search_trgm on public.schools
using gin ((name || ' ' || code || ' ' || coalesce(subdomain,'')) gin_trgm_ops)`.
Sorting by MRR/students joins a per-tenant snapshot from `platform.metric_snapshots`
(`scope_kind='tenant'`) rather than aggregating live.

## M2.9 API design

```ts
// features/platform/tenants/queries.ts
listTenants(filter: TenantFilter, page: PageState): Promise<Paged<TenantRow>>
getTenant(id): Promise<TenantDetail>                 // logs an access_log row
getTenantUsage(id, period): Promise<UsageSeries>
getTenantUsers(id, page): Promise<Paged<TenantUser>> // logs access with reason
getTenantTimeline(id): Promise<TimelineEvent[]>

// actions — every one wrapped by withPlatformAudit()
provisionTenant(input: ProvisionInput): ActionResult<{ schoolId; adminId; jobId? }>
updateTenantProfile(id, patch): ActionResult<void>
setTenantStatus(id, status, { reason, effectiveAt, revertsAt }): ActionResult<void>
scheduleTenantDeletion(id, { reason, purgeAfterDays = 30 }): ActionResult<{ jobId }>
cancelTenantDeletion(id): ActionResult<void>
purgeTenant(id, { confirmPhrase, secondApproverId }): ActionResult<{ jobId }>
archiveTenant(id) / restoreTenant(id): ActionResult<void>
cloneTenant(sourceId, input: CloneOptions): ActionResult<{ jobId }>
copySettings(sourceId, targetIds, sections: SettingSection[]): ActionResult<{ jobId }>
moveSubscription(fromId, toId): ActionResult<void>
transferOwnership(id, { newAdminEmail, newAdminName, revokeOld }): ActionResult<void>
bulkTenantAction(ids, action, params): ActionResult<{ jobId }>
addTenantNote(id, body, kind): ActionResult<{ id }>
resendWelcome(id, adminId): ActionResult<void>
forceAdminPasswordReset(id, adminId): ActionResult<void>
diagnoseLogin(id, email): ActionResult<LoginDiagnosis>
```

`provisionTenant` supersedes `createSchoolWithAdmin` ✅ and keeps its best property — the
compensating rollback when the auth user cannot be created — but moves the whole thing into one
Postgres function so partial tenants are impossible:

```sql
create or replace function platform.provision_tenant(p jsonb)
returns table (school_id uuid, admin_id uuid)
language plpgsql security definer set search_path = platform, public as $$
-- inside one transaction:
--   schools row (status='trial')
--   seed_tenant_settings()      ✅ already fires on insert
--   default academic session + terms
--   18 role templates → roles + role_permissions
--   school_subscriptions row bound to the chosen plan
--   platform.domains row for the subdomain
--   tenant_lifecycle row
-- the auth user is minted by the caller (service role) AFTER this returns,
-- and a failure there rolls the tenant back — auth.users cannot join our transaction.
$$;
```

`diagnoseLogin` is the support-efficiency feature: given an email it reports, in one card, whether
the user exists, is active, has a role, which tenant they resolve to, whether the tenant is
suspended, whether the domain resolves, last login, lockout state, and MFA enrolment. It answers
80% of L1 tickets without impersonation.

## M2.10 Validation rules

| Field | Rule |
|---|---|
| `name` | 3–120 chars, unique within a group (warning, not an error, across the platform) |
| `code` | `^[A-Z0-9]{3,10}$`, globally unique ✅, **immutable once the tenant has students** |
| `subdomain` | DB constraint ✅ (format + reserved list), unique case-insensitively ✅, immutable after 30 days without a domain-change job |
| admin email | valid, not already an operator, not already a tenant admin elsewhere |
| plan | must be active and available for the tenant's region/currency |
| suspend | `reason` required, ≥ 10 chars; `effectiveAt` ≥ now |
| delete | typed phrase = the tenant's `code`; owner role; second approver for `purge` |
| clone | source must be `active`; target name/code/subdomain validated as for create |
| transfer ownership | new admin email verified before the old one is revoked; never both revoked |
| bulk | ≤ 1,000 ids per job; mixed-status selections warn before proceeding |
| notes | 1–4,000 chars |
| access to PII surfaces | `reason` required and stored in `access_logs` |

## M2.11 Permission matrix

| Action | owner | admin | billing | support_l1 | support_l2 | sre | sales | readonly |
|---|---|---|---|---|---|---|---|---|
| List / view tenant | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| View tenant users (PII) | ✓ | ✓ | — | ▲ reason | ▲ reason | — | — | — |
| Create tenant | ✓ | ✓ | — | — | — | — | ✓ | — |
| Edit profile | ✓ | ✓ | — | — | ✓ | — | ▲ pre-activation | — |
| Suspend / resume | ✓ | ✓ | ✓ | — | ▲ with approval | — | — | — |
| Extend trial | ✓ | ✓ | ✓ | — | — | — | ✓ | — |
| Change plan | ✓ | ✓ | ✓ | — | — | — | ▲ upgrade only | — |
| Clone / copy settings | ✓ | ✓ | — | — | ✓ | — | — | — |
| Transfer ownership | ✓ | ✓ | — | — | ▲ with approval | — | — | — |
| Archive / restore | ✓ | ✓ | — | — | — | — | — | — |
| Schedule deletion | ✓ | — | — | — | — | — | — | — |
| Purge (immediate) | ✓ + 2nd approver | — | — | — | — | — | — | — |
| Impersonate | ✓ | ✓ | — | ▲ approval | ✓ | — | — | — |
| Add notes | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | — |
| Bulk actions | ✓ | ✓ | ▲ billing | — | — | — | — | — |
| Export tenant list | ✓ | ✓ | ✓ | — | ✓ | — | ✓ | ✓ |

## M2.12 Notifications

**To the tenant:** welcome + credentials on provisioning · plan changed · trial ending (7/3/1 days)
· suspended (with reason and how to restore) · resumed · deletion scheduled (with the exact purge
date and an export link) · deletion cancelled · ownership transferred (both old and new admin).

**To operators:** new tenant created (sales + owner) · tenant suspended (owner) · deletion
scheduled (owner + billing) · purge executed (owner) · clone/bulk job finished with failures (requester)
· a tenant's usage exceeds 90% of any quota (CSM) · a tenant has had no login for 30 days (CSM —
churn signal) · impersonation started (owner, always).

## M2.13 Automation rules

| Trigger | Action |
|---|---|
| Trial ends today | status → `expired`; tenant becomes read-only; notify tenant + sales |
| Invoice overdue 7 days | status → `past_due`, banner in tenant app |
| Invoice overdue 21 days | status → `suspended` (configurable per plan) |
| Payment received on a past-due tenant | status → `active` automatically |
| `pending_delete` and `purge_after < now()` | final export → purge job → status `purged` |
| No login for 45 days | attention item for the CSM |
| Storage/SMS at 90% | notify tenant admins + CSM |
| Provisioning fails midway | compensating rollback; alert; no orphan tenant |
| Tenant created | seed settings ✅, session, roles, domain row, subscription, welcome email |
| Status change | `tenant_lifecycle` row written by trigger, never by hand |

## M2.14 Reports

Tenant roster (all attributes) · new tenants by month/plan/region · churn report with reason codes
· lifecycle funnel (trial → active → churn) · tenants by usage decile · dormant tenants ·
tenants by group · onboarding time (created → first 100 students) · operator activity per tenant.
All exportable to CSV/Excel/PDF via §M12.

## M2.15 Dashboard widgets

`kpi.tenants` `kpi.active` `kpi.trial` `kpi.suspended` `kpi.expired` · `chart.school_growth` ·
`chart.lifecycle_funnel` · `list.recent_tenants` · `list.dormant_tenants` · `list.trials_ending` ·
`list.pending_deletions` (with countdowns) · `kpi.avg_onboarding_days`.

## M2.16 Edge cases

| Case | Handling |
|---|---|
| Provisioning: school created, auth user fails | compensating delete ✅ (already implemented); moved into a job with a retry so the operator sees "failed, retry" rather than a half-tenant |
| Duplicate school code | 23505 → "The school code X is already taken" ✅ |
| Subdomain freed by deletion | reserved until purge, then released; a 90-day cool-off prevents a new tenant inheriting stale DNS caches |
| Tenant suspended while 200 users are signed in | middleware flips to read-only on the next request; no session is killed mid-form |
| Deletion scheduled, then the school pays | cancel deletion restores status and cancels the job; the countdown disappears |
| Purge of a tenant with unpaid invoices | blocked; must be written off or paid first (financial integrity) |
| Clone: source has 40k students | clone copies **configuration only** by default; data copy is an explicit, separately-approved option with a size preview |
| Ownership transfer to an email that already administers another tenant | blocked with an explanation — one profile is bound to one tenant (foundation limitation, §02.13 of the tenant blueprint) |
| Bulk suspend of 800 tenants | runs as a job, 50 per batch, per-row results, resumable, cancellable |
| Two operators edit the same tenant | optimistic concurrency on `updated_at`; the loser sees a field-level diff |
| Tenant group billing consolidated | invoices roll to the group (§M4); per-school suspension still available |
| An operator opens 300 tenant records in an hour | access-log anomaly alert to the owner |
| Region-specific data residency | `region` recorded now; enforcement is a future multi-project router (§M2.19) |

## M2.17 Error handling

| Code | Cause | UI |
|---|---|---|
| `EO_TENANT_CODE_TAKEN` | duplicate code | field error on the wizard step |
| `EO_SUBDOMAIN_INVALID` / `_TAKEN` | constraint ✅ | inline with the reserved-word explanation |
| `EO_PROVISION_FAILED` | any step failed | wizard shows which step, offers retry; nothing partial persists |
| `EO_TENANT_HAS_BALANCE` | purge with unpaid invoices | dialog listing the invoices with links |
| `EO_APPROVAL_REQUIRED` | L1 action needing L2/owner | request-approval flow, not a dead end |
| `EO_JOB_FAILED` | clone/bulk failure | results drawer with per-row reasons and a retry-failed-only button |
| `EO_IMMUTABLE_FIELD` | editing code after students exist | explains why, offers the supported alternative |
| `EO_CONCURRENT_EDIT` | stale `updated_at` | diff dialog: keep mine / take theirs / merge |

## M2.18 Acceptance criteria

- [ ] Provisioning creates a fully usable tenant (settings, session, 18 roles, subscription, domain, admin invite) in one transaction; an induced failure at each step leaves zero partial state.
- [ ] The lifecycle state machine rejects illegal transitions (e.g. `archived` → `trial`) at the database level.
- [ ] Suspending a tenant makes its app read-only within one request cycle and is reversible with one click.
- [ ] Scheduled deletion shows a live countdown, is cancellable until the last minute, and produces a final export before purge.
- [ ] Purge requires owner role, the typed tenant code, and a second approver — verified by test.
- [ ] Cloning a configured tenant produces a working new tenant with matching settings and zero student data.
- [ ] Bulk suspend of 1,000 tenants completes as a job with per-row results and no request timeout.
- [ ] Every operator view of tenant PII writes an `access_logs` row with a reason.
- [ ] `diagnoseLogin` correctly identifies all eight failure causes on synthetic accounts.
- [ ] The tenant list renders 5,000 rows with filters, grouping and sorting in < 400 ms server time.

## M2.19 Future enhancements

Data-residency routing (per-region Supabase projects behind one console) · self-serve signup with
automated fraud scoring · tenant health score (usage + support + payment signals) predicting churn
· in-app guided onboarding checklist visible to the CSM · school-group hierarchy with consolidated
dashboards · sandbox tenants that reset nightly for demos · migration tooling to import from a
competitor's export · customer-facing status page per tenant.

## M2.20 Folder structure

```
src/app/(super)/tenants/
├── page.tsx                       list (redirect from legacy /schools ✅)
├── new/page.tsx                   provisioning wizard (4 steps, draft-persisted)
└── [tenantId]/
    ├── layout.tsx                 header + tabs + audit drawer + impersonation entry
    ├── page.tsx                   overview
    ├── profile/page.tsx           identity, branding, contacts, region, group, tags
    ├── subscription/page.tsx      plan, cycle, trial, renewal, change-plan (→ M3)
    ├── usage/page.tsx             meters + history + quota overrides
    ├── users/page.tsx             tenant users, roles, last login, force reset (PII-gated)
    ├── domains/page.tsx           → M5
    ├── features/page.tsx          per-tenant flags → M7
    ├── billing/page.tsx           invoices, payments, balance → M4
    ├── activity/page.tsx          tenant-side activity feed
    ├── audit/page.tsx             platform actions on this tenant
    ├── tickets/page.tsx           → M9
    └── danger/page.tsx            suspend, archive, transfer, delete, purge

src/features/platform/tenants/
├── schema.ts        provision, profile, status, clone, transfer, bulk (Zod)
├── types.ts constants.ts permissions.ts
├── queries.ts       listTenants, getTenant, getTenantUsage, getTenantUsers, timeline
├── actions.ts       all mutations, each wrapped by withPlatformAudit
├── lifecycle.ts     the state machine (allowed transitions, guards)
├── clone.ts         what a clone copies, section by section
├── diagnose.ts      diagnoseLogin
├── widgets.ts
└── components/
    ├── tenant-table.tsx tenant-filters.tsx tenant-bulk-bar.tsx tenant-quick-peek.tsx
    ├── provision-wizard.tsx (identity/plan/admin/branding steps + review)
    ├── tenant-header.tsx status-pill.tsx lifecycle-timeline.tsx
    ├── usage-meters.tsx tenant-notes.tsx access-log-table.tsx
    ├── clone-dialog.tsx copy-settings-dialog.tsx transfer-ownership-dialog.tsx
    └── danger-cards.tsx delete-countdown.tsx

src/lib/platform/jobs.ts                      enqueue/claim/progress
supabase/functions/platform-jobs/             clone, delete, purge, bulk workers
supabase/migrations/0033_platform_tenants.sql
```
