# M13 — Notification Center (Platform Broadcasts & Delivery)

Distinct from the tenant-side notification engine (foundation §09). That engine sends *a school's*
messages to *its* people. This module sends *the vendor's* messages to *tenants and operators*,
and gives the vendor observability over the whole delivery pipeline, including tenants' own.

## M13.1 Business requirements

| # | Requirement |
|---|---|
| BR-1 | The vendor can broadcast to a targeted audience — all tenants, a plan, a region, a cohort, or specific schools — across email, SMS, push and in-app. |
| BR-2 | Broadcasts are previewed against real recipients, cost-estimated, approved where large, and scheduled. |
| BR-3 | Delivery is observable end to end: queued → sent → delivered → opened/clicked → bounced/failed, per recipient. |
| BR-4 | Failures retry with backoff and end in a visible state, never silence. |
| BR-5 | Critical operational messages (incident, maintenance, security) bypass marketing preferences; product and marketing messages honour opt-out. |
| BR-6 | The vendor can see and diagnose *tenant* delivery problems too — "our SMS to parents isn't arriving" is a support question the console must answer. |
| BR-7 | A 500,000-recipient broadcast must not affect application latency. |
| BR-8 | Nothing is ever sent to real customers by accident: test mode, recipient allow-lists in non-production, and a hard confirmation step. |

## M13.2 Functional requirements

Broadcast composer (audience builder, channel picker, template, schedule, cost preview,
approval) · audience segments (saved, dynamic) · platform templates with locales and merge fields
(§M8) · delivery log with per-recipient status and provider references · retry (single and bulk) ·
suppression list (bounces, complaints, unsubscribes) · operator notification preferences ·
in-app notification centre for operators · tenant-side delivery observability (read-only view of
tenant outboxes) · webhook ingestion for delivery receipts · quiet hours and send-rate control ·
A/B subject testing for product announcements.

## M13.3 User stories

| As a | I want | So that |
|---|---|---|
| Product marketer | to announce a feature to Pro tenants in India only | the message is relevant and the spend is controlled |
| SRE | to notify only affected tenants during an incident | I do not alarm 1,200 schools about a problem affecting 38 |
| Owner | a cost estimate and approval step before a 500k SMS send | a mis-targeted broadcast cannot burn the budget |
| Support | to see why one school's parent SMS failed | I answer the ticket with the provider's actual error |
| Billing | dunning emails tracked with opens and clicks | I know whether the customer saw it |
| Any operator | in-app notifications for things assigned to me | I do not live in email |
| Compliance | unsubscribe honoured for non-critical messages, provably | we stay on the right side of consent rules |

## M13.4 UI wireframe description

**Broadcast composer**

```
New broadcast                                          Step 2 of 4 — Audience
┌ Audience ────────────────────────────────────────────────────────────────┐
│ Send to: (•) Tenant admins  ( ) All tenant users  ( ) Operators           │
│ Match ALL of:                                                             │
│   [Plan      ][is one of][Pro, Enterprise]                            ✕   │
│   [Region    ][is       ][IN]                                         ✕   │
│   [Status    ][is       ][active]                                     ✕   │
│   [+ condition]                                                           │
│ Exclude: [Suppressed ✓] [Unsubscribed ✓] [Test tenants ✓]                │
│ ─────────────────────────────────────────────────────────────────────────│
│ Matches 412 tenants · 1,248 recipients                     [Preview list] │
└──────────────────────────────────────────────────────────────────────────┘
Step 3 — Channels & content    Step 4 — Schedule & review
┌ Review ──────────────────────────────────────────────────────────────────┐
│ Email  1,248 recipients   est. ₹0 (included)                             │
│ SMS      980 recipients   est. ₹1,470  (1 segment × ₹1.50)               │
│ In-app 1,248                                                             │
│ Total estimated cost ₹1,470 · exceeds ₹1,000 → owner approval required   │
│ Send: ( ) Now  (•) Scheduled  [12 Sep 2026 09:00 IST]                    │
│ Quiet hours respected · throttle 200/min                                 │
│ ☐ I have previewed this message and confirmed the audience               │
│                                     [Save draft] [Send test] [Request ✓] │
└──────────────────────────────────────────────────────────────────────────┘
```

**Delivery log** — one row per recipient per channel with status pills, provider reference,
timestamps for each transition, error code, cost, and a retry action. Filterable by tenant,
channel, status and campaign, exportable.

**Tenant delivery view** (from a tenant detail tab) — the same log scoped to that tenant's *own*
outbox (foundation §09), so support can diagnose a school's failing SMS without database access.

## M13.5 Navigation flow

```
/notifications
  ├ /broadcasts ──── list → [+ New] → 4-step composer → draft → approval → scheduled → sending → sent
  │                   detail → per-recipient log, funnel, retry failed, duplicate as new
  ├ /templates ───── platform templates (→ §M8) with preview and versions
  ├ /delivery ────── the global delivery log across platform and tenant sends
  ├ /suppression ─── bounces, complaints, unsubscribes; manual add/remove with reason
  └ /preferences ─── each operator's own notification settings

/tenants/[id] → Delivery tab → that tenant's outbox, failures and provider errors
```

## M13.6 Database tables

```sql
create table if not exists platform.audiences (
  id          uuid primary key default gen_random_uuid(),
  name        text not null,
  description text,
  kind        text not null default 'dynamic' check (kind in ('dynamic','static')),
  -- {"all":[{"attr":"plan_code","op":"in","value":["pro"]},{"attr":"region","op":"eq","value":"IN"}]}
  conditions  jsonb not null default '{}'::jsonb,
  school_ids  uuid[] not null default '{}',      -- for static audiences
  recipient_scope text not null default 'tenant_admins'
                    check (recipient_scope in ('tenant_admins','all_tenant_users','operators','custom')),
  last_count  integer, last_counted_at timestamptz,
  created_by  uuid references platform.operators(id) on delete set null,
  created_at  timestamptz not null default now()
);

create table if not exists platform.broadcasts (
  id            uuid primary key default gen_random_uuid(),
  name          text not null,
  purpose       text not null default 'product'
                  check (purpose in ('product','marketing','incident','maintenance','billing','security','policy')),
  is_critical   boolean not null default false,   -- bypasses marketing opt-out
  audience_id   uuid references platform.audiences(id) on delete set null,
  audience_snapshot jsonb not null default '{}'::jsonb,   -- frozen at send time
  channels      text[] not null default '{in_app}',
  template_ids  jsonb not null default '{}'::jsonb,       -- {"email":"uuid","sms":"uuid"}
  content       jsonb not null default '{}'::jsonb,       -- inline overrides per channel
  locale_strategy text not null default 'recipient'
                    check (locale_strategy in ('recipient','fixed')),
  status        text not null default 'draft'
                  check (status in ('draft','pending_approval','approved','scheduled',
                                    'sending','sent','partially_failed','cancelled','failed')),
  scheduled_at  timestamptz,
  throttle_per_minute integer not null default 500,
  respect_quiet_hours boolean not null default true,
  estimated_recipients integer,
  estimated_cost numeric(12,2), currency char(3) not null default 'INR',
  actual_cost   numeric(12,2) not null default 0,
  totals        jsonb not null default '{}'::jsonb,   -- {queued,sent,delivered,failed,opened,clicked}
  requires_approval boolean not null default false,
  approved_by   uuid references platform.operators(id) on delete set null,
  approved_at   timestamptz,
  created_by    uuid references platform.operators(id) on delete set null,
  created_at    timestamptz not null default now(),
  started_at    timestamptz, completed_at timestamptz
);
create index if not exists idx_broadcasts_status on platform.broadcasts(status, scheduled_at);

-- One row per recipient per channel. This is the platform outbox.
create table if not exists platform.outbox (
  id            uuid primary key default gen_random_uuid(),
  broadcast_id  uuid references platform.broadcasts(id) on delete cascade,
  event_key     text,                          -- for transactional (non-broadcast) sends
  channel       text not null check (channel in ('email','sms','push','in_app','whatsapp')),
  school_id     uuid references public.schools(id) on delete set null,
  recipient_kind text not null check (recipient_kind in ('tenant_user','operator','external')),
  recipient_ref uuid,
  to_address    text not null,
  locale        text not null default 'en',
  subject       text, body text not null,       -- rendered at enqueue time
  payload       jsonb not null default '{}'::jsonb,
  priority      smallint not null default 5,
  scheduled_at  timestamptz not null default now(),
  status        text not null default 'queued'
                  check (status in ('queued','held','claimed','sent','delivered','opened','clicked',
                                    'bounced','failed','suppressed','cancelled')),
  attempts      smallint not null default 0, max_attempts smallint not null default 5,
  next_attempt_at timestamptz,
  claimed_at    timestamptz, claimed_by text,
  provider      text, provider_ref text,
  cost          numeric(10,4), units smallint,
  sent_at timestamptz, delivered_at timestamptz, opened_at timestamptz, clicked_at timestamptz,
  failed_at timestamptz, error_code text, error_message text,
  created_at    timestamptz not null default now()
);
create index if not exists idx_platform_outbox_claim
  on platform.outbox (scheduled_at, priority) where status in ('queued','held');
create index if not exists idx_platform_outbox_broadcast
  on platform.outbox (broadcast_id, status);
create index if not exists idx_platform_outbox_school
  on platform.outbox (school_id, created_at desc);
create unique index if not exists idx_platform_outbox_provider_ref
  on platform.outbox (provider, provider_ref) where provider_ref is not null;

create table if not exists platform.suppressions (
  id          uuid primary key default gen_random_uuid(),
  channel     text not null check (channel in ('email','sms','push','whatsapp')),
  address     text not null,
  reason      text not null check (reason in
                ('hard_bounce','soft_bounce_repeated','complaint','unsubscribe','invalid','manual','dnd')),
  detail      text,
  school_id   uuid references public.schools(id) on delete set null,
  suppressed_at timestamptz not null default now(),
  expires_at  timestamptz,                       -- soft suppressions expire
  created_by  uuid references platform.operators(id) on delete set null,
  unique (channel, address)
);
create index if not exists idx_suppressions_lookup on platform.suppressions(channel, address);

create table if not exists platform.operator_notifications (
  id          uuid primary key default gen_random_uuid(),
  operator_id uuid not null references platform.operators(id) on delete cascade,
  title       text not null, body text,
  kind        text not null default 'info' check (kind in ('info','success','warning','error','critical')),
  category    text,                              -- 'billing'|'support'|'monitoring'|'security'
  link        text,
  entity_type text, entity_id uuid,
  read_at     timestamptz,
  created_at  timestamptz not null default now()
);
create index if not exists idx_operator_notifications_unread
  on platform.operator_notifications(operator_id, created_at desc) where read_at is null;

create table if not exists platform.notification_preferences (
  id          uuid primary key default gen_random_uuid(),
  operator_id uuid not null references platform.operators(id) on delete cascade,
  category    text not null, channel text not null,
  enabled     boolean not null default true,
  quiet_hours jsonb,                             -- {"tz":"Asia/Kolkata","from":"22:00","to":"07:00"}
  unique (operator_id, category, channel)
);
```

## M13.7 Relationships

```
platform.audiences   1──N platform.broadcasts        set null (snapshot frozen on send)
platform.broadcasts  1──N platform.outbox            cascade
platform.outbox      ──→ platform.suppressions       checked at enqueue, by (channel,address)
platform.outbox      N──1 public.schools             set null
platform.operators   1──N platform.operator_notifications / notification_preferences
platform.providers (§M8) ──→ outbox.provider         which provider actually sent it
public.message_outbox (tenant, foundation §09) ──→ read-only view for the tenant delivery tab
```

The tenant delivery tab reads the **tenant's own** `message_outbox`, not this table — one pipeline
per owner, one console that can observe both.

## M13.8 Indexes

Inline. `idx_platform_outbox_claim` (partial, `(scheduled_at, priority)`) is the worker's claim
index and the only one on the hot path. `idx_platform_outbox_provider_ref` (unique, partial) is
simultaneously the webhook lookup and the idempotency guarantee. Broadcast totals are maintained
by trigger, not counted per page load — a 500k-recipient broadcast must not be aggregated live.

## M13.9 API design

```ts
// Broadcasts
listBroadcasts(filter, page) / getBroadcast(id)
createBroadcast(input) / updateBroadcast(id, patch)          // draft only
previewAudience(conditions, scope): Promise<{ tenants; recipients; sample: Recipient[] }>
estimateCost(broadcastId): Promise<CostEstimate>
sendTest(broadcastId, addresses: string[]): ActionResult<void>
requestApproval(broadcastId) / approveBroadcast(id) / rejectBroadcast(id, reason)
scheduleBroadcast(id, at) / sendBroadcastNow(id) / cancelBroadcast(id)
retryFailed(broadcastId): ActionResult<{ requeued: number }>
duplicateBroadcast(id): ActionResult<{ id }>

// Delivery
listDeliveries(filter, page): Promise<Paged<OutboxRow>>
getDelivery(id): Promise<DeliveryDetail>                     // full transition timeline
retryDelivery(id): ActionResult<void>
getTenantDeliveries(schoolId, filter): Promise<Paged<TenantOutboxRow>>   // reads tenant outbox

// Suppression
listSuppressions(filter) / addSuppression(channel, address, reason) / removeSuppression(id, reason)

// Operator notifications
listMyNotifications(page) / markRead(ids) / markAllRead()
getMyPreferences() / updateMyPreferences(patch)

// Audiences
listAudiences / saveAudience / deleteAudience
```

Postgres / worker:

```sql
platform.enqueue_broadcast(p_broadcast_id uuid) returns integer   -- fan-out in batches of 500
platform.claim_outbox(p_limit int, p_worker text) returns setof platform.outbox  -- skip locked
platform.complete_outbox(p_id uuid, p_status text, p_ref text, p_cost numeric) returns void
platform.is_suppressed(p_channel text, p_address text) returns boolean
```

The worker is the same shape as the tenant-side one (foundation §09): claim with
`for update skip locked`, group by provider, send in provider-native batches, record transitions,
back off exponentially (1, 2, 4, 8, 16 minutes), sweep stuck claims after 10 minutes.

## M13.10 Validation rules

| Rule |
|---|
| Audience must resolve to ≥ 1 recipient; a zero-recipient send is refused, not silently completed |
| Audience conditions use known attributes only, validated against the tenant attribute registry |
| Subject 1–150; SMS body ≤ 1,600 with segment count shown; DLT template id required for Indian SMS (§M8) |
| Merge fields validated against the audience's available context |
| Scheduled time must be in the future; quiet hours applied unless `is_critical` |
| Estimated cost above the configured threshold (default ₹1,000) sets `requires_approval` |
| Broadcasts to more than 10,000 recipients always require approval regardless of cost |
| A test send must precede the first real send of any new template (enforced) |
| The explicit "I have previewed and confirmed the audience" checkbox is mandatory |
| In non-production, an environment allow-list restricts every outbound address; a send to a non-allow-listed address is refused, not silently dropped |
| Critical purposes (`incident`, `security`, `maintenance`) cannot be marked non-critical to skirt approval — purpose determines `is_critical` |
| Suppression removal requires a reason and is audited |

## M13.11 Permission matrix

| Action | owner | admin | billing | support_l1 | support_l2 | sre | sales | readonly |
|---|---|---|---|---|---|---|---|---|
| View broadcasts | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| Create draft | ✓ | ✓ | ▲ billing | — | ✓ | ✓ | ▲ marketing | — |
| Send test | ✓ | ✓ | ✓ | — | ✓ | ✓ | ✓ | — |
| Send ≤ 1,000 recipients | ✓ | ✓ | ▲ billing | — | ▲ incident | ✓ | — | — |
| Send > 1,000 / above cost threshold | ✓ | ▲ approval | ▲ approval | — | — | ▲ approval | — | — |
| Approve a broadcast | ✓ | ✓ | — | — | — | — | — | — |
| Incident / maintenance broadcast | ✓ | ✓ | — | — | ✓ | ✓ | — | — |
| Cancel a sending broadcast | ✓ | ✓ | — | — | ✓ | ✓ | — | — |
| View delivery log | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ▲ own | ✓ |
| Retry deliveries | ✓ | ✓ | ✓ | — | ✓ | ✓ | — | — |
| Manage suppressions | ✓ | ✓ | ▲ email | — | ✓ | ✓ | — | — |
| View tenant delivery log | ✓ | ✓ | — | ✓ | ✓ | ✓ | — | ✓ |

## M13.12 Notifications (about notifications)

**Operators:** approval requested (approvers) · approved/rejected (creator) · broadcast started ·
completed with a summary (sent/failed/cost) · failure rate above 5% mid-send (creator + SRE — with
a one-click pause) · provider rejected the whole batch (SRE, critical) · cost exceeded the estimate
by more than 20% (owner) · suppression list grew unusually (deliverability warning) · a tenant's
delivery failure rate spiked (CSM + support).

## M13.13 Automation rules

| Trigger | Action |
|---|---|
| `scheduled_at` reached | `enqueue_broadcast` fans out in batches of 500 with the configured throttle |
| Every minute | worker drains the outbox; Realtime nudge on insert for urgent sends |
| Every 5 minutes | sweep claims older than 10 minutes back to `queued` |
| Provider webhook | verify signature → upsert on `provider_ref` → update status and timestamps |
| Hard bounce / complaint | add to `suppressions` automatically; notify if it is a tenant admin address |
| 3 soft bounces in 30 days | suppress with an expiry |
| Unsubscribe link clicked | suppress for non-critical purposes only; critical still delivers |
| Failure rate > 20% mid-broadcast | auto-pause and alert — better to stop than to burn the sender reputation |
| Incident declared (§M11) with public flag | pre-draft an incident broadcast targeted at affected tenants |
| Maintenance window scheduled (§M8) | auto-create the announcement broadcast at the configured lead time |
| Daily | prune `outbox` rows delivered more than 90 days ago; retain aggregate stats |

## M13.14 Reports

Broadcast performance (sent, delivered, open, click, bounce, unsubscribe per campaign) ·
deliverability by provider and domain · cost per channel per month · suppression growth and
reasons · tenant delivery health (which schools have failing SMS/email) · operator notification
volume · incident communication timeliness (time from incident declared to tenants notified).

## M13.15 Dashboard widgets

`kpi.messages_sent_today` `kpi.delivery_rate` `kpi.bounce_rate` `kpi.broadcast_cost_mtd` ·
`chart.delivery_funnel` (queued → sent → delivered → opened) · `list.active_broadcasts`
`list.failed_deliveries` `list.pending_approvals` · `panel.provider_deliverability`.

## M13.16 Edge cases

| Case | Handling |
|---|---|
| Audience changes between scheduling and sending | the snapshot is frozen at send time and shown in the summary; the operator is told how many the audience has drifted by |
| Recipient in two matching segments | de-duplicated per (channel, address) per broadcast |
| Recipient has no address for a channel | skipped with reason `no_address`, counted, visible in the summary |
| Broadcast cancelled mid-send | queued rows → `cancelled`; already-sent rows cannot be recalled, and the UI says so plainly with the exact count already delivered |
| Provider outage mid-send | rows retry with backoff; failover to the secondary provider (§M8) if configured |
| Credits exhausted | remaining rows → `held`, owner alerted, resume automatically after top-up |
| Duplicate webhook | unique partial index on `provider_ref` makes it a no-op |
| Webhook arrives before the send row commits | upsert then reconcile |
| Tenant admin unsubscribes from all email | critical purposes still deliver; the UI shows this clearly when composing marketing |
| Quiet hours across timezones | evaluated per recipient's tenant timezone, not the sender's |
| A test send accidentally targeting production | non-production environments enforce an address allow-list at the worker, not just the UI |
| 500k recipients | fan-out is batched and throttled; the worker's concurrency is capped so application latency is unaffected (measured) |
| Localised broadcast with a missing translation | falls back to the default locale and flags the gap in the summary rather than sending an empty body |

## M13.17 Error handling

| Code | Cause | UI |
|---|---|---|
| `EO_AUDIENCE_EMPTY` | zero recipients | blocks with the resolved conditions shown |
| `EO_APPROVAL_REQUIRED` | over threshold | routes to approvers, draft preserved |
| `EO_NO_CHANNEL_CONFIG` | provider missing (§M8) | links to provider setup |
| `EO_QUOTA_EXCEEDED` | platform credits out | held, top-up CTA |
| `EO_DLT_REQUIRED` | Indian SMS without a template id | inline on the template |
| `EO_TEST_SEND_REQUIRED` | first use of a template | blocks with a "Send test" action |
| `EO_ENV_ALLOWLIST` | non-prod send to a real address | hard refusal naming the address |
| `EO_BROADCAST_IMMUTABLE` | editing after send started | offers duplicate-as-new |

## M13.18 Acceptance criteria

- [ ] A broadcast to a 412-tenant segment reaches exactly the intended recipients, de-duplicated, with the audience frozen at send time.
- [ ] Cost estimate before sending is within 5% of actual cost after sending.
- [ ] Sends above the cost or recipient threshold cannot proceed without a second operator's approval.
- [ ] Killing the worker mid-broadcast loses zero messages; claimed rows return to the queue within 10 minutes.
- [ ] A 500,000-recipient broadcast completes with per-recipient status and no measurable impact on console or tenant-app latency.
- [ ] Delivery webhooks update status idempotently; a replayed webhook creates no duplicate row.
- [ ] Hard bounces and complaints suppress automatically and are excluded from the next send.
- [ ] Unsubscribe is honoured for product and marketing purposes and correctly ignored for security and incident purposes.
- [ ] In a non-production environment, no message can reach a non-allow-listed address, attempted adversarially.
- [ ] Support can open a tenant's delivery tab and see the provider's actual error for a failed parent SMS.

## M13.19 Future enhancements

In-app product announcement centre with targeting and read tracking · lifecycle campaigns
(onboarding drip, re-engagement) · A/B testing with statistical significance · WhatsApp Business
broadcast with approved templates · localisation via translation memory · send-time optimisation
per recipient · deliverability tooling (SPF/DKIM/DMARC monitoring, domain reputation) · webhooks
for tenants to receive platform events · digest batching to reduce operator notification noise.

## M13.20 Folder structure

```
src/app/(super)/notifications/
├── page.tsx                     operator notification centre
├── broadcasts/ page.tsx new/page.tsx [broadcastId]/page.tsx
├── audiences/ page.tsx [audienceId]/page.tsx
├── templates/page.tsx           → §M8
├── delivery/ page.tsx [outboxId]/page.tsx
├── suppression/page.tsx
└── preferences/page.tsx
src/app/(super)/tenants/[tenantId]/delivery/page.tsx    tenant outbox observability

src/features/platform/notifications/
├── schema.ts types.ts constants.ts permissions.ts
├── queries.ts     listBroadcasts, previewAudience, listDeliveries, tenantDeliveries
├── actions.ts     compose, test, approve, schedule, send, cancel, retry, suppress
├── audience.ts    condition evaluation + recipient resolution + de-duplication
├── cost.ts        per-channel cost estimation
├── render.ts      template resolution + merge + channel transforms
├── widgets.ts
└── components/
    ├── broadcast-wizard.tsx audience-builder.tsx recipient-preview.tsx
    ├── channel-picker.tsx content-editor.tsx cost-estimate.tsx schedule-field.tsx
    ├── approval-panel.tsx confirm-audience-checkbox.tsx
    ├── delivery-table.tsx delivery-detail.tsx delivery-funnel.tsx status-pill.tsx
    ├── suppression-table.tsx add-suppression-dialog.tsx
    └── operator-notification-bell.tsx notification-list.tsx preference-grid.tsx

src/lib/platform/notify.ts        the single entry point for all platform sends
supabase/functions/platform-broadcast/   fan-out, worker drain, webhook ingestion
supabase/migrations/0044_platform_notifications.sql
```
