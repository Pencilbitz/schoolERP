# 02 — Schema: Lead and Application

Tables 1–20 of the reconciled map (`00-README.md` §0.4). Column standards from `01-standards.md` are
assumed and shown only where a table deviates. Indexes are consolidated in `05-indexes-and-search.md`
so each one can be justified against a named query.

---

## 2.1 Shared helpers

```sql
create schema if not exists adm;
grant usage on schema adm to authenticated, service_role;

-- Phone normalisation. Generated columns need an IMMUTABLE function.
create or replace function adm.normalise_phone(p text)
returns text language sql immutable parallel safe set search_path = '' as $$
  select case
    when p is null or btrim(p) = '' then null
    -- strip everything but digits, then apply the Indian default
    when length(regexp_replace(p, '\D', '', 'g')) = 10
      then '+91' || regexp_replace(p, '\D', '', 'g')
    when length(regexp_replace(p, '\D', '', 'g')) = 12
         and regexp_replace(p, '\D', '', 'g') like '91%'
      then '+' || regexp_replace(p, '\D', '', 'g')
    else '+' || regexp_replace(p, '\D', '', 'g')
  end
$$;

create or replace function adm.touch() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  new.updated_by := (select auth.uid());
  return new;
end $$;
```

**`normalise_phone` is `immutable` and pure**, which is what allows it in a generated column. It
cannot look up the tenant's country — so the `+91` default is a constant, and a tenant outside India
supplies E.164 directly. Making it configurable would make it non-immutable and cost the generated
column, which is the entire point (duplicate detection on `98765 43210` vs `+919876543210`).

---

## 2.2 `adm.lead_sources` — table 2

**Purpose.** Where leads come from, with spend attached so cost-per-admission is computable.

```sql
create table adm.lead_sources (
  id          uuid primary key default gen_random_uuid(),
  school_id   uuid not null references public.schools(id) on delete cascade,
  code        text not null,
  label       text not null,
  category    text not null check (category in
                ('walkin','referral','digital','print','event','partner','other')),
  is_active   boolean not null default true,
  sort_order  integer not null default 0,
  created_at  timestamptz not null default now(),
  created_by  uuid references public.profiles(id),
  updated_at  timestamptz not null default now(),
  updated_by  uuid references public.profiles(id),
  deleted_at  timestamptz,
  deleted_by  uuid references public.profiles(id)
);

create unique index uq_lead_sources_code
  on adm.lead_sources (school_id, code) where deleted_at is null;
```

**No `academic_session_id`.** A source spans years (`01-standards.md` §1.2). Spend *is* per period,
so it lives on `adm.campaigns`, not here.

**Seeded from the Flutter reference:** `walk-in · referral · online · phone`, extended with
`website · social · advertisement · other`.

---

## 2.3 `adm.campaigns` — table 3

**Purpose.** A time-boxed marketing effort with a budget, so "did that ₹40,000 Facebook push work?"
has an answer.

```sql
create table adm.campaigns (
  id           uuid primary key default gen_random_uuid(),
  school_id    uuid not null references public.schools(id) on delete cascade,
  org_unit_id  uuid references iam.org_units(id) on delete set null,
  academic_session_id uuid references public.academic_sessions(id),
  source_id    uuid references adm.lead_sources(id) on delete set null,
  code         text not null,
  name         text not null,
  channel      text check (channel in
                 ('facebook','instagram','google','newspaper','hoarding',
                  'radio','event','sms','email','whatsapp','referral','other')),
  starts_on    date not null,
  ends_on      date,
  budget       numeric(12,2) check (budget is null or budget >= 0),
  spend        numeric(12,2) not null default 0 check (spend >= 0),
  target_leads integer check (target_leads is null or target_leads > 0),
  utm_campaign text,
  landing_url  text,
  status       text not null default 'planned'
                 check (status in ('planned','running','paused','completed','cancelled')),
  version      integer not null default 1,
  -- + universal columns
  constraint ck_campaigns_dates check (ends_on is null or ends_on >= starts_on)
);

create unique index uq_campaigns_code
  on adm.campaigns (school_id, code) where deleted_at is null;
create unique index uq_campaigns_utm
  on adm.campaigns (school_id, utm_campaign)
  where utm_campaign is not null and deleted_at is null;
```

**`utm_campaign` is unique per tenant** because it is the join key from an inbound web lead. Two
campaigns sharing a UTM makes attribution unresolvable, and it is silently wrong rather than loudly
broken.

---

## 2.4 `adm.leads` — table 1a

**Purpose.** A person who might apply. Separate from an application (ADR-A2): one lead produces zero
to many applications — two siblings, or one child re-applying next year.

```sql
create table adm.leads (
  id            uuid not null default gen_random_uuid(),
  school_id     uuid not null references public.schools(id) on delete cascade,
  org_unit_id   uuid references iam.org_units(id) on delete set null,
  academic_session_id uuid references public.academic_sessions(id),
  lead_no       text not null,

  student_name  text not null,
  dob           date,
  gender        text,
  class_interest_id uuid references public.classes(id) on delete set null,

  contact_name  text,
  phone         text,
  phone_e164    text generated always as (adm.normalise_phone(phone)) stored,
  alt_phone     text,
  email         citext,
  whatsapp_opt_in boolean not null default false,

  source_id     uuid references adm.lead_sources(id) on delete set null,
  campaign_id   uuid references adm.campaigns(id) on delete set null,
  referred_by_student_id uuid references public.students(id) on delete set null,
  referred_by_staff_id   uuid references public.staff(id)    on delete set null,
  utm           jsonb not null default '{}'::jsonb,
  landing_page  text,

  owner_id      uuid references public.profiles(id) on delete set null,
  assigned_at   timestamptz,
  stage_id      uuid references adm.pipeline_stages(id),
  stage_entered_at timestamptz not null default now(),
  sla_due_at    timestamptz,
  next_action_on   date,
  score         smallint not null default 0 check (score between 0 and 100),

  status        text not null default 'open'
                  check (status in ('open','converted','duplicate','lapsed','lost')),
  merged_into_id uuid,
  lost_reason   text,

  search_tsv    tsvector generated always as (
                  to_tsvector('simple',
                    coalesce(student_name,'') || ' ' || coalesce(contact_name,'') || ' ' ||
                    coalesce(phone,'') || ' ' || coalesce(email::text,''))) stored,

  version       integer not null default 1,
  created_at    timestamptz not null default now(),
  created_by    uuid references public.profiles(id),
  updated_at    timestamptz not null default now(),
  updated_by    uuid references public.profiles(id),
  deleted_at    timestamptz,
  deleted_by    uuid references public.profiles(id),

  primary key (id, created_at)
) partition by range (created_at);
```

**Partitioned monthly on `created_at`** (`01-standards.md` §1.7). 150 M rows at target, append-heavy,
recent-biased, and the highest-volume entity that is not a log.

**The primary key must include the partition key** — hence `(id, created_at)`. Consequences, stated
because they surprise people:

- Foreign keys pointing *at* leads cannot reference `id` alone. `applications.lead_id` is therefore a
  plain uuid with **no FK constraint**, and referential integrity is maintained by trigger plus a
  nightly reconciler. This is the real cost of partitioning this table, and it is accepted because
  the alternative — a 150 M-row unpartitioned table with a 24-month retention requirement — is worse.
- `merged_into_id` is likewise unconstrained.

**`status` distinguishes `lost` from `lapsed`.** Lost is "they told us no"; lapsed is "we never heard
back". Different follow-up, different report line, and collapsing them destroys the only number that
says whether the school is losing people to its own slowness.

---

## 2.5 `adm.lead_activities` — tables 4 and 20

**Purpose.** Every interaction with a lead or application: calls, emails, notes, meetings, system
events. The brief's `admission_followups` and `admission_activity_logs` are the same table filtered
by `kind`.

```sql
create table adm.lead_activities (
  id            bigint generated always as identity,
  school_id     uuid not null references public.schools(id) on delete cascade,
  lead_id       uuid,
  application_id uuid,
  kind          text not null check (kind in
                  ('call','email','sms','whatsapp','visit','note','meeting',
                   'stage_change','task','system')),
  direction     text check (direction in ('inbound','outbound')),
  outcome       text check (outcome in
                  ('connected','no_answer','busy','wrong_number','switched_off',
                   'interested','undecided','not_interested','callback','completed')),
  subject       text,
  body          text,
  happened_at   timestamptz not null default now(),
  duration_seconds integer check (duration_seconds is null or duration_seconds >= 0),
  next_action_on date,
  stage_key     text,
  actor_id      uuid references public.profiles(id) on delete set null,
  actor_kind    text not null default 'user'
                  check (actor_kind in ('user','system','job','applicant')),
  meta          jsonb not null default '{}'::jsonb,
  created_at    timestamptz not null default now(),

  primary key (id, happened_at),
  constraint ck_activity_subject check (lead_id is not null or application_id is not null)
) partition by range (happened_at);
```

**Append-only.** No `updated_at`, no `deleted_at`, no update or delete grant. A logged call is
evidence of what was said and when; editing it destroys the thing it exists for.

**The follow-up filter this table serves** (`13-reference-parity.md` §13.9) —
`all · today · overdue · upcoming · on <date>` — runs against `next_action_on`, and is the single
most-used query in the module. Index in `05-indexes-and-search.md` §5.2.

**Reference parity:** the Flutter `EnquiryFollowup` had `followed_on`, `next_followup_date`, `remark`,
`stage`. Mapped: `happened_at`, `next_action_on`, `body`, `stage_key`. `next_action_on` stays
**nullable** — a call with no scheduled follow-up is a real outcome.

---

## 2.6 `adm.lead_merges` — supporting table 1a

**Purpose.** Record of a duplicate merge, reversible for a window.

```sql
create table adm.lead_merges (
  id            uuid primary key default gen_random_uuid(),
  school_id     uuid not null references public.schools(id) on delete cascade,
  survivor_id   uuid not null,
  merged_id     uuid not null,
  score         smallint not null check (score between 0 and 100),
  signals       jsonb not null,
  field_choices jsonb not null default '{}'::jsonb,
  moved_counts  jsonb not null default '{}'::jsonb,
  reversible_until timestamptz,
  reversed_at   timestamptz,
  reversed_by   uuid references public.profiles(id),
  performed_by  uuid references public.profiles(id),
  performed_at  timestamptz not null default now()
);
```

`moved_counts` records what was carried (`{"activities": 14, "documents": 3, "payments": 1}`) so a
reversal knows exactly what to put back, and so the audit entry can say it.

---

## 2.7 `adm.tasks` — table 5

**Purpose.** Work assigned to a person with a due date. Distinct from an activity (which is a record
of something that happened) and from a notification (which is a message).

```sql
create table adm.tasks (
  id            uuid primary key default gen_random_uuid(),
  school_id     uuid not null references public.schools(id) on delete cascade,
  org_unit_id   uuid references iam.org_units(id) on delete set null,
  lead_id       uuid,
  application_id uuid references adm.applications(id) on delete cascade,
  title         text not null,
  description   text,
  kind          text not null default 'follow_up' check (kind in
                  ('follow_up','call','document_chase','verification','interview',
                   'payment_chase','visit','custom')),
  priority      text not null default 'normal'
                  check (priority in ('low','normal','high','urgent')),
  assignee_id   uuid references public.profiles(id) on delete set null,
  assigned_by   uuid references public.profiles(id) on delete set null,
  due_at        timestamptz,
  remind_at     timestamptz,
  status        text not null default 'open'
                  check (status in ('open','in_progress','done','cancelled','overdue')),
  completed_at  timestamptz,
  completed_by  uuid references public.profiles(id),
  completion_note text,
  version       integer not null default 1
  -- + universal columns
);
```

**`status = 'overdue'` is set by job, never by the client.** A client-computed overdue flag means
every device's clock is part of the business logic.

---

## 2.8 `adm.applications` — table 7

**Purpose.** A submitted intent to join one class in one session. The module's central entity.

Full DDL in `08-data-model.md` §8.4; not repeated. Physical-design additions:

```sql
alter table adm.applications
  add column org_unit_id uuid references iam.org_units(id) on delete set null,
  add column campaign_id uuid references adm.campaigns(id) on delete set null,
  add column version     integer not null default 1,
  add column sla_due_at  timestamptz,
  add column priority    text not null default 'normal'
    check (priority in ('low','normal','high','urgent'));
```

**Not partitioned**, and this is a deliberate decision worth restating: 50 M rows total, ~900 per
school per season, eighteen inbound foreign keys, and routinely queried across years for sibling
lookups and re-applications. Partitioning would break every one of those FKs for a table that indexes
perfectly well as it is.

**`lead_id` has no FK constraint** because `adm.leads` is partitioned (§2.4). Enforced by trigger:

```sql
create or replace function adm.check_lead_exists() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.lead_id is not null and not exists (
       select 1 from adm.leads where id = new.lead_id and school_id = new.school_id) then
    raise exception 'Lead % not found in this school', new.lead_id
      using errcode = '23503';
  end if;
  return new;
end $$;
```

Raising `23503` (foreign_key_violation) deliberately, so callers and PostgREST treat it exactly as a
real FK violation.

---

## 2.9 Application children — tables 8–11

`adm.application_parties` (8) · `adm.application_addresses` · `adm.application_academics` (9) ·
`adm.application_medical` (10) · `adm.application_siblings` (11) · `adm.application_requirements`.

Full DDL in `08-data-model.md` §8.4. Physical notes:

**`application_parties`** carries `govt_id_encrypted bytea` via pgsodium, and is the table the
reference's six parent/guardian field groups map onto. The reference's flat
`father_*`/`mother_*`/`guardian_*` columns become rows with `role`, which is what allows the fourth
case (a grandparent, two guardians after a separation) without a schema change.

**`application_medical`** is 1:1 with the application and holds DPDP-sensitive data. Three
consequences: `notes_encrypted bytea`, excluded from every export except the explicit medical report,
and **read-audited** (`01-standards.md` §1.6).

**`application_siblings`** keeps the reference's two visible slots as the default UI but stores rows
with `student_id` — the verifiable link that gates the sibling quota.

---

## 2.10 `adm.comments` — tables 15 and 16

**Purpose.** Threaded text on a record. Notes and comments merged (`00-README.md` §0.4) —
they differ by audience, not structure.

```sql
create table adm.comments (
  id            uuid primary key default gen_random_uuid(),
  school_id     uuid not null references public.schools(id) on delete cascade,
  entity_type   text not null check (entity_type in
                  ('application','lead','document','interview','offer','payment')),
  entity_id     uuid not null,
  parent_id     uuid references adm.comments(id) on delete cascade,
  body          text not null check (length(btrim(body)) > 0),
  body_html     text,
  visibility    text not null default 'internal'
                  check (visibility in ('internal','shared','applicant')),
  mentions      uuid[] not null default '{}',
  attachments   jsonb not null default '[]'::jsonb,
  is_pinned     boolean not null default false,
  edited_at     timestamptz,
  version       integer not null default 1
  -- + universal columns
);
```

**Polymorphic by `(entity_type, entity_id)` with no FK.** The alternative — six nullable FK columns
with a check that exactly one is set — is enforceable but produces a table nobody can extend and six
indexes where one composite serves. The integrity cost is covered by a nightly orphan reconciler.

**`visibility = 'applicant'` is load-bearing.** A comment marked applicant-visible appears in the
portal. The RLS policy for the portal reads this column, so a staff member's internal note about a
family can never leak — the default is `internal` and changing it is an explicit act.

---

## 2.11 `adm.tags` and `adm.taggables` — tables 17 and 18

**Purpose.** Free classification. Labels merged into tags (`kind`).

```sql
create table adm.tags (
  id         uuid primary key default gen_random_uuid(),
  school_id  uuid not null references public.schools(id) on delete cascade,
  kind       text not null default 'tag' check (kind in ('tag','label')),
  code       text not null,
  label      text not null,
  colour     text not null default 'slate',
  description text,
  is_active  boolean not null default true,
  sort_order integer not null default 0
  -- + universal columns
);

create unique index uq_tags_code
  on adm.tags (school_id, kind, code) where deleted_at is null;

create table adm.taggables (
  tag_id      uuid not null references adm.tags(id) on delete cascade,
  school_id   uuid not null references public.schools(id) on delete cascade,
  entity_type text not null check (entity_type in ('application','lead')),
  entity_id   uuid not null,
  tagged_at   timestamptz not null default now(),
  tagged_by   uuid references public.profiles(id),
  primary key (tag_id, entity_type, entity_id)
);

-- A label is single-select per record; a tag is multi-select.
create unique index uq_taggable_single_label
  on adm.taggables (entity_type, entity_id)
  where tag_id in (select id from adm.tags where kind = 'label');
```

> **Correction.** That partial index is invalid — a predicate cannot contain a subquery. The
> single-label rule is enforced by trigger instead:
>
> ```sql
> create or replace function adm.enforce_single_label() returns trigger
> language plpgsql set search_path = '' as $$
> begin
>   if (select kind from adm.tags where id = new.tag_id) = 'label'
>      and exists (
>        select 1 from adm.taggables t join adm.tags g on g.id = t.tag_id
>        where t.entity_type = new.entity_type and t.entity_id = new.entity_id
>          and g.kind = 'label' and t.tag_id <> new.tag_id)
>   then
>     raise exception 'A record may carry only one label' using errcode = '23505';
>   end if;
>   return new;
> end $$;
> ```
>
> Left visible rather than silently corrected, because "use a partial index" is the obvious first
> instinct here and it does not work.

---

## 2.12 `adm.application_stage_history` — table 19

**Purpose.** Every stage transition, with dwell time. Feeds the funnel, ageing, SLA and velocity
reports.

```sql
create table adm.application_stage_history (
  id             bigint generated always as identity,
  school_id      uuid not null references public.schools(id) on delete cascade,
  application_id uuid not null,
  lead_id        uuid,
  from_stage_id  uuid references adm.pipeline_stages(id),
  to_stage_id    uuid not null references adm.pipeline_stages(id),
  from_category  text,
  to_category    text not null,
  transition_id  uuid references adm.pipeline_transitions(id),
  reason         text,
  actor_id       uuid references public.profiles(id) on delete set null,
  actor_kind     text not null default 'user'
                   check (actor_kind in ('user','system','job','applicant')),
  entered_at     timestamptz not null default now(),
  exited_at      timestamptz,
  duration_seconds integer generated always as (
                   case when exited_at is null then null
                        else extract(epoch from (exited_at - entered_at))::integer end) stored,
  sla_due_at     timestamptz,
  sla_breached   boolean not null default false,

  primary key (id, entered_at)
) partition by range (entered_at);
```

**`from_category` and `to_category` are denormalised on purpose.** Every funnel and velocity query
groups by category, and joining 300 M history rows to `pipeline_stages` to get it is the difference
between a 200 ms report and a 12 s one. They are written by the same trigger that writes the row, and
a stage's category is immutable once its pipeline version is published — so they cannot drift.

**`duration_seconds` is a generated stored column.** Time-in-stage is the most-queried derived value
in the module; computing it at read time across 300 M rows is not viable.

---

## 2.13 `adm.application_amendments`

**Purpose.** Post-submission change control (`07-application-wizard.md` §7.8).

```sql
create table adm.application_amendments (
  id             uuid primary key default gen_random_uuid(),
  school_id      uuid not null references public.schools(id) on delete cascade,
  application_id uuid not null references adm.applications(id) on delete cascade,
  field_path     text not null,
  old_value      jsonb,
  new_value      jsonb,
  is_critical    boolean not null default false,
  reason         text not null check (length(btrim(reason)) >= 10),
  status         text not null default 'pending'
                   check (status in ('pending','approved','rejected','applied')),
  approval_request_id uuid,
  requested_by   uuid references public.profiles(id),
  requested_at   timestamptz not null default now(),
  decided_by     uuid references public.profiles(id),
  decided_at     timestamptz,
  applied_at     timestamptz
);
```

Critical fields — name, DOB, gender, class, quota — set `is_critical` by trigger from a configured
list, because each of them can invalidate an age check, a quota claim or a seat.
