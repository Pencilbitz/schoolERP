-- =============================================================================
-- 0263 — The leave calendar's own dates, and the rules a leave type carries
--
-- Two gaps this closes, both reported off the setup screen 0262 left behind.
--
-- 1. THE LEAVE CALENDAR HAD NO DATES. 0168 stored a start MONTH and 0169 derived
--    everything from it: the year opened on the 1st and closed on the last day
--    twelve months later, and neither was sayable. A school whose leave calendar
--    runs 16 June to 15 June — every school on an academic rather than a
--    financial year — had no way to say so, and every balance it generated was
--    labelled against the wrong window. A start DAY and an optional explicit
--    close are added here, and the two functions that decide which year a date
--    belongs to are redefined together so they cannot disagree.
--
-- 2. A LEAVE TYPE CARRIED ALMOST NO RULES. It had a name, a colour, and two
--    booleans; every rule about how the leave behaves lived on the quota, and
--    most of the rules a school actually has — do not take it the day after a
--    holiday, credit it only after probation, no more than one a month, never
--    alongside earned leave, approve it automatically under two days — had
--    nowhere to live at all. They belong to the TYPE, not the policy: "casual
--    leave cannot be tacked onto a holiday" is a fact about casual leave and is
--    the same under every policy a school runs.
--
--    The two that genuinely vary per policy — how many a month, and how long a
--    single spell may run — are added to the entitlement instead, next to the
--    other numbers a policy already sets.
--
-- Everything added here that CAN be enforced at submission is enforced by
-- `submit_leave_request` below, and the two that shape a grant rather than a
-- request — pro rata, and crediting after joining — are enforced by
-- `generate_leave_balances`. A setting that is stored and never read is a
-- promise the screen makes and the engine breaks.
-- =============================================================================


-- -----------------------------------------------------------------------------
-- 1. A day that always exists
--
-- `make_date(2027, 2, 31)` throws. Every date built below comes from a month and
-- a day a person typed, so each one is clamped to the month's own length: a
-- calendar closing on "the 31st" closes on the 28th in February rather than
-- taking the whole leave module down with it.
-- -----------------------------------------------------------------------------
create or replace function public.clamped_date(p_year integer, p_month integer, p_day integer)
returns date
language sql
immutable
as $$
  select (
    make_date(p_year, p_month, 1)
    + (least(
         greatest(p_day, 1),
         extract(day from (make_date(p_year, p_month, 1) + interval '1 month - 1 day'))::integer
       ) - 1)
  )::date;
$$;

comment on function public.clamped_date(integer, integer, integer) is
  'make_date that cannot throw: the day is clamped to the length of the month.';

grant execute on function public.clamped_date(integer, integer, integer) to authenticated;


-- -----------------------------------------------------------------------------
-- 2. The leave calendar's start and end
--
-- The end is nullable and means "twelve months less a day after the start",
-- which is what every existing school already has and what most want. Set, it
-- names the closing day outright — and because the opening day of the NEXT year
-- is still derived from the start, a close that is not the day before it leaves
-- a deliberate gap rather than an accident: the app warns, the database allows.
-- -----------------------------------------------------------------------------
alter table public.leave_settings
  add column if not exists leave_year_start_day integer not null default 1,
  add column if not exists leave_year_end_month integer,
  add column if not exists leave_year_end_day   integer;

do $$ begin
  alter table public.leave_settings add constraint leave_settings_start_day_check
    -- 1-28 only. A calendar opening on the 30th has no opening day in February,
    -- and clamping it would silently move the year on one month in twelve.
    check (leave_year_start_day between 1 and 28);
exception when duplicate_object then null; end $$;

do $$ begin
  alter table public.leave_settings add constraint leave_settings_end_check
    check (
      (leave_year_end_month is null and leave_year_end_day is null)
      or (leave_year_end_month between 1 and 12 and leave_year_end_day between 1 and 31)
    );
exception when duplicate_object then null; end $$;

comment on column public.leave_settings.leave_year_start_day is
  'Day of the month the leave calendar opens on. 1-28, so it exists in every month.';
comment on column public.leave_settings.leave_year_end_month is
  'Explicit closing month. Null derives the close as one year less a day after the open.';


-- -----------------------------------------------------------------------------
-- 3. The two functions that read those dates
--
-- Redefined together, in that order, because `leave_year_bounds` is the same
-- decision as `leave_year_for` expressed as a range, and a school whose
-- calendar opens on the 16th needs both to know it or a request filed on the
-- 15th lands in one year and its balance in the other.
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
    when p_date >= public.clamped_date(
                     extract(year from p_date)::integer,
                     coalesce(s.leave_year_start_month, 4),
                     coalesce(s.leave_year_start_day, 1))
      then extract(year from p_date)::integer
    else extract(year from p_date)::integer - 1
  end
  from public.leave_settings s
  where s.school_id = p_school;
$$;

comment on function public.leave_year_for(uuid, date) is
  'The leave year a date falls in, per the school''s configured opening day. A '
  'leave year is labelled by the calendar year it OPENS in: under a 1 April '
  'start, 2026-02-10 belongs to leave year 2025.';

grant execute on function public.leave_year_for(uuid, date) to authenticated;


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
      -- The named day, in whichever calendar year puts it AFTER the open: a
      -- close of "31 March" belongs to next year under an April start and to
      -- this one under a January start, and the rule reads the same either way.
      when public.clamped_date(p_year, o.end_month, coalesce(o.end_day, 1)) > o.starts_on
        then public.clamped_date(p_year, o.end_month, coalesce(o.end_day, 1))
      else public.clamped_date(p_year + 1, o.end_month, coalesce(o.end_day, 1))
    end
  from opened o;
$$;

grant execute on function public.leave_year_bounds(uuid, integer) to authenticated;


-- -----------------------------------------------------------------------------
-- 4. What a leave type now carries
--
-- Every default is the behaviour that was in force before this migration, so a
-- school that never opens the new editor sees no change at all.
-- -----------------------------------------------------------------------------
alter table public.leave_types
  -- The seeded kind a school's own type behaves as — "Study Leave" tagged to
  -- EL. Free text against `leave_types.code`'s vocabulary rather than a foreign
  -- key: it is a label for reports, not a route the engine takes.
  add column if not exists tag_to text,

  -- How the year's grant arrives. `accrual` on the entitlement decides monthly
  -- versus yearly for the BALANCE; this is the cycle a school describes it by,
  -- and quarterly and custom are recorded for the reports that group by it.
  add column if not exists assign_cycle text not null default 'yearly',
  add column if not exists lapse_on_cycle_end boolean not null default false,
  add column if not exists lapse_on_year_end  boolean not null default true,

  -- A joiner in October gets a share of the year, not the whole of it.
  add column if not exists pro_rata boolean not null default false,
  -- Probation. Null credits from the joining date, as before.
  add column if not exists credit_after_joining_days integer,

  -- The two holiday rules. Named for the day being REFUSED, not the holiday:
  -- `restrict_day_after_holiday` refuses the Tuesday after a Monday closure.
  add column if not exists restrict_day_after_holiday  boolean not null default false,
  add column if not exists restrict_day_before_holiday boolean not null default false,

  add column if not exists allow_encashment boolean not null default false,
  add column if not exists encashment_limit numeric(5,1),
  add column if not exists allow_accumulation boolean not null default false,
  add column if not exists accumulation_limit numeric(5,1),

  -- Null never auto-approves. A number approves any request at or under it,
  -- which is how a school stops routing single-day casual leave through three
  -- signatures.
  add column if not exists auto_approve_upto numeric(5,1),

  add column if not exists requires_document boolean not null default false,
  add column if not exists document_required_above numeric(5,1),

  -- Types this one may not be taken alongside or adjacent to. An array rather
  -- than a join table: it is a short, symmetric-by-convention list edited only
  -- as a whole, and a table would add a second place for it to disagree.
  add column if not exists exclusive_with uuid[] not null default '{}';

do $$ begin
  alter table public.leave_types add constraint leave_types_assign_cycle_check
    check (assign_cycle in ('monthly', 'quarterly', 'yearly', 'custom'));
exception when duplicate_object then null; end $$;

do $$ begin
  alter table public.leave_types add constraint leave_types_joining_days_check
    check (credit_after_joining_days is null or credit_after_joining_days between 0 and 730);
exception when duplicate_object then null; end $$;

comment on column public.leave_types.exclusive_with is
  'Leave type ids this one may not be taken alongside or immediately next to.';
comment on column public.leave_types.auto_approve_upto is
  'Requests of this many days or fewer are approved on arrival. Null never auto-approves.';


-- -----------------------------------------------------------------------------
-- 5. The two limits that belong to a policy, not a type
-- -----------------------------------------------------------------------------
alter table public.leave_policy_entitlements
  add column if not exists max_per_month        numeric(5,1),
  add column if not exists max_consecutive_days numeric(5,1);

comment on column public.leave_policy_entitlements.max_per_month is
  'Most days of this type allowed in one calendar month. Null is no cap.';
comment on column public.leave_policy_entitlements.max_consecutive_days is
  'Longest single spell, counted in calendar days across the request. Null is no cap.';


-- -----------------------------------------------------------------------------
-- 6. submit_leave_request — the new rules, enforced where the old ones are
--
-- Redefined in full because plpgsql has no other way to add a check, and kept
-- in the same order as 0262's so a diff between them reads as additions.
-- -----------------------------------------------------------------------------
create or replace function public.submit_leave_request(
  p_leave_type       uuid,
  p_start_date       date,
  p_end_date         date,
  p_is_half_day      boolean default false,
  p_half_day_session text    default null,
  p_reason           text    default null
)
returns public.leave_requests
language plpgsql
security definer
set search_path = public
as $$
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

  select * into v_ent from public.leave_policy_entitlements
   where policy_id = v_policy.id and leave_type_id = v_type.id
     and school_id = v_school and is_active;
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
$$;

grant execute on function public.submit_leave_request(uuid, date, date, boolean, text, text) to authenticated;


-- -----------------------------------------------------------------------------
-- 7. generate_leave_balances — pro rata, and the probation gate
--
-- The monthly-accrual branch already prorated by joining date; the yearly one
-- granted the whole quota to somebody who started in February. `pro_rata` makes
-- the yearly branch count months the same way, and `credit_after_joining_days`
-- moves the date it counts from — so a type credited after ninety days grants
-- nothing at all to a joiner whose ninetieth day falls after the year closes.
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
      t.pro_rata,
      t.credit_after_joining_days,
      -- The day this person's quota starts counting from: their joining date,
      -- pushed out by the type's probation, and never earlier than the year.
      greatest(
        v_starts,
        coalesce(s.date_of_joining, v_starts) + coalesce(t.credit_after_joining_days, 0)
      ) as counts_from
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
$$;

grant execute on function public.generate_leave_balances(integer, uuid) to authenticated;
