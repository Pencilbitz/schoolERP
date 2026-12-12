-- A fixture, not a migration. `sharding-seam.mjs --self-test` points itself at
-- this directory and must fail on it: a definer function that takes a school id
-- and never checks it is exactly the shape the guard exists to refuse.
create or replace function public.leak_another_schools_marks(p_school uuid, p_exam uuid)
returns table (student_id uuid, total numeric)
language sql
stable
security definer
set search_path to ''
as $$
  select m.student_id, sum(m.obtained)
  from public.exam_marks m
  where m.school_id = p_school and m.exam_id = p_exam
  group by m.student_id
$$;

-- And one that is correct, which must NOT be reported.
create or replace function public.my_own_schools_marks(p_school uuid, p_exam uuid)
returns table (student_id uuid, total numeric)
language plpgsql
stable
security definer
set search_path to ''
as $$
begin
  perform public.assert_tenant(p_school);
  return query
    select m.student_id, sum(m.obtained)
    from public.exam_marks m
    where m.school_id = p_school and m.exam_id = p_exam
    group by m.student_id;
end $$;

-- And the shape 0540 was: a session lookup used as a FALLBACK for the
-- argument, not as a check on it. `current_school_id()` appears in the body, so
-- the naive `CHECKED` scan passed this function; hand it a school id and the id
-- is used. It must be reported.
create or replace function public.leak_via_a_coalesce_fallback(p_school_id uuid default null)
returns table (student_id uuid, total numeric)
language sql
stable
security definer
set search_path to ''
as $$
  select m.student_id, sum(m.obtained)
  from public.exam_marks m
  where m.school_id = coalesce(p_school_id, public.current_school_id())
  group by m.student_id
$$;

-- The same spelling, but the school is checked as well as defaulted. This is
-- the remedy 0540 applied, and it must NOT be reported.
create or replace function public.my_own_schools_marks_defaulted(p_school_id uuid default null)
returns table (student_id uuid, total numeric)
language plpgsql
stable
security definer
set search_path to ''
as $$
declare
  v_school uuid := coalesce(p_school_id, (select public.current_school_id()));
begin
  perform public.assert_tenant(v_school);
  return query
    select m.student_id, sum(m.obtained)
    from public.exam_marks m
    where m.school_id = v_school
    group by m.student_id;
end $$;
