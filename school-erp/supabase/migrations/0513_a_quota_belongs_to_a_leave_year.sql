-- =============================================================================
-- 0513 — A QUOTA BELONGS TO A LEAVE YEAR.
--
-- 0510 made the leave year a row. This puts the numbers inside it.
--
-- `leave_policy_entitlements` has carried one quota per (policy, leave type)
-- since 0168, with no year on it at all: "General Staff gets 12 Casual Leave",
-- full stop, for ever. Every school that has ever revised a quota has had to
-- edit that row — and editing it silently restates what last year granted too,
-- because the generator reads the same row when it regenerates a past year.
-- There was no way to say "12 this year, 14 next" and no way to look up what
-- 2025-26 actually granted once 2026-27 had been decided.
--
-- So the row gains a `calendar_id`, and it is NULLABLE on purpose:
--
--   calendar_id is null  →  the standing quota. Applies to every leave year
--                           the school has not said otherwise about, which is
--                           what every existing row becomes and what most
--                           schools will only ever need.
--   calendar_id is set   →  this year's quota, overriding the standing one for
--                           that year alone.
--
-- A school that never revises anything sees no change. A school that raises
-- Casual Leave for 2027-28 adds one row and last year's ledger still says 12.
--
-- ---------------------------------------------------------------------------
-- Two rows can now match one lookup, so both readers had to be told
--
-- `submit_leave_request` and `generate_leave_balances` both used to fetch "the"
-- entitlement for a policy and type. With an override in play that query
-- matches two rows, and both were written to take one arbitrarily — a `select
-- … into` with no ordering, and a plain join. Neither would have failed; they
-- would have quietly used whichever the planner reached first, which is the
-- worst kind of wrong because it is stable until it isn't.
--
-- `effective_leave_entitlement()` is the single answer to "which row applies on
-- this date", and both readers now ask it rather than deciding for themselves.
-- Both function bodies below were dumped from the LIVE database and patched, so
-- nothing another migration has changed since 0263 is reverted here.
-- =============================================================================


-- -----------------------------------------------------------------------------
-- 1. The quota gets a year — or keeps standing for all of them
-- -----------------------------------------------------------------------------
alter table public.leave_policy_entitlements
  add column if not exists calendar_id uuid;

do $$ begin
  alter table public.leave_policy_entitlements
    add constraint leave_policy_entitlements_calendar_fk
    foreign key (calendar_id, school_id)
    references public.leave_calendars (id, school_id) on delete cascade;
exception when duplicate_object then null; end $$;

comment on column public.leave_policy_entitlements.calendar_id is
  'The leave year this quota is for. Null means it stands for every year the '
  'school has not overridden — which is what every row written before 0513 is.';

/*
 * One standing row per (policy, type), and one override per (policy, type,
 * year). Two partial indexes rather than one over three columns, because a
 * plain unique treats NULLs as distinct and would happily allow four standing
 * quotas for the same leave type.
 */
alter table public.leave_policy_entitlements
  drop constraint if exists leave_policy_entitlements_policy_id_leave_type_id_key;

create unique index if not exists leave_policy_entitlements_standing_uq
  on public.leave_policy_entitlements (policy_id, leave_type_id)
  where calendar_id is null;

create unique index if not exists leave_policy_entitlements_per_year_uq
  on public.leave_policy_entitlements (policy_id, leave_type_id, calendar_id)
  where calendar_id is not null;

create index if not exists idx_leave_policy_entitlements_calendar
  on public.leave_policy_entitlements (school_id, calendar_id)
  where calendar_id is not null;


-- -----------------------------------------------------------------------------
-- 2. effective_leave_entitlement — which quota applies on this date
--
-- The year-specific row if the school set one for the year the date falls in,
-- the standing row otherwise, and a null row when the policy does not grant
-- this type at all — which is the case both callers already test for.
--
-- `nulls last` on an ascending sort puts the override ahead of the standing
-- row, so `limit 1` is a decision rather than a coincidence.
-- -----------------------------------------------------------------------------
create or replace function public.effective_leave_entitlement(
  p_school uuid,
  p_policy uuid,
  p_type   uuid,
  p_date   date default current_date
)
returns public.leave_policy_entitlements
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_row      public.leave_policy_entitlements;
  v_calendar uuid;
begin
  perform public.assert_tenant(p_school);

  select c.id into v_calendar
    from public.leave_calendars c
   where c.school_id = p_school
     and p_date between c.starts_on and c.ends_on
   limit 1;

  select * into v_row
    from public.leave_policy_entitlements e
   where e.school_id = p_school
     and e.policy_id = p_policy
     and e.leave_type_id = p_type
     and e.is_active
     and (e.calendar_id is null or e.calendar_id = v_calendar)
   order by e.calendar_id nulls last
   limit 1;

  return v_row;
end $$;

comment on function public.effective_leave_entitlement(uuid, uuid, uuid, date) is
  'The quota that applies to a policy and leave type on a given date: the leave '
  'year''s own row if the school set one, otherwise the standing row. See 0513.';

grant execute on function public.effective_leave_entitlement(uuid, uuid, uuid, date)
  to authenticated;


-- -----------------------------------------------------------------------------
-- 3. submit_leave_request — asks the resolver instead of guessing
--
-- Dumped live and patched at exactly one statement; everything else is the
-- definition that was running before this migration.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.submit_leave_request(p_leave_type uuid, p_start_date date, p_end_date date, p_is_half_day boolean DEFAULT false, p_half_day_session text DEFAULT NULL::text, p_reason text DEFAULT NULL::text)
 RETURNS leave_requests
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_school     uuid := public.current_school_id();
  v_staff      uuid := (select iam.current_staff_id());
  v_policy_id  uuid;
  v_policy     public.leave_policies;
  v_type       public.leave_types;
  v_ent        public.leave_policy_entitlements;
  v_staff_row  public.staff;
  v_notice     integer;
  v_total      numeric;
  v_span       integer;
  v_available  numeric;
  v_month_used numeric;
  v_credit_on  date;
  v_clash      text;
  v_head_id    uuid;
  v_row        public.leave_requests;
  v_level      integer := 0;
begin
  if v_school is null then
    raise exception 'No school in context' using errcode = '42501';
  end if;
  if v_staff is null then
    raise exception 'Your login is not linked to a staff record. Ask the office to link it before applying.'
      using errcode = '42501';
  end if;
  if not public.can_do('leave_management', 'view') then
    raise exception 'You do not have access to leave management' using errcode = '42501';
  end if;

  select * into v_staff_row from public.staff where id = v_staff and school_id = v_school;

  if p_end_date < p_start_date then
    raise exception 'The end date is before the start date' using errcode = 'P0001';
  end if;
  if p_end_date - p_start_date > 365 then
    raise exception 'That range is longer than a year — check the dates' using errcode = 'P0001';
  end if;
  if p_is_half_day and (p_start_date <> p_end_date or p_half_day_session is null) then
    raise exception 'A half day needs a single date and a session' using errcode = 'P0001';
  end if;

  v_policy_id := public.effective_leave_policy(v_school, v_staff, p_start_date);
  if v_policy_id is null then
    raise exception 'No leave policy is assigned to you. Ask HR to assign one.'
      using errcode = 'P0001';
  end if;

  select * into v_policy from public.leave_policies
   where id = v_policy_id and school_id = v_school and is_active;
  if v_policy.id is null then
    raise exception 'Your leave policy is no longer active. Contact HR.' using errcode = 'P0001';
  end if;
  if p_is_half_day and not v_policy.allow_half_day then
    raise exception 'Half-day leave is not allowed under your policy' using errcode = 'P0001';
  end if;

  select * into v_type from public.leave_types
   where id = p_leave_type and school_id = v_school and is_active;
  if v_type.id is null then
    raise exception 'That leave type does not exist' using errcode = 'P0002';
  end if;

  -- 0511. A quota may now be filed against one leave year, so this policy and
  -- type can have two rows: the standing one and this year's. A bare select
  -- would take whichever the planner reached first, which is not a decision.
  v_ent := public.effective_leave_entitlement(v_school, v_policy.id, v_type.id, p_start_date);
  if v_ent.id is null then
    raise exception '% is not available under your leave policy', v_type.name
      using errcode = 'P0001';
  end if;

  if v_ent.gender_restriction is not null
     and lower(coalesce(v_staff_row.gender, '')) <> lower(v_ent.gender_restriction) then
    raise exception '% is not applicable to you', v_type.name using errcode = 'P0001';
  end if;

  -- Probation. Checked against the START of the request rather than today, so
  -- a new joiner may book leave that falls after their credit date.
  if v_type.credit_after_joining_days is not null
     and v_staff_row.date_of_joining is not null then
    v_credit_on := v_staff_row.date_of_joining + v_type.credit_after_joining_days;
    if p_start_date < v_credit_on then
      raise exception '% becomes available on % — % day(s) after joining',
        v_type.name, to_char(v_credit_on, 'DD Mon YYYY'), v_type.credit_after_joining_days
        using errcode = 'P0001';
    end if;
  end if;

  -- Tacking leave onto a closure. `leave_day_class` is the same primitive the
  -- day counter uses, so "holiday" here means exactly what it means there — an
  -- optional holiday is a working day and does not trip either rule.
  if v_type.restrict_day_after_holiday
     and public.leave_day_class(v_school, p_start_date - 1) = 'holiday' then
    raise exception '% cannot be taken on the day after a holiday', v_type.name
      using errcode = 'P0001';
  end if;
  if v_type.restrict_day_before_holiday
     and public.leave_day_class(v_school, p_end_date + 1) = 'holiday' then
    raise exception '% cannot be taken on the day before a holiday', v_type.name
      using errcode = 'P0001';
  end if;

  v_notice := coalesce(v_ent.requires_notice_days, v_policy.min_notice_days);
  if v_notice > 0 and p_start_date < current_date + v_notice then
    raise exception '% needs % day(s) notice', v_type.name, v_notice using errcode = 'P0001';
  end if;

  if exists (
    select 1 from public.leave_requests
     where school_id = v_school
       and staff_id = v_staff
       and status in ('pending', 'approved')
       and daterange(start_date, end_date, '[]') && daterange(p_start_date, p_end_date, '[]')
  ) then
    raise exception 'You already have a request over these dates' using errcode = 'P0001';
  end if;

  -- Types that may not be run together. Overlap is already refused above for
  -- every type, so what this adds is ADJACENCY: the two halves of one absence
  -- taken as two types, which is the arrangement the rule exists to stop.
  if coalesce(array_length(v_type.exclusive_with, 1), 0) > 0 then
    select t.name into v_clash
      from public.leave_requests r
      join public.leave_types t on t.id = r.leave_type_id
     where r.school_id = v_school
       and r.staff_id = v_staff
       and r.status in ('pending', 'approved')
       and r.leave_type_id = any (v_type.exclusive_with)
       and daterange(r.start_date, r.end_date, '[]')
           && daterange(p_start_date - 1, p_end_date + 1, '[]')
     limit 1;

    if v_clash is not null then
      raise exception '% cannot be taken alongside %', v_type.name, v_clash
        using errcode = 'P0001';
    end if;
  end if;

  v_total := public.count_leave_days(v_school, p_start_date, p_end_date, p_is_half_day);
  if v_total <= 0 then
    raise exception 'Every date in that range is a holiday or a weekly off'
      using errcode = 'P0001';
  end if;
  if v_total < v_ent.min_days_per_request then
    raise exception 'A % request needs at least % day(s)', v_type.name, v_ent.min_days_per_request
      using errcode = 'P0001';
  end if;
  if v_ent.max_days_per_request is not null and v_total > v_ent.max_days_per_request then
    raise exception 'A % request cannot exceed % day(s)', v_type.name, v_ent.max_days_per_request
      using errcode = 'P0001';
  end if;

  -- The longest single spell, counted in CALENDAR days across the request. Not
  -- the chargeable figure: a rule against a fortnight away is about how long
  -- the desk is empty, and the weekend in the middle does not shorten that.
  v_span := (p_end_date - p_start_date) + 1;
  if v_ent.max_consecutive_days is not null and v_span > v_ent.max_consecutive_days then
    raise exception '% cannot run for more than % day(s) at a time',
      v_type.name, v_ent.max_consecutive_days using errcode = 'P0001';
  end if;

  -- The monthly ceiling, counted against what is already booked in the month
  -- the request OPENS in. Pending counts: two requests that are each within the
  -- cap and together over it must not both be allowed to sit in the queue.
  if v_ent.max_per_month is not null then
    select coalesce(sum(r.total_days), 0) into v_month_used
      from public.leave_requests r
     where r.school_id = v_school
       and r.staff_id = v_staff
       and r.leave_type_id = v_type.id
       and r.status in ('pending', 'approved')
       and date_trunc('month', r.start_date) = date_trunc('month', p_start_date);

    if v_month_used + v_total > v_ent.max_per_month then
      raise exception 'Only % day(s) of % are allowed in a month, and % are already booked',
        v_ent.max_per_month, v_type.name, v_month_used using errcode = 'P0001';
    end if;
  end if;

  if v_type.counts_toward_balance and not v_policy.allow_negative_balance then
    select entitled + carried_forward + adjusted - availed - encashed
      into v_available
      from public.staff_leave_balances
     where school_id = v_school and staff_id = v_staff and leave_type_id = v_type.id
       and leave_year = public.leave_year_for(v_school, p_start_date);

    if coalesce(v_available, 0) < v_total then
      raise exception 'Not enough % balance: % available, % requested',
        v_type.name, coalesce(v_available, 0), v_total using errcode = 'P0001';
    end if;
  end if;

  v_head_id := v_staff_row.reporting_head_id;

  insert into public.leave_requests (
    school_id, staff_id, reporting_head_id,
    leave_type_id, policy_id, leave_type,
    start_date, end_date, is_half_day, half_day_session,
    total_days, days, reason
  )
  values (
    v_school, v_staff, v_head_id,
    v_type.id, v_policy.id, v_type.name,
    p_start_date, p_end_date, p_is_half_day, p_half_day_session,
    v_total, greatest(1, ceil(v_total))::integer,
    nullif(btrim(coalesce(p_reason, '')), '')
  )
  returning * into v_row;

  -- The chain is built either way, including for an auto-approved request: the
  -- timeline should still show who WOULD have signed and say why they did not,
  -- rather than presenting an approved request that was never routed anywhere.
  v_level := public.build_leave_approval_chain(v_row.id);

  if v_type.auto_approve_upto is not null and v_total <= v_type.auto_approve_upto then
    update public.leave_request_approvals
       set status = 'skipped',
           note   = 'Approved automatically — within the limit set for ' || v_type.name
     where leave_request_id = v_row.id
       and status = 'pending';

    v_row := public.finalize_leave_request(v_row.id, true, null,
      'Approved automatically: ' || v_total || ' day(s), at or under the ' ||
      v_type.auto_approve_upto || '-day limit for ' || v_type.name);

  elsif v_level is not null then
    update public.leave_requests set current_level = v_level where id = v_row.id
      returning * into v_row;
  else
    -- Every configured level was skipped, or the policy configures none. The
    -- request is granted on arrival rather than left pending on nobody.
    v_row := public.finalize_leave_request(v_row.id, true, null, null);
  end if;

  return v_row;
end;
$function$;


-- -----------------------------------------------------------------------------
-- 4. generate_leave_balances — one quota per type, resolved for the year it is
--    generating rather than the year it is run in
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.generate_leave_balances(p_year integer DEFAULT NULL::integer, p_staff uuid DEFAULT NULL::uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_school   uuid := public.current_school_id();
  v_year     integer;
  v_starts   date;
  v_ends     date;
  v_today    date := current_date;
  v_count    integer := 0;
  v_calendar uuid;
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

  -- Null when the year has no calendar row yet, which is fine: every
  -- comparison against it below then falls to the standing quota, and 0510's
  -- ledger trigger creates the calendar as the first balance lands.
  select c.id into v_calendar
    from public.leave_calendars c
   where c.school_id = v_school and c.leave_year = v_year;

  with target as (
    select
      a.staff_id,
      e.leave_type_id,
      e.annual_days,
      e.accrual,
      e.carry_forward_max,
      t.pro_rata,
      t.credit_after_joining_days,
      -- The day this person's quota starts counting from: their joining date,
      -- pushed out by the type's probation, and never earlier than the year.
      greatest(
        v_starts,
        coalesce(s.date_of_joining, v_starts) + coalesce(t.credit_after_joining_days, 0)
      ) as counts_from
    from public.leave_policy_assignments a
    -- 0511. One row per leave type, and the right one: this calendar's quota
    -- when the school has set one, the standing quota when it has not.
    -- `nulls last` on an ascending sort puts the year-specific row first, so
    -- `distinct on` keeps it and discards the standing row behind it.
    join lateral (
      select distinct on (e0.leave_type_id) e0.*
        from public.leave_policy_entitlements e0
       where e0.policy_id = a.policy_id
         and e0.school_id = a.school_id
         and e0.is_active
         and (e0.calendar_id is null or e0.calendar_id = v_calendar)
       order by e0.leave_type_id, e0.calendar_id nulls last
    ) e on true
    join public.leave_types t
      on t.id = e.leave_type_id
     and t.school_id = e.school_id
     and t.is_active
    join public.staff s
      on s.id = a.staff_id
     and s.school_id = a.school_id
    where a.school_id = v_school
      and a.effective_from <= v_ends
      and (a.effective_to is null or a.effective_to >= v_starts)
      and (p_staff is null or a.staff_id = p_staff)
      and t.counts_toward_balance
  ),
  computed as (
    select
      t.staff_id,
      t.leave_type_id,
      case
        -- Credited only after the year has closed: nothing this year.
        when t.counts_from > v_ends then 0
        when t.accrual = 'monthly' or t.pro_rata then
          round(
            t.annual_days
            * least(
                12,
                greatest(
                  0,
                  -- Whole months from the later of (year open, counting date)
                  -- to the earlier of (today, year close), inclusive. Monthly
                  -- accrual stops at today because it accrues as time passes;
                  -- a pro-rata yearly grant is made in full for the remainder
                  -- of the year, so it counts to the close.
                  (
                    (extract(year  from case when t.accrual = 'monthly'
                                             then least(v_ends, v_today) else v_ends end)::int * 12
                     + extract(month from case when t.accrual = 'monthly'
                                               then least(v_ends, v_today) else v_ends end)::int)
                    -
                    (extract(year from t.counts_from)::int * 12
                     + extract(month from t.counts_from)::int)
                    + 1
                  )
                )
              )
            / 12.0,
            1)
        else t.annual_days
      end as entitled,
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
$function$;


-- -----------------------------------------------------------------------------
-- 5. Self-check
--
-- An override must beat the standing row for its own year, and must not touch
-- any other year. Proved against a real policy and type, with a probe calendar
-- far enough out to disturb nothing, and rolled back to the letter.
-- -----------------------------------------------------------------------------
do $$
declare
  v_school uuid;
  v_policy uuid;
  v_type   uuid;
  v_cal    uuid;
  v_stand  uuid;
  v_over   uuid;
  v_here   numeric;
  v_there  numeric;
begin
  select e.school_id, e.policy_id, e.leave_type_id
    into v_school, v_policy, v_type
    from public.leave_policy_entitlements e
   where e.calendar_id is null and e.is_active
   limit 1;

  if v_school is null then
    raise notice '0513: no standing entitlement to test against — resolver installed, self-check skipped';
    return;
  end if;

  insert into public.leave_calendars (school_id, name, leave_year, starts_on, ends_on)
  values (v_school, 'zz-0513 probe', 2197, make_date(2197, 4, 1), make_date(2198, 3, 31))
  returning id into v_cal;

  select id into v_stand
    from public.leave_policy_entitlements
   where school_id = v_school and policy_id = v_policy
     and leave_type_id = v_type and calendar_id is null;

  insert into public.leave_policy_entitlements
    (school_id, policy_id, leave_type_id, calendar_id, annual_days)
  values (v_school, v_policy, v_type, v_cal, 99)
  returning id into v_over;

  -- Inside the probe year: the override answers.
  select annual_days into v_here
    from public.effective_leave_entitlement(v_school, v_policy, v_type, make_date(2197, 6, 1));

  -- Today: untouched by it.
  select annual_days into v_there
    from public.effective_leave_entitlement(v_school, v_policy, v_type, current_date);

  delete from public.leave_policy_entitlements where id = v_over;
  delete from public.leave_calendars where id = v_cal;

  if v_here is distinct from 99 then
    raise exception '0513 FAILED: the year''s own quota did not win — got %', v_here;
  end if;
  if v_there = 99 then
    raise exception '0513 FAILED: one year''s override leaked into another year';
  end if;

  raise notice '0513: a year''s own quota wins inside it and nowhere else';
end $$;

notify pgrst, 'reload schema';
