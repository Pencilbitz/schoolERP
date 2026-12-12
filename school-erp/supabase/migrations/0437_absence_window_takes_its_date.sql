-- 0437 — the absence finder is told what day it is instead of guessing.
--
-- 0436 left `alerts_continuous_absence` reading `current_date`, and the
-- database's timezone is UTC. For the IST evening — 18:30 to midnight, which
-- is the whole of the after-school window — UTC is still on the previous day,
-- so the function's `date < current_date` boundary silently included today's
-- half-marked register and shifted every run by one.
--
-- The caller already knows the date. It has just read it off the IST wall
-- clock to decide whether the rule fires at all, and passing it down is both
-- correct and the thing that makes this function testable: a finder that reads
-- the clock can only be tested at the mercy of when the test runs.
--
-- The two-argument version is dropped rather than left beside it. An overload
-- that differs only by an optional-looking trailing argument is how a caller
-- ends up on the wrong one; and PostgREST resolves overloads by the argument
-- names it is given, which makes a silent wrong-overload call very easy to
-- write and very hard to see. (See the chat group-permission RPC overload trap
-- from 0295 for the same lesson learned the expensive way.)

drop function if exists public.alerts_continuous_absence(uuid, integer);

create or replace function public.alerts_continuous_absence(
  p_school    uuid,
  p_threshold integer,
  p_today     date
) returns table (student_id uuid, days integer, student_name text)
language sql
stable
set search_path to ''
as $$
  with marked as (
    select a.student_id,
           a.status,
           pg_catalog.row_number() over (
             partition by a.student_id
             order by a.date desc, a.id desc
           ) as position
      from public.attendance a
     where a.school_id = p_school
       and a.date >= (p_today
                      - pg_catalog.make_interval(days => p_threshold * 3 + 7))::date
       and a.date <  p_today
  ),
  runs as (
    select m.student_id,
           coalesce(
             pg_catalog.min(m.position) filter (where m.status <> 'absent'),
             pg_catalog.max(m.position) + 1
           ) - 1 as days
      from marked m
     group by m.student_id
  )
  select r.student_id,
         r.days::integer,
         pg_catalog.btrim(
           pg_catalog.concat_ws(' ', nullif(s.first_name, ''),
                                     nullif(s.last_name, '')))
    from runs r
    join public.students s on s.id = r.student_id
   where r.days = p_threshold
   order by r.student_id;
$$;

comment on function public.alerts_continuous_absence is
  'Children whose unbroken absence reaches exactly the threshold, counted back '
  'from a date the caller supplies. Marked days only — a weekend cannot break '
  'a run.';

revoke all on function public.alerts_continuous_absence(uuid, integer, date) from public;
grant execute on function public.alerts_continuous_absence(uuid, integer, date) to service_role;
