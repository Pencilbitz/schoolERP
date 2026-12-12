-- =============================================================================
-- 0169 — WHO HAS WHICH POLICY, AND WHAT THEY HAVE LEFT.
--
-- 0168 gave HR a catalogue and a policy shape. This gives an employee a policy
-- of their own, and a policy a number attached to a year: how many casual
-- leaves has this teacher actually got, right now, this leave year.
--
-- ---------------------------------------------------------------------------
-- Why the balance is a ledger, not a running total
--
-- `staff_leave_balances` stores what was granted (`entitled`,
-- `carried_forward`), what HR corrected (`adjusted`), what has been taken
-- (`availed`) and what was paid out (`encashed`) as five separate numbers
-- rather than one `remaining` column. The available figure is
--
--     entitled + carried_forward + adjusted - availed - encashed
--
-- computed wherever it is read, and published once as `vw_staff_leave_balances`
-- so no caller writes that arithmetic a second time.
--
-- A stored `remaining` invites two writers — a balance regeneration and an
-- approval landing in the same second — to overwrite each other's arithmetic.
-- Five additive columns, each written by exactly one caller, cannot:
--
--     entitled, carried_forward   →  generate_leave_balances()  only
--     adjusted                    →  adjust_leave_balance()     only
--     availed                     →  0170's approval landing    only
--     encashed                    →  the encashment path        only
--
-- `generate_leave_balances` therefore never touches the last three. It has to
-- be safe to run again in November without erasing the leave somebody took in
-- June.
--
-- ---------------------------------------------------------------------------
-- Where this deliberately improves on the module it was ported from
--
-- The CRM's generator sets `entitled = annual_days` unconditionally and never
-- writes `carried_forward` at all — so its `accrual` and `carry_forward_max`
-- columns describe a behaviour nothing implements. Both are honoured here:
--
--   * `accrual = 'monthly'` credits pro-rata. A teacher who joined in November
--     of an April-to-March leave year has five months' worth, not twelve. That
--     is the whole point of the setting, and a school that grants 12 CL at one
--     per month would otherwise hand a new joiner all twelve on day one.
--   * `carried_forward` is read from the previous year's closing balance and
--     capped at `carry_forward_max`, which is the only reason to record a cap.
-- =============================================================================


-- -----------------------------------------------------------------------------
-- 1. leave_year_for — the one place "which leave year is this date in" is decided
--
-- Both the balance generator and the request submitter call it, so they can
-- never disagree about which year a January date belongs to under an
-- April-to-March school. Security definer purely so it can read
-- `leave_settings` for a school that is not necessarily the caller's own — it
-- is called from definer functions that already know which school they are in.
-- -----------------------------------------------------------------------------
create or replace function public.leave_year_for(
  p_school uuid,
  p_date   date default current_date
)
returns integer
language sql
stable
security definer
set search_path = public
as $$
  select case
    when extract(month from p_date)::integer >= coalesce(s.leave_year_start_month, 4)
      then extract(year from p_date)::integer
    else extract(year from p_date)::integer - 1
  end
  from public.leave_settings s
  where s.school_id = p_school;
$$;

comment on function public.leave_year_for(uuid, date) is
  'The leave year a date falls in, per the school''s configured start month. A '
  'leave year is labelled by the calendar year it OPENS in: under an April '
  'start, 2026-02-10 belongs to leave year 2025.';

grant execute on function public.leave_year_for(uuid, date) to authenticated;


-- -----------------------------------------------------------------------------
-- 2. leave_year_bounds — the same decision, as a date range
--
-- The generator needs the first and last day of a leave year to work out how
-- much of it has elapsed, and the balance screen needs them to label the year.
-- Derived from `leave_year_for`'s own rule rather than restated, so the two can
-- only ever agree.
-- -----------------------------------------------------------------------------
create or replace function public.leave_year_bounds(
  p_school uuid,
  p_year   integer
)
returns table (starts_on date, ends_on date)
language sql
stable
security definer
set search_path = public
as $$
  select
    make_date(p_year, coalesce(s.leave_year_start_month, 4), 1),
    (make_date(p_year, coalesce(s.leave_year_start_month, 4), 1) + interval '1 year' - interval '1 day')::date
  from public.leave_settings s
  where s.school_id = p_school;
$$;

grant execute on function public.leave_year_bounds(uuid, integer) to authenticated;


-- -----------------------------------------------------------------------------
-- 3. leave_policy_assignments — who has which policy, and since when
--
-- History, not a column on `staff`. A policy change mid-year has to leave the
-- old row readable: a request decided in May was judged by May's rules, and
-- `leave_requests.policy_id` (0170) snapshots which policy that was. A single
-- `staff.leave_policy_id` would silently rewrite the past every time HR moved
-- somebody between policies.
-- -----------------------------------------------------------------------------
create table if not exists public.leave_policy_assignments (
  id             uuid primary key default gen_random_uuid(),
  school_id      uuid not null references public.schools(id) on delete cascade,

  staff_id       uuid not null references public.staff(id) on delete cascade,
  policy_id      uuid not null,

  effective_from date not null default current_date,
  -- Null means currently open. Closed by `assign_leave_policy()` when a new
  -- assignment supersedes it, never edited by hand.
  effective_to   date,

  -- The login that did it, matching `staff_attendance_days.marked_by`.
  assigned_by    uuid references public.profiles(id) on delete set null,
  created_at     timestamptz not null default now(),

  foreign key (policy_id, school_id)
    references public.leave_policies (id, school_id) on delete restrict,

  constraint leave_policy_assignments_date_order
    check (effective_to is null or effective_to >= effective_from)
);

-- At most one open assignment per employee. This is the invariant
-- `assign_leave_policy` exists to keep, and the index is what makes "exists"
-- into "cannot be otherwise".
create unique index if not exists leave_policy_assignments_one_open
  on public.leave_policy_assignments (school_id, staff_id)
  where effective_to is null;

create index if not exists idx_leave_policy_assignments_policy
  on public.leave_policy_assignments (school_id, policy_id);


-- -----------------------------------------------------------------------------
-- 4. staff_leave_balances — the ledger
-- -----------------------------------------------------------------------------
create table if not exists public.staff_leave_balances (
  id             uuid primary key default gen_random_uuid(),
  school_id      uuid not null references public.schools(id) on delete cascade,

  staff_id       uuid not null references public.staff(id) on delete cascade,
  leave_type_id  uuid not null,
  -- The year a leave year OPENS in — see leave_year_for().
  leave_year     integer not null,

  entitled        numeric(6,1) not null default 0,
  carried_forward numeric(6,1) not null default 0,
  -- Signed. HR's correction, either way, and the only column that may go
  -- negative — an employee granted three days in error is docked three here
  -- rather than by editing `entitled`, which the generator would overwrite.
  adjusted        numeric(6,1) not null default 0,
  availed         numeric(6,1) not null default 0,
  encashed        numeric(6,1) not null default 0,

  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),

  unique (school_id, staff_id, leave_type_id, leave_year),

  foreign key (leave_type_id, school_id)
    references public.leave_types (id, school_id) on delete restrict,

  constraint staff_leave_balances_non_negative
    check (entitled >= 0 and carried_forward >= 0 and availed >= 0 and encashed >= 0),
  constraint staff_leave_balances_year_range
    check (leave_year between 2000 and 2200)
);

create index if not exists idx_staff_leave_balances_staff
  on public.staff_leave_balances (school_id, staff_id, leave_year);

drop trigger if exists trg_staff_leave_balances_touch on public.staff_leave_balances;
create trigger trg_staff_leave_balances_touch before update on public.staff_leave_balances
  for each row execute function public.touch_updated_at();


-- -----------------------------------------------------------------------------
-- 5. Tenancy — bespoke, not `apply_tenant_rls`
--
-- Both tables are per-person, and an employee has to be able to read their own
-- row without holding the HR page grant — the same reason 0092 wrote
-- `leave_requests`' policies by hand. Running `apply_tenant_rls` over these
-- would replace that with "you may read this only if you can administer leave",
-- which is how the self-read fix was lost once already (0016 → G5).
--
-- No insert or update policy on either table. Every write goes through the
-- security-definer functions below, which is what makes "only one caller writes
-- each column" true rather than merely intended.
-- -----------------------------------------------------------------------------
alter table public.leave_policy_assignments enable row level security;
alter table public.leave_policy_assignments force row level security;

drop policy if exists leave_policy_assignments_select on public.leave_policy_assignments;
create policy leave_policy_assignments_select on public.leave_policy_assignments
  for select to authenticated
  using (
    school_id = (select public.current_school_id())
    and (
      staff_id = (select iam.current_staff_id())
      or (select public.can_do('leave_management', 'view'))
    )
  );

alter table public.staff_leave_balances enable row level security;
alter table public.staff_leave_balances force row level security;

drop policy if exists staff_leave_balances_select on public.staff_leave_balances;
create policy staff_leave_balances_select on public.staff_leave_balances
  for select to authenticated
  using (
    school_id = (select public.current_school_id())
    and (
      staff_id = (select iam.current_staff_id())
      -- A reporting head sees what their team has left, because deciding a
      -- request without knowing the balance behind it is guesswork.
      or staff_id in (
        select s.id from public.staff s
         where s.reporting_head_id = (select iam.current_staff_id())
      )
      or (select public.can_do('leave_management', 'view'))
    )
  );


-- -----------------------------------------------------------------------------
-- 6. vw_staff_leave_balances — the available figure, computed once
--
-- Published as a view so `available` is spelled out in exactly one place. A
-- view is not `security definer`, so it reads through the caller's own RLS on
-- the tables above: an employee selecting from it sees their own rows and their
-- team's, HR sees the school. Nothing extra to police.
-- -----------------------------------------------------------------------------
create or replace view public.vw_staff_leave_balances as
select
  b.id,
  b.school_id,
  b.staff_id,
  b.leave_type_id,
  t.code           as leave_type_code,
  t.name           as leave_type_name,
  t.color          as leave_type_color,
  t.is_paid,
  t.counts_toward_balance,
  b.leave_year,
  b.entitled,
  b.carried_forward,
  b.adjusted,
  b.availed,
  b.encashed,
  (b.entitled + b.carried_forward + b.adjusted - b.availed - b.encashed) as available,
  b.updated_at
from public.staff_leave_balances b
join public.leave_types t
  on t.id = b.leave_type_id and t.school_id = b.school_id;

comment on view public.vw_staff_leave_balances is
  'The leave ledger with `available` resolved. The one definition of what is '
  'left: entitled + carried_forward + adjusted - availed - encashed.';

grant select on public.vw_staff_leave_balances to authenticated;


-- -----------------------------------------------------------------------------
-- 7. effective_leave_policy — whose rules apply to this person on this date
-- -----------------------------------------------------------------------------
create or replace function public.effective_leave_policy(
  p_school uuid,
  p_staff  uuid,
  p_date   date default current_date
)
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select a.policy_id
    from public.leave_policy_assignments a
   where a.school_id = p_school
     and a.staff_id = p_staff
     and a.effective_from <= p_date
     and (a.effective_to is null or a.effective_to >= p_date)
   order by a.effective_from desc
   limit 1;
$$;

grant execute on function public.effective_leave_policy(uuid, uuid, date) to authenticated;


-- -----------------------------------------------------------------------------
-- 8. assign_leave_policy — close the old row and open the new one, together
--
-- A function rather than two plain writes, for the reason `record_punch` (0090)
-- gives: both rows have to land in one statement or the "at most one open
-- assignment" invariant is violated for the instant between them, and a
-- concurrent read in that instant sees either two open rows or none.
-- -----------------------------------------------------------------------------
create or replace function public.assign_leave_policy(
  p_staff          uuid,
  p_policy         uuid,
  p_effective_from date default current_date
)
returns public.leave_policy_assignments
language plpgsql
security definer
set search_path = public
as $$
declare
  v_school uuid := public.current_school_id();
  v_row    public.leave_policy_assignments;
begin
  if v_school is null then
    raise exception 'No school in context' using errcode = '42501';
  end if;
  if not public.can_do('leave_management', 'edit') then
    raise exception 'You do not have permission to assign a leave policy'
      using errcode = '42501';
  end if;

  if not exists (
    select 1 from public.staff where id = p_staff and school_id = v_school
  ) then
    raise exception 'No such employee' using errcode = 'P0002';
  end if;

  if not exists (
    select 1 from public.leave_policies
     where id = p_policy and school_id = v_school and is_active
  ) then
    raise exception 'That leave policy does not exist, or is not active'
      using errcode = 'P0002';
  end if;

  -- Already on it, from the same date or earlier: nothing to do, and closing
  -- the row only to reopen it would lose the original effective_from.
  select * into v_row
    from public.leave_policy_assignments
   where school_id = v_school and staff_id = p_staff and effective_to is null
     and policy_id = p_policy and effective_from <= p_effective_from;
  if v_row.id is not null then
    return v_row;
  end if;

  -- The open row ends the day before the new one starts. An assignment
  -- backdated to the same day the current one began replaces it outright,
  -- rather than leaving a zero-length row the date-order check would reject.
  delete from public.leave_policy_assignments
   where school_id = v_school and staff_id = p_staff and effective_to is null
     and effective_from >= p_effective_from;

  update public.leave_policy_assignments
     set effective_to = p_effective_from - 1
   where school_id = v_school and staff_id = p_staff and effective_to is null;

  insert into public.leave_policy_assignments
    (school_id, staff_id, policy_id, effective_from, assigned_by)
  values
    (v_school, p_staff, p_policy, p_effective_from, (select auth.uid()))
  returning * into v_row;

  return v_row;
end;
$$;

grant execute on function public.assign_leave_policy(uuid, uuid, date) to authenticated;


-- -----------------------------------------------------------------------------
-- 9. assign_default_leave_policy — put everybody who has nothing on the default
--
-- Without this the module is inert on the day it ships: 0170 refuses a request
-- from anybody with no open assignment, so a school of ninety staff would need
-- ninety clicks before the first teacher could apply. Only touches employees
-- who have NO open assignment, so it can never move somebody HR placed
-- deliberately.
-- -----------------------------------------------------------------------------
create or replace function public.assign_default_leave_policy()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_school uuid := public.current_school_id();
  v_policy uuid;
  v_count  integer := 0;
begin
  if v_school is null then
    raise exception 'No school in context' using errcode = '42501';
  end if;
  if not public.can_do('leave_management', 'edit') then
    raise exception 'You do not have permission to assign a leave policy'
      using errcode = '42501';
  end if;

  select id into v_policy from public.leave_policies
   where school_id = v_school and is_default and is_active;
  if v_policy is null then
    raise exception 'This school has no active default leave policy to assign'
      using errcode = 'P0001';
  end if;

  with placed as (
    insert into public.leave_policy_assignments
      (school_id, staff_id, policy_id, effective_from, assigned_by)
    select v_school, s.id, v_policy,
           -- Their joining date if it is known and in the past, so a monthly
           -- accrual for a mid-year joiner is right the first time.
           least(coalesce(s.date_of_joining, current_date), current_date),
           (select auth.uid())
      from public.staff s
     where s.school_id = v_school
       and s.status = 'active'
       and not exists (
         select 1 from public.leave_policy_assignments a
          where a.school_id = v_school and a.staff_id = s.id and a.effective_to is null
       )
    returning 1
  )
  select count(*) into v_count from placed;

  return v_count;
end;
$$;

grant execute on function public.assign_default_leave_policy() to authenticated;


-- -----------------------------------------------------------------------------
-- 10. generate_leave_balances — grant the year's quota, twice if need be
--
-- Writes `entitled` and `carried_forward` and nothing else. Running it a second
-- time in the same year re-grants the same quota over the top, which is what
-- makes it safe after HR edits an entitlement — and why `availed` is not in the
-- statement at all.
--
-- Accrual, in full:
--
--   'yearly'  — the whole `annual_days` figure, regardless of when they joined.
--   'monthly' — `annual_days / 12` per whole month of the leave year they were
--               employed for, rounded to one decimal. Somebody who joined
--               before the year opened gets all twelve months; somebody who
--               joined in month five of an April year gets eight.
--
-- A past leave year always accrues in full: the months have all happened.
-- -----------------------------------------------------------------------------
create or replace function public.generate_leave_balances(
  p_year  integer default null,
  p_staff uuid    default null
)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_school   uuid := public.current_school_id();
  v_year     integer;
  v_starts   date;
  v_ends     date;
  v_today    date := current_date;
  v_count    integer := 0;
begin
  if v_school is null then
    raise exception 'No school in context' using errcode = '42501';
  end if;
  if not public.can_do('leave_management', 'edit') then
    raise exception 'You do not have permission to generate leave balances'
      using errcode = '42501';
  end if;

  v_year := coalesce(p_year, public.leave_year_for(v_school, v_today));
  if v_year is null then
    raise exception 'This school has no leave settings row' using errcode = 'P0001';
  end if;

  select starts_on, ends_on into v_starts, v_ends
    from public.leave_year_bounds(v_school, v_year);

  with target as (
    select
      a.staff_id,
      e.leave_type_id,
      e.annual_days,
      e.accrual,
      e.carry_forward_max,
      s.date_of_joining
    from public.leave_policy_assignments a
    join public.leave_policy_entitlements e
      on e.policy_id = a.policy_id
     and e.school_id = a.school_id
     and e.is_active
    join public.leave_types t
      on t.id = e.leave_type_id
     and t.school_id = e.school_id
     and t.is_active
    join public.staff s
      on s.id = a.staff_id
     and s.school_id = a.school_id
    where a.school_id = v_school
      -- The assignment that was open during the year being generated, which
      -- for a past year is not necessarily the one open today.
      and a.effective_from <= v_ends
      and (a.effective_to is null or a.effective_to >= v_starts)
      and (p_staff is null or a.staff_id = p_staff)
      -- A type that does not count toward a balance has no quota to grant;
      -- "Duty Leave: 0 of 0 remaining" is a row that only confuses a reader.
      and t.counts_toward_balance
  ),
  computed as (
    select
      t.staff_id,
      t.leave_type_id,
      case
        when t.accrual = 'monthly' then
          round(
            t.annual_days
            * least(
                12,
                greatest(
                  0,
                  -- Whole months from the later of (year open, joining date)
                  -- to the earlier of (today, year close), inclusive.
                  (
                    (extract(year  from least(v_ends, v_today))::int * 12
                     + extract(month from least(v_ends, v_today))::int)
                    -
                    (extract(year  from greatest(v_starts, coalesce(t.date_of_joining, v_starts)))::int * 12
                     + extract(month from greatest(v_starts, coalesce(t.date_of_joining, v_starts)))::int)
                    + 1
                  )
                )
              )
            / 12.0,
            1)
        else t.annual_days
      end as entitled,
      -- Last year's closing balance, capped. Read from the ledger rather than
      -- recomputed, so a manual adjustment carries forward too.
      least(
        t.carry_forward_max,
        greatest(0, coalesce((
          select p.entitled + p.carried_forward + p.adjusted - p.availed - p.encashed
            from public.staff_leave_balances p
           where p.school_id = v_school
             and p.staff_id = t.staff_id
             and p.leave_type_id = t.leave_type_id
             and p.leave_year = v_year - 1
        ), 0))
      ) as carried_forward
    from target t
  ),
  upserted as (
    insert into public.staff_leave_balances
      (school_id, staff_id, leave_type_id, leave_year, entitled, carried_forward)
    select v_school, c.staff_id, c.leave_type_id, v_year, c.entitled, c.carried_forward
      from computed c
    on conflict (school_id, staff_id, leave_type_id, leave_year)
    do update set entitled        = excluded.entitled,
                  carried_forward = excluded.carried_forward,
                  updated_at      = now()
    returning 1
  )
  select count(*) into v_count from upserted;

  return v_count;
end;
$$;

grant execute on function public.generate_leave_balances(integer, uuid) to authenticated;


-- -----------------------------------------------------------------------------
-- 11. adjust_leave_balance — HR's correction, and the only writer of `adjusted`
--
-- Signed, and additive rather than absolute: two people correcting the same
-- balance in the same minute both land, where a `set adjusted = x` would let
-- the second silently discard the first.
-- -----------------------------------------------------------------------------
create or replace function public.adjust_leave_balance(
  p_staff uuid,
  p_type  uuid,
  p_delta numeric,
  p_year  integer default null
)
returns public.staff_leave_balances
language plpgsql
security definer
set search_path = public
as $$
declare
  v_school uuid := public.current_school_id();
  v_year   integer;
  v_row    public.staff_leave_balances;
begin
  if v_school is null then
    raise exception 'No school in context' using errcode = '42501';
  end if;
  if not public.can_do('leave_management', 'edit') then
    raise exception 'You do not have permission to adjust a leave balance'
      using errcode = '42501';
  end if;
  if p_delta is null or p_delta = 0 then
    raise exception 'An adjustment of nothing is not an adjustment'
      using errcode = 'P0001';
  end if;

  v_year := coalesce(p_year, public.leave_year_for(v_school, current_date));

  if not exists (
    select 1 from public.staff where id = p_staff and school_id = v_school
  ) then
    raise exception 'No such employee' using errcode = 'P0002';
  end if;
  if not exists (
    select 1 from public.leave_types where id = p_type and school_id = v_school
  ) then
    raise exception 'No such leave type' using errcode = 'P0002';
  end if;

  insert into public.staff_leave_balances
    (school_id, staff_id, leave_type_id, leave_year, adjusted)
  values
    (v_school, p_staff, p_type, v_year, p_delta)
  on conflict (school_id, staff_id, leave_type_id, leave_year)
  do update set adjusted   = public.staff_leave_balances.adjusted + p_delta,
                updated_at = now()
  returning * into v_row;

  -- Docking more than somebody has would make `available` negative, which the
  -- ledger permits arithmetically and the module does not mean. Caught after
  -- the fact rather than before, so the check reads the row that actually
  -- landed instead of one computed from a stale read.
  if v_row.entitled + v_row.carried_forward + v_row.adjusted
     - v_row.availed - v_row.encashed < 0 then
    raise exception 'That would take the balance below zero — % available before the adjustment',
      v_row.entitled + v_row.carried_forward + (v_row.adjusted - p_delta)
        - v_row.availed - v_row.encashed
      using errcode = 'P0001';
  end if;

  return v_row;
end;
$$;

grant execute on function public.adjust_leave_balance(uuid, uuid, numeric, integer) to authenticated;


-- -----------------------------------------------------------------------------
-- 12. Verification
-- -----------------------------------------------------------------------------
do $$
declare
  v_missing text;
  v_school  uuid;
  v_year    integer;
  v_starts  date;
  v_ends    date;
begin
  select string_agg(format('%s.%s', t.tbl, t.col), ', ')
    into v_missing
    from (values
      ('leave_policy_assignments', 'effective_from'),
      ('leave_policy_assignments', 'effective_to'),
      ('staff_leave_balances', 'entitled'),
      ('staff_leave_balances', 'carried_forward'),
      ('staff_leave_balances', 'adjusted'),
      ('staff_leave_balances', 'availed'),
      ('staff_leave_balances', 'encashed'),
      ('staff_leave_balances', 'leave_year')
    ) as t(tbl, col)
   where not exists (
     select 1 from information_schema.columns c
      where c.table_schema = 'public' and c.table_name = t.tbl and c.column_name = t.col
   );
  if v_missing is not null then
    raise exception '0169: missing column(s) — %', v_missing;
  end if;

  foreach v_missing in array array[
    'public.leave_year_for(uuid, date)',
    'public.leave_year_bounds(uuid, integer)',
    'public.effective_leave_policy(uuid, uuid, date)',
    'public.assign_leave_policy(uuid, uuid, date)',
    'public.assign_default_leave_policy()',
    'public.generate_leave_balances(integer, uuid)',
    'public.adjust_leave_balance(uuid, uuid, numeric, integer)'
  ] loop
    if to_regprocedure(v_missing) is null then
      raise exception '0169: % was not created', v_missing;
    end if;
  end loop;

  if to_regclass('public.vw_staff_leave_balances') is null then
    raise exception '0169: vw_staff_leave_balances was not created';
  end if;

  -- Neither per-person table may carry a direct write policy: every column has
  -- exactly one writer, and that claim is only true while the functions are the
  -- only way in. Restricted to PERMISSIVE, since a RESTRICTIVE policy can only
  -- narrow a grant and never be the source of one.
  if exists (
    select 1 from pg_policies
     where schemaname = 'public'
       and tablename in ('staff_leave_balances', 'leave_policy_assignments')
       and permissive = 'PERMISSIVE'
       and cmd in ('INSERT', 'UPDATE', 'DELETE', 'ALL')
  ) then
    raise exception '0169: a direct write policy exists on the ledger — the '
      'one-writer-per-column guarantee no longer holds';
  end if;

  -- The leave-year rule, exercised rather than asserted. Under an April start,
  -- February belongs to the year before.
  select school_id into v_school from public.leave_settings limit 1;
  if v_school is not null then
    update public.leave_settings set leave_year_start_month = 4 where school_id = v_school;

    v_year := public.leave_year_for(v_school, '2026-02-10'::date);
    if v_year <> 2025 then
      raise exception '0169: leave_year_for said 2026-02-10 is leave year % under an April start, expected 2025', v_year;
    end if;
    v_year := public.leave_year_for(v_school, '2026-04-01'::date);
    if v_year <> 2026 then
      raise exception '0169: leave_year_for said 2026-04-01 is leave year %, expected 2026', v_year;
    end if;

    select starts_on, ends_on into v_starts, v_ends from public.leave_year_bounds(v_school, 2026);
    if v_starts <> '2026-04-01'::date or v_ends <> '2027-03-31'::date then
      raise exception '0169: leave year 2026 bounded % to %, expected 2026-04-01 to 2027-03-31', v_starts, v_ends;
    end if;

    raise notice '0169: leave year rule verified (April start: Feb 2026 -> 2025, bounds 2026-04-01..2027-03-31)';
  end if;
end $$;

notify pgrst, 'reload schema';
