# M7 — Session Management

> **The honest problem first.** `user_devices` exists and `revoke_device()` works — but revoking a
> device revokes *our row*, not the session. Supabase keeps issuing tokens against the refresh token
> the browser still holds. **"Terminate session" does not currently terminate anything.** Everything
> below exists to make that button true.

---

## 1. Business Objective

Let a user see every place they are signed in and end any of them, and let an administrator end
someone else's access *immediately* — with the guarantee that "immediately" means seconds, not
"whenever their token happens to expire".

Session termination is the last line of every security control in this phase. Suspension (M2),
lockout (M6), role revocation (M4) and employee relieving (M1) all end with "and their sessions are
terminated". If that step is a no-op, so are the controls that depend on it.

**Value:** a revocation guarantee with a measurable upper bound.

---

## 2. Functional Requirements

**FR-1 Session registry.** One row per active session with device, browser, OS, IP, approximate
location, sign-in method, factors satisfied, creation time, last activity and expiry.

**FR-2 Real termination.** Ending a session invalidates the refresh token at the auth provider
**and** marks the session revoked locally, so a stolen access token dies within its short lifetime
and cannot be refreshed. Both halves are required; either alone is theatre.

**FR-3 Termination scopes.** This session · one other session · all others · all sessions including
this one · every session for a user (admin) · every session in the tenant (break-glass).

**FR-4 Idle and absolute limits.** Idle timeout with a client warning and an extend action; absolute
lifetime that cannot be extended. Both per tenant (M6 policy).

**FR-5 Concurrency limit.** Optional per-tenant maximum concurrent sessions; exceeding it terminates
the least recently used and tells the user which device was signed out.

**FR-6 Device recognition.** A stable, browser-minted device id links sessions to a named device, so
the list reads "Ravi's MacBook — Chrome 141 — Pune, IN" rather than a token prefix.

**FR-7 Activity tracking.** Last activity per session, updated at a throttled rate — enough to make
idle timeout meaningful, not so much that every request writes.

**FR-8 Permission-change propagation.** A session carries `permission_version`; a mismatch forces a
silent refresh so authority changes take effect without re-login (ADR-I9).

**FR-9 Self-service.** Every user sees and manages their own sessions and trusted devices. This is
the cheapest anomaly detection available.

**FR-10 Administrative view.** Holders of `security.sessions` see sessions across the tenant, can
terminate them with a reason, and can see the currently-impersonating operators (M2 FR-5).

---

## 3. User Stories

| # | As a… | I want… | So that… | Acceptance |
|---|---|---|---|---|
| US-1 | User | to see where I am signed in | I spot an unfamiliar device | List with device, browser, OS, IP, location, last activity |
| US-2 | User | to sign out a device remotely | a lost phone is not a breach | Terminated within 5 s, verified end-to-end |
| US-3 | User | to sign out everywhere | after a suspected exposure | All except current, or all including current |
| US-4 | Admin | to terminate a user's sessions | a departing employee loses access now | Reason required; user notified; audited |
| US-5 | Admin | to set an idle timeout | shared staffroom machines are not left open | Policy applied; warning before expiry |
| US-6 | User | a warning before idle sign-out | I do not lose work | Modal at T-2 min with Extend |
| US-7 | Security officer | to see every active session in the tenant | I can respond to an incident | Tenant-wide list, filterable by IP, device, user |
| US-8 | Security officer | to end every session at once | contain a breach | Break-glass, reason required, everyone notified |
| US-9 | User | to be told when a new device signs in | I detect account theft | Push + email with device and location |
| US-10 | Admin | role changes to take effect immediately | revoked access is really revoked | `permission_version` mismatch forces refresh within 60 s |

---

## 4. UI/UX Wireframe Description

**My sessions** (`/settings/profile/security`)

```
┌───────────────────────────────────────────────────────────────────────────┐
│ Active sessions                              [Sign out everywhere else]   │
├───────────────────────────────────────────────────────────────────────────┤
│ ● This device                                                             │
│   MacBook Pro · Chrome 141 · macOS 15                                     │
│   Pune, Maharashtra, IN · 49.36.x.x · active now                          │
│   Signed in 2 h ago with password + authenticator app                     │
│                                                                           │
│ ○ iPhone 15                                            [Sign out]         │
│   Edu Orbiq app 2.4 · iOS 18                                              │
│   Pune, IN · 49.36.x.x · last active 3 h ago                              │
│   Trusted device · expires in 27 days                                     │
│                                                                           │
│ ⚠ Windows PC · Firefox 133                             [Sign out]         │
│   Mumbai, IN · 103.21.x.x · last active 2 d ago                           │
│   ⚠ New location — was this you?     [Yes, it was me] [No, secure account]│
└───────────────────────────────────────────────────────────────────────────┘
```

The unfamiliar-location row carries its own two-button verdict. A list that shows an anomaly without
offering an action is a list users learn to ignore.

**Admin sessions** (`/settings/security/sessions`) — a table across the tenant: user, device, IP,
location, method, factors, started, last activity, with filters for user, IP, location, method,
stale, and *impersonation active*. Bulk terminate with a mandatory reason. A prominent break-glass
"Terminate all sessions in this tenant" behind a typed confirmation.

**Idle warning** — a modal at T-2 minutes with a live countdown, `Extend` and `Sign out now`, focus
trapped, announced to screen readers. It must not steal focus from an in-progress form field until
the last 30 seconds.

---

## 5. Navigation Flow

```
/settings/profile/security        my sessions, devices, MFA, password  (M6)
/settings/security/sessions       tenant-wide session administration
/settings/users/[id]/sessions     one user's sessions (from M2)
/settings/security/authentication idle/absolute/concurrency policy      (M6)
```

---

## 6. Screen List

| # | Screen | Route | Resource |
|---|---|---|---|
| S-1 | My sessions | `/settings/profile/security` | self |
| S-2 | Session detail popover | inline | self / `security.sessions` |
| S-3 | Tenant sessions | `/settings/security/sessions` | `security.sessions` |
| S-4 | User sessions | `/settings/users/[id]/sessions` | `users.detail.sessions` |
| S-5 | Terminate dialog | modal | varies |
| S-6 | Break-glass dialog | modal | `security.terminate_all` |
| S-7 | Idle warning | global | — |
| S-8 | New-device verdict | inline | self |

---

## 7. Database Tables

```sql
create table iam.sessions (
  id                  uuid primary key default gen_random_uuid(),
  profile_id          uuid not null references public.profiles(id) on delete cascade,
  school_id           uuid not null,
  -- The link that makes revocation real: the provider's session identity.
  auth_session_id     text,                    -- Supabase session id
  refresh_token_hash  text,                    -- hashed; used to match on revoke
  device_id           text,
  device_label        text,
  platform            text,                    -- web|ios|android
  browser             text, browser_version text,
  os                  text, os_version text,
  ip                  inet,
  ip_country, ip_region, ip_city text,
  asn                 text,
  sign_in_method      text,                    -- password|otp_email|otp_sms|google|impersonation
  factors             text[] not null default '{}',   -- ['password','totp']
  is_trusted_device   boolean not null default false,
  permission_version  integer not null default 1,
  created_at          timestamptz not null default now(),
  last_activity_at    timestamptz not null default now(),
  idle_expires_at     timestamptz not null,
  absolute_expires_at timestamptz not null,
  revoked_at          timestamptz,
  revoked_by          uuid references public.profiles(id),
  revoke_reason       text,
  revoke_kind         text                     -- user|admin|policy|idle|absolute|concurrency|
                                               -- password_change|suspension|breakglass
);

create table iam.session_events (
  id, session_id uuid not null, event text not null,   -- created|refreshed|extended|
                                                        -- permission_refreshed|revoked|expired
  detail jsonb, ip inet, created_at
);

-- Terminations that must be pushed to the auth provider, drained by a worker.
create table iam.revocation_queue (
  id, session_id, auth_session_id, profile_id,
  attempts smallint not null default 0, last_error text,
  enqueued_at timestamptz not null default now(), completed_at timestamptz
);
```

`user_devices` (existing) is retained as the **device** registry — a long-lived record of a physical
device — while `iam.sessions` is the **session** registry. One device has many sessions over time.
Today the two concepts are conflated in `user_devices`, which is precisely why revoking a "device"
felt like it should end a session and did not.

---

## 8. Relationships

```
profiles 1───* iam.sessions 1───* iam.session_events
iam.sessions *───1 user_devices        (device_id, nullable — a session may have no device id)
iam.sessions *───1 iam.trusted_devices (M6, for the skip-2FA record)
iam.sessions 1───? iam.impersonations  (a session created by impersonation)
iam.sessions ────→ iam.revocation_queue → Supabase Admin API
```

---

## 9. Indexes

| Index | Columns | Rationale |
|---|---|---|
| `sessions_active_idx` | `(profile_id) where revoked_at is null` | "My sessions", and the hot revocation check |
| `sessions_auth_uq` | `unique (auth_session_id) where auth_session_id is not null` | Provider correlation |
| `sessions_school_active_idx` | `(school_id, last_activity_at desc) where revoked_at is null` | Tenant-wide admin list |
| `sessions_idle_idx` | `(idle_expires_at) where revoked_at is null` | Expiry sweep |
| `sessions_absolute_idx` | `(absolute_expires_at) where revoked_at is null` | Expiry sweep |
| `sessions_ip_idx` | `(school_id, ip) where revoked_at is null` | Incident response: "everything from this IP" |
| `sessions_device_idx` | `(device_id) where revoked_at is null` | Device → sessions |
| `sessions_permver_idx` | `(profile_id, permission_version) where revoked_at is null` | ADR-I9 mismatch detection |
| `revocation_queue_idx` | `(enqueued_at) where completed_at is null` | Worker drain |
| `session_events_idx` | `(session_id, created_at desc)` | Timeline |

`iam.sessions` is partitioned by month on `created_at` with revoked rows retained 90 days — session
history is evidence, but it is also the fastest-growing table here after `auth_attempts`.

---

## 10. Constraints

- `idle_expires_at <= absolute_expires_at`.
- `revoked_at is null or revoke_kind is not null` — a revocation with no cause is unauditable.
- `revoke_reason` required when `revoke_kind = 'admin'` or `'breakglass'`, minimum 10 characters.
- A user may not revoke another user's session through the self-service path; enforced by RLS, not by the action alone.
- `iam.sessions` is written only by `security definer` functions (`iam.open_session()`,
  `iam.touch_session()`, `iam.revoke_session()`); direct writes are blocked by a rule.
- `revocation_queue` rows are retried with backoff and never silently dropped; after 10 failures the
  row is flagged and an alert raised — a revocation that fails quietly is a security incident.

---

## 11. API Design

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/api/v1/me/sessions` | My sessions, current one flagged |
| `DELETE` | `/api/v1/me/sessions/{id}` | End one of mine |
| `POST` | `/api/v1/me/sessions/revoke-others` | All but current |
| `POST` | `/api/v1/me/sessions/revoke-all` | Including current |
| `POST` | `/api/v1/me/sessions/extend` | Reset idle window |
| `GET` | `/api/v1/sessions` | Tenant-wide; `?user=&ip=&stale=&method=` |
| `DELETE` | `/api/v1/sessions/{id}` | Admin terminate `{reason}` |
| `POST` | `/api/v1/users/{id}/sessions/revoke-all` | Every session of one user |
| `POST` | `/api/v1/sessions/revoke-tenant` | Break-glass `{reason}` |
| `GET` | `/api/v1/sessions/{id}/events` | Session timeline |

---

## 12. Server Actions

```
features/access/sessions/actions.ts
  revokeMySession · revokeMyOtherSessions · revokeAllMySessions · extendMySession
  revokeSession(input)            security.sessions      + reason
  revokeUserSessions(input)       security.sessions      + reason
  revokeTenantSessions(input)     security.terminate_all + typed confirmation
  confirmSessionWasMe · reportSessionNotMe
```

**`reportSessionNotMe` is the important one.** It revokes every session, forces a password change,
disables trusted devices, and raises a security alert — one button that does the whole correct
response, because a user who suspects theft will not perform five steps in order.

---

## 13. Validation Rules

| Input | Rule |
|---|---|
| `session_id` | must belong to the caller for self-service paths |
| `reason` | ≥ 10 chars for admin and break-glass terminations |
| break-glass | typed tenant name confirmation, plus a second factor re-prompt |
| `extend` | permitted only while `now() < idle_expires_at` and `now() < absolute_expires_at`; extension never crosses the absolute limit |
| `device_id` | ≤ 64 chars; optional |
| tenant policy | idle 5–1440 min; absolute 1–720 h; concurrency 1–50 or null |

---

## 14. Permission Matrix

| Resource | Owner | Admin | IT Admin | Security officer | Support lead | Self |
|---|---|---|---|---|---|---|
| `security.sessions` (view tenant) | ✓ | ✓ | ✓ | ✓ | ▲ | — |
| `security.sessions.revoke` | ✓ | ✓ | ✓ | ✓ | ▲ | — |
| `security.terminate_all` (break-glass) | ✓ | — | — | ✓ | — | — |
| `users.detail.sessions` | ✓ | ✓ | ✓ | ✓ | ▲ | ✓ own |
| self-service (view/revoke own) | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |

---

## 15. Notifications

| Event | Recipients | Channel | Opt-out |
|---|---|---|---|
| `session.new_device` | user | push + email | policy-controlled |
| `session.new_location` | user, security | push + email | policy-controlled |
| `session.revoked_by_admin` | user | push + email + in-app | no |
| `session.revoked_all_by_user` | user | email | no |
| `session.concurrency_evicted` | user | push | no |
| `session.tenant_terminated` (break-glass) | every user, all admins, security | email + push | no |
| `session.revocation_failed` | IT admin, security, platform | in-app + email | **no** — a failed revocation is an incident |
| `session.impersonation_active` | target user, tenant admins | in-app | no |

---

## 16. Automation Rules

| Rule | Trigger | Action |
|---|---|---|
| Idle expiry | every minute | `idle_expires_at < now()` → revoke (`kind=idle`), enqueue provider revocation |
| Absolute expiry | every minute | Same with `kind=absolute` |
| Concurrency | on session open | Over the limit → revoke least-recently-used, notify |
| Password change | on change | Revoke every session except the one that changed it |
| MFA reset / disable | on change | Revoke all sessions |
| Suspension / lockout / relieving | on status | Revoke all sessions (M1, M2, M6) |
| Role or permission change | on compile | Bump `permission_version`; next request forces a token refresh (not a sign-out) |
| Revocation drain | continuous | Worker takes queue rows `for update skip locked`, calls the provider, retries with backoff |
| Revocation failure | on 10 attempts | Flag, alert, and mark the session `revoked` locally anyway — fail closed on our side |
| Stale device cleanup | weekly | `user_devices` unseen for 180 days → archived |
| Activity throttle | on request | `last_activity_at` written at most once per 60 s per session |

The **activity throttle** is not a micro-optimisation: without it, every request writes a row, and
the sessions table becomes the busiest write target in the system.

---

## 17. Reports

Active sessions by user, device, platform and location · Session duration distribution · Concurrent
session peaks by hour · Terminations by cause · Failed revocations (the reliability report for FR-2)
· Sign-ins by new device and new location · Sessions outside business hours · Sessions by IP with
user counts (shared-IP detection) · Impersonation sessions · Idle-timeout effectiveness (how many
sessions end by timeout vs sign-out).

---

## 18. Dashboard Widgets

`active_sessions_now` (KPI) · `sessions_by_platform` (donut) · `concurrent_peak_today` (KPI) ·
`new_device_signins` (feed) · `unusual_location_sessions` (alert list) · `active_impersonations`
(alert card) · `failed_revocations` (alert card, red — must never be non-zero) ·
`sessions_by_hour` (heatmap).

---

## 19. Audit Logs

`iam.session_events` records the session's own lifecycle. `audit_logs` records **administrative**
actions on sessions: `session.revoked_by_admin`, `sessions.revoked_for_user`,
`sessions.tenant_terminated` — each with actor, target, reason, count and IP.

Break-glass tenant termination writes a single audit row with the affected session count and every
affected user id in `changes`, plus one notification to every one of them. It is the loudest action
in the system and is designed to be.

---

## 20. Activity Timeline

Per session: created (with method and factors) → refreshed → permission refreshed → extended →
revoked (with cause and actor). Per user, session events merge into the M2 security timeline, so
"signed in from a new device in Mumbai, then signed out everywhere 4 minutes later" reads as one
story rather than two unrelated entries.

---

## 21. Edge Cases

1. **Revoking the current session** — the response signs the caller out cleanly and redirects, rather than leaving a dead client polling.
2. **Provider revocation fails** — session marked revoked locally *immediately*; our middleware rejects it on the next request regardless of provider state, so the local mark is the real gate and the provider call is belt-and-braces. Failure is queued, retried and alerted.
3. **Access token still valid after revocation** — bounded by the 15-minute access-token lifetime *and* checked against `iam.sessions.revoked_at` in middleware, so the practical window is one request, not 15 minutes.
4. **User with 40 sessions** (a shared front-desk browser) — list paginates; a "sign out all others" is offered prominently.
5. **No device id** (storage blocked) — session recorded with `device_id = null`, labelled "Unknown device"; still revocable individually.
6. **Two browsers, same device id** — device id is per browser profile by construction; identical ids across browsers are treated as one device and the label says so.
7. **IP changes mid-session** (mobile network) — allowed; a *country* change raises the new-location notice rather than terminating, because terminating on IP change breaks every commuter.
8. **Impossible travel within one session** — flagged and surfaced; termination is a policy option, off by default.
9. **Clock skew** — expiry evaluated server-side only; the client countdown is cosmetic and re-syncs from the server.
10. **Idle warning while a form is dirty** — extension happens automatically on any user interaction; the modal appears only after genuine inactivity, and never discards form state.
11. **Extend past absolute lifetime** — refused; the modal says "you will be signed out at 18:00 regardless" from the outset.
12. **Concurrency limit reached by the same user opening a fourth tab** — tabs share a session; only distinct sessions count.
13. **Break-glass terminating the initiator** — deliberately included; the initiator is signed out too and told so before confirming.
14. **Impersonation session** — appears in *both* the operator's and the target's session lists, marked, and ends automatically at the impersonation cap (2 h, M2).
15. **Session outliving a deleted user** — cascade deletes sessions; the queue still revokes at the provider.
16. **Tenant policy tightened while sessions are live** — existing sessions get the new idle window at their next touch; the absolute limit applies from the change, never retroactively shortening below "now".
17. **Refresh token replay from a different device id** — treated as theft (M6 §28): the whole token family is revoked and the user notified.
18. **Worker outage** — provider revocations queue; local revocation still blocks access. The alert fires on queue age > 5 minutes.

---

## 22. Error Handling

| Condition | HTTP | Message |
|---|---|---|
| Session not found / not yours | 404 | "Not found." — never confirm another user's session id |
| Already revoked | 200 | Idempotent; returns the revoked state |
| Extend after expiry | 410 | "Your session has ended. Please sign in again." |
| Break-glass without confirmation | 422 | Names what must be typed |
| Missing reason | 422 | "Give a reason of at least 10 characters." |
| Provider unreachable | 202 | "Session ended. Confirming with the identity provider." — the local revoke already applies |
| Rate limited | 429 | `Retry-After` |

---

## 23. Acceptance Criteria

- [ ] **Terminating a session actually terminates it**: the target's next request is rejected within 5 seconds, verified end-to-end with a live token — this is the acceptance test for FR-2 and the whole module.
- [ ] Revocation is enforced by the local `revoked_at` check in middleware, so a provider outage cannot leave a revoked session working.
- [ ] Suspension, lockout, password change, MFA reset and relieving each revoke sessions, proven by five separate tests.
- [ ] A permission change propagates to a live session within 60 s **without** signing the user out.
- [ ] `last_activity_at` is written at most once per minute per session (measured under load).
- [ ] Idle and absolute expiry sweeps revoke within one minute of the boundary.
- [ ] Concurrency limit evicts least-recently-used and notifies which device.
- [ ] Failed provider revocations are retried, alerted, and never silently dropped; the dashboard widget reads zero in steady state.
- [ ] A user cannot see or revoke another user's session through any self-service path, verified by direct SQL as that role.
- [ ] Break-glass termination writes one audit row, notifies every affected user, and signs out the initiator.
- [ ] Session list p95 < 250 ms at 5,000 active sessions.
- [ ] `iam.sessions` partitioning and retention verified over a simulated 13-month load.

---

## 24. Future Enhancements

Continuous access evaluation (re-check risk mid-session rather than only at sign-in) · device
fingerprinting beyond a stored id, with a clear privacy notice · session recording for privileged
actions · geofencing per tenant · step-up re-authentication for sensitive actions inside a live
session · shared-device mode with fast user switching for staffroom machines · WebSocket push for
instant revocation instead of next-request detection · anomaly scoring on session behaviour.

---

## 25. Next.js Folder Structure

```
src/
├── app/(dashboard)/settings/profile/security/
│   ├── page.tsx  sessions-list.tsx  session-card.tsx  new-device-verdict.tsx
├── app/(dashboard)/settings/security/sessions/
│   ├── page.tsx  sessions-table.tsx  terminate-dialog.tsx  breakglass-dialog.tsx
├── app/(dashboard)/settings/users/[id]/sessions/page.tsx
├── features/access/sessions/
│   ├── queries.ts  actions.ts  schema.ts  types.ts
│   ├── revocation.ts     queue producer + provider client
│   └── components/
├── components/layout/idle-warning.tsx     client, mounted in the dashboard shell
├── lib/auth/session.ts                    opens/touches sessions
├── lib/device.ts                          device id minting (exists)
└── middleware.ts                          revoked check + permission_version check
```

---

## 26. Supabase RLS Policies

```sql
alter table iam.sessions enable row level security;

create policy sessions_select_self on iam.sessions
for select to authenticated
using (profile_id = (select auth.uid()));

create policy sessions_select_admin on iam.sessions
for select to authenticated
using (
  school_id = (select public.current_school_id())
  and (select iam.can('security.sessions'))
);

-- No insert/update/delete policies at all.
```

Sessions are opened, touched and revoked exclusively through `security definer` functions, because
each does more than write a row: `open_session()` enforces the concurrency limit; `revoke_session()`
enqueues the provider call and writes the event. Allowing a direct `update … set revoked_at` would
produce a revoked row whose token still works — exactly the bug this module exists to fix.

---

## 27. Performance Optimizations

`last_activity_at` throttled to one write per minute per session · middleware performs **one**
indexed lookup on `(profile_id) where revoked_at is null` and compares `permission_version`, both
from the same row, so the revocation check costs one query per request · expiry sweeps use partial
indexes on the two expiry columns and process in batches · the revocation queue is drained with
`for update skip locked` so multiple workers scale linearly · sessions partitioned monthly with
90-day retention on revoked rows · geolocation resolved from a local MaxMind database, never a
per-request third-party call · the tenant-wide admin list is paginated and never loads revoked
history by default.

---

## 28. Mobile App API Requirements

`GET /api/v1/me/sessions` and `DELETE /api/v1/me/sessions/{id}` are identical to web. The app shows
its own session marked "This device".

Mobile sessions get a **longer idle window** (30 days) and a shorter access token, because a phone
in a pocket is not an unattended staffroom browser — the risk model differs and the policy should
say so explicitly rather than applying one number to both. Absolute lifetime still applies.

Revocation reaches the app two ways: the next API call returns 401 with
`{"code":"session_revoked","reason":…}`, and a silent push invalidates immediately when the device
is reachable. On receiving either, the app **purges local caches** — a revoked session must not leave
student PII in an on-device database (M4 §28.4).

Background refresh must not extend an idle window: only genuine user interaction touches
`last_activity_at`, or a phone left charging stays signed in forever, which is the opposite of what
an idle timeout is for.
