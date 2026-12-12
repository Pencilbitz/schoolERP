# 07 — Realtime, Storage, Queues

---

## 7.1 Realtime — what actually needs it

Supabase Realtime is a Postgres logical-replication stream. Every published table costs WAL decoding
and a fan-out to every subscribed client, per tenant. At 5,000 tenants, publishing a table that
changes constantly is a self-inflicted load problem.

**The test:** would a user act differently in the next 30 seconds because of this update? If not, it
polls.

| Need (from the brief) | Mechanism | Why |
|---|---|---|
| Dashboard | **Poll** 60 s + realtime on tasks only | A funnel chart 60 s stale is fine; a worklist is not |
| Status changes | **Realtime**, filtered to the open record | Two staff on one applicant must not fight |
| Notifications | **Realtime** | It is the point of a notification |
| Tasks | **Realtime** | A reassigned task must appear |
| Assignments | **Realtime** | Same |
| Comments | **Realtime**, per record | Conversation |
| Approval | **Realtime** | A decision made elsewhere must not be made twice |
| **Seat availability** | **Realtime**, per class | The one number where staleness causes over-admission |

### Publication

```sql
create publication supabase_realtime for table
  adm.applications,           -- filtered: id = eq.<open record>
  adm.comments,               -- filtered: entity_id = eq.<open record>
  adm.tasks,                  -- filtered: assignee_id = eq.<me>
  adm.approval_steps,         -- filtered: approver_role_id = in.(<my roles>)
  adm.seat_allocations,       -- filtered: capacity_id = eq.<class>
  adm.completion_steps,       -- filtered: application_id = eq.<open record>
  adm.notification_outbox;    -- filtered: recipient_id = eq.<me>

alter table adm.applications replica identity full;   -- old row for diffing
```

**Deliberately not published:** `leads`, `lead_activities`, `document_files`, `delivery_log`,
`audit_log`, `exam_marks`. These are the highest-churn tables in the module; publishing them would
decode millions of WAL records an hour to update screens nobody is watching.

**`replica identity full` only on `applications`**, because the client needs the previous stage to
animate a transition. On every other table it doubles WAL volume for no benefit.

### Rules

1. **Every subscription is filtered server-side.** A client subscribing to a whole table gets every
   tenant's changes decoded before RLS drops them — wasted work at scale, and a filter bug becomes a
   leak.
2. **RLS applies to realtime.** Supabase enforces the same policies on the stream, so §06 governs it.
3. **Subscriptions are torn down on unmount.** A leaked subscription per route change is a slow
   connection leak; the hook owns the lifecycle.
4. **Realtime is an invalidation signal, not a data source.** The payload triggers a refetch of the
   authoritative query rather than being merged into local state. Merging replication payloads means
   the client reconstructs joins the server already did, and gets them subtly wrong.
5. **Presence** is used for one thing: showing who else has this application open, so two people do
   not verify the same document.

### Seat availability, the exception worth the cost

```ts
supabase.channel(`seats:${sessionId}:${classId}`)
  .on('postgres_changes',
      { event: '*', schema: 'adm', table: 'seat_allocations',
        filter: `capacity_id=eq.${capacityId}` },
      () => invalidate(['seat-matrix', sessionId, classId]))
  .subscribe()
```

Two admission officers on the seat matrix during the last week of admissions is the exact scenario
where a stale number causes a real over-allocation attempt. The allocator makes that *safe* (§4.3),
but seeing "3 free" that became 0 a minute ago still produces a wasted conversation with a parent.

---

## 7.2 Storage buckets

Five buckets, all **private**. Nothing in this module is public.

| Bucket | Holds | Max size | MIME | Retention |
|---|---|---:|---|---|
| `admission-documents` | Applicant uploads | 10 MB | pdf, jpeg, png, heic | Per document type; TC and birth certificate permanent |
| `admission-photos` | Student and parent photographs | 5 MB | jpeg, png, heic | Life of the record |
| `admission-generated` | Rendered letters, receipts, hall tickets, ID cards | 20 MB | pdf | 7 years |
| `admission-imports` | Uploaded spreadsheets | 25 MB | xlsx, csv | 90 days |
| `admission-templates` | Images and logos used inside templates | 5 MB | jpeg, png, svg | Life of the tenant |

**`heic` is accepted** because iPhone parents will upload it and rejecting it produces a support call.
It is converted to jpeg on upload by an Edge Function; the original is discarded.

**No public bucket, no public URL, ever.** A public bucket URL for a birth certificate is
unauthenticated access to a child's identity document that survives every later permission change.

---

## 7.3 Path strategy

```
admission-documents/{school_id}/{session_id}/{application_id}/{document_type_code}/v{n}_{uuid}.{ext}
admission-photos/{school_id}/{application_id}/{kind}_{uuid}.{ext}
admission-generated/{school_id}/{session_id}/{kind}/{entity_id}/{document_no}.pdf
admission-imports/{school_id}/{batch_id}/source.{ext}
admission-templates/{school_id}/{uuid}.{ext}
```

Four properties this buys:

1. **`school_id` first**, so the storage policy (`06-rls-and-permissions.md` §6.7) is a prefix check
   and a path-traversal bug cannot cross tenants.
2. **Session second**, so a year's documents can be archived or deleted as a prefix.
3. **Version in the filename**, so re-uploads never overwrite. `uq_document_file_path` makes a
   collision impossible.
4. **UUID suffix**, so a guessed path is not a valid path even if the structure leaks.

**Never the original filename in the path.** `Aarav birth certificate.pdf` in a URL leaks a child's
name and the document type to logs, proxies and browser history.

---

## 7.4 Signed URLs

```sql
create or replace function adm.document_download_url(p_file_id uuid, p_ttl integer default 300)
returns text language plpgsql security definer set search_path = '' as $$
declare v_file adm.document_files%rowtype;
begin
  select f.* into v_file from adm.document_files f
   where f.id = p_file_id and f.school_id = (select adm.current_school_id());
  if not found then raise exception 'Not found' using errcode = 'P0002'; end if;
  if v_file.scan_status = 'infected' then
    raise exception 'This file failed a virus scan' using errcode = '42501';
  end if;
  if not (select iam.can('admission.documents','view')) then
    raise exception 'Not permitted' using errcode = '42501';
  end if;

  perform iam.audit('admission.document.downloaded',
                    'adm.document_files', p_file_id,
                    jsonb_build_object('file_name', v_file.file_name));

  return storage.create_signed_url(v_file.bucket, v_file.storage_path, p_ttl);
end $$;
```

**Five-minute TTL**, and the download is audited before the URL is issued. A signed URL is a bearer
token — it works for anyone who has it, including whoever the parent forwards it to. Short TTL plus
an audit row is the mitigation.

**Generated documents get a 60-minute TTL** because a parent opens an offer letter from an email
hours later, and a 5-minute link produces a support ticket instead of an admission.

---

## 7.5 Upload pipeline

```
client → signed upload URL (server, permission-checked)
       → direct PUT to storage
       → row in document_files (scan_status='pending')
       → Edge Function: scan + convert HEIC + extract page count
       → scan_status='clean' → document status → 'under_review'
       → notify the verification queue
```

**Direct-to-storage, not through the app server.** A 10 MB upload through a serverless function is a
timeout waiting to happen and a bandwidth bill.

**The row is created before the scan completes**, with `scan_status='pending'`, so the UI can show
progress and the checklist updates immediately. `06-rls-and-permissions.md` §6.4 makes infected files
unreadable by policy, so a pending scan is never a security gap — only a usability one.

---

## 7.6 Queue architecture

**One queue table, not seven.** The brief lists student creation, parent creation, roll number,
notification, email, SMS and WhatsApp queues. They are two mechanisms:

| Brief's queue | Mechanism |
|---|---|
| Student / parent / roll number | `adm.completion_steps` — an **ordered saga** (§4.10) |
| Notification / email / SMS / WhatsApp | `adm.notification_outbox` → `adm.delivery_log` — a **fan-out** |

A saga is ordered and compensable: step 3 cannot run before step 1, and a failure must be visible on
the record. A fan-out is unordered and independent: an SMS failing must not block the email. Building
both as "a queue" gets one of them wrong.

### Claiming work

```sql
create or replace function adm.claim_outbox(p_limit integer default 50)
returns setof adm.notification_outbox
language sql volatile security definer set search_path = '' as $$
  update adm.notification_outbox o
     set status = 'processing', attempts = attempts + 1
   where o.id in (
     select id from adm.notification_outbox
      where status = 'queued' and scheduled_for <= now()
      order by scheduled_for
      limit p_limit
      for update skip locked          -- concurrent workers never collide
   )
  returning o.*;
$$;
```

`for update skip locked` is what makes multiple workers safe without a distributed lock. Without it,
two workers claim the same rows and every parent gets two SMS.

### Retry

Exponential backoff with jitter, per channel:

| Channel | Attempts | Backoff | Then |
|---|---:|---|---|
| Email | 5 | 1m · 5m · 25m · 2h · 12h | `failed`, notify sender |
| SMS | 3 | 1m · 10m · 1h | `failed` |
| WhatsApp | 3 | 1m · 10m · 1h | Fall back to SMS |
| Push | 2 | 1m · 10m | Drop silently — in-app already has it |
| In-app | 1 | — | Direct insert, no queue |
| Saga step | 3 | 30s · 5m · 30m | `failed`, surfaces on the record |

**Jitter is not optional.** Five thousand tenants whose 09:00 digest failed will all retry at
exactly 09:01 without it.

**Permanent failures do not retry.** A bounced address, an invalid number, a suppressed recipient and
an unregistered DLT template are terminal — retrying them burns quota and, for DLT, can get a sender
id blocked.

### Dead letter

```sql
create table adm.dead_letters (
  id          bigint generated always as identity primary key,
  school_id   uuid not null references public.schools(id) on delete cascade,
  source      text not null,
  source_id   text not null,
  payload     jsonb not null,
  error       text not null,
  attempts    smallint not null,
  first_failed_at timestamptz not null,
  last_failed_at  timestamptz not null default now(),
  resolved_at timestamptz,
  resolved_by uuid references public.profiles(id)
);
```

Everything that exhausts its retries lands here, visible on an ops screen, replayable. A queue
without a dead-letter table loses work silently, which is worse than failing loudly.

### Idempotency

Every consumer is idempotent, because at-least-once delivery is the only guarantee available:

| Path | Key |
|---|---|
| Payment webhook | `uq_payment_gateway` on `gateway_payment_id` |
| Saga step | `uq_completion_step` on `(application_id, step_key)` |
| Notification | `(event_key, entity_id, recipient, channel)` within 24 h |
| Student creation | `uq_application_student` on `student_id` |
| Waiting-list promotion | `promoted_at is null` guard inside the transaction |

### Scheduling

Five Edge Functions on `pg_cron`:

| Job | Cadence | Does |
|---|---|---|
| `outbox-worker` | 1 min | Claim, send, log |
| `seat-reaper` | 5 min | Expire holds, expire offers, promote the waiting list |
| `sla-sweep` | 15 min | Flag breaches, escalate, mark tasks overdue |
| `metrics-refresh` | 15 min | Refresh materialised views for active tenants |
| `maintenance` | daily 02:00 | Partitions, retention, dead-letter digest, `analyze` |

**`seat-reaper` and the allocator both take the same capacity row lock**, so an expiry and an
allocation cannot interleave into a double-allocated seat.

**Jobs are tenant-batched and jittered.** A job that iterates 5,000 tenants in a tight loop
monopolises a connection for minutes; it processes in batches of 100 with a small delay, prioritising
tenants with activity in the last 24 hours.
