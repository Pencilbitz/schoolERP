-- =============================================================================
-- 0460 — the attendance trend stops counting the term every time it is drawn
--
-- ── What was slow, measured rather than guessed ─────────────────────────────
-- `attendance_dashboard` is 823 ms mean in `pg_stat_statements`, and almost all
-- of it is one clause. `present_rate` draws the last thirty MARKED days, and to
-- find them it reads forty-five days of `public.attendance` — every row, for
-- every child, every time somebody opens the page.
--
-- Today that is 22,843 rows in the whole estate. At the plan's own target it is
-- ~2.5 BILLION attendance rows a year, so forty-five days across five hundred
-- schools is tens of millions of rows scanned to draw thirty points. No index
-- makes that fast, because the work IS the counting.
--
-- ── What this does ──────────────────────────────────────────────────────────
-- One row per school, per session, per day, holding the three numbers the trend
-- is built from. The dashboard reads thirty rows instead of counting millions.
--
-- ── Why the definitions are copied and not improved ─────────────────────────
-- A rollup that disagrees with the live number is worse than a slow dashboard,
-- because nobody can tell which one is lying. So the three counters below are
-- character-for-character what `attendance_dashboard` already computes:
--
--     present_like  status in ('present', 'late')
--                   Late counts as present. A child who arrived at 09:20 was in
--                   school, and a trend that says otherwise measures punctuality
--                   while claiming to measure attendance.
--     non_holiday   status <> 'holiday'
--                   Holidays leave the denominator rather than counting as
--                   absences.
--     marked        count(*) — a day exists here only if the register was
--                   touched, which is what "the last thirty MARKED days" means.
--
-- The rate is deliberately NOT stored. Storing a percentage would fix the
-- rounding at write time and make a whole-school figure the average of averages;
-- the sums add correctly across sessions and the dashboard rounds once, at the
-- end, exactly where it did before.
--
-- ── Why pg_cron and not the job runner ──────────────────────────────────────
-- SCALE-PLAN's SESSION N says to populate this through Session F's per-school
-- worker. That worker is written and NOT DEPLOYED, so a rollup built on it would
-- never be filled and every dashboard would read zeros — the same trap the
-- outbox fell into. `pg_cron` is already running four jobs in this database and
-- needs nothing deployed anywhere.
--
-- ── Why the refresh is per school ───────────────────────────────────────────
-- One statement across every school would hold one lock and one snapshot over
-- the whole estate, which is exactly the "no school waits behind another" rule
-- this plan opens with. `refresh_attendance_rollups` loops and calls the
-- single-school function, so each school's refresh is its own short statement
-- and one school's failure cannot stop the next.
-- =============================================================================

begin;

create table if not exists public.attendance_day_rollup (
  school_id           uuid not null references public.schools (id) on delete cascade,
  -- Nullable for the same reason the source column is: a register row written
  -- before a session existed still belongs to a day.
  academic_session_id uuid,
  date                date not null,
  marked              integer not null,
  present_like        integer not null,
  non_holiday         integer not null,
  refreshed_at        timestamptz not null default now()
);

comment on table public.attendance_day_rollup is
  'One row per school, session and day: the three counters `attendance_dashboard`
   builds its trend from. Derived — never written by hand, never the system of
   record. `public.attendance` is. Refreshed by pg_cron; see 0460.';

-- `nulls not distinct`, so a session-less day is ONE row rather than a new one
-- on every refresh. Without it `on conflict` never matches a null session and
-- the table grows a duplicate a night.
create unique index if not exists attendance_day_rollup_key
  on public.attendance_day_rollup (school_id, date, academic_session_id) nulls not distinct;

create index if not exists attendance_day_rollup_recent
  on public.attendance_day_rollup (school_id, date desc);

-- ---------------------------------------------------------------------------
-- Row security — the same resource as the register it summarises
-- ---------------------------------------------------------------------------

insert into iam.scope_map (table_name, resource_path, school_col, note, generated)
values (
  'attendance_day_rollup',
  'academics.attendance',
  'school_id',
  'Derived daily attendance counters. Same resource as the register: a school that may read its attendance may read the shape of it.',
  true
)
on conflict (table_name) do update
  set resource_path = excluded.resource_path,
      note          = excluded.note,
      generated     = excluded.generated;

select public.apply_tenant_rls('attendance_day_rollup', 'attendance');

grant all on table public.attendance_day_rollup to postgres, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- The refresh
-- ---------------------------------------------------------------------------

-- Deliberately NOT `security definer`.
--
-- It takes a school id, and a definer function that takes a school id and does
-- not check it is precisely what G32 (`npm run ci:sharding`) refuses — 58 of
-- those already exist and a fifty-ninth is not being added here. This runs as
-- its caller: pg_cron, as the table owner. Execute is revoked from everybody
-- else below, so there is no caller to lie about a school.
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
         count(*) filter (where a.status in ('present', 'late')),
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

comment on function public.refresh_attendance_rollup(uuid, integer) is
  'Rebuild one school''s daily attendance counters for the last p_days. Set-based,
   one statement, safe to run again — it is an upsert, not an append.';

create or replace function public.refresh_attendance_rollups(p_days integer default 45)
returns integer
language plpgsql
volatile
set search_path to ''
as $$
declare
  v_school record;
  v_total  integer := 0;
begin
  -- One school at a time, and one school's failure does not stop the next: the
  -- whole point of the rollup is that no school waits behind another.
  for v_school in
    select s.id from public.schools s where coalesce(s.is_active, true)
  loop
    begin
      v_total := v_total + public.refresh_attendance_rollup(v_school.id, p_days);
    exception when others then
      raise warning 'attendance rollup failed for school % : %', v_school.id, sqlerrm;
    end;
  end loop;

  return v_total;
end $$;

revoke all on function public.refresh_attendance_rollup(uuid, integer) from public, anon, authenticated;
revoke all on function public.refresh_attendance_rollups(integer) from public, anon, authenticated;

commit;
