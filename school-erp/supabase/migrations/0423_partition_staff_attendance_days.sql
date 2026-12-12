-- 0423 — `staff_attendance_days` becomes one table per month.
--
-- One row per staff member per day. At 50,000 staff that is ~18 million rows a
-- year, and every screen over it — the monthly register, the payroll month, a
-- person's card — asks about one month. Partitioning on `date` is what keeps
-- those reads inside one small table.
--
-- The primary key becomes (id, date). `staff_attendance_punches` is not itself
-- partitioned but points here, so, exactly as 0421 did for the student side, the
-- punch now carries the day's date and the foreign key is (day_id, day_date).

begin;

create temporary table _staff_days_check on commit drop as
select (select count(*) from public.staff_attendance_days)             as row_count,
       part.capture_policies('public.staff_attendance_days'::regclass) as policies,
       (select count(*) from public.staff_attendance_punches
         where day_id is not null)                                     as linked_punches;

alter table public.staff_attendance_punches
  drop constraint staff_attendance_punches_day_id_fkey;

select part.rename_out_of_the_way('staff_attendance_days', '_unpart');

create table public.staff_attendance_days (
  like public.staff_attendance_days_unpart
    including defaults
    including constraints
    including comments
    including generated
    including storage
    including compression
) partition by range (date);

alter table public.staff_attendance_days
  add constraint staff_attendance_days_pkey primary key (id, date);

alter table public.staff_attendance_days
  add constraint staff_attendance_days_staff_id_date_key unique (staff_id, date);

create index idx_staff_attendance_days_school
  on public.staff_attendance_days (school_id, date);

alter table public.staff_attendance_days
  add constraint staff_attendance_days_marked_by_fkey
  foreign key (marked_by) references public.profiles(id) on delete set null;

alter table public.staff_attendance_days
  add constraint staff_attendance_days_school_id_fkey
  foreign key (school_id) references public.schools(id) on delete cascade;

alter table public.staff_attendance_days
  add constraint staff_attendance_days_shift_id_fkey
  foreign key (shift_id) references public.staff_shifts(id) on delete set null;

alter table public.staff_attendance_days
  add constraint staff_attendance_days_staff_id_fkey
  foreign key (staff_id) references public.staff(id) on delete cascade;

insert into part.partitioned_tables (table_name, key_column, key_type)
values ('staff_attendance_days', 'date', 'date');

select part.ensure_month_partitions(
  'staff_attendance_days',
  coalesce((select min(date) from public.staff_attendance_days_unpart), now()::date),
  (now()::date + interval '6 months')::date
);

-- Triggers come after the copy. derive_staff_attendance_day() reads the shift
-- configuration as it stands today and would re-derive every historical day
-- against it; touch_updated_at() would stamp them all with this migration.
insert into public.staff_attendance_days select * from public.staff_attendance_days_unpart;

alter table public.staff_attendance_days enable row level security;

select part.replay_policies('public.staff_attendance_days'::regclass, policies)
  from _staff_days_check;

grant all on table public.staff_attendance_days
  to postgres, anon, authenticated, service_role;

create trigger trg_staff_attendance_days_touch
  before update on public.staff_attendance_days
  for each row execute function public.touch_updated_at();

create trigger trg_staff_day_derive
  before insert or update on public.staff_attendance_days
  for each row execute function public.derive_staff_attendance_day();

do $$
declare
  v_expected bigint;
  v_actual   bigint;
  v_policies integer;
  v_replayed integer;
begin
  select row_count, jsonb_array_length(policies) into v_expected, v_policies
    from _staff_days_check;
  select count(*) into v_actual from public.staff_attendance_days;
  select count(*) into v_replayed
    from pg_policy where polrelid = 'public.staff_attendance_days'::regclass;

  if v_actual <> v_expected then
    raise exception 'staff_attendance_days: copied % rows, expected %', v_actual, v_expected;
  end if;
  if v_replayed <> v_policies then
    raise exception 'staff_attendance_days: replayed % policies, expected %', v_replayed, v_policies;
  end if;
end
$$;

drop table public.staff_attendance_days_unpart;

-- ---------------------------------------------------------------------------
-- The punch finds its day again
-- ---------------------------------------------------------------------------

alter table public.staff_attendance_punches
  add column day_date date;

comment on column public.staff_attendance_punches.day_date is
  'The date of the staff_attendance_days row this punch rolled into. Carried '
  'because that table is partitioned by date and a foreign key into a '
  'partitioned table has to include its partition key. Written by '
  'roll_staff_attendance_day().';

update public.staff_attendance_punches p
   set day_date = d.date
  from public.staff_attendance_days d
 where d.id = p.day_id
   and p.day_id is not null;

do $$
declare
  v_expected bigint;
  v_actual   bigint;
begin
  select linked_punches into v_expected from _staff_days_check;
  select count(*) into v_actual
    from public.staff_attendance_punches
   where day_id is not null and day_date is not null;

  if v_actual <> v_expected then
    raise exception
      'staff_attendance_punches: % of % linked punches found their day', v_actual, v_expected;
  end if;
end
$$;

-- Was btree(day_id). Widened, not duplicated: the leading column is unchanged,
-- so it still serves every lookup it served, and the pair is what the foreign
-- key needs on this side.
drop index public.idx_staff_punches_day;
create index idx_staff_punches_day
  on public.staff_attendance_punches (day_id, day_date);

alter table public.staff_attendance_punches
  add constraint staff_attendance_punches_day_id_fkey
  foreign key (day_id, day_date)
  references public.staff_attendance_days (id, date) on delete cascade;

-- ---------------------------------------------------------------------------
-- The trigger fills the new column, and stops scanning every month to do it
-- ---------------------------------------------------------------------------

create or replace function public.roll_staff_attendance_day()
 returns trigger
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  v_date date;
  v_day  uuid;
begin
  -- The device's clock decides which day a punch belongs to. A punch at 23:58
  -- received at 00:03 is yesterday's, and using our own clock would move a
  -- night watchman's whole month.
  v_date := (new.punched_at at time zone 'Asia/Kolkata')::date;

  insert into public.staff_attendance_days (school_id, staff_id, date, status)
  values (new.school_id, new.staff_id, v_date, 'present')
  on conflict (staff_id, date) do update
    -- A punch overrides an absence: the hardware saw them, whatever the office
    -- had assumed. It does NOT override leave or a holiday, which are
    -- statements the school stands behind and may want to question rather than
    -- have quietly rewritten.
    set status = case when public.staff_attendance_days.status = 'absent'
                      then 'present' else public.staff_attendance_days.status end
  returning id into v_day;

  if v_day is null then
    select id into v_day from public.staff_attendance_days
     where staff_id = new.staff_id and date = v_date;
  end if;

  new.day_id := v_day;
  -- 0423: the day as well as the row, because the foreign key now needs both
  -- and because it is what lets the update below open one partition.
  new.day_date := v_date;

  update public.staff_attendance_days d
     set first_in = least(coalesce(d.first_in, new.punched_at), new.punched_at),
         last_out = greatest(coalesce(d.last_out, new.punched_at), new.punched_at),
         punches  = d.punches + 1
   where d.id = v_day
     and d.date = v_date;

  return new;
end $function$;

commit;
