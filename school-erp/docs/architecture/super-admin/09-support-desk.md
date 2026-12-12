# M9 — Support Desk

## M9.1 Business requirements

| # | Requirement |
|---|---|
| BR-1 | Every customer problem has one ticket with one owner, one status and one SLA clock. |
| BR-2 | SLA is measured in business hours against the tenant's plan, paused while waiting on the customer, and visibly counted down. |
| BR-3 | An agent sees the tenant's full context — plan, usage, recent errors, recent changes, billing state — beside the conversation. |
| BR-4 | Tickets arrive from three channels and merge into one queue: in-app widget, email, and operator-created. |
| BR-5 | Internal notes are never visible to the customer; the UI makes the distinction impossible to get wrong. |
| BR-6 | Escalation is a defined path with owners, not an informal Slack message. |
| BR-7 | A knowledge base serves both the customer (self-serve deflection) and the agent (canned answers). |
| BR-8 | Every ticket links to what the agent actually did — impersonation sessions, config changes, refunds — so support actions are auditable. |

## M9.2 Functional requirements

Ticket list with queues and saved views · create/assign/reassign · priority and severity ·
status workflow · SLA policies per plan with business calendars · threaded conversation with
customer replies and internal notes · attachments · canned responses and KB article insertion ·
tags and categories · linked entities (tenant, invoice, incident, job) · escalation with reason
and target · merge and split tickets · watchers · satisfaction survey (CSAT) on resolution ·
knowledge base with categories, versioning, publish state and search · FAQ surfaced in the tenant
app · macros (multi-step canned actions) · bulk actions · agent workload view.

## M9.3 User stories

| As a | I want | So that |
|---|---|---|
| Agent | tenant context beside the conversation | I stop asking "which school are you from?" |
| Agent | a canned response with the tenant's data merged in | I answer common questions in seconds |
| Agent | the SLA clock to pause while I wait on the customer | my metrics reflect my actual responsiveness |
| Support lead | breached and near-breach tickets at the top | nothing ages silently |
| Support lead | escalation to L2 with the reason recorded | handovers do not lose context |
| L2 engineer | the tenant's recent errors and config changes on the ticket | I diagnose without asking for a screen recording |
| School admin (indirect) | to raise a ticket in-app and see its status | I am not emailing into a void |
| Owner | CSAT and first-response time by agent and plan | I manage the support function with data |

## M9.4 UI wireframe description

**Ticket queue** — three-pane, the layout every good desk converges on:

```
┌ Queues ────────┬ Tickets ────────────────┬ Ticket #4821 ─────────────────────┐
│ ▸ All open  84 │ ⚠ #4821 Cannot generate │ Cannot generate report cards      │
│ ▸ Mine      12 │   DPS Vasant · P1       │ DPS Vasant Kunj · Pro · P1        │
│ ▸ Unassigned 7 │   SLA 00:42 ⚠           │ ─────────────────────────────────  │
│ ▸ Breached   3 │ ─────────────────────── │ Anita (school): "Report card PDF  │
│ ▸ Waiting   21 │   #4820 Fee receipt…    │ generation fails for class IX."   │
│ ▸ Escalated  4 │   Sunrise · P2          │ 2 attachments · 14:02             │
│ ─────────────  │   SLA 03:12             │                                   │
│ Categories     │ ─────────────────────── │ 🔒 Internal — Ravi: "Repro'd.     │
│  Billing    18 │   #4819 …               │ Timeout in the PDF worker."       │
│  Technical  41 │                         │ ─────────────────────────────────  │
│  How-to     25 │                         │ [Reply] [Internal note] [Macro ▾] │
└────────────────┴─────────────────────────┴───────────────────────────────────┘
                                            ┌ Context ─────────────────────────┐
                                            │ Plan Pro · renews 12 Sep         │
                                            │ Users 96 · Students 1,240        │
                                            │ Storage 812 MB / 50 GB           │
                                            │ Invoices: 1 open ₹24,355         │
                                            │ Recent errors (24 h): 14 ⚠       │
                                            │ Recent changes: plan upgraded 3d │
                                            │ Open tickets: 2                  │
                                            │ [Impersonate] [Open tenant ↗]    │
                                            └──────────────────────────────────┘
```

The reply composer has **two visually distinct modes**: customer reply (white, "This will be sent
to Anita Sharma") and internal note (amber, padlock, "Only operators can see this"). The colour,
the icon and the explicit recipient line together make the classic "posted an internal note to the
customer" mistake very hard to make.

**Knowledge base** — article list with category tree, publish state, view counts, "linked from N
tickets", and a helpfulness score. The editor is the same rich editor as tenant templates, with
article-to-article linking and a "suggest as canned response" toggle.

## M9.5 Navigation flow

```
/support/tickets ──┬ queue select → filtered list → ticket detail (3-pane, keyboard j/k)
                   ├ [+ New ticket] → tenant picker → category → priority → description
                   ├ bulk → assign / tag / close / merge
                   └ /support/tickets/[id]
                        ├ Reply → customer email + in-app notification
                        ├ Internal note → operators only
                        ├ Assign / reassign → agent picker (with workload shown)
                        ├ Escalate → level + reason → notifies target + pauses first-response SLA
                        ├ Link → invoice / incident / job / another ticket
                        ├ Impersonate → §M10 flow, session linked back to this ticket
                        ├ Resolve → resolution code + summary → CSAT survey sent
                        └ Merge / split
/support/sla ────── policies, business calendars, breach report
/support/knowledge-base ── categories → articles → editor → publish
```

## M9.6 Database tables

```sql
create table if not exists platform.sla_policies (
  id                uuid primary key default gen_random_uuid(),
  name              text not null,
  plan_codes        text[] not null default '{}',      -- empty = default for all
  -- minutes, per priority: {"p1":30,"p2":120,"p3":480,"p4":1440}
  first_response    jsonb not null default '{}'::jsonb,
  resolution        jsonb not null default '{}'::jsonb,
  business_hours    jsonb not null default '{}'::jsonb, -- {"tz":"Asia/Kolkata","mon":["09:00","18:00"],…}
  holidays          date[] not null default '{}',
  pause_on_customer boolean not null default true,
  is_default        boolean not null default false,
  created_at        timestamptz not null default now()
);
create unique index if not exists idx_sla_default on platform.sla_policies(is_default) where is_default;

create table if not exists platform.ticket_categories (
  id         uuid primary key default gen_random_uuid(),
  parent_id  uuid references platform.ticket_categories(id) on delete cascade,
  name       text not null,
  slug       text not null unique,
  default_priority text,
  default_assignee_role text,
  sort_order integer not null default 0,
  is_active  boolean not null default true
);

create table if not exists platform.tickets (
  id             uuid primary key default gen_random_uuid(),
  number         bigint generated always as identity,   -- human reference #4821
  school_id      uuid references public.schools(id) on delete set null,
  requester_kind text not null default 'tenant_user'
                   check (requester_kind in ('tenant_user','operator','system')),
  requester_profile_id uuid,                  -- public.profiles.id (soft ref)
  requester_name text, requester_email text,  -- denormalised, survives deletion
  subject        text not null,
  category_id    uuid references platform.ticket_categories(id) on delete set null,
  priority       text not null default 'p3' check (priority in ('p1','p2','p3','p4')),
  severity       text check (severity in ('outage','degraded','minor','question')),
  status         text not null default 'new'
                   check (status in ('new','open','pending_customer','pending_internal',
                                     'escalated','on_hold','resolved','closed','merged')),
  channel        text not null default 'in_app' check (channel in ('in_app','email','operator','api','phone')),
  assignee_id    uuid references platform.operators(id) on delete set null,
  team           text,
  watchers       uuid[] not null default '{}',
  tags           text[] not null default '{}',
  sla_policy_id  uuid references platform.sla_policies(id) on delete set null,
  first_response_due_at timestamptz,
  resolution_due_at     timestamptz,
  first_responded_at    timestamptz,
  sla_paused_at  timestamptz,
  sla_paused_ms  bigint not null default 0,        -- accumulated pause, for honest measurement
  sla_state      text not null default 'ok' check (sla_state in ('ok','at_risk','breached','met')),
  escalation_level smallint not null default 0,
  escalated_at   timestamptz, escalated_reason text,
  linked_invoice_id uuid, linked_incident_id uuid, linked_job_id uuid,
  merged_into_id uuid references platform.tickets(id) on delete set null,
  resolution_code text,
  resolution_summary text,
  resolved_at    timestamptz, resolved_by uuid references platform.operators(id) on delete set null,
  closed_at      timestamptz,
  reopened_count smallint not null default 0,
  csat_score     smallint check (csat_score between 1 and 5),
  csat_comment   text, csat_at timestamptz,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);
create index if not exists idx_tickets_queue
  on platform.tickets (status, priority, first_response_due_at)
  where status not in ('resolved','closed','merged');
create index if not exists idx_tickets_assignee
  on platform.tickets (assignee_id, status) where status not in ('resolved','closed','merged');
create index if not exists idx_tickets_school on platform.tickets (school_id, created_at desc);
create index if not exists idx_tickets_sla
  on platform.tickets (sla_state, resolution_due_at) where sla_state in ('ok','at_risk');
create index if not exists idx_tickets_search_trgm
  on platform.tickets using gin ((subject || ' ' || coalesce(requester_email,'')) gin_trgm_ops);

create table if not exists platform.ticket_messages (
  id          uuid primary key default gen_random_uuid(),
  ticket_id   uuid not null references platform.tickets(id) on delete cascade,
  kind        text not null default 'reply'
                check (kind in ('reply','note','system','forward')),
  is_internal boolean not null default false,
  author_kind text not null check (author_kind in ('operator','customer','system')),
  operator_id uuid references platform.operators(id) on delete set null,
  author_name text, author_email text,
  body        text not null,
  html_body   text,
  attachments jsonb not null default '[]'::jsonb,
  email_message_id text,                       -- for threading inbound email
  created_at  timestamptz not null default now()
);
create index if not exists idx_ticket_messages_ticket
  on platform.ticket_messages(ticket_id, created_at);
create unique index if not exists idx_ticket_messages_email
  on platform.ticket_messages(email_message_id) where email_message_id is not null;

create table if not exists platform.ticket_events (
  id         uuid primary key default gen_random_uuid(),
  ticket_id  uuid not null references platform.tickets(id) on delete cascade,
  kind       text not null,          -- 'assigned'|'status'|'priority'|'escalated'|'sla_paused'|…
  from_value text, to_value text,
  operator_id uuid references platform.operators(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists idx_ticket_events_ticket on platform.ticket_events(ticket_id, created_at);

create table if not exists platform.canned_responses (
  id         uuid primary key default gen_random_uuid(),
  title      text not null,
  shortcut   text unique,             -- '/refund'
  body       text not null,           -- supports merge fields
  category_id uuid references platform.ticket_categories(id) on delete set null,
  kb_article_id uuid,
  use_count  integer not null default 0,
  is_active  boolean not null default true,
  created_by uuid references platform.operators(id) on delete set null,
  created_at timestamptz not null default now()
);

create table if not exists platform.kb_categories (
  id        uuid primary key default gen_random_uuid(),
  parent_id uuid references platform.kb_categories(id) on delete cascade,
  name      text not null, slug text not null unique,
  audience  text not null default 'customer' check (audience in ('customer','operator','both')),
  sort_order integer not null default 0
);

create table if not exists platform.kb_articles (
  id           uuid primary key default gen_random_uuid(),
  category_id  uuid references platform.kb_categories(id) on delete set null,
  slug         text not null unique,
  title        text not null,
  summary      text,
  body         text not null,
  locale       text not null default 'en',
  audience     text not null default 'customer' check (audience in ('customer','operator','both')),
  status       text not null default 'draft' check (status in ('draft','review','published','archived')),
  version      integer not null default 1,
  tags         text[] not null default '{}',
  view_count   integer not null default 0,
  helpful_yes  integer not null default 0,
  helpful_no   integer not null default 0,
  linked_ticket_count integer not null default 0,
  author_id    uuid references platform.operators(id) on delete set null,
  published_at timestamptz,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create index if not exists idx_kb_published
  on platform.kb_articles(status, category_id) where status = 'published';
create index if not exists idx_kb_search_trgm
  on platform.kb_articles using gin ((title || ' ' || coalesce(summary,'') || ' ' || body) gin_trgm_ops);
```

## M9.7 Relationships

```
platform.tickets 1──N platform.ticket_messages    cascade
platform.tickets 1──N platform.ticket_events      cascade
platform.tickets N──1 platform.sla_policies       set null
platform.tickets N──1 platform.ticket_categories  set null
platform.tickets N──1 platform.operators          assignee, set null
platform.tickets 1──1 platform.tickets            merged_into_id
platform.tickets N──1 public.schools              set null (history outlives the tenant)
platform.tickets ──→ platform.invoices / incidents / jobs   (soft links)
platform.tickets ──→ platform.impersonations (§M10)         a support session is traceable to its ticket
platform.kb_categories 1──N platform.kb_articles
platform.canned_responses N──1 platform.kb_articles
```

## M9.8 Indexes

Inline. The queue query (`status not in (resolved,closed,merged) order by priority,
first_response_due_at`) is served by the partial index `idx_tickets_queue` — partial because 95%
of tickets are closed and must not be scanned. `idx_tickets_sla` drives the SLA sweep.
Trigram indexes serve agent search over subjects and KB content. Message counts and last-message
timestamps are maintained by trigger on `tickets` rather than aggregated per list render.

## M9.9 API design

```ts
listTickets(filter: TicketFilter, page): Promise<Paged<TicketRow>>
getTicket(id): Promise<TicketDetail>              // includes tenant context bundle
getTenantContext(schoolId): Promise<SupportContext>  // plan, usage, errors, changes, billing
createTicket(input): ActionResult<{ id; number }>
replyToTicket(id, { body, attachments, ccEmails }): ActionResult<void>
addInternalNote(id, body): ActionResult<void>
assignTicket(id, operatorId): ActionResult<void>
setPriority / setStatus / setCategory / addTag / addWatcher
escalateTicket(id, { level, reason, targetId }): ActionResult<void>
resolveTicket(id, { code, summary }): ActionResult<void>
reopenTicket(id, reason): ActionResult<void>
mergeTickets(sourceIds, targetId): ActionResult<void>
splitTicket(id, messageIds, newSubject): ActionResult<{ id }>
linkEntity(id, kind, entityId): ActionResult<void>
applyMacro(id, macroId): ActionResult<void>
bulkTicketAction(ids, action, params): ActionResult<{ jobId }>

// SLA
listSlaPolicies / upsertSlaPolicy / previewSla(policyId, priority, createdAt)

// Knowledge base
listArticles(filter) / getArticle(slug) / upsertArticle / publishArticle / archiveArticle
searchKb(query, audience): Promise<KbHit[]>
recordArticleFeedback(id, helpful: boolean)
suggestArticles(ticketId): Promise<KbHit[]>     // from subject + category
```

Postgres:

```sql
platform.compute_sla_due(p_policy uuid, p_priority text, p_from timestamptz)
  returns timestamptz          -- business-hours arithmetic, holiday-aware
platform.pause_sla(p_ticket uuid) / platform.resume_sla(p_ticket uuid)
platform.refresh_sla_states() returns integer   -- ok → at_risk → breached
```

Business-hours arithmetic lives in SQL because the queue list, the sweep, and the report all need
identical answers — a TypeScript implementation would drift from the sweep's.

## M9.10 Validation rules

| Rule |
|---|
| Subject 3–200 chars; body 1–20,000 |
| A ticket must have a tenant unless `requester_kind='operator'` and category is internal |
| Priority P1 requires a severity and notifies the on-call immediately |
| Resolution requires a `resolution_code` from a fixed list and a summary ≥ 20 chars |
| Cannot resolve a ticket with an unanswered customer message (warns, allows with an acknowledgement) |
| Merge: all sources must share a tenant; the target must be open |
| Escalation level 1–3; escalating past 3 requires the owner |
| Internal note cannot be converted to a public reply (create a new reply instead — irreversibility prevents accidents) |
| Attachments ≤ 25 MB each, MIME-sniffed, virus-scanned (foundation §13) |
| CSAT accepted once per ticket, within 14 days of resolution |
| KB article: unique slug, published requires a category and a summary, body sanitised |
| Canned response merge fields validated against the available context |

## M9.11 Permission matrix

| Action | owner | admin | billing | support_l1 | support_l2 | sre | sales | readonly |
|---|---|---|---|---|---|---|---|---|
| View tickets | ✓ | ✓ | ▲ billing category | ✓ | ✓ | ▲ technical | ▲ own tenants | ✓ |
| Create ticket | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | — |
| Reply to customer | ✓ | ✓ | ▲ billing | ✓ | ✓ | ▲ technical | ▲ own | — |
| Internal note | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | — |
| Assign / reassign | ✓ | ✓ | — | ▲ to self | ✓ | ✓ | — | — |
| Change priority | ✓ | ✓ | — | ▲ raise only | ✓ | ✓ | — | — |
| Escalate | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | — |
| Resolve / close | ✓ | ✓ | ▲ billing | ✓ | ✓ | ✓ | — | — |
| Merge / split | ✓ | ✓ | — | — | ✓ | ✓ | — | — |
| Edit SLA policies | ✓ | ✓ | — | — | — | — | — | — |
| Publish KB article | ✓ | ✓ | — | — | ✓ | ✓ | — | — |
| View CSAT by agent | ✓ | ✓ | — | ▲ own | ▲ own | — | — | ✓ |

## M9.12 Notifications

**Customer:** ticket received (with the number and expected response time) · agent replied ·
status changed to pending-customer (we are waiting on you) · resolved with a summary · CSAT
request 1 hour after resolution · reopened confirmation.

**Operators:** new P1 (on-call, push + SMS + email, immediately) · assigned to you · customer
replied on your ticket · SLA at 75% (at-risk) and breached (agent + lead) · escalated to you ·
mention in an internal note · ticket unassigned for 30 minutes · queue depth above threshold
(lead) · CSAT score of 1 or 2 (lead + owner).

## M9.13 Automation rules

| Trigger | Action |
|---|---|
| Ticket created | assign SLA policy from the tenant's plan; compute due times; auto-assign by category rule; suggest KB articles |
| Inbound email with a ticket number in the subject/headers | threaded onto the existing ticket; otherwise a new one |
| Agent replies | `first_responded_at` set if unset; status → open |
| Status → `pending_customer` | SLA paused (if the policy says so) |
| Customer replies | SLA resumed; status → open; assignee notified |
| Every minute | `refresh_sla_states()`; at 75% → `at_risk`; past due → `breached` + notify |
| No response for 5 days on `pending_customer` | auto-reminder; after 10 days auto-resolve with a note |
| Resolved | CSAT survey after 1 hour; auto-close after 7 days |
| Reopened within 7 days of closure | reuses the same ticket, increments `reopened_count`, alerts the lead |
| P1 created | page the on-call, create an incident (§M11) if severity = outage |
| Ticket mentions a known error signature | link the matching incident automatically |
| KB article helpful-ratio below 40% after 50 votes | flagged for review |

## M9.14 Reports

Volume by day/category/plan/channel · first-response and resolution time (median, p90) against
SLA · SLA compliance and breach reasons · agent performance (handled, FRT, CSAT, reopen rate) ·
CSAT trend and verbatims · top issue categories driving contact (the product-improvement list) ·
tickets per 100 tenants by plan (support cost per segment) · KB deflection (searches that ended
without a ticket) · escalation rate · backlog ageing.

## M9.15 Dashboard widgets

`kpi.open_tickets` `kpi.unassigned` `kpi.breached` `kpi.frt_median` `kpi.csat` ·
`chart.ticket_volume` `chart.sla_compliance` · `list.my_tickets` `list.at_risk_tickets`
`list.p1_tickets` · `panel.agent_workload`.

## M9.16 Edge cases

| Case | Handling |
|---|---|
| Internal note nearly sent to the customer | two distinct composers, colour-coded, explicit recipient line, and a confirm-on-first-use per agent |
| Email loop (auto-responder replies to our reply) | detect `Auto-Submitted` / `Precedence: bulk` headers and identical bodies; suppress after 3 |
| Ticket from an unknown email | created with `school_id` null and a "match tenant" action; matched by domain suggestion |
| Tenant purged with open tickets | tickets retained with denormalised requester details; `school_id` set null |
| SLA across a weekend | business-hours arithmetic with the tenant's calendar and holidays; a Friday-18:00 P3 is not breached by Monday morning |
| Timezone: agent in IST, tenant in Dubai | due times stored in UTC, displayed in the viewer's timezone with the tenant's timezone shown alongside |
| Agent goes on leave | out-of-office flag reassigns their at-risk tickets automatically |
| Duplicate tickets from one incident | merge with one canonical ticket; all requesters notified from the merged thread |
| Customer replies to a closed ticket | reopens if within 7 days, otherwise creates a linked new ticket |
| P1 raised at 03:00 | on-call rotation paged regardless of business hours; SLA for P1 is always 24×7 |
| Attachment containing student PII | stored in the private support bucket, access-logged, purged with the ticket per retention policy |
| Agent needs tenant data | impersonation (§M10), linked to the ticket, time-boxed, always audited |

## M9.17 Error handling

| Code | Cause | UI |
|---|---|---|
| `EO_TICKET_MERGE_MISMATCH` | different tenants | blocks with an explanation |
| `EO_TICKET_CLOSED` | replying to a closed ticket | offers reopen or new-linked-ticket |
| `EO_SLA_POLICY_MISSING` | no policy for the plan | falls back to default, warns the lead |
| `EO_ATTACHMENT_REJECTED` | size/type/virus | inline with the reason |
| `EO_RESOLUTION_INCOMPLETE` | missing code or summary | field errors |
| `EO_EMAIL_THREAD_FAILED` | inbound parse failure | ticket still created, raw email attached, flagged for manual triage — never dropped |

## M9.18 Acceptance criteria

- [ ] A ticket created in-app, by email, and by an operator all land in one queue with identical fields.
- [ ] SLA due times respect business hours, holidays and the tenant's timezone, verified against hand-worked weekend and holiday cases.
- [ ] Pausing on `pending_customer` and resuming on reply produces an honest elapsed time (pause accumulated in `sla_paused_ms`).
- [ ] An internal note is never delivered to a customer — proven by an outbound-message test asserting zero sends for `is_internal = true`.
- [ ] The tenant context panel loads in under 300 ms and shows plan, usage, billing state, recent errors and recent changes.
- [ ] P1 creation pages the on-call within 60 seconds and opens an incident when severity is `outage`.
- [ ] Inbound email replies thread onto the correct ticket via `email_message_id`, including forwarded chains.
- [ ] Merging three duplicate tickets notifies all requesters once and leaves one canonical thread.
- [ ] CSAT is collected once per resolution and reportable by agent, plan and category.
- [ ] KB search returns relevant articles for an agent and for a customer, respecting the `audience` field.

## M9.19 Future enhancements

Live chat with typing indicators and co-browsing · AI draft replies from KB + ticket history
(agent-reviewed, never auto-sent) · AI ticket triage (category, priority, sentiment) · customer
support portal with ticket history inside the tenant app · community forum · proactive support
(open a ticket when we detect a tenant's error spike before they notice) · Slack/Teams
integration for escalation · voice channel with call recording · multilingual auto-translation ·
per-tenant dedicated CSM view.

## M9.20 Folder structure

```
src/app/(super)/support/
├── tickets/ page.tsx new/page.tsx [ticketId]/page.tsx
├── sla/ page.tsx [policyId]/page.tsx
├── knowledge-base/ page.tsx [articleId]/page.tsx categories/
├── canned-responses/page.tsx
└── reports/page.tsx

src/features/platform/support/
├── schema.ts types.ts constants.ts permissions.ts
├── queries.ts      listTickets, getTicket, getTenantContext, searchKb, suggestArticles
├── actions.ts      reply, note, assign, escalate, resolve, merge, split, macros
├── sla.ts          business-hours arithmetic client + state machine
├── email-intake.ts inbound parsing, threading, loop detection
├── macros.ts
├── widgets.ts
└── components/
    ├── ticket-queue.tsx ticket-list.tsx ticket-row.tsx sla-countdown.tsx
    ├── ticket-thread.tsx message-bubble.tsx internal-note-composer.tsx reply-composer.tsx
    ├── tenant-context-panel.tsx assign-picker.tsx escalate-dialog.tsx resolve-dialog.tsx
    ├── canned-response-picker.tsx kb-suggest-panel.tsx merge-dialog.tsx
    ├── sla-policy-editor.tsx business-hours-editor.tsx
    └── kb-article-editor.tsx kb-category-tree.tsx article-feedback.tsx

supabase/functions/platform-support/   email intake webhook, SLA sweep, CSAT dispatch
supabase/migrations/0040_platform_support.sql
```
