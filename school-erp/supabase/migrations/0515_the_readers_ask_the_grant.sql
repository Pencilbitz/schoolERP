-- =============================================================================
-- 0515 — THE READERS ASK THE GRANT.
--
-- 0514 built `leave_grants` and filled it, but nothing read it: the apply path
-- and the balance generator both still resolved a policy, an entitlement and a
-- set of per-request rules that have since moved onto the leave type. This
-- switches both over, and after it no code path consults
-- `leave_policy_entitlements` or `leave_policy_assignments` to decide what
-- somebody may take.
--
-- ---------------------------------------------------------------------------
-- What each rule is read from now
--
--   how many days            leave_grants          (narrowest scope wins)
--   monthly or yearly        leave_types.assign_cycle
--   min/max per request      leave_types           (moved up in 0514)
--   notice, monthly ceiling  leave_types
--   who the type is for      leave_types.gender_restriction
--   half days                leave_settings        (school-wide)
--   negative balance         leave_settings        (school-wide)
--
-- ---------------------------------------------------------------------------
-- Why `leave_requests.policy_id` is still written
--
-- `build_leave_approval_chain` reads it to decide whose sign-off to raise. The
-- chain has not been rescoped yet — that is the next migration and the
-- "approval levels" tab — and a request written with a null policy today would
-- resolve to no levels at all, which this module treats as "granted on
-- arrival". Auto-approving every request in the school is not an acceptable
-- intermediate state, so the stamp stays until the chain no longer needs it.
--
-- ---------------------------------------------------------------------------
-- The generator now starts from the PEOPLE
--
-- It used to iterate policy assignments, so an employee with no assignment did
-- not appear in the result at all — the module was inert for them and nothing
-- said so. It now crosses active staff with the countable leave types and asks
-- `effective_leave_grant` about each pair: no grant, no row, and the reason is
-- a thing a screen can show.
--
-- Both bodies below were dumped from the LIVE database and patched, so nothing
-- another session has changed since 0513 is reverted here.
-- =============================================================================


-- -----------------------------------------------------------------------------
-- 1. submit_leave_request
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
  v_settings   public.leave_settings;
  v_grant      public.leave_grants;
  v_type       public.leave_types;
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

  /*
   * 0515. The type comes first now, because the grant is PER TYPE.
   *
   * There is no longer a policy to look up before knowing what is being asked
   * for: what this person may take is the narrowest grant covering them for
   * this type — their own, their department's, or the school's.
   */
  select * into v_type from public.leave_types
   where id = p_leave_type and school_id = v_school and is_active;
  if v_type.id is null then
    raise exception 'That leave type does not exist' using errcode = 'P0002';
  end if;

  select * into v_settings from public.leave_settings where school_id = v_school;

  if p_is_half_day and not coalesce(v_settings.allow_half_day, true) then
    raise exception 'Half-day leave is not allowed at this school' using errcode = 'P0001';
  end if;

  v_grant := public.effective_leave_grant(v_school, v_staff, v_type.id, p_start_date);
  if v_grant.id is null then
    raise exception '% has not been granted to you. Ask HR to assign it.', v_type.name
      using errcode = 'P0001';
  end if;

  /*
   * Still stamped on the request, and still only for the approval chain.
   *
   * `build_leave_approval_chain` reads `leave_requests.policy_id` to find which
   * levels to raise. Until the chain is rescoped to the school and its
   * departments, dropping this would route every new request to nobody and
   * auto-approve it. Null is tolerated — the builder falls back — but where a
   * policy is still assigned, the request keeps being judged the way it is
   * today.
   */
  v_policy_id := public.effective_leave_policy(v_school, v_staff, p_start_date);

  if v_type.gender_restriction is not null
     and lower(coalesce(v_staff_row.gender, '')) <> lower(v_type.gender_restriction) then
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

  v_notice := coalesce(v_type.requires_notice_days, v_settings.min_notice_days, 0);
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
  if v_total < v_type.min_days_per_request then
    raise exception 'A % request needs at least % day(s)', v_type.name, v_type.min_days_per_request
      using errcode = 'P0001';
  end if;
  if v_type.max_days_per_request is not null and v_total > v_type.max_days_per_request then
    raise exception 'A % request cannot exceed % day(s)', v_type.name, v_type.max_days_per_request
      using errcode = 'P0001';
  end if;

  -- The longest single spell, counted in CALENDAR days across the request. Not
  -- the chargeable figure: a rule against a fortnight away is about how long
  -- the desk is empty, and the weekend in the middle does not shorten that.
  v_span := (p_end_date - p_start_date) + 1;
  if v_type.max_consecutive_days is not null and v_span > v_type.max_consecutive_days then
    raise exception '% cannot run for more than % day(s) at a time',
      v_type.name, v_type.max_consecutive_days using errcode = 'P0001';
  end if;

  -- The monthly ceiling, counted against what is already booked in the month
  -- the request OPENS in. Pending counts: two requests that are each within the
  -- cap and together over it must not both be allowed to sit in the queue.
  if v_type.max_per_month is not null then
    select coalesce(sum(r.total_days), 0) into v_month_used
      from public.leave_requests r
     where r.school_id = v_school
       and r.staff_id = v_staff
       and r.leave_type_id = v_type.id
       and r.status in ('pending', 'approved')
       and date_trunc('month', r.start_date) = date_trunc('month', p_start_date);

    if v_month_used + v_total > v_type.max_per_month then
      raise exception 'Only % day(s) of % are allowed in a month, and % are already booked',
        v_type.max_per_month, v_type.name, v_month_used using errcode = 'P0001';
    end if;
  end if;

  if v_type.counts_toward_balance and not coalesce(v_settings.allow_negative_balance, false) then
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
    v_type.id, v_policy_id, v_type.name,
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
-- 2. generate_leave_balances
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
    /*
     * 0515. Every active employee, crossed with every leave type that draws on
     * a balance, resolved through the grant that covers them.
     *
     * It used to start from the policy assignments, which meant somebody with
     * no assignment simply did not appear — the module was inert for them and
     * nothing said so. Starting from the people and asking what each has been
     * granted is the same question asked the right way round: the lateral
     * returns no row where nothing covers them, and they drop out here rather
     * than silently never arriving.
     *
     * Resolved as at the FIRST day of the year being generated, not today, so
     * regenerating 2025-26 in 2027 still reads the grant that applied then.
     */
    select
      s.id as staff_id,
      t.id as leave_type_id,
      g.annual_days,
      -- Monthly or yearly is the TYPE's cadence (0263's `assign_cycle`), not
      -- the grant's. 'quarterly' is described per quarter and granted with the
      -- year, so it lands here as yearly.
      case when t.assign_cycle = 'monthly' then 'monthly' else 'yearly' end as accrual,
      g.carry_forward_max,
      t.pro_rata,
      t.credit_after_joining_days,
      -- The day this person's quota starts counting from: their joining date,
      -- pushed out by the type's probation, and never earlier than the year.
      greatest(
        v_starts,
        coalesce(s.date_of_joining, v_starts) + coalesce(t.credit_after_joining_days, 0)
      ) as counts_from
    from public.staff s
    cross join public.leave_types t
    cross join lateral public.effective_leave_grant(v_school, s.id, t.id, v_starts) g
    where s.school_id = v_school
      and s.status = 'active'
      and t.school_id = v_school
      and t.is_active
      and t.counts_toward_balance
      and g.id is not null
      and (p_staff is null or s.id = p_staff)
      /*
       * A type the person could never apply for gets no balance.
       *
       * `gender_restriction` has always refused the REQUEST, but the generator
       * never consulted it — so every male employee in this school carries a
       * 90-day Maternity Leave balance on the balances screen, and the first
       * they learn otherwise is the refusal when they try to use it. Now that
       * the restriction lives on the type (0514) rather than on a policy's
       * entitlement, the generator can see it.
       *
       * Existing rows are left alone: this stops new ones being written, it
       * does not delete leave somebody has already been told they have.
       */
      and (
        t.gender_restriction is null
        or lower(coalesce(s.gender, '')) = lower(t.gender_restriction)
      )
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
-- 3. Self-check
--
-- The regression that matters is somebody losing their leave: a person who has
-- a balance on file today must still resolve to a grant, or the generator will
-- stop renewing them and the apply form will stop offering the type — silently,
-- because "no grant" and "no entitlement" both render as an empty form.
--
-- `generate_leave_balances` itself cannot be called from here: it is a definer
-- function that asks `current_school_id()` and `can_do()`, and a migration has
-- neither. So the resolution is checked directly, which is the part that
-- changed anyway.
-- -----------------------------------------------------------------------------
do $$
declare
  v_missing integer;
  v_example text;
begin
  select count(*), min(st.first_name || ' / ' || lt.name)
    into v_missing, v_example
    from public.staff_leave_balances b
    join public.staff st on st.id = b.staff_id
    join public.leave_types lt on lt.id = b.leave_type_id
   where st.status = 'active'
     and lt.is_active
     and (public.effective_leave_grant(b.school_id, b.staff_id, b.leave_type_id)).id is null;

  if v_missing > 0 then
    raise exception
      '0515 FAILED: % active balance row(s) no longer resolve to a grant — e.g. %',
      v_missing, v_example;
  end if;

  raise notice '0515: every active balance on file still resolves to a grant';
end $$;

notify pgrst, 'reload schema';
