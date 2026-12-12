# 09 — Notification Engine

## 9.1 Business requirements

| # | Requirement |
|---|---|
| BR-1 | One API for every channel: in-app, email, SMS, push, WhatsApp. A feature raises an *event*; the engine decides the channels. |
| BR-2 | Templates are editable by the school, versioned, previewable, and support merge fields and multiple languages. |
| BR-3 | Delivery survives restarts. A message accepted for delivery is delivered or visibly failed — never lost. |
| BR-4 | Retry with backoff, and a permanent-failure state that raises an alert. |
| BR-5 | Full delivery log: who, what, which channel, provider id, cost, status, error. |
| BR-6 | Scheduling: send now, send at, recurring, and "send during quiet hours → hold until 08:00". |
| BR-7 | Per-tenant credits (SMS/email) are metered and enforced against the plan. |
| BR-8 | Recipients can opt out of non-critical categories; critical (fee due, exam result, emergency) always sends. |
| BR-9 | Bulk sends of 10,000+ messages must not degrade the app. |
| BR-10 | India DLT compliance for SMS: approved template ids, sender ids, and no free-text where DLT forbids it. |

## 9.2 Current state

✅ In-app notifications end to end: `notifications` table, `notify_users()`, `notify_role()`,
`mark_notifications_read()`, `unread_notification_count()`, `notification-bell.tsx`, plus
`device_tokens` and Firebase config in `lib/env.ts`.

⛔ Everything outbound: no templates, no outbox, no worker, no delivery log, no scheduling, no
provider adapters, no opt-out, no credit enforcement. `communications` (`0008`) stores campaign
records but has no delivery pipeline behind it.

## 9.3 Architecture (ADR-05)

```
feature code
   │  notify({ event, recipients, data, channels? })
   ▼
resolve  ── event → template (tenant override → default) → channel matrix (§05 Notification)
   │     ── recipient preferences, opt-outs, quiet hours, language
   ▼
notifications (in-app, immediate)        message_outbox (one row per recipient × channel)
                                                │  status=queued
                                                ▼
                                   Edge Function `message-worker`  (cron: every minute,
                                   plus a Realtime nudge on insert)
                                                │  claims a batch with SKIP LOCKED
                                                ▼
                                   provider adapter (services/*)
                                                │
                                                ▼
                                   message_deliveries (attempt log, provider id, cost)
                                                │
                                   webhook → delivery status (sent → delivered → read/failed)
```

Why an outbox and not a direct send: a fee receipt must not fail because an SMS gateway is slow,
a 4,000-parent broadcast must not run inside an HTTP request, and a delivery report is only
possible if the intent is persisted before the attempt.

## 9.4 Database tables

```sql
-- Event catalogue: what the product can notify about.
create table if not exists public.notification_events (
  key          text primary key,          -- 'fees.due_reminder'
  label        text not null,
  description  text,
  category     text not null,             -- 'fees' | 'attendance' | 'exam' | 'system'
  is_critical  boolean not null default false,   -- ignores opt-out
  default_channels jsonb not null default '["in_app"]'::jsonb,
  merge_fields jsonb not null default '[]'::jsonb,
  created_at   timestamptz not null default now()
);

-- Templates: platform defaults (school_id null) + tenant overrides.
create table if not exists public.message_templates (
  id          uuid primary key default gen_random_uuid(),
  school_id   uuid references public.schools(id) on delete cascade,   -- null = platform default
  event_key   text references public.notification_events(key) on delete cascade,
  channel     text not null check (channel in ('in_app','email','sms','push','whatsapp')),
  locale      text not null default 'en',
  name        text not null,
  subject     text,                        -- email
  body        text not null,               -- merge-field syntax: {{student.name}}
  html_body   text,                        -- email rich version
  dlt_template_id text,                    -- India SMS compliance
  wa_template_name text,                   -- WhatsApp approved template
  version     integer not null default 1,
  is_active   boolean not null default true,
  created_by  uuid references public.profiles(id) on delete set null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (school_id, event_key, channel, locale, version)
);
create index if not exists idx_message_templates_lookup
  on public.message_templates(event_key, channel, locale) where is_active;

-- The outbox: one row per recipient per channel.
create table if not exists public.message_outbox (
  id            uuid primary key default gen_random_uuid(),
  school_id     uuid not null references public.schools(id) on delete cascade,
  event_key     text,
  campaign_id   uuid,                      -- groups a bulk send
  channel       text not null check (channel in ('email','sms','push','whatsapp')),
  recipient_id  uuid references public.profiles(id) on delete set null,
  to_address    text not null,             -- email | E.164 | device token
  subject       text,
  body          text not null,             -- fully rendered at enqueue time
  payload       jsonb not null default '{}'::jsonb,
  priority      smallint not null default 5 check (priority between 1 and 9),
  scheduled_at  timestamptz not null default now(),
  status        text not null default 'queued'
                  check (status in ('queued','claimed','sent','delivered','read','failed','cancelled','held')),
  attempts      smallint not null default 0,
  max_attempts  smallint not null default 5,
  next_attempt_at timestamptz,
  claimed_at    timestamptz,
  claimed_by    text,
  sent_at       timestamptz,
  last_error    text,
  entity_type   text,
  entity_id     uuid,
  created_at    timestamptz not null default now()
);
-- The worker's claim query lives on this index.
create index if not exists idx_outbox_claim
  on public.message_outbox (scheduled_at, priority)
  where status in ('queued','held');
create index if not exists idx_outbox_school_time
  on public.message_outbox (school_id, created_at desc);
create index if not exists idx_outbox_campaign on public.message_outbox(campaign_id);

-- Attempt-level log (append only).
create table if not exists public.message_deliveries (
  id           uuid primary key default gen_random_uuid(),
  outbox_id    uuid not null references public.message_outbox(id) on delete cascade,
  school_id    uuid not null references public.schools(id) on delete cascade,
  attempt      smallint not null,
  provider     text not null,
  provider_ref text,                        -- gateway message id, for webhook matching
  status       text not null check (status in ('sent','delivered','read','bounced','failed')),
  error_code   text,
  error_message text,
  cost         numeric(10,4),
  units        integer,                     -- SMS segments
  responded_at timestamptz not null default now()
);
create index if not exists idx_deliveries_outbox on public.message_deliveries(outbox_id);
create unique index if not exists idx_deliveries_provider_ref
  on public.message_deliveries(provider, provider_ref) where provider_ref is not null;

-- Recipient preferences and opt-outs.
create table if not exists public.notification_preferences (
  id         uuid primary key default gen_random_uuid(),
  school_id  uuid not null references public.schools(id) on delete cascade,
  user_id    uuid not null references public.profiles(id) on delete cascade,
  category   text not null,
  channel    text not null,
  enabled    boolean not null default true,
  created_at timestamptz not null default now(),
  unique (user_id, category, channel)
);

-- Bulk campaigns (the existing `communications` table is folded into this shape).
create table if not exists public.message_campaigns (
  id           uuid primary key default gen_random_uuid(),
  school_id    uuid not null references public.schools(id) on delete cascade,
  name         text not null,
  event_key    text,
  channels     jsonb not null default '[]'::jsonb,
  audience     jsonb not null default '{}'::jsonb,   -- {"kind":"class","ids":[…]} | {"kind":"filter",…}
  template_id  uuid references public.message_templates(id) on delete set null,
  scheduled_at timestamptz,
  status       text not null default 'draft'
                 check (status in ('draft','scheduled','sending','sent','cancelled','failed')),
  totals       jsonb not null default '{}'::jsonb,   -- {"queued":420,"sent":418,"failed":2}
  created_by   uuid references public.profiles(id) on delete set null,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
```

`device_tokens` ✅ already exists for push and needs only `last_seen_at` + invalid-token pruning.

## 9.5 API design

```ts
// src/lib/notify/index.ts — the only entry point features use.
notify(input: {
  event: NotificationEventKey;
  recipients: Recipient[];        // profileIds | roleIds | audience descriptor
  data: Record<string, unknown>;  // merge-field values
  channels?: Channel[];           // override the event default
  scheduledAt?: Date;
  entity?: { type: string; id: string };
  campaignId?: string;
}): Promise<{ inApp: number; queued: number; skipped: SkipReason[] }>
```

Guarantees: resolves templates and preferences, renders **at enqueue time** (so a later template
edit cannot change an already-queued message), writes in-app rows immediately, writes outbox rows
for the rest, and returns counts. It never throws into the caller's transaction — a notification
failure must not roll back a fee receipt.

Postgres: `notify_users()` ✅, `notify_role()` ✅, `mark_notifications_read()` ✅,
`unread_notification_count()` ✅, plus ➕ `enqueue_message(...)`, `claim_outbox(batch, worker)`
(`for update skip locked`), `complete_outbox(id, status, ref, cost)`.

Server actions: `sendCampaign`, `scheduleCampaign`, `cancelCampaign`, `retryFailed(campaignId)`,
`previewTemplate(templateId, sampleEntityId)`, `saveTemplate`, `testSend(channel, to)`,
`updateMyPreferences`.

Route handlers: `/api/webhooks/sms/:provider`, `/api/webhooks/email/:provider`,
`/api/webhooks/whatsapp` — signature-verified, idempotent on `provider_ref`.

## 9.6 The worker

Edge Function `message-worker`, invoked by cron every minute and nudged by a Realtime insert:

1. `claim_outbox(200, worker_id)` — `status='queued' and scheduled_at <= now()` ordered by
   `priority, scheduled_at`, `for update skip locked` → sets `claimed`.
2. Group by `(school_id, channel)`; load that tenant's integration credentials ✅ (or the
   platform default) once per group.
3. Check credits: `assert_quota('sms', n)` (§02). Insufficient → `held` + admin alert, not failed.
4. Send through the provider adapter, in provider-native batches where supported.
5. Write `message_deliveries`; set outbox `sent`/`failed`; on retryable failure set
   `next_attempt_at = now() + 2^attempts minutes` (1, 2, 4, 8, 16), capped at `max_attempts`.
6. `record_usage('sms', units)` ✅.
7. A stuck-claim sweeper returns rows `claimed` for > 10 minutes to `queued`.

Concurrency is safe by construction: `skip locked` means two workers never claim the same row.

## 9.7 Templates & merge fields

Syntax `{{student.first_name}}`, `{{fee.amount | currency}}`, `{{#if fee.overdue}}…{{/if}}`.
Merge fields are declared per event in `notification_events.merge_fields` and validated at save —
an unknown field is a save error, not a runtime blank. `template_merge_fields` ✅ already exists
for documents and is reused as the registry.

Rendering pipeline: resolve template (tenant+locale → tenant+en → platform+locale → platform+en)
→ merge → channel transform (SMS: strip HTML, count segments, enforce DLT id; email: layout wrap
with tenant branding ✅; push: title+body+data; WhatsApp: map to approved template params) →
sanitise → persist rendered text in the outbox row.

Editor: `RichEditor` with a merge-field picker, a live preview against a real sample record, an
SMS segment counter, and a side-by-side diff against the previous version. Saving creates a new
`version`; the old one is retained for audit and for messages already queued against it.

## 9.8 Event catalogue (foundation + first phases)

| Event | Critical | Default channels |
|---|---|---|
| `auth.new_device` | ✓ | email, in_app |
| `auth.password_changed` | ✓ | email |
| `auth.account_locked` | ✓ | email, in_app |
| `tenant.trial_ending` | | email, in_app |
| `tenant.quota_threshold` | | in_app, email |
| `tenant.payment_failed` | ✓ | email, in_app |
| `admission.enquiry_created` | | in_app |
| `admission.status_changed` | | sms, email, in_app |
| `admission.admitted` | ✓ | sms, email |
| `fees.due_reminder` | ✓ | sms, email, in_app |
| `fees.payment_received` | ✓ | sms, email (receipt attached) |
| `fees.overdue` | ✓ | sms, email |
| `attendance.absent_today` | ✓ | sms, push |
| `exam.result_published` | ✓ | sms, push, in_app |
| `comm.notice_published` | | push, in_app, email |
| `transport.vehicle_delayed` | ✓ | push, sms |
| `system.report_ready` | | in_app, email |
| `system.import_completed` | | in_app |

## 9.9 UI layout

| Screen | Route | Content |
|---|---|---|
| Notification bell | header ✅ | unread count, grouped list, mark all read, "see all" |
| All notifications | `/notifications` ➕ | filters by category/date, bulk mark-read, infinite scroll |
| My preferences | `/settings/profile#notifications` ➕ | category × channel switch grid; critical rows locked with an explanation |
| Templates | `/settings/templates` 🟡 | list by event, channel tabs, editor with preview and version history |
| Campaigns | `/communication` ✅ | composer: audience builder → channel picker → template → schedule → cost estimate → send |
| Delivery log | `/communication/log` ➕ | outbox rows with status, retries, provider ref, cost; filters; retry-failed action |
| Credits | `/settings/subscription` ✅ | SMS/email balance, burn rate, top-up |

The campaign composer shows a **cost and credit estimate before sending** — the single feature
that prevents a school from accidentally burning its SMS balance on a test.

## 9.10 Component breakdown

`NotificationBell` ✅ · `NotificationList` · `NotificationItem` · `PreferenceGrid` ·
`TemplateEditor` (merge picker, segment counter, preview) · `TemplateVersionHistory` ·
`AudienceBuilder` (class/section/role/filter/manual with a live recipient count) ·
`ChannelPicker` · `CostEstimate` · `ScheduleField` · `DeliveryStatusBadge` ·
`DeliveryLogTable` · `RetryFailedButton` · `CreditMeter` · `TestSendDialog`.

## 9.11 Validation

Recipient list non-empty and ≤ plan limit · SMS body ≤ 1,600 chars with segment count shown ·
DLT template id required when the tenant's SMS provider is Indian · email subject 1–150 ·
scheduled time in the future and inside quiet hours or explicitly overridden · merge fields must
exist for the event · WhatsApp requires an approved template name · phone numbers E.164 ·
unsubscribed recipients silently dropped from non-critical sends (and reported in `skipped`).

## 9.12 Permissions

Send a campaign: `communication` edit · schedule/cancel: `communication` approve ·
edit templates: `communication` edit (platform defaults: super admin) · view delivery log:
`communication` view · export the log: `communication` export · manage own preferences: any user.

## 9.13 Automation

Cron every minute: worker drain · every 5 minutes: stuck-claim sweep · hourly: release `held`
messages when credits are topped up, and send messages parked by quiet hours · daily 08:00
tenant-local: fee due reminders, absentee alerts, birthday wishes · daily: prune `notifications`
older than the retention setting, prune delivered outbox rows older than 90 days (keeping
`message_deliveries` for 12 months for billing disputes) · invalid push token → prune
`device_tokens`.

## 9.14 Audit

Template create/update/delete, campaign send/schedule/cancel, and preference changes go to
`audit_logs` with the actor. The delivery log itself is the audit for individual messages.
Message **bodies** are retained for 90 days then redacted to metadata (they may contain personal
data about minors).

## 9.15 Edge cases

| Case | Handling |
|---|---|
| Recipient has no email/phone | skipped with reason `no_address`, counted, surfaced in the campaign summary |
| Provider down | retry with backoff; after `max_attempts` → `failed` + admin alert; the campaign shows partial success honestly |
| Duplicate send (double click) | idempotency key `(event_key, entity_id, recipient_id, day)` — a unique partial index refuses the second row |
| Credits exhausted mid-campaign | remaining rows `held`, admin alerted, resume automatically after top-up |
| Quiet hours | non-critical messages scheduled to the next allowed window; critical ones send immediately |
| Parent with two children absent | messages coalesced into one per recipient per event per day |
| Template edited after queueing | queued rows keep their rendered body |
| Webhook arrives before the send row is committed | webhook handler upserts on `provider_ref` and reconciles later |
| Bounced email | recipient flagged; three hard bounces disable email for that address and notify the admin |
| Opt-out of a critical category | refused in the UI with an explanation |
| 10,000-recipient campaign | enqueued in batches of 500 inside a background action; the UI shows progress, never blocks |

## 9.16 Error handling

| Code | Meaning | UI |
|---|---|---|
| `EO_NO_CHANNEL_CONFIG` | SMS/email integration missing | "Configure SMS in Settings → Integrations" with a link |
| `EO_QUOTA_EXCEEDED:sms` | credits out | credit meter + top-up CTA |
| `EO_DLT_REQUIRED` | missing DLT id | field error on the template |
| `EO_RECIPIENTS_EMPTY` | audience resolved to zero | inline on the audience builder |
| provider 4xx | permanent | `failed`, error shown in the log with the provider message |
| provider 5xx / timeout | transient | retried with backoff |

## 9.17 Acceptance criteria

- [ ] `notify()` is the only way any feature sends anything; a grep finds no direct provider calls in `features/**`.
- [ ] Killing the worker mid-batch loses zero messages; claimed rows return to the queue within 10 minutes.
- [ ] A 5,000-recipient SMS campaign completes without touching request latency, with per-recipient status.
- [ ] Retry backoff is observable in `message_deliveries` (1, 2, 4, 8, 16 minutes).
- [ ] Delivery webhooks update status idempotently; a replayed webhook creates no duplicate row.
- [ ] Opt-out is honoured for non-critical events and ignored for critical ones, both proven by test.
- [ ] SMS credits decrement `tenant_usage` ✅ and enforce the plan limit.
- [ ] Template preview renders against a real record with every merge field resolved.
- [ ] In-app notification appears in the bell within 2 seconds via Realtime.

## 9.18 Future enhancements

WhatsApp Business two-way conversations · voice/IVR for emergency broadcasts · per-recipient
delivery preferences learned from engagement · A/B testing of notice copy · a parent inbox with
threaded replies · in-app announcement banners · digest emails (weekly summary per role) ·
translation of templates via the AI settings.
