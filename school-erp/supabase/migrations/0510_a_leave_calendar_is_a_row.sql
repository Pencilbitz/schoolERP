-- =============================================================================
-- 0510 — A LEAVE CALENDAR IS A ROW, NOT A RULE.
--
-- Until now this school's leave year was never recorded anywhere. It was
-- *derived*, every time it was needed, from four columns on `leave_settings`
-- (0168, widened by 0263): a start month, a start day, and an optional end.
-- `leave_year_for()` turned a date into an integer; `leave_year_bounds()`
-- turned that integer back into two dates; and the ledger keyed itself on the
-- integer. Nothing in the database ever said "the 2026-27 leave year runs from
-- here to here" — it only knew how to work it out again.
--
-- Three things follow from that, and all three are wrong:
--
--   * Changing the rule rewrites history. Move the start month from April to
--     June and `leave_year_for` re-answers for every date it has ever been
--     asked about, so every balance row already written silently belongs to a
--     different year. The Rules tab warns about this in prose, which is the
--     only defence a derived value can have.
--
--   * Every year must be exactly twelve months. A school moving from an
--     April-to-March year to a June-to-May one has a fourteen-month bridge and
--     no way to say so: with no end named, `leave_year_bounds` closes the year
--     at `+ 1 year - 1 day` and that is the end of it.
--
--   * A year can never be finished. `generate_leave_balances(p_year)` accepts
--     any year, including one settled and paid two years ago, and rewrites
--     `entitled` on it. There is no state to consult because there is no row
--     to carry one.
--
-- ---------------------------------------------------------------------------
-- Why `leave_year` stays the key
--
-- The obvious move is to key the ledger on a new `calendar_id uuid`. It is also
-- the expensive one: `leave_year` is half of `staff_leave_balances`' unique
-- constraint, and that constraint is named in the `on conflict` of all four
-- writers — the generator, `adjust_leave_balance`, 0170's approval landing and
-- 0175's encashment — plus `leave_encashments`, payroll and the staff
-- dashboard. Swapping it means rewriting each of them and backfilling the key
-- of a live ledger.
--
-- It also buys nothing. `leave_year` already means "which leave period", and a
-- period's label is the one thing about it that does not change. So the column
-- stays exactly as it is and becomes a FOREIGN KEY into the new table instead
-- of a number nobody vouches for. Every existing reader keeps working
-- unaltered; what changes is that the number now has a row behind it, with
-- real dates and a closable state.
--
-- ---------------------------------------------------------------------------
-- The fallback, and why it is not a half-measure
--
-- `leave_year_for` consults the calendar table first and falls back to 0263's
-- arithmetic when no row covers the date. Without that, the first leave request
-- dated into a year HR has not created yet would fail — which is precisely the
-- "discovered at the moment somebody needs sick leave" failure 0168 refused to
-- build. The trigger in §6 closes the loop: a ledger write into an uncreated
-- year materialises the calendar from the rule rather than breaking the key.
-- The rule survives as a DEFAULT. It is no longer the truth.
-- =============================================================================


-- -----------------------------------------------------------------------------
-- 1. leave_calendars — the period, stated
-- -----------------------------------------------------------------------------
create table if not exists public.leave_calendars (
  id         uuid primary key default gen_random_uuid(),
  school_id  uuid not null references public.schools(id) on delete cascade,

  -- What HR calls it. "2026-27" by default, but a school running a calendar
  -- year wants "2026", and the bridge year wants saying so out loud.
  name       text not null,

  /**
   * The label, and the ledger's half of the key.
   *
   * The calendar year the period OPENS in, keeping 0169's rule: under an April
   * start, 2026-02-10 belongs to leave year 2025. It is unique per school
   * because it IS the identifier every balance row already carries.
   */
  leave_year integer not null,

  starts_on  date not null,
  ends_on    date not null,

  /**
   * Finished. Set once the year's balances are settled, encashed and paid.
   *
   * §6 refuses every ledger write into a closed calendar — not just the
   * generator, which is the only writer anybody would think to guard, but the
   * approval landing and the encashment too. A backdated request approved into
   * a settled year is the same corruption as a re-run generator; it just
   * arrives by a door nobody was watching.
   */
  is_closed  boolean not null default false,
  closed_at  timestamptz,
  closed_by  uuid references public.profiles(id) on delete set null,

  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  -- Composite target, so a balance row can never borrow another school's
  -- calendar. The same reason `leave_types` carries one.
  unique (id, school_id),
  unique (school_id, leave_year),
  unique (school_id, name)
);

do $$ begin
  alter table public.leave_calendars add constraint leave_calendars_date_order
    check (ends_on > starts_on);
exception when duplicate_object then null; end $$;

-- Roughly three years, in days. Not a business rule — a typo guard. A period
-- entered as 2026-2036 would swallow every year after it and the overlap check
-- in §3 would then refuse every correct calendar that followed.
do $$ begin
  alter table public.leave_calendars add constraint leave_calendars_span
    check (ends_on - starts_on <= 1100);
exception when duplicate_object then null; end $$;

do $$ begin
  alter table public.leave_calendars add constraint leave_calendars_year_range
    check (leave_year between 2000 and 2200);
exception when duplicate_object then null; end $$;

do $$ begin
  alter table public.leave_calendars add constraint leave_calendars_name_length
    check (char_length(btrim(name)) between 2 and 60);
exception when duplicate_object then null; end $$;

create index if not exists idx_leave_calendars_span
  on public.leave_calendars (school_id, starts_on, ends_on);

create index if not exists idx_leave_calendars_open
  on public.leave_calendars (school_id) where not is_closed;

drop trigger if exists trg_leave_calendars_touch on public.leave_calendars;
create trigger trg_leave_calendars_touch before update on public.leave_calendars
  for each row execute function public.touch_updated_at();

comment on table public.leave_calendars is
  'One leave period per row: what it is called, when it opens, when it closes, '
  'and whether it is finished. Replaces the derived leave year of 0168/0263 — '
  'those settings columns are now only the default a new calendar is '
  'pre-filled from. See 0510.';


-- -----------------------------------------------------------------------------
-- 2. Closing stamps itself
--
-- So `closed_at` cannot say one thing while `is_closed` says another, and so
-- nobody has to remember to write it. Re-opening clears both, which is the
-- behaviour a correction needs: a year closed in error must come back clean.
-- -----------------------------------------------------------------------------
create or replace function public.leave_calendar_stamp_close()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.is_closed and not coalesce(old.is_closed, false) then
    new.closed_at := now();
    new.closed_by := coalesce(new.closed_by, auth.uid());
  elsif not new.is_closed then
    new.closed_at := null;
    new.closed_by := null;
  end if;
  return new;
end $$;

drop trigger if exists trg_leave_calendars_close on public.leave_calendars;
create trigger trg_leave_calendars_close
  before insert or update on public.leave_calendars
  for each row execute function public.leave_calendar_stamp_close();


-- -----------------------------------------------------------------------------
-- 3. Two calendars may not cover the same day
--
-- One period per school at a time is the whole point: if two rows covered
-- 2026-05-01 then `leave_year_for` would have two answers for it and the
-- ledger two places to put the same leave.
--
-- A trigger rather than an exclusion constraint, following 0178's precedent —
-- and because the message matters. "conflicting key value violates exclusion
-- constraint" is not something to show somebody setting up next year.
-- -----------------------------------------------------------------------------
create or replace function public.leave_calendar_no_overlap()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_clash text;
begin
  select c.name into v_clash
    from public.leave_calendars c
   where c.school_id = new.school_id
     and c.id <> new.id
     -- The same year LABEL is the same calendar, whatever id the incoming row
     -- carries. An `insert … on conflict (school_id, leave_year) do nothing`
     -- reaches this trigger with a freshly generated id, so `c.id <> new.id`
     -- alone would make the row overlap itself and raise here — before the
     -- conflict clause ever got the chance to swallow it. Two rows with one
     -- label cannot both exist; the unique constraint is what says so.
     and c.leave_year is distinct from new.leave_year
     and daterange(c.starts_on, c.ends_on, '[]')
      && daterange(new.starts_on, new.ends_on, '[]')
   limit 1;

  if v_clash is not null then
    raise exception 'Those dates overlap the % leave calendar. A day can only belong to one leave year.',
      v_clash using errcode = 'P0001';
  end if;

  return new;
end $$;

drop trigger if exists trg_leave_calendars_no_overlap on public.leave_calendars;
create trigger trg_leave_calendars_no_overlap
  before insert or update of starts_on, ends_on on public.leave_calendars
  for each row execute function public.leave_calendar_no_overlap();


-- -----------------------------------------------------------------------------
-- 4. Seed — every year the ledger already believes in
--
-- Read out of the data rather than invented: one calendar per (school, year)
-- pair that `staff_leave_balances` or `leave_encashments` already carries, plus
-- the current year for every school that has leave settings at all. The dates
-- come from the rule those rows were written under, so the calendar this
-- creates is exactly the period they were always assumed to sit in.
--
-- This runs BEFORE §7 replaces the two date functions, so it reads 0263's
-- arithmetic — the answer the existing rows were keyed by, not a new one.
--
-- Nothing is marked closed. A year whose end date has passed is finished as far
-- as the calendar can tell, but closing is a decision with consequences (§6
-- refuses every write afterwards) and a migration is not entitled to take it.
-- -----------------------------------------------------------------------------
with wanted as (
  select distinct school_id, leave_year
    from (
      select school_id, leave_year from public.staff_leave_balances
      union all
      select school_id, leave_year from public.leave_encashments
      union all
      select s.school_id, public.leave_year_for(s.school_id, current_date)
        from public.leave_settings s
    ) z
   where school_id is not null and leave_year is not null
),
bounded as (
  select
    w.school_id,
    w.leave_year,
    coalesce(b.starts_on, make_date(w.leave_year, 4, 1)) as starts_on,
    coalesce(
      b.ends_on,
      (make_date(w.leave_year, 4, 1) + interval '1 year' - interval '1 day')::date
    ) as ends_on
  from wanted w
  left join lateral public.leave_year_bounds(w.school_id, w.leave_year) b on true
)
insert into public.leave_calendars (school_id, name, leave_year, starts_on, ends_on)
select
  b.school_id,
  -- "2026-27" when the period crosses a new year, "2026" when it does not.
  case
    when extract(year from b.ends_on) > extract(year from b.starts_on)
      then b.leave_year::text || '-' || to_char(b.ends_on, 'YY')
    else b.leave_year::text
  end,
  b.leave_year,
  b.starts_on,
  b.ends_on
from bounded b
on conflict (school_id, leave_year) do nothing;


-- -----------------------------------------------------------------------------
-- 5. The ledger's year becomes a foreign key
--
-- The index first, then the constraint. Both tables are small, but 0475 settled
-- the house rule: a foreign key without an index on the referencing side is a
-- sequential scan every time the parent is touched.
-- -----------------------------------------------------------------------------
create index if not exists idx_staff_leave_balances_calendar
  on public.staff_leave_balances (school_id, leave_year);

create index if not exists idx_leave_encashments_calendar
  on public.leave_encashments (school_id, leave_year);

-- Loud rather than cryptic if §4 missed a pair: an `alter table` failing on a
-- foreign key violation names the constraint, not the row that broke it.
do $$
declare
  v_orphans integer;
begin
  select count(*) into v_orphans
    from (
      select school_id, leave_year from public.staff_leave_balances
      union all
      select school_id, leave_year from public.leave_encashments
    ) l
   where not exists (
     select 1 from public.leave_calendars c
      where c.school_id = l.school_id and c.leave_year = l.leave_year
   );

  if v_orphans > 0 then
    raise exception '0510: % ledger row(s) name a leave year the seed did not create', v_orphans;
  end if;
end $$;

do $$ begin
  alter table public.staff_leave_balances
    add constraint staff_leave_balances_calendar_fk
    foreign key (school_id, leave_year)
    references public.leave_calendars (school_id, leave_year) on delete restrict;
exception when duplicate_object then null; end $$;

do $$ begin
  alter table public.leave_encashments
    add constraint leave_encashments_calendar_fk
    foreign key (school_id, leave_year)
    references public.leave_calendars (school_id, leave_year) on delete restrict;
exception when duplicate_object then null; end $$;


-- -----------------------------------------------------------------------------
-- 6. A closed calendar's ledger is immutable — and an unknown year is created
--
-- One trigger on each ledger table rather than a guard inside each writer.
-- There are four writers of `staff_leave_balances` and 0169 went to some
-- trouble to keep them from colliding; adding the same check to each of them
-- four times is four chances to add it differently, and 0175's encashment path
-- would have been the one everybody forgot.
--
-- It does two jobs because they are the same question asked of one row:
--
--   the calendar exists and is open   → let the write through
--   the calendar exists and is closed → refuse, by name
--   no calendar at all                → create it from the rule, then allow
--
-- The third case is what keeps §7's fallback honest. `leave_year_for` will
-- happily answer for a year nobody has created — it must, or the first request
-- dated into next April fails — and the foreign key in §5 would then reject the
-- approval landing. Materialising the calendar here means the derived answer
-- and the stated one converge the moment anything depends on it.
-- -----------------------------------------------------------------------------
create or replace function public.leave_ledger_calendar_guard()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_closed boolean;
  v_starts date;
  v_ends   date;
begin
  select c.is_closed into v_closed
    from public.leave_calendars c
   where c.school_id = new.school_id
     and c.leave_year = new.leave_year;

  if found then
    if v_closed then
      raise exception
        'The % leave year is closed. Re-open that calendar before changing any balance in it.',
        new.leave_year using errcode = 'P0001';
    end if;
    return new;
  end if;

  select b.starts_on, b.ends_on into v_starts, v_ends
    from public.leave_year_bounds(new.school_id, new.leave_year) b;

  if v_starts is null then
    v_starts := make_date(new.leave_year, 4, 1);
    v_ends   := (v_starts + interval '1 year' - interval '1 day')::date;
  end if;

  insert into public.leave_calendars (school_id, name, leave_year, starts_on, ends_on)
  values (
    new.school_id,
    case
      when extract(year from v_ends) > extract(year from v_starts)
        then new.leave_year::text || '-' || to_char(v_ends, 'YY')
      else new.leave_year::text
    end,
    new.leave_year, v_starts, v_ends
  )
  on conflict (school_id, leave_year) do nothing;

  return new;
end $$;

comment on function public.leave_ledger_calendar_guard() is
  'Refuses a balance or encashment write into a closed leave calendar, and '
  'materialises the calendar from the school''s rule when the year has none '
  'yet. See 0510 §6.';

drop trigger if exists trg_staff_leave_balances_calendar on public.staff_leave_balances;
create trigger trg_staff_leave_balances_calendar
  before insert or update on public.staff_leave_balances
  for each row execute function public.leave_ledger_calendar_guard();

drop trigger if exists trg_leave_encashments_calendar on public.leave_encashments;
create trigger trg_leave_encashments_calendar
  before insert or update on public.leave_encashments
  for each row execute function public.leave_ledger_calendar_guard();


-- -----------------------------------------------------------------------------
-- 7. The two date functions read the calendar first
--
-- Same signatures, same grants, same meaning — a different source. Every caller
-- (the generator, the submitter, the approval landing, encashment, payroll and
-- four screens) is untouched by this and gets the stated period instead of the
-- computed one.
--
-- The fallback to 0263's arithmetic is not a transition measure to be removed
-- later. A school will always be able to apply for leave in a year HR has not
-- set up yet, and the answer it gets then should be the school's own rule
-- rather than an error. §6 turns that answer into a row the first time a
-- balance depends on it.
-- -----------------------------------------------------------------------------
create or replace function public.leave_year_for(
  p_school uuid,
  p_date   date default current_date
)
returns integer
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_year integer;
begin
  perform public.assert_tenant(p_school);

  select c.leave_year into v_year
    from public.leave_calendars c
   where c.school_id = p_school
     and p_date between c.starts_on and c.ends_on
   limit 1;

  if v_year is not null then
    return v_year;
  end if;

  return (
    select case
        when p_date >= public.clamped_date(
                         extract(year from p_date)::integer,
                         coalesce(s.leave_year_start_month, 4),
                         coalesce(s.leave_year_start_day, 1))
          then extract(year from p_date)::integer
        else extract(year from p_date)::integer - 1
      end
      from public.leave_settings s
     where s.school_id = p_school
  );
end $$;

comment on function public.leave_year_for(uuid, date) is
  'The leave year a date falls in: the calendar whose range covers it, or — '
  'when no calendar has been created for it yet — the school''s configured '
  'start rule. A leave year is labelled by the calendar year it OPENS in. '
  'See 0510.';

grant execute on function public.leave_year_for(uuid, date) to authenticated;


create or replace function public.leave_year_bounds(
  p_school uuid,
  p_year   integer
)
returns table (starts_on date, ends_on date)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  perform public.assert_tenant(p_school);

  return query
    select c.starts_on, c.ends_on
      from public.leave_calendars c
     where c.school_id = p_school
       and c.leave_year = p_year;

  -- `return query` sets FOUND, so this asks "did the calendar answer" without
  -- running the lookup twice.
  if found then
    return;
  end if;

  return query
    with opened as (
      select
        public.clamped_date(p_year,
          coalesce(s.leave_year_start_month, 4),
          coalesce(s.leave_year_start_day, 1)) as starts_on,
        s.leave_year_end_month as end_month,
        s.leave_year_end_day   as end_day
      from public.leave_settings s
      where s.school_id = p_school
    )
    select
      o.starts_on,
      case
        when o.end_month is null
          then (o.starts_on + interval '1 year' - interval '1 day')::date
        when public.clamped_date(p_year, o.end_month, coalesce(o.end_day, 1)) > o.starts_on
          then public.clamped_date(p_year, o.end_month, coalesce(o.end_day, 1))
        else public.clamped_date(p_year + 1, o.end_month, coalesce(o.end_day, 1))
      end
    from opened o;
end $$;

comment on function public.leave_year_bounds(uuid, integer) is
  'The first and last day of a leave year: the calendar row if one exists, '
  'otherwise the school''s start rule. See 0510.';

grant execute on function public.leave_year_bounds(uuid, integer) to authenticated;


-- -----------------------------------------------------------------------------
-- 8. current_leave_calendar — the row the screens open on
--
-- The header, the balances page and the assign dialog all want the same thing:
-- which calendar are we in, what is it called, and is it still open. Asked once
-- here so none of them re-derives it from a year label.
-- -----------------------------------------------------------------------------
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

  select * into v_row
    from public.leave_calendars c
   where c.school_id = p_school
     and current_date between c.starts_on and c.ends_on
   limit 1;

  -- Today falls outside every calendar — the year has lapsed and the next one
  -- has not been created. The most recent open calendar is the useful answer;
  -- the screens show it and say it has ended.
  if v_row.id is null then
    select * into v_row
      from public.leave_calendars c
     where c.school_id = p_school
       and not c.is_closed
     order by c.starts_on desc
     limit 1;
  end if;

  return v_row;
end $$;

grant execute on function public.current_leave_calendar(uuid) to authenticated;


-- -----------------------------------------------------------------------------
-- 9. Tenancy
--
-- The generated set under `leave_management`, like every other leave master in
-- 0168 — plus one hand-written read policy, because a calendar is not
-- administrative information. A teacher's apply form names the year it is
-- booking against, and it must not need the HR page grant to do so. Named
-- differently from the generated policies so `apply_tenant_rls` cannot revert
-- it the next time it sweeps this table, which is how the self-read fix was
-- lost once already.
-- -----------------------------------------------------------------------------
select public.apply_tenant_rls('leave_calendars', 'leave_management');

drop policy if exists leave_calendars_member_read on public.leave_calendars;
create policy leave_calendars_member_read on public.leave_calendars
  for select to authenticated
  using (school_id = (select public.current_school_id()));


-- -----------------------------------------------------------------------------
-- 10. Self-check
--
-- Three claims, proved against a probe calendar placed far enough out that it
-- cannot overlap a real one: the stated period wins over the rule, a second
-- calendar cannot claim the same day, and a closed year refuses the ledger.
-- Everything it writes, it removes.
-- -----------------------------------------------------------------------------
do $$
declare
  v_school   uuid;
  v_cal      uuid;
  v_staff    uuid;
  v_type     uuid;
  v_year     integer;
  v_overlaps boolean := false;
  v_refused  boolean := false;
begin
  select s.school_id into v_school from public.leave_settings s limit 1;

  if v_school is null then
    raise notice '0510: no school has leave settings — calendar installed, self-check skipped';
    return;
  end if;

  insert into public.leave_calendars (school_id, name, leave_year, starts_on, ends_on)
  values (v_school, 'zz-0510 probe', 2199, make_date(2199, 4, 1), make_date(2200, 3, 31))
  returning id into v_cal;

  -- 1. A date inside the calendar answers with the calendar's year, whatever
  --    the school's start-month rule would have said.
  v_year := public.leave_year_for(v_school, make_date(2199, 6, 15));
  if v_year is distinct from 2199 then
    delete from public.leave_calendars where id = v_cal;
    raise exception '0510 FAILED: leave_year_for said % for a date inside the 2199 calendar', v_year;
  end if;

  -- 2. A second calendar over the same days is refused.
  begin
    insert into public.leave_calendars (school_id, name, leave_year, starts_on, ends_on)
    values (v_school, 'zz-0510 clash', 2198, make_date(2199, 1, 1), make_date(2199, 12, 31));
    v_overlaps := true;
  exception when others then
    null;
  end;

  if v_overlaps then
    delete from public.leave_calendars
     where school_id = v_school and name in ('zz-0510 probe', 'zz-0510 clash');
    raise exception '0510 FAILED: two leave calendars covered the same day';
  end if;

  -- 3. A closed calendar refuses a ledger write.
  select st.id into v_staff from public.staff st where st.school_id = v_school limit 1;
  select lt.id into v_type  from public.leave_types lt where lt.school_id = v_school limit 1;

  if v_staff is null or v_type is null then
    delete from public.leave_calendars where id = v_cal;
    raise notice '0510: no staff or leave type in the probe school — closure check skipped';
    return;
  end if;

  insert into public.staff_leave_balances (school_id, staff_id, leave_type_id, leave_year, entitled)
  values (v_school, v_staff, v_type, 2199, 1);

  update public.leave_calendars set is_closed = true where id = v_cal;

  begin
    update public.staff_leave_balances
       set adjusted = 1
     where school_id = v_school and staff_id = v_staff
       and leave_type_id = v_type and leave_year = 2199;
  exception when others then
    v_refused := true;
  end;

  update public.leave_calendars set is_closed = false where id = v_cal;
  delete from public.staff_leave_balances
   where school_id = v_school and leave_year = 2199 and staff_id = v_staff;
  delete from public.leave_calendars where id = v_cal;

  if not v_refused then
    raise exception '0510 FAILED: a closed leave calendar still accepted a balance write';
  end if;

  raise notice '0510: the calendar states the year, owns its days, and shuts when closed';
end $$;

notify pgrst, 'reload schema';
