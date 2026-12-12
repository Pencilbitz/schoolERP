-- =============================================================================
-- 0546 — an attendance fact belongs to a year
--
-- ── What was wrong ──────────────────────────────────────────────────────────
-- `attendance_month_facts` and `attendance_consecutive_absences` are the two
-- aggregates every attendance report is built on, and neither could be asked
-- about a particular academic year. They took a window of dates and counted
-- every register row inside it, whichever session that row was filed under.
--
-- That was survivable while the roll they are joined against was equally
-- unscoped — both halves were wrong the same way, so the report at least
-- agreed with itself. It stops being survivable now that the application side
-- scopes the roll: a year-correct denominator over a year-agnostic numerator
-- is a percentage that is wrong in a NEW way, and the two numbers on the page
-- would be answering different questions.
--
-- ── Why the dates are not enough ────────────────────────────────────────────
-- The tempting argument is that April–June 2026 can only be 2026-27, so the
-- window already names the year. It does not. A school preparing next year
-- marks days in a session that is not the one the reader has selected — the
-- demo tenant has exactly this shape, a 2027-28 session holding one child
-- enrolled into a UKG that also exists in 2026-27. Two sessions can also
-- overlap outright: nothing in `academic_sessions` forbids it, and schools
-- that run a summer term as its own session do it on purpose.
--
-- ── Why this drops the existing overloads ───────────────────────────────────
-- 0178 is the cautionary tale and it is worth repeating rather than
-- rediscovering. `create or replace function f(a, b, c default null)` does NOT
-- replace `f(a, b)` — Postgres keys a function's identity on its parameter
-- TYPE LIST, so a defaulted parameter makes a second function, not a new
-- version of the first. PostgREST does not perform SQL's default-argument
-- overload resolution: given `{p_from, p_to}` and two candidates it refuses
-- with PGRST203, which is how 0176 broke the live report page the day it was
-- applied.
--
-- So each function here is created in its new shape and its previous shape is
-- dropped in the same transaction, leaving exactly one candidate per name. A
-- caller that names neither `p_school_id` nor `p_session_id` — which is every
-- interactive call — resolves to it and behaves as it did before.
--
-- ── Why `p_session_id` defaults to null rather than to the active year ──────
-- Null means "every year", which is what these functions have always done and
-- is the only answer that cannot silently change an existing caller's numbers.
-- The scheduled email dispatcher and the report screens both pass a session
-- explicitly; anything that does not is asking the old question and gets the
-- old answer.
-- =============================================================================

begin;

-- -----------------------------------------------------------------------------
-- The month's counts, now answerable about one session.
-- -----------------------------------------------------------------------------

create or replace function public.attendance_month_facts(
  p_from date, p_to date, p_school_id uuid default null, p_session_id uuid default null
)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object(
    -- Marks per class-section per status.
    'by_class', coalesce((
      select jsonb_agg(jsonb_build_object(
               'class_name', t.class_name, 'section', t.section,
               'status', t.status, 'n', t.n))
        from (select a.class_name, a.section, a.status, count(*) as n
                from public.attendance a
               where a.date between p_from and p_to
                 and (p_school_id is null or a.school_id = p_school_id)
                 and (p_session_id is null or a.academic_session_id = p_session_id)
               group by 1, 2, 3) t
    ), '[]'::jsonb),

    -- Distinct non-holiday dates each class-section actually marked. This is
    -- the working-day count, and it follows the register rather than an ideal
    -- calendar so that a Sunday nobody marked is not an absence.
    'class_days', coalesce((
      select jsonb_agg(jsonb_build_object(
               'class_name', t.class_name, 'section', t.section, 'days', t.days))
        from (select a.class_name, a.section, count(distinct a.date) as days
                from public.attendance a
               where a.date between p_from and p_to and a.status <> 'holiday'
                 and (p_school_id is null or a.school_id = p_school_id)
                 and (p_session_id is null or a.academic_session_id = p_session_id)
               group by 1, 2) t
    ), '[]'::jsonb),

    -- Per child, for the defaulter list. Holidays excluded here because they
    -- are excluded from the percentage.
    'by_student', coalesce((
      select jsonb_agg(jsonb_build_object(
               'student_id', t.student_id, 'status', t.status, 'n', t.n))
        from (select a.student_id, a.status, count(*) as n
                from public.attendance a
               where a.date between p_from and p_to and a.status <> 'holiday'
                 and (p_school_id is null or a.school_id = p_school_id)
                 and (p_session_id is null or a.academic_session_id = p_session_id)
               group by 1, 2) t
    ), '[]'::jsonb),

    -- The trend line: how full the school was on each date.
    'by_date', coalesce((
      select jsonb_agg(jsonb_build_object('date', t.date, 'status', t.status, 'n', t.n))
        from (select a.date, a.status, count(*) as n
                from public.attendance a
               where a.date between p_from and p_to and a.status <> 'holiday'
                 and (p_school_id is null or a.school_id = p_school_id)
                 and (p_session_id is null or a.academic_session_id = p_session_id)
               group by 1, 2) t
    ), '[]'::jsonb),

    -- How much of the month a machine wrote.
    'by_source', coalesce((
      select jsonb_agg(jsonb_build_object('source', t.source, 'n', t.n))
        from (select a.source, count(*) as n
                from public.attendance a
               where a.date between p_from and p_to
                 and (p_school_id is null or a.school_id = p_school_id)
                 and (p_session_id is null or a.academic_session_id = p_session_id)
               group by 1) t
    ), '[]'::jsonb),

    -- Staff, which RLS gates on the `staff` page rather than `attendance`: a
    -- caller without that grant simply gets nothing here, which is correct.
    --
    -- Deliberately NOT filtered by `p_session_id`. `staff_attendance_days` has
    -- no session column and should not grow one: employment is continuous and
    -- a teacher does not restart in April. The window of dates is the only
    -- scope this half has ever had, and narrowing it by a year the table does
    -- not record would mean filtering on a guess.
    'staff', coalesce((
      select jsonb_agg(jsonb_build_object('status', t.status, 'n', t.n))
        from (select d.status, count(*) as n
                from public.staff_attendance_days d
               where d.date between p_from and p_to
                 and (p_school_id is null or d.school_id = p_school_id)
               group by 1) t
    ), '[]'::jsonb)
  )
$$;

grant execute on function public.attendance_month_facts(date, date, uuid, uuid) to authenticated;

-- The 0176/0178 shape. Dropped in the same transaction as its replacement is
-- created, so there is never a moment with two candidates for PostgREST to
-- refuse to choose between.
drop function if exists public.attendance_month_facts(date, date, uuid);

-- -----------------------------------------------------------------------------
-- Consecutive absences — the gaps-and-islands trick over MARKED days only.
--
-- The streak is computed over the days that were actually recorded for that
-- student, not over the calendar, so a day nobody marked never breaks a run
-- and never extends one. Unchanged from 0176 apart from the session filter.
-- -----------------------------------------------------------------------------

create or replace function public.attendance_consecutive_absences(
  p_from date, p_to date, p_min_days int default 3,
  p_school_id uuid default null, p_session_id uuid default null
)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'student_id', s.student_id,
           'start_date', s.start_date,
           'end_date',   s.end_date,
           'days',       s.days
         ) order by s.days desc, s.end_date desc), '[]'::jsonb)
  from (
    select m.student_id,
           min(m.date) as start_date,
           max(m.date) as end_date,
           count(*)    as days
      from (
        select a.student_id, a.date, a.status,
               row_number() over (partition by a.student_id order by a.date)
               - row_number() over (partition by a.student_id, a.status order by a.date)
                 as grp
          from public.attendance a
         where a.date between p_from and p_to
           and a.status <> 'holiday'
           and (p_school_id is null or a.school_id = p_school_id)
           and (p_session_id is null or a.academic_session_id = p_session_id)
      ) m
     where m.status = 'absent'
     group by m.student_id, m.grp
  ) s
  where s.days >= p_min_days
$$;

grant execute on function public.attendance_consecutive_absences(date, date, int, uuid, uuid)
  to authenticated;

drop function if exists public.attendance_consecutive_absences(date, date, int, uuid);

-- -----------------------------------------------------------------------------
-- Closing a day — the one call in this module that MANUFACTURES rows.
--
-- ── What it was doing ───────────────────────────────────────────────────────
-- The close sweeps every active, un-promoted child in a class who has no mark
-- for the date and writes them absent. It matched on `s.class_name`, which is
-- a string rather than a key into `classes` — so a school in its second year
-- has two UKGs under one name and the sweep took both. It then stamped
-- `s.academic_session_id` onto each written row, so the absence was filed
-- correctly and was still an invention: an absence in NEXT year's register,
-- for a date in this one, for a child who had not started.
--
-- `promoted = false` is not a defence. A promotion copy carries `promoted =
-- true` and is excluded, but a child enrolled straight into next year is not a
-- promotion of anything and carries `promoted = false` like everybody else.
-- That is the shape the demo tenant has, and it is the ordinary shape of any
-- school taking admissions for September while teaching June.
--
-- ── Why the parameter is defaulted and the caller still always sends it ─────
-- Defaulted so that the SQL callers inside earlier migrations' verification
-- blocks keep resolving; `closeDaySchema` makes it required of the
-- application, which is the only caller that can know which year the register
-- on screen belongs to. Null still means "every year", which is exactly the
-- behaviour being fixed — so it is reachable only by a caller that has gone
-- out of its way, not by one that forgot.
-- -----------------------------------------------------------------------------

create or replace function public.close_attendance_day(
  p_date        date,
  p_class_name  text default null,
  p_section     text default null,
  p_session_id  uuid default null
)
returns integer language plpgsql security invoker set search_path = '' as $$
declare
  v_school uuid := public.current_school_id();
  v_count  integer;
begin
  if v_school is null then
    raise exception 'No school in context';
  end if;
  if p_date > (now() at time zone 'Asia/Kolkata')::date then
    raise exception 'A day cannot be closed before it has happened';
  end if;

  insert into public.attendance
    (school_id, academic_session_id, student_id, class_name, section, date, status, source, marked_by)
  select s.school_id, s.academic_session_id, s.id, s.class_name, s.section,
         p_date, 'absent', 'manual', auth.uid()
    from public.students s
   where s.school_id = v_school
     and s.status = 'active'
     and s.promoted = false
     and (p_class_name is null or s.class_name = p_class_name)
     and (p_section is null or s.section = p_section)
     -- 0546. Without this the sweep crossed years wherever a class name
     -- repeats, which is every school past its first year.
     and (p_session_id is null or s.academic_session_id = p_session_id)
     -- The date the child joined. Closing October must not invent an absence
     -- for a child admitted in November — the same rule the monthly register's
     -- percentage already applies.
     and (s.date_of_admission is null or s.date_of_admission <= p_date)
  on conflict (student_id, date) do nothing;

  get diagnostics v_count = row_count;
  return v_count;
end $$;

grant execute on function public.close_attendance_day(date, text, text, uuid) to authenticated;

drop function if exists public.close_attendance_day(date, text, text);

-- -----------------------------------------------------------------------------
-- Self-verification — exactly one candidate per name, and it takes a session.
--
-- This is the check 0178 had to be written to perform by hand after the fact.
-- PGRST203 is invisible in a migration and visible on the live report page, so
-- the count is asserted here rather than discovered there.
-- -----------------------------------------------------------------------------

do $$
declare
  v_n int;
begin
  select count(*) into v_n
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname = 'attendance_month_facts';
  if v_n <> 1 then
    raise exception '0546: attendance_month_facts has % overload(s), expected exactly 1 — '
                    'PostgREST answers PGRST203 for every interactive call with more.', v_n;
  end if;

  select count(*) into v_n
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname = 'attendance_consecutive_absences';
  if v_n <> 1 then
    raise exception '0546: attendance_consecutive_absences has % overload(s), expected exactly 1.', v_n;
  end if;

  if not exists (
    select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.proname = 'attendance_month_facts'
       and 'p_session_id' = any (p.proargnames)
  ) then
    raise exception '0546: attendance_month_facts does not take p_session_id.';
  end if;

  if not exists (
    select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.proname = 'attendance_consecutive_absences'
       and 'p_session_id' = any (p.proargnames)
  ) then
    raise exception '0546: attendance_consecutive_absences does not take p_session_id.';
  end if;

  select count(*) into v_n
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname = 'close_attendance_day';
  if v_n <> 1 then
    raise exception '0546: close_attendance_day has % overload(s), expected exactly 1.', v_n;
  end if;

  if not exists (
    select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.proname = 'close_attendance_day'
       and 'p_session_id' = any (p.proargnames)
  ) then
    raise exception '0546: close_attendance_day does not take p_session_id.';
  end if;
end;
$$;

commit;

-- PostgREST caches the function signatures it will accept. Without this the
-- new `p_session_id` argument is rejected as unknown until the next reload.
notify pgrst, 'reload schema';
