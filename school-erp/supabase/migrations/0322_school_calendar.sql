-- =============================================================================
-- 0322 — The school calendar.
--
-- ── What was here before ───────────────────────────────────────────────────
-- `holidays` (0015): a name, a date range, one of five types, and a note. It is
-- the table `is_working_day()` and `leave_day_class()` read, so it is already
-- the authority on when the school is shut. What it could not express is
-- everything else a school year actually contains:
--
--   - a sports day, a PTA meeting, an inter-house cultural evening — days the
--     school is OPEN and on which something is happening
--   - the same thing every week (assembly) or every year (Founder's Day)
--   - something that concerns Grade 10 only, or the Transport department only
--   - a colour, so a month grid can be read at a glance rather than decoded
--
-- ── Why this extends `holidays` rather than adding `calendar_events` ───────
-- Because a second table would be a second answer to "is the school open on
-- the 14th?". `is_working_day()`, `leave_day_class()`, `count_leave_days()`,
-- the attendance register and the parent portal all start from `holidays`
-- today. A parallel events table means either they all learn to read two
-- tables — the same rule restated in five places, each free to forget it — or
-- a closure declared on the new calendar quietly fails to stop attendance
-- marking children absent. One table, widened, cannot drift from itself.
--
-- ── The column that makes the widening safe ────────────────────────────────
-- `closes_school`. Today the rule is `holiday_type <> 'optional'`, so the
-- moment 'sports' or 'meeting' becomes a legal type, every sports day shuts
-- the school and a year of attendance is wrong. The type is now a LABEL (what
-- kind of thing is this, what colour is it) and `closes_school` is the
-- BEHAVIOUR (does attendance skip this day). Backfilled to exactly the rule it
-- replaces, so no existing row changes meaning.
--
-- ── Scope, and its deliberate limit ────────────────────────────────────────
-- `holiday_classes` / `holiday_departments` say who an event is FOR. Empty
-- means the whole school, which is why `is_school_wide` is maintained by
-- trigger rather than inferred by every reader.
--
-- `is_working_day()` and `leave_day_class()` take a date and nothing else —
-- they cannot answer "for whom". So only a SCHOOL-WIDE closure suppresses
-- attendance. A closure scoped to Grade 10 shows on the calendar and reaches
-- Grade 10's families, but does not stop the register: narrowing attendance
-- per class means changing the register, the reports and leave-day counting
-- too, and that is not this migration. The alternative — letting a class-wide
-- row close the school for everyone — is silently wrong, so the predicate is
-- explicit about it instead.
--
-- ── Recurrence is materialised, not computed ───────────────────────────────
-- A weekly assembly is stored as 24 real `holidays` rows, chained to the first
-- by `recurrence_parent_id`. The alternative is a rule column and a date
-- predicate that every reader re-implements — in SQL, in the attendance
-- loop, in the portal — and the first one to get the month-end case wrong
-- opens the school on a holiday. Real rows mean `is_working_day()` needed no
-- recurrence logic at all, and mean a school can delete the one assembly that
-- was cancelled without breaking the series.
--
-- Idempotent — safe to run repeatedly.
-- =============================================================================

/* -------------------------------------------------------------------------- */
/* 1. The label catalogue widens                                              */
/* -------------------------------------------------------------------------- */

alter table public.holidays drop constraint if exists holidays_holiday_type_check;

alter table public.holidays
  add constraint holidays_holiday_type_check
  check (holiday_type in (
    -- The original five. 'optional' is kept for the rows that already say it,
    -- and now means only "a holiday somebody may choose to observe" — whether
    -- the school shuts is `closes_school`'s to say.
    'holiday', 'vacation', 'exam', 'event', 'optional',
    -- What a school year is actually made of.
    'academic', 'sports', 'cultural', 'meeting', 'activity', 'other'
  ));

/* -------------------------------------------------------------------------- */
/* 2. Behaviour, colour, recurrence                                           */
/* -------------------------------------------------------------------------- */

alter table public.holidays
  add column if not exists closes_school boolean,
  add column if not exists color text,
  add column if not exists recurrence text not null default 'none',
  add column if not exists recurrence_until date,
  add column if not exists recurrence_parent_id uuid
    references public.holidays(id) on delete cascade,
  add column if not exists is_school_wide boolean not null default true,
  add column if not exists created_by uuid references public.profiles(id) on delete set null,
  add column if not exists updated_at timestamptz not null default now();

-- Exactly the rule `is_working_day()` used before this migration, frozen onto
-- the rows it applied to. Nothing an existing school declared changes meaning.
update public.holidays
   set closes_school = (holiday_type <> 'optional')
 where closes_school is null;

alter table public.holidays alter column closes_school set default true;
alter table public.holidays alter column closes_school set not null;

-- A colour per label for anything already on file, so an existing school's
-- calendar is readable the first time they open it rather than uniformly grey.
update public.holidays
   set color = case holiday_type
                 when 'holiday'  then '#ef4444'
                 when 'vacation' then '#f97316'
                 when 'exam'     then '#a855f7'
                 when 'event'    then '#3b82f6'
                 when 'optional' then '#94a3b8'
                 else '#64748b'
               end
 where color is null;

alter table public.holidays alter column color set default '#64748b';
alter table public.holidays alter column color set not null;

alter table public.holidays drop constraint if exists holidays_color_hex;
alter table public.holidays
  add constraint holidays_color_hex check (color ~ '^#[0-9A-Fa-f]{6}$');

alter table public.holidays drop constraint if exists holidays_recurrence_check;
alter table public.holidays
  add constraint holidays_recurrence_check
  check (recurrence in ('none', 'weekly', 'monthly', 'yearly'));

/**
 * An occurrence is never itself a series.
 *
 * Without this, editing the third assembly could set a rule on it and the next
 * regeneration would fan out from a child — a series inside a series, and no
 * screen able to show either.
 */
alter table public.holidays drop constraint if exists holidays_occurrence_is_leaf;
alter table public.holidays
  add constraint holidays_occurrence_is_leaf
  check (recurrence_parent_id is null or recurrence = 'none');

-- A rule with no horizon generates forever. The writer supplies the end date.
alter table public.holidays drop constraint if exists holidays_recurrence_bounded;
alter table public.holidays
  add constraint holidays_recurrence_bounded
  check (recurrence = 'none' or recurrence_until is not null);

comment on column public.holidays.closes_school is
  'Does the school shut. The TYPE is a label and a colour; this is the behaviour '
  'is_working_day() and leave_day_class() read. Backfilled to holiday_type <> ''optional''.';

comment on column public.holidays.is_school_wide is
  'Maintained by trigger from holiday_classes / holiday_departments. True when the '
  'event targets nobody in particular, which is the only case that can close the school.';

comment on column public.holidays.recurrence_parent_id is
  'Set on generated occurrences 2..n. The first occurrence IS the parent row, so a '
  'series is the parent plus its children and never an extra template row.';

create index if not exists idx_holidays_recurrence_parent
  on public.holidays(recurrence_parent_id) where recurrence_parent_id is not null;

create index if not exists idx_holidays_closure
  on public.holidays(school_id, start_date, end_date)
  where closes_school and is_school_wide;

drop trigger if exists trg_holidays_touch on public.holidays;
create trigger trg_holidays_touch
  before update on public.holidays
  for each row execute function public.touch_updated_at();

/* -------------------------------------------------------------------------- */
/* 3. Who the event is for                                                    */
/* -------------------------------------------------------------------------- */

/**
 * Two tables and not one polymorphic `audience(kind, target_id)`, because a
 * class and a department are different things with different foreign keys, and
 * the untyped version loses the cascade: a deleted class would leave rows
 * pointing at nothing and the calendar would show an event for a class that no
 * longer exists.
 *
 * Scope rows are copied onto every generated occurrence rather than left on the
 * parent. It costs rows on a weekly series and buys a single-join read for the
 * portal — "events on this date visible to this class" — instead of a
 * coalesce(recurrence_parent_id, id) that every reader has to remember.
 */
create table if not exists public.holiday_classes (
  id         uuid primary key default gen_random_uuid(),
  school_id  uuid not null references public.schools(id) on delete cascade,
  holiday_id uuid not null references public.holidays(id) on delete cascade,
  class_id   uuid not null references public.classes(id) on delete cascade,
  created_at timestamptz not null default now(),
  unique (holiday_id, class_id)
);

create table if not exists public.holiday_departments (
  id            uuid primary key default gen_random_uuid(),
  school_id     uuid not null references public.schools(id) on delete cascade,
  holiday_id    uuid not null references public.holidays(id) on delete cascade,
  department_id uuid not null references public.departments(id) on delete cascade,
  created_at    timestamptz not null default now(),
  unique (holiday_id, department_id)
);

create index if not exists idx_holiday_classes_holiday on public.holiday_classes(holiday_id);
create index if not exists idx_holiday_classes_class   on public.holiday_classes(class_id);
create index if not exists idx_holiday_departments_holiday
  on public.holiday_departments(holiday_id);
create index if not exists idx_holiday_departments_department
  on public.holiday_departments(department_id);

/* -------------------------------------------------------------------------- */
/* 4. is_school_wide cannot be allowed to drift                               */
/* -------------------------------------------------------------------------- */

/**
 * Recomputed in the database rather than written by the action, because the
 * column decides whether attendance runs. A writer that forgets it turns a
 * Grade 10 outing into a school closure, and nothing in the app would say so.
 */
create or replace function public.sync_holiday_scope()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_holiday uuid := coalesce(new.holiday_id, old.holiday_id);
begin
  update public.holidays h
     set is_school_wide = not (
           exists (select 1 from public.holiday_classes c where c.holiday_id = h.id)
        or exists (select 1 from public.holiday_departments d where d.holiday_id = h.id)
         )
   where h.id = v_holiday;

  return null;
end $$;

drop trigger if exists trg_holiday_classes_scope on public.holiday_classes;
create trigger trg_holiday_classes_scope
  after insert or delete on public.holiday_classes
  for each row execute function public.sync_holiday_scope();

drop trigger if exists trg_holiday_departments_scope on public.holiday_departments;
create trigger trg_holiday_departments_scope
  after insert or delete on public.holiday_departments
  for each row execute function public.sync_holiday_scope();

-- Anything already scoped by an earlier partial run.
update public.holidays h
   set is_school_wide = not (
         exists (select 1 from public.holiday_classes c where c.holiday_id = h.id)
      or exists (select 1 from public.holiday_departments d where d.holiday_id = h.id)
       )
 where h.is_school_wide <> not (
         exists (select 1 from public.holiday_classes c where c.holiday_id = h.id)
      or exists (select 1 from public.holiday_departments d where d.holiday_id = h.id)
       );

/* -------------------------------------------------------------------------- */
/* 5. The two predicates that decide whether the school is open               */
/* -------------------------------------------------------------------------- */

/**
 * `holiday_type <> 'optional'` becomes `closes_school and is_school_wide`.
 *
 * For every row that existed before this migration the two are the same
 * sentence — that is what the backfill in section 2 guarantees. What changes is
 * only what a NEW row can say: a sports day no longer shuts the school by
 * virtue of being on the calendar, and a Grade 10 closure no longer shuts it
 * for Grade 3.
 */
create or replace function public.leave_day_class(
  p_school uuid,
  p_date   date
)
returns text
language sql
stable
security definer
set search_path = public
as $$
  select case
    when exists (
      select 1 from public.holidays h
       where h.school_id = p_school
         and p_date between h.start_date and h.end_date
         and h.closes_school
         and h.is_school_wide
    ) then 'holiday'
    when not coalesce(
      (select wd.is_working
         from public.working_days wd
        where wd.school_id = p_school
          and wd.weekday = extract(dow from p_date)::smallint),
      -- No pattern configured: Monday to Saturday, the same default 0015 used.
      extract(dow from p_date)::smallint <> 0
    ) then 'weekly_off'
    else 'working'
  end;
$$;

comment on function public.leave_day_class(uuid, date) is
  'working / weekly_off / holiday for one school on one date. Since 0322 a day is '
  'a holiday when a SCHOOL-WIDE closing event covers it — a class- or '
  'department-scoped event is on the calendar but does not shut the school.';

-- 0170 already redefined this in terms of leave_day_class; restated so a
-- deploy that has not reached 0170 still gets the new rule.
create or replace function public.is_working_day(p_date date)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.leave_day_class((select public.current_school_id()), p_date) = 'working';
$$;

grant execute on function public.is_working_day(date) to authenticated;

/* -------------------------------------------------------------------------- */
/* 6. RLS                                                                     */
/* -------------------------------------------------------------------------- */

/**
 * The scope rows inherit `holidays`' rule, including 0097's exception: a parent
 * or student may read their own school's calendar. Without the exception here
 * the portal could read the event and not the classes it is for, and would have
 * to choose between showing every department meeting to every family or showing
 * nothing scoped at all.
 */
insert into iam.scope_map
  (table_name, resource_path, branch_col, department_col, class_col, section_col,
   owner_col, owner_kind, note)
values
  ('holiday_classes', 'academics.timetable', null, null, 'class_id', null, null, null,
   'Who a calendar event is for. Class-keyed so a class-scoped reader sees the '
   'targeting of the events that concern them.'),
  ('holiday_departments', 'academics.timetable', null, 'department_id', null, null, null, null,
   'Who a calendar event is for, on the staff side.')
on conflict (table_name) do update
  set resource_path  = excluded.resource_path,
      class_col      = excluded.class_col,
      department_col = excluded.department_col,
      note           = excluded.note;

update iam.scope_map
   set self_select_expr = '(select public.current_role()) in (''parent'', ''student'')'
 where table_name in ('holiday_classes', 'holiday_departments');

select public.apply_tenant_rls('holiday_classes', 'timetable');
select public.apply_tenant_rls('holiday_departments', 'timetable');

notify pgrst, 'reload schema';

/* -------------------------------------------------------------------------- */
/* 7. Verification — by round trip                                            */
/* -------------------------------------------------------------------------- */

do $$
declare
  v_school   uuid;
  v_class    uuid;
  v_event    uuid;
  v_child    uuid;
  v_wide     boolean;
  v_class_of text;
  v_caught   boolean := false;
begin
  if to_regclass('public.holiday_classes') is null
     or to_regclass('public.holiday_departments') is null then
    raise exception '0322: the scope tables were not created';
  end if;

  if exists (select 1 from public.holidays where closes_school is null) then
    raise exception '0322: closes_school was left null on % rows',
      (select count(*) from public.holidays where closes_school is null);
  end if;

  -- A school with a class to point at. Without one there is nothing to
  -- round-trip, and that is not a failure.
  select c.school_id, c.id into v_school, v_class
    from public.classes c
   order by c.created_at
   limit 1;

  if v_school is null then
    raise notice '0322: no school has a class; structure checked only';
    return;
  end if;

  -- A closing event, school-wide, on a date far enough out that it cannot
  -- collide with anything a school has actually declared.
  insert into public.holidays
    (school_id, name, start_date, end_date, holiday_type, closes_school, color,
     recurrence, recurrence_until, description)
  values
    (v_school, 'zz-0322-probe', date '2099-01-04', date '2099-01-04', 'sports',
     true, '#22c55e', 'weekly', date '2099-01-18', 'zz-0322-probe')
  returning id into v_event;

  if public.leave_day_class(v_school, date '2099-01-04') <> 'holiday' then
    raise exception '0322: a school-wide closing event did not close the school';
  end if;

  -- An occurrence of the series.
  insert into public.holidays
    (school_id, name, start_date, end_date, holiday_type, closes_school, color,
     recurrence_parent_id, description)
  values
    (v_school, 'zz-0322-probe', date '2099-01-11', date '2099-01-11', 'sports',
     true, '#22c55e', v_event, 'zz-0322-probe')
  returning id into v_child;

  -- An occurrence may not itself carry a rule.
  begin
    update public.holidays set recurrence = 'weekly', recurrence_until = date '2099-02-01'
     where id = v_child;
  exception when check_violation then
    v_caught := true;
  end;
  if not v_caught then
    raise exception '0322: an occurrence was allowed to become a series';
  end if;

  -- Scoping the event to one class must take it out of the closure predicate.
  insert into public.holiday_classes (school_id, holiday_id, class_id)
  values (v_school, v_event, v_class);

  select is_school_wide into v_wide from public.holidays where id = v_event;
  if v_wide then
    raise exception '0322: the scope trigger did not clear is_school_wide';
  end if;

  v_class_of := public.leave_day_class(v_school, date '2099-01-04');
  if v_class_of = 'holiday' then
    raise exception
      '0322: a class-scoped event still shut the whole school. Attendance for '
      'every other class would be suppressed by one class''s outing.';
  end if;

  -- Removing the last scope row must hand it back to the whole school.
  delete from public.holiday_classes where holiday_id = v_event;
  select is_school_wide into v_wide from public.holidays where id = v_event;
  if not v_wide then
    raise exception '0322: the scope trigger did not restore is_school_wide';
  end if;

  -- A bad colour must be refused: the grid reads this straight into a style.
  v_caught := false;
  begin
    update public.holidays set color = 'green' where id = v_event;
  exception when check_violation then
    v_caught := true;
  end;
  if not v_caught then
    raise exception '0322: a non-hex colour was accepted';
  end if;

  -- Deleting the series must take its occurrences with it.
  delete from public.holidays where id = v_event;
  if exists (select 1 from public.holidays where id = v_child) then
    raise exception '0322: deleting a series orphaned its occurrences';
  end if;

  delete from public.holidays where description = 'zz-0322-probe';
end $$;
