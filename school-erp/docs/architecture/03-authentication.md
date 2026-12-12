# 03 — Authentication

## 3.1 Business requirements

| # | Requirement |
|---|---|
| BR-1 | Staff sign in with email + password; parents and students with **phone + OTP** (the majority have no working email). |
| BR-2 | Google sign-in for schools on Google Workspace for Education. |
| BR-3 | Self-serve password reset that cannot enumerate accounts. |
| BR-4 | Optional TOTP 2FA, enforceable per role by the school admin (mandatory for admin/accountant). |
| BR-5 | "Remember this device for 30 days" so 2FA is not a daily tax. |
| BR-6 | A user can see and revoke their own active sessions and devices; an admin can revoke anyone's. |
| BR-7 | Every sign-in attempt — success or failure — is recorded with IP, user agent and reason. |
| BR-8 | Brute force is stopped: progressive delay then lockout, per account and per IP. |
| BR-9 | Sign-in is tenant-aware: the branded login screen is resolved from the host before authentication. |
| BR-10 | Deactivating a staff member terminates their sessions immediately, not at token expiry. |

## 3.2 Current state

✅ Email/password, forgot/reset, middleware refresh with `getUser()` (not `getSession()` — correct),
`login_history` + `record_login()`, `user_devices` + `touch_device()`/`revoke_device()`,
`profiles.is_active` checked in middleware and signed out on false.

⛔ Phone/OTP, Google, 2FA, trusted devices, lockout, password policy, session revocation list.

## 3.3 Method matrix

| Method | Who | Supabase mechanism | Extra work |
|---|---|---|---|
| Email + password | staff, admin | `signInWithPassword` ✅ | lockout, policy |
| Phone + OTP | parent, student, driver | `signInWithOtp({phone})` | provider config, rate limit, profile linking |
| Email OTP (magic link fallback) | staff without a password | `signInWithOtp({email})` | template |
| Google OAuth | Workspace schools | `signInWithOAuth` | `/auth/callback`, domain allow-list, account linking |
| TOTP 2FA | any | `auth.mfa.enroll/challenge/verify` | enrolment UI, recovery codes, per-role enforcement |
| Impersonation | vendor support | service-role mint + explicit audit | strictly time-boxed, banner, §15 |

**Phone → tenant binding.** A phone number is not globally unique across tenants (a parent with
two children in two schools). The OTP screen therefore asks for the school first when the host
is the apex domain; on a tenant subdomain the school is implied. `profiles` gains
`phone_verified_at`, and the OTP flow refuses to sign in a phone that maps to more than one
active profile in the resolved tenant.

## 3.4 Database tables

```sql
-- Password / auth policy per tenant (typed, because these gate a security decision).
create table if not exists public.auth_policies (
  school_id             uuid primary key references public.schools(id) on delete cascade,
  password_min_length   smallint not null default 8  check (password_min_length between 8 and 64),
  password_require_upper boolean not null default true,
  password_require_digit boolean not null default true,
  password_require_symbol boolean not null default false,
  password_expiry_days  integer,                       -- null = never
  reuse_history         smallint not null default 3,
  max_failed_attempts   smallint not null default 5,
  lockout_minutes       smallint not null default 15,
  session_idle_minutes  integer  not null default 480,
  session_absolute_hours integer not null default 24,
  mfa_required_roles    jsonb not null default '[]'::jsonb,   -- ["admin","accountant"]
  allowed_oauth_domains jsonb not null default '[]'::jsonb,   -- ["dpsvasant.edu.in"]
  allow_phone_login     boolean not null default true,
  ip_allowlist          jsonb not null default '[]'::jsonb,   -- CIDR strings; empty = any
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now()
);

-- Failed-attempt counters. Keyed by identifier so an unknown email is throttled too.
create table if not exists public.auth_attempts (
  id           uuid primary key default gen_random_uuid(),
  school_id    uuid references public.schools(id) on delete cascade,
  identifier   text not null,                -- lower(email) | E.164 phone | ip:<addr>
  kind         text not null check (kind in ('password', 'otp', 'reset', 'mfa')),
  failures     integer not null default 0,
  locked_until timestamptz,
  last_at      timestamptz not null default now(),
  unique (identifier, kind)
);
create index if not exists idx_auth_attempts_locked
  on public.auth_attempts(locked_until) where locked_until is not null;

-- Devices trusted to skip the 2FA challenge.
alter table public.user_devices add column if not exists trusted_until timestamptz;
alter table public.user_devices add column if not exists trust_token_hash text;
alter table public.user_devices add column if not exists mfa_verified_at timestamptz;

-- Recovery codes (hashed, single use).
create table if not exists public.mfa_recovery_codes (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references public.profiles(id) on delete cascade,
  code_hash  text not null,
  used_at    timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists idx_mfa_recovery_user on public.mfa_recovery_codes(user_id)
  where used_at is null;

-- Password reuse prevention (hashes only; never plaintext, never reversible).
create table if not exists public.password_history (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references public.profiles(id) on delete cascade,
  hash       text not null,
  created_at timestamptz not null default now()
);
create index if not exists idx_password_history_user
  on public.password_history(user_id, created_at desc);

-- Forced sign-out marker: any JWT issued before this instant is rejected.
alter table public.profiles add column if not exists sessions_valid_from timestamptz
  not null default now();
alter table public.profiles add column if not exists phone_verified_at timestamptz;
alter table public.profiles add column if not exists mfa_enrolled_at timestamptz;
alter table public.profiles add column if not exists last_login_at timestamptz;
alter table public.profiles add column if not exists must_change_password boolean not null default false;
```

### Relations & indexes

| Relation | Note |
|---|---|
| `auth.users` 1:1 `profiles` ✅ | mirrored by `handle_new_user()` trigger ✅ |
| `profiles` 1:N `user_devices` ✅ | `unique(user_id, device_id)` ✅ |
| `profiles` 1:N `login_history` ✅ | indexed on user, school, email ✅ |
| `profiles` 1:N `mfa_recovery_codes`, `password_history` ➕ | |
| `schools` 1:1 `auth_policies` ➕ | seeded by `seed_tenant_settings()` |

Existing indexes ✅: `idx_login_history_user`, `_school`, `_email`, `idx_user_devices_user`,
`_school`. Add `idx_login_history_school_time on login_history(school_id, created_at desc)` for
the admin trail screen, and prune `login_history` older than 12 months by cron.

## 3.5 API design

```ts
// features/auth/actions.ts
signInWithPassword(input: { email; password; deviceId; remember })  : ActionResult<AuthNext>
requestPhoneOtp(input: { phone; schoolCode? })                      : ActionResult<{ ttl: number }>
verifyPhoneOtp(input:  { phone; token; deviceId })                  : ActionResult<AuthNext>
startGoogleSignIn(input: { redirectTo })                            : ActionResult<{ url: string }>
requestPasswordReset(input: { email })                              : ActionResult<void>   // always ok
resetPassword(input: { token; password })                           : ActionResult<void>
changePassword(input: { current; next })                            : ActionResult<void>

// 2FA
enrollMfa()                       : ActionResult<{ qr: string; secret: string; factorId: string }>
verifyMfaEnrollment(code)         : ActionResult<{ recoveryCodes: string[] }>   // shown once
challengeMfa(code | recoveryCode) : ActionResult<AuthNext>
disableMfa(password)              : ActionResult<void>

// Sessions & devices
listMyDevices()                   : ActionResult<DeviceRow[]>
revokeDevice(deviceRowId)         : ActionResult<void>     // ✅ revoke_device() exists
signOutEverywhere()               : ActionResult<void>     // bumps sessions_valid_from
adminRevokeUserSessions(userId)   : ActionResult<void>
```

`AuthNext` is a discriminated union the client renders as a step machine — this is what makes
one login screen serve six methods:

```ts
type AuthNext =
  | { step: 'done'; redirectTo: string }
  | { step: 'mfa' }
  | { step: 'otp'; ttl: number }
  | { step: 'password_change'; reason: 'expired' | 'temporary' }
  | { step: 'locked'; until: string };
```

Postgres side:

| Function | Purpose |
|---|---|
| `record_login(...)` ✅ | writes `login_history` |
| `touch_device(...)` ✅ | upserts `user_devices`, marks current |
| `revoke_device(id)` ✅ | sets `revoked_at`, `revoked_by` |
| `register_auth_failure(identifier, kind)` ➕ | increments and returns `locked_until` |
| `clear_auth_failures(identifier, kind)` ➕ | on success |
| `is_locked(identifier, kind)` ➕ | pre-check before hitting the auth server |
| `trust_device(device_id, days)` ➕ | sets `trusted_until` + hashed token |
| `force_signout(user_id)` ➕ | bumps `sessions_valid_from`; middleware compares against JWT `iat` |

## 3.6 User flows

**Password sign-in.** Host → tenant → branded card. Submit → `is_locked()` → `signInWithPassword`
→ on failure `register_auth_failure` + `record_login(status='failed', reason)` and a *generic*
message → on success: `touch_device`, `record_login('success')`, check
`must_change_password` → check MFA requirement (`auth_policies.mfa_required_roles` ∋ role and no
enrolment → force enrolment; enrolled and device not trusted → `step:'mfa'`) → redirect by role
(super_admin → `/schools`, staff → `/dashboard`, parent/student → `/portal`).

**Phone OTP.** Enter phone → resolve tenant → `signInWithOtp` (SMS via the tenant's own SMS
integration where configured, else the platform default) → 6-digit, 5-minute TTL, 3 attempts,
60-second resend cooldown → verify → same post-auth pipeline.

**Google.** Button visible only when `auth_policies.allowed_oauth_domains` is non-empty →
`/auth/callback` exchanges the code → the email's domain must be allow-listed and match an
existing profile (**no auto-provisioning**; unknown users get "Ask your school admin for
access") → link `google` to the profile → post-auth pipeline.

**Reset.** Email entered → always the same "if that address exists, we've sent a link"
response → Supabase recovery link → new password validated against `auth_policies` and
`password_history` → `force_signout()` on all other devices → confirmation email → audit.

**2FA enrolment.** Security settings → Enable → QR + manual secret → verify a code → **10
recovery codes shown once**, downloadable → `mfa_enrolled_at` set → audit.

**Remember device.** On successful MFA the user may tick "Trust this device for 30 days" →
`trust_device()` stores a hashed token in an `httpOnly`, `Secure`, `SameSite=Lax` cookie and
`trusted_until` on the device row → later sign-ins compare the cookie's hash and skip the
challenge. Changing a password, disabling MFA or an admin revoke clears all trust.

**No school code on the sign-in screen.** It used to be the first field and it asked the wrong
person: on a tenant subdomain the address already names the school, and on the common address
nobody is issued a second code when a second school adds them — a parent typing their mobile
number has never seen one at all. The field is gone. Credentials identify the *person*;
`listDoors()` names every school they could have meant. `loginSchema.schoolCode` survives as an
optional server-side input, because the host still supplies one and the master door is a code.
Without a code an identifier is resolved platform-wide (`candidateEmails`): an email is already
global, a phone number is matched on `profiles.phone` and `guardians.phone` across schools, and a
bare username matches every synthetic `<slug>@<code>.<kind>.local` address. Several candidates are
tried in turn against the password, capped at five — the list never reaches the browser, and a
wrong password fails identically whatever its length.

**Doors, not schools.** The unit of choice is (school × kind). A *staff* door is a
`school_members` row with `coarse_role` admin or staff; a *parent* door is an active `guardians`
row carrying that `profile_id` — which is what actually attaches somebody to a child, and the only
place the fact can live, since a membership holds one `coarse_role` per school (0195). So a
teacher whose own child studies where she works has two doors at one school: the register, and her
daughter's report card. Staff doors are labelled with the named roles held there; parent doors are
labelled with the **children's names**, because two rows both saying "Parent" tell a father with a
son at one school and a daughter at another nothing. Entering is one statement each —
`activate_membership` (0195) for staff, `enter_parent_door` (0224) for parents — because
`school_id`, `role` and `role_id` decide between them which tenant RLS admits, and any two landing
without the third leaves a session the database and the middleware disagree about.

**The operator door is an address too.** `MASTER` was a code typed into a field that no longer
exists, so the platform's own door moved to `master.<deployment-domain>`. `brandingForHost()`
returns `MASTER_BRANDING` for that host — school-shaped, code `MASTER` — so everything downstream
is unchanged: the crest draws "Platform Administration", `signIn` reads `hostSchool.code`,
`isMasterCode()` says yes, and the operator gate that was already there refuses anybody whose role
is not `super_admin`. It never reaches `school_by_subdomain`, and `master` is reserved in all three
places that can mint a subdomain (`RESERVED` in `tenant-host`, `RESERVED_SUBDOMAINS`, and the
`schools_subdomain_format` check), so no tenant can shadow it. The code still works when one is
supplied; an operator signing in on the common address is routed to `/master` by their role. Note
the *sign-in* is operator-only — an already-signed-in tenant session is not bounced off that
hostname.

**The address decides how much is offered.** On a tenant subdomain the doors are computed
*narrowed to that school* — not filtered in the UI — so the other schools an account belongs to
are never read, never sent and never searchable. What is left is "parent or staff", the only
question that address may ask. On the common address every door is offered, with a search box past
five. `/choose-school` renders whichever case applies, and is also the in-app switcher ("Switch
school or role", shown only when the count is above one). One door is never a question: `signIn`
walks that person through it and the page redirects rather than showing a list of one.

**Meeting somebody who already has a login.** Staff and parent activation ask
`findLinkableAccount()` *before* minting, so "the username is already taken" is replaced by "this
is the same person". The match is contact details, which are shared, so it is never automatic:
`ExistingAccountDialog` interrupts at the moment a password would have been set, says plainly that
no new password is created and that the login page's reset is the way back, and links only what a
human ticks. A linked person gets a `school_members` row and their existing sign-in — one human,
one password, however many schools. 0222 made `guardians.profile_id` unique *per school* rather
than globally, which is what lets one parent hold children at two of them.

**Deactivation.** Admin toggles `is_active=false` → `force_signout()` → middleware already
signs out inactive profiles on the next request ✅.

## 3.7 UI layout

| Screen | Route | Layout |
|---|---|---|
| Login | `/login` ✅ | Split: left = tenant logo, name, and a rotating "what's new"; right = method tabs (Password · OTP · Google) inside one card. Keyboard-first, `autocomplete` correct, caps-lock hint. |
| OTP | `/verify-otp` ➕ | 6 segmented inputs, paste-aware, resend timer, "wrong number?" back link |
| 2FA | `/two-factor` ➕ | 6-digit input + "use a recovery code" toggle + trust checkbox |
| Forgot / Reset | ✅ | single field / password + confirm with a live policy checklist |
| Setup | `/setup` ✅ | first-run tenant creation for a school-less admin |
| My security | `/settings/security` ✅ | Cards: Password · Two-factor · Trusted devices · Active sessions · Login history (last 20) |
| Admin security policy | `/settings/security` (admin tab) ✅ | policy form + tenant-wide login history with filters |

## 3.8 Component breakdown

`AuthCard` · `MethodTabs` · `PasswordField` (reveal + strength meter) · `PasswordPolicyChecklist`
· `OtpInput` · `ResendTimer` · `MfaEnrollDialog` (QR + codes) · `RecoveryCodeList` ·
`DeviceList` (current device pinned, revoke per row) · `SessionList` · `LoginHistoryTable`
(status badges, IP, UA parsed to "Chrome on macOS") · `TrustDeviceCheckbox` ·
`ForceSignOutButton` · `TenantBrandingHeader`.

## 3.9 Validation

| Field | Rule |
|---|---|
| email | RFC-ish, lowercased, ≤ 254 |
| phone | E.164 after normalisation with the tenant's default country code |
| password | `auth_policies` (length, classes), not in `password_history[0..reuse_history]`, not equal to email/phone local part, ≤ 72 bytes (bcrypt) |
| OTP | exactly 6 digits, ≤ 3 attempts, 5-minute TTL |
| TOTP | 6 digits, ±1 window |
| recovery code | single use, constant-time compare |
| `deviceId` | opaque ≤ 64 chars from `lib/device.ts` ✅; never trusted for authorisation, only for labelling |

Failure messages are deliberately identical for "unknown user", "wrong password" and
"deactivated" — the reason goes to `login_history.reason`, not to the screen.

## 3.10 Permissions

| Action | Who |
|---|---|
| Manage own password / MFA / devices | any authenticated user (no page key — self-service; guarded by `auth.uid()` in RLS, fixed in `0016_fix_self_permissions.sql` ✅) |
| View tenant login history | `audit_logs` view |
| Revoke another user's device/session | `accounts` edit |
| Edit `auth_policies` | `settings` edit + `is_school_admin()` |
| Impersonate | super admin, time-boxed, always audited |

## 3.11 Notifications

New device sign-in (email + in-app) · password changed (email) · 2FA enabled/disabled (email) ·
account locked (email to user + in-app to admins) · recovery code used (email) ·
5 failed attempts (in-app to admins) · impersonation started/ended (in-app to tenant admins).

## 3.12 Automation

Cron: unlock expired lockouts; expire `trusted_until`; prune `login_history` > 12 months and
`auth_attempts` > 30 days; warn at `password_expiry_days - 7`; nightly report of
never-signed-in accounts to the admin.

## 3.13 Audit logs

`login_history` ✅ is the sign-in trail. `audit_logs` additionally records: policy changes,
MFA enable/disable, device revoke, forced sign-out, role change, activation/deactivation,
impersonation. Actor identity is denormalised ✅ so the trail survives user deletion.

## 3.14 Edge cases

| Case | Handling |
|---|---|
| Same phone for two children in one tenant | one profile per person; the parent picks the child inside the portal, not at login |
| Same person is staff at two tenants | not supported today (`profiles.id = auth.users.id`); needs `memberships` (§02.16). Documented, not silently broken. |
| Google email later changes | link is by provider `sub`, not email |
| MFA device lost, no recovery codes left | admin-initiated reset with a second-factor of its own: the admin must re-authenticate and the action is audited |
| Clock skew on TOTP | ±1 window (30 s) tolerance |
| OTP SMS never arrives | resend after 60 s, max 3 per 15 minutes; fall back to email OTP if an email exists |
| Password reset link reused/expired | single-use, 1 hour, generic error |
| User deactivated while holding a valid JWT | middleware checks `is_active` ✅ **and** `sessions_valid_from` vs token `iat` ➕ |
| Tenant suspended | login allowed, app read-only (§02) |
| IP allow-list locks the admin out | the allow-list never applies to the last remaining admin, and a vendor override exists |
| Rate-limit bypass via many IPs | per-account counter as well as per-IP ✅ (both keyed in `auth_attempts`) |

## 3.15 Error handling

| Condition | Code | Message |
|---|---|---|
| Bad credentials | `EO_AUTH_INVALID` | "Incorrect email or password." |
| Locked | `EO_AUTH_LOCKED` | "Too many attempts. Try again in N minutes." |
| Inactive | `EO_AUTH_INVALID` (same text) | reason recorded, not shown |
| MFA required | `step:'mfa'` | challenge screen |
| OTP expired | `EO_OTP_EXPIRED` | "That code expired. Request a new one." |
| OAuth domain not allowed | `EO_OAUTH_DOMAIN` | "This Google account isn't allowed for this school." |
| Password policy | field errors | live checklist |

## 3.16 Acceptance criteria

- [ ] All six methods reach the same post-auth pipeline (device touch, login history, MFA gate, role redirect) — proven by one integration test per method.
- [ ] 6 wrong passwords lock the account for 15 minutes; the 7th attempt does not reach the auth server.
- [ ] Enumeration is impossible: unknown email, wrong password and deactivated account are byte-identical responses with equal timing (±50 ms).
- [ ] Trusted device skips MFA for 30 days and stops immediately on password change or revoke.
- [ ] `signOutEverywhere` invalidates other sessions within one request cycle, not at token expiry.
- [ ] Login history shows IP, device and reason for every attempt including failures.
- [ ] Recovery codes work exactly once each.
- [ ] Parent signs in by phone on a tenant subdomain without ever typing a school code.

## 3.17 Future enhancements

SAML/OIDC SSO for large trusts · passkeys (WebAuthn) · risk-based step-up (new country/ASN) ·
QR-badge sign-in for young students · offline PIN for the teacher mobile app ·
delegated "class-teacher device" kiosk mode.
