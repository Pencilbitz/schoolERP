-- =============================================================================
-- 0524 — THE CUSTOM CYCLE FINALLY MEANS SOMETHING.
--
-- `assign_cycle` has permitted 'custom' since 0263 and the type editor has
-- offered it, with the hint "granted with the year; the cycle is your own".
-- That hint was an honest description of a setting that did nothing: the
-- generator mapped everything except 'monthly' to a full yearly grant, so a
-- type set to Custom behaved exactly like Per year and the choice was a label.
--
-- 0518 gave plans their own `effective_from` and `effective_to`, which is the
-- thing Custom was always missing. It now means: spread the entitlement over
-- the dates the school defined for the plan, rather than over the leave year.
-- Twelve days on a plan running three months is three days.
--
-- ---------------------------------------------------------------------------
-- Why months and not days
--
-- The other cycles all count whole months — `monthly` accrues a twelfth at a
-- time, `pro_rata` counts months from joining — and a Custom plan that counted
-- days would disagree with them by a fraction on every boundary. A school
-- comparing "six months of casual" against "half a year of casual" should get
-- the same number, and it does.
--
-- The body below was dumped from the LIVE database and patched.
-- =============================================================================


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
      t.assign_cycle,
      -- The plan's own window. 0524 uses it for the `custom` cycle, where the
      -- entitlement is spread over the dates the school defined rather than
      -- over the leave year.
      g.effective_from,
      g.effective_to,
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
        /*
         * 0524. `custom` spreads the entitlement over the PLAN's own dates.
         *
         * Until now it was stored and did nothing — the generator mapped
         * everything but `monthly` to a full yearly grant, so a type set to
         * Custom behaved exactly like Per year. With plans carrying their own
         * window since 0518 there is finally something for it to mean: twelve
         * days on a plan running three months is three days, not twelve.
         *
         * Whole months inclusive, capped at twelve, so a plan spanning the
         * whole year grants the whole figure and nothing can exceed it.
         */
        when t.assign_cycle = 'custom' then
          round(
            t.annual_days
            * least(
                12,
                greatest(
                  0,
                  (extract(year  from t.effective_to)::int * 12
                   + extract(month from t.effective_to)::int)
                  -
                  (extract(year  from greatest(t.effective_from, t.counts_from))::int * 12
                   + extract(month from greatest(t.effective_from, t.counts_from))::int)
                  + 1
                )
              )
            / 12.0,
            1)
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
-- Self-check — a Custom plan over part of the year grants part of the figure
--
-- Built end to end on a probe type and plan so no real configuration decides
-- the outcome, and unwound in dependency order whatever happens.
-- -----------------------------------------------------------------------------
do $$
declare
  v_school uuid; v_staff uuid; v_user uuid; v_cal uuid;
  v_starts date; v_ends date;
  v_type uuid; v_plan uuid;
  v_year integer;
  v_custom numeric; v_yearly numeric;
begin
  select st.school_id, st.id, st.profile_id, c.id, c.starts_on, c.ends_on
    into v_school, v_staff, v_user, v_cal, v_starts, v_ends
    from public.staff st
    join public.profiles pr on pr.id = st.profile_id
    join public.leave_calendars c on c.school_id = st.school_id
    join public.leave_settings ls on ls.school_id = st.school_id
   where st.status = 'active'
   order by (pr.role = 'admin') desc, c.starts_on desc
   limit 1;

  if v_user is null then
    raise notice '0524: no configured school with a login — custom cycle installed, self-check skipped';
    return;
  end if;

  v_year := public.leave_year_for(v_school, v_starts);

  insert into public.leave_types
    (school_id, code, name, is_active, sort_order, counts_toward_balance, assign_cycle)
  values (v_school, 'ZZ0524', 'zz-0524 custom', true, 9999, true, 'custom')
  returning id into v_type;

  -- Three whole months of a twelve-month year: a quarter of twelve is three.
  insert into public.leave_grants
    (school_id, leave_type_id, calendar_id, scope, name, annual_days,
     effective_from, effective_to)
  values (v_school, v_type, v_cal, 'school', 'zz-0524 plan', 12,
          v_starts, (v_starts + interval '2 months' + interval '27 days')::date)
  returning id into v_plan;

  perform set_config('request.jwt.claims',
    json_build_object('sub', v_user::text, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
  perform public.generate_leave_balances(v_year, v_staff);
  perform set_config('role', 'postgres', true);
  perform set_config('request.jwt.claims', null, true);

  select entitled into v_custom
    from public.staff_leave_balances
   where school_id = v_school and staff_id = v_staff
     and leave_type_id = v_type and leave_year = v_year;

  -- The same plan as a plain yearly type grants the whole figure.
  update public.leave_types set assign_cycle = 'yearly' where id = v_type;

  perform set_config('request.jwt.claims',
    json_build_object('sub', v_user::text, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
  perform public.generate_leave_balances(v_year, v_staff);
  perform set_config('role', 'postgres', true);
  perform set_config('request.jwt.claims', null, true);

  select entitled into v_yearly
    from public.staff_leave_balances
   where school_id = v_school and staff_id = v_staff
     and leave_type_id = v_type and leave_year = v_year;

  delete from public.staff_leave_balances where leave_type_id = v_type;
  delete from public.leave_grants where id = v_plan;
  delete from public.leave_types where id = v_type;

  if v_yearly is distinct from 12 then
    raise exception '0524 FAILED: a yearly plan of 12 granted % ', v_yearly;
  end if;
  if v_custom is distinct from 3 then
    raise exception
      '0524 FAILED: a custom plan over 3 months of 12 days granted %, expected 3', v_custom;
  end if;

  raise notice '0524: the same plan grants 12 as yearly and % as custom over three months', v_custom;
end $$;

notify pgrst, 'reload schema';
