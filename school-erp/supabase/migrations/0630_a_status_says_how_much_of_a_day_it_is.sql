/*
  0630 — A status says how much of a day it is.

  ── What was asked for ───────────────────────────────────────────────────────
  0627 let a school name its own statuses — On Duty, Permission — each counting
  as one of the built-in ones. The next thing every school asks for is the half
  day: a child sent home at lunch, a teacher who took the afternoon. "Half Day,
  counts as present" is not enough on its own, because every reader that
  counts it as present counts it as a WHOLE present day.

  So a status now carries an attendance value, fixed when it is created:

      100%   a full present day          (On Duty, Permission)
       50%   half a present day          (Half Day)
        0%   Absent and Leave — always; it is what they mean

  ── Where the value lives ────────────────────────────────────────────────────
  On the register rows, not looked up from the status each time:

    * `attendance.day_value` — new. Null on almost every row, and null READS AS
      A WHOLE DAY. It is set only when a status with a value below 100% is
      picked, so nothing about the existing three years of registers changes
      and no backfill is needed.
    * `staff_attendance_days.day_value` — already there since 0382, derived by
      the shift rules (late beyond the threshold, too few hours). A status now
      caps it: Half Day is never worth more than half, whatever the punches say.

  One rule turns a row into attendance, and every reader below uses it:

      attendance_credit(status, day_value)
        = coalesce(day_value, 1)   when status is present or late
        = 0                        otherwise

  Denominators do not change — a half day is still one working day, of which
  half was attended. 19 full days and one half day over 20 is 97.5%.

  ── Every reader, in one migration ───────────────────────────────────────────
  A half day that is 50% on the register and 100% on the dashboard is worse
  than no half day at all, so every database function that turns the register
  into a percentage is rewritten here to sum credit instead of counting rows:

      attendance_month_facts     every attendance report and the monthly register
      attendance_dashboard       the trend line and today's figure
      attendance_day_rollup      the nightly counters the trend reads (+ parity)
      exam_card_attendance       the attendance line on the report card
      alerts_monthly_attendance  the monthly low-attendance message to families
      payroll_days               salary — see below

  Each is the latest definition, copied whole, with only the counting changed.

  ── Payroll ──────────────────────────────────────────────────────────────────
  Until now payroll lost a day only for `absent` (and unpaid leave). A present
  day worth half — whether from a Half Day status or from the shift rules 0382
  already applied — now loses the other half. Asked for explicitly: the shift
  rules have been printing "Half day" on the staff screens since 0382 while pay
  ignored them, and a school that set those thresholds meant them.
*/

/* -------------------------------------------------------------------------- */
/* 1. The one rule                                                             */
/* -------------------------------------------------------------------------- */

-- No `set search_path`: a SET clause stops the planner inlining a SQL function,
-- and this one runs once per register row inside every sum below. It names no
-- table and no function, only built-in operators, so there is no path to hijack.
create or replace function public.attendance_credit(p_status text, p_day_value numeric)
returns numeric
language sql
immutable
parallel safe
as $$
  select case when p_status in ('present', 'late') then coalesce(p_day_value, 1) else 0 end
$$;

comment on function public.attendance_credit(text, numeric) is
  'How much of a present day one register row is worth: its day_value (1 when '
  'null) if present or late, otherwise 0. The single definition every '
  'attendance percentage sums — see 0630.';

grant execute on function public.attendance_credit(text, numeric) to authenticated, service_role;

/* -------------------------------------------------------------------------- */
/* 2. The value on each status                                                 */
/* -------------------------------------------------------------------------- */

alter table public.student_attendance_status_types
  add column if not exists attendance_value numeric(3,2) not null default 1;
alter table public.staff_attendance_status_types
  add column if not exists attendance_value numeric(3,2) not null default 1;

-- Absent and leave are worth nothing by definition. Done before the check
-- below exists, and before the meaning trigger watches this column.
update public.student_attendance_status_types
   set attendance_value = 0 where counts_as in ('absent', 'leave') and attendance_value <> 0;
update public.staff_attendance_status_types
   set attendance_value = 0 where counts_as in ('absent', 'leave') and attendance_value <> 0;

alter table public.student_attendance_status_types
  drop constraint if exists student_attendance_status_types_value_check;
alter table public.student_attendance_status_types
  add constraint student_attendance_status_types_value_check check (
    (counts_as in ('present', 'late') and attendance_value in (0.5, 1))
    or (counts_as in ('absent', 'leave') and attendance_value = 0)
  );

alter table public.staff_attendance_status_types
  drop constraint if exists staff_attendance_status_types_value_check;
alter table public.staff_attendance_status_types
  add constraint staff_attendance_status_types_value_check check (
    (counts_as = 'present' and attendance_value in (0.5, 1))
    or (counts_as in ('absent', 'leave') and attendance_value = 0)
  );

-- The value is part of the status's meaning, exactly like counts-as: changing
-- it after use would re-price every day it was used on, payroll included.
create or replace function public.attendance_status_type_keeps_meaning()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_used boolean;
begin
  if new.counts_as is not distinct from old.counts_as
     and new.attendance_value is not distinct from old.attendance_value then
    return new;
  end if;

  if tg_table_name = 'student_attendance_status_types' then
    select exists (select 1 from public.attendance a where a.status_type_id = old.id)
      into v_used;
  else
    select exists (select 1 from public.staff_attendance_days d where d.status_type_id = old.id)
      into v_used;
  end if;

  if v_used then
    raise exception '"%" has already been used in the register, so what it counts as and how much of a day it is cannot change.', old.name
      using hint = 'Archive it and add a new status instead — past days keep the meaning they were marked with.';
  end if;

  return new;
end;
$$;

revoke all on function public.attendance_status_type_keeps_meaning() from public;

drop trigger if exists trg_student_attendance_status_types_meaning on public.student_attendance_status_types;
create trigger trg_student_attendance_status_types_meaning
  before update of counts_as, attendance_value on public.student_attendance_status_types
  for each row execute function public.attendance_status_type_keeps_meaning();

drop trigger if exists trg_staff_attendance_status_types_meaning on public.staff_attendance_status_types;
create trigger trg_staff_attendance_status_types_meaning
  before update of counts_as, attendance_value on public.staff_attendance_status_types
  for each row execute function public.attendance_status_type_keeps_meaning();

/* -------------------------------------------------------------------------- */
/* 3. The value on each register row                                           */
/* -------------------------------------------------------------------------- */

-- Partitioned (0421): a column added to the parent reaches every partition.
alter table public.attendance
  add column if not exists day_value numeric(3,2)
    check (day_value is null or day_value in (0, 0.5, 1));

comment on column public.attendance.day_value is
  'How much of a present day this was, from the status picked (0630). Null is a '
  'whole day. Read only through attendance_credit().';

-- The student guard from 0627, now also writing the day's value. A row with no
-- status of the school's own is a built-in mark and worth its whole day.
create or replace function public.attendance_status_type_guard()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_counts_as text;
  v_value     numeric;
  v_school    uuid;
begin
  if new.status_type_id is null then
    new.day_value := null;
    return new;
  end if;

  if tg_op = 'UPDATE' and new.status_type_id is not distinct from old.status_type_id then
    -- Somebody else moved the day — a punch, a leave approval, a holiday —
    -- and did not say which of the school's names it now is. The old name, and
    -- the share of a day it carried, no longer describe it.
    if new.status is distinct from old.status then
      new.status_type_id := null;
      new.day_value := null;
    end if;
    return new;
  end if;

  select t.counts_as, t.attendance_value, t.school_id
    into v_counts_as, v_value, v_school
    from public.student_attendance_status_types t
   where t.id = new.status_type_id;

  if not found or v_school is distinct from new.school_id then
    raise exception 'That attendance status is not one of this school''s.'
      using hint = 'Reload the register and pick the status again.';
  end if;

  new.status := v_counts_as;
  -- Stored only when it is not a whole day, so a register of On Duty marks
  -- looks exactly like a register of plain presents to every reader.
  new.day_value := case
                     when v_counts_as in ('present', 'late') and v_value < 1 then v_value
                     else null
                   end;
  return new;
end;
$$;

-- Staff: 0382's derive trigger already writes `day_value` from the shift. A
-- status caps it. Named to sort AFTER trg_staff_day_derive, so the cap is the
-- last word: the trigger fires in name order and derive would otherwise
-- overwrite it.
create or replace function public.staff_attendance_status_value()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_value numeric;
begin
  if new.status_type_id is null or new.status <> 'present' then
    return new;
  end if;

  select t.attendance_value into v_value
    from public.staff_attendance_status_types t
   where t.id = new.status_type_id;

  if found and v_value < 1 then
    -- Null from derive is a weekly off or no roster; a Half Day still says half.
    new.day_value := least(coalesce(new.day_value, 1), v_value);
  end if;

  return new;
end;
$$;

drop trigger if exists trg_staff_day_status_value on public.staff_attendance_days;
create trigger trg_staff_day_status_value
  before insert or update on public.staff_attendance_days
  for each row execute function public.staff_attendance_status_value();

/* -------------------------------------------------------------------------- */
/* 4. attendance_month_facts — every report and the monthly register (0546)    */
/* -------------------------------------------------------------------------- */

-- Unchanged except for `credit` beside each count: what those rows are worth
-- as present days. A reader that wants the percentage sums credit; a reader
-- that wants "how many rows said late" still has `n`.
create or replace function public.attendance_month_facts(
  p_from date, p_to date, p_school_id uuid default null, p_session_id uuid default null
)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object(
    -- Marks per class-section per status.
    'by_class', coalesce((
      select jsonb_agg(jsonb_build_object(
               'class_name', t.class_name, 'section', t.section,
               'status', t.status, 'n', t.n, 'credit', t.credit))
        from (select a.class_name, a.section, a.status, count(*) as n,
                     sum(public.attendance_credit(a.status, a.day_value)) as credit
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
               'student_id', t.student_id, 'status', t.status, 'n', t.n, 'credit', t.credit))
        from (select a.student_id, a.status, count(*) as n,
                     sum(public.attendance_credit(a.status, a.day_value)) as credit
                from public.attendance a
               where a.date between p_from and p_to and a.status <> 'holiday'
                 and (p_school_id is null or a.school_id = p_school_id)
                 and (p_session_id is null or a.academic_session_id = p_session_id)
               group by 1, 2) t
    ), '[]'::jsonb),

    -- The trend line: how full the school was on each date.
    'by_date', coalesce((
      select jsonb_agg(jsonb_build_object(
               'date', t.date, 'status', t.status, 'n', t.n, 'credit', t.credit))
        from (select a.date, a.status, count(*) as n,
                     sum(public.attendance_credit(a.status, a.day_value)) as credit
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
      select jsonb_agg(jsonb_build_object('status', t.status, 'n', t.n, 'credit', t.credit))
        from (select d.status, count(*) as n,
                     sum(public.attendance_credit(d.status, d.day_value)) as credit
                from public.staff_attendance_days d
               where d.date between p_from and p_to
                 and (p_school_id is null or d.school_id = p_school_id)
               group by 1) t
    ), '[]'::jsonb)
  )
$$;

/* -------------------------------------------------------------------------- */
/* 5. The nightly rollup and its parity proof (0460, 0478)                     */
/* -------------------------------------------------------------------------- */

-- Half days make the present count fractional. One decimal is all it can need.
alter table public.attendance_day_rollup
  alter column present_like type numeric(12,1) using present_like::numeric(12,1);

create or replace function public.refresh_attendance_rollup(
  p_school uuid,
  p_days   integer default 45
)
returns integer
language plpgsql
volatile
set search_path to ''
as $$
declare
  v_rows integer;
  v_from date;
begin
  -- `- p_days`, NOT `- interval`: subtracting an interval from a date yields a
  -- timestamp, and `date > timestamp` is a cross-type comparison the planner
  -- cannot use as an index bound — or as a partition bound. See 0402.
  v_from := current_date - p_days;

  insert into public.attendance_day_rollup as r
    (school_id, academic_session_id, date, marked, present_like, non_holiday, refreshed_at)
  select a.school_id,
         a.academic_session_id,
         a.date,
         count(*),
         -- Present days, a half day counting half. 0630.
         sum(public.attendance_credit(a.status, a.day_value)),
         count(*) filter (where a.status <> 'holiday'),
         now()
  from public.attendance a
  where a.school_id = p_school
    and a.date > v_from
  group by a.school_id, a.academic_session_id, a.date
  on conflict (school_id, date, academic_session_id) do update
    set marked       = excluded.marked,
        present_like = excluded.present_like,
        non_holiday  = excluded.non_holiday,
        refreshed_at = excluded.refreshed_at;

  get diagnostics v_rows = row_count;

  -- A day whose register was emptied since the last run must lose its row, or
  -- the trend keeps drawing a figure for a day that no longer has one.
  delete from public.attendance_day_rollup d
  where d.school_id = p_school
    and d.date > v_from
    and not exists (
      select 1 from public.attendance a
      where a.school_id = d.school_id
        and a.date = d.date
        and a.academic_session_id is not distinct from d.academic_session_id
    );

  return v_rows;
end $$;

create or replace function public.rollup_parity()
returns table (check_name text, disagreements bigint)
language sql
stable
security definer
set search_path to ''
as $$
  -- Attendance: the trend's three counters, over the window the dashboard draws.
  select 'attendance_day_rollup'::text, count(*)
  from (
    select a.school_id, a.academic_session_id, a.date,
           count(*) marked,
           sum(public.attendance_credit(a.status, a.day_value)) present_like,
           count(*) filter (where a.status <> 'holiday') non_holiday
    from public.attendance a
    where a.date > current_date - 45
    group by 1,2,3
  ) l
  full join (
    select * from public.attendance_day_rollup
     where date > current_date - 45
  ) r
    on r.school_id = l.school_id and r.date = l.date
   and r.academic_session_id is not distinct from l.academic_session_id
  where l.marked is distinct from r.marked
     or l.present_like is distinct from r.present_like
     or l.non_holiday is distinct from r.non_holiday

  union all

  -- Exams: every counter the dashboard divides by.
  select 'exam_marks_rollup'::text, count(*)
  from (
    select m.school_id, m.exam_id, m.class_id,
           coalesce(m.class_subject_id, sm.class_subject_id) allocation,
           count(*) rows_total,
           count(*) filter (where m.is_absent) absent_rows,
           count(*) filter (where not m.is_absent and m.marks_obtained is not null) graded_rows,
           count(*) filter (where not m.is_absent and m.marks_obtained is not null
                              and m.pass_marks is not null
                              and m.marks_obtained >= m.pass_marks) pass_ok
    from public.exam_marks m
    left join public.exam_subject_maps sm on sm.id = m.subject_map_id
    group by 1,2,3,4
  ) l
  full join public.exam_marks_rollup r
    on r.school_id = l.school_id and r.exam_id = l.exam_id
   and r.class_id is not distinct from l.class_id
   and r.allocation is not distinct from l.allocation
  where l.rows_total is distinct from r.rows_total
     or l.absent_rows is distinct from r.absent_rows
     or l.graded_rows is distinct from r.graded_rows
     or l.pass_ok is distinct from r.pass_ok

  union all

  -- Fees: the money, in the school's own timezone — the detail 0468 is about.
  select 'fee_collection_rollup'::text, count(*)
  from (
    select f.school_id, f.academic_session_id,
           (f.created_at at time zone coalesce(x.timezone, 'Asia/Kolkata'))::date receipt_date,
           f.class_id, f.payment_mode, (f.deleted_at is not null) is_cancelled,
           count(*) receipts, coalesce(sum(f.amount), 0) sum_amount
    from public.fee_receipts f
    left join public.school_settings x on x.school_id = f.school_id
    where (f.created_at at time zone coalesce(x.timezone, 'Asia/Kolkata'))::date
          > current_date - 400
    group by 1,2,3,4,5,6
  ) l
  full join (
    select * from public.fee_collection_rollup
     where receipt_date > current_date - 400
  ) r
    on r.school_id = l.school_id and r.receipt_date = l.receipt_date
   and r.academic_session_id is not distinct from l.academic_session_id
   and r.class_id is not distinct from l.class_id
   and r.payment_mode is not distinct from l.payment_mode
   and r.is_cancelled is not distinct from l.is_cancelled
  where l.receipts is distinct from r.receipts
     or l.sum_amount is distinct from r.sum_amount;
$$;

/* -------------------------------------------------------------------------- */
/* 6. attendance_dashboard — the trend and today (0461)                        */
/* -------------------------------------------------------------------------- */

-- Unchanged except: present counts sum credit, and two new keys say what
-- today's counts are worth — `today` and `staff_today` stay plain counts per
-- status because the screens draw them as counts.
CREATE OR REPLACE FUNCTION public.attendance_dashboard(p_session_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  with scope as (
    select public.current_school_id() as school_id,
           coalesce(p_session_id,
                    (select s.id from public.academic_sessions s
                      where s.school_id = public.current_school_id() and s.is_active
                      limit 1)) as session_id,
           coalesce((select x.timezone from public.school_settings x
                      where x.school_id = public.current_school_id()),
                    'Asia/Kolkata') as tz
  ),
  today_rows as (
    select a.status, a.day_value, a.class_name, a.section, a.source
    from public.attendance a, scope sc
    where a.school_id = sc.school_id
      and a.date = (now() at time zone sc.tz)::date
      and (sc.session_id is null or a.academic_session_id = sc.session_id)
  ),
  staff_today_rows as (
    select d.status, d.day_value
    from public.staff_attendance_days d, scope sc
    where d.school_id = sc.school_id and d.date = (now() at time zone sc.tz)::date
  )
  select jsonb_build_object(
    'roll', (
      select count(*) from public.students st, scope sc
      where st.school_id = sc.school_id and st.status = 'active' and not st.promoted
        and (sc.session_id is null or st.academic_session_id = sc.session_id)
    ),
    'marked_today', (select count(*) from today_rows),
    'today', (
      select coalesce(jsonb_object_agg(status, n), '{}'::jsonb)
      from (select status, count(*) as n from today_rows group by status) q
    ),
    -- Today's present days, a half day counting half (0630). The numerator of
    -- today's attendance percentage; `today` above is what it divides into.
    'today_credit', (
      select coalesce(sum(public.attendance_credit(t.status, t.day_value)), 0) from today_rows t
    ),
    -- Which half of the register was written by a machine. A register that mixes
    -- the two has to be able to say which is which.
    'today_by_source', (
      select coalesce(jsonb_object_agg(source, n), '{}'::jsonb)
      from (select source, count(*) as n from today_rows group by source) q
    ),
    'punches_today', (
      select count(*) from public.student_attendance_punches p, scope sc
      where p.school_id = sc.school_id
        and (p.punched_at at time zone sc.tz)::date = (now() at time zone sc.tz)::date
    ),

    -- The trend, read rather than counted. See 0460 and 0461. Late counts as
    -- present, holidays leave the denominator, a half day counts half (0630).
    'present_rate', (
      case
        when exists (
          select 1 from public.attendance_day_rollup rr, scope sc
          where rr.school_id = sc.school_id
        )
        then (
          select coalesce(jsonb_agg(jsonb_build_object('label', to_char(day, 'DD Mon'), 'value', rate)
                                    order by day), '[]'::jsonb)
          from (
            select day, round(100.0 * present_like / greatest(non_holiday, 1), 1) as rate
            from (
              select day, sum(present_like) as present_like, sum(non_holiday) as non_holiday
              from (
                select rr.date as day, rr.present_like, rr.non_holiday
                from public.attendance_day_rollup rr, scope sc
                where rr.school_id = sc.school_id
                  and rr.date > (now() at time zone sc.tz)::date - 45
                  and rr.date < (now() at time zone sc.tz)::date
                  and (sc.session_id is null or rr.academic_session_id = sc.session_id)
                union all
                -- Today, from the rows this function already has in hand.
                select (now() at time zone sc.tz)::date,
                       coalesce(sum(public.attendance_credit(t.status, t.day_value)), 0)::numeric(12,1),
                       count(*) filter (where t.status <> 'holiday')::integer
                from today_rows t, scope sc
                group by 1
                having count(*) > 0
              ) parts
              group by day
              order by day desc
              limit 30
            ) days
          ) q
        )
        else (
          select coalesce(jsonb_agg(jsonb_build_object('label', to_char(day, 'DD Mon'), 'value', rate)
                                    order by day), '[]'::jsonb)
          from (
            select day, round(100.0 * present_like / greatest(non_holiday, 1), 1) as rate
            from (
              select a.date as day,
                     sum(public.attendance_credit(a.status, a.day_value)) as present_like,
                     count(*) filter (where a.status <> 'holiday') as non_holiday
              from public.attendance a, scope sc
              where a.school_id = sc.school_id
                -- `- 45`, NOT `- interval '45 days'`: subtracting an interval
                -- from a date yields a TIMESTAMP, and `date > timestamp` is a
                -- cross-type comparison the planner cannot use as an index
                -- bound. See 0402.
                and a.date > (now() at time zone sc.tz)::date - 45
                and (sc.session_id is null or a.academic_session_id = sc.session_id)
              group by a.date
              order by a.date desc
              limit 30
            ) days
          ) q
        )
      end
    ),

    -- Today's register class by class, so the office can see the one section
    -- that has not been filled in. `present_days` and `counted` (0630) are the
    -- section's own numerator and denominator, the same arithmetic as the
    -- school's rate it is ranked against — a half day counting half.
    'today_by_section', (
      select coalesce(jsonb_agg(jsonb_build_object('name', name, 'value', n, 'absent', absent,
                                                   'present_days', present_days, 'counted', counted)
                                order by name), '[]'::jsonb)
      from (
        select coalesce(class_name, 'Unassigned')
                 || coalesce(' ' || nullif(btrim(section), ''), '') as name,
               count(*) as n,
               count(*) filter (where status = 'absent') as absent,
               coalesce(sum(public.attendance_credit(status, day_value)), 0) as present_days,
               count(*) filter (where status <> 'holiday') as counted
        from today_rows group by 1
      ) q
    ),

    -- The staffroom's own day, for the modules that show both registers.
    'staff_today', (
      select coalesce(jsonb_object_agg(status, n), '{}'::jsonb)
      from (select status, count(*) as n from staff_today_rows group by status) q
    ),
    'staff_today_credit', (
      select coalesce(sum(public.attendance_credit(s.status, s.day_value)), 0) from staff_today_rows s
    ),
    'devices', (
      select coalesce(jsonb_build_object(
        'total', count(*),
        'online', count(*) filter (where dv.last_seen_at > now() - interval '10 minutes'),
        'enabled', count(*) filter (where dv.is_active)
      ), '{}'::jsonb)
      from public.biometric_devices dv, scope sc
      where dv.school_id = sc.school_id
    )
  )
$function$;

/* -------------------------------------------------------------------------- */
/* 7. The report card's attendance line (0361)                                 */
/* -------------------------------------------------------------------------- */

-- `present_days` becomes numeric — 19.5 is a real answer now — and a return
-- type cannot change in place, so the function is dropped and made again.
drop function if exists public.exam_card_attendance(uuid, uuid, date, date);

create function public.exam_card_attendance(
  p_class_id uuid,
  p_section_id uuid default null,
  p_from date default null,
  p_to date default null
)
returns table (
  student_id uuid,
  present_days numeric,
  absent_days integer,
  leave_days integer,
  working_days integer
)
language sql
stable
security invoker
set search_path to ''
as $$
  select
    a.student_id,
    -- Late is present: the child was in the room. A half day is half. 0630.
    coalesce(sum(public.attendance_credit(a.status, a.day_value)), 0)  as present_days,
    count(*) filter (where a.status = 'absent')::int                   as absent_days,
    count(*) filter (where a.status = 'leave')::int                    as leave_days,
    count(*) filter (where a.status <> 'holiday')::int                 as working_days
  from public.attendance a
  join public.students s on s.id = a.student_id
  where a.class_id = p_class_id
    and (p_section_id is null or a.section_id = p_section_id)
    and (p_from is null or a.date >= p_from)
    and (p_to   is null or a.date <= p_to)
    /*
      Not counted against a child before they arrived. Without this a November
      joiner reads as a defaulter for the whole year, and the card says the
      school has a crisis rather than a new pupil.
    */
    and (s.date_of_admission is null or a.date >= s.date_of_admission)
  group by a.student_id
$$;

revoke all on function public.exam_card_attendance(uuid, uuid, date, date) from public, anon;
grant execute on function public.exam_card_attendance(uuid, uuid, date, date) to authenticated;

/* -------------------------------------------------------------------------- */
/* 8. The monthly low-attendance alert (0436)                                  */
/* -------------------------------------------------------------------------- */

drop function if exists public.alerts_monthly_attendance(uuid, text);

create function public.alerts_monthly_attendance(
  p_school uuid,
  p_month  text
) returns table (
  student_id   uuid,
  student_name text,
  present      numeric,
  total        integer,
  percentage   integer
)
language sql
stable
set search_path to ''
as $$
  with tally as (
    select a.student_id,
           pg_catalog.count(*) filter (where a.status <> 'holiday') as total,
           -- A half day is half (0630).
           pg_catalog.sum(public.attendance_credit(a.status, a.day_value)) as present
      from public.attendance a
     where a.school_id = p_school
       and a.date >= (p_month || '-01')::date
       and a.date <  ((p_month || '-01')::date + pg_catalog.make_interval(months => 1))::date
     group by a.student_id
  )
  select t.student_id,
         pg_catalog.btrim(
           pg_catalog.concat_ws(' ', nullif(s.first_name, ''),
                                     nullif(s.last_name, ''))),
         t.present,
         t.total::integer,
         pg_catalog.round(100.0 * t.present / t.total)::integer
    from tally t
    join public.students s on s.id = t.student_id
   where t.total > 0
   order by t.student_id;
$$;

comment on function public.alerts_monthly_attendance is
  'Each child''s attendance for a month, computed in the database. Replaces a '
  'read of ~500,000 register rows at 25,000 students, truncated at 1,000. '
  'Present is fractional since 0630: a half day counts half.';

revoke all on function public.alerts_monthly_attendance(uuid, text) from public, anon, authenticated;
grant execute on function public.alerts_monthly_attendance(uuid, text) to service_role;

/* -------------------------------------------------------------------------- */
/* 9. Payroll (0172)                                                           */
/* -------------------------------------------------------------------------- */

-- Unchanged except `absent_lost`, which now also loses the unworked part of a
-- present day: half a day for a Half Day status or a shift-rule half day, all
-- of it for a shift-rule "no day" (0382). Combined with unpaid leave by `max`,
-- as before — a half day present with the other half on unpaid half-day leave
-- is half a day lost, not a whole one.
create or replace function public.payroll_days(p_from date, p_to date, p_school uuid)
returns table (
  staff_id     uuid,
  working_days numeric,
  lop_days     numeric,
  payable_days numeric
)
language sql
stable
security definer
set search_path = public
as $$
  with settings as (
    select coalesce(period_basis, 'calendar') as basis
      from public.payroll_settings where school_id = p_school
  ),
  days as (
    select d::date as day
      from generate_series(p_from, p_to, interval '1 day') d
  ),
  -- The denominator. Either every day of the month, or only the days the
  -- school was actually open — the same classification 0170 charges leave by,
  -- so the two modules can never disagree about what a working day is.
  counted as (
    select d.day
      from days d
     cross join settings s
     where s.basis = 'calendar'
        or public.leave_day_class(p_school, d.day) = 'working'
  ),
  people as (
    select st.id as staff_id
      from public.staff st
     where st.school_id = p_school
       and st.status = 'active'
  ),
  -- Unpaid leave, per day, halves included.
  leave_lost as (
    select p.staff_id, c.day,
           case when r.is_half_day then 0.5 else 1 end as lost
      from people p
      join counted c on true
      join public.leave_requests r
        on r.school_id = p_school
       and r.staff_id = p.staff_id
       and r.status = 'approved'
       and c.day between r.start_date and r.end_date
      join public.leave_types t
        on t.id = r.leave_type_id
       and not t.is_paid
  ),
  -- Marked absent by the office: a whole day. Present but worth less than a
  -- day (0630): the part not worked. `leave` and `holiday` are not losses; a
  -- date with no row at all is not a loss either.
  absent_lost as (
    select p.staff_id, c.day,
           case when a.status = 'absent' then 1::numeric
                else 1 - a.day_value end as lost
      from people p
      join counted c on true
      join public.staff_attendance_days a
        on a.school_id = p_school
       and a.staff_id = p.staff_id
       and a.date = c.day
       and (a.status = 'absent'
            or (a.status = 'present' and a.day_value is not null and a.day_value < 1))
  ),
  combined as (
    select staff_id, day, max(lost) as lost
      from (select * from leave_lost union all select * from absent_lost) x
     group by staff_id, day
  )
  select
    p.staff_id,
    (select count(*) from counted)::numeric                     as working_days,
    coalesce(sum(cb.lost), 0)::numeric                          as lop_days,
    greatest((select count(*) from counted)::numeric
             - coalesce(sum(cb.lost), 0), 0)::numeric           as payable_days
  from people p
  left join combined cb on cb.staff_id = p.staff_id
  group by p.staff_id;
$$;

/* -------------------------------------------------------------------------- */
/* 10. A staff member's own days (0587)                                        */
/* -------------------------------------------------------------------------- */

-- The personal dashboard and the assistant count a teacher's own month from
-- this. It gains `day_value` so a half day reads as half there too; a new
-- result column cannot be added in place, so it is dropped and made again with
-- the same body and the same grants.
drop function if exists public.my_attendance_days(date, date);

create function public.my_attendance_days(
  p_from date,
  p_to   date
)
returns table (
  date          date,
  status        text,
  first_in      time,
  last_out      time,
  late_minutes  integer,
  early_minutes integer,
  is_weekly_off boolean,
  remark        text,
  day_value     numeric
)
language sql
stable
security definer
set search_path = ''
as $$
  select d.date,
         d.status,
         d.first_in,
         d.last_out,
         d.late_minutes,
         d.early_minutes,
         coalesce(d.is_weekly_off, false),
         d.remark,
         d.day_value
    from public.staff_attendance_days d
   where d.school_id = (select public.current_school_id())
     -- The authorisation, and the whole of it. No staff argument exists, so
     -- there is no way to ask about anybody else's days.
     and d.staff_id  = (select iam.current_staff_id())
     and d.date between p_from and p_to
   order by d.date
$$;

comment on function public.my_attendance_days(date, date) is
  'The caller''s OWN attendance days, bounded by a date range — 0587. Definer '
  'because `staff_attendance_days` selects behind `can_access(''staff'')`, the '
  'key HR holds to administer the module, which a Teacher does not hold. '
  'Caller-scoped: no staff argument, so it cannot be pointed at a colleague. '
  'Carries day_value since 0630, so a half day can be counted as half.';

revoke all on function public.my_attendance_days(date, date) from public, anon;
grant execute on function public.my_attendance_days(date, date) to authenticated;

/* -------------------------------------------------------------------------- */
/* 11. Prove it                                                                */
/* -------------------------------------------------------------------------- */

do $$
begin
  if public.attendance_credit('present', null) <> 1
     or public.attendance_credit('late', 0.5) <> 0.5
     or public.attendance_credit('absent', null) <> 0
     or public.attendance_credit('holiday', null) <> 0 then
    raise exception '0630: attendance_credit does not say what it should';
  end if;

  if not exists (
    select 1 from information_schema.columns
     where table_schema = 'public' and table_name = 'attendance' and column_name = 'day_value'
  ) then
    raise exception '0630: attendance.day_value is missing';
  end if;

  if not exists (
    select 1 from information_schema.columns
     where table_schema = 'public' and table_name = 'student_attendance_status_types'
       and column_name = 'attendance_value'
  ) then
    raise exception '0630: the status lists have no attendance value';
  end if;
end;
$$;

notify pgrst, 'reload schema';
