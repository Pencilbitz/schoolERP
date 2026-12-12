-- 0421 — `attendance` becomes one table per month.
--
-- At 500 schools this table takes about 2.5 billion rows a year, and every
-- screen that reads it reads one month or one day. Monthly range partitioning on
-- `date` is what keeps a register query touching one small table instead of the
-- whole year, and what makes a retired year a DROP rather than a DELETE.
--
-- A table cannot be altered into a partitioned one, so this builds the new table
-- beside the old, copies the rows, and swaps. The whole file is one transaction:
-- if any step fails, the old table is still there, untouched, under its own name.
--
-- Two things change shape, and they are unavoidable:
--
--   * The primary key becomes (id, date). Postgres requires the partition key
--     inside every unique index on a partitioned table. Lookups by `id` alone
--     still work — they just visit every partition, so the code should pass the
--     date when it has it.
--
--   * For the same reason `student_attendance_punches.attendance_id` can no
--     longer point at `attendance(id)` by itself. The punch now carries the day
--     it belongs to as well, and the foreign key is (attendance_id,
--     attendance_date) -> attendance(id, date). The trigger that sets
--     attendance_id sets the date in the same breath, so nothing above the
--     database has to know.

begin;

-- ---------------------------------------------------------------------------
-- What must come out the other side unchanged
-- ---------------------------------------------------------------------------

create temporary table _attendance_check on commit drop as
select (select count(*) from public.attendance)                              as row_count,
       part.capture_policies('public.attendance'::regclass)                  as policies,
       (select count(*) from public.student_attendance_punches
         where attendance_id is not null)                                    as linked_punches;

-- ---------------------------------------------------------------------------
-- Detach the one foreign key pointing in from outside
-- ---------------------------------------------------------------------------

alter table public.student_attendance_punches
  drop constraint student_attendance_punches_attendance_id_fkey;

-- ---------------------------------------------------------------------------
-- The old table steps aside, taking its index names with it
-- ---------------------------------------------------------------------------

select part.rename_out_of_the_way('attendance', '_unpart');

-- ---------------------------------------------------------------------------
-- The new table
-- ---------------------------------------------------------------------------

-- LIKE rather than a hand-written column list: the columns, defaults, NOT NULLs,
-- CHECK constraints and comments are copied from the live table, so this file
-- cannot silently drop a column somebody added last week.
create table public.attendance (
  like public.attendance_unpart
    including defaults
    including constraints
    including comments
    including generated
    including storage
    including compression
) partition by range (date);

alter table public.attendance
  add constraint attendance_pkey primary key (id, date);

alter table public.attendance
  add constraint attendance_student_id_date_key unique (student_id, date);

create index idx_attendance_lookup
  on public.attendance (school_id, date, class_name, section);

create index idx_attendance_section
  on public.attendance (section_id, date desc)
  where section_id is not null;

create index idx_attendance_student
  on public.attendance (student_id, date desc);

alter table public.attendance
  add constraint attendance_academic_session_id_fkey
  foreign key (academic_session_id) references public.academic_sessions(id) on delete set null;

alter table public.attendance
  add constraint attendance_class_id_fkey
  foreign key (class_id) references public.classes(id) on delete set null;

alter table public.attendance
  add constraint attendance_marked_by_fkey
  foreign key (marked_by) references public.profiles(id) on delete set null;

alter table public.attendance
  add constraint attendance_school_id_fkey
  foreign key (school_id) references public.schools(id) on delete cascade;

alter table public.attendance
  add constraint attendance_section_id_fkey
  foreign key (section_id) references public.sections(id) on delete set null;

alter table public.attendance
  add constraint attendance_student_id_fkey
  foreign key (student_id) references public.students(id) on delete cascade;

-- ---------------------------------------------------------------------------
-- Partitions: everything the old table held, plus six months of room
-- ---------------------------------------------------------------------------

insert into part.partitioned_tables (table_name, key_column, key_type)
values ('attendance', 'date', 'date');

select part.ensure_month_partitions(
  'attendance',
  coalesce((select min(date) from public.attendance_unpart), now()::date),
  (now()::date + interval '6 months')::date
);

-- ---------------------------------------------------------------------------
-- The rows
-- ---------------------------------------------------------------------------

-- No triggers exist on the new table yet, on purpose: sync_attendance_scope_ids
-- and touch_updated_at would rewrite history that has already been written.
insert into public.attendance select * from public.attendance_unpart;

-- ---------------------------------------------------------------------------
-- Row security, privileges, triggers
-- ---------------------------------------------------------------------------

alter table public.attendance enable row level security;

select part.replay_policies('public.attendance'::regclass, policies)
  from _attendance_check;

grant all on table public.attendance to postgres, anon, authenticated, service_role;

create trigger trg_attendance_scope_ids
  before insert or update of student_id on public.attendance
  for each row execute function public.sync_attendance_scope_ids();

create trigger trg_attendance_touch
  before update on public.attendance
  for each row execute function public.touch_updated_at();

-- ---------------------------------------------------------------------------
-- Prove it before the old table goes
-- ---------------------------------------------------------------------------

do $$
declare
  v_expected bigint;
  v_actual   bigint;
  v_policies integer;
  v_replayed integer;
begin
  select row_count, jsonb_array_length(policies) into v_expected, v_policies
    from _attendance_check;
  select count(*) into v_actual from public.attendance;
  select count(*) into v_replayed from pg_policy where polrelid = 'public.attendance'::regclass;

  if v_actual <> v_expected then
    raise exception 'attendance: copied % rows, expected %', v_actual, v_expected;
  end if;
  if v_replayed <> v_policies then
    raise exception 'attendance: replayed % policies, expected %', v_replayed, v_policies;
  end if;
end
$$;

drop table public.attendance_unpart;

-- ---------------------------------------------------------------------------
-- The punch finds its day again
-- ---------------------------------------------------------------------------

alter table public.student_attendance_punches
  add column attendance_date date;

comment on column public.student_attendance_punches.attendance_date is
  'The date of the attendance row this punch rolled into. Carried because '
  '`attendance` is partitioned by date and a foreign key into a partitioned '
  'table has to include its partition key. Written by roll_student_attendance_day().';

update public.student_attendance_punches p
   set attendance_date = a.date
  from public.attendance a
 where a.id = p.attendance_id
   and p.attendance_id is not null;

do $$
declare
  v_expected bigint;
  v_actual   bigint;
begin
  select linked_punches into v_expected from _attendance_check;
  select count(*) into v_actual
    from public.student_attendance_punches
   where attendance_id is not null and attendance_date is not null;

  if v_actual <> v_expected then
    raise exception
      'student_attendance_punches: % of % linked punches found their day',
      v_actual, v_expected;
  end if;
end
$$;

-- Was btree(attendance_id). Widened rather than duplicated: the leading column
-- is unchanged, so every lookup it used to serve it still serves, and the pair
-- is what the foreign key needs on this side.
drop index public.idx_student_punches_day;
create index idx_student_punches_day
  on public.student_attendance_punches (attendance_id, attendance_date);

alter table public.student_attendance_punches
  add constraint student_attendance_punches_attendance_id_fkey
  foreign key (attendance_id, attendance_date)
  references public.attendance (id, date) on delete cascade;

-- ---------------------------------------------------------------------------
-- The trigger fills the new column, and stops scanning every month to do it
-- ---------------------------------------------------------------------------

create or replace function public.roll_student_attendance_day()
 returns trigger
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  v_date    date;
  v_row     uuid;
  v_student record;
begin
  -- The device's clock decides which day a punch belongs to, for the reason
  -- 0085 gives: a punch at 23:58 received at 00:03 is yesterday's.
  v_date := (new.punched_at at time zone 'Asia/Kolkata')::date;

  -- The class and session are copied onto the row because `attendance` has
  -- carried them since 0008 and every register query filters on them. Reading
  -- them from the student at punch time is what makes a device-written row
  -- indistinguishable from a hand-marked one to those queries.
  select s.academic_session_id, s.class_name, s.section
    into v_student
    from public.students s
   where s.id = new.student_id;

  insert into public.attendance
    (school_id, academic_session_id, student_id, class_name, section, date, status, source)
  values
    (new.school_id, v_student.academic_session_id, new.student_id,
     v_student.class_name, v_student.section, v_date, 'present', 'device')
  on conflict (student_id, date) do update
    -- A punch overturns an assumed absence and nothing else. See the header:
    -- `leave` and `holiday` are the school's own statements, and `late` is the
    -- only surviving record that somebody was late.
    set status = case when public.attendance.status = 'absent'
                      then 'present' else public.attendance.status end
  returning id into v_row;

  if v_row is null then
    select id into v_row from public.attendance
     where student_id = new.student_id and date = v_date;
  end if;

  new.attendance_id := v_row;
  -- 0421: the day as well as the row, because the foreign key now needs both
  -- and because it is what lets the update below open one partition.
  new.attendance_date := v_date;

  update public.attendance a
     set first_in = least(coalesce(a.first_in, new.punched_at), new.punched_at),
         last_out = greatest(coalesce(a.last_out, new.punched_at), new.punched_at),
         punches  = a.punches + 1
   where a.id = v_row
     and a.date = v_date;

  return new;
end $function$;

commit;
