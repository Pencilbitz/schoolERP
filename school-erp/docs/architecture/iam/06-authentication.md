# M6 — Authentication

> **Supersedes** `docs/architecture/03-authentication.md` §3.5–3.9.
> Authentication proves *who*; M4 decides *what*. This document never makes an authorization
> decision, and M4 never verifies a credential.

---

## 1. Business Objective

Let every kind of user this ERP serves — a principal with an email, a teacher with only a phone, a
gardener with neither, a parent on a shared family handset — sign in safely, and let the school
choose how strict that is.

What works today: email+password, forgot/reset, session refresh, login history, a device registry.
What does not exist: OTP (schemas and a UI tab exist, no provider), Google, 2FA, password policy,
password expiry, password history, lockout, remember-device, session timeout. And one structural
problem worth stating first because it is a live operational risk:

> **`signIn()` resolves the school code before it authenticates**, via `school_by_code()` which
> filters `is_active`. There is no super-admin exemption. Suspend the last active school — a single
> click in the console's Danger zone — and the platform operator can no longer sign in to the console
> that would unsuspend it.

**Value:** enterprise sign-in that a security review passes, with a bootstrap path that cannot lock
the operator out of their own platform.

---

## 2. Functional Requirements

**FR-1 Identifier flexibility.** Sign in with email, username, or phone. The identifier resolves to
one account within the tenant; ambiguity is impossible because each is unique per tenant.

**FR-2 Tenant resolution, three ways.** Subdomain (`greenwood.eduorbiq.com`) → implicit; custom
domain → implicit; school code → explicit. Implicit resolution means most users never type a code.
**Super admins are exempt from tenant resolution entirely** — they authenticate against the platform
plane and never borrow a tenant's code.

**FR-3 Factors.** Password · email OTP · SMS OTP · TOTP authenticator · Google OAuth · recovery
codes. Each independently enable-able per tenant, and per user where policy allows.

**FR-4 Password policy, per tenant.** Minimum length, character classes, dictionary and breach
checks (k-anonymity range query against HIBP, never sending the password), maximum age, history
depth, minimum age (stops cycling straight back), username/school-name containment ban.

**FR-5 Forced change.** On first sign-in after admin creation, after an admin reset, on policy
violation, and on expiry. Nothing else in the app is reachable until it is done.

**FR-6 2FA.** TOTP enrolment with QR and manual key, 10 single-use recovery codes shown once,
per-role enforcement (`mfa_required` on the role or the user), a grace period for enrolment, and an
admin reset path that is itself audited and notified.

**FR-7 Remember device.** A signed, rotating device token that lets a *known* device skip the second
factor for N days. Bound to the device id and the user; invalidated by password change, MFA reset,
suspension, or the user revoking the device.

**FR-8 Lockout.** N failures within a window locks the account for a period, with exponential
backoff on repeat. Locking is per account **and** per IP, because the two attacks are different:
credential stuffing hits many accounts from one IP; targeted brute force hits one account from many.

**FR-9 Session lifetime.** Idle timeout and absolute lifetime, both per tenant; a warning before
idle expiry with an extend action.

**FR-10 Recovery.** Forgot password by email or SMS; forgot username; recovery codes for a lost
authenticator; and an administrator path that never reveals or sets a password directly.

**FR-11 Federation-ready.** OAuth today (Google); the schema and flow shaped so SAML/OIDC per tenant
is a provider row, not a rewrite (§24).

**FR-12 Uniform responses.** Every failure mode on a public endpoint returns the same shape and
comparable timing. User enumeration is a vulnerability, not a UX trade-off.

---

## 3. User Stories

| # | As a… | I want… | So that… | Acceptance |
|---|---|---|---|---|
| US-1 | Teacher | to sign in at my school's subdomain without a code | it is one less thing to remember | Host resolves the tenant; the code field is absent |
| US-2 | Support staff | to sign in with a username | I have no work email | Username resolves within the tenant |
| US-3 | Parent | to sign in with an OTP | I do not want another password | OTP over SMS/email; 6 digits; 5 minutes; 3 attempts |
| US-4 | Principal | to require 2FA for admins | privileged accounts are protected | Role-level `mfa_required`; grace period; blocked at expiry |
| US-5 | Teacher | to trust my own laptop | I am not prompted daily | Remember-device 30 days; revocable from Security |
| US-6 | Admin | to set a password policy | we meet the board's standard | Policy applied at set-time and on next sign-in for existing users |
| US-7 | Security officer | accounts locked after repeated failures | brute force fails | Lockout with backoff; IP throttle; alert raised |
| US-8 | User | to reset my password by myself | I am not blocked at 7 am | Reset link; single-use; 30 minutes; sessions revoked on success |
| US-9 | User | to sign in with Google | it is one click | OAuth; account linked by verified email within the tenant |
| US-10 | Platform operator | to sign in without any tenant | I can run the console | Operator sign-in path independent of `school_by_code()` |
| US-11 | Admin | to reset a user's 2FA | a lost phone is not a lost account | Admin reset, reason required, both parties notified |
| US-12 | User | a warning before I am signed out | I do not lose work | Warning at T-2 min with Extend |

---

## 4. UI/UX Wireframe Description

**Sign-in** (`/login`) — the school banner resolves as soon as the tenant is known (by host or by
code) so the user sees *whose* system they are entering before typing a secret. Method tabs
(Password / Email code / Phone code) and, where enabled, a Google button above a divider.

```
┌──────────────────────────────────────────┐
│        [logo]  Greenwood International    │
│        CBSE · Main Campus                 │
├──────────────────────────────────────────┤
│  [ Continue with Google ]                 │
│  ───────────────  or  ─────────────────   │
│  [Password] [Email code] [Phone code]     │
│                                           │
│  Email, username or phone                 │
│  [ ravi.kulkarni                       ]  │
│  Password                    Forgot?      │
│  [ ••••••••••••                     👁 ]  │
│  ☐ Keep me signed in on this device       │
│  [           Sign in            ]         │
│                                           │
│  Not your school?  Change school          │
└──────────────────────────────────────────┘
```

**Second factor** — one screen, 6-digit input with paste and auto-advance, "Use a recovery code"
link, "Trust this device for 30 days" checkbox, and a resend timer that is honest about the wait.

**MFA enrolment** — QR + manual key + verify, then recovery codes shown **once** with download,
copy and print, and a mandatory "I have saved these" confirmation.

**Forced password change** — a full-page interstitial with the policy rendered as a live checklist
that ticks as the user types, and a strength meter that is about entropy, not decoration. No
navigation, no dismiss.

**Locked** — states the reason, the exact unlock time, and offers a password reset as the faster
route. A lockout screen that says only "account locked" generates a support ticket every time.

---

## 5. Navigation Flow

```
/login
 ├─ resolve tenant (host → subdomain → custom domain → code field)
 ├─ password ──→ [2FA?] ──→ [must_change_password?] ──→ /dashboard | /master
 ├─ OTP request → /login/verify → …
 └─ Google → /auth/callback → [link or create] → …

/forgot-password → email → /reset-password?token= → /login
/forgot-username → email/SMS with the username
/login/verify              second factor
/login/recovery            recovery code
/force-password-change     interstitial, blocks everything else
/settings/profile/security enrol MFA, devices, password
/auth/callback             OAuth
/operator/login            platform-plane sign-in (no tenant resolution)
```

---

## 6. Screen List

| # | Screen | Route | Notes |
|---|---|---|---|
| S-1 | Sign in | `/login` | Tenant banner, method tabs |
| S-2 | Second factor | `/login/verify` | TOTP / OTP |
| S-3 | Recovery code | `/login/recovery` | |
| S-4 | Forgot password | `/forgot-password` | Uniform response |
| S-5 | Reset password | `/reset-password` | Token; policy checklist |
| S-6 | Forgot username | `/forgot-username` | |
| S-7 | Forced change | `/force-password-change` | Blocking interstitial |
| S-8 | MFA enrolment | `/settings/profile/security/mfa` | QR + recovery codes |
| S-9 | Security settings (user) | `/settings/profile/security` | Password, MFA, devices |
| S-10 | Auth policy (admin) | `/settings/security/authentication` | Tenant policy |
| S-11 | Locked / suspended | `/login` states | Reason + unlock time |
| S-12 | Operator sign-in | `/operator/login` | Platform plane |

---

## 7. Database Tables

```sql
create table iam.auth_policies (
  school_id uuid primary key references public.schools(id) on delete cascade,
  -- password
  password_min_length smallint not null default 10,
  require_upper boolean not null default true,
  require_lower boolean not null default true,
  require_digit boolean not null default true,
  require_symbol boolean not null default false,
  password_max_age_days integer,                    -- null = never expires
  password_min_age_hours integer not null default 1,
  password_history_depth smallint not null default 5,
  check_breached boolean not null default true,
  -- lockout
  max_failed_attempts smallint not null default 5,
  failed_window_minutes smallint not null default 15,
  lockout_minutes smallint not null default 30,
  lockout_backoff_multiplier numeric not null default 2.0,
  -- factors
  allow_password, allow_email_otp, allow_sms_otp, allow_totp, allow_google boolean,
  mfa_required_roles uuid[] not null default '{}',
  mfa_grace_days smallint not null default 7,
  remember_device_days smallint not null default 30,
  -- session
  idle_timeout_minutes integer not null default 60,
  absolute_lifetime_hours integer not null default 12,
  max_concurrent_sessions smallint,                 -- null = unlimited
  updated_at, updated_by
);

create table iam.password_history (
  id, profile_id uuid not null, password_hash text not null, created_at
);

create table iam.auth_attempts (            -- pre-authentication, keyed by identifier AND ip
  id, school_id, identifier text, ip inet, user_agent text,
  outcome text not null,                    -- success|bad_credentials|unknown_user|locked|
                                            -- mfa_failed|otp_failed|rate_limited
  factor text, created_at timestamptz not null default now()
);

create table iam.otp_challenges (
  id, profile_id, school_id, channel text,  -- email|sms
  destination_hash text not null,           -- never the raw address
  code_hash text not null, attempts smallint not null default 0,
  expires_at timestamptz not null, consumed_at timestamptz, ip inet, created_at
);

create table iam.mfa_factors (
  id, profile_id, kind text,                -- totp|recovery
  secret_encrypted bytea, label text,
  verified_at, last_used_at, disabled_at, created_at
);

create table iam.recovery_codes (
  id, profile_id, code_hash text not null, used_at timestamptz, created_at
);

create table iam.trusted_devices (
  id, profile_id, device_id text not null, token_hash text not null,
  label, platform, ip inet, trusted_until timestamptz not null,
  revoked_at, revoked_by, last_used_at, created_at
);

create table iam.oauth_identities (
  id, profile_id, provider text, provider_user_id text, email citext,
  linked_at, last_login_at,
  unique (provider, provider_user_id)
);

create table iam.password_reset_tokens (
  id, profile_id, token_hash text not null, expires_at, consumed_at, ip inet, created_at
);
```

Every secret is stored **hashed or encrypted, never raw**: OTP codes, reset tokens, recovery codes,
device tokens are hashed; TOTP secrets are encrypted via Supabase Vault. A database dump must not be
a credential store.

---

## 8. Relationships

```
profiles 1───1 iam.auth_policies (via school_id)
profiles 1───* iam.password_history · otp_challenges · mfa_factors · recovery_codes
profiles 1───* iam.trusted_devices ───1 user_devices (device_id)
profiles 1───* iam.oauth_identities · password_reset_tokens
iam.auth_attempts *───? profiles (identifier may not resolve — that is the point)
```

`auth_attempts` deliberately does **not** carry a profile FK: it must record attempts against
identifiers that do not exist, which is exactly the enumeration signal a security team needs.

---

## 9. Indexes

| Index | Columns | Rationale |
|---|---|---|
| `auth_attempts_ident_idx` | `(school_id, identifier, created_at desc)` | Per-account lockout window |
| `auth_attempts_ip_idx` | `(ip, created_at desc)` | Per-IP throttle and stuffing detection |
| `auth_attempts_recent_idx` | `(created_at desc)` | Security dashboard |
| `otp_active_idx` | `(profile_id) where consumed_at is null and expires_at > now()` | Resend and verify |
| `otp_expiry_idx` | `(expires_at) where consumed_at is null` | Sweep |
| `reset_token_uq` | `unique (token_hash)` | Lookup |
| `trusted_devices_idx` | `(profile_id, device_id) where revoked_at is null` | Skip-2FA check |
| `mfa_factors_idx` | `(profile_id) where disabled_at is null` | Enrolment state |
| `password_history_idx` | `(profile_id, created_at desc)` | Reuse check (bounded by depth) |
| `oauth_provider_uq` | `unique (provider, provider_user_id)` | Callback lookup |

`auth_attempts` is partitioned monthly with 13-month retention — it is the highest-volume table in
this phase and the one a security investigation reads most.

---

## 10. Constraints

- `password_min_length between 8 and 128`; `password_history_depth <= 24`.
- `otp_challenges.attempts <= 3`, enforced in the verify function; exceeding it consumes the challenge.
- `expires_at > created_at` on every token table.
- Recovery codes: exactly 10 per generation; generating new ones invalidates all previous in the same transaction.
- `trusted_devices.trusted_until <= created_at + auth_policies.remember_device_days`.
- `mfa_factors`: at most one active `totp` per profile.
- A `security definer` function is the only writer to `password_history`; the application never sees a hash.
- Reset and OTP verification are `security definer` functions taking the raw secret and returning only success/failure — the tables are never exposed to `anon`.

---

## 11. API Design

| Method | Path | Purpose |
|---|---|---|
| `POST` | `/api/v1/auth/resolve-tenant` | `{host?, code?}` → tenant identity for the banner |
| `POST` | `/api/v1/auth/login` | `{identifier, password, device_id}` → session or `{mfa_required, challenge}` |
| `POST` | `/api/v1/auth/otp/request` | `{identifier, channel}` — uniform response |
| `POST` | `/api/v1/auth/otp/verify` | `{challenge_id, code, device_id}` |
| `POST` | `/api/v1/auth/mfa/verify` | `{challenge_id, code, trust_device}` |
| `POST` | `/api/v1/auth/recovery/verify` | `{challenge_id, code}` |
| `POST` | `/api/v1/auth/password/forgot` | Uniform response, always 202 |
| `POST` | `/api/v1/auth/password/reset` | `{token, password}` |
| `POST` | `/api/v1/auth/password/change` | Authenticated; requires the current password |
| `GET` | `/api/v1/auth/policy` | The tenant's policy, for live client-side validation |
| `POST` | `/api/v1/auth/mfa/enrol` · `/confirm` · `/disable` | |
| `POST` | `/api/v1/auth/recovery/regenerate` | |
| `GET/POST/DELETE` | `/api/v1/auth/trusted-devices` | |
| `GET` | `/api/v1/auth/oauth/google` → `/callback` | |
| `POST` | `/api/v1/auth/refresh` · `/logout` · `/logout-all` | |

Every public endpoint is rate-limited (M8), returns 202/200 uniformly where enumeration is possible,
and pads its response time to a fixed floor.

---

## 12. Server Actions

```
features/auth/actions.ts
  signIn · signInWithOtp · requestOtp · verifyMfa · verifyRecoveryCode
  signInWithGoogle · handleOAuthCallback
  requestPasswordReset · resetPassword · changePassword
  enrolMfa · confirmMfa · disableMfa · regenerateRecoveryCodes
  trustDevice · revokeTrustedDevice
  signOut · signOutEverywhere
features/settings/security/actions.ts
  saveAuthPolicy · resetUserMfa · forcePasswordChange
```

**The tenant-resolution fix.** `signIn()` currently calls `school_by_code()` first and fails closed
for everyone, including operators. The corrected order is:

1. Resolve the tenant from host, or from an explicitly supplied code, or **not at all**.
2. Authenticate the credential.
3. Load the profile.
4. If `profile.role = 'super_admin'` → the platform plane; **no tenant is required**.
5. Otherwise the profile's `school_id` must match the resolved tenant, and if no tenant was
   resolved, use the profile's own.

This removes the lockout described in §1 and simultaneously deletes the "type your school code" step
for every subdomain user.

---

## 13. Validation Rules

| Input | Rule |
|---|---|
| identifier | 1–255; classified as email / phone / username by shape, not by a user-selected radio |
| password (set) | tenant policy: length, classes, not breached, not in last N, not containing username or school name, min age since last change |
| OTP | exactly 6 digits; ≤ 3 attempts; ≤ 5 minutes; single-use; constant-time comparison |
| reset token | 32 bytes CSPRNG, base64url; ≤ 30 minutes; single-use; consumed in the same transaction as the password write |
| TOTP | 6 digits, ±1 window (30 s) tolerance, replay-protected by storing the last accepted counter |
| recovery code | 10 groups of 5 chars, ambiguity-free alphabet, single-use |
| device_id | ≤ 64 chars; absent is allowed (storage-blocked browsers must still sign in) |
| `remember_device_days` | 1–90 |
| `idle_timeout_minutes` | 5–1440; `absolute_lifetime_hours` 1–720 |

---

## 14. Permission Matrix

| Resource | Owner | Admin | IT Admin | Security officer | User (self) |
|---|---|---|---|---|---|
| `security.auth_policy` | ✓ | ✓ | ▲ | ✓ | — |
| `security.reset_mfa` | ✓ | ▲ | ✓ | ✓ | ✓ own |
| `security.force_password_change` | ✓ | ✓ | ✓ | ✓ | — |
| `security.trusted_devices` (others) | ✓ | ▲ | ✓ | ✓ | ✓ own |
| `security.auth_attempts` (view) | ✓ | ✓ | ✓ | ✓ | ✓ own only |
| `profile.security` (self) | — | — | — | — | ✓ |

---

## 15. Notifications

| Event | Recipients | Channel | Opt-out |
|---|---|---|---|
| `auth.password_changed` | user | email + in-app | **no** |
| `auth.password_reset_requested` | user | email | no |
| `auth.mfa_enrolled` / `.disabled` / `.reset_by_admin` | user (+ admins on reset) | email | no |
| `auth.recovery_codes_regenerated` | user | email | no |
| `auth.new_device_signin` | user | email + push | yes (policy may force) |
| `auth.new_location_signin` | user, security | email | yes |
| `auth.account_locked` | user, admins, security | email + in-app | no |
| `auth.oauth_linked` / `.unlinked` | user | email | no |
| `auth.policy_changed` | admins, security | in-app | no |
| `auth.impossible_travel` | user, security | email + in-app | no |

Every one of these is a "was this you?" message with a one-click *No, secure my account* that
revokes all sessions, forces a password change and alerts security.

---

## 16. Automation Rules

| Rule | Trigger | Action |
|---|---|---|
| Lockout | on failed attempt | Count within window; at threshold lock with backoff, revoke sessions, notify |
| Auto-unlock | every 5 min | `locked_until` passed → unlock, clear counter, event |
| Password expiry | daily | Age > policy → `must_change_password`; warn T-7, T-1 |
| MFA grace expiry | daily | Required-but-unenrolled past grace → block sign-in with an enrolment-only path |
| Trusted-device expiry | daily | Past `trusted_until` → revoke |
| Token sweep | every 15 min | Expired OTP, reset and challenge rows purged (keeping counts for analytics) |
| Breach re-check | monthly | Re-test stored password *hashes* against new breach corpora is impossible by design — instead force rotation for accounts whose password age exceeds policy |
| Impossible travel | on sign-in | Two sign-ins from locations implying > 900 km/h → alert, optionally step-up |
| Credential stuffing | continuous | > N distinct identifiers failing from one IP in 10 min → IP throttle + security alert (M8) |
| Dormant MFA | quarterly | Users with recovery codes never regenerated and < 3 remaining → prompt |

---

## 17. Reports

Login report (success/failure by user, method, time) · Failed-attempt analysis by IP, identifier and
user agent · Lockout report with causes · MFA adoption by role · Password age distribution ·
Password policy violations at last check · OAuth linkage · Trusted-device inventory · New-device and
new-location sign-ins · Sign-ins outside business hours · Never-signed-in accounts (M2) · Auth policy
change history.

---

## 18. Dashboard Widgets

`logins_today` (sparkline) · `failed_logins_today` (KPI; red past threshold) · `lockouts_active`
(list) · `mfa_adoption` (gauge by role) · `password_expiring_7d` (KPI) · `new_device_signins`
(feed) · `signin_methods` (donut) · `suspicious_signins` (alert card) · `auth_policy_summary`
(card showing the tenant's current posture at a glance).

---

## 19. Audit Logs

`iam.auth_attempts` records every attempt including ones for identifiers that do not exist.
`iam.account_events` (M2) records the security-relevant outcomes: `login_succeeded`,
`login_failed`, `locked`, `unlocked`, `password_changed`, `mfa_enrolled`, `mfa_reset`,
`device_trusted`, `device_revoked`, `oauth_linked`.

**Never logged, under any circumstance:** passwords, OTP codes, reset tokens, TOTP secrets, recovery
codes, or session tokens — not in `audit_logs`, not in `changes`, not in application logs, not in
error messages. A CI guard greps for these field names in log calls.

---

## 20. Activity Timeline

Per user, a security timeline: sign-ins with device/IP/location/method, failures with reason,
lockouts, password and MFA changes, device trust events, OAuth links. This is the timeline a user is
shown on their own Security page — self-service anomaly detection is the cheapest security control
there is, provided the timeline is legible.

---

## 21. Edge Cases

1. **Super admin with no tenant** — §12's reordering; operators never resolve a tenant.
2. **All schools suspended** — operator sign-in unaffected. This is the specific lockout being fixed.
3. **User in the wrong tenant's subdomain** — "This account belongs to a different school", with a link to the right host.
4. **Email used by two people in different tenants** — allowed; the tenant disambiguates. Within one tenant, unique.
5. **Password reset for an unknown address** — 202 with the same body and timing as a known one.
6. **Reset link used twice** — second use fails identically to an invalid token.
7. **Reset while locked** — permitted; success unlocks (M2 §21.6).
8. **OTP requested repeatedly** — resend throttled with a visible timer; the existing challenge is reused, not multiplied.
9. **OTP delivered late, after expiry** — clear message and a one-tap resend, not "invalid code".
10. **TOTP clock drift** — ±1 window accepted; persistent drift on a device is detected and the user is told to resync.
11. **Lost authenticator, recovery codes also lost** — admin reset with reason; both parties notified; the reset is a security event.
12. **Google account whose email is not verified** — refused. An unverified email is not an identity.
13. **Google email matching no account** — refused with "no account for this address"; JIT provisioning is a §24 item, deliberately off by default.
14. **Google email matching a suspended account** — refused with the suspension message.
15. **Trusted device on a shared family phone** — remember-device is per user *and* per device; a second user on the same handset gets their own prompt.
16. **Storage-blocked browser** — no device id; sign-in works, remember-device does not, and the UI says so rather than silently failing.
17. **MFA required but user has none, past grace** — sign-in reaches an enrolment-only screen; nothing else is routable.
18. **Concurrent sign-ins beyond the limit** — the oldest session is terminated and the user told which device was signed out.
19. **Clock skew between client and server** — every expiry is evaluated server-side against the database clock.
20. **Password containing the school name** — refused with a specific message, because a generic "too weak" invites five more attempts.
21. **User signs in during a password-expiry sweep** — the forced-change interstitial appears; no partial session is created.
22. **Rate-limited legitimate user behind a shared NAT** (a school's single public IP) — per-IP limits are far higher than per-account limits, and a tenant may allow-list its own egress IPs (M8) to avoid throttling a whole staffroom.

---

## 22. Error Handling

| Condition | HTTP | Message |
|---|---|---|
| Bad credentials | 401 | "Incorrect username or password." — identical for unknown user |
| Unknown school code | 404 | "That school code was not recognised." |
| Locked | 423 | "Locked after 5 failed attempts. Try again at 14:47, or reset your password." |
| Suspended | 403 | "This account has been suspended." + reason |
| MFA required | 200 | `{mfa_required: true, challenge_id}` — not an error |
| Bad OTP | 401 | "That code is not correct. 2 attempts remaining." |
| Expired OTP | 410 | "That code has expired." + Resend |
| Policy violation on set | 422 | Every unmet rule, live, before submit |
| Reused password | 422 | "You cannot reuse your last 5 passwords." |
| Breached password | 422 | "This password has appeared in a data breach. Choose another." |
| Rate limited | 429 | `Retry-After`; generic body |
| OAuth denied | 302 | Back to `/login` with a readable banner |

Public endpoints pad to a fixed minimum response time and return byte-identical bodies across
"unknown user" and "wrong password".

---

## 23. Acceptance Criteria

- [ ] A super admin can sign in with **no tenant resolvable and every school suspended** — the §1 lockout is gone, proven by a test that suspends all schools first.
- [ ] Subdomain sign-in never asks for a school code.
- [ ] Email, username and phone all resolve to the correct account within a tenant.
- [ ] Unknown-user and wrong-password responses are byte-identical and within 30 ms of each other over 1,000 samples.
- [ ] Password policy is enforced at set-time by the **database function**, not only the form.
- [ ] Password history prevents reuse of the last N; min-age prevents cycling.
- [ ] Breach check uses k-anonymity — a test asserts the full password never leaves the server.
- [ ] Lockout triggers at the threshold, backs off exponentially, and auto-unlocks.
- [ ] Per-IP throttling triggers independently of per-account lockout.
- [ ] OTP is single-use, ≤ 3 attempts, ≤ 5 minutes; a concurrency test of 20 parallel verifies accepts exactly one.
- [ ] Reset tokens are single-use and consumed in the same transaction as the password write.
- [ ] TOTP replay of the same code within a window is rejected.
- [ ] Recovery codes are single-use; regeneration invalidates all previous.
- [ ] Trusted-device skip works and is invalidated by password change, MFA reset and suspension.
- [ ] MFA enforcement by role with a grace period; past grace, only enrolment is reachable.
- [ ] No secret appears in any log, audit row or error message — CI guard passes.
- [ ] All secret-bearing tables are unreadable by `anon` and by ordinary `authenticated` users.
- [ ] Sign-in p95 < 500 ms including policy and lockout checks.

---

## 24. Future Enhancements

Passkeys/WebAuthn as a primary factor (the natural end state — no password at all) · SAML 2.0 and
OIDC per tenant with JIT provisioning and attribute mapping · risk-based step-up scored on device,
location, hour and action sensitivity · continuous session evaluation · social recovery via a
verified guardian for student accounts · hardware token (FIDO2) enforcement for owners ·
CAPTCHA-free bot detection via behavioural signals · per-tenant custom sign-in domains and full
white-label auth pages.

---

## 25. Next.js Folder Structure

```
src/
├── app/(auth)/
│   ├── login/page.tsx  login-form.tsx  method-tabs.tsx  school-banner.tsx
│   ├── login/verify/page.tsx           second factor
│   ├── login/recovery/page.tsx
│   ├── forgot-password/page.tsx
│   ├── forgot-username/page.tsx
│   ├── reset-password/page.tsx  policy-checklist.tsx
│   └── callback/route.ts               OAuth
├── app/force-password-change/page.tsx
├── app/(dashboard)/settings/profile/security/
│   ├── page.tsx  mfa-enrolment.tsx  recovery-codes.tsx  trusted-devices.tsx
├── app/(dashboard)/settings/security/authentication/page.tsx   tenant policy
├── app/operator/login/page.tsx         platform plane
├── features/auth/
│   ├── actions.ts        'use server' — functions only
│   ├── schema.ts         Zod (already split correctly today)
│   ├── queries.ts        policy, factors, devices
│   ├── policy.ts         password rules, shared by client and server
│   ├── otp.ts  totp.ts  recovery.ts  oauth.ts  lockout.ts
│   └── tenant-resolution.ts            host → subdomain → domain → code
└── lib/auth/session.ts  middleware.ts
```

---

## 26. Supabase RLS Policies

Every table in this module is **secret-bearing** and therefore not directly readable by anyone:

```sql
revoke all on iam.otp_challenges, iam.password_history, iam.recovery_codes,
              iam.mfa_factors, iam.password_reset_tokens, iam.trusted_devices
       from anon, authenticated;

-- Access is through security-definer functions only.
create function iam.verify_otp(p_challenge uuid, p_code text, p_device text)
returns jsonb language plpgsql security definer set search_path = '' as $$ … $$;
```

Readable slices are exposed as *views* limited to the caller:

```sql
create view iam.my_trusted_devices as
  select id, label, platform, trusted_until, last_used_at
  from iam.trusted_devices
  where profile_id = (select auth.uid()) and revoked_at is null;
```

`iam.auth_policies` is readable by any authenticated tenant user (the client needs it for live
validation — and it contains no secret) and writable only with `security.auth_policy`.
`iam.auth_attempts` is readable only with `security.auth_attempts`, except a per-user view of their
own attempts for the self-service security timeline.

---

## 27. Performance Optimizations

Lockout checks read a **counter on `profiles`**, not an aggregate over `auth_attempts` — the count
is maintained on write, so the hot path is one row read · `auth_attempts` is partitioned monthly and
never queried on the sign-in path, only by analytics · OTP and reset lookups are single indexed
hash lookups · the tenant policy is cached per request via `cache()` and per client via an ETag ·
breach checking uses the k-anonymity range API with a 5-character prefix, cached for 24 hours, and
is skipped entirely when the tenant disables it · password hashing is delegated to Supabase Auth
(bcrypt/scrypt at platform-tuned cost) rather than re-implemented · session refresh happens in
middleware in one round trip · sign-in target p95 < 500 ms; token refresh < 120 ms.

---

## 28. Mobile App API Requirements

`POST /auth/login` returns `{access_token, refresh_token, expires_in, mfa_required?, challenge_id?}`.
Refresh tokens **rotate** on every use and are bound to `device_id`; presenting a used refresh token
is treated as theft — the whole family is revoked and the user notified. Access tokens are short
(15 min) so revocation is fast without per-request database lookups.

Biometric unlock is **local only**: the OS keychain releases a stored refresh token after Face/Touch
ID. The server never receives a biometric assertion and never treats "biometric" as a factor it has
verified — that distinction matters, because the phone's biometric is not evidence to us.

Deep links: `eduorbiq://reset?token=`, `eduorbiq://invite?token=`, both with web fallbacks. OTP
autofill via `autocomplete="one-time-code"` and Android SMS Retriever, which requires the message
body to carry the app hash — the template must not be "improved" without updating it. Push tokens
register against `user_devices` at sign-in and are revoked at sign-out, on suspension, and on
password change.
