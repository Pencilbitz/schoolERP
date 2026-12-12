# M14 — Notifications

> **Scope.** The identity events that must reach a human, and the guarantees around them. The
> *delivery engine* — outbox, workers, provider adapters, templates, preferences — is specified in
> `docs/architecture/09-notification-engine.md` and is foundation gap **F5**, unbuilt. This module
> defines the IAM event catalogue, the security-notice policy, and the routing rules; it does not
> re-specify the transport.
>
> **The blocker:** `notifications` (in-app) exists and works. **There is no outbound email, SMS or
> push delivery anywhere in this product.** Every "email the user" in M1–M13 depends on F5.

---

## 1. Business Objective

Ensure that when something happens to a person's identity, access or account, the right people learn
about it — reliably, once, through a channel they will actually see, and without the notification
path ever being able to block the security action that triggered it.

Identity notifications are not engagement messaging. "Your password was changed" is a **control**:
it is how account takeover is detected by the only person who can recognise it. That distinction
drives every design decision below, in particular §15's rule that security notices are not
opt-out-able.

**Value:** users detect compromise themselves, administrators are not surprised, and no security
action is ever delayed by an SMTP timeout.

---

## 2. Functional Requirements

**FR-1 Event catalogue.** Every IAM event is registered with a code, category, default channels,
default recipients, severity, and whether it is opt-out-able.

**FR-2 Emit, never call** (ADR-I11). Producers write an event to the outbox inside the same
transaction as the action. Delivery is a subscriber. An email provider outage must never fail a
password change.

**FR-3 Channels.** In-app · email · SMS · push · webhook. Per-event defaults, per-tenant policy,
per-user preference, with security notices exempt from suppression.

**FR-4 Recipient resolution.** Static (the subject), role-based (all admins), relationship-based
(reporting manager, unit head, HR of the subject's unit), and escalation lists. Resolved at emit
time and stored, so a later reorganisation does not misroute a queued message.

**FR-5 Templates.** Per-event, per-channel, per-locale, versioned, with a safe variable set and a
preview. Tenant-overridable within vendor-defined guardrails — a tenant may rebrand a lockout notice
but not remove the unlock instructions.

**FR-6 Deduplication and digest.** Identical notifications collapse; high-frequency low-severity
events aggregate into a digest. A permission change affecting 60 people sends 60 personal notices and
**one** summary to administrators, not 61 identical alerts.

**FR-7 Delivery tracking.** Queued → sent → delivered → opened → failed, per recipient per channel,
with retry and a dead-letter queue.

**FR-8 Quiet hours and throttling.** Per tenant and per user, with severity override — a critical
security notice ignores quiet hours by design.

**FR-9 Actionable notifications.** Where a notification implies a decision, it carries the action:
*Was this you? · Approve · Review sessions · Secure my account*. A security notice without a
one-click remedy is a notice most users will not act on.

**FR-10 Audit.** Every notification emitted, suppressed and delivered is recorded — including *why*
it was suppressed, because "the user never got the alert" is a question that gets asked after an
incident.

---

## 3. User Stories

| # | As a… | I want… | So that… | Acceptance |
|---|---|---|---|---|
| US-1 | User | to be emailed when my password changes | I detect takeover | Sent always; not opt-out-able |
| US-2 | User | one click to secure my account | I can respond immediately | "No, secure my account" revokes sessions, forces a change, alerts security |
| US-3 | Admin | to know when an account locks | I can help before a ticket | Notice to user, admins and security |
| US-4 | User | to choose channels for routine notices | I am not spammed | Preferences per category; security exempt |
| US-5 | HOD | approvals as push | I decide from a corridor | Push with approve/reject actions (M10) |
| US-6 | Admin | one summary when a role changes | not 60 identical alerts | Personal notices + one admin summary |
| US-7 | Security officer | critical alerts to bypass quiet hours | incidents do not wait | Severity override |
| US-8 | IT admin | to see delivery failures | a bounced address is fixed | Delivery log with per-recipient status |
| US-9 | Admin | tenant-branded templates | messages look like us | Override within guardrails; preview before save |
| US-10 | Auditor | proof a notice was sent | compliance is evidenced | Delivery record with timestamp and channel |

---

## 4. UI/UX Wireframe Description

**Notification centre** (bell in the app header — exists today, extended)

```
┌──────────────────────────────────────────────────────┐
│ Notifications                    [Mark all read] [⚙] │
│ [All] [Security] [Approvals] [HR] [System]           │
├──────────────────────────────────────────────────────┤
│ 🔴 Your password was changed          2 min ago      │
│    From Chrome on macOS · Pune, IN                   │
│    [Yes, that was me]  [No, secure my account]       │
│ 🟠 Leave approval needed · Ravi Kulkarni   1 h ago    │
│    12–14 Aug (3 days) · due in 22 h                  │
│    [Approve] [Reject] [View]                         │
│ 🔵 Your role changed to Senior Teacher    3 h ago    │
│ ⚪ Police verification expires in 30 days  1 d ago    │
│    [Upload new]                                      │
└──────────────────────────────────────────────────────┘
```

Severity is carried by an icon **and** a label, never colour alone. Actions live on the notification
itself; a notice that requires navigating three screens to act on is a notice that gets dismissed.

**Preferences** (`/settings/profile/notifications`) — a category × channel grid. Security rows render
with a lock icon and a tooltip explaining why they cannot be disabled, rather than being hidden —
hiding them invites the support question "why do I still get these?".

**Templates** (`/settings/notifications/templates`) — event list with channel tabs, a variable
palette, live preview against sample data, locale switcher, and a diff against the vendor default so
a tenant can see exactly what they have changed.

**Delivery log** (`/settings/notifications/delivery`) — per notification: recipients, channels,
status, provider response, retries, with filters for failed and suppressed. Suppressed rows show the
reason (preference, quiet hours, deduplicated, invalid address).

---

## 5. Navigation Flow

```
(header bell) → notification centre → item action or deep link
/settings/profile/notifications        my preferences
/settings/notifications
 ├── /templates                        per event × channel × locale
 ├── /events                           the catalogue and its defaults
 ├── /delivery                         delivery log
 ├── /policy                           tenant channel policy, quiet hours
 └── /webhooks                         outbound webhooks
```

---

## 6. Screen List

| # | Screen | Route | Resource |
|---|---|---|---|
| S-1 | Notification centre | header drawer | self |
| S-2 | Notification detail | inline | self |
| S-3 | My preferences | `/settings/profile/notifications` | self |
| S-4 | Event catalogue | `/settings/notifications/events` | `notifications.events` |
| S-5 | Template editor | `…/templates` | `notifications.templates` |
| S-6 | Template preview | modal | `notifications.templates` |
| S-7 | Delivery log | `…/delivery` | `notifications.delivery` |
| S-8 | Channel policy | `…/policy` | `notifications.policy` |
| S-9 | Webhooks | `…/webhooks` | `notifications.webhooks` |

---

## 7. Database Tables

Delivery infrastructure (`message_outbox`, `message_deliveries`, `message_templates`,
`notification_preferences`) is specified in `09-notification-engine.md` / F5. This module adds:

```sql
create table iam.notification_events (          -- the catalogue, vendor-seeded
  code text primary key,                        -- 'auth.password_changed'
  category text not null,                       -- security|access|approval|hr|system
  severity text not null,                       -- critical|high|normal|low
  label text not null, description text,
  default_channels text[] not null,
  recipient_rules jsonb not null,               -- [{kind:'subject'},{kind:'role',role:'security'}]
  is_mandatory boolean not null default false,  -- cannot be switched off
  ignores_quiet_hours boolean not null default false,
  dedupe_window_seconds integer,
  digest_key text,                              -- non-null → aggregate into a digest
  variables text[] not null,                    -- allowed template variables
  is_active boolean not null default true
);

create table iam.notification_policy (
  school_id uuid primary key,
  enabled_channels text[] not null default '{in_app,email}',
  quiet_hours_start time, quiet_hours_end time, quiet_hours_timezone text,
  digest_time time, digest_days smallint[],
  from_name text, from_email text, reply_to text,
  sms_sender_id text, throttle_per_user_per_hour smallint,
  updated_at, updated_by
);

create table iam.notification_suppressions (    -- FR-10: why something was NOT sent
  id, school_id, event_code text, profile_id uuid, channel text,
  reason text not null,                         -- preference|quiet_hours|deduplicated|
                                                -- throttled|invalid_address|bounced|unsubscribed
  outbox_id uuid, created_at
);

create table iam.notification_recipients_resolved (  -- FR-4, frozen at emit
  id, outbox_id uuid not null, profile_id uuid not null,
  resolved_via text not null,                   -- subject|role|manager|unit_head|escalation|static
  channels text[] not null
);
```

---

## 8. Relationships

```
iam.notification_events ──drives──→ message_outbox (F5) ──→ message_deliveries
message_outbox 1───* iam.notification_recipients_resolved ───1 profiles
message_outbox 1───* iam.notification_suppressions
iam.notification_policy 1───1 schools
notification_preferences *───1 profiles + event category
message_templates *───1 iam.notification_events (per channel, per locale, per tenant)
```

---

## 9. Indexes

| Index | Columns | Rationale |
|---|---|---|
| `notif_events_category_idx` | `(category, severity) where is_active` | Preference grid |
| `outbox_pending_idx` | `(status, scheduled_for) where status = 'pending'` | Worker drain (F5) |
| `deliveries_recipient_idx` | `(profile_id, created_at desc)` | Per-user delivery history |
| `deliveries_failed_idx` | `(school_id, status) where status = 'failed'` | Failure dashboard |
| `suppressions_idx` | `(school_id, event_code, created_at desc)` | "Why didn't they get it?" |
| `notifications_unread_idx` | `(user_id) where read_at is null` | The bell badge — one indexed count |
| `resolved_outbox_idx` | `(outbox_id)` | Recipient expansion |

---

## 10. Constraints

- `is_mandatory = true` implies the event cannot be suppressed by preference; the preference API rejects an attempt rather than silently ignoring it.
- `severity='critical'` implies `ignores_quiet_hours = true`.
- `dedupe_window_seconds` and `digest_key` are mutually exclusive — an event either collapses duplicates or aggregates, not both.
- Template variables must be a subset of the event's declared `variables`; a template referencing an
  undeclared variable is rejected at save, not at send.
- Tenant template overrides must retain every variable the vendor default marks `required` — this is
  what stops a rebranded lockout email losing its unlock link.
- `notification_suppressions` is append-only.
- `quiet_hours_end` may precede `quiet_hours_start` (an overnight window); the check accounts for it.

---

## 11. API Design

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/api/v1/notifications` | My feed; `?category=&unread=` |
| `POST` | `/api/v1/notifications/{id}/read` · `/read-all` | |
| `POST` | `/api/v1/notifications/{id}/action` | `{action}` — the inline verdict |
| `GET/PUT` | `/api/v1/me/notification-preferences` | Mandatory rows rejected on write |
| `GET` | `/api/v1/notifications/events` | Catalogue |
| `GET/PUT` | `/api/v1/notifications/templates/{code}/{channel}/{locale}` | |
| `POST` | `/api/v1/notifications/templates/preview` | Render with sample data |
| `GET` | `/api/v1/notifications/delivery` | Log with filters |
| `POST` | `/api/v1/notifications/delivery/{id}/retry` | |
| `GET/PUT` | `/api/v1/notifications/policy` | Tenant policy |
| `GET/POST/DELETE` | `/api/v1/notifications/webhooks` | Outbound webhooks |
| `POST` | `/api/v1/notifications/test` | Send a test to yourself |

---

## 12. Server Actions

```
features/notifications/actions.ts
  markRead · markAllRead · actOnNotification
  saveMyPreferences            // rejects mandatory categories
  saveTemplate · previewTemplate · resetTemplateToDefault
  savePolicy · retryDelivery · testNotification
  createWebhook · rotateWebhookSecret · deleteWebhook

lib/notifications/emit.ts
  emit(eventCode, { subject, context, actor })   // called inside the producer's transaction
```

`emit()` is the only entry point. It resolves recipients, applies dedupe and digest keys, writes
outbox rows, and returns — all inside the caller's transaction, all without touching a provider. A
producer that cannot emit has already failed for other reasons; a provider that is down affects
nothing but the queue depth.

---

## 13. Validation Rules

| Input | Rule |
|---|---|
| preferences | mandatory categories rejected with an explanatory error |
| template body | variables ⊆ event's declared set; required variables present; length limits per channel (SMS 160/unicode 70 per segment, with the segment count shown live) |
| `from_email` | must be on a domain verified for the tenant |
| `sms_sender_id` | 6 alphanumeric characters (Indian DLT), and the tenant's DLT template id required for transactional SMS |
| quiet hours | valid times; overnight windows allowed |
| throttle | 1–100 per user per hour; security events exempt |
| webhook URL | https only; not a private IP range; secret ≥ 32 bytes |
| test send | rate-limited to 5/hour per user |

The DLT rule is not incidental: in India, transactional SMS without a registered sender id and
template id is silently dropped by carriers, and a system that does not model it will believe it is
sending.

---

## 14. Permission Matrix

| Resource | Owner | Admin | IT Admin | HR Manager | Security officer | Self |
|---|---|---|---|---|---|---|
| notification centre | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `notifications.events` (view) | ✓ | ✓ | ✓ | ✓ | ✓ | — |
| `notifications.templates` | ✓ | ✓ | ▲ | ▲ HR events | — | — |
| `notifications.policy` | ✓ | ✓ | ✓ | — | ▲ security events | — |
| `notifications.delivery` | ✓ | ✓ | ✓ | ▲ own events | ✓ | ✓ own |
| `notifications.webhooks` | ✓ | ▲ | ✓ | — | ▲ | — |
| preferences (self) | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |

---

## 15. The IAM event catalogue

The consolidated list every earlier module emits. **Mandatory** events cannot be switched off by any
preference, tenant policy or quiet-hours window.

| Code | Category | Severity | Mandatory | Recipients |
|---|---|---|---|---|
| `auth.password_changed` | security | high | ✓ | subject |
| `auth.password_reset_requested` | security | high | ✓ | subject |
| `auth.account_locked` | security | high | ✓ | subject, admins, security |
| `auth.account_unlocked` | security | normal | ✓ | subject |
| `auth.mfa_enrolled` / `.disabled` / `.reset_by_admin` | security | high | ✓ | subject (+admins on reset) |
| `auth.new_device_signin` | security | normal | — | subject |
| `auth.new_location_signin` | security | high | — | subject, security |
| `auth.impossible_travel` | security | critical | ✓ | subject, security |
| `session.revoked_by_admin` | security | high | ✓ | subject |
| `session.tenant_terminated` | security | critical | ✓ | everyone |
| `session.revocation_failed` | system | critical | ✓ | IT, security, platform |
| `user.invited` / `.activated` | access | normal | ✓ | invitee, inviter |
| `user.suspended` / `.archived` | access | high | ✓ | subject, admins |
| `user.role_changed` | access | high | ✓ | subject, admins |
| `user.impersonation_started` | security | critical | ✓ | subject, tenant admins |
| `permission.granted` / `.revoked` | access | high | ✓ | subject, security |
| `permission.escalation_blocked` | security | critical | ✓ | security, admins |
| `permission.sod_conflict` | security | high | ✓ | security, admins |
| `role.grants_changed` | access | high | ✓ | admins, security, **all holders** |
| `employee.status_changed` / `.suspended` | hr | high | ✓ | subject, manager, HR |
| `employee.probation_ending` | hr | normal | — | manager, HR |
| `document.expiring` / `.expired` | hr | normal / high | — / ✓ | subject, manager, HR, compliance |
| `document.scan_infected` | security | high | ✓ | uploader, IT, security |
| `approval.*` (submitted, reminder, escalated, decided) | approval | normal | — | per M10 |
| `approval.auto_approved` / `.auto_rejected` | approval | high | ✓ | requester, approvers, HR |
| `org.scope_bindings_invalidated` | access | high | ✓ | security, admins |
| `device.tamper` | security | critical | ✓ | IT, security |
| `device.offline` | system | normal | — | IT, HR |
| `credential.revoked` | security | high | ✓ | subject, HR, security |
| `consent.withdrawn` | hr | high | ✓ | DPO, HR |
| `security.alert_critical` | security | critical | ✓ | security, admins, webhook |
| `security.audit_chain_break` | security | critical | ✓ | owner, security, platform |

**53 events, 38 mandatory.** The mandatory list is a policy decision recorded here so that a future
preferences screen cannot quietly erode it.

---

## 16. Automation Rules

| Rule | Trigger | Action |
|---|---|---|
| Emit | producer transaction | Resolve recipients, write outbox rows, commit with the action |
| Dedupe | on emit | Identical `(event, subject, recipient)` within the window → suppress with reason |
| Digest | on emit | Events with a `digest_key` accumulate; flushed at the tenant's digest time |
| Quiet hours | on send | Deferred unless `ignores_quiet_hours`; deferral is recorded |
| Throttle | on send | Beyond the per-user hourly cap, non-security events defer |
| Retry | on failure | Exponential backoff, 5 attempts, then dead-letter with an alert |
| Bounce handling | on provider webhook | Hard bounce → mark the address invalid, notify admins, keep in-app delivery working |
| Preference enforcement | on send | Non-mandatory categories honoured; mandatory always sent |
| Escalation | on unread critical | Critical security notice unread after 30 min → escalate to the next contact |
| Digest flush | per schedule | One message per user per digest window |
| Cleanup | monthly | In-app notifications older than 180 days archived; delivery logs kept 24 months |

---

## 17. Reports

Notification volume by event, category and channel · Delivery success and failure by channel and
provider · Bounce and complaint rates · Suppression report by reason — **the report that answers
"why didn't they get it?"** · Read rates by category · Time-to-read for critical security notices ·
Users with all channels disabled (a risk indicator) · Users with invalid contact addresses ·
Template override inventory and drift from vendor defaults · SMS credit consumption against quota ·
Webhook delivery health.

---

## 18. Dashboard Widgets

`unread_critical` (KPI, red) · `delivery_failures_24h` (KPI) · `notifications_sent_7d` (stacked bar
by channel) · `bounce_rate` (gauge) · `users_with_invalid_email` (list) ·
`suppressed_by_reason` (donut) · `sms_credits_remaining` (meter) ·
`unread_security_notices` (list — a security notice nobody has read is itself a signal) ·
`webhook_failures` (alert card).

---

## 19. Audit Logs

Configuration changes — templates, policy, webhooks, event catalogue — are audited via `withAudit()`.
Delivery itself is not audited into `audit_logs`; `message_deliveries` and
`iam.notification_suppressions` are the record, both append-only.

**Notification content is not logged.** A password-reset email's body contains a token; an approval
notice contains an employee's leave reason. The log stores the event code, recipient, channel,
status and template version — never the rendered body.

---

## 20. Activity Timeline

Per user: notifications received, read, acted on, and suppressed with the reason. Per event
occurrence: emitted → recipients resolved → queued → sent → delivered → opened → acted, per
recipient per channel. That chain is what turns "we notified them" from an assertion into evidence.

---

## 21. Edge Cases

1. **Provider outage during a password change** — the change succeeds; the notice queues. Verified by a test that stubs the provider as down (ADR-I11's whole point).
2. **User with no email and no phone** — in-app only; flagged in the invalid-contact report; mandatory notices still land in-app.
3. **User who has disabled every channel** — mandatory categories are re-enabled by policy and the user is told; a silent user is an undetectable compromise.
4. **Role change affecting 60 people** — 60 personal notices, one admin summary (FR-6).
5. **Quiet hours and a critical alert** — sent immediately; the deferral log records the override.
6. **Quiet hours crossing midnight** — handled by §10's check.
7. **Digest with a single item** — sent as a normal notification, not a one-item digest.
8. **Hard bounce on a mandatory security notice** — address marked invalid, admins alerted, in-app delivery continues; the account is flagged as unreachable, which is a security condition worth surfacing.
9. **SMS without DLT registration** — refused at send with a configuration error rather than dispatched into a carrier black hole.
10. **Template referencing a variable removed by a vendor update** — save-time validation catches it; an existing template that becomes invalid falls back to the vendor default and alerts.
11. **Tenant edits a lockout template and removes the unlock link** — refused; required variables are enforced (§10).
12. **Notification for a user archived between emit and send** — suppressed with reason `recipient_archived`, recorded.
13. **Duplicate emit from a retried producer transaction** — dedupe window collapses it.
14. **Push token expired** — delivery fails, token removed, email fallback used for mandatory notices.
15. **Webhook endpoint returning 500 for a day** — backoff, dead-letter, disable after 100 consecutive failures, alert the tenant.
16. **Notification action clicked twice** — actions are idempotent; the second reports the existing outcome.
17. **"No, secure my account" clicked by someone with a stolen session** — the action requires re-authentication before it takes effect, so it cannot be used to lock a victim out.
18. **A tenant disabling the email channel entirely** — permitted, but mandatory security notices then have only in-app delivery, and the tenant is warned explicitly at save time.

---

## 22. Error Handling

| Condition | HTTP | Message |
|---|---|---|
| Disable a mandatory category | 422 | "Security notifications cannot be switched off." + why |
| Template variable undeclared | 422 | Names the variable and lists the allowed set |
| Required variable missing | 422 | "The unlock link is required in this template." |
| Unverified from-domain | 422 | "Verify eduorbiq.school before sending from it." |
| Missing DLT template id | 422 | "Indian carriers require a registered template id for transactional SMS." |
| Webhook to a private IP | 422 | "Webhook URLs must be publicly reachable HTTPS endpoints." |
| Test rate limited | 429 | `Retry-After` |
| Retry of a non-failed delivery | 409 | "This message was delivered at 14:02." |

---

## 23. Acceptance Criteria

- [ ] **F5 delivery engine exists** — this module is blocked on it, and the plan sequences it accordingly.
- [ ] A password change succeeds with the email provider stubbed as unavailable; the notice queues and later delivers.
- [ ] Emission happens inside the producer's transaction; a rolled-back action emits nothing (test both directions).
- [ ] Mandatory events are delivered regardless of preference, tenant policy and quiet hours — verified for all 38.
- [ ] Attempting to disable a mandatory category returns an error rather than silently succeeding.
- [ ] Recipients are resolved and frozen at emit; a reorganisation between emit and send does not misroute.
- [ ] A 60-person role change produces 60 personal notices and exactly one admin summary.
- [ ] Deduplication collapses identical notifications within the window.
- [ ] Every suppression records a reason; the suppression report accounts for every non-delivery.
- [ ] Notification bodies never appear in `audit_logs` or application logs.
- [ ] Failed deliveries retry with backoff and dead-letter with an alert.
- [ ] "No, secure my account" requires re-authentication before acting.
- [ ] The bell badge is one indexed count; the notification centre p95 < 200 ms.
- [ ] Template save validates variables against the event catalogue.

---

## 24. Future Enhancements

WhatsApp Business as a channel (the highest-read channel for Indian parents and staff) · in-app
notification inbox with search and pinning · per-event escalation ladders · notification analytics
with A/B tested wording for security notices · localisation beyond English and Hindi · rich push
with inline actions on both platforms · Slack and Teams for administrator alerts · user-defined
rules ("only notify me about approvals over 3 days") · read receipts on critical notices with a
follow-up workflow.

---

## 25. Next.js Folder Structure

```
src/
├── components/layout/notification-bell.tsx      exists; extended with actions
├── app/(dashboard)/settings/profile/notifications/page.tsx  preference-grid.tsx
├── app/(dashboard)/settings/notifications/
│   ├── events/page.tsx           catalogue
│   ├── templates/page.tsx        template-editor.tsx  template-preview.tsx
│   ├── delivery/page.tsx         delivery-table.tsx
│   ├── policy/page.tsx
│   └── webhooks/page.tsx
├── features/notifications/
│   ├── queries.ts  actions.ts  schema.ts  types.ts
│   ├── events.ts        the catalogue constant (CI-checked against SQL)
│   ├── emit.ts          the single producer entry point
│   ├── recipients.ts    resolution strategies
│   ├── digest.ts        aggregation
│   └── components/
└── supabase/functions/message-worker/    F5: outbox drain, providers, retries
```

---

## 26. Supabase RLS Policies

```sql
create policy notifications_select on public.notifications
for select to authenticated
using (user_id = (select auth.uid()));

create policy notifications_update on public.notifications
for update to authenticated
using (user_id = (select auth.uid()))
with check (user_id = (select auth.uid()));   -- read_at only, via column grants

create policy deliveries_select on public.message_deliveries
for select to authenticated
using (
  profile_id = (select auth.uid())
  or (school_id = (select public.current_school_id()) and (select iam.can('notifications.delivery')))
);

revoke insert on public.notifications from authenticated;   -- emit() only
```

`message_outbox` is not readable by tenant users at all — it holds rendered bodies, which include
reset tokens. Administrators see `message_deliveries` (status metadata) and never the payload. That
separation is the reason the two tables exist rather than one.

---

## 27. Performance Optimizations

The bell badge is one partial-index count on unread, cached for 30 s and invalidated by realtime ·
`emit()` writes outbox rows and returns; nothing renders or dispatches inline · recipient resolution
for role-based rules reads the compiled permission snapshot rather than expanding roles per emit ·
digest aggregation collapses N rows into one message at flush · the worker drains with
`for update skip locked` across multiple instances · templates are compiled and cached per
(event, channel, locale, version) · in-app notifications partitioned quarterly with a 180-day hot
window · realtime delivery uses one Supabase channel per user, not per notification · bulk emits
(60-person role change) batch-insert in one statement.

---

## 28. Mobile App API Requirements

Push registration reuses `user_devices` (M7); tokens are revoked at sign-out, suspension and password
change. `GET /api/v1/notifications?unread=true&since=` for the badge and feed, with a cursor.

**Push payloads carry no sensitive content** — a lock-screen preview must never show a reset token, a
leave reason, or a student's name. The payload carries the event code, a generic title, and a deep
link; the app fetches the detail after authenticating. This costs one round trip and prevents a
shoulder-surfed notification from being a disclosure.

Notification actions (approve, reject, "was this you?") are delivered as native actionable
categories, carrying a signed short-lived token bound to the notification and the recipient.
Destructive or reason-requiring actions open the app rather than completing from the lock screen.

Silent pushes invalidate the capability manifest on role change (M4 §28) and force re-authentication
on suspension or lockdown (M8 §28). Badge counts sync via silent push so the icon is trustworthy.
