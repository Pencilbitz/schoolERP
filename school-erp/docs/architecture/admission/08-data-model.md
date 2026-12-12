# D8 — Database Design

> PostgreSQL 17 on Supabase. Shared schema, multi-tenant on `school_id`, RLS everywhere.
> New tables live in schema `adm`; existing `public.admission_*` tables are extended or migrated
> (§8.12). Conventions — naming, common columns, effective dating, `security definer` +
> `set search_path = ''`, `(select fn())` InitPlan hoisting — are inherited from
> `docs/architecture/iam/18-data-model-and-delivery.md` §18.2 and not restated.

---

## 8.1 Table inventory

**41 tables**: 6 extended, 35 new.

| Group | Tables |
|---|---|
| Pipeline configuration | `pipelines` `pipeline_versions` `pipeline_stages` `pipeline_transitions` `wizard_steps` `wizard_fields` |
| Lead | `leads` `lead_activities` `lead_sources` `lead_merges` |
| Application | `applications` `application_parties` `application_addresses` `application_academics` `application_medical` `application_siblings` `application_requirements` `application_stage_history` `application_amendments` |
| Documents | `document_types` (ext) `application_documents` (ext) `document_files` `document_reviews` |
| Engagement | `counselling_sessions` `campus_visits` `visit_slots` |
| Assessment | `exam_sittings` `exam_subjects` (ext) `exam_candidates` `exam_marks` `interview_panels` `interview_panelists` `interviews` `interview_scores` |
| Seats | `seat_capacity` `seat_quotas` `seat_allocations` `waiting_list` |
| Decision | `offers` `approval_requests` (IAM M10) |
| Money | `application_fees` (ext) `admission_payments` |
| Completion | `completion_steps` |
| Rules | `admission_rules` `rule_sets` |

---

## 8.2 Pipeline configuration — the stage machine (ADR-A1)

```sql
create table adm.pipelines (
  id           uuid primary key default gen_random_uuid(),
  school_id    uuid not null references public.schools(id) on delete cascade,
  code         text not null,
  name         text not null,
  description  text,
  board        text,                         -- CBSE / ICSE / state — optional selector
  applies_to_class_ids uuid[] not null default '{}',   -- empty = all classes
  is_default   boolean not null default false,
  active_version_id uuid,                    -- FK added after pipeline_versions exists
  created_at timestamptz not null default now(),
  created_by uuid references public.profiles(id),
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles(id),
  deleted_at timestamptz,
  deleted_by uuid references public.profiles(id),
  unique (school_id, code)
);

-- Exactly one default pipeline per tenant.
create unique index uq_pipeline_default on adm.pipelines (school_id)
  where is_default and deleted_at is null;

create table adm.pipeline_versions (
  id           uuid primary key default gen_random_uuid(),
  school_id    uuid not null references public.schools(id) on delete cascade,
  pipeline_id  uuid not null references adm.pipelines(id) on delete cascade,
  version      integer not null,
  status       text not null default 'draft'
                 check (status in ('draft','published','retired')),
  published_at timestamptz,
  published_by uuid references public.profiles(id),
  notes        text,
  created_at   timestamptz not null default now(),
  unique (pipeline_id, version)
);

create table adm.pipeline_stages (
  id           uuid primary key default gen_random_uuid(),
  school_id    uuid not null references public.schools(id) on delete cascade,
  version_id   uuid not null references adm.pipeline_versions(id) on delete cascade,
  key          text not null,                -- 'verification'
  label        text not null,
  category     text not null check (category in
                 ('lead','enquiry','engagement','assessment','verification',
                  'decision','onboarding','terminal')),
  colour       text not null default 'slate',
  icon         text,
  sort_order   integer not null,
  owner_role_id uuid references public.roles(id) on delete set null,
  sla_hours    integer check (sla_hours is null or sla_hours > 0),
  is_start     boolean not null default false,
  is_terminal  boolean not null default false,
  auto_advance boolean not null default false,
  allow_skip   boolean not null default false,
  entry_rule_set_id uuid references adm.rule_sets(id),
  exit_rule_set_id  uuid references adm.rule_sets(id),
  required_document_type_ids uuid[] not null default '{}',
  unique (version_id, key),
  unique (version_id, sort_order) deferrable initially deferred
);

create table adm.pipeline_transitions (
  id            uuid primary key default gen_random_uuid(),
  school_id     uuid not null references public.schools(id) on delete cascade,
  version_id    uuid not null references adm.pipeline_versions(id) on delete cascade,
  from_stage_id uuid not null references adm.pipeline_stages(id) on delete cascade,
  to_stage_id   uuid not null references adm.pipeline_stages(id) on delete cascade,
  label         text not null,
  kind          text not null check (kind in ('advance','branch','return','terminate','revert')),
  guard_rule_set_id uuid references adm.rule_sets(id),
  effects       jsonb not null default '[]'::jsonb,   -- declarative, closed vocabulary
  permission    text not null,                        -- iam.resources path
  requires_reason boolean not null default false,
  requires_approval_rule_id uuid,                     -- → IAM M10
  is_default_next boolean not null default false,
  sort_order    integer not null default 0,
  check (from_stage_id <> to_stage_id or kind = 'return'),
  unique (version_id, from_stage_id, to_stage_id)
);

-- One default onward transition per stage, or the UI cannot pick a primary action.
create unique index uq_transition_default
  on adm.pipeline_transitions (version_id, from_stage_id)
  where is_default_next;
```

**`effects` is JSONB with a closed vocabulary**, not arbitrary code: `{"type":"hold_seat"}`,
`{"type":"issue_offer","deadline_days":7}`, `{"type":"notify","event":"offer_issued"}`,
`{"type":"instantiate_checklist"}`, `{"type":"release_seat"}`, `{"type":"start_saga"}`. Unknown types
are rejected on publish. A user-editable workflow that can execute arbitrary effects is a remote-code
surface; this one can only ask for things the engine already knows how to do.

**Why versions are immutable once published.** `pipeline_versions.status='published'` makes stages
and transitions read-only (trigger). Editing clones to a new draft version. This is what lets an
application pin its rules and keep them.

---

## 8.3 Lead (ADR-A2)

```sql
create table adm.leads (
  id            uuid primary key default gen_random_uuid(),
  school_id     uuid not null references public.schools(id) on delete cascade,
  lead_no       text not null,
  student_name  text not null,
  dob           date,
  gender        text,
  class_interest_id uuid references public.classes(id) on delete set null,
  academic_session_id uuid references public.academic_sessions(id) on delete set null,

  contact_name  text,
  phone         text,
  phone_e164    text generated always as (adm.normalise_phone(phone)) stored,
  email         citext,
  whatsapp_opt_in boolean not null default false,

  source_id     uuid references adm.lead_sources(id) on delete set null,
  referred_by_student_id uuid references public.students(id) on delete set null,
  referred_by_staff_id   uuid references public.staff(id) on delete set null,
  utm           jsonb not null default '{}'::jsonb,
  landing_page  text,

  owner_id      uuid references public.profiles(id) on delete set null,
  assigned_at   timestamptz,
  stage_id      uuid references adm.pipeline_stages(id),
  stage_entered_at timestamptz not null default now(),
  next_action_on   date,
  score         smallint not null default 0,

  merged_into_id uuid references adm.leads(id) on delete set null,
  dedupe_hash    text,
  search_tsv     tsvector generated always as (
                   to_tsvector('simple',
                     coalesce(student_name,'') || ' ' ||
                     coalesce(contact_name,'') || ' ' ||
                     coalesce(phone,'')  || ' ' || coalesce(email::text,''))) stored,

  created_at timestamptz not null default now(),
  created_by uuid references public.profiles(id),
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles(id),
  deleted_at timestamptz,
  deleted_by uuid references public.profiles(id),
  unique (school_id, lead_no)
);

create table adm.lead_activities (
  id         uuid primary key default gen_random_uuid(),
  school_id  uuid not null references public.schools(id) on delete cascade,
  lead_id    uuid not null references adm.leads(id) on delete cascade,
  application_id uuid references adm.applications(id) on delete cascade,
  kind       text not null check (kind in
               ('call','email','sms','whatsapp','visit','note','meeting',
                'stage_change','system')),
  direction  text check (direction in ('inbound','outbound')),
  outcome    text,                     -- connected / no_answer / interested / …
  subject    text,
  body       text,
  happened_at timestamptz not null default now(),
  duration_seconds integer,
  next_action_on date,
  actor_id   uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);

create table adm.lead_sources (
  id         uuid primary key default gen_random_uuid(),
  school_id  uuid not null references public.schools(id) on delete cascade,
  code       text not null,
  label      text not null,
  category   text not null check (category in
               ('walkin','referral','digital','print','event','partner','other')),
  is_active  boolean not null default true,
  cost_per_period numeric(12,2),        -- enables cost-per-admission (FE-8)
  sort_order integer not null default 0,
  unique (school_id, code)
);

create table adm.lead_merges (
  id           uuid primary key default gen_random_uuid(),
  school_id    uuid not null references public.schools(id) on delete cascade,
  survivor_id  uuid not null references adm.leads(id) on delete cascade,
  merged_id    uuid not null references adm.leads(id) on delete cascade,
  score        smallint not null,
  signals      jsonb not null,
  field_choices jsonb not null default '{}'::jsonb,
  performed_by uuid references public.profiles(id),
  performed_at timestamptz not null default now(),
  reversible_until timestamptz
);
```

**`phone_e164` is generated, not stored by the app.** Duplicate detection on phone numbers fails the
moment one row holds `98765 43210` and another `+919876543210`. Normalising in a generated column
means the dedupe index is over canonical values and the app cannot forget.

---

## 8.4 Application

```sql
create table adm.applications (
  id            uuid primary key default gen_random_uuid(),
  school_id     uuid not null references public.schools(id) on delete cascade,
  lead_id       uuid references adm.leads(id) on delete set null,

  application_no text,
  admission_no   text,

  academic_session_id uuid not null references public.academic_sessions(id),
  class_id      uuid not null references public.classes(id),        -- ADR-A3
  section_id    uuid references public.sections(id),
  house_id      uuid references public.houses(id),
  stream_id     uuid references public.streams(id),

  pipeline_version_id uuid not null references adm.pipeline_versions(id),
  stage_id      uuid not null references adm.pipeline_stages(id),
  stage_entered_at timestamptz not null default now(),
  sla_due_at    timestamptz,

  -- Child identity. Real columns, not JSON: everything downstream reads these.
  first_name    text not null,
  middle_name   text,
  last_name     text,
  dob           date not null,
  gender        text not null,
  blood_group   text,
  nationality   text,
  mother_tongue text,
  religion      text,
  social_category text,                       -- SC/ST/OBC/General — drives reservation
  govt_id_hash  text,                         -- hashed; the raw value lives encrypted in _parties
  photo_path    text,

  quota_code    text not null default 'general',
  source_id     uuid references adm.lead_sources(id) on delete set null,
  applied_via   text not null default 'staff' check (applied_via in ('staff','portal','import','api')),

  status        text not null default 'draft'
                  check (status in ('draft','submitted','active','offered','admitted',
                                    'rejected','withdrawn','lapsed','duplicate')),
  submitted_at  timestamptz,
  decided_at    timestamptz,
  decision_reason text,

  student_id    uuid references public.students(id) on delete set null,
  merged_into_id uuid references adm.applications(id) on delete set null,

  owner_id      uuid references public.profiles(id) on delete set null,
  custom_fields jsonb not null default '{}'::jsonb,
  details       jsonb not null default '{}'::jsonb,   -- only for wizard fields with maps_to='details'

  search_tsv    tsvector generated always as (
                  to_tsvector('simple',
                    coalesce(first_name,'') || ' ' || coalesce(middle_name,'') || ' ' ||
                    coalesce(last_name,'')  || ' ' || coalesce(application_no,'') || ' ' ||
                    coalesce(admission_no,''))) stored,

  created_at timestamptz not null default now(),
  created_by uuid references public.profiles(id),
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles(id),
  deleted_at timestamptz,
  deleted_by uuid references public.profiles(id)
);

-- I-5: a student is created from an application at most once.
create unique index uq_application_student on adm.applications (student_id)
  where student_id is not null;

-- I-6: admission number unique per school + session.
create unique index uq_application_admission_no
  on adm.applications (school_id, academic_session_id, admission_no)
  where admission_no is not null and admission_no <> '';

create unique index uq_application_no
  on adm.applications (school_id, application_no)
  where application_no is not null;

-- One live application per child per class per session. Withdrawn/rejected rows
-- are excluded so a family may re-apply after a rejection.
create unique index uq_application_live
  on adm.applications (school_id, academic_session_id, class_id, lower(first_name), coalesce(lower(last_name),''), dob)
  where deleted_at is null and status in ('draft','submitted','active','offered','admitted');
```

**Why identity fields are columns and not JSON.** The existing table keeps almost everything in
`details jsonb`. That works until you need to find every applicant born before a cut-off date, rank
by name, or populate a student record without a mapping layer. Columns for what is universal, JSONB
for what is genuinely tenant-specific.

### Application child tables

```sql
create table adm.application_parties (          -- father, mother, guardian, emergency
  id             uuid primary key default gen_random_uuid(),
  school_id      uuid not null references public.schools(id) on delete cascade,
  application_id uuid not null references adm.applications(id) on delete cascade,
  role           text not null check (role in ('father','mother','guardian','emergency','other')),
  full_name      text not null,
  relationship   text,
  occupation     text,
  designation    text,
  organisation   text,
  annual_income  numeric(12,2),                 -- required for RTE/EWS
  qualification  text,
  phone          text,
  phone_e164     text generated always as (adm.normalise_phone(phone)) stored,
  phone_verified_at timestamptz,
  alt_phone      text,
  email          citext,
  govt_id_encrypted bytea,                      -- pgsodium; never returned in list queries
  photo_path     text,
  is_primary_contact boolean not null default false,
  authorised_for_pickup boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index uq_party_primary on adm.application_parties (application_id)
  where is_primary_contact;
create unique index uq_party_role on adm.application_parties (application_id, role)
  where role in ('father','mother');

create table adm.application_addresses (
  id             uuid primary key default gen_random_uuid(),
  school_id      uuid not null references public.schools(id) on delete cascade,
  application_id uuid not null references adm.applications(id) on delete cascade,
  kind           text not null check (kind in ('permanent','current')),
  line1 text, line2 text, landmark text,
  city text, district text, state text, country text default 'India',
  pincode text check (pincode is null or pincode ~ '^[1-9][0-9]{5}$'),
  latitude numeric(9,6), longitude numeric(9,6),   -- transport distance banding later
  unique (application_id, kind)
);

create table adm.application_academics (
  id             uuid primary key default gen_random_uuid(),
  school_id      uuid not null references public.schools(id) on delete cascade,
  application_id uuid not null references adm.applications(id) on delete cascade,
  kind           text not null default 'previous_school'
                   check (kind in ('previous_school','result')),
  school_name text, board text, medium text, city text,
  class_name text, from_date date, to_date date,
  reason_for_leaving text, tc_number text, tc_date date,
  academic_year text, percentage numeric(5,2), grade text,
  subjects jsonb not null default '[]'::jsonb,
  sort_order integer not null default 0,
  check (from_date is null or to_date is null or from_date <= to_date)
);

create table adm.application_medical (
  application_id uuid primary key references adm.applications(id) on delete cascade,
  school_id      uuid not null references public.schools(id) on delete cascade,
  height_cm numeric(5,2), weight_kg numeric(5,2),
  allergies text, chronic_conditions text, medications text,
  disabilities text, special_needs text,
  vaccination_status text, vaccination_certificate_id uuid,
  doctor_name text, doctor_phone text,
  -- Sensitive personal data under DPDP: encrypted, read-audited, never in exports.
  notes_encrypted bytea,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table adm.application_siblings (
  id             uuid primary key default gen_random_uuid(),
  school_id      uuid not null references public.schools(id) on delete cascade,
  application_id uuid not null references adm.applications(id) on delete cascade,
  student_id     uuid references public.students(id) on delete set null,  -- studying here
  sibling_application_id uuid references adm.applications(id) on delete set null,
  name text not null, relationship text, class_name text, school_name text,
  is_verified boolean not null default false,     -- gates the sibling quota
  verified_by uuid references public.profiles(id),
  verified_at timestamptz
);

create table adm.application_requirements (     -- transport / hostel / library, ADR-A12
  id             uuid primary key default gen_random_uuid(),
  school_id      uuid not null references public.schools(id) on delete cascade,
  application_id uuid not null references adm.applications(id) on delete cascade,
  kind           text not null check (kind in ('transport','hostel','library','meal','other')),
  is_required    boolean not null default false,
  detail         jsonb not null default '{}'::jsonb,
  fulfilled_at   timestamptz,
  fulfilled_ref  text,                          -- the other module's id, once it exists
  unique (application_id, kind)
);

create table adm.application_stage_history (
  id             bigserial primary key,
  school_id      uuid not null references public.schools(id) on delete cascade,
  application_id uuid not null references adm.applications(id) on delete cascade,
  from_stage_id  uuid references adm.pipeline_stages(id),
  to_stage_id    uuid not null references adm.pipeline_stages(id),
  transition_id  uuid references adm.pipeline_transitions(id),
  reason         text,
  actor_id       uuid references public.profiles(id),
  actor_kind     text not null default 'user' check (actor_kind in ('user','system','job','applicant')),
  entered_at     timestamptz not null default now(),
  exited_at      timestamptz,
  duration_seconds integer generated always as (
                   case when exited_at is null then null
                        else extract(epoch from (exited_at - entered_at))::integer end) stored,
  sla_breached   boolean not null default false
);

create table adm.application_amendments (
  id             uuid primary key default gen_random_uuid(),
  school_id      uuid not null references public.schools(id) on delete cascade,
  application_id uuid not null references adm.applications(id) on delete cascade,
  field_path     text not null,
  old_value      jsonb, new_value jsonb,
  is_critical    boolean not null default false,
  reason         text not null,
  status         text not null default 'pending'
                   check (status in ('pending','approved','rejected','applied')),
  requested_by uuid references public.profiles(id),
  requested_at timestamptz not null default now(),
  decided_by   uuid references public.profiles(id),
  decided_at   timestamptz
);
```

**`application_stage_history.duration_seconds` is generated.** Time-in-stage is the single most
queried derived number in the module (ageing, SLA, funnel velocity, counsellor performance).
Computing it at read time on millions of rows is the difference between a 200 ms dashboard and a 9 s
one.

---

## 8.5 Documents (ADR-A10)

```sql
-- public.admission_documents is EXTENDED, not replaced.
alter table public.admission_documents
  add column if not exists code text,
  add column if not exists category text,
  add column if not exists accepted_mime text[] not null default '{application/pdf,image/jpeg,image/png}',
  add column if not exists max_size_mb integer not null default 5,
  add column if not exists allow_multiple boolean not null default false,
  add column if not exists requires_original boolean not null default false,
  add column if not exists has_expiry boolean not null default false,
  add column if not exists sample_path text,
  add column if not exists quota_codes text[] not null default '{}',   -- required only for these quotas
  add column if not exists verify_fields text[] not null default '{}'; -- fields to compare (§6.5)

create table adm.application_documents (
  id             uuid primary key default gen_random_uuid(),
  school_id      uuid not null references public.schools(id) on delete cascade,
  application_id uuid not null references adm.applications(id) on delete cascade,
  document_type_id uuid references public.admission_documents(id) on delete set null,
  name           text not null,
  is_mandatory   boolean not null default false,
  status         text not null default 'pending'
                   check (status in ('pending','promised','uploaded','under_review',
                                     'verified','rejected','waived','expired')),
  physical_received boolean not null default false,
  original_seen  boolean not null default false,
  promised_by    date,
  expires_on     date,
  waiver_reason  text,
  waived_by      uuid references public.profiles(id),
  current_file_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (application_id, name)
);

create table adm.document_files (
  id             uuid primary key default gen_random_uuid(),
  school_id      uuid not null references public.schools(id) on delete cascade,
  application_document_id uuid not null references adm.application_documents(id) on delete cascade,
  version        integer not null default 1,
  storage_path   text not null,               -- F4
  file_name      text not null,
  mime_type      text not null,
  size_bytes     bigint not null,
  checksum       text not null,               -- sha256; also catches re-upload of the same file
  page_count     integer,
  scan_status    text not null default 'pending'
                   check (scan_status in ('pending','clean','infected','failed')),
  uploaded_by    uuid references public.profiles(id),
  uploaded_by_applicant boolean not null default false,
  uploaded_at    timestamptz not null default now(),
  unique (application_document_id, version)
);

create table adm.document_reviews (
  id             uuid primary key default gen_random_uuid(),
  school_id      uuid not null references public.schools(id) on delete cascade,
  application_document_id uuid not null references adm.application_documents(id) on delete cascade,
  file_id        uuid references adm.document_files(id) on delete set null,
  decision       text not null check (decision in ('verified','rejected','info_requested')),
  reason_code    text,                        -- picklist; sent to the parent
  reason         text,
  field_findings jsonb not null default '{}'::jsonb,   -- the §6.5 comparison result
  reviewed_by    uuid not null references public.profiles(id),
  reviewed_at    timestamptz not null default now()
);
```

**Reviews are append-only, and the document holds the current state.** A document rejected twice and
then verified has three review rows — which is exactly the history a dispute needs. Overwriting the
decision loses it.

---

## 8.6 Engagement and assessment

```sql
create table adm.counselling_sessions (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references public.schools(id) on delete cascade,
  application_id uuid references adm.applications(id) on delete cascade,
  lead_id uuid references adm.leads(id) on delete cascade,
  counsellor_id uuid references public.profiles(id) on delete set null,
  scheduled_at timestamptz, duration_minutes integer default 30,
  mode text check (mode in ('in_person','phone','video')),
  attended boolean,
  outcome text check (outcome in ('interested','undecided','not_interested','no_show')),
  concerns text, notes text, next_action_on date,
  created_at timestamptz not null default now(),
  check (application_id is not null or lead_id is not null)
);

create table adm.visit_slots (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references public.schools(id) on delete cascade,
  slot_date date not null, start_time time not null, end_time time not null,
  capacity integer not null default 5 check (capacity > 0),
  host_staff_id uuid references public.staff(id) on delete set null,
  is_active boolean not null default true,
  unique (school_id, slot_date, start_time)
);

create table adm.campus_visits (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references public.schools(id) on delete cascade,
  application_id uuid references adm.applications(id) on delete cascade,
  lead_id uuid references adm.leads(id) on delete cascade,
  slot_id uuid references adm.visit_slots(id) on delete set null,
  scheduled_at timestamptz not null,
  party_size smallint not null default 2 check (party_size > 0),
  host_staff_id uuid references public.staff(id) on delete set null,
  status text not null default 'scheduled'
    check (status in ('scheduled','confirmed','attended','no_show','cancelled','rescheduled')),
  checked_in_at timestamptz, checked_out_at timestamptz,
  feedback text, rating smallint check (rating between 1 and 5),
  created_at timestamptz not null default now()
);

create table adm.exam_sittings (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references public.schools(id) on delete cascade,
  academic_session_id uuid not null references public.academic_sessions(id),
  class_id uuid not null references public.classes(id),
  name text not null,
  exam_date date not null, start_time time, duration_minutes integer,
  venue text, capacity integer,
  cut_off_percent numeric(5,2),
  status text not null default 'planned'
    check (status in ('planned','scheduled','in_progress','marks_entry','published','cancelled')),
  published_at timestamptz, published_by uuid references public.profiles(id),
  created_at timestamptz not null default now()
);

create table adm.exam_candidates (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references public.schools(id) on delete cascade,
  sitting_id uuid not null references adm.exam_sittings(id) on delete cascade,
  application_id uuid not null references adm.applications(id) on delete cascade,
  roll_no text not null,
  seat_label text,
  attendance text not null default 'expected'
    check (attendance in ('expected','present','absent','exempted')),
  total_marks numeric(7,2), percent numeric(5,2), rank integer,
  result text check (result in ('qualified','not_qualified','pending')),
  hall_ticket_path text,
  unique (sitting_id, application_id),
  unique (sitting_id, roll_no)
);

create table adm.exam_marks (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references public.schools(id) on delete cascade,
  candidate_id uuid not null references adm.exam_candidates(id) on delete cascade,
  subject_id uuid not null references public.admission_exam_subjects(id),
  marks numeric(6,2),
  entered_by uuid references public.profiles(id),
  entered_at timestamptz not null default now(),
  unique (candidate_id, subject_id)
);

create table adm.interview_panels (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references public.schools(id) on delete cascade,
  name text not null, class_ids uuid[] not null default '{}',
  criteria jsonb not null default '[]'::jsonb,     -- [{key,label,max,weight}]
  min_panelists smallint not null default 1,
  is_active boolean not null default true
);

create table adm.interview_panelists (
  panel_id uuid not null references adm.interview_panels(id) on delete cascade,
  staff_id uuid not null references public.staff(id) on delete cascade,
  is_chair boolean not null default false,
  primary key (panel_id, staff_id)
);

create table adm.interviews (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references public.schools(id) on delete cascade,
  application_id uuid not null references adm.applications(id) on delete cascade,
  panel_id uuid references adm.interview_panels(id) on delete set null,
  scheduled_at timestamptz not null, duration_minutes integer default 20,
  venue text, mode text default 'in_person' check (mode in ('in_person','video')),
  status text not null default 'scheduled'
    check (status in ('scheduled','completed','no_show','cancelled','rescheduled')),
  composite_score numeric(5,2),
  recommendation text check (recommendation in ('recommend','hold','reject')),
  remarks text,
  created_at timestamptz not null default now()
);

create table adm.interview_scores (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references public.schools(id) on delete cascade,
  interview_id uuid not null references adm.interviews(id) on delete cascade,
  panelist_staff_id uuid not null references public.staff(id),
  scores jsonb not null,                       -- {criterion_key: value}
  total numeric(5,2), recommendation text, remarks text,
  submitted_at timestamptz not null default now(),
  unique (interview_id, panelist_staff_id)
);
```

**`exam_marks` is a table, not JSON.** The existing design stores marks in
`details->'evaluation'->'marks'`. A merit list, a rank, a cut-off, a subject-wise analysis and a
"top 30 across all sittings" query all become trivial with rows and impossible-to-index with JSON.
This is the second of the three model defects in §0.1.

---

## 8.7 Seats (ADR-A4, ADR-A5)

```sql
create table adm.seat_capacity (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references public.schools(id) on delete cascade,
  academic_session_id uuid not null references public.academic_sessions(id) on delete cascade,
  class_id uuid not null references public.classes(id) on delete cascade,
  total_seats integer not null check (total_seats >= 0),
  reserved_buffer integer not null default 0 check (reserved_buffer >= 0),
  admission_open boolean not null default true,
  opens_on date, closes_on date,
  updated_by uuid references public.profiles(id),
  updated_at timestamptz not null default now(),
  unique (academic_session_id, class_id),
  check (reserved_buffer <= total_seats)
);

create table adm.seat_quotas (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references public.schools(id) on delete cascade,
  capacity_id uuid not null references adm.seat_capacity(id) on delete cascade,
  quota_code text not null,                   -- general · rte · management · staff · sibling · sports · alumni
  label text not null,
  seats integer not null check (seats >= 0),
  priority smallint not null default 50,      -- lower fills first
  allow_overflow_to text,                     -- unfilled quota seats spill here at a cut-off date
  overflow_on date,
  is_statutory boolean not null default false,
  unique (capacity_id, quota_code)
);

-- I-3: quota seats never exceed class capacity.
create or replace function adm.check_quota_sum() returns trigger
language plpgsql set search_path = '' as $$
declare v_total integer; v_cap integer;
begin
  select sum(seats) into v_total from adm.seat_quotas
   where capacity_id = coalesce(new.capacity_id, old.capacity_id);
  select total_seats into v_cap from adm.seat_capacity
   where id = coalesce(new.capacity_id, old.capacity_id);
  if v_total > v_cap then
    raise exception 'Quota seats (%) exceed class capacity (%)', v_total, v_cap
      using errcode = '23514';
  end if;
  return null;
end $$;

create table adm.seat_allocations (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references public.schools(id) on delete cascade,
  capacity_id uuid not null references adm.seat_capacity(id) on delete cascade,
  quota_code text not null,
  application_id uuid not null references adm.applications(id) on delete cascade,
  seat_number integer,
  state text not null default 'held'
    check (state in ('held','offered','accepted','confirmed','released','expired')),
  held_at timestamptz not null default now(),
  hold_expires_at timestamptz,
  offered_at timestamptz, accepted_at timestamptz, confirmed_at timestamptz,
  released_at timestamptz, release_reason text,
  allocated_by uuid references public.profiles(id),
  created_at timestamptz not null default now()
);

-- I-4: one live allocation per application.
create unique index uq_allocation_live_application
  on adm.seat_allocations (application_id)
  where state in ('held','offered','accepted','confirmed');

-- I-2: one live allocation per seat.
create unique index uq_allocation_seat
  on adm.seat_allocations (capacity_id, quota_code, seat_number)
  where state in ('held','offered','accepted','confirmed') and seat_number is not null;

create table adm.waiting_list (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references public.schools(id) on delete cascade,
  capacity_id uuid not null references adm.seat_capacity(id) on delete cascade,
  quota_code text not null,
  application_id uuid not null references adm.applications(id) on delete cascade,
  rank integer not null,
  rank_basis jsonb not null default '{}'::jsonb,   -- the score components that produced it
  added_at timestamptz not null default now(),
  promoted_at timestamptz, lapsed_at timestamptz,
  manual_override boolean not null default false,
  override_reason text, override_by uuid references public.profiles(id),
  unique (capacity_id, quota_code, application_id)
);

create unique index uq_waiting_rank
  on adm.waiting_list (capacity_id, quota_code, rank)
  where promoted_at is null and lapsed_at is null;
```

**The allocation function, and why it is a function:**

```sql
create or replace function adm.allocate_seat(
  p_application_id uuid, p_quota_code text, p_hold_hours integer default 168
) returns adm.seat_allocations
language plpgsql security definer set search_path = '' as $$
-- 1. lock the capacity row: `select … for update`
-- 2. count live allocations in (capacity, quota)
-- 3. if < quota.seats  → insert a 'held' row with hold_expires_at
--    else              → insert into waiting_list at next rank, return null
$$;
```

The `for update` on the capacity row serialises allocation per class. Two clerks confirming the last
seat simultaneously: the first commits, the second re-reads and finds the bucket full, and is placed
on the waiting list with a message that explains what happened. **This is EC-1**, and it is the
single reason seats are rows rather than a count.

---

## 8.8 Decision, money and completion

```sql
create table adm.offers (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references public.schools(id) on delete cascade,
  application_id uuid not null references adm.applications(id) on delete cascade,
  allocation_id uuid references adm.seat_allocations(id) on delete set null,
  offer_no text not null,
  issued_at timestamptz not null default now(),
  issued_by uuid references public.profiles(id),
  respond_by timestamptz not null,
  amount_due numeric(12,2) not null default 0,
  amount_paid numeric(12,2) not null default 0,
  concession_amount numeric(12,2) not null default 0,
  concession_reason text,
  concession_approved_by uuid references public.profiles(id),
  state text not null default 'issued'
    check (state in ('issued','viewed','accepted','declined','expired','withdrawn')),
  viewed_at timestamptz, accepted_at timestamptz, declined_at timestamptz,
  decline_reason text,
  letter_path text,
  unique (school_id, offer_no)
);

create unique index uq_offer_live on adm.offers (application_id)
  where state in ('issued','viewed','accepted');

create table adm.admission_payments (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references public.schools(id) on delete cascade,
  application_id uuid not null references adm.applications(id) on delete cascade,
  offer_id uuid references adm.offers(id) on delete set null,
  receipt_id uuid references public.fee_receipts(id) on delete set null,
  kind text not null check (kind in ('application_fee','admission_fee','caution_deposit','other')),
  amount numeric(12,2) not null check (amount > 0),
  mode text not null check (mode in ('cash','cheque','dd','card','upi','netbanking','gateway')),
  reference text,
  gateway_order_id text, gateway_payment_id text, gateway_signature text,
  status text not null default 'pending'
    check (status in ('pending','success','failed','refunded','partially_refunded')),
  paid_at timestamptz, failed_reason text,
  -- I-10: money is never deleted. A refund is a row.
  refund_of_id uuid references adm.admission_payments(id),
  created_at timestamptz not null default now(),
  created_by uuid references public.profiles(id)
);

create unique index uq_payment_gateway on adm.admission_payments (gateway_payment_id)
  where gateway_payment_id is not null;

create table adm.completion_steps (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references public.schools(id) on delete cascade,
  application_id uuid not null references adm.applications(id) on delete cascade,
  step_key text not null,                     -- create_student · parent_account · roll_number · …
  sort_order smallint not null,
  is_mandatory boolean not null default true,
  status text not null default 'pending'
    check (status in ('pending','running','done','failed','skipped','blocked')),
  attempts smallint not null default 0,
  result_ref text,                            -- the created id
  error text,
  blocked_reason text,                        -- "file storage not configured"
  started_at timestamptz, completed_at timestamptz,
  unique (application_id, step_key)
);
```

**`uq_payment_gateway` is the idempotency guard.** A payment gateway will deliver the same webhook
twice; without a unique index on the gateway's payment id, a school records ₹50,000 twice and
refunds it by hand.

---

## 8.9 Rules (ADR-A6)

```sql
create table adm.rule_sets (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references public.schools(id) on delete cascade,
  code text not null, name text not null,
  combinator text not null default 'all' check (combinator in ('all','any')),
  is_active boolean not null default true,
  unique (school_id, code)
);

create table adm.admission_rules (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references public.schools(id) on delete cascade,
  rule_set_id uuid not null references adm.rule_sets(id) on delete cascade,
  subject text not null,          -- 'age_months' · 'documents.mandatory_verified' · 'exam.percent' …
  operator text not null check (operator in
    ('eq','neq','gt','gte','lt','lte','between','in','not_in','exists','not_exists','matches')),
  value jsonb not null,
  -- Narrowing: a rule may apply only to some classes / quotas / boards.
  class_ids uuid[] not null default '{}',
  quota_codes text[] not null default '{}',
  effect text not null default 'block' check (effect in ('block','warn','require_approval','allow')),
  message text not null,
  approval_rule_id uuid,          -- when effect = require_approval → IAM M10
  severity text not null default 'error' check (severity in ('info','warn','error')),
  sort_order integer not null default 0,
  is_active boolean not null default true
);
```

Closed subject vocabulary, closed operator set, no user SQL. `evaluate_rules(application, rule_set)`
returns `[{rule_id, passed, effect, message}]`; the caller decides. `effect='warn'` and
`effect='require_approval'` are what make the system usable — a school needs "flag it" and "escalate
it" far more often than "forbid it".

---

## 8.10 Indexes

```sql
-- Leads: the counsellor worklist and dedupe
create index on adm.leads (school_id, stage_id, next_action_on) where deleted_at is null;
create index on adm.leads (school_id, owner_id, next_action_on) where deleted_at is null;
create index on adm.leads (school_id, phone_e164) where phone_e164 is not null;
create index on adm.leads (school_id, email) where email is not null;
create index on adm.leads using gin (search_tsv);
create index on adm.leads using gin (student_name gin_trgm_ops);

-- Applications: board, list, worklist, funnel
create index on adm.applications (school_id, academic_session_id, stage_id, stage_entered_at)
  where deleted_at is null;
create index on adm.applications (school_id, class_id, quota_code, status) where deleted_at is null;
create index on adm.applications (school_id, owner_id, sla_due_at) where deleted_at is null;
create index on adm.applications (school_id, status, submitted_at desc) where deleted_at is null;
create index on adm.applications (lead_id);
create index on adm.applications using gin (search_tsv);
create index on adm.applications (school_id, dob);                       -- age queries
create index on adm.applications (school_id, sla_due_at)
  where deleted_at is null and sla_due_at is not null;                   -- the SLA sweep

-- Stage history: the funnel and velocity reports
create index on adm.application_stage_history (school_id, to_stage_id, entered_at);
create index on adm.application_stage_history (application_id, entered_at);

-- Documents: the verification queue
create index on adm.application_documents (school_id, status, updated_at)
  where status in ('uploaded','under_review');
create index on adm.application_documents (application_id);
create index on adm.application_documents (school_id, expires_on)
  where expires_on is not null and status = 'verified';

-- Seats
create index on adm.seat_allocations (capacity_id, quota_code, state);
create index on adm.seat_allocations (school_id, hold_expires_at)
  where state = 'held';                                                  -- the reaper
create index on adm.waiting_list (capacity_id, quota_code, rank)
  where promoted_at is null and lapsed_at is null;

-- Offers and money
create index on adm.offers (school_id, respond_by) where state in ('issued','viewed');
create index on adm.admission_payments (school_id, status, paid_at desc);
create index on adm.completion_steps (school_id, status) where status in ('failed','blocked');

-- Assessment
create index on adm.exam_candidates (sitting_id, rank);
create index on adm.interviews (school_id, scheduled_at) where status = 'scheduled';
```

**Three of these earn special mention.** The partial index on `hold_expires_at where state='held'`
is scanned by the reaper job every few minutes and must not touch the millions of settled rows. The
partial index on `application_documents where status in ('uploaded','under_review')` is the
verification queue, which is small and hot while the table is large and cold. And
`applications (school_id, sla_due_at) where sla_due_at is not null` is what makes the SLA sweep a
range scan rather than a full scan of every application ever created.

---

## 8.11 Partitioning and retention

**Leads are the volume problem.** Most never convert, they arrive continuously, and nobody queries a
lead from three seasons ago. `adm.leads` and `adm.lead_activities` are **range-partitioned monthly on
`created_at`**, with partitions created three months ahead by job (never just-in-time — a default
partition catching overflow is a correctness trap whose fix requires downtime).

Retention, per tenant, defaulting to:

| Data | Keep | Then |
|---|---|---|
| Unconverted leads with no activity | 24 months | Anonymise (keep counts, drop PII) |
| Converted leads | Life of the student record | — |
| Rejected / withdrawn applications | 7 years | Statutory; archive |
| Admitted applications | Life of the student + 7 years | — |
| Document files | Per document type; TC and birth certificate permanently | F4 lifecycle |
| Stage history | 7 years | Feeds statutory reporting |
| Payments | Never deleted (I-10) | — |

`adm.applications` is **not** partitioned. A school produces a few thousand a year; the index
strategy handles it, and partitioning a table with this many foreign keys pointing at it buys
complexity rather than speed.

---

## 8.12 Migration from the existing model

| Existing | Becomes |
|---|---|
| `admission_enquiries` (status `enquiry`) | `adm.leads` |
| `admission_enquiries` (status ≥ `application`) | `adm.applications` |
| `.status` values | Stage keys in the seeded default pipeline |
| `.outcome` values | `shortlist` → stage `verification`; `waitlist` → `waiting_list` + a `waiting_list` row; `confirmed` → status `admitted`; `rejected` → status `rejected` |
| `.class_applied` (text) | `class_id` — **matched by name per session; unmatched rows reported, never guessed** |
| `.details->>'father_name'` etc. | `adm.application_parties` rows |
| `.details->'evaluation'->'marks'` | `adm.exam_marks` rows |
| `admission_enquiry_documents` | `adm.application_documents` (`collected` → `verified`, `soft_copy` → `uploaded`) |
| `admission_enquiry_followups` | `adm.lead_activities` (`kind='call'`) |
| `admission_enquiry_history` | IAM `iam.audit_log` (ADR-A11) |
| `admission_settings` | Retained unchanged — the sequence design is good |
| `classes.total_capacity` | Seeds `adm.seat_capacity.total_seats` |

**The class-name backfill is the risky step**, and it is handled the way the IAM set handles
`staff.profile_id`: match exactly, report what did not match into a resolution queue, and let a human
decide. Guessing that "Class I" means "Grade 1" is how a hundred applications land in the wrong
class.

---

## 8.13 RLS

Every table: tenant match plus an IAM permission plus M4 scope. Canonical shape:

```sql
create policy applications_read on adm.applications
  for select using (
    school_id = (select iam.current_school_id())
    and (select iam.can('admission.applications', 'view'))
    and (
      (select iam.scope_of('admission.applications','view')) = 'all'
      or ((select iam.scope_of('admission.applications','view')) = 'own'
          and owner_id = (select auth.uid()))
    )
  );
```

Two admission-specific policies matter more than the rest:

**The applicant portal** (ADR-A9) reads through a policy keyed on the applicant's own profile, never
on a permission:

```sql
create policy applications_portal on adm.applications
  for select using (
    exists (select 1 from adm.application_parties p
            where p.application_id = id
              and p.profile_id = (select auth.uid()))
  );
```

**The public enquiry form** writes through a `security definer` function with its own rate limit and
captcha check, and no policy at all. An anonymous insert policy on a tenant table is a spam vector
and a tenant-enumeration vector; a function can validate the school code, throttle by IP, and return
nothing but an acknowledgement.

---

## 8.14 Constraints summary

| # | Constraint | Enforced by |
|---|---|---|
| I-1 | Application has one session and one class | `not null` FKs |
| I-2 | No double-allocated seat | `uq_allocation_seat` partial unique |
| I-3 | Quota seats ≤ capacity | `check_quota_sum()` trigger |
| I-4 | One live allocation per application | `uq_allocation_live_application` |
| I-5 | One student per application | `uq_application_student` |
| I-6 | Admission number unique per session | `uq_application_admission_no` |
| I-7 | Transition must exist in the pinned version | `adm.transition()` function |
| I-8 | Completed admission immutable | Trigger; `revert` transition is the only path |
| I-9 | Verified document records its verifier | `document_reviews.reviewed_by not null` |
| I-10 | Money never deleted | No delete grant; refunds are rows |
| — | One primary contact | `uq_party_primary` |
| — | One live offer per application | `uq_offer_live` |
| — | One waiting-list rank per bucket | `uq_waiting_rank` |
| — | Gateway payment idempotent | `uq_payment_gateway` |
| — | Published pipeline versions immutable | Trigger |
| — | Pincode is a valid Indian pincode | `check` |
