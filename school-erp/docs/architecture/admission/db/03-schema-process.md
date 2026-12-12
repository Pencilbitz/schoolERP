# 03 — Schema: Documents, Engagement, Assessment

Tables 12–14 and 21–25 of the reconciled map. Standards from `01-standards.md` assumed.

---

## 3.1 `public.admission_documents` — table 13 (document types)

**Purpose.** The school's master list of what must be collected. Already exists; extended.

```sql
alter table public.admission_documents
  add column if not exists code text,
  add column if not exists category text check (category is null or category in
    ('identity','address','academic','medical','financial','category_proof','other')),
  add column if not exists accepted_mime text[] not null
    default '{application/pdf,image/jpeg,image/png}',
  add column if not exists max_size_mb integer not null default 5
    check (max_size_mb between 1 and 50),
  add column if not exists allow_multiple boolean not null default false,
  add column if not exists requires_original boolean not null default false,
  add column if not exists has_expiry boolean not null default false,
  add column if not exists validity_months integer,
  add column if not exists sample_path text,
  add column if not exists instructions text,
  add column if not exists quota_codes text[] not null default '{}',
  add column if not exists verify_fields text[] not null default '{}',
  add column if not exists retention_years integer,
  add column if not exists is_active boolean not null default true;
```

**`verify_fields` drives the comparison panel** (`ux/04-screens-process.md` S6) — the list of
application fields the verifier's screen auto-compares against the document. Without it the panel
has nothing to compare and the screen loses the feature that makes verification fast.

**`quota_codes` narrows requirement by quota.** An income certificate is mandatory for RTE and EWS
and irrelevant otherwise. Empty array = required for whoever the class-level rule says.

**No `academic_session_id`** — document types span years.

---

## 3.2 `adm.application_documents` — table 12a (the checklist)

**Purpose.** One row per document required of one applicant. Stable across re-uploads.

```sql
create table adm.application_documents (
  id             uuid primary key default gen_random_uuid(),
  school_id      uuid not null references public.schools(id) on delete cascade,
  application_id uuid not null references adm.applications(id) on delete cascade,
  document_type_id uuid references public.admission_documents(id) on delete set null,
  name           text not null,
  is_mandatory   boolean not null default false,
  status         text not null default 'pending' check (status in
                   ('pending','promised','uploaded','under_review',
                    'verified','rejected','waived','expired')),
  physical_received boolean not null default false,
  original_seen  boolean not null default false,
  promised_by    date,
  issued_on      date,
  expires_on     date,
  reject_count   smallint not null default 0,
  waiver_reason  text,
  waived_by      uuid references public.profiles(id) on delete set null,
  waived_at      timestamptz,
  current_file_id uuid,
  last_reviewed_at timestamptz,
  last_reviewed_by uuid references public.profiles(id) on delete set null,
  version        integer not null default 1,
  -- + universal columns
  constraint ck_docs_waiver check (status <> 'waived' or waiver_reason is not null),
  constraint ck_docs_expiry check (expires_on is null or issued_on is null
                                   or expires_on > issued_on)
);

create unique index uq_app_documents
  on adm.application_documents (application_id, name) where deleted_at is null;
```

**`physical_received` is separate from `status`.** The Flutter reference's three states
(`pending · soft_copy · collected`) conflate "we have a scan" with "we have seen the original", and
those are different facts a school is audited on. `original_seen` is the third.

**`reject_count` exists to escalate.** After three rejections the record routes to a human instead of
looping (`11-business-rules.md` §11.7); a counter on the row makes that a cheap check.

**Migration from the reference:** `collected → verified`, `soft_copy → uploaded`, `pending → pending`.

---

## 3.3 `adm.document_files` — table 12b (versions)

**Purpose.** The actual files. Versioned, because a rejected document is re-uploaded and both copies
matter.

```sql
create table adm.document_files (
  id             uuid primary key default gen_random_uuid(),
  school_id      uuid not null references public.schools(id) on delete cascade,
  application_document_id uuid not null
                   references adm.application_documents(id) on delete cascade,
  version        integer not null default 1,
  bucket         text not null default 'admission-documents',
  storage_path   text not null,
  file_name      text not null,
  mime_type      text not null,
  size_bytes     bigint not null check (size_bytes > 0),
  checksum       text not null,
  page_count     integer,
  width_px       integer,
  height_px      integer,
  scan_status    text not null default 'pending'
                   check (scan_status in ('pending','clean','infected','failed')),
  scanned_at     timestamptz,
  uploaded_by    uuid references public.profiles(id) on delete set null,
  uploaded_by_applicant boolean not null default false,
  uploaded_at    timestamptz not null default now(),
  superseded_at  timestamptz,
  created_at     timestamptz not null default now()
);

create unique index uq_document_file_version
  on adm.document_files (application_document_id, version);
create unique index uq_document_file_path
  on adm.document_files (bucket, storage_path);
create unique index uq_document_file_checksum
  on adm.document_files (application_document_id, checksum)
  where superseded_at is null;
```

**Append-only.** No update except `scan_status`, `superseded_at` and `scanned_at`; no delete grant.

**The checksum unique index catches the commonest support ticket**: a parent told their document was
rejected re-uploads the identical file. Instead of a second review cycle they get *"This is the same
file you sent before. Please upload a corrected copy."*

**`uq_document_file_path`** makes storage-path collisions impossible, which matters because the path
is derived (`07-realtime-storage-queues.md` §7.4) and a collision would let one applicant overwrite
another's certificate.

---

## 3.4 `adm.document_reviews` — table 14

**Purpose.** Every verification decision ever made. Append-only.

```sql
create table adm.document_reviews (
  id             bigint generated always as identity primary key,
  school_id      uuid not null references public.schools(id) on delete cascade,
  application_document_id uuid not null
                   references adm.application_documents(id) on delete cascade,
  file_id        uuid references adm.document_files(id) on delete set null,
  decision       text not null check (decision in ('verified','rejected','info_requested')),
  reason_code    text,
  reason         text,
  field_findings jsonb not null default '{}'::jsonb,
  reviewed_by    uuid not null references public.profiles(id),
  reviewed_at    timestamptz not null default now(),
  review_seconds integer,
  constraint ck_review_reason
    check (decision = 'verified' or (reason_code is not null and length(btrim(coalesce(reason,''))) > 0))
);
```

**The check constraint is the product requirement in the database.** A rejection without a reason is
impossible, because the reason is sent to the parent verbatim (`ux/04-screens-process.md` S6) and
"rejected" alone generates a phone call the school cannot answer.

**`review_seconds`** measures the queue. It is how you find out whether the comparison panel actually
made verification faster, rather than assuming it did.

---

## 3.5 `adm.counselling_sessions` — table 21

```sql
create table adm.counselling_sessions (
  id             uuid primary key default gen_random_uuid(),
  school_id      uuid not null references public.schools(id) on delete cascade,
  org_unit_id    uuid references iam.org_units(id) on delete set null,
  application_id uuid references adm.applications(id) on delete cascade,
  lead_id        uuid,
  counsellor_id  uuid references public.profiles(id) on delete set null,
  scheduled_at   timestamptz,
  duration_minutes integer not null default 30 check (duration_minutes between 5 and 480),
  mode           text not null default 'in_person'
                   check (mode in ('in_person','phone','video')),
  attended       boolean,
  outcome        text check (outcome in
                   ('interested','undecided','not_interested','no_show')),
  concerns       text[] not null default '{}',
  notes          text,
  next_action_on date,
  completed_at   timestamptz,
  version        integer not null default 1,
  -- + universal columns
  constraint ck_counselling_subject check (application_id is not null or lead_id is not null),
  constraint ck_counselling_outcome
    check (completed_at is null or outcome is not null)
);
```

**`concerns` is `text[]`, not a join table.** It is a tenant-configured checklist (fee, distance,
curriculum, timing…), never joined, only aggregated — and `unnest` over an array with a GIN index
answers "what are people worried about?" as fast as a join table without the second table.

**The check on `completed_at`** enforces the UI rule: a session cannot be marked complete without an
outcome.

---

## 3.6 `adm.visit_slots` and `adm.campus_visits` — table 6

```sql
create table adm.visit_slots (
  id           uuid primary key default gen_random_uuid(),
  school_id    uuid not null references public.schools(id) on delete cascade,
  org_unit_id  uuid references iam.org_units(id) on delete set null,
  slot_date    date not null,
  start_time   time not null,
  end_time     time not null,
  capacity     integer not null default 5 check (capacity > 0),
  host_staff_id uuid references public.staff(id) on delete set null,
  notes        text,
  is_active    boolean not null default true,
  -- + universal columns
  constraint ck_slot_times check (end_time > start_time)
);

create unique index uq_visit_slot
  on adm.visit_slots (school_id, slot_date, start_time, coalesce(host_staff_id, '00000000-0000-0000-0000-000000000000'::uuid))
  where deleted_at is null;

-- A host cannot be in two places at once.
alter table adm.visit_slots add constraint ex_slot_host_overlap
  exclude using gist (
    host_staff_id with =,
    slot_date with =,
    tsrange(slot_date + start_time, slot_date + end_time) with &&
  ) where (host_staff_id is not null and is_active and deleted_at is null);
```

**The exclusion constraint is the point.** Double-booking a host is the failure mode of every
visit-scheduling feature, and it is impossible to prevent reliably in application code under
concurrency. `btree_gist` is required for the `=` operators alongside the range.

```sql
create table adm.campus_visits (
  id             uuid primary key default gen_random_uuid(),
  school_id      uuid not null references public.schools(id) on delete cascade,
  application_id uuid references adm.applications(id) on delete cascade,
  lead_id        uuid,
  slot_id        uuid references adm.visit_slots(id) on delete set null,
  scheduled_at   timestamptz not null,
  party_size     smallint not null default 2 check (party_size between 1 and 20),
  host_staff_id  uuid references public.staff(id) on delete set null,
  status         text not null default 'scheduled' check (status in
                   ('scheduled','confirmed','attended','no_show','cancelled','rescheduled')),
  checked_in_at  timestamptz,
  checked_out_at timestamptz,
  rescheduled_to uuid references adm.campus_visits(id) on delete set null,
  cancel_reason  text,
  feedback       text,
  rating         smallint check (rating between 1 and 5),
  version        integer not null default 1,
  -- + universal columns
  constraint ck_visit_subject check (application_id is not null or lead_id is not null),
  constraint ck_visit_times check (checked_out_at is null or checked_in_at is not null)
);
```

**Slot capacity is enforced by trigger**, not by a constraint — it is a count across rows, which no
declarative constraint can express:

```sql
create or replace function adm.check_slot_capacity() returns trigger
language plpgsql set search_path = '' as $$
declare v_cap integer; v_used integer;
begin
  if new.slot_id is null then return new; end if;
  select capacity into v_cap from adm.visit_slots where id = new.slot_id for update;
  select count(*) into v_used from adm.campus_visits
   where slot_id = new.slot_id
     and status in ('scheduled','confirmed','attended')
     and (tg_op = 'INSERT' or id <> new.id);
  if v_used >= v_cap then
    raise exception 'That slot is full (% of %)', v_used, v_cap using errcode = '23514';
  end if;
  return new;
end $$;
```

`for update` on the slot row serialises concurrent bookings — the same pattern as seat allocation
(`04-schema-decision-money.md` §4.3), and for the same reason.

---

## 3.7 `adm.exam_sittings`, `exam_candidates`, `exam_marks` — table 25

**Purpose.** The entrance test. Three tables, because a merit list needs rows (`08-data-model.md`
§8.6).

```sql
create table adm.exam_sittings (
  id           uuid primary key default gen_random_uuid(),
  school_id    uuid not null references public.schools(id) on delete cascade,
  org_unit_id  uuid references iam.org_units(id) on delete set null,
  academic_session_id uuid not null references public.academic_sessions(id),
  class_id     uuid not null references public.classes(id),
  name         text not null,
  exam_date    date not null,
  start_time   time,
  duration_minutes integer check (duration_minutes is null or duration_minutes > 0),
  venue        text,
  capacity     integer check (capacity is null or capacity > 0),
  cut_off_percent numeric(5,2) check (cut_off_percent is null
                                      or cut_off_percent between 0 and 100),
  status       text not null default 'planned' check (status in
                 ('planned','scheduled','in_progress','marks_entry','published','cancelled')),
  published_at timestamptz,
  published_by uuid references public.profiles(id) on delete set null,
  version      integer not null default 1
  -- + universal columns
);
```

**`cut_off_percent` lives on the sitting, not on settings.** A second sitting for late applicants can
have its own cut-off, and the published merit list records the cut-off that applied *at the time*.
Re-deriving last month's cut-off from today's setting is how a rejection becomes indefensible.

```sql
create table adm.exam_candidates (
  id             uuid primary key default gen_random_uuid(),
  school_id      uuid not null references public.schools(id) on delete cascade,
  sitting_id     uuid not null references adm.exam_sittings(id) on delete cascade,
  application_id uuid not null references adm.applications(id) on delete cascade,
  roll_no        text not null,
  seat_label     text,
  attendance     text not null default 'expected'
                   check (attendance in ('expected','present','absent','exempted')),
  total_marks    numeric(7,2),
  max_marks      numeric(7,2),
  percent        numeric(5,2) generated always as (
                   case when max_marks is null or max_marks = 0 then null
                        else round(total_marks / max_marks * 100, 2) end) stored,
  rank           integer,
  result         text check (result in ('qualified','not_qualified','pending')),
  hall_ticket_path text,
  version        integer not null default 1,
  -- + universal columns
  constraint ck_candidate_marks
    check (attendance <> 'present' or total_marks is not null or result = 'pending')
);

create unique index uq_candidate_pair on adm.exam_candidates (sitting_id, application_id);
create unique index uq_candidate_roll on adm.exam_candidates (sitting_id, roll_no);

create table adm.exam_marks (
  id           uuid primary key default gen_random_uuid(),
  school_id    uuid not null references public.schools(id) on delete cascade,
  candidate_id uuid not null references adm.exam_candidates(id) on delete cascade,
  subject_id   uuid not null references public.admission_exam_subjects(id),
  marks        numeric(6,2),
  is_absent    boolean not null default false,
  entered_by   uuid references public.profiles(id) on delete set null,
  entered_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  constraint ck_marks_value check (marks is null or marks >= 0)
);

create unique index uq_exam_mark on adm.exam_marks (candidate_id, subject_id);
```

**`marks ≤ max_marks` is a trigger, not a check**, because the maximum lives on
`admission_exam_subjects` and a check constraint cannot reference another table. The trigger raises
with both numbers so the UI can say *"42 exceeds the maximum of 40 for Mathematics"* rather than
"invalid".

**`total_marks` is maintained by trigger** from `exam_marks` — summing three rows on read for every
candidate in a merit list of 900 is a join nobody needs.

**`rank` is computed on publish, not on read.** A rank that recomputes per query can differ between
two people looking at the same list, which destroys trust in exactly the artefact that must be
trusted. It is written once, when the coordinator publishes, and the sitting locks.

**Reference parity:** `admission_exam_subjects` (`class_name`, `subject_name`, `duration` free text,
`max_marks` 100, `pass_marks` 35) already exists and is unchanged.

---

## 3.8 `adm.interview_panels`, `panelists`, `interviews`, `scores` — tables 22–24

```sql
create table adm.interview_panels (
  id            uuid primary key default gen_random_uuid(),
  school_id     uuid not null references public.schools(id) on delete cascade,
  name          text not null,
  class_ids     uuid[] not null default '{}',
  criteria      jsonb not null default '[]'::jsonb,
  min_panelists smallint not null default 1 check (min_panelists between 1 and 10),
  is_active     boolean not null default true,
  version       integer not null default 1
  -- + universal columns
);

create table adm.interview_panelists (
  panel_id  uuid not null references adm.interview_panels(id) on delete cascade,
  staff_id  uuid not null references public.staff(id) on delete cascade,
  school_id uuid not null references public.schools(id) on delete cascade,
  is_chair  boolean not null default false,
  added_at  timestamptz not null default now(),
  primary key (panel_id, staff_id)
);

create unique index uq_panel_chair
  on adm.interview_panelists (panel_id) where is_chair;
```

**`criteria` is jsonb** — `[{key, label, max, weight}]` — because it is a tenant-defined list that is
read as a whole and never filtered by key. Weights are validated to sum to 100 on save.

```sql
create table adm.interviews (
  id             uuid primary key default gen_random_uuid(),
  school_id      uuid not null references public.schools(id) on delete cascade,
  application_id uuid not null references adm.applications(id) on delete cascade,
  panel_id       uuid references adm.interview_panels(id) on delete set null,
  scheduled_at   timestamptz not null,
  duration_minutes integer not null default 20,
  venue          text,
  mode           text not null default 'in_person' check (mode in ('in_person','video')),
  meeting_url    text,
  status         text not null default 'scheduled' check (status in
                   ('scheduled','completed','no_show','cancelled','rescheduled')),
  composite_score numeric(5,2),
  recommendation text check (recommendation in ('recommend','hold','reject')),
  remarks        text,
  rescheduled_to uuid references adm.interviews(id) on delete set null,
  version        integer not null default 1
  -- + universal columns
);

create table adm.interview_scores (
  id            uuid primary key default gen_random_uuid(),
  school_id     uuid not null references public.schools(id) on delete cascade,
  interview_id  uuid not null references adm.interviews(id) on delete cascade,
  panelist_staff_id uuid not null references public.staff(id),
  scores        jsonb not null,
  total         numeric(5,2),
  recommendation text check (recommendation in ('recommend','hold','reject')),
  remarks       text,
  is_draft      boolean not null default false,
  submitted_at  timestamptz,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

create unique index uq_interview_score
  on adm.interview_scores (interview_id, panelist_staff_id);
```

**`is_draft` plus the RLS policy is what implements the no-anchoring rule**
(`ux/04-screens-process.md` S8): a panelist may read other panelists' scores only once their own row
has `submitted_at set` and `is_draft = false`. That is enforced in the policy, not the UI — otherwise
a curious panelist reads the API directly.

**`composite_score` is computed by trigger** when the panel's `min_panelists` have submitted, using
the panel's weights. Not before: a composite from one of three panelists is a number that looks
authoritative and is not.
