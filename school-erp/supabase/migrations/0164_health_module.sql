-- =============================================================================
-- 0164 — HEALTH & MEDICAL RECORDS: nurse visits, immunization, medicine stock,
-- and incident escalation.
--
-- 0102 gave every student a health register (`student_health_checkups`) and a
-- conduct-and-incident register (`student_incidents`); 0154 made both
-- confidential under a dedicated `students.health` resource. What's added
-- here is additive, not a redesign:
--
--   * `nurse_visits`       — a same-day "who came to the nurse's room today"
--                            log. Different in kind from a periodic checkup:
--                            a checkup is scheduled, a visit is walk-in.
--   * `student_immunizations` + `immunization_schedule` — a vaccine given on
--                            a date, checked against a school-configurable
--                            master, so a due-or-overdue report is a query
--                            rather than a memory.
--   * `health_medicines` + `nurse_visit_medicines` — what was given from the
--                            nurse-room stock, so the stock count and the
--                            usage report are the same data, not two ledgers.
--   * `incident_follow_ups` — turns "follow-up notes until closed" into a
--                            real log instead of one field a second note
--                            overwrites.
--   * New columns on `student_incidents` — hospital referral (name,
--                            transport, staff), what/where/witnesses, and a
--                            staff-entered parent acknowledgement. The
--                            category list widens to cover injury/illness,
--                            since a major nurse visit escalates into this
--                            same table (0154's own description already
--                            names it as covering "incident follow-up" for
--                            health, not only conduct).
--   * New columns on `student_health_checkups` — hearing screening and
--                            corrective-aid usage, alongside the vision
--                            fields already there.
--
-- Every new per-student table is gated on the `students.health` resource
-- 0154 created for exactly this purpose (legacy_page_key `'health'`), not the
-- older `'students'` gate the two existing tables still use — changing their
-- gate is a separate, riskier migration and is not done here.
--
-- No new IAM resource, no new role_grants: `students.health` already carries
-- full allowed_actions and an admin wildcard grant from 0154. This migration
-- only teaches `iam.scope_map` about four more tables and calls the existing
-- `public.apply_tenant_rls()` generator on six.
--
-- Idempotent — safe to run repeatedly.
-- =============================================================================

/* -------------------------------------------------------------------------- */
/* 1. Medicine stock — a school-wide master                                   */
/* -------------------------------------------------------------------------- */

create table if not exists public.health_medicines (
  id            uuid primary key default gen_random_uuid(),
  school_id     uuid not null references public.schools(id) on delete cascade,
  name          text not null check (length(btrim(name)) >= 1),
  unit          text,
  -- No floor at zero: a nurse must still be able to log that a medicine was
  -- given even when the stock count is stale or wrong. A negative balance is
  -- a reconciliation signal for the Medicine Stock Usage Report, not an error
  -- that should have blocked a child's treatment.
  stock_qty     numeric(10,2) not null default 0,
  reorder_level numeric(10,2) not null default 0 check (reorder_level >= 0),
  is_active     boolean not null default true,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

create unique index if not exists idx_health_medicines_name
  on public.health_medicines (school_id, lower(name));

drop trigger if exists trg_health_medicines_touch on public.health_medicines;
create trigger trg_health_medicines_touch before update on public.health_medicines
  for each row execute function public.touch_updated_at();

/* -------------------------------------------------------------------------- */
/* 2. Immunization schedule — a school-wide, configurable master              */
/* -------------------------------------------------------------------------- */

create table if not exists public.immunization_schedule (
  id                     uuid primary key default gen_random_uuid(),
  school_id              uuid not null references public.schools(id) on delete cascade,
  vaccine_name           text not null check (length(btrim(vaccine_name)) >= 1),
  recommended_age_months integer check (recommended_age_months is null or recommended_age_months >= 0),
  sort_order             integer not null default 0,
  is_active              boolean not null default true,
  created_at             timestamptz not null default now(),
  updated_at             timestamptz not null default now()
);

create unique index if not exists idx_immunization_schedule_name
  on public.immunization_schedule (school_id, lower(vaccine_name));

drop trigger if exists trg_immunization_schedule_touch on public.immunization_schedule;
create trigger trg_immunization_schedule_touch before update on public.immunization_schedule
  for each row execute function public.touch_updated_at();

/* -------------------------------------------------------------------------- */
/* 3. Student immunizations                                                   */
/* -------------------------------------------------------------------------- */

create table if not exists public.student_immunizations (
  id             uuid primary key default gen_random_uuid(),
  school_id      uuid not null references public.schools(id) on delete cascade,
  student_id     uuid not null references public.students(id) on delete cascade,
  class_id       uuid references public.classes(id) on delete set null,
  section_id     uuid references public.sections(id) on delete set null,

  -- Nullable: a school may record a one-off vaccine that isn't on its own
  -- master. `vaccine_name` is copied at entry time so the record still reads
  -- correctly if the master row is later renamed or deactivated.
  schedule_id    uuid references public.immunization_schedule(id) on delete set null,
  vaccine_name   text not null check (length(btrim(vaccine_name)) >= 1),

  date_given     date not null default current_date,
  next_due_date  date,
  notes          text,

  recorded_by    uuid references public.profiles(id) on delete set null,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),

  constraint student_immunizations_due_ck
    check (next_due_date is null or next_due_date >= date_given)
);

create index if not exists idx_student_immunizations_student
  on public.student_immunizations (school_id, student_id, date_given desc);

-- The Immunization Due Report's whole query: everyone with a next dose on
-- the calendar, soonest first.
create index if not exists idx_student_immunizations_due
  on public.student_immunizations (school_id, next_due_date)
  where next_due_date is not null;

drop trigger if exists trg_student_immunizations_touch on public.student_immunizations;
create trigger trg_student_immunizations_touch before update on public.student_immunizations
  for each row execute function public.touch_updated_at();

/* -------------------------------------------------------------------------- */
/* 4. Nurse visits                                                            */
/* -------------------------------------------------------------------------- */

create table if not exists public.nurse_visits (
  id                  uuid primary key default gen_random_uuid(),
  school_id           uuid not null references public.schools(id) on delete cascade,
  student_id          uuid not null references public.students(id) on delete cascade,
  class_id            uuid references public.classes(id) on delete set null,
  section_id          uuid references public.sections(id) on delete set null,

  visited_at          timestamptz not null default now(),
  -- Free text on purpose, like student_incidents.reported_by: "self" or the
  -- name of the teacher who sent the child down is not a fixed list.
  referred_by         text,
  symptoms            text,

  -- Same free-text style as student_health_checkups.bp: a nurse copies what
  -- was measured, in whatever form it was measured in.
  temperature         text,
  pulse               integer check (pulse is null or (pulse > 0 and pulse < 300)),
  bp                  text,

  action_taken        text,
  rest_given          boolean not null default false,
  sent_back_to_class  boolean not null default true,

  severity            text not null default 'minor'
                      check (severity in ('minor', 'moderate', 'major')),

  -- Set by the escalation trigger below when severity is 'major'. Nullable:
  -- most visits never need one.
  incident_id         uuid references public.student_incidents(id) on delete set null,

  recorded_by         uuid references public.profiles(id) on delete set null,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);

create index if not exists idx_nurse_visits_student
  on public.nurse_visits (school_id, student_id, visited_at desc);

-- The day's log, and the Frequent-Visit Report's source query (count per
-- student over a caller-chosen window — computed on read, not a stored flag).
create index if not exists idx_nurse_visits_school_date
  on public.nurse_visits (school_id, visited_at desc);

drop trigger if exists trg_nurse_visits_touch on public.nurse_visits;
create trigger trg_nurse_visits_touch before update on public.nurse_visits
  for each row execute function public.touch_updated_at();

/* -------------------------------------------------------------------------- */
/* 5. Medicine given per visit, and the stock it comes out of                 */
/* -------------------------------------------------------------------------- */

create table if not exists public.nurse_visit_medicines (
  id             uuid primary key default gen_random_uuid(),
  school_id      uuid not null references public.schools(id) on delete cascade,
  nurse_visit_id uuid not null references public.nurse_visits(id) on delete cascade,
  medicine_id    uuid not null references public.health_medicines(id) on delete restrict,
  dosage         text,
  quantity       numeric(10,2) not null check (quantity > 0),
  created_at     timestamptz not null default now()
);

create index if not exists idx_nurse_visit_medicines_visit
  on public.nurse_visit_medicines (nurse_visit_id);
-- The Medicine Stock Usage Report's join key.
create index if not exists idx_nurse_visit_medicines_medicine
  on public.nurse_visit_medicines (medicine_id);

-- Stock moves with the line, not with a separate "adjust stock" step a nurse
-- can forget. Symmetric on delete, so correcting a mis-entered visit puts the
-- stock back rather than leaving it silently short.
create or replace function public.adjust_medicine_stock_on_usage()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    update public.health_medicines
       set stock_qty = stock_qty - new.quantity
     where id = new.medicine_id;
    return new;
  elsif tg_op = 'DELETE' then
    update public.health_medicines
       set stock_qty = stock_qty + old.quantity
     where id = old.medicine_id;
    return old;
  end if;
  return null;
end $$;

drop trigger if exists trg_nurse_visit_medicines_stock on public.nurse_visit_medicines;
create trigger trg_nurse_visit_medicines_stock
  after insert or delete on public.nurse_visit_medicines
  for each row execute function public.adjust_medicine_stock_on_usage();

/* -------------------------------------------------------------------------- */
/* 6. Incident follow-ups                                                     */
/* -------------------------------------------------------------------------- */

create table if not exists public.incident_follow_ups (
  id          uuid primary key default gen_random_uuid(),
  school_id   uuid not null references public.schools(id) on delete cascade,
  incident_id uuid not null references public.student_incidents(id) on delete cascade,
  noted_on    date not null default current_date,
  note        text not null check (length(btrim(note)) >= 1),
  created_by  uuid references public.profiles(id) on delete set null,
  created_at  timestamptz not null default now()
);

create index if not exists idx_incident_follow_ups_incident
  on public.incident_follow_ups (incident_id, noted_on desc);

/* -------------------------------------------------------------------------- */
/* 7. Escalation and hospital-referral fields on student_incidents            */
/* -------------------------------------------------------------------------- */

alter table public.student_incidents
  add column if not exists nurse_visit_id     uuid references public.nurse_visits(id) on delete set null,
  add column if not exists location           text,
  add column if not exists witnesses          text,
  add column if not exists hospital_name      text,
  add column if not exists transport_mode     text,
  add column if not exists accompanying_staff text,
  -- Staff-entered, not a parent read-receipt: "Mother confirmed by phone at
  -- 3:40pm." A real parent-portal acknowledgement is a bigger, separate
  -- feature; this is the honest version of "logged with acknowledgement
  -- status" that ships today.
  add column if not exists parent_ack_at      timestamptz,
  add column if not exists parent_ack_note    text;

alter table public.student_incidents
  drop constraint if exists student_incidents_ack_ck;
alter table public.student_incidents
  add constraint student_incidents_ack_ck
  check (parent_ack_at is null or parents_informed);

create index if not exists idx_student_incidents_nurse_visit
  on public.student_incidents (nurse_visit_id)
  where nurse_visit_id is not null;

-- Widen the category list: a nurse visit escalates as 'injury' or 'illness',
-- neither of which existed in 0102's conduct-focused list.
alter table public.student_incidents
  drop constraint if exists student_incidents_category_check;
alter table public.student_incidents
  add constraint student_incidents_category_check
  check (category in ('discipline', 'bullying', 'property', 'attendance',
                      'uniform', 'academic', 'safety', 'commendation',
                      'injury', 'illness', 'other'));

/* -------------------------------------------------------------------------- */
/* 8. Vision & hearing corrective-aid usage on the checkup register           */
/* -------------------------------------------------------------------------- */

alter table public.student_health_checkups
  add column if not exists hearing_left     text,
  add column if not exists hearing_right    text,
  add column if not exists uses_glasses     boolean not null default false,
  add column if not exists uses_hearing_aid boolean not null default false;

/* -------------------------------------------------------------------------- */
/* 9. Major nurse visit → linked incident, automatically                     */
/*                                                                            */
/* Resolves class/section straight from `students` rather than trusting      */
/* NEW.class_id/section_id, so it does not depend on trigger firing order    */
/* against the scope-sync trigger added in §10.                              */
/* -------------------------------------------------------------------------- */

create or replace function public.escalate_major_nurse_visit()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_class_id   uuid;
  v_section_id uuid;
  v_description text;
begin
  if new.severity <> 'major' or new.incident_id is not null then
    return new;
  end if;

  select s.class_id, s.section_id into v_class_id, v_section_id
    from public.students s where s.id = new.student_id;

  v_description := case
    when length(btrim(coalesce(new.symptoms, ''))) >= 3 then new.symptoms
    else 'Escalated automatically from a major-severity nurse visit.'
  end;

  insert into public.student_incidents
    (school_id, student_id, class_id, section_id, occurred_on, category, severity,
     description, action_taken, nurse_visit_id, reported_by, recorded_by)
  values
    (new.school_id, new.student_id, v_class_id, v_section_id, new.visited_at::date,
     'illness', 'major', v_description, new.action_taken, new.id,
     'Nurse visit log', new.recorded_by)
  returning id into new.incident_id;

  return new;
end $$;

drop trigger if exists trg_nurse_visits_escalate on public.nurse_visits;
create trigger trg_nurse_visits_escalate before insert on public.nurse_visits
  for each row execute function public.escalate_major_nurse_visit();

/* -------------------------------------------------------------------------- */
/* 10. Keep the scope columns true (extends 0102's trigger to two more)       */
/* -------------------------------------------------------------------------- */

do $$
declare t text;
begin
  foreach t in array array['student_immunizations', 'nurse_visits'] loop
    execute format('drop trigger if exists %I on public.%I', 'trg_' || t || '_scope', t);
    execute format(
      'create trigger %I before insert or update of student_id on public.%I
         for each row execute function public.sync_student_file_scope_ids()',
      'trg_' || t || '_scope', t);
  end loop;
end $$;

/* -------------------------------------------------------------------------- */
/* 11. Scope and RLS                                                          */
/*                                                                            */
/* Per-student tables narrow by class/section, like student_health_checkups. */
/* The two masters and the two child tables (nurse_visit_medicines,          */
/* incident_follow_ups) get no scope_map row, exactly like                   */
/* front_office_gate_pass_approvals: apply_tenant_rls() then falls back to   */
/* its plain tenant+permission shape, which is what a master or a child      */
/* narrowed only by its parent needs.                                        */
/* -------------------------------------------------------------------------- */

insert into iam.scope_map
  (table_name, resource_path, branch_col, department_col, class_col, section_col,
   owner_col, owner_kind, note)
values
  ('health_medicines', 'students.health', null, null, null, null, null, null,
   'School-wide stock master; nothing to narrow further.'),
  ('immunization_schedule', 'students.health', null, null, null, null, null, null,
   'School-wide, configurable master; nothing to narrow further.'),
  ('student_immunizations', 'students.health', null, null, 'class_id', 'section_id', null, null,
   'A vaccination record follows the class the student was in when it was given.'),
  ('nurse_visits', 'students.health', null, null, 'class_id', 'section_id', null, null,
   'A visit is filed where the child was when it happened, matching student_health_checkups (0102).')
on conflict (table_name) do update
  set resource_path = excluded.resource_path,
      class_col     = excluded.class_col,
      section_col   = excluded.section_col,
      note          = excluded.note;

select public.apply_tenant_rls('health_medicines', 'health');
select public.apply_tenant_rls('immunization_schedule', 'health');
select public.apply_tenant_rls('student_immunizations', 'health');
select public.apply_tenant_rls('nurse_visits', 'health');
select public.apply_tenant_rls('nurse_visit_medicines', 'health');
select public.apply_tenant_rls('incident_follow_ups', 'health');

/* -------------------------------------------------------------------------- */
/* 12. Prove it                                                               */
/* -------------------------------------------------------------------------- */

do $$
declare
  v_missing text;
  v_policy_count integer;
begin
  select string_agg(format('%s.%s', t.table_name, t.column_name), ', ')
    into v_missing
    from (values
      ('health_medicines', 'stock_qty'),
      ('immunization_schedule', 'vaccine_name'),
      ('student_immunizations', 'next_due_date'),
      ('nurse_visits', 'severity'),
      ('nurse_visit_medicines', 'quantity'),
      ('incident_follow_ups', 'note'),
      ('student_incidents', 'hospital_name'),
      ('student_incidents', 'parent_ack_at'),
      ('student_incidents', 'nurse_visit_id'),
      ('student_health_checkups', 'uses_hearing_aid')
    ) as t(table_name, column_name)
   where not exists (
     select 1 from information_schema.columns c
      where c.table_schema = 'public'
        and c.table_name   = t.table_name
        and c.column_name  = t.column_name);

  if v_missing is not null then
    raise exception '0164: health module tables are not the shape this migration describes — missing: %', v_missing;
  end if;

  select count(*) into v_policy_count
    from pg_policies
   where schemaname = 'public'
     and tablename in ('health_medicines', 'immunization_schedule', 'student_immunizations',
                       'nurse_visits', 'nurse_visit_medicines', 'incident_follow_ups');

  if v_policy_count <> 24 then
    raise exception '0164: expected 24 policies across the six new tables, found %', v_policy_count;
  end if;

  if not exists (
    select 1 from pg_trigger where tgname = 'trg_nurse_visits_escalate'
      and tgrelid = 'public.nurse_visits'::regclass)
  then
    raise exception '0164: the major-visit escalation trigger was not created';
  end if;

  if not exists (
    select 1 from pg_constraint
     where conname = 'student_incidents_category_check'
       and pg_get_constraintdef(oid) like '%injury%')
  then
    raise exception '0164: student_incidents.category was not widened to include injury/illness';
  end if;
end $$;

notify pgrst, 'reload schema';
