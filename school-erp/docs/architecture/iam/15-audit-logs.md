# M15 — Audit Logs

> **Scope note.** Every module M1–M14 has a §19 declaring *what* it audits. This module owns the
> machinery those declarations land in: the write path, the immutability guarantee, the storage
> shape, retention, the reader, and export. It does not re-list per-module events — it makes the
> per-module lists enforceable.
>
> **This is the module that makes ADR-I8 true.** "Every mutation goes through one audited wrapper"
> is a slogan until something proves an unaudited mutation cannot compile.

---

## 1. Business Objective

Turn the audit trail from a log into **evidence**: complete because it cannot be bypassed, trusted
because it cannot be edited, and usable because an investigator can answer a question with it in
under a minute.

**What exists (verified 2026-08-02).** `public.audit_logs` with actor, entity, before/after JSONB
and a DB-side diff in `log_audit()`; `activity_logs` for non-mutating acts; `login_history`;
`user_devices`. The actor is stamped from `auth.uid()` inside the function, so a caller cannot forge
who acted — that part is genuinely good and stays.

**What is wrong with it as evidence:**

| Defect | Consequence |
|---|---|
| Writes are fire-and-forget (`console.error` on failure) | The trail is silently incomplete. Nothing knows how incomplete |
| Nothing prevents `update`/`delete` on `audit_logs` | An admin with SQL access can rewrite history and leave no trace |
| No sequence, no hash chain | A *deleted* row is undetectable. Absence of evidence looks identical to absence of the act |
| No `correlation_id` | A role change that cascaded to 400 users is 401 unrelated rows |
| Calls are opt-in per feature | Coverage is whatever each author remembered |
| No retention, no partitioning | One table grows forever; the seven-year row and yesterday's row compete for the same index |
| No export | Evidence that cannot leave the system is not evidence to an auditor |
| No read audit | "Who looked at this employee's Aadhaar?" is unanswerable |
| `entity_type` is free text | Filter dropdowns are populated by `select distinct` over an audit table (see `auditEntityTypes()`) |

**Value:** the difference between "we believe nobody changed that" and "here is proof, and here is
the proof that the proof is intact."

---

## 2. Functional Requirements

**FR-1 One write path.** All audit rows are written by `iam.write_audit()`, called from exactly one
application wrapper, `withAudit()`. No feature calls the RPC directly. Direct `insert` on the table
is revoked from every application role.

**FR-2 Non-bypassable coverage.** Every mutating server action is declared in a registry with its
audit event. A CI check fails the build when a server action exists with no declaration
(§18.6 companion). Coverage is a gate, not an aspiration.

**FR-3 Transactional write.** The audit row is written **in the same transaction as the mutation**.
If the mutation commits, the audit row committed. If the audit write fails, the mutation rolls back.
This reverses today's fire-and-forget behaviour and is the single most consequential change in this
module — see §21 EC-1 for why that trade is correct here and *wrong* for notifications (ADR-I11).

**FR-4 Append-only, enforced by the database.** `update` and `delete` are revoked from all roles
except the retention job's; a trigger raises on both regardless. The only legitimate mutation is
partition detach during retention.

**FR-5 Tamper evidence.** Each row carries a monotonic per-tenant sequence and
`row_hash = sha256(prev_hash || canonical(payload))`. A daily **anchor** row seals the chain and
records the count. Verification recomputes the chain and reports the first divergent sequence.

**FR-6 Correlation.** Every row carries `correlation_id` (one user act) and `request_id`. One act
that cascades to N rows is retrievable as one story, and the UI collapses it to one line with
"and 399 others".

**FR-7 Reason capture.** Configurable per event: some acts (permission grant, break-glass, document
download, salary field change) require a typed reason before they commit. The reason lives on the
audit row, not in a comment field the actor can edit later.

**FR-8 Read audit.** Reads of designated sensitive entities (M9 documents, biometric templates,
identity numbers, salary) are recorded. Only for the designated set — auditing every read is a
write-amplification disaster and produces a trail nobody reads.

**FR-9 Structured event vocabulary.** `event_key` is a dotted, registered constant
(`iam.employee.terminate`, `iam.role.permission.grant`). Free text is gone. The registry drives the
filter UI, the retention class, the reason requirement and the severity.

**FR-10 Retention and legal hold.** Per-class retention (security 7y, permission 7y, HR 7y,
operational 2y, read-audit 1y), monthly partitions, cold-storage export before drop, and a **legal
hold** that suspends deletion for a subject or date range.

**FR-11 Investigation reader.** Filter by actor, subject, entity, event, severity, date, IP,
correlation. A field-level diff viewer. A per-subject timeline. Saved searches. Everything scoped by
M4 — a department head sees their department's trail, not the tenant's.

**FR-12 Export, itself audited.** CSV/JSON/PDF with a manifest containing the row count, the chain
range and the verification result, so the export is self-proving. The export is an audited,
rate-limited, reason-required act.

**FR-13 Audit of the audit.** Reading, searching, exporting and verifying the trail are themselves
events (`iam.audit.*`), written to the same chain. An investigator's own activity is on the record.

**FR-14 Replay/rollback (bounded).** For entity types that opt in, the stored `before` snapshot can
be re-applied as a **new forward mutation** — never as a silent restore, always audited as
`iam.audit.revert` referencing the original row.

**FR-15 Anomaly signals.** Out-of-hours mass export, mass delete, first-time break-glass, permission
self-elevation, a chain verification failure — each raises a security event (M8) rather than waiting
for a human to notice.

**FR-16 No secrets, ever.** A redaction list is applied at write time inside the DB function:
password hashes, TOTP secrets, recovery codes, session/reset tokens, biometric templates, full
document numbers, API keys. Redaction happens *before* the hash is computed, so a redacted trail is
still verifiable.

---

## 3. User Stories

| # | As a… | I want… | So that… | Acceptance |
|---|---|---|---|---|
| US-1 | Auditor | proof the trail was not edited | my report is defensible | Chain verification with a first-divergence report |
| US-2 | Principal | to see everything one user did on a day | I can investigate a complaint | Actor + date filter, one timeline |
| US-3 | HR manager | to see who changed this employee's salary grade | payroll disputes end | Subject filter with field-level diff |
| US-4 | Security admin | who downloaded this employee's documents | DPDP demands it | Read audit on M9 entities |
| US-5 | Compliance officer | a signed export for a date range | the regulator gets evidence | Export with manifest + verification result |
| US-6 | Sysadmin | one role change to read as one act | I understand the blast radius | `correlation_id` grouping, "and N others" |
| US-7 | Auditor | a reason on every permission grant | intent is on the record | Reason required, stored on the row |
| US-8 | DPO | to delete an ex-employee's data but keep the audit | the law wants both | Subject erasure pseudonymises the actor label; the chain survives |
| US-9 | Legal | a hold on a subject's records | litigation is pending | Legal hold blocks retention deletion |
| US-10 | Ops engineer | the table not to grow unboundedly | queries stay fast at year five | Monthly partitions, retention drop |
| US-11 | HOD | only my department's trail | scope is real everywhere | RLS + M4 scope on read |
| US-12 | Security admin | an alert when someone exports 10k rows at 2am | exfiltration is caught | Anomaly rule → M8 event |
| US-13 | Admin | to revert a bad bulk edit | mistakes are recoverable | Bounded replay, audited as a new act |
| US-14 | Engineer | a failing build if I forget to audit | coverage is not a habit | CI registry check |

---

## 4. UI/UX Wireframe Description

**Audit Explorer** (`/settings/audit`) — three-pane, not a table dump.

```
┌───────────────────────────────────────────────────────────────────────────────┐
│ Audit trail                          [Verify chain ✓ 2026-08-02] [Export]     │
│ ┌──────────────┬──────────────────────────────────┬────────────────────────┐  │
│ │ FILTERS      │ EVENT STREAM                     │ DETAIL                 │  │
│ │              │                                  │                        │  │
│ │ Date         │ ● 14:32  Permission granted      │ iam.role.permission.   │  │
│ │ [Last 7d ▾]  │   R. Nair → Class Teacher        │   grant                │  │
│ │              │   +students.read · and 3 others  │ ─────────────────────  │  │
│ │ Actor        │   ⟶ affected 41 users            │ Actor   R. Nair (HR)   │  │
│ │ [Any ▾]      │                                  │ When    14:32:07 IST   │  │
│ │              │ ● 14:31  Employee terminated     │ IP      10.4.2.19      │  │
│ │ Subject      │   S. Kapoor · effective 31 Aug   │ Reason  "Board appr…"  │  │
│ │ [Any ▾]      │   ⚠ requires reason ✓            │ ─────────────────────  │  │
│ │              │                                  │ CHANGES                │  │
│ │ Event        │ ● 14:28  Document downloaded     │ permissions            │  │
│ │ [Any ▾]      │   Aadhaar · S. Kapoor            │  − students.read:dept  │  │
│ │  Identity 12 │   👁 read audit                  │  + students.read:all   │  │
│ │  Access   38 │                                  │ ─────────────────────  │  │
│ │  HR       61 │ ● 14:22  Sign-in failed ×3       │ CASCADE (41)           │  │
│ │              │   unknown@… · 203.0.113.9        │ 41 users recompiled    │  │
│ │ Severity     │   ⚠ security                     │ [View affected]        │  │
│ │ ☐ Critical   │                                  │ ─────────────────────  │  │
│ │ ☑ High       │            ⋮ load more           │ INTEGRITY              │  │
│ │              │                                  │ seq 148,203 ✓ chained  │  │
│ └──────────────┴──────────────────────────────────┴────────────────────────┘  │
└───────────────────────────────────────────────────────────────────────────────┘
```

Design decisions worth stating:

- **Stream, not grid.** A grid of 20 columns is how audit UIs become unused. The stream shows the
  sentence — *who did what to whom* — and the detail pane carries the forensics.
- **Cascades collapse.** A permission change affecting 41 users is one line with a count, not 41
  lines. The count is a link.
- **Integrity is visible, not buried.** The chain status sits in the header and on every row's
  detail. If verification fails, the header turns red and names the first divergent sequence.
- **Diffs are field-level and typed.** `− students.read:dept / + students.read:all`, not two blobs
  of JSON side by side. Raw JSON stays behind a disclosure for the one person who wants it.
- **Read events look different** (eye glyph, muted) so they never drown the mutations.
- **Empty state is a question, not a shrug**: "No events match. Try widening to 30 days, or clear
  the actor filter."

**Subject timeline** — the same stream filtered to one entity, rendered vertically with date
separators. This is the view HR actually opens ("what happened to this employee's record?").

**Verification panel** — run on demand or nightly; shows range, row count, anchor comparison, and
either a green seal or the first divergent sequence with its neighbours.

---

## 5. Navigation Flow

```
Settings → Audit trail
  ├── Events (default)      → row → detail pane → [View affected] → filtered stream
  │                                            → [Revert] → confirm + reason → new event
  ├── Sign-in history       → M6/M7 views, same shell
  ├── Read access           → sensitive-read events only
  ├── Integrity             → verify · anchors · last result
  └── Export                → range + scope + reason → job → download + manifest

Any entity page → "History" tab  → subject timeline (pre-filtered)
User detail (M2) → "Activity"    → actor timeline (pre-filtered)
Security centre (M8) → alert     → deep-link into the stream at the correlation_id
```

---

## 6. Screen List

| # | Screen | Route | Permission | Notes |
|---|---|---|---|---|
| S-1 | Audit explorer | `/settings/audit` | `iam.audit.read` | Scoped by M4 |
| S-2 | Event detail | pane / `?event=` | `iam.audit.read` | Deep-linkable |
| S-3 | Subject timeline | `?subject=` | `iam.audit.read` + entity read | Embedded as a tab too |
| S-4 | Read access log | `/settings/audit/access` | `iam.audit.read_access` | Separate grant |
| S-5 | Integrity | `/settings/audit/integrity` | `iam.audit.verify` | Verify + anchor history |
| S-6 | Export | dialog + `/settings/audit/exports` | `iam.audit.export` | Reason required |
| S-7 | Retention policy | `/settings/audit/retention` | `iam.audit.configure` | Classes, holds |
| S-8 | Event registry | `/settings/audit/events` | `iam.audit.configure` | Reason/severity per event |
| S-9 | Legal holds | `/settings/audit/holds` | `iam.audit.hold` | Create/release, audited |
| S-10 | Sign-in history | `/settings/audit/logins` | `iam.audit.read` | Existing, restyled |

---

## 7. Database Tables

```sql
-- ── Event registry: the vocabulary, and the policy attached to each term ────
create table iam.audit_events (
  event_key        text primary key,          -- 'iam.role.permission.grant'
  module           text not null,             -- 'M3'
  category         text not null,             -- identity|access|hr|security|config|data
  label            text not null,
  description      text,
  severity         text not null default 'info'
                     check (severity in ('info','notice','high','critical')),
  retention_class  text not null default 'operational'
                     check (retention_class in ('security','permission','hr','operational','read')),
  requires_reason  boolean not null default false,
  is_read_event    boolean not null default false,
  revertible       boolean not null default false,
  mandatory        boolean not null default true   -- cannot be disabled by a tenant
);

-- ── The trail. Partitioned monthly by occurred_at. ──────────────────────────
create table iam.audit_log (
  id               uuid not null default gen_random_uuid(),
  school_id        uuid,                      -- null = platform-level act
  seq              bigint not null,           -- per-tenant monotonic (see next_audit_seq)
  occurred_at      timestamptz not null default now(),

  event_key        text not null references iam.audit_events(event_key),
  severity         text not null,
  category         text not null,

  -- Who
  actor_id         uuid,                      -- profiles.id; null = system/job
  actor_label      text,                      -- denormalised name at time of act
  actor_role       text,
  on_behalf_of     uuid,                      -- impersonation (M7)
  actor_type       text not null default 'user'
                     check (actor_type in ('user','system','job','integration','platform')),

  -- What
  entity_type      text,
  entity_id        uuid,
  entity_label     text,                      -- name at time of act; survives deletion
  subject_id       uuid,                      -- the person affected, when not the entity

  -- Detail
  summary          text not null,             -- one rendered sentence
  changes          jsonb,                     -- {field: {from, to}} — redacted, diff-only
  context          jsonb not null default '{}'::jsonb,   -- non-PII extras
  reason           text,

  -- Provenance
  correlation_id   uuid not null,
  request_id       text,
  ip               inet,
  user_agent       text,
  session_id       uuid,
  source           text not null default 'web'
                     check (source in ('web','mobile','api','job','import','console')),

  -- Integrity
  prev_hash        bytea,
  row_hash         bytea not null,

  primary key (id, occurred_at)
) partition by range (occurred_at);

-- ── Per-tenant sequence counter (one row per tenant, updated in-txn) ────────
create table iam.audit_sequence (
  school_id  uuid primary key,
  last_seq   bigint not null default 0,
  last_hash  bytea
);

-- ── Daily seal. Written by a job; makes deletion detectable. ────────────────
create table iam.audit_anchors (
  school_id     uuid not null,
  anchor_date   date not null,
  first_seq     bigint not null,
  last_seq      bigint not null,
  row_count     bigint not null,
  chain_hash    bytea not null,
  sealed_at     timestamptz not null default now(),
  external_ref  text,                          -- optional off-site receipt
  primary key (school_id, anchor_date)
);

-- ── Read audit: same shape, separate table, cheaper indexes, shorter life ───
create table iam.audit_read_log (
  id            uuid not null default gen_random_uuid(),
  school_id     uuid not null,
  occurred_at   timestamptz not null default now(),
  actor_id      uuid not null,
  entity_type   text not null,
  entity_id     uuid,
  field_group   text,                          -- 'identity_number' | 'document' | 'salary'
  access_kind   text not null
                  check (access_kind in ('view','download','print','export','api')),
  purpose       text,
  ip            inet,
  correlation_id uuid,
  primary key (id, occurred_at)
) partition by range (occurred_at);

-- ── Retention policy per class, per tenant ──────────────────────────────────
create table iam.audit_retention (
  school_id       uuid not null,
  retention_class text not null,
  keep_months     int  not null check (keep_months between 1 and 120),
  archive_before_drop boolean not null default true,
  updated_by      uuid,
  updated_at      timestamptz not null default now(),
  primary key (school_id, retention_class)
);

-- ── Legal hold: suspends retention for a subject or a window ────────────────
create table iam.audit_holds (
  id           uuid primary key default gen_random_uuid(),
  school_id    uuid not null,
  reason       text not null,
  subject_id   uuid,
  entity_type  text,
  entity_id    uuid,
  from_date    date,
  to_date      date,
  placed_by    uuid not null,
  placed_at    timestamptz not null default now(),
  released_by  uuid,
  released_at  timestamptz,
  check (subject_id is not null or entity_id is not null or from_date is not null)
);

-- ── Export jobs, and their manifests ────────────────────────────────────────
create table iam.audit_exports (
  id            uuid primary key default gen_random_uuid(),
  school_id     uuid not null,
  requested_by  uuid not null,
  reason        text not null,
  filters       jsonb not null,
  format        text not null check (format in ('csv','json','pdf')),
  status        text not null default 'queued'
                  check (status in ('queued','running','ready','failed','expired')),
  row_count     bigint,
  seq_from      bigint,
  seq_to        bigint,
  verified      boolean,
  file_path     text,
  expires_at    timestamptz,
  created_at    timestamptz not null default now()
);
```

---

## 8. Relationships

```
iam.audit_events ──1:N──> iam.audit_log            (event_key, restrict delete)
profiles ─────────1:N──> iam.audit_log.actor_id   (NO fk — actor may be deleted; label survives)
iam.audit_log ────N:1──> correlation_id (self-group, not a table)
iam.audit_sequence 1:1── schools
iam.audit_anchors  N:1── schools                   (one per tenant per day)
iam.audit_holds    N:1── schools, profiles(subject)
iam.audit_exports  N:1── schools, profiles(requested_by)
```

**Why `actor_id` has no foreign key.** An audit row must outlive its actor. If a profile is deleted
(or hard-erased under DPDP), a FK would either block the deletion or cascade the evidence away.
Both are wrong. The row keeps `actor_id` as an opaque uuid plus `actor_label` captured at write
time, and erasure rewrites the *label* to `Erased user (a1b2…)` — a pseudonymisation, not a
deletion. Same reasoning for `entity_id`/`entity_label`.

---

## 9. Indexes

```sql
-- Partition-local, created on the template so each month inherits them.
create index on iam.audit_log (school_id, occurred_at desc);
create index on iam.audit_log (school_id, actor_id, occurred_at desc);
create index on iam.audit_log (school_id, entity_type, entity_id, occurred_at desc);
create index on iam.audit_log (school_id, subject_id, occurred_at desc)
  where subject_id is not null;
create index on iam.audit_log (correlation_id);
create index on iam.audit_log (school_id, event_key, occurred_at desc);
create index on iam.audit_log (school_id, severity, occurred_at desc)
  where severity in ('high','critical');          -- partial: the alert path only
create unique index on iam.audit_log (school_id, seq);
create index on iam.audit_log using gin (changes jsonb_path_ops);  -- field-level search
create index on iam.audit_log using gin (to_tsvector('simple', summary));

create index on iam.audit_read_log (school_id, entity_type, entity_id, occurred_at desc);
create index on iam.audit_read_log (school_id, actor_id, occurred_at desc);
```

**Index budget note.** Ten indexes on a write-heavy append-only table is a real insert cost. It is
paid deliberately: this table is written once per user act (tens per second at worst for a school)
and read under time pressure during an investigation. The partial index on
`severity in ('high','critical')` exists because the alerting path scans it every minute and must
not touch the info-level bulk. `entity_label`/`summary` full-text is `simple`, not `english` — audit
summaries are noun phrases and names, and stemming hurts.

---

## 10. Constraints

| # | Constraint | Enforced by |
|---|---|---|
| C-1 | No `update` on `audit_log` | Revoked grant + `before update` trigger raising `55000` |
| C-2 | No `delete` on `audit_log` | Revoked grant + trigger; retention uses `detach partition` + `drop` |
| C-3 | `seq` gapless and unique per tenant | Unique index + `next_audit_seq()` advancing under row lock |
| C-4 | `row_hash` matches recomputation | Verification job; mismatch → critical M8 event |
| C-5 | `prev_hash` equals prior row's `row_hash` | Same |
| C-6 | Mandatory events cannot be disabled | `audit_events.mandatory` checked in the registry writer |
| C-7 | `requires_reason` events reject empty reason | `check (not requires_reason or reason is not null)` via the write function |
| C-8 | Redaction applied before hashing | Inside `write_audit()`; unit-tested with a known secret |
| C-9 | Retention cannot drop a held range | Job joins `audit_holds` before detach; refuses if any overlap |
| C-10 | Export expires | `expires_at` default now()+7d; expired files purged and marked |
| C-11 | An anchor is written for every tenant every day | Monitoring alert on a missing anchor — a *missing* anchor is itself a signal |
| C-12 | `school_id` null only for `actor_type='platform'` | Check constraint |

---

## 11. API Design

| Method | Route | Purpose | Permission |
|---|---|---|---|
| GET | `/api/audit` | Filtered stream (keyset paged) | `iam.audit.read` |
| GET | `/api/audit/:id` | One event with cascade summary | `iam.audit.read` |
| GET | `/api/audit/correlation/:cid` | Full cascade | `iam.audit.read` |
| GET | `/api/audit/subject/:type/:id` | Subject timeline | `iam.audit.read` + entity read |
| GET | `/api/audit/access` | Read-audit stream | `iam.audit.read_access` |
| POST | `/api/audit/verify` | Verify a range | `iam.audit.verify` |
| POST | `/api/audit/export` | Queue an export | `iam.audit.export` |
| GET | `/api/audit/export/:id` | Status / signed download | `iam.audit.export` |
| GET | `/api/audit/events` | Registry (for filters) | `iam.audit.read` |
| PATCH | `/api/audit/events/:key` | Severity / reason / retention | `iam.audit.configure` |
| POST | `/api/audit/holds` | Place a hold | `iam.audit.hold` |
| DELETE | `/api/audit/holds/:id` | Release | `iam.audit.hold` |
| POST | `/api/audit/revert/:id` | Replay a `before` snapshot | `iam.audit.revert` + entity write |

**Paging is keyset, not offset.** `?before_seq=` descending. An offset page 400 over a partitioned
audit table is a sequential scan, and the data shifts under the reader while they page.

**There is no `POST /api/audit`.** Audit rows cannot be created over HTTP. The only writer is the
in-process wrapper inside a transaction. An HTTP write endpoint is an evidence-forging endpoint.

---

## 12. Server Actions

```
src/features/audit/
  actions.ts        listAuditPage · verifyChain · queueExport · placeHold · releaseHold
                    updateEventPolicy · revertEvent
  queries.ts        streamEvents · eventDetail · cascade · subjectTimeline
                    readAccess · integrityStatus · exportStatus
  write.ts          withAudit()  ← the only writer
  registry.ts       AUDIT_EVENTS — the typed catalogue (build-time constant)
  schema.ts         Zod: filters, export request, hold, revert, event policy
```

`withAudit()` is the contract:

```ts
export async function withAudit<T>(
  spec: AuditSpec,                       // event_key is a union of registry keys — typo = type error
  run: (tx: Tx, ctx: AuditContext) => Promise<T>,
): Promise<T>
```

It opens the transaction, runs the mutation, computes the diff from the snapshots the caller
declares, calls `iam.write_audit()` **in the same transaction**, and commits. `correlation_id` comes
from AsyncLocalStorage so nested `withAudit()` calls in one request share it automatically — that is
how a cascade becomes one story without every call site threading an id.

`AuditSpec['event']` is `keyof typeof AUDIT_EVENTS`, so an unregistered event does not compile, and
the CI check in FR-2 catches the inverse (a registered event nothing emits, or a server action with
no `withAudit` on its write path).

> **Note on the existing code.** `src/lib/audit.ts` stays as the *transitional* surface —
> `recordLogin()` in particular must remain callable without a session and outside a transaction,
> because a failed login has no session and must be recorded even when everything else fails. It is
> re-pointed at the new table but keeps its fire-and-forget semantics, deliberately: a failure to
> log a failed login must not prevent the login from being *rejected*.

---

## 13. Validation Rules

| Field | Rule | Message |
|---|---|---|
| `event_key` | Must exist in the registry | *Unknown audit event.* (500 — a bug, never user-facing) |
| `reason` | Required when `requires_reason`; 10–500 chars; not whitespace | *Give a reason (at least 10 characters) — this is recorded permanently.* |
| Export range | ≤ 366 days, ≤ 500,000 rows | *Narrow the range: exports are capped at one year and 500,000 rows.* |
| Export reason | Required, 10–500 | *State why this export is needed.* |
| Hold | At least one of subject/entity/date range | *A hold needs a subject, a record or a date range.* |
| Hold reason | Required, 10–1000 | *Record the legal basis for this hold.* |
| Filter dates | `from ≤ to`; `to` ≤ today | *Check the date range.* |
| Verify range | ≤ 2,000,000 rows per run | *Verify a narrower range, or use the nightly report.* |
| Revert | Event must be `revertible`; entity must still exist; actor needs entity write | *This change cannot be reverted automatically.* |
| Retention `keep_months` | Security/permission/HR ≥ 84 (7y) | *Statutory records must be kept for at least seven years.* |

---

## 14. Permission Matrix

| Permission | Super admin | School admin | Principal | HR manager | HOD | Teacher | Staff |
|---|:--:|:--:|:--:|:--:|:--:|:--:|:--:|
| `iam.audit.read` (tenant) | ✓ | ✓ | ✓ | dept | dept | own | own |
| `iam.audit.read_access` | ✓ | ✓ | ✓ | — | — | — | — |
| `iam.audit.verify` | ✓ | ✓ | — | — | — | — | — |
| `iam.audit.export` | ✓ | ✓ | ✓* | — | — | — | — |
| `iam.audit.configure` | ✓ | ✓ | — | — | — | — | — |
| `iam.audit.hold` | ✓ | ✓ | — | — | — | — | — |
| `iam.audit.revert` | ✓ | ✓ | — | — | — | — | — |
| `iam.audit.purge` | — | — | — | — | — | — | — |

`*` Principal export is scope-limited to their own tenant and requires a reason.

**`iam.audit.purge` is grantable to nobody.** It is not in any role template and the UI has no
control for it. Deletion happens only through the retention job, running as a dedicated database
role, subject to legal holds. This is the one permission whose *absence* is the design.

**Scope semantics.** `own` means `actor_id = me OR subject_id = me` — a staff member can see what
they did and what was done to them, which is both a transparency right under DPDP and the fastest
way an employee notices an unauthorised change to their own record.

---

## 15. Notifications

| Event | Recipients | Channel | Mandatory |
|---|---|---|---|
| `iam.audit.chain.broken` | Security admins, super admin | In-app + email + SMS | ✅ |
| `iam.audit.anchor.missing` | Ops | In-app + email | ✅ |
| `iam.audit.export.completed` | Requester | In-app + email (link, not file) | ✅ |
| `iam.audit.export.large` (>50k or out-of-hours) | Security admins | In-app + email | ✅ |
| `iam.audit.hold.placed` / `.released` | Compliance, super admin | In-app + email | ✅ |
| `iam.audit.revert.performed` | Entity owner, security admins | In-app + email | ✅ |
| `iam.audit.retention.executed` | Compliance | In-app, monthly digest | ☐ |
| `iam.audit.verify.failed` | Security admins | In-app + email + SMS | ✅ |

The export email carries a **link**, never the file. An audit extract emailed as an attachment is an
uncontrolled copy of the tenant's most sensitive dataset sitting in a mailbox forever.

---

## 16. Automation Rules

| # | Trigger | Action |
|---|---|---|
| A-1 | Daily 00:15 tenant-local | Seal yesterday into `audit_anchors`; alert on a missing seal |
| A-2 | Nightly | Verify the last 7 days' chain; on divergence → critical M8 event + lock exports |
| A-3 | Weekly | Full-chain verification against all anchors (sampled for large tenants) |
| A-4 | Monthly, 1st | Create next month's partition (3 months ahead, never just-in-time) |
| A-5 | Monthly | Retention pass: archive → verify archive → detach → drop; skip held ranges |
| A-6 | On export ready | Compute manifest incl. verification of the exported range |
| A-7 | Export > 50,000 rows, or 22:00–06:00 | Raise M8 anomaly; require a second approver for > 200,000 |
| A-8 | ≥ 5 `high`/`critical` events for one actor in 10 min | M8 anomaly: possible compromised account |
| A-9 | Self-elevation detected (`actor_id = subject_id` on a permission grant) | Immediate M8 critical, regardless of policy |
| A-10 | Export file older than `expires_at` | Purge file, mark `expired`, audit the purge |
| A-11 | Employee erasure (DPDP) | Pseudonymise labels in place via the archive-and-rewrite path (§21 EC-6) |

**A-4 creates partitions three months ahead, not on the first insert of the month.** A default
partition catching overflow is a silent correctness trap: rows land in `default`, the constraint
scan on the next attach fails, and the fix requires downtime. Three months of runway means the
create job can fail twice and nothing breaks.

---

## 17. Reports

| Report | Contents | Consumers |
|---|---|---|
| Access review | Every permission change in a period, grouped by grantee, with reasons | Auditor, Principal |
| Actor activity | One user's complete trail, all categories | Investigator, HR |
| Subject history | Everything done to one employee/user | HR, the employee |
| Sensitive-data access | Who viewed/downloaded identity docs, salary, biometrics | DPO |
| Break-glass usage | Every emergency-access act with justification and duration | Security, board |
| Failed-authorisation report | Denied attempts by user and resource — the best signal of a wrong role | Sysadmin |
| Integrity report | Verification runs, anchors, divergences, gaps | Auditor |
| Retention report | What was dropped, what was archived, what was held | Compliance |
| Coverage report | Registered events vs events actually emitted in 90 days | Engineering |

The **coverage report** is the one nobody asks for and everybody needs: a registered event that has
never fired in 90 days is either dead code or a broken write path, and you cannot tell which from
the trail alone.

---

## 18. Dashboard Widgets

| Widget | Content | Permission |
|---|---|---|
| Trail integrity | Green seal + last verification + chain length | `iam.audit.verify` |
| Today's activity | Count by category, sparkline vs 7-day average | `iam.audit.read` |
| High-severity feed | Last 5 `high`/`critical`, deep-linked | `iam.audit.read` |
| Permission changes (7d) | Count + top grantors | `iam.audit.read` |
| Sensitive reads (7d) | Count + top accessors | `iam.audit.read_access` |
| Pending exports | Queued/running with requester | `iam.audit.export` |
| Active legal holds | Count + oldest | `iam.audit.hold` |
| Storage & retention | Rows, size, next drop date | `iam.audit.configure` |

---

## 19. Audit Logs

Yes — this module audits itself, into the same chain.

| Event | Severity | Reason required |
|---|---|---|
| `iam.audit.exported` | high | ✅ |
| `iam.audit.searched` (only when filters name a specific subject) | info | — |
| `iam.audit.viewed_detail` (sensitive categories only) | info | — |
| `iam.audit.verified` | notice | — |
| `iam.audit.chain_divergence_detected` | critical | — |
| `iam.audit.retention_executed` | notice | — |
| `iam.audit.hold_placed` / `hold_released` | high | ✅ |
| `iam.audit.event_policy_changed` | high | ✅ |
| `iam.audit.revert` | high | ✅ |

**Deliberately not audited: every list view.** Auditing each page of the explorer would double the
table's write volume with events of no evidentiary value. Searches are recorded only when they
target a named subject — that is the act with privacy weight ("who has been looking up this
employee?"), and it is the one an investigator is asked about.

---

## 20. Activity Timeline

The timeline is the primary read model, in three orientations over one table:

- **By subject** — an entity's life: created, fields changed, permissions granted, terminated.
- **By actor** — a person's day, across every module.
- **By correlation** — one act and its full cascade, tree-rendered: the root act, then the derived
  writes (permission recompile, session revocation, notification dispatch) as children.

Rendering rule: a timeline entry is a **sentence** built from the event registry's label plus the
row's labels — "R. Nair granted *Class Teacher* the permission *students.read* at *all-school*
scope, affecting 41 users" — not a field dump. The registry owns the sentence templates so the
phrasing is consistent across 200 event types and translatable (M/localisation).

---

## 21. Edge Cases

**EC-1 The audit write fails.** The mutation rolls back and the user sees *"The change could not be
recorded and was not applied. Try again."* This is the opposite of today's behaviour and the
opposite of M14's notification rule, and both are correct: an unrecorded permission grant is a
security hole, whereas an unsent email about a password change is an inconvenience. The audit write
is a plain insert in an already-open transaction into a table with no foreign keys on the hot path —
its failure modes are disk-full and connection-lost, which are failing the mutation anyway.

**EC-2 The actor is deleted.** Labels survive; `actor_id` becomes a dangling uuid by design (§8).

**EC-3 A cascade produces 50,000 rows.** A tenant-wide permission change recompiles every user. We
do **not** write 50,000 audit rows: the root act is one row with `context.affected_count`, and the
recompile is one row referencing the same `correlation_id`. Per-user recompiles are derived state,
not independent decisions, and auditing derived state buries the decision that caused it.

**EC-4 Clock skew.** `occurred_at` is `now()` (transaction time, server clock). The chain's order is
`seq`, not time. If a server's clock moves backwards, timestamps look odd but the chain stays valid
and verification still works.

**EC-5 Concurrent writes.** `next_audit_seq()` takes a row lock on `audit_sequence` for the tenant.
That serialises audit writes per tenant — accepted, and measured: it caps a tenant at roughly a
thousand audited writes per second, which is two orders of magnitude above a school's peak. If a
tenant ever approaches it, the fix is per-day sub-chains, not removing the chain.

**EC-6 DPDP erasure request.** Audit rows cannot be edited or deleted — but pseudonymisation must be
possible. The procedure: archive the affected partitions, rewrite labels in the archive, re-import
into a new partition, re-anchor from that point, and record the whole operation as
`iam.audit.pseudonymised` with the legal basis. This is a controlled, audited break in the chain
with a documented reason, not a silent edit. Statutory retention (7 years for employment records)
overrides most erasure requests; the DPO decides, not the system.

**EC-7 Restoring from a backup.** A restore can rewind `audit_sequence` and orphan rows. The restore
runbook rebuilds the sequence from `max(seq)` and re-anchors. Verification will report the break —
which is correct, because it is one.

**EC-8 A tenant is deleted.** Trail retained under the platform's retention (not the tenant's), then
purged with the tenant per contract. Recorded in the platform audit.

**EC-9 Bulk import writes 5,000 rows.** One audit event for the import (`context.row_count`,
file hash, error count), not 5,000. The per-row detail belongs in the import job's result artefact,
which the audit row references.

**EC-10 System acts.** `actor_type='system'` with the job name in `actor_label`. Never attributed to
whoever's session happened to trigger the job.

**EC-11 The verification job itself is slow.** Full verification of a 10M-row tenant is minutes of
CPU. It runs weekly on a read replica, sampled by day for large tenants; the nightly 7-day check is
the fast path.

**EC-12 A partition is missing for `occurred_at`.** With A-4's three-month runway this shouldn't
happen; if it does, the insert fails, and therefore the *mutation* fails (EC-1). Loud is correct.

---

## 22. Error Handling

| Code | Situation | User sees | Server does |
|---|---|---|---|
| `AUDIT_WRITE_FAILED` | Insert failed | *The change could not be recorded and was not applied.* | Roll back; alert ops; count metric |
| `AUDIT_UNKNOWN_EVENT` | Unregistered key | Generic error | 500 + build-check failure ticket; this is a bug |
| `AUDIT_REASON_REQUIRED` | Missing reason | *This action needs a reason.* | Reject before the mutation |
| `AUDIT_EXPORT_TOO_LARGE` | Over cap | *Narrow the range…* | Reject with the actual count |
| `AUDIT_EXPORT_DENIED` | No permission / second approval pending | *This export needs approval from a security admin.* | Queue approval, notify |
| `AUDIT_CHAIN_DIVERGENCE` | Verification failed | *Integrity check failed — exports are paused.* | Critical M8 event; lock export; page security |
| `AUDIT_HOLD_ACTIVE` | Retention blocked | *Records under legal hold were kept.* | Skip, report |
| `AUDIT_NOT_REVERTIBLE` | Revert refused | *This change cannot be reverted automatically.* | Explain which entity type and why |
| `AUDIT_IMMUTABLE` | `update`/`delete` attempted | — (never a UI path) | Raise `55000`, log as critical: **someone tried** |

`AUDIT_IMMUTABLE` deserves emphasis: an attempted update on the audit table is not an error to be
handled, it is an **incident to be reported**. There is no legitimate code path that produces it.

---

## 23. Acceptance Criteria

- [ ] Every mutating server action is covered by `withAudit()`; the CI registry check fails the
      build otherwise, and is demonstrated failing on a deliberately unaudited action.
- [ ] `update` and `delete` on `iam.audit_log` are rejected for every application role — proven by a
      test that attempts both as each role and asserts `55000`.
- [ ] Deleting a row via a superuser connection is detected by verification, and the report names
      the first divergent sequence.
- [ ] A permission grant, an employee termination and a document download each require a reason, and
      the reason appears on the row.
- [ ] One role change affecting 41 users renders as one line with a working "41 affected" link.
- [ ] The 90-day explorer query returns in < 500 ms p95 at 5M rows.
- [ ] Export of 100,000 rows completes, and its manifest's verification result is `true`.
- [ ] An out-of-hours 60,000-row export raises an M8 anomaly.
- [ ] Retention drops a 3-year-old operational partition and **skips** a held one; both are audited.
- [ ] A staff user sees only events where they are actor or subject; an HOD sees their department;
      verified by test for each.
- [ ] Redaction: a `withAudit` call passing a password hash, TOTP secret and full Aadhaar produces a
      row containing none of them, and the row still verifies.
- [ ] Missing anchor for any tenant alerts within 2 hours.
- [ ] The audit explorer's own export is present in the trail with its reason.

---

## 24. Future Enhancements

| # | Enhancement | Why later |
|---|---|---|
| FE-1 | External anchoring (publish daily chain hash to an off-site WORM store or notary) | Makes tamper evidence resistant to a full DB compromise; needs an external dependency decision |
| FE-2 | SIEM streaming (Splunk/Sentinel/OpenSearch) | Enterprise buyers ask; needs a connector framework |
| FE-3 | Anomaly detection on behavioural baselines rather than fixed thresholds | Needs a corpus first |
| FE-4 | Cross-tenant platform trail for the super-admin console | Belongs to the platform schema, separate governance |
| FE-5 | Full replay: reconstruct any entity's state as of a timestamp | Requires complete `before` snapshots (we store diffs) |
| FE-6 | Auditor role with a time-boxed read-only tenant grant | Depends on M4 delegation windows |
| FE-7 | Natural-language search over the trail | After the structured reader is proven |

---

## 25. Next.js Folder Structure

```
src/app/(dashboard)/settings/audit/
  page.tsx                      Explorer (server) — streams, scoped
  audit-explorer.tsx            Client: filters, stream, detail pane
  event-detail.tsx              Diff renderer + cascade tree
  access/page.tsx               Read-audit stream
  integrity/page.tsx            Verify + anchor history
  exports/page.tsx              Export list + request dialog
  retention/page.tsx            Classes, holds
  events/page.tsx               Registry editor
  holds/page.tsx                Legal holds
  logins/page.tsx               Sign-in history (existing, restyled)

src/features/audit/
  write.ts registry.ts actions.ts queries.ts schema.ts
  diff.tsx                      Field-level diff rendering by type
  sentence.ts                   Registry templates → rendered summary
```

`schema.ts` is separate from `actions.ts` on purpose — the `'use server'` module may export only
async functions, and putting Zod schemas in it is exactly the defect that crashed `/settings/roles`
(00-README §0.6). Every module in this set follows the same split.

---

## 26. Supabase RLS Policies

```sql
alter table iam.audit_log enable row level security;

-- Read: tenant match AND M4 scope. No insert/update/delete policy exists at all,
-- which means none is permitted — the write path is security definer.
create policy audit_read on iam.audit_log
  for select using (
    school_id = (select iam.current_school_id())
    and (
      (select iam.has_permission('iam.audit.read', 'all'))
      or (
        (select iam.has_permission('iam.audit.read', 'department'))
        and entity_or_actor_in_scope(actor_id, subject_id)
      )
      or actor_id = (select auth.uid())
      or subject_id = (select auth.uid())
    )
  );

-- Immutability, belt and braces: policies alone are not enough because a
-- security-definer function could bypass them.
revoke insert, update, delete on iam.audit_log from authenticated, anon, service_role;

create or replace function iam.deny_audit_mutation() returns trigger
language plpgsql as $$
begin
  raise exception 'audit_log is append-only (attempted %)', tg_op
    using errcode = '55000';
end $$;

create trigger audit_log_no_update before update on iam.audit_log
  for each row execute function iam.deny_audit_mutation();
create trigger audit_log_no_delete before delete on iam.audit_log
  for each row execute function iam.deny_audit_mutation();
```

Note `(select ...)` around every function call — Postgres hoists these into an InitPlan evaluated
once per query instead of once per row. On an audit table that is the difference between a filter
scanning 100,000 rows in milliseconds and in seconds. Same pattern as every other RLS policy in this
set.

The retention job connects as a dedicated role that holds `drop`/`detach` on partitions but **not**
row-level `delete` — it removes whole months, never individual rows. There is no credential in the
system that can delete one audit row.

---

## 27. Performance Optimizations

1. **Monthly range partitions** — investigations touch recent data; a 90-day filter reads three
   partitions and never sees year-old rows.
2. **BRIN on `occurred_at`** per partition alongside the btree — audit rows are physically
   time-ordered, so BRIN gives near-free range pruning at a fraction of the size.
3. **Keyset paging** on `(school_id, seq desc)`.
4. **Partial index** on high/critical for the alerting scan.
5. **Diff-only `changes`** — `log_audit()` already stores only differing keys; keep that. Storing
   whole rows on both sides triples the table for no forensic gain.
6. **`context` is capped at 4 KB**; anything larger is a reference to an artefact.
7. **Read audit in its own table** with fewer indexes and a 1-year life, so high-volume view events
   never slow mutation audit.
8. **Verification on a read replica**, sampled for large tenants.
9. **Export streams** row-by-row to storage; never materialised in memory.
10. **The registry is a build-time constant** — filter dropdowns come from code, not from
    `select distinct entity_type` over the audit table (which is what `auditEntityTypes()` does
    today, and it will not survive 5M rows).
11. **`toast`-free stream updates** — the explorer polls with keyset `after_seq`, appending only new
    rows rather than refetching the page.

---

## 28. Mobile App API Requirements

| Endpoint | Purpose | Notes |
|---|---|---|
| `GET /m/audit/me` | My own activity | Always allowed; the DPDP transparency right |
| `GET /m/audit/subject/:id` | Subject timeline | Requires scope; used by HR app |
| `GET /m/audit/security` | High/critical feed | Push-linked from M8 alerts |
| `POST /m/audit/verify` | Trigger verification | Admin app only |

Mobile constraints: keyset paging with a 25-row default; `changes` omitted from list responses and
fetched per-event; no export from mobile at all — an audit extract on a phone is an
uncontrolled copy, and the feature exists on the web with a reason field for that reason. Push
notifications carry the event type and a deep link, never the event's content.

---

## Dependency Summary

| Depends on | For | Status |
|---|---|---|
| M4 permission engine | Scope on read | Specified (this phase) |
| M8 security | Anomaly events, break-glass, alerting | Specified (this phase) |
| M14 notifications | Delivery of audit alerts | Specified; **blocked on F5** |
| F4 file storage | Export artefacts | ⛔ Not built |
| Partitioning + `pg_cron` | Anchors, retention, partition creation | Available in Supabase |

**Blocking:** exports (FR-12) need F4; audit alert emails need F5. The trail itself, its
immutability, its chain and its reader have **no unbuilt dependency** and can ship in phase I-1 —
which matters, because every other module in this set writes to it.
