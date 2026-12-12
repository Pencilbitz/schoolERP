# 04 — RBAC & the Dynamic Permission Engine

## 4.1 Business requirements

| # | Requirement |
|---|---|
| BR-1 | Roles are **data, not code**. A school admin creates "Exam Controller" without a deploy. |
| BR-2 | Permission is `page × action`, where action ∈ {view, edit, create, delete, approve, export, print}. |
| BR-3 | Permission must also answer **"which rows?"** — a class teacher sees their own sections; a parent sees only their children; an accountant sees all fees but only their campus. This is the scope dimension. |
| BR-4 | The sidebar, the route guard, the row-action menu, the export button and the database policy all read the **same** grant. |
| BR-5 | 18 named roles ship as templates so a new tenant is usable in one click, and remain editable afterwards. |
| BR-6 | Permission groups (bundles) let an admin grant "everything Fees" without ticking 7 boxes. |
| BR-7 | The matrix must stay legible with ~60 pages × 7 actions — bulk row/column toggles, search, diff-before-save. |
| BR-8 | Mobile/API clients are subject to the same grants. |
| BR-9 | Every permission change is audited with a before/after diff. |
| BR-10 | The database is the real boundary. An app-layer bug must not become a data leak. |

## 4.2 Current state

✅ `roles`, `role_permissions(page_key, can_view, can_edit, can_approve, can_export, can_print)`,
`permission_groups` + `permission_group_items` + `apply_permission_group()`, DB gate `can_do()`
mirroring app `can()`, 22 page keys in `src/lib/auth/permissions.ts`, sidebar and settings menu
gated by `page`, `requirePage()` route guard, `guardedAction` action guard.

⛔ **Scope (row-level) rules** — the single largest gap in the whole foundation.
⛔ `create` and `delete` as distinct actions (both folded into `edit`).
⛔ The 18-role catalogue.
⛔ API/service-token permissions.
⛔ Page-key coverage for Phases 6–16.

## 4.3 The model

```
profiles.role      coarse class: super_admin | admin | staff | teacher | parent | student
profiles.role_id → roles (tenant-defined, e.g. "Vice Principal")
                     └── role_permissions  (page_key × 7 action flags × scope)
                     └── role_scope_bindings (which campus/class/section/subject)
permission_groups  reusable bundles → permission_group_items
```

**Two-layer answer to every access question:**

1. **Can they open it?** `can(page, action)` — a boolean from `role_permissions`.
2. **Which rows?** `scope(page)` — one of `all | campus | branch | class | section | subject | own | children | self`, resolved against `role_scope_bindings` and the user's own postings.

Layer 1 is already built. Layer 2 is `0018_permission_scope.sql`.

### Why not full ABAC
A policy DSL is more expressive and unusable by a principal at 9 p.m. The scope enum covers
every real-world case in K-12 (verified against the 18 roles below), is one column, indexes
cleanly, and renders as a dropdown next to each matrix row.

## 4.4 Database tables

```sql
-- Distinct create/delete actions + the scope dimension.
alter table public.role_permissions add column if not exists can_create boolean not null default false;
alter table public.role_permissions add column if not exists can_delete boolean not null default false;
alter table public.role_permissions add column if not exists scope text not null default 'all'
  check (scope in ('all','campus','branch','class','section','subject','own','children','self'));

-- Backfill: existing edit grants implied create+delete.
update public.role_permissions set can_create = can_edit, can_delete = can_edit
  where can_create = false and can_delete = false and can_edit = true;

-- Which campuses/classes/sections/subjects a role assignment covers.
-- Bound to the PROFILE, not the role: two class teachers share a role but not sections.
create table if not exists public.role_scope_bindings (
  id         uuid primary key default gen_random_uuid(),
  school_id  uuid not null references public.schools(id) on delete cascade,
  user_id    uuid not null references public.profiles(id) on delete cascade,
  scope_kind text not null check (scope_kind in ('campus','branch','class','section','subject')),
  scope_id   uuid not null,
  created_at timestamptz not null default now(),
  unique (user_id, scope_kind, scope_id)
);
create index if not exists idx_role_scope_user on public.role_scope_bindings(user_id, scope_kind);
create index if not exists idx_role_scope_school on public.role_scope_bindings(school_id);

-- Named role templates shipped with the product (global catalogue, super-admin owned).
create table if not exists public.role_templates (
  id           uuid primary key default gen_random_uuid(),
  code         text not null unique,        -- 'class_teacher'
  name         text not null,
  description  text,
  base_role    text not null,               -- coarse profiles.role this maps to
  sort_order   integer not null default 0,
  is_active    boolean not null default true,
  created_at   timestamptz not null default now()
);

create table if not exists public.role_template_items (
  id          uuid primary key default gen_random_uuid(),
  template_id uuid not null references public.role_templates(id) on delete cascade,
  page_key    text not null,
  can_view    boolean not null default false,
  can_create  boolean not null default false,
  can_edit    boolean not null default false,
  can_delete  boolean not null default false,
  can_approve boolean not null default false,
  can_export  boolean not null default false,
  can_print   boolean not null default false,
  scope       text not null default 'all',
  unique (template_id, page_key)
);

-- Machine access for the mobile app and third parties.
create table if not exists public.api_tokens (
  id          uuid primary key default gen_random_uuid(),
  school_id   uuid not null references public.schools(id) on delete cascade,
  name        text not null,
  token_hash  text not null unique,        -- sha256; the plaintext is shown once
  role_id     uuid references public.roles(id) on delete set null,
  scopes      jsonb not null default '[]'::jsonb,   -- ["students:read","fees:read"]
  created_by  uuid references public.profiles(id) on delete set null,
  last_used_at timestamptz,
  expires_at  timestamptz,
  revoked_at  timestamptz,
  created_at  timestamptz not null default now()
);
create index if not exists idx_api_tokens_school on public.api_tokens(school_id)
  where revoked_at is null;
```

`roles` gains `template_code text` so "reset this role to the template" is possible, and
`is_system boolean` ✅ already prevents deleting the built-ins.

### Indexes

| Index | Purpose |
|---|---|
| `role_permissions unique(role_id, page_key)` ✅ | one grant row per page |
| `idx_role_permissions_role` ➕ `(role_id) include (page_key, can_view…)` | the session's grant fetch, index-only |
| `idx_role_scope_user` ➕ | scope resolution per request |
| `idx_permission_group_items_group` ✅ | group expansion |
| `idx_api_tokens_school` ➕ partial | token auth |

## 4.5 Page-key catalogue

Today: 22 keys across 9 modules (`src/lib/auth/permissions.ts`) — accurate for what is built.
Target: ~62 keys. Grouping stays as-is; new keys are appended per phase so the matrix grows with
the product rather than shipping empty rows.

| Module | Existing ✅ | To add (phase) |
|---|---|---|
| Dashboard | `dashboard` | `dashboard_analytics` (13) |
| Admissions | `admissions`, `admission_fees`, `admission_forms` | `admission_tests` (2) |
| Students | `students`, `student_letters` | `student_documents` (3), `student_health` (3), `student_discipline` (3), `alumni` (3) |
| Staff | `staff` | `staff_documents` (9), `staff_leave` (9), `payroll` (9), `recruitment` (9) |
| Academics | `academics`, `subjects`, `timetable`, `attendance`, `promotion` | `lesson_plans` (12), `homework` (12), `syllabus` (12) |
| Exams | — | `exam_setup`, `exam_marks`, `exam_results`, `report_cards`, `grade_scales` (6) |
| Fees | `fees` | `fee_collection`, `fee_dues`, `fee_refunds`, `fee_reports` (5) |
| Accounts | `accounts` (activation) | `expenses`, `income`, `ledger`, `budget` (9) |
| Communication | `communication` | `notice_board`, `sms_campaigns`, `email_campaigns`, `templates` (7) |
| Transport | — | `transport_routes`, `transport_vehicles`, `transport_drivers`, `transport_tracking`, `transport_fees` (8) |
| Library | — | `library_catalogue`, `library_issues`, `library_fines`, `library_members` (10) |
| Inventory | — | `store_items`, `store_purchase`, `store_issue`, `canteen` (11) |
| Hostel | — | `hostel_rooms`, `hostel_allocation`, `hostel_attendance` (11) |
| LMS | — | `courses`, `assignments`, `online_classes`, `question_bank` (12) |
| Reports | — | `reports`, `report_builder` (11 of this doc set / phase 13) |
| Files | — | `files` (foundation) |
| Governance | `audit_logs`, `integrations`, `subscription` | `api_tokens` (14) |
| Users & Access | `departments`, `roles` | `users` (foundation) |
| Settings | `settings` | `settings_security`, `settings_branding`, `settings_localisation` (foundation) |

**Naming rule:** `<module>_<noun>`, singular module prefix, snake_case, never renamed once shipped
(the string is stored in `role_permissions.page_key` — renaming silently revokes access).
Deprecation = keep the key, hide it from the matrix, migrate grants explicitly.

## 4.6 The scope engine

```sql
-- What rows may this user see on this page?
create or replace function public.permission_scope(p_page_key text)
returns text language sql stable security definer set search_path = public as $$
  select case
    when public.is_super_admin() then 'all'
    when (select role from public.profiles where id = auth.uid()) = 'admin' then 'all'
    else coalesce(
      (select rp.scope
         from public.role_permissions rp
         join public.profiles p on p.role_id = rp.role_id
        where p.id = auth.uid() and rp.page_key = p_page_key),
      'self')
  end
$$;

-- Section ids the caller may touch: explicit bindings ∪ sections they teach ∪ their class-teacher sections.
create or replace function public.scoped_section_ids()
returns setof uuid language sql stable security definer set search_path = public as $$
  select scope_id from public.role_scope_bindings
   where user_id = auth.uid() and scope_kind = 'section'
  union
  select cs.section_id from public.class_subjects cs
   join public.staff s on s.id = cs.staff_id
  where s.profile_id = auth.uid() and cs.section_id is not null
  union
  select sec.id from public.sections sec
   join public.staff s on s.id = sec.class_teacher_id
  where s.profile_id = auth.uid()
$$;

-- Student ids the caller may see, given the page's scope.
create or replace function public.scoped_student_ids(p_page_key text)
returns setof uuid language plpgsql stable security definer set search_path = public as $$
declare v_scope text := public.permission_scope(p_page_key);
begin
  if v_scope = 'all' then
    return query select id from public.students where school_id = public.current_school_id();
  elsif v_scope in ('section','class') then
    return query select st.id from public.students st
      where st.school_id = public.current_school_id()
        and st.section_id in (select public.scoped_section_ids());
  elsif v_scope = 'children' then
    return query select st.id from public.students st
      where st.school_id = public.current_school_id()
        and st.id in (select student_id from public.guardian_students
                       where guardian_profile_id = auth.uid());
  elsif v_scope = 'self' then
    return query select st.id from public.students st
      where st.profile_id = auth.uid();
  else
    return;
  end if;
end $$;
```

Policies then read (example for `students`):

```sql
create policy students_select on public.students
  for select to authenticated using (
    school_id = (select public.current_school_id())
    and (select public.can_do('students','view'))
    and (
      (select public.permission_scope('students')) = 'all'
      or id in (select public.scoped_student_ids('students'))
    )
  );
```

**Performance note.** `scoped_student_ids` is `stable`, so Postgres evaluates it once per
statement when written as a sub-select. For tenants above ~20k students the `in (...)` set is
replaced by an `exists` join against a materialised `user_scope_students` table refreshed on
enrolment/timetable change. Measure before optimising; the threshold is documented so nobody
guesses.

`guardian_students` (parent ↔ child, N:N with relation type and custody flags) is defined in
Phase 3 (SIS) but the **column contract is fixed here** because the scope engine depends on it.

## 4.7 The 18 shipped role templates

Scope column shows the default for the role's primary pages.

| Role | Base | Highlights | Default scope |
|---|---|---|---|
| Super Admin | `super_admin` | vendor console, all tenants, plans, global audit | n/a (bypasses tenant RLS) |
| School Admin | `admin` | everything in the tenant, incl. integrations & subscription | `all` |
| Principal | `staff` | view-all + approve on admissions, fees waivers, results, staff leave; no integrations | `all` |
| Vice Principal | `staff` | Principal minus finance approve, minus subscription | `campus` |
| Academic Coordinator | `staff` | academics, timetable, exams, lesson plans; approve syllabus | `campus` |
| Teacher | `teacher` | own subjects: attendance, marks, homework, lesson plans | `subject` |
| Class Teacher | `teacher` | Teacher + own section roster, attendance edit, report-card remarks, parent messaging | `section` |
| Receptionist | `staff` | enquiries, visitor log, notices, student lookup (no marks/fees edit) | `all` (read-shallow) |
| Admission Officer | `staff` | full admission pipeline, application fees, forms; approve enrolment | `all` |
| HR | `staff` | staff records, leave, recruitment, attendance; payroll view | `all` |
| Accountant | `staff` | fees collection, dues, refunds, expenses, ledger; export | `campus` |
| Transport Manager | `staff` | routes, vehicles, drivers, transport fees, tracking | `campus` |
| Librarian | `staff` | catalogue, issue/return, fines, members | `campus` |
| Store Manager | `staff` | inventory, purchase, issue, canteen | `campus` |
| Parent | `parent` | own children: attendance, fees, results, homework, messages | `children` |
| Student | `student` | own record: timetable, attendance, results, assignments | `self` |
| Driver | `staff` | own route: trip start/stop, student boarding scan | `own` |
| Security | `staff` | gate pass, visitor log, student exit approval | `all` (narrow pages only) |

Seeded from `supabase/seed/role_templates.sql`; `provision_tenant()` instantiates all 18 as
`roles` rows with `is_system=true` and copies their `role_template_items` into
`role_permissions`.

## 4.8 API design

```ts
// features/access/actions.ts   (partially built ✅)
createRole(input: { name; description; templateCode? })       : ActionResult<{ id }>
updateRole(input: { id; name; description })                  : ActionResult<void>
deleteRole(id)                                                : ActionResult<void>   // refuses if assigned
setRolePermissions(input: { roleId; grants: GrantInput[] })   : ActionResult<void>   // full-matrix diff save
applyPermissionGroup(input: { roleId; groupId })              : ActionResult<void>   // ✅ RPC exists
resetRoleToTemplate(roleId)                                   : ActionResult<void>
assignRole(input: { userId; roleId })                         : ActionResult<void>
setUserScope(input: { userId; bindings: ScopeBinding[] })     : ActionResult<void>
duplicateRole(input: { roleId; name })                        : ActionResult<{ id }>
createApiToken(input: { name; roleId; scopes; expiresAt })    : ActionResult<{ token: string }>  // shown once
revokeApiToken(id)                                            : ActionResult<void>
```

Server helpers (`src/lib/auth/`):

```ts
can(ctx, page, action)                      // ✅ implemented
requirePage(page, action)                   // ✅ route guard
guardedAction(page, schema, input, handler) // ✅ action guard
scopeFor(page): Scope                       // ➕
assertScope(page, rowSchoolId, rowScopeIds) // ➕ defence in depth for RPC-driven writes
```

Client: `usePermission()` hook reading a read-only session mirror, powering `<PermissionGuard>`,
disabled buttons with a tooltip reason, and hidden menu items.

**Rule:** UI hiding is a courtesy; the guard is the server action and the truth is RLS. Every
new page must have all three, and the contract test in §16 proves they agree.

## 4.9 API tokens (mobile & third party)

`Authorization: Bearer eo_<32 bytes base64url>` → `api/v1/*` route handler hashes and looks up
`api_tokens` → resolves `school_id` and `role_id` → creates a request-scoped Supabase client
with a **signed JWT carrying that role** (not the service key) so RLS applies unchanged →
`last_used_at` touched asynchronously. Tokens are tenant-bound, expire, are revocable, and are
rate-limited per token (§15).

## 4.10 UI layout

**Roles & Permissions** (`/settings/roles` ✅, `roles-manager.tsx` exists):

```
┌ Roles ─────────┬ Permission matrix ────────────────────────────────────┐
│ ● School Admin │ [search pages]        [Apply group ▾] [Reset to template]│
│ ● Principal    │ ┌──────────────┬───┬───┬───┬───┬───┬───┬───┬─────────┐ │
│ ● Teacher      │ │ Page         │V  │C  │E  │D  │A  │X  │P  │ Scope   │ │
│ ● Accountant   │ ├──────────────┼───┼───┼───┼───┼───┼───┼───┼─────────┤ │
│ + New role     │ │ ▸ Students   │ ✓ │ ✓ │ ✓ │   │   │ ✓ │ ✓ │ All ▾   │ │
│                │ │   Documents  │ ✓ │   │   │   │   │   │   │ Section▾│ │
│                │ └──────────────┴───┴───┴───┴───┴───┴───┴───┴─────────┘ │
│                │ 3 unsaved changes            [Discard] [Review & save] │
└────────────────┴───────────────────────────────────────────────────────┘
```

* Module rows collapse/expand; the module header checkbox toggles the whole module for a column.
* Column headers toggle that action across all visible (searched) rows.
* Ticking `edit` auto-ticks `view` (mirrors `can()` ✅, which requires view for every other action).
* **Review & save** shows a diff (`+ Students: export`, `− Fees: approve`) before writing — this
  is what makes a 62×7 matrix safe.
* Scope dropdown per row, disabled to `all` for pages that are not row-scoped.
* Sticky first column and header; virtualised body beyond 40 rows.

**Users** (`/settings/users` ✅): assign role, set scope bindings (multi-select of
campus/class/section/subject), activate/deactivate, force sign-out, view effective permissions
("Why can this user see X?" → the resolved grant path).

## 4.11 Component breakdown

`RoleList` · `PermissionMatrix` (virtualised) · `MatrixCell` · `ModuleRow` · `ScopeSelect` ·
`PermissionDiffDialog` · `PermissionGroupPicker` · `RoleTemplateBadge` · `UserRoleAssigner` ·
`ScopeBindingPicker` · `EffectivePermissionInspector` · `PermissionGuard` ·
`ApiTokenTable` + `CreateTokenDialog` (one-time reveal).

## 4.12 Validation

* Role name: 2–50 chars, unique per tenant (`unique(school_id, name)` ✅).
* Cannot delete a role that is assigned, or any `is_system` role ✅.
* Cannot remove the last user holding `roles.edit` — the tenant must always be able to fix its own permissions (checked in `setRolePermissions` **and** as a DB trigger).
* Grant rows: `edit|create|delete|approve|export|print` ⇒ `view` (enforced in Zod, in `can()` ✅, and in a check constraint).
* Scope value must be legal for the page (a lookup table of page → allowed scopes).
* API token: name unique per tenant, expiry ≤ 365 days, scopes ⊆ the bound role's grants.

## 4.13 Permissions on permissions

Managing roles requires `roles` edit. Assigning a role requires `accounts` edit. **A user may
never grant a permission they do not themselves hold** — enforced server-side by intersecting
the requested grant set with the actor's own (super admins and school admins exempt). This one
rule prevents privilege escalation through the very screen designed to manage privilege.

## 4.14 Notifications

Role assigned/changed → the affected user (in-app + email) · permissions changed → all admins ·
new API token created → all admins (email, with the creator named) · token used from a new IP →
admins · privilege-escalation attempt blocked → admins + audit.

## 4.15 Automation

* `provision_tenant()` seeds 18 roles from templates.
* New page key deployed → a migration inserts a `can_view=false` row for every existing role
  (explicit deny beats an ambiguous absent row) and notifies admins that a new permission exists.
* Nightly: report roles with zero users and users with zero grants.
* On staff record change (new class-teacher posting, new subject allocation), scope bindings are
  recomputed automatically — bindings derived from `class_subjects`/`sections` are never
  hand-maintained.

## 4.16 Audit logs

`entity_type` ∈ `role`, `role_permission`, `permission_group`, `user_role`, `role_scope_binding`,
`api_token`. `changes` carries the exact grant diff. Permission audit rows are **never deletable**
and are retained for the tenant's full lifetime plus the purge window.

## 4.17 Edge cases

| Case | Handling |
|---|---|
| User has no `role_id` | `permissions = {}` ✅ → sees only self-service pages |
| Admin bypass | `isAdminRole()` short-circuits the matrix ✅ — deliberate, documented, and mirrored exactly in `can_do()` |
| Page key renamed | forbidden; deprecate instead |
| Role deleted while a user is signed in | `role_id` → null (`on delete set null` ✅); next request drops to no-access |
| Permission changed mid-session | grants are read per request by `getSession()` ✅ → effective immediately, no re-login |
| Class teacher moved to another section | scope recomputed from `sections.class_teacher_id`; the old section disappears on the next request |
| Parent of a student who left | `guardian_students` retains the row with `is_active=false`; scope excludes inactive links but the fee history stays visible for 90 days |
| Teacher exporting the full student list | `export` is independent of `view` ✅ and defaults to false for teachers; scope still limits the rows |
| Two roles for one user | not supported — one `role_id`. Multi-role needs a join table; deferred with a written rationale (matrix legibility). |
| Super admin acting inside a tenant | must impersonate explicitly; a banner shows it and every action is audited as impersonated |

## 4.18 Error handling

| Code | Cause | UI |
|---|---|---|
| `42501` ✅ | RLS denial | "You do not have permission to perform this action." |
| redirect `?denied=<page>` ✅ | route guard | dashboard toast naming the page |
| `EO_SCOPE_DENIED` | in-scope check failed | "This record is outside your assigned classes." |
| `EO_ESCALATION` | granting beyond own grants | "You can only grant permissions you hold." |
| `EO_LAST_ADMIN` | removing the last admin grant | "At least one user must keep Roles access." |

## 4.19 Acceptance criteria

- [ ] A contract test enumerates all page keys × 7 actions and asserts app `can()` ≡ DB `can_do()` for a matrix of synthetic roles.
- [ ] A scope test proves a class teacher's `students` query returns only their sections, at the **RLS** level (raw SQL as that user, not through the app).
- [ ] A parent sees exactly their children and no other row, on every student-related table.
- [ ] Removing `view` from a page immediately hides its sidebar item, blocks its route, disables its actions and empties its API response.
- [ ] The matrix saves 62×7 grants in one round trip with a diff preview and an audit entry.
- [ ] A user cannot grant themselves or others a permission they lack.
- [ ] All 18 templates instantiate on tenant provisioning and are individually editable afterwards.
- [ ] An API token authenticates `api/v1` under RLS with its bound role and is revocable instantly.

## 4.20 Future enhancements

Multi-role assignment with union semantics · time-bounded grants ("exam controller until 30 Apr")
· approval chains as a first-class object (maker–checker with N steps) · field-level permission
for salary and health data · delegation ("act for the Principal while on leave") · permission
simulator ("preview the app as this role") · SoD (segregation-of-duties) conflict warnings.
