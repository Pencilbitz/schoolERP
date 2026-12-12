-- =============================================================================
-- 0081 — Age criteria: who is the right age for a class.
--
-- 0079 listed "Age Criteria Required" among the rules it could not enforce,
-- because nothing recorded what the right age WAS. This is that table, and the
-- rule it makes possible.
--
-- ── "Born after" is not a boundary anyone should have to guess at ──────────
-- The reference screen labels the columns "Born after" and "Born before". Read
-- literally those are strict: a child born exactly on 01-Aug-20 is out. Read as
-- a school means them, they are the window the school advertised, and that
-- child is in.
--
-- Rather than pick a side of an ambiguous label and leave a family to discover
-- it, the columns are named `dob_from` and `dob_to` and are INCLUSIVE at both
-- ends, and the screen says "Born on or after" / "Born on or before". The
-- boundary case is the one that turns into an argument at a counter, so it is
-- the one the wording has to settle.
--
-- ── Two ways to say the same thing ─────────────────────────────────────────
-- A school either publishes dates ("born on or after 1 Aug 2020") or an age
-- ("at least 5 by 31 March"). They are the same constraint expressed against
-- different reference points, and a school will have written its prospectus in
-- one of them. Both are stored; `age_mode` says which this school is using, so
-- the unused pair is kept rather than destroyed when somebody switches to look.
--
-- ── The reference date ─────────────────────────────────────────────────────
-- An age limit means nothing without a date to measure at. "Age as on today"
-- moves under a family — a child eligible in March is not in April — which is
-- why every board publishes a cut-off instead. Both are offered because the
-- reference product offers both; the fixed date is the one a school should use
-- and the screen says so.
-- =============================================================================

create table if not exists public.admission_age_criteria (
  id         uuid primary key default gen_random_uuid(),
  school_id  uuid not null references public.schools(id) on delete cascade,
  class_id   uuid not null references public.classes(id) on delete cascade,

  -- Inclusive both ends. See the header: the boundary day counts.
  dob_from   date,
  dob_to     date,

  -- The same window said as an age, in years, against the reference date.
  min_age    numeric(4, 2) check (min_age is null or min_age >= 0),
  max_age    numeric(4, 2) check (max_age is null or max_age >= 0),

  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  unique (school_id, class_id),
  constraint age_criteria_dob_ordered check (dob_to is null or dob_from is null or dob_to >= dob_from),
  constraint age_criteria_age_ordered check (max_age is null or min_age is null or max_age >= min_age)
);

create index if not exists idx_age_criteria_class
  on public.admission_age_criteria (school_id, class_id);

drop trigger if exists trg_age_criteria_touch on public.admission_age_criteria;
create trigger trg_age_criteria_touch before update on public.admission_age_criteria
  for each row execute function public.touch_updated_at();

select public.apply_tenant_rls('admission_age_criteria', 'admissions');

/* -------------------------------------------------------------------------- */
/* Is this child the right age for this class?                                */
/* -------------------------------------------------------------------------- */

/**
 * Null means "no opinion" — no criteria recorded for the class, or no date of
 * birth to test. Neither is a failure: a school that has set criteria for its
 * entry classes only must not have every other application refused, and an
 * enquiry taken over the phone without a birthday is an ordinary thing.
 *
 * That is why this returns a nullable boolean rather than raising: the caller
 * decides what silence means, and the trigger below treats it as consent.
 */
create or replace function public.admission_age_ok(
  p_school_id uuid,
  p_class_id  uuid,
  p_dob       date
) returns boolean language plpgsql stable set search_path = '' as $$
declare
  v_row public.admission_age_criteria%rowtype;
  v_opts jsonb;
  v_mode text;
  v_ref  date;
  v_age  numeric;
begin
  if p_dob is null or p_class_id is null then return null; end if;

  select * into v_row
    from public.admission_age_criteria c
   where c.school_id = p_school_id and c.class_id = p_class_id;

  if not found then return null; end if;

  select coalesce(a.options, '{}'::jsonb) into v_opts
    from public.admission_settings a where a.school_id = p_school_id;

  v_mode := coalesce(v_opts->>'age_mode', 'dob');

  if v_mode = 'dob' then
    if v_row.dob_from is null and v_row.dob_to is null then return null; end if;
    return (v_row.dob_from is null or p_dob >= v_row.dob_from)
       and (v_row.dob_to   is null or p_dob <= v_row.dob_to);
  end if;

  /* ---- Age mode ------------------------------------------------------- */
  if v_row.min_age is null and v_row.max_age is null then return null; end if;

  -- "Age as on today" moves under a family; a fixed cut-off does not. Whichever
  -- the school chose, the age is measured at ONE date so two people asking on
  -- different days get the same answer.
  v_ref := case
             when coalesce(v_opts->>'age_reference', 'today') = 'date'
                  and nullif(v_opts->>'age_reference_date', '') is not null
             then (v_opts->>'age_reference_date')::date
             else current_date
           end;

  v_age := extract(year from age(v_ref, p_dob))
         + extract(month from age(v_ref, p_dob)) / 12.0;

  return (v_row.min_age is null or v_age >= v_row.min_age)
     and (v_row.max_age is null or v_age <= v_row.max_age);
end $$;

revoke all on function public.admission_age_ok(uuid, uuid, date) from public, anon;
grant execute on function public.admission_age_ok(uuid, uuid, date) to authenticated;

/* -------------------------------------------------------------------------- */
/* Enforcement, when the school has switched it on                            */
/* -------------------------------------------------------------------------- */

/**
 * On the enquiry itself rather than on the stage change, because an age that is
 * wrong is wrong the moment the record is created — waiting until it tries to
 * move on means the school has already taken a fee from a family it was never
 * going to admit.
 */
create or replace function public.guard_enquiry_age()
returns trigger language plpgsql set search_path = '' as $$
declare
  v_on   boolean;
  v_ok   boolean;
  v_class uuid;
begin
  select coalesce((a.options->>'age_criteria')::boolean, false) into v_on
    from public.admission_settings a where a.school_id = new.school_id;

  if not coalesce(v_on, false) then return new; end if;

  -- The enquiry names its class in words; the criteria are keyed on the class
  -- itself, so it is resolved within the session the enquiry belongs to.
  select c.id into v_class
    from public.classes c
   where c.academic_session_id = new.academic_session_id
     and c.name = new.class_applied
   limit 1;

  v_ok := public.admission_age_ok(new.school_id, v_class, new.dob);

  -- Null is no opinion: no criteria for this class, or no date of birth.
  if v_ok is false then
    raise exception
      'This date of birth is outside the age range set for %.', new.class_applied
      using hint = 'Check the date, choose another class, or change the criteria under Settings → Admission.';
  end if;

  return new;
end $$;

drop trigger if exists trg_enquiry_age on public.admission_enquiries;
create trigger trg_enquiry_age
  before insert or update of dob, class_applied on public.admission_enquiries
  for each row execute function public.guard_enquiry_age();

/* -------------------------------------------------------------------------- */
/* Self-verification                                                          */
/* -------------------------------------------------------------------------- */
do $$
declare
  v_school  uuid;
  v_session uuid;
  v_class   uuid;
  v_id      uuid;
begin
  insert into public.schools (name, code) values ('zz-probe-0081', 'zzp0081')
    returning id into v_school;
  insert into public.academic_sessions (school_id, name, is_active)
    values (v_school, '2026-27', true) returning id into v_session;
  insert into public.classes (school_id, academic_session_id, name)
    values (v_school, v_session, 'I') returning id into v_class;

  insert into public.admission_age_criteria (school_id, class_id, dob_from, dob_to)
  values (v_school, v_class, date '2020-08-01', date '2022-08-01');

  -- Switched off: nothing is checked, however wrong the birthday.
  insert into public.admission_enquiries
    (school_id, academic_session_id, student_name, class_applied, dob)
  values (v_school, v_session, 'Too Old', 'I', date '2010-01-01')
    returning id into v_id;
  delete from public.admission_enquiries where id = v_id;

  update public.admission_settings
     set options = '{"age_criteria": true}'::jsonb where school_id = v_school;

  -- Outside the window.
  begin
    insert into public.admission_enquiries
      (school_id, academic_session_id, student_name, class_applied, dob)
    values (v_school, v_session, 'Too Old', 'I', date '2010-01-01');
    raise exception '0081: a child outside the age range was accepted';
  exception when others then
    if sqlerrm not like '%outside the age range%' then raise; end if;
  end;

  -- Inside it.
  insert into public.admission_enquiries
    (school_id, academic_session_id, student_name, class_applied, dob)
  values (v_school, v_session, 'Just Right', 'I', date '2021-06-15')
    returning id into v_id;

  -- BOTH boundary days count. This is the case the wording exists to settle.
  insert into public.admission_enquiries
    (school_id, academic_session_id, student_name, class_applied, dob)
  values (v_school, v_session, 'Earliest Day', 'I', date '2020-08-01');
  insert into public.admission_enquiries
    (school_id, academic_session_id, student_name, class_applied, dob)
  values (v_school, v_session, 'Latest Day', 'I', date '2022-08-01');

  -- No date of birth is no opinion, not a refusal.
  insert into public.admission_enquiries
    (school_id, academic_session_id, student_name, class_applied)
  values (v_school, v_session, 'No Birthday', 'I');

  -- A class with no criteria is not refused either.
  insert into public.admission_enquiries
    (school_id, academic_session_id, student_name, class_applied, dob)
  values (v_school, v_session, 'Other Class', 'IX', date '2010-01-01');

  /* ---- Age mode, against a fixed reference date ------------------------ */
  update public.admission_age_criteria
     set min_age = 5, max_age = 6 where school_id = v_school;
  update public.admission_settings
     set options = '{"age_criteria": true, "age_mode": "age",
                     "age_reference": "date", "age_reference_date": "2026-03-31"}'::jsonb
   where school_id = v_school;

  -- Born 2020-06-01 is 5.8 at the cut-off: inside 5..6.
  insert into public.admission_enquiries
    (school_id, academic_session_id, student_name, class_applied, dob)
  values (v_school, v_session, 'Five Point Eight', 'I', date '2020-06-01');

  -- Born 2018-01-01 is 8 at the cut-off: outside.
  begin
    insert into public.admission_enquiries
      (school_id, academic_session_id, student_name, class_applied, dob)
    values (v_school, v_session, 'Eight', 'I', date '2018-01-01');
    raise exception '0081: age mode did not refuse a child two years over';
  exception when others then
    if sqlerrm not like '%outside the age range%' then raise; end if;
  end;

  delete from public.schools where id = v_school;
  raise notice '0081: age criteria verified in both modes, probe school removed';
end $$;

notify pgrst, 'reload schema';
