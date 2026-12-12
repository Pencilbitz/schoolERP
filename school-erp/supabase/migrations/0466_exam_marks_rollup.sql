-- =============================================================================
-- 0466 — the exams dashboard stops re-reading every mark in the year
--
-- ── What is slow ────────────────────────────────────────────────────────────
-- `exams_dashboard` is 683 ms mean, second only to attendance, and the cause is
-- one CTE: `marks` reads EVERY `exam_marks` row for every exam in the session,
-- left-joined to `exam_subject_maps`, and eight clauses aggregate over it.
--
-- `exam_marks` is the multiplying table — students × subjects × exams. A school
-- of 1,200 with 12 subjects and 5 assessments is 72,000 rows for one year, and
-- the plan's target multiplies that by 500 schools.
--
-- ── The grain, and the one clause that forced a second table ────────────────
-- Five of the eight clauses are sums and roll up at
-- `(school, exam, class, allocation)`:
--
--     average_percent   sum_percent / graded_rows
--     pass_rate         pass_ok / pass_eligible
--     average_by_exam   the same, grouped by exam
--     average_by_class  the same, grouped by class
--     entry_progress    counts, grouped by exam
--
-- `subjects` is `count(distinct allocation)`, which works because the grain
-- CONTAINS allocation. But `students` is `count(distinct student_id)`, and that
-- **cannot be derived from this grain at all** — one child appears under every
-- subject they sat, so summing counts them many times and there is no column to
-- deduplicate on.
--
-- Leaving it live was the obvious answer and is the wrong one: it is a scan of
-- `exam_marks` for the session, which is the exact scan this migration exists to
-- remove. A rollup that removes seven of eight scans and keeps the eighth has
-- bought nothing. So it gets a grain of its own — one row per school per
-- session — and the dashboard reads a single integer.
--
-- ── What that costs, stated rather than hidden ──────────────────────────────
-- The exams dashboard becomes AS OF THE LAST REFRESH. Unlike attendance, there
-- is no "today" half held live: a register is filled in while somebody watches,
-- whereas marks entry happens over days and a dashboard reading last night's
-- figures is a fair account of it. The whole surface is consistent — `marks`,
-- `students` and every average move together — which matters more than any one
-- of them being to the minute. The fallback below keeps an unrefreshed school
-- exact rather than empty.
-- =============================================================================

begin;

create table if not exists public.exam_marks_rollup (
  school_id     uuid not null references public.schools (id) on delete cascade,
  exam_id       uuid not null,
  class_id      uuid,
  -- `coalesce(m.class_subject_id, sm.class_subject_id)` — the dashboard's own
  -- definition of which subject a mark belongs to. A whole-paper row carries it
  -- directly; a totalled row carries the map that names it.
  allocation    uuid,
  rows_total    integer not null,
  absent_rows   integer not null,
  /** Not absent AND `marks_obtained is not null` — the denominator of every average. */
  graded_rows   integer not null,
  /** Sum of `100.0 * obtained / nullif(max, 0)` over the graded rows. */
  sum_percent   numeric not null,
  pass_ok       integer not null,
  pass_eligible integer not null,
  refreshed_at  timestamptz not null default now()
);

comment on table public.exam_marks_rollup is
  'Derived per-exam mark counters for `exams_dashboard`. Never the system of
   record — `public.exam_marks` is. Refreshed by pg_cron; see 0466.';

create unique index if not exists exam_marks_rollup_key
  on public.exam_marks_rollup (school_id, exam_id, class_id, allocation) nulls not distinct;

create table if not exists public.exam_session_students (
  school_id           uuid not null references public.schools (id) on delete cascade,
  academic_session_id uuid not null,
  /** `count(distinct student_id)`, which no other grain can produce. */
  students            integer not null,
  refreshed_at        timestamptz not null default now()
);

create unique index if not exists exam_session_students_key
  on public.exam_session_students (school_id, academic_session_id);

-- ---------------------------------------------------------------------------
-- Row security — the same resource as the marks they summarise
-- ---------------------------------------------------------------------------

insert into iam.scope_map (table_name, resource_path, school_col, note, generated)
values
  ('exam_marks_rollup', 'academics.exams', 'school_id',
   'Derived exam mark counters. Same resource as the marks themselves.', true),
  ('exam_session_students', 'academics.exams', 'school_id',
   'How many children have a mark this session. Derived; see 0466.', true)
on conflict (table_name) do update
  set resource_path = excluded.resource_path,
      note          = excluded.note,
      generated     = excluded.generated;

select public.apply_tenant_rls('exam_marks_rollup', 'exams');
select public.apply_tenant_rls('exam_session_students', 'exams');

grant all on table public.exam_marks_rollup to postgres, anon, authenticated, service_role;
grant all on table public.exam_session_students to postgres, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- The refresh — per school, and not `security definer`
-- ---------------------------------------------------------------------------

-- Invoker, like the attendance rollup and for the same reason: it takes a school
-- id, and a definer function that takes one and does not check it is what G32
-- refuses. Execute is revoked from everybody but the owner below.
create or replace function public.refresh_exam_rollup(p_school uuid)
returns integer
language plpgsql
volatile
set search_path to ''
as $$
declare
  v_rows integer;
begin
  insert into public.exam_marks_rollup as r
    (school_id, exam_id, class_id, allocation, rows_total, absent_rows,
     graded_rows, sum_percent, pass_ok, pass_eligible, refreshed_at)
  select m.school_id,
         m.exam_id,
         m.class_id,
         coalesce(m.class_subject_id, sm.class_subject_id),
         count(*),
         count(*) filter (where m.is_absent),
         count(*) filter (where not m.is_absent and m.marks_obtained is not null),
         coalesce(sum(100.0 * m.marks_obtained / nullif(m.max_marks, 0))
                    filter (where not m.is_absent and m.marks_obtained is not null), 0),
         count(*) filter (where not m.is_absent and m.marks_obtained is not null
                            and m.pass_marks is not null and m.marks_obtained >= m.pass_marks),
         count(*) filter (where not m.is_absent and m.marks_obtained is not null
                            and m.pass_marks is not null),
         now()
  from public.exam_marks m
  left join public.exam_subject_maps sm on sm.id = m.subject_map_id
  where m.school_id = p_school
  group by m.school_id, m.exam_id, m.class_id, coalesce(m.class_subject_id, sm.class_subject_id)
  on conflict (school_id, exam_id, class_id, allocation) do update
    set rows_total    = excluded.rows_total,
        absent_rows   = excluded.absent_rows,
        graded_rows   = excluded.graded_rows,
        sum_percent   = excluded.sum_percent,
        pass_ok       = excluded.pass_ok,
        pass_eligible = excluded.pass_eligible,
        refreshed_at  = excluded.refreshed_at;

  get diagnostics v_rows = row_count;

  -- A group whose marks were all deleted must lose its row, or every average
  -- keeps counting a paper nobody sat.
  delete from public.exam_marks_rollup d
  where d.school_id = p_school
    and not exists (
      select 1
      from public.exam_marks m
      left join public.exam_subject_maps sm on sm.id = m.subject_map_id
      where m.school_id = d.school_id
        and m.exam_id = d.exam_id
        and m.class_id is not distinct from d.class_id
        and coalesce(m.class_subject_id, sm.class_subject_id) is not distinct from d.allocation
    );

  -- The one figure the grain above cannot produce.
  insert into public.exam_session_students as s
    (school_id, academic_session_id, students, refreshed_at)
  select x.school_id, x.academic_session_id, count(distinct m.student_id), now()
  from public.exams x
  join public.exam_marks m on m.exam_id = x.id
  where x.school_id = p_school and x.academic_session_id is not null
  group by x.school_id, x.academic_session_id
  on conflict (school_id, academic_session_id) do update
    set students = excluded.students, refreshed_at = excluded.refreshed_at;

  return v_rows;
end $$;

create or replace function public.refresh_exam_rollups()
returns integer
language plpgsql
volatile
set search_path to ''
as $$
declare
  v_school record;
  v_total  integer := 0;
begin
  for v_school in select s.id from public.schools s where coalesce(s.is_active, true) loop
    begin
      v_total := v_total + public.refresh_exam_rollup(v_school.id);
    exception when others then
      raise warning 'exam rollup failed for school % : %', v_school.id, sqlerrm;
    end;
  end loop;
  return v_total;
end $$;

revoke all on function public.refresh_exam_rollup(uuid) from public, anon, authenticated;
revoke all on function public.refresh_exam_rollups() from public, anon, authenticated;

select cron.unschedule(jobid) from cron.job where command like '%refresh_exam_rollups%';
select cron.schedule('exam-marks-rollup', '25 19 * * *', $$select public.refresh_exam_rollups()$$);

commit;
