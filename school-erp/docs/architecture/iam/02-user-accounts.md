# M2 — User Accounts

> **The identity plane.** M1 owns *the person as an employee*; this module owns *the person as a
> principal* — something that authenticates, holds grants, opens sessions and can be locked out.
> The two meet at exactly one column: `staff.profile_id` (ADR-I4).

---

## 1. Business Objective

Give every account in the tenant a complete, auditable lifecycle — invited, active, locked,
suspended, archived, restored, merged — with none of it depending on a database administrator.

Today an account is created by one of three code paths, deactivated by a boolean, and never deleted,
archived, merged, invited or unlocked, because none of those things exist. Password reset works;
*forcing* one does not. Failed logins are recorded; nothing counts them. There is no way to invite a
teacher to set their own password, so an administrator types passwords for other people and mails
them — which is the single most common way a school ERP leaks credentials.

**Value:** an account lifecycle a compliance officer can attest to, and an onboarding path that does
not require anyone to know anyone else's password.

---

## 2. Functional Requirements

**FR-1 Account creation, three legitimate paths.** (a) invitation — the default, the user sets their
own secret; (b) direct creation with a forced first-time change; (c) bulk activation from employee
records (exists today, retained and hardened).

**FR-2 Invitations.** Single-use, expiring, revocable tokens delivered by email or SMS, carrying
pre-assigned roles and an optional employee binding. A pending-invitations queue with resend,
revoke, extend and bulk issue. Accepting an invitation is what *creates* the auth user — no
credential exists until the invitee chooses one.

**FR-3 Account states.** `invited → active`, and from `active`: `locked` (automatic, security),
`suspended` (deliberate, administrative), `archived` (lifecycle end), `restored`. Distinguish these
three "off" states rigorously: today `is_active=false` conflates all of them, so nobody can tell a
brute-force lockout from a resignation.

**FR-4 Credential operations.** Reset password (self and admin-initiated), force password change on
next sign-in, unlock, revoke all sessions, rotate MFA, invalidate all invitations.

**FR-5 Login-as (impersonation).** A privileged, reason-bearing, time-boxed assumption of another
user's identity, visibly banner-marked for its whole duration, fully audited, never available for
users of equal or greater privilege, and disabled by default per tenant.

**FR-6 Merge.** Combine two accounts belonging to the same human: choose a survivor, re-parent
references, preserve both logins as aliases for a grace period, archive the loser as `merged_into`.
Irreversible after 30 days, reversible before.

**FR-7 Bulk import/export.** CSV/XLSX import with column mapping, dry run, per-row validation and a
rejection file; export honouring field-level permissions and recording an export event.

**FR-8 Account intelligence.** Last login, last activity, failed-login count and window, current
session count, password age, MFA state, invitation state, linked employee — all first-class,
indexed columns rather than facts derivable only by scanning history.

**FR-9 Directory.** One list of every principal in the tenant with saved views for the questions
that actually get asked: never signed in, dormant 90 days, locked, no MFA, password older than
policy, admin-privileged.

---

## 3. User Stories

| # | As a… | I want… | So that… | Acceptance |
|---|---|---|---|---|
| US-1 | Admin | to invite a teacher by email | I never handle their password | Invite sent; account exists only after acceptance |
| US-2 | Admin | to see pending invitations | I can chase or revoke them | Queue with age, resend, revoke, bulk actions |
| US-3 | Teacher | to accept an invitation and set my password | I control my own credential | Token single-use, expiring; policy enforced at choice |
| US-4 | Admin | to lock an account immediately | a departing employee loses access now | Sessions terminated within 5 s; user sees a specific reason |
| US-5 | Admin | to unlock a user locked by failed attempts | an honest mistake is not a day's outage | Unlock clears counter and window; audited |
| US-6 | Admin | to force a password change | after a suspected exposure | Next sign-in redirects to change; no other route reachable |
| US-7 | Support lead | to sign in as a user with their consent | I can reproduce their problem | Reason required; banner for the whole session; every action attributed to both identities |
| US-8 | Admin | to merge two accounts for one person | history is not split | Survivor keeps both emails as aliases; references re-parented; reversible for 30 days |
| US-9 | Admin | to import 300 parents | onboarding is not manual | Dry run, mapping, rejection file, partial commit |
| US-10 | Security officer | to list accounts without MFA | I can enforce the policy | Saved view; bulk "require MFA" action |
| US-11 | Admin | to archive an account | the record survives the person leaving | Archived accounts hidden by default, restorable, excluded from licence counts |
| US-12 | Auditor | to see everything ever done to an account | I can answer "who gave them that?" | Account timeline with grants, resets, locks, merges |

---

## 4. UI/UX Wireframe Description

**User Directory** (`/settings/users`)

```
┌───────────────────────────────────────────────────────────────────────────────┐
│ Users                          [Import] [Export] [Invite users ▾]             │
│ ┌────────┬────────┬────────┬────────┬────────┐                                │
│ │ Total  │ Active │Invited │ Locked │ No MFA │  ← each drills through          │
│ │  318   │  291   │   12   │   3    │  47    │                                 │
│ └────────┴────────┴────────┴────────┴────────┘                                │
│ [All][Active][Invited][Locked][Never signed in][Dormant 90d][Admins][No MFA]  │
│ [Search…] [Role ▾] [Status ▾] [Type ▾] [MFA ▾]                                │
├───────────────────────────────────────────────────────────────────────────────┤
│ ☐ │ User               │ Roles          │ Status  │ MFA │ Last login │ Sess. │
│ ☐ │ ◉ Asha Menon       │ Administrator  │ Active  │ ✓   │ 2h ago     │ 2     │
│ ☐ │ ◉ Ravi Kulkarni    │ Teacher        │ Active  │ —   │ 3d ago     │ 1     │
│ ☐ │ ○ Neha Iyer        │ Front Desk     │ Locked  │ ✓   │ 12d ago    │ 0     │
│ ☐ │ ✉ suresh@…         │ Teacher (pend) │ Invited │ —   │ never      │ 0     │
├───────────────────────────────────────────────────────────────────────────────┤
│ ▸ 2 selected  [Assign role] [Require MFA] [Reset password] [Lock] [Clear]     │
└───────────────────────────────────────────────────────────────────────────────┘
```

A **locked** row shows *why* inline — "5 failed attempts, 14:32" — because "Locked" alone sends the
administrator hunting through logs.

**User detail** (`/settings/users/[id]`) — header with avatar, name, primary email, status pill,
and a red **Impersonating** banner when applicable. Tabs: `Overview · Roles · Sessions · Security ·
Timeline`.

- **Overview** — identity, linked employee (or "Not an employee" + Link), account age, password age with a policy meter, MFA state, invitation state.
- **Roles** — assigned roles with their categories and validity windows, direct grants, effective-permission explorer ("why can this user do X?" → the winning grant, M4).
- **Sessions** — M7.
- **Security** — password history dates (never values), MFA devices, recovery codes remaining, recent failed attempts with IP and geolocation, trusted devices, IP rules that apply.
- **Timeline** — every account event.

**Invite dialog** — recipients (paste or pick employees), roles, optional employee binding, expiry,
message, channel. Shows exactly what the invitee will receive before sending.

**Merge wizard** — pick both accounts side by side → choose survivor → field-by-field chooser for
conflicts → preview of what re-parents (sessions, grants, audit rows, employee link) → confirm with
typed account name.

---

## 5. Navigation Flow

```
/settings/users
 ├── (index)                 directory
 ├── /invitations            pending queue
 ├── /import                 import wizard
 ├── /merge?a=&b=            merge wizard
 └── /[id]
      ├── (index)            overview
      ├── /roles             assignments + effective-permission explorer
      ├── /sessions          M7
      ├── /security          M6/M8 surface for this user
      └── /timeline

/invite/[token]              public — accept invitation, choose password, enrol MFA
/force-password-change       interstitial; no other route reachable while pending
```

---

## 6. Screen List

| # | Screen | Route | Resource |
|---|---|---|---|
| S-1 | User directory | `/settings/users` | `users.list` |
| S-2 | User quick view | drawer | `users.list` |
| S-3 | Invite dialog | modal | `users.invite` |
| S-4 | Pending invitations | `/settings/users/invitations` | `users.invite` |
| S-5 | Import wizard | `…/import` | `users.import` |
| S-6 | Merge wizard | `…/merge` | `users.merge` |
| S-7 | User overview | `…/[id]` | `users.detail` |
| S-8 | Roles tab | `…/roles` | `users.detail.roles` |
| S-9 | Sessions tab | `…/sessions` | `users.detail.sessions` |
| S-10 | Security tab | `…/security` | `users.detail.security` |
| S-11 | Timeline tab | `…/timeline` | `users.detail.timeline` |
| S-12 | Accept invitation | `/invite/[token]` | public |
| S-13 | Force password change | `/force-password-change` | authenticated |
| S-14 | Impersonation banner | global | `users.impersonate` |

---

## 7. Database Tables

**Extended: `public.profiles`**

| Column | Type | Note |
|---|---|---|
| `account_status` | `text not null default 'active'` | `invited · active · locked · suspended · archived · merged` — replaces the conflated `is_active` |
| `status_reason` | `text null` | Why it is not active |
| `status_changed_at` / `_by` | | |
| `username` | `citext null` | Unique per tenant; the login identifier for staff without email |
| `email_verified_at`, `phone_verified_at` | `timestamptz null` | |
| `last_login_at`, `last_activity_at` | `timestamptz null` | Denormalised, indexed |
| `login_count` | `integer not null default 0` | |
| `failed_login_count` | `smallint not null default 0` | Reset on success |
| `failed_login_window_start` | `timestamptz null` | Rolling window for lockout |
| `locked_until` | `timestamptz null` | Automatic lockout expiry |
| `password_changed_at` | `timestamptz null` | Drives expiry policy |
| `must_change_password` | `boolean not null default false` | |
| `mfa_enrolled_at` | `timestamptz null` | |
| `mfa_required` | `boolean not null default false` | Per-user override of the tenant policy |
| `user_type` | `text not null default 'staff'` | `staff · student · guardian · service` |
| `merged_into_id` | `uuid null → profiles(id)` | FR-6 |
| `archived_at` / `archived_by` | | |
| `permission_version` | `integer not null default 1` | ADR-I9 |
| `locale`, `timezone` | `text null` | Per-user overrides of tenant defaults |

**New tables**

| Table | Purpose | Key columns |
|---|---|---|
| `iam.invitations` | FR-2 | `school_id, email, phone, token_hash, roles uuid[], staff_id, invited_by, expires_at, accepted_at, revoked_at, revoked_by, resend_count, last_sent_at` |
| `iam.user_role_assignments` | Many-to-many, replaces the single `profiles.role_id` | `school_id, profile_id, role_id, scope_binding_id, valid_from, valid_to, assigned_by, delegated_by, reason` |
| `iam.user_aliases` | Merge survivors and historical emails | `profile_id, email, kind, active_until` |
| `iam.account_events` | Lifecycle log distinct from mutation audit | `profile_id, event, detail jsonb, actor_id, ip, user_agent, created_at` |
| `iam.impersonations` | FR-5 | `school_id, operator_id, target_id, reason, started_at, ended_at, expires_at, actions_count, ip` |
| `iam.user_import_batches` / `_rows` | FR-7 | mirrors the employee import shape |
| `iam.merge_requests` | FR-6 | `survivor_id, merged_id, field_choices jsonb, status, performed_by, reversible_until` |

**Note on `profiles.role`.** The coarse enum stays for one release as a *derived* column maintained
by trigger from the highest-priority assignment, so nothing breaks; `isAdminRole()`'s short-circuit
is removed in I-2 and the column is dropped in I-4. Two role systems is a defect, not a feature.

---

## 8. Relationships

```
auth.users 1───1 profiles                       (id shared)
profiles   0..1─1 staff                         (staff.profile_id)
profiles   1─────* iam.user_role_assignments ───* iam.roles
profiles   1─────* iam.user_aliases · account_events · invitations(accepted)
profiles   1─────* user_devices · login_history · iam.sessions (M7)
profiles   *─────1 profiles                     (merged_into_id)
iam.invitations *──1 profiles                   (invited_by)
iam.impersonations *──1 profiles                (operator, target)
```

---

## 9. Indexes

| Index | Columns | Rationale |
|---|---|---|
| `profiles_school_status_idx` | `(school_id, account_status)` | Directory default, every KPI |
| `profiles_username_uq` | `unique (school_id, lower(username)) where username is not null` | Username login |
| `profiles_last_login_idx` | `(school_id, last_login_at desc nulls last)` | Dormancy views |
| `profiles_locked_idx` | `(school_id, locked_until) where locked_until is not null` | Auto-unlock sweep |
| `profiles_mfa_idx` | `(school_id) where mfa_enrolled_at is null` | "No MFA" view |
| `profiles_password_age_idx` | `(school_id, password_changed_at)` | Expiry sweep |
| `invitations_pending_idx` | `(school_id, expires_at) where accepted_at is null and revoked_at is null` | Queue + expiry job |
| `invitations_token_uq` | `unique (token_hash)` | Lookup on accept |
| `assignments_profile_idx` | `(profile_id) where valid_to is null or valid_to > now()` | Permission compile |
| `assignments_role_idx` | `(role_id)` | "Who has this role?" |
| `account_events_profile_idx` | `(profile_id, created_at desc)` | Timeline |
| `impersonations_active_idx` | `(school_id) where ended_at is null` | Active-impersonation banner and alerting |

---

## 10. Constraints

- `account_status` check; transitions enforced by `iam.assert_account_transition()`.
- `merged_into_id is null or account_status = 'merged'`.
- `locked_until is null or account_status = 'locked'`.
- `invitations`: `expires_at > created_at`; `accepted_at is null or revoked_at is null` (never both); token stored **hashed only** — a plaintext token in the database is a credential in the database.
- `user_role_assignments`: `valid_to is null or valid_to > valid_from`; unique on `(profile_id, role_id, coalesce(scope_binding_id, uuid_nil))` for overlapping windows.
- A trigger asserts `profiles.school_id` matches the assigned role's `school_id`.
- `impersonations`: `expires_at <= started_at + interval '2 hours'`, hard-capped in the database.
- Deleting a profile is forbidden by a rule; archival is the only path.

---

## 11. API Design

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/api/v1/users` | List with filters `status, role, type, mfa, last_login_before` |
| `POST` | `/api/v1/users` | Direct create (forces `must_change_password`) |
| `GET/PATCH` | `/api/v1/users/{id}` | Detail / update |
| `POST` | `/api/v1/users/{id}/status` | `{to, reason}` |
| `POST` | `/api/v1/users/{id}/reset-password` | Sends a reset; never returns a password |
| `POST` | `/api/v1/users/{id}/force-change` | |
| `POST` | `/api/v1/users/{id}/unlock` | |
| `POST` | `/api/v1/users/{id}/roles` | Assign `{role_id, valid_to?, scope_binding?}` |
| `DELETE` | `/api/v1/users/{id}/roles/{assignment}` | Revoke |
| `GET` | `/api/v1/users/{id}/effective-permissions` | The compiled set with provenance |
| `POST` | `/api/v1/invitations` | Issue (single or bulk) |
| `POST` | `/api/v1/invitations/{id}/resend` / `/revoke` | |
| `POST` | `/api/v1/invitations/accept` | Public; `{token, password, name}` |
| `POST` | `/api/v1/users/merge` | `{survivor, merged, choices}` |
| `POST` | `/api/v1/impersonations` | `{target_id, reason}` → short-lived token |
| `DELETE` | `/api/v1/impersonations/current` | End |
| `GET` | `/api/v1/me` · `/me/permissions` | Self, and the capability manifest |

Passwords are never returned, never logged, never echoed in a validation error. Reset endpoints
respond identically whether or not the address exists.

---

## 12. Server Actions

```
features/access/users/actions.ts
  createUser · updateUser · changeAccountStatus · unlockAccount
  resetPassword · forcePasswordChange · requireMfa · resetMfa
  assignRole · revokeRole · setRoleValidity
  inviteUsers · resendInvitation · revokeInvitation · extendInvitation
  acceptInvitation                    (public; rate-limited, captcha-gated)
  startImpersonation · endImpersonation
  requestMerge · confirmMerge · revertMerge
  startUserImport · commitUserImport
  archiveUser · restoreUser
```

`acceptInvitation` is the only unauthenticated action here and therefore carries its own defences:
rate limit by IP and token, constant-time token comparison, captcha after the first failure,
single-use consumption inside the same transaction that creates the auth user.

---

## 13. Validation Rules

| Field | Rule |
|---|---|
| `email` | RFC-shaped, normalised to lower case, unique per tenant across profiles **and** active aliases |
| `username` | 3–30, `[a-z0-9._-]`, unique per tenant, not in a reserved list (`admin`, `root`, `system`, `support`) |
| `phone` | E.164; required when SMS invitation is chosen |
| password | tenant policy (M6): length, classes, no reuse of last N, not in a breached-password list, not containing the username or school name |
| `roles[]` | every role in the tenant; the assigner may not grant a role whose priority exceeds their own (privilege-escalation guard) |
| invitation expiry | 1 hour – 30 days; tenant default 7 days |
| `reason` (lock/suspend/impersonate/merge) | ≥ 10 characters |
| merge | survivor ≠ merged; both same tenant; neither already merged; survivor not archived |

**Privilege-escalation guard**, stated explicitly because it is the classic RBAC hole: a user may
never assign a role, grant or scope broader than the one they hold. Enforced in
`iam.assert_can_grant()` in the database, not only in the action.

---

## 14. Permission Matrix

| Resource | Owner/Admin | HR Manager | IT Admin | Support Lead | Principal | Auditor | Self |
|---|---|---|---|---|---|---|---|
| `users.list` | all | all | all | all | campus | all (view) | — |
| `users.create` | ✓ | ✓ | ✓ | — | — | — | — |
| `users.invite` | ✓ | ✓ | ✓ | — | ▲ campus | — | — |
| `users.edit` | ✓ | ▲ | ✓ | — | — | — | ▲ own profile fields |
| `users.status` (lock/suspend) | ✓ | ▲ | ✓ | ▲ lock only | — | — | — |
| `users.archive` / `.restore` | ✓ | — | ▲ | — | — | — | — |
| `users.merge` | ✓ | — | ▲ | — | — | — | — |
| `users.reset_password` | ✓ | ▲ | ✓ | ✓ | — | — | ✓ own |
| `users.detail.roles` | ✓ | ▲ view | ✓ | ▲ view | ▲ view | ✓ view | ▲ own view |
| `users.assign_role` | ✓ | ▲ ≤ own priority | ▲ ≤ own | — | — | — | — |
| `users.detail.security` | ✓ | ▲ | ✓ | ▲ | — | ✓ view | ✓ own |
| `users.impersonate` | ✓ | — | ▲ | ▲ with consent | — | — | — |
| `users.import` / `.export` | ✓ | ▲ | ▲ | — | — | ▲ | — |

---

## 15. Notifications

| Event | Recipients | Channel | Opt-out |
|---|---|---|---|
| `user.invited` | invitee | email/SMS | no |
| `user.invitation_reminder` | invitee | email | yes (T-2d, T-1d) |
| `user.invitation_expiring` | inviter | in-app | yes |
| `user.activated` | user, inviter | email, in-app | no |
| `user.password_reset_requested` | user | email | no |
| `user.password_changed` | user | email, in-app | **no** — a password change the user did not make is the alarm |
| `user.locked` | user, admins, security | email, in-app | no |
| `user.unlocked` | user | email | no |
| `user.suspended` / `.archived` | user, admins | email, in-app | no |
| `user.role_changed` | user, admins | in-app, email | no |
| `user.mfa_enrolled` / `.mfa_reset` | user | email | no |
| `user.impersonation_started` | target, tenant admins | in-app, email | **no** |
| `user.merged` | both addresses, admins | email | no |

Security-class notices are not opt-out-able. That is a policy decision, stated here so no future
preference screen quietly makes them so.

---

## 16. Automation Rules

| Rule | Trigger | Action |
|---|---|---|
| Invitation expiry | hourly | Expire past-due invitations; notify inviter; keep the row for audit |
| Auto-unlock | every 5 min | `locked_until < now()` → status back to `active`, counter cleared, event written |
| Password expiry | daily | Age > policy → `must_change_password`; warn at T-7 and T-1 |
| Dormancy | daily | No login for N days (policy) → notify; N+30 → suspend; N+90 → archive |
| Failed-attempt lockout | on failure | Increment within window; at threshold set `locked_until`, terminate sessions, notify (M8) |
| Employee relieved | on M1 status | Account suspended, sessions terminated, delegations revoked, invitations voided |
| Employee bound | on `staff.profile_id` set | Default roles applied from the designation's role template |
| Impersonation timeout | every minute | `expires_at < now()` → end session, notify, write summary of actions taken |
| Merge finalisation | daily | `reversible_until` passed → aliases deactivated, merge sealed |
| Orphan account sweep | weekly | `user_type='staff'` with no employee for 30 days → flag for review |
| Permission version bump | on any grant change | Increment `permission_version`, rebuild the compiled snapshot (ADR-I6/I9) |

---

## 17. Reports

User master · Access review (every user × every role × scope, for periodic attestation) ·
Never-signed-in · Dormant accounts · Locked accounts with cause · MFA adoption · Password age
distribution · Invitation funnel (sent → opened → accepted → expired) · Privileged-account inventory
· Impersonation log · Account lifecycle events · Orphaned accounts (login without employee) ·
Employees without accounts (the reciprocal, from M1).

**Access review** is the report most likely to be asked for by an external auditor and is designed
for that: one row per grant with subject, resource, action, scope, who granted it, when, and whether
it has been attested this cycle.

---

## 18. Dashboard Widgets

`total_users` · `active_vs_inactive` (donut) · `pending_invitations` (list with age) ·
`locked_accounts` (list with cause) · `logins_today` (sparkline) · `failed_logins_today` (KPI, red
past threshold) · `mfa_adoption` (gauge) · `never_signed_in` (KPI) · `dormant_accounts` (KPI) ·
`privileged_accounts` (count + list) · `active_impersonations` (alert card) ·
`recent_account_events` (feed).

---

## 19. Audit Logs

Both streams are written, deliberately:

- `audit_logs` — field-level *mutations* of the profile row.
- `iam.account_events` — *lifecycle and security* events, which are not row edits: `invited`, `invitation_resent`, `invitation_accepted`, `login_succeeded`, `login_failed`, `locked`, `unlocked`, `password_reset_requested`, `password_changed`, `mfa_enrolled`, `mfa_reset`, `role_assigned`, `role_revoked`, `session_terminated`, `impersonation_started`, `impersonation_ended`, `merged`, `archived`, `restored`.

Impersonated actions carry **both** identities: `actor_id` (the operator) and
`on_behalf_of_id` (the target). An audit row that says only "Asha did it" when Asha was being
impersonated is a false record.

---

## 20. Activity Timeline

Per user, merging `account_events`, `audit_logs`, `login_history`, session events and role changes.
Grouped by day; filter chips for Access · Credentials · Roles · Sessions · Admin actions. Each row
shows actor, IP, device and location where known. An entry created during impersonation is visually
marked and names both parties — this is the one place the UI must never simplify.

---

## 21. Edge Cases

1. **Invitation to an address that already has an account** — refuse with "already a user", offer to assign the role instead.
2. **Invitation accepted after the employee was deleted** — accept, create the account unbound, flag for review.
3. **Two invitations to the same address** — the second supersedes; the first is auto-revoked.
4. **Token replay** — consumed inside the creating transaction; a replay finds it consumed and fails identically to an invalid token.
5. **Expired token** — a friendly page offering "request a new invitation", not a 404.
6. **Locked user requests a password reset** — allowed; a successful reset clears the lock, because a legitimate owner proving control of the mailbox is stronger evidence than the counter.
7. **Last administrator** — cannot be suspended, archived, demoted or merged. The database refuses; the UI explains which grant makes them the last one.
8. **Self-lockout** — an admin cannot lock or archive themselves.
9. **Merging accounts with conflicting roles** — union of roles, with the wizard showing exactly what the survivor gains.
10. **Merging an account with active sessions** — sessions terminated for the merged account only.
11. **Impersonating a higher-privileged user** — refused by `assert_can_impersonate()`.
12. **Impersonation during which the target is suspended** — impersonation ends immediately.
13. **Password reset while a forced change is pending** — the reset satisfies it.
14. **User in two tenants** — out of scope by design: one `auth.users` row belongs to one tenant. Multi-tenant identity is listed in §24 with its cost stated honestly.
15. **Import containing an existing email** — row rejected with "already exists", never silently updated.
16. **Bulk role assignment exceeding the assigner's privilege** — whole batch refused, offending roles named.
17. **Clock skew on token expiry** — expiry compared in the database, never against a client clock.
18. **Deleted role with live assignments** — role deletion refused while assignments exist (M3).
19. **User with no roles** — signs in, sees a "no access assigned" screen naming who to contact. Never a blank dashboard.
20. **Service accounts** — `user_type='service'`, excluded from MFA/dormancy sweeps, restricted to API resources, must hold an expiry.

---

## 22. Error Handling

| Condition | HTTP | Message |
|---|---|---|
| Invalid/expired invitation | 410 | "This invitation has expired. Ask your administrator to send a new one." |
| Token already used | 410 | Identical message — never distinguish, it enumerates |
| Email already registered | 409 | "An account already exists for this address." |
| Weak password | 422 | Every unmet rule listed, live, before submit |
| Locked account sign-in | 423 | "Locked after 5 failed attempts. Try again at 14:47, or reset your password." |
| Suspended account sign-in | 403 | "This account has been suspended." + the recorded reason |
| Escalation attempt | 403 | "You cannot assign a role with more access than your own." |
| Last-admin protection | 409 | "Asha is the only user with Administrator. Assign it to someone else first." |
| Impersonation denied | 403 | "You cannot sign in as a user with equal or greater access." |
| Merge conflict | 409 | Field-level conflict list |
| Rate limited | 429 | `Retry-After`; generic wording on public endpoints |

Public endpoints (accept invitation, reset, sign-in) return **uniform timing and wording** for
"unknown user" and "wrong password" — user enumeration is a real vulnerability, not a UX nicety.

---

## 23. Acceptance Criteria

- [ ] No code path creates an account with an administrator-chosen password except the explicit direct-create path, which always sets `must_change_password`.
- [ ] Invitation tokens are stored hashed; a database dump contains no usable token.
- [ ] A consumed token cannot be replayed (concurrency test: 50 parallel accepts create exactly one account).
- [ ] `account_status` distinguishes locked / suspended / archived, and `is_active` is derived, not authoritative.
- [ ] Lockout after N failures within the window; auto-unlock after the period; both configurable per tenant.
- [ ] Locking a user terminates their sessions within 5 seconds (measured end-to-end).
- [ ] A user cannot assign a role of higher priority than their own — enforced in SQL, proven by a test that bypasses the application.
- [ ] The last administrator cannot be removed by any path, including merge and bulk actions.
- [ ] Every impersonated action records both actor and target; a test asserts no path writes a single-identity row while impersonation is active.
- [ ] Impersonation cannot exceed 2 hours, enforced by a database constraint.
- [ ] Merge re-parents every reference; a test asserts zero orphan rows afterwards.
- [ ] `GET /me/permissions` returns the same decisions as `iam.can()` for a generated matrix of 500 cases.
- [ ] Directory p95 < 350 ms at 50,000 accounts.
- [ ] Sign-in responses are timing-uniform for unknown vs wrong-password within 30 ms.

---

## 24. Future Enhancements

SCIM 2.0 provisioning · SAML/OIDC federation with per-tenant IdP · just-in-time provisioning on
first federated login · passkeys/WebAuthn as a primary factor · risk-based step-up authentication ·
periodic access-review campaigns with attestation workflow · separation-of-duty rules · **multi-
tenant identity** (one human, several schools) — attractive for trusts and genuinely large: it
changes the tenancy key from a column to a per-session claim and touches every RLS policy in the
system, so it is a phase of its own, not an enhancement.

---

## 25. Next.js Folder Structure

```
src/
├── app/(dashboard)/settings/users/
│   ├── page.tsx  users-table.tsx  user-quick-view.tsx
│   ├── invitations/page.tsx  invitations-table.tsx
│   ├── import/page.tsx
│   ├── merge/page.tsx  merge-wizard.tsx
│   └── [id]/
│       ├── layout.tsx  page.tsx
│       ├── roles/page.tsx  permission-explorer.tsx
│       ├── sessions/page.tsx
│       ├── security/page.tsx
│       └── timeline/page.tsx
├── app/(auth)/invite/[token]/page.tsx      accept-invitation.tsx
├── app/force-password-change/page.tsx
├── features/access/users/
│   ├── queries.ts  actions.ts  schema.ts  types.ts
│   ├── invitations.ts  merge.ts  impersonation.ts  import.ts
│   └── components/
├── components/layout/impersonation-banner.tsx
└── lib/auth/  session.ts  permissions.ts  password-policy.ts
```

---

## 26. Supabase RLS Policies

```sql
create policy profiles_select on public.profiles
for select to authenticated
using (
  id = (select auth.uid())                                  -- always see yourself
  or (
    school_id = (select public.current_school_id())
    and (select iam.in_scope('users.list', 'profiles', id, null, null, id))
  )
);

create policy profiles_update on public.profiles
for update to authenticated
using (
  (id = (select auth.uid()) and (select iam.can('users.self_edit')))
  or (school_id = (select public.current_school_id()) and (select iam.can('users.edit')))
)
with check (school_id = (select public.current_school_id()));
```

Status, role and security columns are **not** writable through this policy: they are changed only by
`security definer` functions (`iam.set_account_status()`, `iam.assign_role()`) which re-check
privilege, enforce last-admin and escalation rules, and write the event. A column-level `grant` list
enforces that at the engine, so a direct `update profiles set account_status='active'` from a client
fails regardless of RLS.

`iam.invitations` is readable only by holders of `users.invite`; the public accept path runs through
a `security definer` function that takes the token and returns nothing but success or failure —
the table itself is never exposed to `anon`.

---

## 27. Performance Optimizations

Denormalised `last_login_at`, `failed_login_count`, `login_count` on `profiles` so the directory
never aggregates `login_history` (which is append-only and large) · partial indexes for each saved
view so every one is an index scan · the compiled permission snapshot means the permission explorer
reads one row · invitations queue served by a partial index on pending only · `count(*) over ()` for
pagination totals · role assignments loaded once per render via `cache()` · bulk actions chunked at
100 with progress · `login_history` partitioned monthly with a 24-month retention policy · the
capability manifest (`/me/permissions`) is ETagged on `permission_version`, so a client that has not
had a grant change gets a 304.

---

## 28. Mobile App API Requirements

`POST /api/v1/auth/login` (email|username|phone + password) · `/auth/otp/request` · `/auth/otp/verify`
· `/auth/refresh` · `/auth/logout` (revokes this device only) · `/auth/logout-all` ·
`GET /me` · `GET /me/permissions` (ETagged capability manifest) · `POST /me/password` ·
`POST /me/devices` (register push token) · `DELETE /me/sessions/{id}`.

The invitation acceptance deep-links into the app (`eduorbiq://invite/<token>`) with a web fallback.
Tokens are short-lived access + rotating refresh, bound to the device id; a refresh presented from a
different device id is treated as theft: both are revoked and the user is notified. Every response
carries `x-permission-version` so the app can invalidate its cached capability manifest the moment a
role changes rather than at next launch.
