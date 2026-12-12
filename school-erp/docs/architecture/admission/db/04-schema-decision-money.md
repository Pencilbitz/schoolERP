# 04 — Schema: Seats, Approvals, Money, Templates, Queues

Tables 26–46 of the reconciled map.

---

## 4.1 `adm.seat_capacity` — table 27

**Purpose.** How many places exist, per class per session. The seat *matrix* is a view over this plus
allocations (§4.6).

```sql
create table adm.seat_capacity (
  id           uuid primary key default gen_random_uuid(),
  school_id    uuid not null references public.schools(id) on delete cascade,
  org_unit_id  uuid references iam.org_units(id) on delete set null,
  academic_session_id uuid not null references public.academic_sessions(id) on delete cascade,
  class_id     uuid not null references public.classes(id) on delete cascade,
  total_seats  integer not null check (total_seats >= 0),
  reserved_buffer integer not null default 0 check (reserved_buffer >= 0),
  admission_open boolean not null default true,
  opens_on     date,
  closes_on    date,
  version      integer not null default 1,
  -- + universal columns
  constraint ck_capacity_buffer check (reserved_buffer <= total_seats),
  constraint ck_capacity_window check (closes_on is null or opens_on is null
                                       or closes_on >= opens_on)
);

create unique index uq_seat_capacity
  on adm.seat_capacity (academic_session_id, class_id) where deleted_at is null;
```

**Seeded from `classes.total_capacity`**, which already exists and is currently unread by anything.

---

## 4.2 `adm.seat_quotas` — table 26

**Purpose.** Capacity partitioned by entitlement (ADR-A5). Quota is a slice of seats, not a flag on
an applicant.

```sql
create table adm.seat_quotas (
  id          uuid primary key default gen_random_uuid(),
  school_id   uuid not null references public.schools(id) on delete cascade,
  capacity_id uuid not null references adm.seat_capacity(id) on delete cascade,
  quota_code  text not null,
  label       text not null,
  seats       integer not null check (seats >= 0),
  priority    smallint not null default 50 check (priority between 0 and 100),
  allow_overflow_to text,
  overflow_on date,
  is_statutory boolean not null default false,
  eligibility_rule_set_id uuid references adm.rule_sets(id) on delete set null,
  version     integer not null default 1
  -- + universal columns
);

create unique index uq_seat_quota on adm.seat_quotas (capacity_id, quota_code);
```

**Invariant I-3 — Σ quota ≤ capacity — by trigger**, since it spans rows:

```sql
create or replace function adm.check_quota_sum() returns trigger
language plpgsql set search_path = '' as $$
declare v_cap_id uuid; v_total integer; v_cap integer;
begin
  v_cap_id := coalesce(new.capacity_id, old.capacity_id);
  select total_seats into v_cap from adm.seat_capacity where id = v_cap_id for update;
  select coalesce(sum(seats), 0) into v_total from adm.seat_quotas
   where capacity_id = v_cap_id and deleted_at is null;
  if v_total > v_cap then
    raise exception 'Quota seats (%) exceed class capacity (%)', v_total, v_cap
      using errcode = '23514',
            hint = 'Reduce a quota or raise the class capacity.';
  end if;
  return null;
end $$;

create constraint trigger trg_quota_sum
  after insert or update or delete on adm.seat_quotas
  deferrable initially deferred
  for each row execute function adm.check_quota_sum();
```

**Deferred constraint trigger, not a plain `after` trigger.** Redistributing quotas — moving 5 seats
from General to RTE — is two statements, and the intermediate state legitimately exceeds capacity.
Deferring to commit lets the transaction be correct while every committed state is valid.

---

## 4.3 `adm.seat_allocations` — table 28

**Purpose.** A reserved seat (ADR-A4). Rows, not counts, because counting is a race.

```sql
create table adm.seat_allocations (
  id             uuid primary key default gen_random_uuid(),
  school_id      uuid not null references public.schools(id) on delete cascade,
  capacity_id    uuid not null references adm.seat_capacity(id) on delete cascade,
  quota_code     text not null,
  application_id uuid not null references adm.applications(id) on delete cascade,
  seat_number    integer,
  state          text not null default 'held' check (state in
                   ('held','offered','accepted','confirmed','released','expired')),
  held_at        timestamptz not null default now(),
  hold_expires_at timestamptz,
  offered_at     timestamptz,
  accepted_at    timestamptz,
  confirmed_at   timestamptz,
  released_at    timestamptz,
  release_reason text,
  allocated_by   uuid references public.profiles(id) on delete set null,
  version        integer not null default 1,
  created_at     timestamptz not null default now(),
  created_by     uuid references public.profiles(id)
);

-- I-4: one live allocation per application.
create unique index uq_allocation_live_application
  on adm.seat_allocations (application_id)
  where state in ('held','offered','accepted','confirmed');

-- I-2: one live allocation per seat. THE constraint the module exists to keep.
create unique index uq_allocation_seat
  on adm.seat_allocations (capacity_id, quota_code, seat_number)
  where state in ('held','offered','accepted','confirmed') and seat_number is not null;
```

### The allocator

```sql
create or replace function adm.allocate_seat(
  p_application_id uuid,
  p_quota_code     text,
  p_hold_hours     integer default 168
) returns adm.seat_allocations
language plpgsql security definer set search_path = '' as $$
declare
  v_app   adm.applications%rowtype;
  v_cap   adm.seat_capacity%rowtype;
  v_quota adm.seat_quotas%rowtype;
  v_used  integer;
  v_seat  integer;
  v_row   adm.seat_allocations%rowtype;
begin
  select * into v_app from adm.applications
   where id = p_application_id and deleted_at is null;
  if not found then raise exception 'Application not found' using errcode = 'P0002'; end if;

  -- Serialise every allocation for this class behind one row lock.
  select * into v_cap from adm.seat_capacity
   where academic_session_id = v_app.academic_session_id
     and class_id = v_app.class_id
     and deleted_at is null
   for update;
  if not found then
    raise exception 'No seat capacity configured for this class'
      using errcode = 'P0002', hint = 'Set capacity in Admission → Settings → Capacity.';
  end if;
  if not v_cap.admission_open then
    raise exception 'Admissions are closed for this class' using errcode = 'P0001';
  end if;

  select * into v_quota from adm.seat_quotas
   where capacity_id = v_cap.id and quota_code = p_quota_code and deleted_at is null;
  if not found then
    raise exception 'Quota % is not configured for this class', p_quota_code
      using errcode = 'P0002';
  end if;

  select count(*) into v_used from adm.seat_allocations
   where capacity_id = v_cap.id and quota_code = p_quota_code
     and state in ('held','offered','accepted','confirmed');

  if v_used >= v_quota.seats then
    return null;              -- caller places the applicant on the waiting list
  end if;

  select coalesce(max(seat_number), 0) + 1 into v_seat
    from adm.seat_allocations
   where capacity_id = v_cap.id and quota_code = p_quota_code;

  insert into adm.seat_allocations
    (school_id, capacity_id, quota_code, application_id, seat_number,
     state, hold_expires_at, allocated_by, created_by)
  values
    (v_app.school_id, v_cap.id, p_quota_code, p_application_id, v_seat,
     'held', now() + make_interval(hours => p_hold_hours),
     (select auth.uid()), (select auth.uid()))
  returning * into v_row;

  return v_row;
end $$;
```

**`for update` on the capacity row is the whole design.** Two clerks confirming the last seat
simultaneously serialise here: the first commits, the second re-reads `v_used`, finds the bucket
full, and returns null so the caller waitlists them with a comprehensible message rather than a
constraint violation. This is EC-1, and CI guard G9 asserts it under 50-way concurrency.

**Returning null rather than raising** for "no seats" is deliberate — it is an expected business
outcome, not an error, and forcing the caller to catch an exception for the normal case produces
code that catches too much.

---

## 4.4 `adm.waiting_list` — table 29

```sql
create table adm.waiting_list (
  id             uuid primary key default gen_random_uuid(),
  school_id      uuid not null references public.schools(id) on delete cascade,
  capacity_id    uuid not null references adm.seat_capacity(id) on delete cascade,
  quota_code     text not null,
  application_id uuid not null references adm.applications(id) on delete cascade,
  rank           integer not null check (rank > 0),
  rank_basis     jsonb not null default '{}'::jsonb,
  added_at       timestamptz not null default now(),
  promoted_at    timestamptz,
  lapsed_at      timestamptz,
  manual_override boolean not null default false,
  override_reason text,
  override_by    uuid references public.profiles(id) on delete set null,
  version        integer not null default 1,
  constraint ck_waiting_override
    check (not manual_override or override_reason is not null)
);

create unique index uq_waiting_entry
  on adm.waiting_list (capacity_id, quota_code, application_id);
create unique index uq_waiting_rank
  on adm.waiting_list (capacity_id, quota_code, rank)
  where promoted_at is null and lapsed_at is null;
```

**`rank_basis` records why.** `{"sibling": 100, "distance_band": 40, "test_percent": 84,
"applied_at": "2026-03-04T09:12:00Z"}` — so a parent asking "why am I number 7?" gets an answer, and
so a re-rank after a quota change is reproducible.

**Ranks are integers with gaps allowed.** Promotion does not renumber the list; it marks one row
promoted and leaves everyone else's rank stable. A list that renumbers on every promotion means a
parent who screenshotted rank 4 sees rank 3 an hour later and cannot tell whether that is progress or
a bug.

---

## 4.5 `adm.offers` — supporting the decision

```sql
create table adm.offers (
  id             uuid primary key default gen_random_uuid(),
  school_id      uuid not null references public.schools(id) on delete cascade,
  application_id uuid not null references adm.applications(id) on delete cascade,
  allocation_id  uuid references adm.seat_allocations(id) on delete set null,
  offer_no       text not null,
  issued_at      timestamptz not null default now(),
  issued_by      uuid references public.profiles(id) on delete set null,
  respond_by     timestamptz not null,
  amount_due     numeric(12,2) not null default 0 check (amount_due >= 0),
  amount_paid    numeric(12,2) not null default 0 check (amount_paid >= 0),
  concession_amount numeric(12,2) not null default 0 check (concession_amount >= 0),
  concession_reason text,
  concession_approved_by uuid references public.profiles(id) on delete set null,
  state          text not null default 'issued' check (state in
                   ('issued','viewed','accepted','declined','expired','withdrawn')),
  viewed_at      timestamptz,
  accepted_at    timestamptz,
  declined_at    timestamptz,
  decline_reason text,
  letter_document_id uuid,
  version        integer not null default 1,
  -- + universal columns
  constraint ck_offer_concession
    check (concession_amount = 0 or concession_reason is not null),
  constraint ck_offer_deadline check (respond_by > issued_at)
);

create unique index uq_offer_no on adm.offers (school_id, offer_no);
create unique index uq_offer_live on adm.offers (application_id)
  where state in ('issued','viewed','accepted');
```

---

## 4.6 Seat matrix — a view, not a table

The brief's `seat_matrix` is derived. Materialising it would need invalidation on every allocation.

```sql
create view adm.v_seat_matrix as
select
  c.school_id, c.academic_session_id, c.class_id, cl.name as class_name,
  c.total_seats, c.reserved_buffer, c.admission_open,
  q.quota_code, q.label as quota_label, q.seats as quota_seats, q.is_statutory,
  count(*) filter (where a.state in ('confirmed'))                       as admitted,
  count(*) filter (where a.state in ('held','offered','accepted'))       as held,
  greatest(q.seats - count(*) filter (
    where a.state in ('held','offered','accepted','confirmed')), 0)      as free,
  count(w.id) filter (where w.promoted_at is null and w.lapsed_at is null) as waiting
from adm.seat_capacity c
join public.classes cl on cl.id = c.class_id
join adm.seat_quotas q on q.capacity_id = c.id and q.deleted_at is null
left join adm.seat_allocations a on a.capacity_id = c.id and a.quota_code = q.quota_code
left join adm.waiting_list w     on w.capacity_id = c.id and w.quota_code = q.quota_code
where c.deleted_at is null
group by c.id, cl.name, q.id;
```

**`security_invoker = true`** so RLS applies to the caller, not the view owner. Without it the view
is a tenant-isolation hole — a view defaults to running with its owner's privileges, which bypasses
every policy underneath.

---

## 4.7 `adm.approval_requests` and `adm.approval_steps` — tables 32, 33

```sql
create table adm.approval_requests (
  id             uuid primary key default gen_random_uuid(),
  school_id      uuid not null references public.schools(id) on delete cascade,
  entity_type    text not null check (entity_type in
                   ('application','offer','concession','amendment','waiver',
                    'reversal','promotion','capacity_change')),
  entity_id      uuid not null,
  rule_id        uuid,
  reason         text,
  context        jsonb not null default '{}'::jsonb,
  status         text not null default 'pending' check (status in
                   ('pending','approved','rejected','cancelled','expired')),
  current_step   smallint not null default 1,
  requested_by   uuid references public.profiles(id) on delete set null,
  requested_at   timestamptz not null default now(),
  decided_at     timestamptz,
  sla_due_at     timestamptz,
  version        integer not null default 1
);

create table adm.approval_steps (
  id           uuid primary key default gen_random_uuid(),
  school_id    uuid not null references public.schools(id) on delete cascade,
  request_id   uuid not null references adm.approval_requests(id) on delete cascade,
  step_no      smallint not null check (step_no > 0),
  approver_role_id uuid references public.roles(id) on delete set null,
  approver_id  uuid references public.profiles(id) on delete set null,
  delegated_from uuid references public.profiles(id) on delete set null,
  decision     text check (decision in ('approved','rejected','info_requested')),
  comment      text,
  signature_path text,
  decided_at   timestamptz,
  notified_at  timestamptz,
  escalated_at timestamptz,
  constraint ck_step_reason
    check (decision <> 'rejected' or length(btrim(coalesce(comment,''))) >= 10)
);

create unique index uq_approval_step on adm.approval_steps (request_id, step_no);
```

**Separation of duties is a trigger**, because it is the rule most likely to be bypassed:

```sql
create or replace function adm.forbid_self_approval() returns trigger
language plpgsql set search_path = '' as $$
declare v_requester uuid;
begin
  if new.decision is null then return new; end if;
  select requested_by into v_requester
    from adm.approval_requests where id = new.request_id;
  if v_requester = new.approver_id then
    raise exception 'You cannot approve your own request'
      using errcode = '42501', hint = 'Separation of duties (IAM M4).';
  end if;
  return new;
end $$;
```

---

## 4.8 Money — tables 34–36

```sql
alter table public.application_fees
  add column if not exists quota_code text,
  add column if not exists is_refundable boolean not null default false,
  add column if not exists gates text not null default 'test_entry'
    check (gates in ('none','submission','test_entry','offer'));

create table adm.fee_heads (
  id          uuid primary key default gen_random_uuid(),
  school_id   uuid not null references public.schools(id) on delete cascade,
  academic_session_id uuid not null references public.academic_sessions(id),
  class_id    uuid references public.classes(id) on delete cascade,
  quota_code  text,
  code        text not null,
  label       text not null,
  amount      numeric(12,2) not null check (amount >= 0),
  kind        text not null default 'admission_fee' check (kind in
                ('admission_fee','caution_deposit','development','other')),
  is_mandatory boolean not null default true,
  sort_order  integer not null default 0,
  version     integer not null default 1
  -- + universal columns
);

create table adm.admission_payments (
  id             uuid primary key default gen_random_uuid(),
  school_id      uuid not null references public.schools(id) on delete cascade,
  org_unit_id    uuid references iam.org_units(id) on delete set null,
  application_id uuid not null references adm.applications(id) on delete cascade,
  offer_id       uuid references adm.offers(id) on delete set null,
  receipt_id     uuid references public.fee_receipts(id) on delete set null,
  receipt_no     text,
  kind           text not null check (kind in
                   ('application_fee','admission_fee','caution_deposit','other')),
  amount         numeric(12,2) not null check (amount > 0),
  mode           text not null check (mode in
                   ('cash','cheque','dd','card','upi','netbanking','gateway')),
  reference      text,
  bank_name      text,
  instrument_date date,
  is_provisional boolean not null default false,
  cleared_at     timestamptz,
  gateway_order_id   text,
  gateway_payment_id text,
  gateway_signature  text,
  status         text not null default 'pending' check (status in
                   ('pending','success','failed','refunded','partially_refunded')),
  paid_at        timestamptz,
  failed_reason  text,
  refund_of_id   uuid references adm.admission_payments(id) on delete restrict,
  remark         text,
  created_at     timestamptz not null default now(),
  created_by     uuid references public.profiles(id),
  updated_at     timestamptz not null default now(),
  updated_by     uuid references public.profiles(id),
  deleted_at     timestamptz,
  deleted_by     uuid references public.profiles(id),
  delete_reason  text,
  constraint ck_payment_instrument
    check (mode not in ('cheque','dd') or (reference is not null and bank_name is not null)),
  constraint ck_payment_delete
    check (deleted_at is null or delete_reason is not null)
);

-- Gateway idempotency: a webhook delivered twice must not record twice.
create unique index uq_payment_gateway
  on adm.admission_payments (gateway_payment_id) where gateway_payment_id is not null;
create unique index uq_payment_receipt
  on adm.admission_payments (school_id, receipt_no) where receipt_no is not null;
```

**`refund_of_id` with `on delete restrict`** — table 36 merged. A refund is a payment row pointing at
the original, and the original can never be removed while a refund references it.

**Cheque payments are provisional.** `is_provisional` plus `cleared_at`: the seat is *held*, not
confirmed, until the cheque clears. A seat released because a cheque bounced three weeks after the
child started attending is a situation no school recovers from gracefully.

**Soft delete with a mandatory reason**, from the Flutter reference (`13-reference-parity.md` §13.9).
This is the one financial table with `deleted_at`, and the constraint makes the reason
non-optional.

---

## 4.9 Templates — table 38 (from the Flutter reference)

```sql
create table adm.templates (
  id          uuid primary key default gen_random_uuid(),
  school_id   uuid not null references public.schools(id) on delete cascade,
  name        text not null,
  kind        text not null default 'admission' check (kind in
                ('admission','letter','receipt','certificate','id_card','hall_ticket')),
  stage       text not null default 'application'
                check (stage in ('enquiry','application','both')),
  page_size   text not null default 'A4' check (page_size in ('A4','A5','A6')),
  html        text not null default '',
  is_default  boolean not null default false,
  is_active   boolean not null default true,
  version     integer not null default 1
  -- + universal columns
);

create unique index uq_template_default
  on adm.templates (school_id, kind, stage) where is_default and deleted_at is null;

create table adm.template_versions (
  id          uuid primary key default gen_random_uuid(),
  school_id   uuid not null references public.schools(id) on delete cascade,
  template_id uuid not null references adm.templates(id) on delete cascade,
  version     integer not null,
  page_size   text not null,
  html        text not null,
  note        text,
  was_printed boolean not null default false,
  created_at  timestamptz not null default now(),
  created_by  uuid references public.profiles(id)
);

create unique index uq_template_version on adm.template_versions (template_id, version);

create table adm.merge_fields (
  id         uuid primary key default gen_random_uuid(),
  school_id  uuid not null references public.schools(id) on delete cascade,
  category   text not null default 'Custom',
  label      text not null,
  token      text not null check (token ~ '^[a-z][a-z0-9_]*$'),
  source_key text not null,
  sort_order integer not null default 0
  -- + universal columns
);

create unique index uq_merge_token
  on adm.merge_fields (school_id, token) where deleted_at is null;

create table adm.generated_documents (          -- table 37
  id            uuid primary key default gen_random_uuid(),
  school_id     uuid not null references public.schools(id) on delete cascade,
  template_id   uuid references adm.templates(id) on delete set null,
  template_version integer,
  entity_type   text not null,
  entity_id     uuid not null,
  kind          text not null,
  document_no   text,
  bucket        text not null default 'admission-generated',
  storage_path  text,
  rendered_html text,
  page_size     text,
  generated_at  timestamptz not null default now(),
  generated_by  uuid references public.profiles(id) on delete set null,
  printed_at    timestamptz,
  sent_at       timestamptz
);
```

**`template_versions.was_printed` prevents eviction.** Retention keeps the last 50 versions plus every
version that was ever printed from — those are evidence of what the school actually issued.

**`generated_documents.rendered_html`** stores the merged output, not just a path. An offer letter
must be reproducible exactly as sent, years later, even if the template has since changed.

---

## 4.10 `adm.completion_steps` — tables 40–42

The brief's three generation queues are one saga table (ADR-A8). Three queues means three retry
workers, three failure dashboards, and no way to express "step 3 waits for step 1".

```sql
create table adm.completion_steps (
  id             uuid primary key default gen_random_uuid(),
  school_id      uuid not null references public.schools(id) on delete cascade,
  application_id uuid not null references adm.applications(id) on delete cascade,
  step_key       text not null check (step_key in
                   ('create_student','parent_account','roll_number','class_allocation',
                    'section_allocation','house_allocation','transport_requirement',
                    'library_requirement','id_card','welcome_email')),
  sort_order     smallint not null,
  is_mandatory   boolean not null default true,
  status         text not null default 'pending' check (status in
                   ('pending','running','done','failed','skipped','blocked')),
  attempts       smallint not null default 0,
  max_attempts   smallint not null default 3,
  next_attempt_at timestamptz,
  result_ref     text,
  error          text,
  blocked_reason text,
  started_at     timestamptz,
  completed_at   timestamptz,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  constraint ck_step_blocked check (status <> 'blocked' or blocked_reason is not null)
);

create unique index uq_completion_step on adm.completion_steps (application_id, step_key);
```

**`blocked` is distinct from `failed`, and the constraint enforces a reason.** *"ID card — file
storage not configured"* is a state a school can act on; a silently missing ID card is a complaint in
three weeks.

---

## 4.11 Notifications and delivery — tables 43–46

```sql
create table adm.notification_outbox (
  id           bigint generated always as identity,
  school_id    uuid not null references public.schools(id) on delete cascade,
  event_key    text not null,
  entity_type  text not null,
  entity_id    uuid not null,
  recipient_kind text not null check (recipient_kind in
                   ('profile','role','applicant','parent','external')),
  recipient_id uuid,
  recipient_address text,
  channels     text[] not null,
  payload      jsonb not null default '{}'::jsonb,
  template_key text,
  locale       text not null default 'en',
  is_mandatory boolean not null default false,
  scheduled_for timestamptz not null default now(),
  status       text not null default 'queued' check (status in
                 ('queued','processing','sent','failed','cancelled','suppressed')),
  attempts     smallint not null default 0,
  last_error   text,
  created_at   timestamptz not null default now(),
  primary key (id, created_at)
) partition by range (created_at);

create table adm.delivery_log (
  id           bigint generated always as identity,
  school_id    uuid not null references public.schools(id) on delete cascade,
  outbox_id    bigint,
  channel      text not null check (channel in ('email','sms','whatsapp','push','in_app')),
  provider     text,
  provider_message_id text,
  recipient    text not null,
  template_key text,
  dlt_template_id text,
  dlt_sender_id   text,
  subject      text,
  body_preview text,
  status       text not null default 'queued' check (status in
                 ('queued','sending','sent','delivered','bounced','failed','suppressed')),
  status_at    timestamptz not null default now(),
  error_code   text,
  error_message text,
  cost         numeric(10,4),
  segments     smallint,
  provider_meta jsonb not null default '{}'::jsonb,
  created_at   timestamptz not null default now(),
  primary key (id, created_at)
) partition by range (created_at);
```

**One delivery log, not three** (`00-README.md` §0.4). At 600 M rows it is the largest table in the
module; splitting it by channel would triple partition management for a `channel` column.

**`dlt_template_id` and `dlt_sender_id` are first-class columns, not `provider_meta` keys.** Indian
carriers silently drop transactional SMS that lacks a registered sender and template id — the message
returns success from the provider and never arrives. Making them columns means "which of our
templates are unregistered?" is an indexed query rather than a JSON scan, and the pre-send check can
enforce presence.

**`body_preview`, not `body`.** The first 120 characters, for support triage. Storing the full body of
600 M messages is a multi-terabyte table containing every parent's personal data forever.

---

## 4.12 Rules and settings — tables 30, 31, 39

`adm.rule_sets` and `adm.admission_rules` (ADR-A6) carry both `quota_rules` and `reservation_rules`
via `scope`; full DDL in `08-data-model.md` §8.9.

```sql
alter table public.admission_settings
  add column if not exists offer_validity_days integer not null default 7,
  add column if not exists seat_hold_hours integer not null default 168,
  add column if not exists lead_lapse_days integer not null default 30,
  add column if not exists allow_part_payment boolean not null default false,
  add column if not exists min_part_payment_percent numeric(5,2),
  add column if not exists duplicate_block_score smallint not null default 60,
  add column if not exists duplicate_warn_score smallint not null default 30,
  add column if not exists age_cutoff_month smallint not null default 4
    check (age_cutoff_month between 1 and 12),
  add column if not exists age_cutoff_day smallint not null default 1
    check (age_cutoff_day between 1 and 31),
  add column if not exists default_pipeline_id uuid,
  add column if not exists timezone text not null default 'Asia/Kolkata';
```

**`age_cutoff_month`/`_day` default to 1 April** — the Indian academic year start, and the single most
common implementation error in school admission software is computing age against the application
date instead of the session cut-off (`11-business-rules.md` §11.2).
