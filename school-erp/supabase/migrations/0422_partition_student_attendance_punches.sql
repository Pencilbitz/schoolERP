-- 0422 — `student_attendance_punches` becomes one table per month.
--
-- Same reasoning as 0421: a device writes several rows per student per day, the
-- screens that read them read one day or one student's week, and nothing ever
-- asks a question that spans a year. The partition key is `punched_at` — the
-- device's clock, which is the clock the rest of this table is keyed on.
--
-- Month boundaries are at IST midnight, not UTC midnight, so "August" here means
-- the same August the register means. See part.ensure_month_partitions().
--
-- The primary key becomes (id, punched_at) for the reason 0421 gives. Nothing
-- points at this table, so that costs nothing outside it.

begin;

create temporary table _punches_check on commit drop as
select (select count(*) from public.student_attendance_punches)             as row_count,
       part.capture_policies('public.student_attendance_punches'::regclass) as policies;

select part.rename_out_of_the_way('student_attendance_punches', '_unpart');

create table public.student_attendance_punches (
  like public.student_attendance_punches_unpart
    including defaults
    including constraints
    including comments
    including generated
    including storage
    including compression
) partition by range (punched_at);

alter table public.student_attendance_punches
  add constraint student_attendance_punches_pkey primary key (id, punched_at);

alter table public.student_attendance_punches
  add constraint student_attendance_punches_student_id_punched_at_device_ser_key
  unique (student_id, punched_at, device_serial);

create index idx_student_punches_day
  on public.student_attendance_punches (attendance_id, attendance_date);

create index idx_student_punches_student
  on public.student_attendance_punches (school_id, student_id, punched_at desc);

alter table public.student_attendance_punches
  add constraint student_attendance_punches_created_by_fkey
  foreign key (created_by) references public.profiles(id) on delete set null;

alter table public.student_attendance_punches
  add constraint student_attendance_punches_device_id_fkey
  foreign key (device_id) references public.biometric_devices(id) on delete set null;

alter table public.student_attendance_punches
  add constraint student_attendance_punches_school_id_fkey
  foreign key (school_id) references public.schools(id) on delete cascade;

alter table public.student_attendance_punches
  add constraint student_attendance_punches_student_id_fkey
  foreign key (student_id) references public.students(id) on delete cascade;

-- 0421 made this pair; both sides are partitioned now and it still holds.
alter table public.student_attendance_punches
  add constraint student_attendance_punches_attendance_id_fkey
  foreign key (attendance_id, attendance_date)
  references public.attendance (id, date) on delete cascade;

insert into part.partitioned_tables (table_name, key_column, key_type)
values ('student_attendance_punches', 'punched_at', 'timestamptz');

select part.ensure_month_partitions(
  'student_attendance_punches',
  coalesce(
    (select (min(punched_at) at time zone 'Asia/Kolkata')::date
       from public.student_attendance_punches_unpart),
    now()::date),
  (now()::date + interval '6 months')::date
);

-- The trigger is created after the copy: roll_student_attendance_day() would
-- re-roll every historical punch into today's register.
insert into public.student_attendance_punches
select * from public.student_attendance_punches_unpart;

alter table public.student_attendance_punches enable row level security;

select part.replay_policies('public.student_attendance_punches'::regclass, policies)
  from _punches_check;

grant all on table public.student_attendance_punches
  to postgres, anon, authenticated, service_role;

create trigger trg_student_punch_rolls_day
  before insert on public.student_attendance_punches
  for each row execute function public.roll_student_attendance_day();

do $$
declare
  v_expected bigint;
  v_actual   bigint;
  v_policies integer;
  v_replayed integer;
begin
  select row_count, jsonb_array_length(policies) into v_expected, v_policies
    from _punches_check;
  select count(*) into v_actual from public.student_attendance_punches;
  select count(*) into v_replayed
    from pg_policy where polrelid = 'public.student_attendance_punches'::regclass;

  if v_actual <> v_expected then
    raise exception 'student_attendance_punches: copied % rows, expected %', v_actual, v_expected;
  end if;
  if v_replayed <> v_policies then
    raise exception 'student_attendance_punches: replayed % policies, expected %', v_replayed, v_policies;
  end if;
end
$$;

drop table public.student_attendance_punches_unpart;

commit;
