# M14 — Operator (Super Admin User) Management

Vendor employees only. Tenant users are managed inside their own school (foundation §04) and from
the tenant detail screen (§M2) — never here.

## M14.1 Business requirements

| # | Requirement |
|---|---|
| BR-1 | An operator account is provisioned by invitation, bound to a role, and is never a tenant `profile` (ADR-P2). |
| BR-2 | MFA is mandatory for every operator, without exception, and step-up re-authentication guards money and secrets. |
| BR-3 | Roles are the eight defined in §0.6, editable in a permission matrix, with the same `can()` ≡ `can_do()` guarantee as the tenant RBAC engine. |
| BR-4 | Every session is visible and revocable, by the operator and by an owner, immediately. |
| BR-5 | Offboarding is one action that revokes everything — sessions, API keys, on-call, ticket assignments — with nothing left behind. |
| BR-6 | Login history records every attempt with IP, device and outcome; anomalies raise alerts. |
| BR-7 | Access is least-privilege and reviewable: an owner can see, quarterly, exactly who can do what. |

## M14.2 Functional requirements

Invite / accept / activate / deactivate / delete · role assignment and a permission matrix ·
per-operator scope restrictions (region, tenant segment, plan) · MFA enrolment (TOTP + WebAuthn)
with recovery codes · step-up authentication policy per action class · session list with device,
IP, location and last activity; revoke one or all · login history · password policy · IP
allow-list per role · on-call assignment (→ §M11) · team/department grouping · out-of-office ·
delegation · access review campaigns · personal profile and notification preferences.

## M14.3 User stories

| As a | I want | So that |
|---|---|---|
| Owner | to invite a new support agent with L1 access only | onboarding is safe by default |
| Owner | to offboard someone in one click | a departure leaves no access behind |
| Owner | a quarterly access review | least privilege does not decay |
| Operator | to see and end my own sessions | I control my own account |
| Operator | MFA with recovery codes | losing my phone does not lock me out permanently |
| Security | step-up MFA on refunds and secrets | a hijacked session cannot move money |
| Support lead | out-of-office reassignment | tickets do not stall while someone is away |
| Compliance | login history with geography | unusual access is investigable |

## M14.4 UI wireframe description

**Operators list**

```
Stat strip: 24 operators · 22 active · 2 invited · 24/24 MFA enrolled · 1 review due
Filters: [Role ▾][Status ▾][MFA ▾][Last active ▾]
Columns: Operator | Role | Team | MFA | Last active | Sessions | Status | ⋯
Row: Priya Nair  priya@…  │ support_l2 │ Support │ ✓ TOTP │ 4 min ago │ 2 │ ●Active │ ⋯
Bulk: Change role · Deactivate · Force sign-out · Export
```

**Operator detail** — tabs: *Overview* (identity, role, team, scope, MFA state, last activity) ·
*Permissions* (effective matrix, read-only, with "why" per cell) · *Sessions* (device, IP, city,
started, last seen, revoke) · *Login history* · *Activity* (their audit trail, §M10) ·
*API keys* (§M15) · *Danger* (deactivate, delete, force reset, revoke everything).

**Roles & permissions** — the same matrix component as the tenant RBAC screen, over the console's
module × action grid:

```
Role: support_l2                              [Duplicate] [Reset to default]
Module            View  Create Edit  Delete Approve Export  Impersonate
Tenants            ✓     —      ✓     —      —       ✓        ✓
Tenant users (PII) ✓*    —      —     —      —       —        —      *requires reason
Billing            ✓     —      —     —      —       —        —
Support            ✓     ✓      ✓     —      ✓       ✓        —
Features           ✓     —      ▲     —      —       —        —      ▲ per-tenant override only
…
3 unsaved changes                            [Discard] [Review & save]
```

**MFA enrolment** — QR + manual secret, verify, then ten recovery codes shown once with a
download and an explicit "I have saved these" confirmation.

## M14.5 Navigation flow

```
/operators ──┬ row → /operators/[id] (tabs)
             ├ [+ Invite] → email, name, role, team, scope → invitation email (48 h expiry)
             ├ /operators/roles → matrix editor per role
             ├ /operators/sessions → all active sessions platform-wide
             └ /operators/access-reviews → campaign → per-operator approve/revoke → report

/operators/[id]
   ├ Change role → confirm (shows what they gain and lose) → audited → operator notified
   ├ Revoke session → immediate
   ├ Force sign-out everywhere → bumps sessions_valid_from
   ├ Reset MFA → owner only, two-person, audited
   ├ Deactivate → revokes sessions, keys, on-call, reassigns tickets
   └ Delete → only after 30 days deactivated; audit and authored content are retained

/settings/profile (self) → password, MFA, recovery codes, sessions, notification preferences
```

## M14.6 Database tables

```sql
create table if not exists platform.operators (
  id            uuid primary key references auth.users(id) on delete cascade,
  email         text not null unique,
  full_name     text not null,
  avatar_url    text,
  phone         text,
  role          text not null default 'readonly'
                  check (role in ('owner','admin','billing','support_l1','support_l2','sre','sales','readonly')),
  team          text,
  title         text,
  timezone      text not null default 'Asia/Kolkata',
  locale        text not null default 'en-IN',
  status        text not null default 'invited'
                  check (status in ('invited','active','suspended','deactivated')),
  -- Optional narrowing: this operator only sees these regions / plans / tenants.
  scope_regions text[] not null default '{}',
  scope_plans   text[] not null default '{}',
  scope_school_ids uuid[] not null default '{}',
  mfa_enrolled_at timestamptz,
  mfa_methods   text[] not null default '{}',        -- 'totp','webauthn'
  last_login_at timestamptz,
  last_active_at timestamptz,
  sessions_valid_from timestamptz not null default now(),
  must_change_password boolean not null default false,
  out_of_office_until date,
  delegate_id   uuid references platform.operators(id) on delete set null,
  invited_by    uuid references platform.operators(id) on delete set null,
  invited_at    timestamptz, accepted_at timestamptz,
  deactivated_at timestamptz, deactivated_by uuid,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index if not exists idx_operators_role on platform.operators(role) where status = 'active';
create index if not exists idx_operators_status on platform.operators(status);

create table if not exists platform.operator_roles (
  role        text primary key,
  name        text not null,
  description text,
  is_system   boolean not null default true,
  sort_order  integer not null default 0
);

create table if not exists platform.role_permissions (
  id          uuid primary key default gen_random_uuid(),
  role        text not null references platform.operator_roles(role) on delete cascade,
  module      text not null,                -- 'tenants'|'billing'|'support'|'features'|…
  can_view    boolean not null default false,
  can_create  boolean not null default false,
  can_edit    boolean not null default false,
  can_delete  boolean not null default false,
  can_approve boolean not null default false,
  can_export  boolean not null default false,
  can_impersonate boolean not null default false,
  constraints jsonb not null default '{}'::jsonb,   -- {"requires_reason":true,"max_amount":25000}
  unique (role, module)
);

create table if not exists platform.sessions (
  id            uuid primary key default gen_random_uuid(),
  operator_id   uuid not null references platform.operators(id) on delete cascade,
  session_token_hash text not null unique,
  device_label  text, platform text, browser text,
  ip_address    inet,
  geo_country   char(2), geo_city text,
  mfa_verified_at timestamptz,
  step_up_at    timestamptz,                 -- last high-assurance re-auth
  started_at    timestamptz not null default now(),
  last_seen_at  timestamptz not null default now(),
  expires_at    timestamptz not null,
  revoked_at    timestamptz,
  revoked_by    uuid references platform.operators(id) on delete set null,
  revoke_reason text
);
create index if not exists idx_sessions_operator
  on platform.sessions(operator_id) where revoked_at is null;
create index if not exists idx_sessions_expiry on platform.sessions(expires_at) where revoked_at is null;

create table if not exists platform.login_history (
  id          bigint generated always as identity primary key,
  operator_id uuid references platform.operators(id) on delete set null,
  email       text,
  status      text not null check (status in ('success','failed','locked','mfa_failed','logout','expired')),
  reason      text,
  method      text check (method in ('password','oauth','totp','webauthn','recovery_code')),
  ip_address  inet, user_agent text,
  geo_country char(2), geo_city text,
  session_id  uuid,
  created_at  timestamptz not null default now()
);
create index if not exists idx_operator_login_history
  on platform.login_history(operator_id, created_at desc);
create index if not exists idx_operator_login_email
  on platform.login_history(email, created_at desc);

create table if not exists platform.mfa_recovery_codes (
  id          uuid primary key default gen_random_uuid(),
  operator_id uuid not null references platform.operators(id) on delete cascade,
  code_hash   text not null,
  used_at     timestamptz, used_ip inet,
  created_at  timestamptz not null default now()
);
create index if not exists idx_operator_recovery
  on platform.mfa_recovery_codes(operator_id) where used_at is null;

create table if not exists platform.auth_policy (
  id                    boolean primary key default true check (id),   -- single row
  password_min_length   smallint not null default 12,
  password_require_classes smallint not null default 3,
  password_expiry_days  integer,
  reuse_history         smallint not null default 5,
  max_failed_attempts   smallint not null default 5,
  lockout_minutes       smallint not null default 15,
  session_idle_minutes  integer not null default 60,
  session_absolute_hours integer not null default 12,
  step_up_validity_minutes integer not null default 15,
  mfa_required          boolean not null default true,
  allowed_email_domains text[] not null default '{}',
  ip_allowlist_by_role  jsonb not null default '{}'::jsonb,
  updated_by            uuid references platform.operators(id) on delete set null,
  updated_at            timestamptz not null default now()
);

create table if not exists platform.access_reviews (
  id          uuid primary key default gen_random_uuid(),
  name        text not null,
  period_start date not null, period_end date not null,
  status      text not null default 'open' check (status in ('open','completed','cancelled')),
  due_at      timestamptz,
  created_by  uuid references platform.operators(id) on delete set null,
  created_at  timestamptz not null default now(),
  completed_at timestamptz
);
create table if not exists platform.access_review_items (
  id          uuid primary key default gen_random_uuid(),
  review_id   uuid not null references platform.access_reviews(id) on delete cascade,
  operator_id uuid not null references platform.operators(id) on delete cascade,
  current_role text not null,
  decision    text check (decision in ('keep','change','revoke')),
  new_role    text,
  note        text,
  decided_by  uuid references platform.operators(id) on delete set null,
  decided_at  timestamptz,
  unique (review_id, operator_id)
);
```

### Step-up authentication

Actions are classified, and the class determines whether a fresh MFA is required:

| Class | Examples | Requirement |
|---|---|---|
| routine | view lists, reply to tickets, add notes | session MFA only |
| sensitive | change a tenant's plan, edit flags, publish a status update | MFA within 12 h |
| high | refunds, write-offs, secret reveal/rotate, impersonation with write scope, role changes | MFA within 15 min (`step_up_at`) |
| critical | tenant purge, operator deletion, retention change, un-kill a flag | fresh MFA **and** a second approver |

`platform.require_step_up(class)` is called by the action wrapper; the UI catches
`EO_STEP_UP_REQUIRED` and shows a re-auth dialog that resumes the original action on success.

## M14.7 Relationships

```
auth.users            1──1 platform.operators           cascade (operators.id IS the auth user id)
platform.operator_roles 1──N platform.role_permissions  cascade
platform.operators    N──1 platform.operator_roles      by role
platform.operators    1──N platform.sessions / login_history / mfa_recovery_codes
platform.operators    1──N platform.audit_logs (§M10)   set null, denormalised actor
platform.operators    1──N platform.tickets (assignee), report_definitions (owner),
                            api_keys (§M15), oncall_rota (§M11)
platform.access_reviews 1──N platform.access_review_items
platform.operators    1──1 platform.operators           delegate_id
```

**Deliberately absent:** any FK from `platform.operators` to `public.profiles`. Operators are not
tenant users; conflating them is exactly the ambiguity ADR-P2 removes.

## M14.8 Indexes

Inline. `idx_sessions_operator` (partial, active only) is read on every console request to validate
the session against `sessions_valid_from` — it must be index-only. `idx_operators_role` (partial)
drives the permission fetch. Login history is append-only and pruned at 24 months.

## M14.9 API design

```ts
listOperators(filter, page) / getOperator(id)
inviteOperator(input: { email; fullName; role; team?; scope? }): ActionResult<{ id }>
resendInvite(id) / cancelInvite(id)
acceptInvite(token, { password }): ActionResult<void>       // public route
updateOperator(id, patch) / changeRole(id, role, reason)
setOperatorScope(id, { regions; plans; schoolIds })
deactivateOperator(id, reason): ActionResult<{ revoked: RevocationSummary }>
reactivateOperator(id) / deleteOperator(id, confirmPhrase)
forceSignOut(id) / revokeSession(sessionId)
resetOperatorMfa(id, secondApproverId): ActionResult<void>
setOutOfOffice(id, until, delegateId)

// Self-service
enrollMfa() / verifyMfaEnrollment(code) / regenerateRecoveryCodes()
registerWebauthn() / removeWebauthn(credentialId)
changePassword(current, next)
listMySessions() / revokeMySession(id) / signOutEverywhere()
getMyProfile() / updateMyProfile(patch)

// Roles
listRoles() / getRolePermissions(role) / setRolePermissions(role, grants) / duplicateRole(role, name)
explainPermission(operatorId, module, action): Promise<{ allowed; reason }>

// Access reviews
createAccessReview(input) / decideReviewItem(id, decision, newRole?, note?) / completeReview(id)

// Auth policy
getAuthPolicy() / updateAuthPolicy(patch)
```

Postgres, mirroring the tenant engine's shape exactly:

```sql
platform.is_operator() returns boolean                       -- used by every platform RLS policy
platform.operator_role() returns text
platform.can_do(p_module text, p_action text) returns boolean
platform.require_step_up(p_class text) returns void          -- raises EO_STEP_UP_REQUIRED
platform.force_signout(p_operator_id uuid) returns void      -- bumps sessions_valid_from
```

## M14.10 Validation rules

| Rule |
|---|
| Email must match `auth_policy.allowed_email_domains` when set (vendor domain only, in practice) |
| An operator email may not belong to any tenant `profiles` row, and vice versa |
| Password ≥ 12 chars, 3 character classes, not in the last 5, not similar to the email |
| MFA enrolment required before the first privileged action; the account is read-only until enrolled |
| Role changes require a reason; granting `owner` requires an existing owner plus a second approver |
| An operator cannot change their own role, cannot deactivate themselves, and cannot approve their own request |
| The last active `owner` cannot be deactivated, deleted, or demoted |
| Deletion only after 30 days deactivated; audit rows and authored content are retained with denormalised names |
| Invitation tokens expire in 48 hours and are single use |
| Recovery codes: 10, single use, shown once, regeneration invalidates all previous |
| Session absolute lifetime ≤ 12 hours; idle ≤ 60 minutes |
| IP allow-list may never exclude the `owner` role |
| Access review decisions require a note when `revoke` or `change` |

## M14.11 Permission matrix

| Action | owner | admin | billing | support_l1 | support_l2 | sre | sales | readonly |
|---|---|---|---|---|---|---|---|---|
| View operators | ✓ | ✓ | — | ▲ names only | ▲ names only | ▲ names only | — | ✓ |
| Invite operator | ✓ | ▲ ≤ own role | — | — | — | — | — | — |
| Change role | ✓ | ▲ below admin | — | — | — | — | — | — |
| Grant `owner` | ✓ + 2nd approver | — | — | — | — | — | — | — |
| Deactivate | ✓ | ▲ below admin | — | — | — | — | — | — |
| Delete | ✓ | — | — | — | — | — | — | — |
| Reset another's MFA | ✓ + 2nd approver | — | — | — | — | — | — | — |
| Force sign-out (others) | ✓ | ✓ | — | — | — | ✓ | — | — |
| View any login history | ✓ | ✓ | — | — | — | ▲ security | — | ✓ |
| Edit role permissions | ✓ | ▲ propose | — | — | — | — | — | — |
| Edit auth policy | ✓ | — | — | — | — | ▲ propose | — | — |
| Run access review | ✓ | ✓ | — | — | — | — | — | — |
| Manage own profile / MFA / sessions | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |

**No privilege escalation:** an operator can never grant a permission they do not themselves hold;
the requested grant set is intersected with the actor's own, owner excepted. This is the same rule
the tenant RBAC engine enforces (foundation §04.13) and it is what makes the roles screen safe.

## M14.12 Notifications

**To the operator:** invitation · welcome after acceptance · role changed (with what changed) ·
password changed · MFA enrolled/reset/disabled · new device sign-in (with IP and location) ·
session revoked by an admin · account deactivated · recovery code used · access review decision
affecting them.
**To owners/security:** operator invited/accepted/deactivated/deleted · role granted at admin or
owner level · MFA reset performed · 5 failed logins for one account · login from a new country ·
step-up failure repeated · access review overdue · an operator inactive for 60 days (candidate
for removal).

## M14.13 Automation rules

| Trigger | Action |
|---|---|
| Invitation not accepted in 48 h | expires; reminder at 24 h |
| First login | force MFA enrolment before any privileged action |
| 5 failed attempts | lock for 15 minutes, notify the operator and security |
| Session idle past policy | expired; absolute lifetime always enforced |
| Deactivation | revoke sessions, API keys, on-call slots; reassign open tickets to the team queue; remove from rota |
| Inactive 60 days | notify owner with a suggested deactivation |
| Quarterly | open an access review covering every operator; nag until complete |
| Password expiry approaching (if enabled) | notify 7 days ahead |
| Out-of-office set | new ticket assignments route to the delegate |
| Owner count drops to 1 | warn (single point of failure for the platform) |
| MFA reset | force a full sign-out and a password change on next login |

## M14.14 Reports

Operator roster with role, MFA state and last activity · permission matrix export (the artefact an
auditor asks for) · login history and failure analysis · session duration and concurrency ·
privileged-action volume per operator (from §M10) · access review outcomes and time to complete ·
dormant accounts · MFA coverage · role change history.

## M14.15 Dashboard widgets

`kpi.operators_active` `kpi.mfa_coverage` `kpi.active_sessions` `kpi.failed_logins_24h` ·
`list.recent_operator_logins` `list.pending_invites` `list.access_review_progress` ·
`panel.owner_count_warning` (appears when fewer than two owners exist).

## M14.16 Edge cases

| Case | Handling |
|---|---|
| Only one owner, who loses their MFA device | break-glass: recovery codes, then a documented out-of-band procedure requiring the cloud-provider account holder; the procedure itself is audited |
| Operator email also exists as a tenant user | rejected at invite; the two identity spaces are disjoint by design |
| Operator deactivated mid-session | `sessions_valid_from` bumped; the next request signs them out cleanly, mid-form data is not lost (a re-auth prompt appears) |
| Operator on-call is deactivated | rota gap detected, escalation routes to the owner, alert raised |
| Two owners deactivate each other simultaneously | the last-owner guard is enforced in the same transaction, so one succeeds and the other is refused |
| Role permissions edited to lock everyone out of the roles screen | a guard prevents removing the last `roles.edit` grant, mirroring the tenant-side rule |
| Step-up prompt appears during a long form | the action resumes after re-auth with the form state intact |
| Shared machine in the office | absolute session lifetime plus idle timeout, plus a visible session list |
| An operator's country changes (travel) | new-country login raises a notice rather than a block; repeated impossible-travel patterns alert security |
| Tickets assigned to a departing agent | reassigned to the team queue on deactivation with a note on each |
| Access review left incomplete | escalates weekly, and appears on the owner's attention queue until closed |

## M14.17 Error handling

| Code | Cause | UI |
|---|---|---|
| `EO_STEP_UP_REQUIRED` | high-assurance action with stale MFA | re-auth dialog, resumes the action |
| `EO_MFA_REQUIRED` | privileged action before enrolment | enrolment flow |
| `EO_LAST_OWNER` | removing the final owner | blocks with an explanation |
| `EO_SELF_ACTION` | changing own role / deactivating self | blocks |
| `EO_ESCALATION` | granting beyond own permissions | blocks, names the grants |
| `EO_INVITE_EXPIRED` | stale token | offers to request a new invite |
| `EO_ACCOUNT_LOCKED` | too many attempts | shows the unlock time |
| `EO_IP_NOT_ALLOWED` | outside the role's allow-list | generic message; the reason goes to login history |
| `EO_APPROVAL_REQUIRED` | owner grant, MFA reset, deletion | routes to the second approver |

## M14.18 Acceptance criteria

- [ ] An operator cannot perform any privileged action without MFA enrolled, verified by attempting each action class on a fresh account.
- [ ] High-assurance actions demand fresh MFA within 15 minutes and resume correctly after re-auth.
- [ ] Deactivation revokes sessions, API keys and on-call slots, and reassigns tickets — all within one transaction and one request cycle.
- [ ] The last owner cannot be removed by any path (UI, API, direct SQL under the app role).
- [ ] `platform.can_do()` and the TypeScript `can()` agree for every module × action across all eight roles (contract test).
- [ ] No operator can grant a permission they do not hold.
- [ ] Session list shows device, IP and city, and revoking one ends it within 5 seconds.
- [ ] Login history records every attempt with an accurate reason, and failures are indistinguishable to the attacker.
- [ ] A quarterly access review can be completed end to end and produces an exportable attestation.
- [ ] Operator identities and tenant identities cannot overlap.

## M14.19 Future enhancements

SSO/SCIM with the vendor's identity provider (Okta/Entra) so joiner-mover-leaver is automatic ·
passkeys as the primary factor · just-in-time privilege elevation with automatic expiry ·
hardware-key enforcement for owners · per-action approval workflows configurable in the UI ·
behavioural session risk scoring · a read-only "auditor" login for external assessors ·
team-based routing and workload balancing.

## M14.20 Folder structure

```
src/app/(super)/operators/
├── page.tsx  invite/page.tsx
├── [operatorId]/ layout.tsx page.tsx permissions/ sessions/ login-history/ activity/ danger/
├── roles/ page.tsx [role]/page.tsx
├── sessions/page.tsx            platform-wide active sessions
└── access-reviews/ page.tsx [reviewId]/page.tsx
src/app/(super)/settings/profile/page.tsx     self-service: password, MFA, sessions, prefs
src/app/(auth)/operator/{login,mfa,accept-invite}/page.tsx

src/features/platform/operators/
├── schema.ts types.ts constants.ts permissions.ts
├── queries.ts     listOperators, getOperator, sessions, loginHistory, explainPermission
├── actions.ts     invite, accept, role change, scope, deactivate, delete, revoke, MFA
├── mfa.ts         TOTP + WebAuthn enrolment and verification
├── step-up.ts     action classification + require_step_up client
├── offboard.ts    the single revoke-everything routine
├── reviews.ts     access review campaign logic
├── widgets.ts
└── components/
    ├── operator-table.tsx operator-header.tsx role-badge.tsx mfa-badge.tsx
    ├── invite-dialog.tsx role-change-dialog.tsx scope-editor.tsx
    ├── permission-matrix.tsx matrix-cell.tsx permission-diff-dialog.tsx explain-popover.tsx
    ├── session-table.tsx revoke-session-dialog.tsx login-history-table.tsx
    ├── mfa-enroll-dialog.tsx recovery-codes.tsx step-up-dialog.tsx
    └── access-review-board.tsx offboard-dialog.tsx

src/lib/platform/auth.ts          requireOperator(), session resolution, step-up gate
src/lib/platform/permissions.ts   can() — mirrors platform.can_do()
supabase/migrations/0045_platform_operators.sql
```
