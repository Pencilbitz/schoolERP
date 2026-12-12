# M8 — Security

> **Supersedes** `docs/architecture/15-security.md` §15.4–15.9 for the identity surface.
> M6 verifies credentials, M7 ends sessions; this module decides **who may attempt at all**, detects
> abuse, and gives a security officer somewhere to stand during an incident.

---

## 1. Business Objective

Make the ERP defensible: stop automated attacks before they reach the credential check, detect the
ones that get through, give an operator the controls to contain them, and keep a record that
survives the incident.

**What exists today:** `login_history` records every attempt with IP and user agent, `audit_logs`
records mutations with old and new values, and RLS keeps tenants apart. That is genuine and useful.

**What does not exist:** anything that *acts* on that data. There is no rate limit, no lockout, no
IP allow/deny, no captcha, no brute-force protection, no anomaly detection, no security alerting,
and no rollback of an audited change. The system watches attacks and records them faithfully while
doing nothing about them. Migration F13 in the foundation plan covered rate limiting; it has not
been built.

**Value:** the difference between a system that can describe its breach afterwards and one that
prevents it.

---

## 2. Functional Requirements

**FR-1 Rate limiting.** Token-bucket limits per identity, per IP, per tenant and per endpoint class,
enforced in the database so a horizontally-scaled app cannot bypass it by adding instances.

**FR-2 Brute-force protection.** Progressive delay → captcha → account lockout → IP block, escalating
by observed behaviour rather than a single threshold.

**FR-3 Credential-stuffing detection.** Many distinct identifiers failing from one IP or ASN in a
short window is a different attack from one identifier failing many times, and gets a different
response: throttle the source, do not lock the victims.

**FR-4 IP allow and deny lists.** Per tenant, CIDR-based, with modes: *deny listed*, *allow listed
only* (lockdown), and *allow listed bypass rate limits* (a school's own egress IP so a staffroom is
never throttled as one client). Per-role overrides so an administrator can be restricted to campus
networks while a teacher is not.

**FR-5 Blocked users and devices.** Explicit, reason-bearing, expiring blocks distinct from
lockout (automatic) and suspension (administrative, M2).

**FR-6 Captcha.** Triggered by risk, not applied blanket: after the first failure on a public
endpoint, on any request from a flagged IP, and on high-volume invitation acceptance.

**FR-7 Suspicious-login detection.** New device · new location · impossible travel · unusual hour ·
Tor/VPN/hosting ASN · many accounts from one device. Scored, not booleans, with per-tenant
thresholds for notify / step-up / block.

**FR-8 Security alerts.** A queue of detections with severity, status, assignee and resolution — a
place where an alert goes to be *handled*, not merely emitted.

**FR-9 Audit integrity.** Append-only enforcement, hash chaining so tampering is detectable, and
retention that survives the actor who wants it gone.

**FR-10 Rollback.** For a defined set of entity types, replay an audited change backwards with a
preview, a permission check and its own audit entry.

**FR-11 Secret protection.** `school_integrations.secrets` is plaintext today, protected only by
RLS. Encrypt at rest via Supabase Vault, with rotation and access logging.

**FR-12 Security posture dashboard.** One screen answering "how exposed are we right now?" — MFA
adoption, password age, privileged accounts, open alerts, failed revocations, policy drift.

---

## 3. User Stories

| # | As a… | I want… | So that… | Acceptance |
|---|---|---|---|---|
| US-1 | Security officer | automated login attempts blocked | brute force fails cheaply | Rate limit at the database; 429 before the credential check |
| US-2 | Security officer | stuffing throttled at the source | victims are not all locked out | Per-IP detection; source throttled, accounts untouched |
| US-3 | Admin | to restrict admin sign-in to school IPs | stolen admin credentials are useless off-site | Role-scoped allow list; refusal names the policy |
| US-4 | Admin | to block a device | a compromised tablet stops working | Device block with reason and expiry |
| US-5 | Security officer | to see alerts in one queue | nothing is missed in a mailbox | Alert queue with severity, assignee, status |
| US-6 | Security officer | to be told of impossible travel | account sharing and theft surface | Detection with both locations and the implied speed |
| US-7 | Auditor | to know the audit log is intact | the record is evidence | Hash chain verified; any break reported |
| US-8 | Admin | to undo a mistaken bulk change | a wrong import is not permanent | Rollback preview then replay, itself audited |
| US-9 | Admin | SMTP credentials encrypted | a database dump is not a credential leak | Vault-encrypted; access logged |
| US-10 | Principal | one screen showing our posture | I can answer the board | Posture dashboard with a trend |
| US-11 | User | not to face a captcha every time | security is not friction | Captcha only on risk signals |
| US-12 | Security officer | to lock the tenant down during an incident | I can contain it | Allow-list-only mode + break-glass session termination (M7) |

---

## 4. UI/UX Wireframe Description

**Security posture** (`/settings/security`)

```
┌───────────────────────────────────────────────────────────────────────────┐
│ Security                                        Posture: 72/100  ▲ +6     │
│ ┌──────────┬──────────┬──────────┬──────────┬──────────┐                  │
│ │ MFA      │ Password │Privileged│  Open    │ Failed   │                  │
│ │ 47/318   │ 12 over  │    6     │ alerts   │revocations│                 │
│ │  15% ⚠   │  age  ⚠  │ accounts │   3 ⚠    │    0 ✓   │                  │
│ └──────────┴──────────┴──────────┴──────────┴──────────┘                  │
│                                                                           │
│ Open alerts                                          [View all]           │
│ ⛔ Critical  Credential stuffing — 214 failures, 61 identifiers, 1 IP      │
│              103.21.x.x (AS12345, hosting) · 12 min ago   [Block] [Assign]│
│ ⚠  High      Impossible travel — Asha Menon                               │
│              Pune 09:14 → Frankfurt 09:51 (≈ 6,000 km/h)  [Review]        │
│ ⚠  Medium    5 accounts past password expiry            [View]            │
│                                                                           │
│ Quick actions                                                             │
│ [Lockdown: allow-listed IPs only]  [Terminate all sessions]  [Force MFA]  │
└───────────────────────────────────────────────────────────────────────────┘
```

The three quick actions are the containment controls, together, where someone under pressure can
find them. Each requires a typed confirmation and a reason.

**Sub-screens:** IP rules (CIDR table with mode, scope, expiry and a live "this would block your
current IP" warning) · Blocked users and devices · Alert queue (filterable, assignable, with a
resolution note) · Login attempts (the raw feed, filterable by identifier, IP, ASN, outcome) ·
Rate-limit configuration (per endpoint class, with current consumption shown) · Audit integrity
(chain status, last verification, any breaks) · Rollback history.

**The "would block you" warning** on IP rules is small and load-bearing: locking yourself out of the
security screen is the classic self-inflicted incident.

---

## 5. Navigation Flow

```
/settings/security
 ├── (index)                posture dashboard
 ├── /alerts                queue → /alerts/[id]
 ├── /ip-rules              allow/deny CIDRs
 ├── /blocked               users and devices
 ├── /attempts              login attempt feed
 ├── /rate-limits           configuration
 ├── /sessions              (M7)
 ├── /authentication        (M6 policy)
 ├── /audit                 integrity + search (M15)
 └── /rollback              rollback history
```

---

## 6. Screen List

| # | Screen | Route | Resource |
|---|---|---|---|
| S-1 | Posture dashboard | `/settings/security` | `security.dashboard` |
| S-2 | Alert queue | `…/alerts` | `security.alerts` |
| S-3 | Alert detail | `…/alerts/[id]` | `security.alerts` |
| S-4 | IP rules | `…/ip-rules` | `security.ip_rules` |
| S-5 | Blocked users/devices | `…/blocked` | `security.blocks` |
| S-6 | Login attempts | `…/attempts` | `security.attempts` |
| S-7 | Rate limits | `…/rate-limits` | `security.rate_limits` |
| S-8 | Audit integrity | `…/audit` | `security.audit` |
| S-9 | Rollback | `…/rollback` | `security.rollback` |
| S-10 | Lockdown dialog | modal | `security.lockdown` |

---

## 7. Database Tables

```sql
create table iam.rate_limit_buckets (
  key          text primary key,          -- 'login:ip:103.21.1.1' | 'otp:user:<uuid>'
  tokens       numeric not null,
  last_refill  timestamptz not null default now(),
  blocked_until timestamptz
);

create table iam.rate_limit_rules (
  school_id uuid, endpoint_class text not null,  -- login|otp|reset|invite|api|export|search
  scope text not null,                           -- ip|user|tenant|global
  capacity integer not null, refill_per_minute numeric not null,
  block_minutes integer not null default 0,
  is_active boolean not null default true,
  primary key (school_id, endpoint_class, scope)
);

create table iam.ip_rules (
  id, school_id, cidr cidr not null,
  mode text not null,                    -- allow|deny|bypass
  applies_to text not null default 'all',-- all|role|user
  role_id uuid, profile_id uuid,
  label text, reason text,
  valid_from, valid_to timestamptz,
  created_by, created_at
);

create table iam.tenant_security_settings (
  school_id uuid primary key,
  lockdown_mode boolean not null default false,      -- allow-listed IPs only
  captcha_provider text, captcha_threshold smallint not null default 1,
  block_tor boolean not null default false,
  block_hosting_asn boolean not null default false,
  impossible_travel_kmh integer not null default 900,
  unusual_hour_start time, unusual_hour_end time,
  alert_email text[], alert_webhook text,
  updated_at, updated_by
);

create table iam.blocks (
  id, school_id, subject_kind text not null,   -- user|device|ip|asn
  subject_ref text not null, reason text not null,
  blocked_by uuid, blocked_at, expires_at, released_at, released_by
);

create table iam.security_alerts (
  id, school_id, kind text not null,           -- brute_force|stuffing|impossible_travel|
                                               -- new_location|privilege_escalation|
                                               -- audit_chain_break|revocation_failure|
                                               -- secret_accessed|mass_export
  severity text not null,                      -- critical|high|medium|low
  title text not null, detail jsonb not null,
  profile_id uuid, ip inet, asn text,
  status text not null default 'open',         -- open|acknowledged|investigating|resolved|
                                               -- false_positive
  assigned_to uuid, resolution text, resolved_by uuid, resolved_at,
  first_seen_at, last_seen_at, occurrences integer not null default 1,
  fingerprint text not null                    -- dedupe key
);

create table iam.risk_signals (
  id, profile_id, session_id, signal text not null, score smallint not null,
  detail jsonb, created_at
);

create table iam.rollbacks (
  id, school_id, audit_log_id uuid not null, entity_type text, entity_id uuid,
  preview jsonb, applied boolean not null default false,
  performed_by, performed_at, reason text
);

-- Audit integrity (M15 owns the log itself; this owns proving it)
alter table public.audit_logs
  add column if not exists prev_hash text,
  add column if not exists row_hash  text;
create table iam.audit_chain_checks (
  id, school_id, checked_through_id uuid, ok boolean, break_at_id uuid, checked_at
);
```

---

## 8. Relationships

```
schools 1───* iam.ip_rules · blocks · security_alerts · rate_limit_rules
             · tenant_security_settings (1:1)
profiles 1───* iam.risk_signals · security_alerts (subject) · blocks (subject)
iam.security_alerts *───1 profiles (assigned_to, resolved_by)
iam.rollbacks *───1 audit_logs
iam.auth_attempts (M6) ──feeds──→ detectors ──→ iam.security_alerts
iam.sessions (M7)      ──feeds──→ risk scoring
```

---

## 9. Indexes

| Index | Columns | Rationale |
|---|---|---|
| `rate_limit_buckets_pk` | `primary key (key)` | The hot path — one upsert per request |
| `rate_limit_blocked_idx` | `(blocked_until) where blocked_until is not null` | Sweep |
| `ip_rules_school_idx` | `(school_id, mode) where valid_to is null or valid_to > now()` | Evaluated on every sign-in |
| `ip_rules_cidr_gist` | `gist (cidr inet_ops)` | Containment test for an incoming IP |
| `blocks_active_idx` | `(school_id, subject_kind, subject_ref) where released_at is null and (expires_at is null or expires_at > now())` | Block check |
| `alerts_open_idx` | `(school_id, severity, first_seen_at desc) where status in ('open','investigating')` | Queue |
| `alerts_fingerprint_uq` | `unique (school_id, fingerprint) where status <> 'resolved'` | Deduplication — one alert, N occurrences |
| `risk_signals_idx` | `(profile_id, created_at desc)` | Scoring window |
| `audit_logs_chain_idx` | `(school_id, id)` | Chain verification order |

**Alert deduplication is the difference between a usable queue and an ignored one.** A stuffing
attack produces thousands of failures; it must produce *one* alert with an occurrence counter.

---

## 10. Constraints

- `rate_limit_rules.capacity >= 1`; `refill_per_minute > 0`.
- `ip_rules`: `mode in ('allow','deny','bypass')`; a rule with `applies_to='role'` requires `role_id`.
- A trigger refuses an `allow`-mode rule set that would exclude the creator's current IP unless
  `force = true` is passed — the self-lockout guard.
- `lockdown_mode = true` requires at least one active `allow` rule.
- `blocks.reason` minimum 10 characters; `expires_at > blocked_at` when present.
- `security_alerts.severity in ('critical','high','medium','low')`; resolution required when status
  becomes `resolved` or `false_positive`.
- `audit_logs` is **append-only**: `before update or delete` triggers raise, and no role holds
  `UPDATE`/`DELETE` on it. Rollback writes a *new* compensating row; it never edits history.
- `row_hash = sha256(prev_hash || row_payload)`, set by trigger; `prev_hash` references the previous
  row for that tenant.
- `iam.rate_limit_buckets` is written only by `iam.consume_rate_limit()`.

---

## 11. API Design

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/api/v1/security/posture` | Dashboard payload |
| `GET/POST/PATCH` | `/api/v1/security/alerts` | Queue, create (internal), update status |
| `POST` | `/api/v1/security/alerts/{id}/assign` · `/resolve` | |
| `GET/POST/DELETE` | `/api/v1/security/ip-rules` | CIDR rules |
| `POST` | `/api/v1/security/ip-rules/test` | "Would this block me?" |
| `GET/POST/DELETE` | `/api/v1/security/blocks` | Users, devices, IPs, ASNs |
| `GET/PUT` | `/api/v1/security/rate-limits` | Rules and current consumption |
| `PUT` | `/api/v1/security/settings` | Tenant security settings |
| `POST` | `/api/v1/security/lockdown` | `{enabled, reason}` |
| `GET` | `/api/v1/security/attempts` | Attempt feed |
| `GET` | `/api/v1/security/audit/verify` | Chain verification |
| `POST` | `/api/v1/security/rollback/preview` · `/apply` | |

Every response includes `X-RateLimit-Limit`, `-Remaining` and `-Reset`, so integrators can behave
instead of retrying blind.

---

## 12. Server Actions

```
features/security/actions.ts
  saveIpRule · deleteIpRule · testIpRule
  blockSubject · releaseBlock
  acknowledgeAlert · assignAlert · resolveAlert
  saveRateLimitRules · saveSecuritySettings
  setLockdown(input)              security.lockdown  + reason + typed confirm
  verifyAuditChain
  previewRollback · applyRollback
```

And the one function everything calls, in SQL:

```sql
create function iam.consume_rate_limit(p_key text, p_class text, p_scope text)
returns table (allowed boolean, remaining numeric, reset_at timestamptz)
language plpgsql security definer set search_path = '' as $$ … $$;
```

Token-bucket refill computed from elapsed time on read, so there is no background job and no clock
drift between instances. It lives in the database precisely so adding app servers does not multiply
the effective limit.

---

## 13. Validation Rules

| Input | Rule |
|---|---|
| `cidr` | valid IPv4/IPv6 CIDR; `/0` refused; ranges wider than `/16` require a reason |
| IP rule set | must not exclude the author's current IP unless `force` |
| lockdown | requires ≥ 1 active allow rule, a reason, and a second-factor re-prompt |
| `block.reason` | ≥ 10 chars |
| `expires_at` | future; ≤ 365 days |
| rate limit | capacity 1–10,000; refill 0.01–1,000/min |
| `impossible_travel_kmh` | 300–2,000 |
| alert resolution | ≥ 10 chars when resolving or marking false positive |
| rollback | target audit row must be within the retention window, of a rollback-able entity type, and the actor must hold edit on that entity |

---

## 14. Permission Matrix

| Resource | Owner | Admin | IT Admin | Security officer | Auditor |
|---|---|---|---|---|---|
| `security.dashboard` | ✓ | ✓ | ✓ | ✓ | ✓ view |
| `security.alerts` | ✓ | ✓ | ✓ | ✓ | ✓ view |
| `security.ip_rules` | ✓ | ▲ | ✓ | ✓ | ✓ view |
| `security.blocks` | ✓ | ▲ | ✓ | ✓ | ✓ view |
| `security.rate_limits` | ✓ | — | ▲ | ✓ | ✓ view |
| `security.attempts` | ✓ | ✓ | ✓ | ✓ | ✓ |
| `security.lockdown` | ✓ | — | — | ✓ | — |
| `security.audit` | ✓ | ✓ | ▲ | ✓ | ✓ |
| `security.rollback` | ✓ | ▲ | — | — | — |
| `security.secrets` | ✓ | — | ▲ | ✓ | — |

Auditors read everything and change nothing — that separation is the point of the role.

---

## 15. Notifications

| Event | Recipients | Channel |
|---|---|---|
| `security.alert_critical` | security officers, admins, alert email, webhook | email + in-app + push |
| `security.alert_high` | security officers | email + in-app |
| `security.brute_force` | target user, security | email + in-app |
| `security.stuffing_detected` | security | email + in-app |
| `security.impossible_travel` | user, security | email + push |
| `security.ip_blocked` / `.user_blocked` | security, admins | in-app |
| `security.lockdown_enabled` / `.disabled` | every admin, security | email + in-app |
| `security.audit_chain_break` | owner, security, platform | email + in-app — **the loudest alert in the system** |
| `security.rollback_applied` | admins, security | in-app |
| `security.secret_accessed` | security | in-app (digest) |
| `security.posture_declined` | admins | weekly digest |

---

## 16. Automation Rules

| Rule | Trigger | Action |
|---|---|---|
| Rate limit | every public request | `consume_rate_limit()`; 429 with `Retry-After` when empty |
| Progressive defence | on failed sign-in | 1–2: normal · 3: +1 s delay · 4: captcha · 5: lockout (M6) · 10 within 10 min from one IP: IP throttle |
| Stuffing detection | streaming over `auth_attempts` | > 20 distinct identifiers failing from one IP in 10 min → block IP 1 h, one alert, victims untouched |
| Impossible travel | on session open | Distance ÷ elapsed > threshold → alert + optional step-up |
| New location / device | on session open | Risk signal + user notification (M7) |
| Tor / hosting ASN | on session open | Per policy: notify, step-up, or block |
| Mass export | on export | > N records or > M exports/hour → alert, and above a hard cap, refuse |
| Privilege escalation blocked | on attempt | Alert (M4) |
| Revocation failure | queue age > 5 min | Critical alert (M7) |
| Audit chain verification | hourly, incremental | Verify new rows; on break → critical alert, and the chain-break row is itself immutable |
| Block expiry | every 5 min | Release expired blocks, notify |
| Alert auto-close | daily | `low` alerts untouched for 30 days → auto-resolved as stale, recorded as such |
| Posture recompute | daily | Score + trend for the dashboard |

---

## 17. Reports

Security posture over time · Failed logins by IP, ASN, identifier and hour · Lockout report ·
Blocked subjects with reasons and durations · Alert summary by kind, severity and resolution time ·
Mean time to acknowledge and to resolve · IP rule inventory and hit counts · Rate-limit rejections
by endpoint class · Suspicious sign-ins · Privileged-account activity · Sensitive-data access
(who read PII, when, how much) · Mass-export report · Audit integrity verification history ·
Rollback history · Secret access log.

---

## 18. Dashboard Widgets

`posture_score` (gauge + 30-day trend) · `open_alerts_by_severity` (stacked bar) ·
`failed_logins_24h` (sparkline with threshold line) · `blocked_ips_active` (KPI) ·
`mfa_adoption` (gauge) · `privileged_accounts` (KPI + list) · `rate_limit_rejections` (bar by
endpoint) · `mean_time_to_resolve` (KPI) · `audit_chain_status` (badge — green or a very loud red) ·
`failed_revocations` (KPI, must be zero) · `sensitive_access_today` (feed) ·
`lockdown_status` (banner when active).

---

## 19. Audit Logs

Everything in this module is audited, and the audit of the security module is itself the thing most
worth protecting — hence FR-9.

Events: `ip_rule.created/deleted`, `block.created/released`, `alert.acknowledged/assigned/resolved`,
`rate_limit.changed`, `settings.changed`, `lockdown.enabled/disabled`, `rollback.applied`,
`audit.chain_verified`, `audit.chain_break_detected`, `secret.accessed`, `secret.rotated`.

**Append-only, hash-chained, no `UPDATE`, no `DELETE`, no exceptions** — including for the owner.
Retention is 7 years for security events, and deletion is only possible by a platform-side process
that itself writes a record to the vendor's audit log (super-admin M10).

---

## 20. Activity Timeline

Per alert: detection → acknowledgement → assignment → investigation notes → resolution, with actor
and elapsed time at each step. Per subject (user, IP, device): every signal, block, attempt and
session in one chronological view — the view an investigator actually needs, assembled across
`auth_attempts`, `risk_signals`, `sessions`, `blocks` and `security_alerts`.

---

## 21. Edge Cases

1. **A school's whole staff behind one NAT IP** — per-IP limits are an order of magnitude above per-account limits, and the tenant can add its egress range as `bypass`. Without this, one school looks exactly like a stuffing attack.
2. **Admin locks themselves out with an allow rule** — refused unless `force`, with the current IP shown.
3. **Lockdown enabled with a wrong allow list** — the platform owner can disable lockdown from the console plane; a tenant cannot brick itself permanently.
4. **Rate limiting the security screen itself** — security endpoints are exempt from tenant-configurable limits (they keep a fixed high limit), so an incident response is never throttled by the incident.
5. **Clock drift across instances** — buckets refill from `now()` in the database; no app clock participates.
6. **Legitimate impossible travel** (VPN, corporate proxy) — the user's "yes, it was me" resolves the alert and adds a suppression for that ASN for 30 days.
7. **Shared device across many students** — "many accounts per device" is expected in a school computer lab; the detector's threshold is per *device class*, and lab devices can be labelled to exempt them.
8. **Captcha provider outage** — fail **open** for captcha specifically, while tightening rate limits, because failing closed would deny every sign-in. This is the one deliberate fail-open in the phase and it is documented as such.
9. **Alert storm** — deduplication by fingerprint, occurrence counting, and a per-tenant alert budget; beyond it, a single "alert rate exceeded" meta-alert.
10. **Audit chain break** — could be corruption or tampering. The system does not guess: it raises critical, names the row, stops incremental verification at the break, and preserves everything.
11. **Rollback of a change that later changes were built on** — preview detects dependent subsequent changes and refuses, listing them.
12. **Rollback of a permission change** — permitted but flagged as high-risk, and it re-runs the escalation guard as though granting fresh.
13. **Blocked user with an active session** — blocking terminates sessions (M7); the two are not independent.
14. **IPv6 privacy addressing** — rotating IPv6 addresses make per-IP tracking weak; detection falls back to ASN and device id for v6.
15. **Secret rotation while an integration is mid-send** — old secret honoured for a 5-minute overlap, then invalidated.
16. **Tenant disables all detection** — permitted, but the posture score drops and the platform owner sees it in the vendor console. Tenants may accept risk; they may not do so invisibly.
17. **Mass export just below the alert threshold, repeated** — the detector is windowed on volume *per hour*, not per request, precisely to catch this.
18. **A super admin acting inside a tenant** — every action is attributed to both identities (M2 §19) and appears in the tenant's own security timeline. Vendor access is visible to the customer.

---

## 22. Error Handling

| Condition | HTTP | Message |
|---|---|---|
| Rate limited | 429 | `Retry-After`; generic body on public endpoints |
| IP denied | 403 | "Access from your network is not permitted." No rule detail — that is reconnaissance |
| Lockdown active, IP not allowed | 403 | Same |
| Blocked user | 403 | "This account is blocked." + reason if the tenant chooses to disclose it |
| Captcha required | 428 | `{captcha_required: true, site_key}` |
| Captcha failed | 400 | "Verification failed. Please try again." |
| Self-lockout attempt | 422 | "This rule would block your current address 49.36.x.x. Confirm to proceed." |
| Rollback blocked | 409 | Lists dependent later changes |
| Chain break on verify | 200 | Reported as data, not an error — with the breaking row id |

Public-facing security errors deliberately reveal nothing about *which* rule fired. Internal
screens show everything.

---

## 23. Acceptance Criteria

- [ ] Rate limiting is enforced **in the database**; adding app instances does not raise the effective limit, proven by a two-instance test.
- [ ] A brute-force run of 100 attempts is throttled, then captcha'd, then locked, in that order.
- [ ] Credential stuffing from one IP across 60 identifiers blocks the IP and locks **no** victim accounts.
- [ ] An allow-only lockdown cannot be saved if it excludes the author's IP without explicit force.
- [ ] Security endpoints remain reachable while the tenant is rate-limited.
- [ ] Alerts deduplicate by fingerprint; a 10,000-failure attack produces one alert with a counter.
- [ ] `audit_logs` cannot be updated or deleted by any role, including owner, verified by direct SQL.
- [ ] The hash chain detects a single tampered row, an inserted row and a deleted row — three separate tests.
- [ ] Rollback previews correctly, refuses when later dependent changes exist, and writes its own audit row.
- [ ] `school_integrations.secrets` is Vault-encrypted; a raw table read returns ciphertext.
- [ ] Every secret read is logged.
- [ ] Blocking a user terminates their sessions.
- [ ] Impossible-travel detection fires above the threshold and not below it.
- [ ] `consume_rate_limit()` adds < 3 ms p95 to a request.
- [ ] The posture score is reproducible and its inputs are documented.

---

## 24. Future Enhancements

SIEM export (Splunk, Sentinel, Datadog) via a signed webhook · UEBA baselines per user rather than
per-tenant thresholds · automated incident-response playbooks · honeytoken accounts that alert on any
use · DLP on exports · encrypted-at-rest PII columns with per-tenant keys · penetration-test harness
in CI · bug-bounty intake · ISO 27001 / SOC 2 control mapping generated from these tables ·
device attestation for managed school hardware.

---

## 25. Next.js Folder Structure

```
src/
├── app/(dashboard)/settings/security/
│   ├── page.tsx  posture-dashboard.tsx
│   ├── alerts/page.tsx  alerts-table.tsx  [id]/page.tsx
│   ├── ip-rules/page.tsx  ip-rules-table.tsx  ip-rule-form.tsx
│   ├── blocked/page.tsx
│   ├── attempts/page.tsx  attempts-table.tsx
│   ├── rate-limits/page.tsx
│   ├── audit/page.tsx        integrity + search (M15)
│   └── rollback/page.tsx
├── features/security/
│   ├── queries.ts  actions.ts  schema.ts  types.ts
│   ├── rate-limit.ts     client of consume_rate_limit()
│   ├── detectors/        brute-force, stuffing, travel, mass-export
│   ├── posture.ts        score computation (documented inputs)
│   ├── rollback.ts       preview + apply
│   └── secrets.ts        Vault wrapper
├── middleware.ts          IP rules + rate limit + lockdown, before anything else
└── supabase/functions/security-sweeper/    detectors, expiry, chain verification
```

---

## 26. Supabase RLS Policies

```sql
-- Buckets: nobody reads them directly; the function is the only door.
revoke all on iam.rate_limit_buckets from anon, authenticated;

create policy ip_rules_rw on iam.ip_rules
for all to authenticated
using (school_id = (select public.current_school_id()) and (select iam.can('security.ip_rules')))
with check (school_id = (select public.current_school_id()));

create policy alerts_select on iam.security_alerts
for select to authenticated
using (school_id = (select public.current_school_id()) and (select iam.can('security.alerts')));

-- Alerts are created by detectors (service role / definer), never by users.
create policy alerts_update on iam.security_alerts
for update to authenticated
using (school_id = (select public.current_school_id()) and (select iam.can('security.alerts')))
with check (status in ('acknowledged','investigating','resolved','false_positive'));

-- audit_logs: append-only, enforced at the engine, not by policy alone.
revoke update, delete on public.audit_logs from authenticated, anon;
create trigger audit_logs_immutable before update or delete on public.audit_logs
  for each row execute function public.raise_immutable();
```

The IP and rate-limit gates run in **middleware, before authentication**, because a request that
should be blocked must never reach the credential check — that is the entire point of FR-1.

---

## 27. Performance Optimizations

Token buckets are one primary-key upsert with refill computed arithmetically — no background job,
no scan · IP rules cached per tenant in memory for 60 s with a version check, so the common case
costs nothing and a new block still applies within a minute · GiST index for CIDR containment ·
detectors run in a scheduled Edge Function over `auth_attempts` **partitions**, never over the whole
table · alerts deduplicated on write via the fingerprint unique index, so a storm is one upsert per
event, not one insert · `auth_attempts` and `sessions` partitioned monthly · audit chain verified
incrementally from the last checkpoint, not from row one · the posture score is computed daily and
cached, never on page load · geolocation from a local database file.

---

## 28. Mobile App API Requirements

Rate-limit headers on every response so the app backs off instead of hammering. `428` triggers the
captcha flow in a web view; `403` with a security code renders the right message rather than a
generic failure.

The app registers its device id and platform at sign-in so device-level blocks work, and honours a
silent push that forces immediate re-authentication when the account is blocked or the tenant enters
lockdown. On any of `session_revoked`, `user_blocked` or `lockdown`, the app **purges local caches**
before showing the sign-in screen — containment that leaves PII on the device is not containment.

Certificate pinning against the API domain, with a documented rotation procedure, so a school's
network appliance cannot transparently intercept ERP traffic. Jailbreak/root detection is reported
as a risk signal, never used to hard-block — it is unreliable, and blocking on it strands
legitimate users with modified devices.
