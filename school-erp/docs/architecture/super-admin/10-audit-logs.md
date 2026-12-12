# M10 — Audit Logs, Impersonation & Rollback

## M10.1 Business requirements

| # | Requirement |
|---|---|
| BR-1 | Every state-changing action in the console is logged with who, when, where, what changed (old → new), from which IP, browser, device and approximate location. |
| BR-2 | Audit is append-only and tamper-evident. No operator — including the owner — can alter or delete a row. |
| BR-3 | Cross-tenant **reads** are logged too, not just writes. Looking at a school's data is an event (ADR-P3). |
| BR-4 | Impersonation is a first-class object: requested, approved where required, time-boxed, visibly banner-marked, fully recorded, and revocable mid-session. |
| BR-5 | Selected actions are reversible from the audit entry itself — one-click rollback with a preview. |
| BR-6 | An operator's full session history is reconstructable for an investigation. |
| BR-7 | Audit is retained for the platform's lifetime, exportable, and streamable to an external SIEM. |
| BR-8 | Writing audit must never fail a legitimate operation. |

## M10.2 Functional requirements

Unified audit stream with filters (actor, action, entity, tenant, date, IP, severity) · field-level
diff viewer · rollback for supported entity types with a preview and a re-audit · impersonation
request/approve/start/end/kill flow with a live session list · access log of cross-tenant reads ·
operator activity timeline · anomaly detection rules · export (CSV/JSON) and SIEM streaming ·
retention and legal hold · integrity verification (hash chain) · saved investigations.

## M10.3 User stories

| As a | I want | So that |
|---|---|---|
| Owner | to see everything an operator did in a session | I can investigate a mistake or a suspicion |
| Compliance officer | proof that audit cannot be edited | our attestation is defensible |
| Support lead | impersonation limited to 30 minutes and always visible to the school | customers trust us with access |
| Operator | to undo a mis-click (wrong plan assigned) from the audit entry | a mistake takes seconds to fix, not a support escalation |
| School admin (indirect) | to see when a vendor operator accessed my data | I have transparency over my tenant |
| Security engineer | audit streamed to our SIEM | platform events join our wider detection |
| Owner | an alert when someone views 200 tenants in an hour | exfiltration is noticed |

## M10.4 UI wireframe description

**Audit stream**

```
Filters: [Actor ▾][Action ▾][Entity ▾][Tenant ▾][Severity ▾][Date ▾][IP]   [Export][Stream ●]
┌──────────────────────────────────────────────────────────────────────────────┐
│ 14:22:07  Priya Nair (support_l2)   impersonation.start                      │
│           DPS Vasant Kunj · ticket #4821 · 30 min · 103.21.x.x · Chrome/macOS │
│           Mumbai, IN                                    [View session ▸]     │
├──────────────────────────────────────────────────────────────────────────────┤
│ 14:19:44  Ravi Kumar (billing)      invoice.void         INV/2026-27/000481  │
│           Sunrise Public · reason "duplicate"                                │
│           ▸ status: open → void                             [Rollback]       │
├──────────────────────────────────────────────────────────────────────────────┤
│ 14:02:10  System                    tenant.suspend        Green Valley       │
│           automatic · dunning step 5 · invoice 21 days overdue               │
└──────────────────────────────────────────────────────────────────────────────┘
```

**Detail drawer** — actor card (name, role, avatar, session, IP, UA parsed, geo), entity card
(type, id, link), a two-column before/after diff with changed keys highlighted, related events
from the same request id, and a `Rollback` button when the action is reversible.

**Impersonation console**

```
┌ Active impersonation sessions (2) ───────────────────────────────────────┐
│ Priya → DPS Vasant Kunj    started 14:22  ends 14:52  ticket #4821 [Kill]│
│ Ravi  → Sunrise Public     started 14:40  ends 15:10  ticket #4818 [Kill]│
└──────────────────────────────────────────────────────────────────────────┘
```

And inside the tenant app during impersonation, a **persistent amber bar** that cannot be dismissed:

```
⚠ Edu Orbiq Support (Priya Nair) is viewing this account · 27:14 remaining · read-only · [End]
```

The school's own admins see the same bar. Transparency is the control that makes impersonation
acceptable.

## M10.5 Navigation flow

```
/audit ──┬ row → detail drawer → [Rollback] → preview diff → confirm → new audit entry
         ├ actor click → /operators/[id]/activity  (that operator's full timeline)
         ├ tenant click → /tenants/[id]/audit      (that tenant's platform-side history)
         ├ [Export] → §M12 report run
         └ /audit/impersonations → active + historical sessions → session replay of actions

Impersonation start (from a ticket or tenant page)
   → reason + ticket link + duration (≤ 60 min) + scope (read-only | read-write)
   → approval if the role requires it (L1 → L2/owner)
   → token minted → banner in tenant app → every action tagged with the impersonation id
   → auto-end at expiry, or manual end, or killed by an owner
```

## M10.6 Database tables

```sql
create table if not exists platform.audit_logs (
  id            bigint generated always as identity primary key,
  request_id    uuid,                     -- correlates all events from one request
  actor_kind    text not null default 'operator'
                  check (actor_kind in ('operator','system','tenant_user','api_key')),
  operator_id   uuid references platform.operators(id) on delete set null,
  actor_name    text, actor_role text, actor_email text,   -- denormalised, survives deletion
  impersonation_id uuid,                  -- set when the action happened while impersonating
  action        text not null,            -- 'tenant.suspend' | 'invoice.void' | 'flag.kill'
  severity      text not null default 'info'
                  check (severity in ('info','notice','warning','critical')),
  entity_type   text not null, entity_id uuid, entity_label text,
  school_id     uuid references public.schools(id) on delete set null,
  before        jsonb, after jsonb,       -- only the keys that differ; secrets as '***'
  summary       text,
  reason        text,
  is_reversible boolean not null default false,
  reverted_by_id bigint,                  -- the audit row that reverted this one
  ip_address    inet, user_agent text,
  device        text, browser text, os text,
  geo_country   char(2), geo_region text, geo_city text,
  api_key_id    uuid,
  prev_hash     text,                     -- hash chain over the previous row
  row_hash      text,                     -- sha256(id||actor||action||entity||before||after||prev_hash)
  created_at    timestamptz not null default now()
);
create index if not exists idx_audit_created on platform.audit_logs(created_at desc);
create index if not exists idx_audit_actor on platform.audit_logs(operator_id, created_at desc);
create index if not exists idx_audit_entity on platform.audit_logs(entity_type, entity_id, created_at desc);
create index if not exists idx_audit_school on platform.audit_logs(school_id, created_at desc);
create index if not exists idx_audit_action on platform.audit_logs(action, created_at desc);
create index if not exists idx_audit_request on platform.audit_logs(request_id);
create index if not exists idx_audit_critical
  on platform.audit_logs(created_at desc) where severity = 'critical';

-- Tamper protection: no update, no delete, ever.
revoke update, delete on platform.audit_logs from authenticated, anon;
create or replace function platform.audit_immutable()
returns trigger language plpgsql as $$
begin
  raise exception 'EO_AUDIT_IMMUTABLE: audit entries cannot be modified or removed';
end $$;
drop trigger if exists trg_audit_immutable on platform.audit_logs;
create trigger trg_audit_immutable before update or delete on platform.audit_logs
  for each row execute function platform.audit_immutable();

-- Hash chain, maintained on insert.
create or replace function platform.audit_chain()
returns trigger language plpgsql as $$
declare v_prev text;
begin
  select row_hash into v_prev from platform.audit_logs order by id desc limit 1;
  new.prev_hash := coalesce(v_prev, repeat('0', 64));
  new.row_hash := encode(digest(
    coalesce(new.actor_name,'') || '|' || new.action || '|' ||
    coalesce(new.entity_type,'') || '|' || coalesce(new.entity_id::text,'') || '|' ||
    coalesce(new.before::text,'') || '|' || coalesce(new.after::text,'') || '|' ||
    new.prev_hash, 'sha256'), 'hex');
  return new;
end $$;
create trigger trg_audit_chain before insert on platform.audit_logs
  for each row execute function platform.audit_chain();

create table if not exists platform.impersonations (
  id            uuid primary key default gen_random_uuid(),
  operator_id   uuid not null references platform.operators(id) on delete restrict,
  school_id     uuid not null references public.schools(id) on delete cascade,
  target_profile_id uuid,                 -- which tenant user is being impersonated
  reason        text not null,
  ticket_id     uuid references platform.tickets(id) on delete set null,
  scope         text not null default 'read_only' check (scope in ('read_only','read_write')),
  status        text not null default 'requested'
                  check (status in ('requested','approved','active','ended','expired','killed','denied')),
  approved_by   uuid references platform.operators(id) on delete set null,
  approved_at   timestamptz,
  started_at    timestamptz, ends_at timestamptz, ended_at timestamptz,
  ended_reason  text,
  killed_by     uuid references platform.operators(id) on delete set null,
  token_jti     text unique,              -- the JWT id, revocable
  action_count  integer not null default 0,
  ip_address    inet, user_agent text,
  created_at    timestamptz not null default now()
);
create index if not exists idx_impersonations_active
  on platform.impersonations(ends_at) where status = 'active';
create index if not exists idx_impersonations_school
  on platform.impersonations(school_id, created_at desc);
create index if not exists idx_impersonations_operator
  on platform.impersonations(operator_id, created_at desc);

-- What can be rolled back, and how.
create table if not exists platform.rollback_handlers (
  action       text primary key,          -- 'tenant.suspend'
  handler      text not null,             -- the server-side function name
  window_hours integer not null default 72,
  requires_role text not null default 'admin',
  description  text
);

create table if not exists platform.rollbacks (
  id            uuid primary key default gen_random_uuid(),
  audit_log_id  bigint not null,
  operator_id   uuid references platform.operators(id) on delete set null,
  reason        text not null,
  preview       jsonb not null default '{}'::jsonb,
  status        text not null default 'pending'
                  check (status in ('pending','applied','failed','rejected')),
  error         text,
  applied_at    timestamptz,
  created_at    timestamptz not null default now()
);

-- Anomaly rules (mass reads, off-hours activity, unusual geography).
create table if not exists platform.audit_alerts (
  id          uuid primary key default gen_random_uuid(),
  rule_key    text not null,
  operator_id uuid references platform.operators(id) on delete set null,
  window_start timestamptz not null, window_end timestamptz not null,
  observed    numeric not null, threshold numeric not null,
  detail      jsonb not null default '{}'::jsonb,
  status      text not null default 'open' check (status in ('open','reviewed','dismissed','escalated')),
  reviewed_by uuid references platform.operators(id) on delete set null,
  reviewed_at timestamptz, review_note text,
  created_at  timestamptz not null default now()
);
```

`platform.access_logs` (defined in §M2) covers cross-tenant **reads**; `audit_logs` covers
**writes**. Keeping them apart keeps the audit table small enough to stay fast, which is the same
reasoning the tenant-side foundation uses for `audit_logs` vs `activity_logs` ✅.

## M10.7 Relationships

```
platform.operators   1──N platform.audit_logs        set null (denormalised actor survives)
platform.audit_logs  1──1 platform.audit_logs        reverted_by_id
platform.audit_logs  1──N platform.rollbacks
platform.impersonations 1──N platform.audit_logs     via impersonation_id
platform.impersonations N──1 platform.tickets (§M9)  set null
public.schools 1──N platform.audit_logs / access_logs / impersonations
platform.audit_logs ──→ SIEM sink (outbound stream, no FK)
```

## M10.8 Indexes

Inline. Six access patterns, six indexes: chronological stream, by actor, by entity, by tenant,
by action, by request. `idx_audit_critical` (partial) serves the security dashboard. The table is
**partitioned by month** (`create table … partition by range (created_at)`) from day one — audit
is the fastest-growing table in the platform and retrofitting partitioning to a 500M-row table is
painful. Partitions older than 12 months are moved to compressed storage and remain queryable.

## M10.9 API design

```ts
listAudit(filter: AuditFilter, page): Promise<Paged<AuditRow>>
getAuditEntry(id): Promise<AuditDetail>          // includes correlated request events
getEntityHistory(entityType, entityId): Promise<AuditRow[]>
getOperatorActivity(operatorId, range): Promise<AuditRow[]>
exportAudit(filter, format): ActionResult<{ runId }>
verifyAuditIntegrity(from, to): Promise<{ ok: boolean; brokenAtId?: number }>

// Rollback
previewRollback(auditLogId): Promise<RollbackPreview>
applyRollback(auditLogId, reason): ActionResult<void>

// Impersonation
requestImpersonation(input: { schoolId; reason; ticketId?; minutes; scope }): ActionResult<{ id; needsApproval }>
approveImpersonation(id) / denyImpersonation(id, reason): ActionResult<void>
startImpersonation(id): ActionResult<{ url: string }>       // mints the scoped token
endImpersonation(id): ActionResult<void>
killImpersonation(id, reason): ActionResult<void>           // owner, mid-session
listActiveImpersonations(): Promise<ImpersonationRow[]>

// Alerts
listAuditAlerts(status) / reviewAuditAlert(id, note, outcome)
```

Server helper, used by **every** console mutation:

```ts
withPlatformAudit({ action, entityType, entityId, label, before, severity, reversible },
                  run: () => Promise<T>): Promise<T>
```

`withPlatformAudit` is wired into the console's action factory, so auditing is the default and
opting out requires an explicit `audit: false` with a written justification — the same lesson the
tenant-side foundation learned when `log_audit` was left as an opt-in call (§10 of the tenant
blueprint). It also catches its own failures: audit-write errors are logged and alerted, never
propagated into the business result (BR-8).

## M10.10 Validation rules

| Rule |
|---|
| `action` must match `^[a-z_]+\.[a-z_]+$` and exist in the action registry |
| `before`/`after` contain only differing keys; values matching a secret pattern are replaced with `***` before insert |
| Impersonation: reason ≥ 20 chars; duration ≤ 60 minutes (≤ 30 for L1); a ticket link required for support roles |
| Impersonation of an operator account, or of a tenant while `read_write` without approval, is refused |
| Rollback: within the handler's `window_hours`, entity still exists, no conflicting change since, operator holds `requires_role` |
| Rollback of a rollback is allowed (it is just another action) but chains beyond depth 3 require the owner |
| Export of more than 10,000 rows requires the owner and is itself audited |
| Retention/legal-hold changes require the owner and two-person approval |

## M10.11 Permission matrix

| Action | owner | admin | billing | support_l1 | support_l2 | sre | sales | readonly |
|---|---|---|---|---|---|---|---|---|
| View audit stream | ✓ | ✓ | ▲ billing actions | ▲ own actions | ▲ own + support | ▲ ops actions | ▲ own | ✓ |
| View any operator's activity | ✓ | ✓ | — | — | — | — | — | ✓ |
| View diffs incl. sensitive fields | ✓ | ▲ | — | — | — | — | — | — |
| Export audit | ✓ | ▲ ≤10k | — | — | — | — | — | ▲ ≤1k |
| Verify integrity | ✓ | ✓ | — | — | — | ✓ | — | ✓ |
| Preview rollback | ✓ | ✓ | ▲ billing | — | ✓ | ✓ | — | — |
| Apply rollback | ✓ | ✓ | ▲ billing, ≤24 h | — | ▲ approval | ▲ ops | — | — |
| Request impersonation | ✓ | ✓ | — | ✓ | ✓ | ▲ read-only | — | — |
| Approve impersonation | ✓ | ✓ | — | — | ✓ | — | — | — |
| Kill an active session | ✓ | ✓ | — | — | — | ✓ | — | — |
| Review anomaly alerts | ✓ | ✓ | — | — | — | ✓ | — | ✓ |
| Change retention / legal hold | ✓ (+2nd approver) | — | — | — | — | — | — | — |

## M10.12 Notifications

**Operators:** impersonation requested (approver) · approved/denied (requester) · started
(owner, always — no exceptions) · session killed · anomaly alert raised (owner + security) ·
critical-severity action performed (owner) · audit integrity check failed (owner + SRE,
immediately — this means either a bug or tampering) · rollback applied (owner) · mass export.

**Tenant:** an operator accessed your account (configurable per tenant, default on for
`read_write`, digest for read-only) · with the reason and duration · an impersonation session
started and ended. Enterprise tenants can require *pre-approval* by a school admin before any
impersonation — a contractual feature worth having.

## M10.13 Automation rules

| Trigger | Action |
|---|---|
| Every console mutation | `withPlatformAudit` writes the entry with request correlation |
| Every cross-tenant read | `access_logs` row (§M2) |
| Impersonation `ends_at` | session auto-ended, token revoked, banner disappears, summary emailed to the tenant |
| Every 5 minutes | expire overdue impersonations; alert on any that ran to expiry rather than being ended |
| Hourly | anomaly rules: >100 tenant reads/hour, >50 exports/day, activity outside the operator's usual hours or geography, first login from a new country |
| Nightly | audit integrity verification over the last 24 hours; alert on a broken chain |
| Nightly | stream new entries to the SIEM sink; retry on failure with backoff |
| Monthly | create the next partition; archive partitions older than 12 months |
| Retention expiry | rows outside retention are archived, never silently deleted, and legal holds override retention |

## M10.14 Reports

Operator activity summary (actions by type, by tenant, by hour) · impersonation report (count,
duration, reason distribution, per tenant, per operator) · access report per tenant — the one a
customer's compliance team asks for · critical-action log · rollback usage · anomaly alert
history and outcomes · integrity verification history · audit volume trend.

## M10.15 Dashboard widgets

`kpi.actions_today` `kpi.critical_actions` `kpi.active_impersonations` `kpi.open_anomalies` ·
`list.recent_activity` `list.critical_events` `list.active_impersonations` (with countdowns and
kill buttons) · `panel.integrity_status` (last verification, chain state).

## M10.16 Edge cases

| Case | Handling |
|---|---|
| Audit write fails (DB pressure) | operation succeeds, failure is logged to stderr with the payload and alerted; a reconciliation job replays from the application log |
| Operator deleted after acting | actor fields denormalised at write time; the trail is unaffected |
| Rollback conflicts with a later change | preview detects it and refuses, naming the conflicting entry |
| Rollback of an irreversible action (purge, email sent) | not offered; `is_reversible=false` at write time, and the UI explains why |
| Impersonation while the tenant is suspended | allowed read-only for support; write scope refused |
| Operator's session expires mid-impersonation | impersonation ends with the session, banner clears, event recorded |
| Two operators impersonating the same tenant | allowed, both banners shown, both recorded; the tenant sees two names |
| Impersonated actions in the tenant's own audit | tenant-side `audit_logs` ✅ records the *impersonated user* as actor plus an `impersonated_by` field, so the school sees the truth |
| Hash chain broken by a restore from backup | verification flags the boundary; a documented re-anchoring procedure records the gap rather than hiding it |
| Very large diff (bulk update of 800 tenants) | one entry with counts and a job reference, plus per-row detail in the job result — not 800 audit rows |
| Clock skew | `created_at` always from Postgres `now()`, never client-supplied |
| GDPR erasure request touching audit | audit is exempt as a legal record; personal identifiers in `after`/`before` are pseudonymised on request while the action record remains |

## M10.17 Error handling

| Code | Cause | UI |
|---|---|---|
| `EO_AUDIT_IMMUTABLE` | update/delete attempt | hard failure + security alert |
| `EO_ROLLBACK_WINDOW` | past the handler window | explains the window and the alternative |
| `EO_ROLLBACK_CONFLICT` | later change detected | shows the conflicting entry |
| `EO_ROLLBACK_UNSUPPORTED` | no handler | explains why the action is irreversible |
| `EO_IMPERSONATION_DENIED` | approval refused | reason shown to the requester |
| `EO_IMPERSONATION_EXPIRED` | token past `ends_at` | tenant app signs the session out cleanly |
| `EO_INTEGRITY_BROKEN` | chain mismatch | owner + SRE alert, banner on the audit screen, investigation runbook linked |

## M10.18 Acceptance criteria

- [ ] Every console mutation produces exactly one audit entry with actor, IP, UA, device, geo, and a field-level diff — verified by exercising every registered action.
- [ ] No role can update or delete an audit row through the API, the UI, or direct SQL.
- [ ] The hash chain verifies over 1M rows and a deliberately altered row is detected.
- [ ] Cross-tenant reads appear in `access_logs` with a reason for PII surfaces.
- [ ] Impersonation cannot start without a reason, expires automatically, shows an undismissable banner in the tenant app, and every action inside it carries the impersonation id.
- [ ] An owner can kill an active impersonation and the session dies within 5 seconds.
- [ ] Rollback restores the prior state for every registered handler, refuses on conflict, and is itself audited.
- [ ] Audit continues to write at 500 entries/second without affecting request latency (partitioned, async-batched where safe).
- [ ] Simulating an audit-write failure does not fail the business operation.
- [ ] A tenant compliance export lists every operator access to that tenant for a date range.

## M10.19 Future enhancements

Session replay (screen-level reconstruction of an impersonation) · write-once external anchoring
of the hash chain (daily root hash published to an immutable store) · behavioural baselining per
operator with ML anomaly scoring · customer-facing access transparency report inside the tenant
app · granular field-level rollback · four-eyes approval for any critical action · audit search by
value ("who set this tenant's plan to Enterprise?") · automatic incident creation from anomaly
clusters.

## M10.20 Folder structure

```
src/app/(super)/audit/
├── page.tsx                     the stream
├── [logId]/page.tsx             detail + diff + rollback
├── impersonations/ page.tsx [id]/page.tsx
├── alerts/page.tsx              anomaly review queue
└── integrity/page.tsx           verification history

src/features/platform/audit/
├── schema.ts types.ts constants.ts permissions.ts
├── queries.ts       listAudit, getEntry, entityHistory, operatorActivity, verifyIntegrity
├── actions.ts       export, rollback, impersonation lifecycle, alert review
├── registry.ts      the action catalogue (name, severity, reversible, handler)
├── diff.ts          before/after computation + secret redaction
├── rollback/        one handler per reversible action
├── impersonate.ts   token minting, scope enforcement, revocation
├── anomaly.ts       rule evaluation
├── widgets.ts
└── components/
    ├── audit-stream.tsx audit-row.tsx audit-filters.tsx audit-detail-drawer.tsx
    ├── diff-table.tsx actor-card.tsx geo-chip.tsx severity-badge.tsx
    ├── rollback-preview-dialog.tsx
    ├── impersonation-request-dialog.tsx impersonation-approval.tsx
    ├── active-sessions-panel.tsx impersonation-banner.tsx  (rendered in the TENANT app)
    └── integrity-panel.tsx anomaly-alert-table.tsx

src/lib/platform/audit.ts        withPlatformAudit wrapper (used by every console action)
src/lib/platform/impersonate.ts  token verification for the tenant app middleware
supabase/functions/platform-audit/  integrity check, SIEM stream, anomaly rules, partition roll
supabase/migrations/0041_platform_audit.sql
```
