-- =============================================================================
-- 0176 — Two more things the school-wide attendance report needed.
--
-- `attendance_month_facts` (0086) already answers "how full was the school
-- this month" for the interactive report, which runs under a real user's
-- session and RLS. This migration adds the piece that report was missing
-- (which students are on a run of absences worth calling home about) and
-- gives both RPCs a way to be called safely from OUTSIDE a user session — the
-- scheduled email dispatcher that reuses this exact arithmetic.
--
-- ── Why `p_school_id` rather than trusting RLS everywhere ──────────────────
-- `attendance_month_facts` has always relied on RLS to scope its result to
-- the caller's school, which is correct when the caller is a signed-in user.
-- It is NOT correct when the caller is the service role: the service role
-- bypasses RLS entirely, so an unscoped call from a scheduled job would
-- aggregate every tenant's attendance into one school's monthly email. Adding
-- an optional `p_school_id` — defaulted to null, ANDed into every subquery
-- only when given — costs the interactive caller nothing (it keeps passing
-- nothing, RLS keeps being the real gate) and gives the service-role caller
-- an explicit boundary to pass instead, the same way
-- `/api/communication/dispatch` scopes every table it touches by hand because
-- RLS isn't there to do it for that caller.
-- =============================================================================

create or replace function public.attendance_month_facts(
  p_from date, p_to date, p_school_id uuid default null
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
               group by 1, 2) t
    ), '[]'::jsonb),

    -- The trend line: how full the school was on each date.
    'by_date', coalesce((
      select jsonb_agg(jsonb_build_object('date', t.date, 'status', t.status, 'n', t.n))
        from (select a.date, a.status, count(*) as n
                from public.attendance a
               where a.date between p_from and p_to and a.status <> 'holiday'
                 and (p_school_id is null or a.school_id = p_school_id)
               group by 1, 2) t
    ), '[]'::jsonb),

    -- How much of the month a machine wrote.
    'by_source', coalesce((
      select jsonb_agg(jsonb_build_object('source', t.source, 'n', t.n))
        from (select a.source, count(*) as n
                from public.attendance a
               where a.date between p_from and p_to
                 and (p_school_id is null or a.school_id = p_school_id)
               group by 1) t
    ), '[]'::jsonb),

    -- Staff, which RLS gates on the `staff` page rather than `attendance`: a
    -- caller without that grant simply gets nothing here, which is correct.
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

grant execute on function public.attendance_month_facts(date, date, uuid) to authenticated;

-- -----------------------------------------------------------------------------
-- Consecutive absences — the gaps-and-islands trick over MARKED days only.
--
-- Same rule as everywhere else in this report: a day nobody marked is a day
-- nobody is punished for, so the streak is counted over the days that were
-- actually recorded for that student, not over the calendar. Ordering those
-- marked days and taking
--   row_number() over (partition by student order by date)
--   - row_number() over (partition by student, status order by date)
-- produces a constant value for each unbroken run of the same status — the
-- standard trick for "how long was this streak" without a recursive query.
-- -----------------------------------------------------------------------------

create or replace function public.attendance_consecutive_absences(
  p_from date, p_to date, p_min_days int default 3, p_school_id uuid default null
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
      ) m
     where m.status = 'absent'
     group by m.student_id, m.grp
  ) s
  where s.days >= p_min_days
$$;

grant execute on function public.attendance_consecutive_absences(date, date, int, uuid) to authenticated;
