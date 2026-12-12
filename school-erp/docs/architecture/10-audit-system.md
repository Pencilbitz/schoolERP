# 10 — Audit System, Soft Delete & Version History

## 10.1 Business requirements

| # | Requirement |
|---|---|
| BR-1 | Every create, update, delete, approve, reject and restore on a business record is recorded with actor, time, and a field-level diff. |
| BR-2 | Deletion is reversible for a defined window. A receptionist deleting a student must not destroy fee history. |
| BR-3 | Any record shows "who changed what, when" on its own page — no admin console required. |
| BR-4 | A prior version can be inspected and restored. |
| BR-5 | Audit data is tamper-evident: no updates, no deletes, not even by a school admin. |
| BR-6 | Sign-in activity and permission changes are auditable independently of data changes (§03, §04). |
| BR-7 | Retention: audit for the tenant's lifetime; activity for 12 months; both exportable for a regulator. |
| BR-8 | Audit writing must never fail a legitimate business transaction. |

## 10.2 Current state

✅ `audit_logs` (actor denormalised, `changes` JSONB before/after, ip, user agent),
`activity_logs`, `login_history`, `user_devices`, and the writers `log_audit()`, `log_activity()`,
`record_login()`, `touch_device()`, `revoke_device()`. A settings screen exists at
`/settings/audit`, and `src/lib/audit.ts` wraps the RPC.

🟡 Audit is **opt-in per call site** — `makeCrudActions` does not emit it, so coverage is
partial and will silently rot.
⛔ Soft delete, restore, version history, retention jobs, tamper protection.

## 10.3 Three distinct logs — and why

| Log | Question it answers | Volume | Retention |
|---|---|---|---|
| `audit_logs` ✅ | "Who changed this record?" | one row per mutation | tenant lifetime |
| `activity_logs` ✅ | "What has been happening?" (views, exports, prints, logins, downloads) | high | 12 months |
| `record_versions` ➕ | "What did this record look like on 3 March?" | one row per version of versioned entities | 24 months / 20 versions |

Keeping them separate is what makes the audit table small enough to stay fast: a student profile
view is activity, not audit.

## 10.4 Database

```sql
-- Tamper protection: audit is append-only, even for admins.
revoke update, delete on public.audit_logs from authenticated;
create or replace function public.audit_immutable()
returns trigger language plpgsql as $$
begin
  raise exception 'EO_AUDIT_IMMUTABLE: audit rows cannot be modified';
end $$;
drop trigger if exists trg_audit_no_update on public.audit_logs;
create trigger trg_audit_no_update before update or delete on public.audit_logs
  for each row execute function public.audit_immutable();

-- Soft delete convention. Applied to every business table (not to logs, not to settings).
alter table public.<t> add column if not exists deleted_at timestamptz;
alter table public.<t> add column if not exists deleted_by uuid references public.profiles(id) on delete set null;
create index if not exists idx_<t>_active on public.<t>(school_id) where deleted_at is null;
-- Uniqueness must ignore deleted rows:
drop index if exists idx_<t>_code;
create unique index if not exists idx_<t>_code
  on public.<t>(school_id, code) where deleted_at is null;

-- Version history for entities that need point-in-time reconstruction.
create table if not exists public.record_versions (
  id           uuid primary key default gen_random_uuid(),
  school_id    uuid not null references public.schools(id) on delete cascade,
  entity_type  text not null,
  entity_id    uuid not null,
  version      integer not null,
  snapshot     jsonb not null,            -- the full row at this version
  changed_by   uuid references public.profiles(id) on delete set null,
  changed_at   timestamptz not null default now(),
  reason       text,
  unique (entity_type, entity_id, version)
);
create index if not exists idx_record_versions_entity
  on public.record_versions(entity_type, entity_id, version desc);
create index if not exists idx_record_versions_school
  on public.record_versions(school_id, changed_at desc);

-- Generic soft delete / restore.
create or replace function public.soft_delete(p_table text, p_id uuid, p_reason text default null)
returns void language plpgsql security definer set search_path = public as $$
declare v_school uuid := public.current_school_id();
begin
  execute format(
    'update public.%I set deleted_at = now(), deleted_by = auth.uid()
      where id = $1 and school_id = $2 and deleted_at is null', p_table)
    using p_id, v_school;
  if not found then
    raise exception 'EO_NOT_FOUND: % %', p_table, p_id;
  end if;
  perform public.log_audit('delete', p_table, p_id, null, jsonb_build_object('reason', p_reason), p_reason);
end $$;

create or replace function public.restore_record(p_table text, p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  execute format(
    'update public.%I set deleted_at = null, deleted_by = null
      where id = $1 and school_id = $2 and deleted_at is not null', p_table)
    using p_id, public.current_school_id();
  if not found then raise exception 'EO_NOT_FOUND'; end if;
  perform public.log_audit('restore', p_table, p_id, null, '{}'::jsonb, 'Record restored');
end $$;
```

`p_table` is whitelisted against a fixed `soft_deletable_tables` list inside the function —
`format(%I)` alone is not sufficient authorisation, only sufficient escaping.

**RLS change:** every `select` policy on a soft-deletable table gains `and deleted_at is null`,
and a second policy allows viewing deleted rows only with the `restore` capability
(`can_do(page,'delete')` + an explicit `?include_deleted=1`), so the recycle bin is a deliberate act.

## 10.5 Making audit automatic (the real fix)

Today `log_audit` is called by hand. Instead, wrap it once:

```ts
// src/lib/with-audit.ts
export function withAudit<T>(cfg: {
  entityType: string;
  action: AuditAction;
  entityId?: (r: T) => string;
  label?: (r: T) => string;
  before?: Record<string, unknown>;
}, run: () => Promise<T>): Promise<T>;
```

`makeCrudActions` ✅ and `guardedAction` ✅ call `withAudit` internally, so **every generated
mutation audits by default** and a hand-written action opts out only by an explicit
`audit: false` with a comment. Diffs are computed as the symmetric difference of `before`/`after`
keys, with a per-entity `SENSITIVE_FIELDS` list redacting passwords, secrets, and (for health
records) diagnoses.

Failure isolation: `withAudit` catches its own errors, logs them to the server console with the
incident id, and returns the business result. An audit outage must never block fee collection.

## 10.6 API design

```ts
listAuditTrail(input: { entityType?; entityId?; actorId?; action?; from?; to?; page })
  : ActionResult<Paged<AuditRow>>
getRecordHistory(entityType, entityId)      : ActionResult<AuditRow[]>
getRecordVersions(entityType, entityId)     : ActionResult<VersionRow[]>
restoreVersion(entityType, entityId, version): ActionResult<void>
softDelete(table, id, reason?)              : ActionResult<void>
restoreRecord(table, id)                    : ActionResult<void>
listRecycleBin(input: { table?; page })     : ActionResult<Paged<DeletedRow>>
exportAudit(input: { from; to; format })    : ActionResult<{ reportRunId }>
```

## 10.7 UI layout

**Audit centre** `/settings/audit` ✅ — three tabs:
1. **Changes** — `audit_logs`: filters (date range, actor, entity type, action), a row per change,
   expandable to a field-level diff table (field · before · after), export.
2. **Activity** — `activity_logs`: logins, views, exports, prints, downloads.
3. **Recycle bin** ➕ — deleted records grouped by entity, deleted-by/when, restore button,
   "permanently delete" (admin + typed confirmation, only after the retention window).

**Per-record history** — an `AuditTimeline` in a drawer on every detail page:

```
● Created            Anita Sharma · 12 Mar 2026, 10:04
│
● Updated            Ravi Kumar · 14 Mar 2026, 15:22
│   Class      IX-A → IX-B
│   Roll no    12 → 7
│
● Approved           Principal · 15 Mar 2026, 09:00
│
● Deleted            Anita Sharma · 20 Mar 2026        [Restore]
```

Version history sits behind "View versions" on the same drawer, with a two-column diff and a
per-version **Restore this version** (which creates a *new* version — history is never rewritten).

## 10.8 Component breakdown

`AuditTimeline` · `AuditDiffTable` · `AuditFilterBar` · `ActivityFeed` · `RecycleBinTable` ·
`RestoreDialog` (shows what will come back and any dependent records) · `VersionCompare` ·
`ActorChip` (avatar + name + role at the time) · `AuditExportButton`.

## 10.9 What is audited

| Category | Entities |
|---|---|
| People | student, guardian, staff, user, profile activation |
| Money | fee_receipt, fee_structure, concession, fine, refund, expense, payment |
| Academics | class, section, subject, timetable_entry, exam, marks, result publication |
| Governance | role, role_permission, permission_group, api_token, school_settings, school_integration, subscription |
| Documents | template, letter, file upload/delete/download of restricted files |
| Lifecycle | delete, restore, bulk import, bulk update, export of personal data |

Marks and fee amounts are audited at **field level with old and new values** — these are the two
areas where disputes actually happen.

## 10.10 Permissions

View the audit centre: `audit_logs` view · export: `audit_logs` export · view a record's own
history: the record's page `view` · restore a record: the record's page `delete` (soft delete and
restore are the same capability) · permanent delete: school admin + typed confirmation ·
cross-tenant audit: super admin.

## 10.11 Notifications & automation

Notify admins on: bulk delete (> 10 records), permanent delete, a restore, an export of more than
500 personal records, and any audit-write failure. Cron: prune `activity_logs` > 12 months;
purge soft-deleted rows past the retention window (default 30 days, per-tenant setting) after a
final snapshot into `record_versions`; monthly audit-integrity check (row-count continuity).

## 10.12 Edge cases

| Case | Handling |
|---|---|
| Actor deleted later | `actor_name`/`actor_role` denormalised at write time ✅ |
| Record deleted then a duplicate created with the same code | partial unique indexes exclude deleted rows, so both can coexist; restoring the original then conflicts and is refused with a clear message |
| Restore of a record whose parent is deleted | refused: "Restore the class first" |
| Very large diff (bulk import) | one audit row per record is too much; bulk operations write a single `bulk_import` audit row with counts and a reference to the import job, plus per-row versions |
| Sensitive fields | redacted in `changes`; the fact of the change is still recorded |
| Clock skew between app and DB | `created_at` is always `now()` from Postgres, never client-supplied |
| Audit table growth | ~1 row per mutation; at 5,000 students a busy tenant writes ~200k rows/year — partition `audit_logs` by year once any tenant passes 5M rows |
| Two users edit the same record concurrently | optimistic concurrency on `updated_at`; the loser sees a diff, and both attempts appear in the trail |

## 10.13 Error handling

`EO_AUDIT_IMMUTABLE` on any attempt to modify audit · `EO_NOT_FOUND` on restore of a missing or
already-active record · `EO_RESTORE_CONFLICT` when a unique key is now taken (message names the
conflicting record) · `EO_RESTORE_PARENT_DELETED`.

## 10.14 Acceptance criteria

- [ ] Every mutation produced by `makeCrudActions` writes exactly one audit row, proven by a test that exercises all generated actions.
- [ ] An admin cannot update or delete an audit row via the API or raw SQL under their role.
- [ ] Deleting a student hides them from every list and every count, while their fee receipts remain intact and reachable from the recycle bin.
- [ ] Restore returns the record to exactly its pre-delete state, and the restore itself is audited.
- [ ] A record's detail page shows its full history including field-level before/after.
- [ ] Restoring version 3 of a fee structure creates version 6 rather than rewriting history.
- [ ] Audit export produces a CSV a regulator can read, with actor, timestamp (tenant timezone), entity, action and diff.
- [ ] Turning the audit writer off (simulated failure) does not fail a fee receipt.

## 10.15 Future enhancements

Cryptographic hash chain (each row hashes the previous) for provable tamper evidence ·
audit search by field value ("who set this fee to 0?") · anomaly detection (mass export at 2 a.m.)
· per-record "watch" subscriptions · legal-hold flag exempting records from purge · streaming
audit to a customer's SIEM.
