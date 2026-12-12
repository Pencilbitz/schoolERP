-- =============================================================================
-- 0518 — A PLAN LIVES INSIDE THE LEAVE YEAR.
--
-- 0514 made a grant "this type · this many days · to these people". The
-- reference screens show the missing half: a grant is a named PLAN with its own
-- start and end — "Teaching CL, 12 a year, Apr 2026 to Mar 2027" — and those
-- dates sit INSIDE the school's leave calendar rather than floating free.
--
-- That containment is the whole point and is enforced here rather than left to
-- the form. A plan running past the end of its leave year would credit days
-- into a period the ledger files under a different year, and the balance and
-- the plan would then disagree about what was granted. `leave_calendars` is the
-- outer bound; a plan may be any window within it, including the whole thing.
--
-- ---------------------------------------------------------------------------
-- Why `calendar_id` stops being optional
--
-- 0514 allowed a null calendar to mean "every leave year", which was the right
-- shape while a grant was a bare number. A plan has dates, and dates without a
-- year to sit in cannot be checked against anything — "01 June to 31 December"
-- is not a period until you say which June. Every standing grant is therefore
-- attached to the leave year it was actually operating in, spanning the whole
-- of it, which is what it meant.
--
-- ---------------------------------------------------------------------------
-- Carry forward moves to the leave type
--
-- The reference puts "Carry Forward — for leaves less than or equal to N days"
-- in the type's own settings, beside accumulation and encashment, and it is
-- right: how much of a type rolls over is a property of the leave, not of who
-- was given it. 0514 put it on the grant. It comes off again here, taking the
-- largest value any grant of that type carried so no school loses a setting.
-- =============================================================================


-- -----------------------------------------------------------------------------
-- 1. Carry forward is the type's business
-- -----------------------------------------------------------------------------
alter table public.leave_types
  add column if not exists carry_forward_max numeric(5,1) not null default 0;

comment on column public.leave_types.carry_forward_max is
  'How many unused days of this type roll into the next leave year. 0 means '
  'none. Moved off the grant in 0518 — it is a property of the leave, not of '
  'who was given it.';

update public.leave_types t
   set carry_forward_max = g.most
  from (
    select leave_type_id, max(carry_forward_max) as most
      from public.leave_grants
     group by leave_type_id
  ) g
 where g.leave_type_id = t.id
   and g.most > t.carry_forward_max;


-- -----------------------------------------------------------------------------
-- 2. A grant becomes a named plan with a window
-- -----------------------------------------------------------------------------
alter table public.leave_grants
  add column if not exists name           text,
  add column if not exists effective_from date,
  add column if not exists effective_to   date;

comment on column public.leave_grants.name is
  'What the school calls this plan — "Teaching CL", "Probation". Free text, '
  'shown wherever the plan is listed.';


-- -----------------------------------------------------------------------------
-- 3. Give every existing grant the year it was already operating in
--
-- A standing grant (null calendar) meant "every year", which in practice meant
-- the year the school is in. It is attached to that one, spanning the whole of
-- it — the same statement, now with somewhere to stand.
-- -----------------------------------------------------------------------------
/*
 * First, drop the standing rows that a year-specific row already answers.
 *
 * Under 0513/0514 a target could carry both "12 days, every year" and "0 days,
 * in 2026-27" — the second being the deliberate override of the first. Once
 * every grant belongs to a year, moving the standing row into 2026-27 would
 * collide with the override, and the override is the one that was meant: it is
 * the narrower statement, and it is the number that has been in force. The
 * standing row is discarded rather than allowed to overwrite it.
 */
delete from public.leave_grants g
 where g.calendar_id is null
   and exists (
     select 1
       from public.leave_grants o
       join public.leave_calendars c on c.id = o.calendar_id
      where o.school_id = g.school_id
        and o.leave_type_id = g.leave_type_id
        and o.scope = g.scope
        and o.department_id is not distinct from g.department_id
        and o.staff_id is not distinct from g.staff_id
        and current_date between c.starts_on and c.ends_on
   );

update public.leave_grants g
   set calendar_id = c.id
  from public.leave_calendars c
 where g.calendar_id is null
   and c.school_id = g.school_id
   and current_date between c.starts_on and c.ends_on;

-- A school whose current date falls outside every calendar it has: use the
-- latest open one rather than stranding the grant.
update public.leave_grants g
   set calendar_id = c.id
  from (
    select distinct on (school_id) school_id, id
      from public.leave_calendars
     where not is_closed
     order by school_id, starts_on desc
  ) c
 where g.calendar_id is null and c.school_id = g.school_id;

do $$
declare
  v_orphans integer;
begin
  select count(*) into v_orphans from public.leave_grants where calendar_id is null;
  if v_orphans > 0 then
    raise exception
      '0518: % grant(s) belong to a school with no leave calendar — create one before this runs',
      v_orphans;
  end if;
end $$;

-- The plan's window defaults to the whole of its leave year, which is what a
-- grant with no dates has always meant.
update public.leave_grants g
   set effective_from = coalesce(g.effective_from, c.starts_on),
       effective_to   = coalesce(g.effective_to, c.ends_on),
       name           = coalesce(g.name, t.name)
  from public.leave_calendars c, public.leave_types t
 where c.id = g.calendar_id
   and t.id = g.leave_type_id
   and (g.effective_from is null or g.effective_to is null or g.name is null);

alter table public.leave_grants
  alter column calendar_id    set not null,
  alter column effective_from set not null,
  alter column effective_to   set not null;

do $$ begin
  alter table public.leave_grants add constraint leave_grants_window_order
    check (effective_to >= effective_from);
exception when duplicate_object then null; end $$;

do $$ begin
  alter table public.leave_grants add constraint leave_grants_name_length
    check (char_length(btrim(name)) between 1 and 60);
exception when duplicate_object then null; end $$;


-- -----------------------------------------------------------------------------
-- 4. The window must lie inside the leave year
--
-- A trigger, because a CHECK constraint cannot read another table. Refused with
-- the dates spelled out, since "violates constraint" tells somebody setting up
-- next year's plans nothing they can act on.
-- -----------------------------------------------------------------------------
create or replace function public.leave_grant_within_calendar()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_starts date;
  v_ends   date;
  v_name   text;
begin
  select c.starts_on, c.ends_on, c.name
    into v_starts, v_ends, v_name
    from public.leave_calendars c
   where c.id = new.calendar_id;

  if v_starts is null then
    raise exception 'That leave year no longer exists' using errcode = 'P0002';
  end if;

  if new.effective_from < v_starts or new.effective_to > v_ends then
    raise exception
      'A plan has to run inside its leave year. % runs % to %, and this plan runs % to %.',
      v_name, to_char(v_starts, 'DD Mon YYYY'), to_char(v_ends, 'DD Mon YYYY'),
      to_char(new.effective_from, 'DD Mon YYYY'), to_char(new.effective_to, 'DD Mon YYYY')
      using errcode = 'P0001';
  end if;

  return new;
end $$;

drop trigger if exists trg_leave_grants_within_calendar on public.leave_grants;
create trigger trg_leave_grants_within_calendar
  before insert or update of calendar_id, effective_from, effective_to
  on public.leave_grants
  for each row execute function public.leave_grant_within_calendar();


-- -----------------------------------------------------------------------------
-- 5. The uniqueness rule loses its nullable calendar
--
-- One plan per target per type per leave year. `calendar_id` is not null now,
-- so the coalesce it used to need is gone — and two of the three remaining
-- discriminators still are, so this stays an expression index and still cannot
-- be named in a PostgREST `on conflict`.
-- -----------------------------------------------------------------------------
drop index if exists public.leave_grants_target_uq;

create unique index if not exists leave_grants_target_uq
  on public.leave_grants (
    leave_type_id,
    calendar_id,
    scope,
    coalesce(department_id, '00000000-0000-0000-0000-000000000000'::uuid),
    coalesce(staff_id,      '00000000-0000-0000-0000-000000000000'::uuid)
  );


-- -----------------------------------------------------------------------------
-- 6. "Current" is a decision, not a date comparison
--
-- 0510 worked out which calendar was current by asking which one contains
-- today. The reference screen has an explicit CURRENT toggle beside the name
-- and the dates, and that is the better answer for a reason the derived version
-- cannot cover: a school sets next year up in March, and for those weeks the
-- new calendar exists, is correct, and is not yet the one in force. A date
-- comparison cannot tell "not started" from "in force", and the moment two
-- calendars touch — the reference's own example runs 01-Apr-2024 to
-- 30-Apr-2025, which overlaps the April after it — the comparison has to pick
-- one and the school has no say.
--
-- The derivation stays as the FALLBACK, so a school that never touches the
-- toggle keeps exactly today's behaviour.
-- -----------------------------------------------------------------------------
alter table public.leave_calendars
  add column if not exists is_current boolean not null default false;

comment on column public.leave_calendars.is_current is
  'The leave year in force. At most one per school. Falls back to whichever '
  'calendar contains today when nothing is flagged. See 0518.';

-- One per school, enforced by the index rather than the app: two "current"
-- calendars means every reader picks a different one on a different day.
create unique index if not exists leave_calendars_one_current
  on public.leave_calendars (school_id) where is_current;

-- Whatever was current by the old rule stays current under the new one.
update public.leave_calendars c
   set is_current = true
 where current_date between c.starts_on and c.ends_on
   and not exists (
     select 1 from public.leave_calendars o
      where o.school_id = c.school_id and o.is_current
   );

create or replace function public.current_leave_calendar(p_school uuid)
returns public.leave_calendars
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_row public.leave_calendars;
begin
  perform public.assert_tenant(p_school);

  -- What the school said.
  select * into v_row
    from public.leave_calendars c
   where c.school_id = p_school and c.is_current
   limit 1;
  if v_row.id is not null then return v_row; end if;

  -- Nothing flagged: 0510's rule, unchanged.
  select * into v_row
    from public.leave_calendars c
   where c.school_id = p_school
     and current_date between c.starts_on and c.ends_on
   limit 1;
  if v_row.id is not null then return v_row; end if;

  -- Today falls outside every calendar and none is flagged: the most recent
  -- open one is the useful answer, and the screen says it has ended.
  select * into v_row
    from public.leave_calendars c
   where c.school_id = p_school and not c.is_closed
   order by c.starts_on desc
   limit 1;

  return v_row;
end $$;

grant execute on function public.current_leave_calendar(uuid) to authenticated;


-- -----------------------------------------------------------------------------
-- 7. effective_leave_grant honours the plan's window
--
-- A plan that has not started, or has ended, does not grant anything on that
-- date — which is the entire reason the dates exist. Everything else about the
-- resolution is 0514's and unchanged: narrowest scope first, and within a
-- scope, the later-starting plan.
-- -----------------------------------------------------------------------------
create or replace function public.effective_leave_grant(
  p_school uuid,
  p_staff  uuid,
  p_type   uuid,
  p_date   date default current_date
)
returns public.leave_grants
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_row  public.leave_grants;
  v_dept uuid;
begin
  perform public.assert_tenant(p_school);

  select s.department_id into v_dept
    from public.staff s
   where s.id = p_staff and s.school_id = p_school;

  select * into v_row
    from public.leave_grants g
   where g.school_id = p_school
     and g.leave_type_id = p_type
     and g.is_active
     and p_date between g.effective_from and g.effective_to
     and (
       g.scope = 'school'
       or (g.scope = 'department' and g.department_id = v_dept)
       or (g.scope = 'staff' and g.staff_id = p_staff)
     )
   order by
     case g.scope when 'staff' then 3 when 'department' then 2 else 1 end desc,
     -- Two plans of the same scope covering one date: the one that starts later
     -- is the more recent statement about this person.
     g.effective_from desc
   limit 1;

  return v_row;
end $$;

grant execute on function public.effective_leave_grant(uuid, uuid, uuid, date)
  to authenticated;


-- -----------------------------------------------------------------------------
-- 8. Self-check
-- -----------------------------------------------------------------------------
do $$
declare
  v_school uuid; v_staff uuid; v_type uuid; v_cal uuid;
  v_starts date; v_ends date;
  v_plan uuid;
  v_inside numeric; v_outside numeric;
  v_refused boolean := false;
begin
  -- A school that has BOTH, or the check silently skips: picking any active
  -- employee first lands on a tenant with no calendar and proves nothing.
  select st.school_id, st.id, c.id, c.starts_on, c.ends_on
    into v_school, v_staff, v_cal, v_starts, v_ends
    from public.staff st
    join public.leave_calendars c on c.school_id = st.school_id
   where st.status = 'active'
   order by c.starts_on desc
   limit 1;

  if v_school is null or v_cal is null then
    raise notice '0518: no staff or no leave calendar — plans installed, self-check skipped';
    return;
  end if;

  insert into public.leave_types (school_id, code, name, is_active, sort_order)
  values (v_school, 'ZZ0518', 'zz-0518 probe type', true, 9999)
  returning id into v_type;

  -- A plan covering only the first half of the year.
  insert into public.leave_grants
    (school_id, leave_type_id, calendar_id, scope, name, annual_days,
     effective_from, effective_to)
  values (v_school, v_type, v_cal, 'school', 'zz-0518 plan', 77,
          v_starts, v_starts + 30)
  returning id into v_plan;

  select annual_days into v_inside
    from public.effective_leave_grant(v_school, v_staff, v_type, v_starts + 5);
  select annual_days into v_outside
    from public.effective_leave_grant(v_school, v_staff, v_type, v_starts + 60);

  -- A plan may not run past the end of its leave year.
  begin
    update public.leave_grants set effective_to = v_ends + 1 where id = v_plan;
  exception when others then
    v_refused := true;
  end;

  delete from public.leave_grants where id = v_plan;
  delete from public.leave_types where id = v_type;

  if v_inside is distinct from 77 then
    raise exception '0518 FAILED: a plan did not apply inside its own window — got %', v_inside;
  end if;
  if v_outside is not null then
    raise exception '0518 FAILED: a plan granted % days outside its window', v_outside;
  end if;
  if not v_refused then
    raise exception '0518 FAILED: a plan was allowed to run past the end of its leave year';
  end if;

  raise notice '0518: a plan applies inside its window, nowhere else, and cannot leave its year';
end $$;

notify pgrst, 'reload schema';
