-- =============================================================================
-- 0520 — WHAT HAPPENS WHEN THE BALANCE RUNS OUT.
--
-- Until now there were two answers: refuse the request, or let the balance go
-- negative. The reference offers the one schools actually use — take what the
-- entitlement covers and put the rest down as loss of pay:
--
--   "If enabled, remaining days will be considered as LWP. If disabled, leave
--    application will be allowed only if balance is sufficient."
--
-- So a teacher with 2 casual leaves left who needs 5 days gets 2 charged to
-- casual and 3 unpaid, in one request, rather than being told to apply twice or
-- being refused outright.
--
-- ---------------------------------------------------------------------------
-- Why LWP is charged to NO balance
--
-- The obvious move is to credit the nominated LWP type's `availed`. It is
-- wrong. Loss of pay has no entitlement to draw down — that is what it means —
-- so its ledger would go negative by design, and "how many unpaid days has this
-- person taken" would only be answerable by subtracting a quota nobody granted.
--
-- The number lives on the request as `lwp_days`, which is where payroll wants
-- it anyway: it is a deduction, not a leave balance. The nominated type is
-- recorded on the SETTINGS so a school can say which of its types means "unpaid"
-- — several schools have both "Loss of Pay" and "Leave Without Pay" — and so
-- payroll has a row to attribute the deduction to.
--
-- ---------------------------------------------------------------------------
-- The second rule, and why it is separate
--
-- "Consider leaves falling between holidays as LWP": if somebody bridges a gap
-- between two closures, every day of it is unpaid — including the closures the
-- three holiday rules in 0519 might have left free. It is a different question
-- from running out of balance, it has its own switch and its own nominated
-- type, and it wins when both apply, because it is a statement about the whole
-- request rather than about the part the quota could not cover.
--
-- Both function bodies below were dumped from the LIVE database and patched.
-- =============================================================================


-- -----------------------------------------------------------------------------
-- 1. The settings
-- -----------------------------------------------------------------------------
alter table public.leave_settings
  add column if not exists allow_without_balance       boolean not null default false,
  add column if not exists lwp_leave_type_id           uuid,
  add column if not exists between_holidays_as_lwp     boolean not null default false,
  add column if not exists between_holidays_lwp_type_id uuid;

do $$ begin
  alter table public.leave_settings
    add constraint leave_settings_lwp_type_fk
    foreign key (lwp_leave_type_id) references public.leave_types(id) on delete set null;
exception when duplicate_object then null; end $$;

do $$ begin
  alter table public.leave_settings
    add constraint leave_settings_between_lwp_type_fk
    foreign key (between_holidays_lwp_type_id) references public.leave_types(id) on delete set null;
exception when duplicate_object then null; end $$;

comment on column public.leave_settings.allow_without_balance is
  'Let a request past the entitlement through, with the excess as loss of pay '
  'rather than refusing it. Needs `lwp_leave_type_id` set to take effect — a '
  'school that has not said which type means unpaid has not finished saying '
  'this. See 0520.';

/*
 * Pre-filled from the school's own types where the answer is unambiguous.
 *
 * A type whose code or name says loss of pay, and which is NOT paid, is the one
 * a school means. Where two match, none is chosen: guessing between "Loss of
 * Pay" and "Leave Without Pay" is the kind of silent decision that shows up as
 * a wrong payslip.
 */
update public.leave_settings s
   set lwp_leave_type_id = pick.id,
       between_holidays_lwp_type_id = pick.id
  from (
    -- `min()` has no uuid variant; the count below is what makes this safe,
    -- since the row is only used when exactly one type matched.
    select school_id, (array_agg(id order by id))[1] as id, count(*) as matches
      from public.leave_types
     where not is_paid
       and (lower(code) in ('lwp', 'lop') or lower(name) like '%loss of pay%'
            or lower(name) like '%without pay%')
     group by school_id
  ) pick
 where pick.school_id = s.school_id
   and pick.matches = 1
   and s.lwp_leave_type_id is null;


-- -----------------------------------------------------------------------------
-- 2. The request records how much of it was unpaid
-- -----------------------------------------------------------------------------
alter table public.leave_requests
  add column if not exists lwp_days numeric(5,1) not null default 0;

do $$ begin
  alter table public.leave_requests add constraint leave_requests_lwp_days_check
    check (lwp_days >= 0 and lwp_days <= total_days);
exception when duplicate_object then null; end $$;

comment on column public.leave_requests.lwp_days is
  'How many days of this request were unpaid because the entitlement did not '
  'cover them. Charged to no balance; payroll deducts against it. See 0520.';

create index if not exists idx_leave_requests_lwp
  on public.leave_requests (school_id, staff_id) where lwp_days > 0;


-- -----------------------------------------------------------------------------
-- 3. submit_leave_request — split rather than refuse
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
  v_lwp        numeric := 0;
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

  /*
   * 0520. Short of balance: refuse, or let the excess fall to loss of pay.
   *
   * The refusal is still the default and still the right answer for most
   * schools. What `allow_without_balance` changes is what happens instead: the
   * days the balance covers are charged to the type, and the remainder is
   * recorded on the request as `lwp_days` — unpaid, charged to no quota.
   *
   * LWP is deliberately charged to NO balance, not to the nominated LWP type's.
   * Loss of pay has no entitlement to draw down by definition, so crediting
   * `availed` against it would drive that ledger negative by design and make
   * "how much LWP has this person taken" unanswerable without subtracting a
   * quota nobody granted. The number lives on the request, where payroll reads
   * it.
   */
  if v_type.counts_toward_balance then
    select entitled + carried_forward + adjusted - availed - encashed
      into v_available
      from public.staff_leave_balances
     where school_id = v_school and staff_id = v_staff and leave_type_id = v_type.id
       and leave_year = public.leave_year_for(v_school, p_start_date);

    if coalesce(v_available, 0) < v_total then
      if coalesce(v_settings.allow_without_balance, false)
         and v_settings.lwp_leave_type_id is not null then
        v_lwp := v_total - greatest(0, coalesce(v_available, 0));
      elsif not coalesce(v_settings.allow_negative_balance, false) then
        raise exception 'Not enough % balance: % available, % requested',
          v_type.name, coalesce(v_available, 0), v_total using errcode = 'P0001';
      end if;
    end if;
  end if;

  /*
   * The whole request falls between two closures, and the school has said that
   * is loss of pay.
   *
   * "Between two holidays" is judged on the days either side of the range: if
   * the day before the first working day asked for is closed AND the day after
   * the last is closed, the applicant has bridged a gap, and every day of it —
   * including the closures the other rules might have left free — is unpaid.
   */
  if coalesce(v_settings.between_holidays_as_lwp, false)
     and v_settings.between_holidays_lwp_type_id is not null
     and public.leave_day_class(v_school, p_start_date - 1) <> 'working'
     and public.leave_day_class(v_school, p_end_date + 1) <> 'working' then
    v_lwp := v_total;
  end if;

  v_head_id := v_staff_row.reporting_head_id;

  insert into public.leave_requests (
    school_id, staff_id, reporting_head_id,
    leave_type_id, policy_id, leave_type,
    start_date, end_date, is_half_day, half_day_session,
    total_days, days, lwp_days, reason
  )
  values (
    v_school, v_staff, v_head_id,
    v_type.id, v_policy_id, v_type.name,
    p_start_date, p_end_date, p_is_half_day, p_half_day_session,
    v_total, greatest(1, ceil(v_total))::integer, v_lwp,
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
-- 4. finalize_leave_request — charge only what the balance covered
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.finalize_leave_request(p_request uuid, p_approve boolean, p_decided_by uuid, p_note text)
 RETURNS leave_requests
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_row  public.leave_requests;
  v_type public.leave_types;
  v_date date;
begin
  update public.leave_requests set
    status        = case when p_approve then 'approved' else 'rejected' end,
    current_level = null,
    decided_by    = coalesce(p_decided_by, decided_by),
    decided_at    = now(),
    decision_note = coalesce(nullif(btrim(coalesce(p_note, '')), ''), decision_note)
  where id = p_request
  returning * into v_row;

  if not p_approve then
    return v_row;
  end if;

  select * into v_type from public.leave_types where id = v_row.leave_type_id;

  -- The only writer of `availed`. Additive, so two approvals landing together
  -- both count.
  /*
   * 0520. Only the days the balance actually covered.
   *
   * `lwp_days` is the part of the request that fell past the entitlement and
   * was allowed through as loss of pay. Charging the full `total_days` here
   * would take those days out of the quota twice over — once by exhausting it,
   * and once again as availed — and leave the balance reading lower than the
   * leave actually granted from it.
   */
  if v_type.counts_toward_balance and (v_row.total_days - coalesce(v_row.lwp_days, 0)) > 0 then
    insert into public.staff_leave_balances
      (school_id, staff_id, leave_type_id, leave_year, availed)
    values
      (v_row.school_id, v_row.staff_id, v_row.leave_type_id,
       public.leave_year_for(v_row.school_id, v_row.start_date),
       v_row.total_days - coalesce(v_row.lwp_days, 0))
    on conflict (school_id, staff_id, leave_type_id, leave_year)
    do update set availed    = public.staff_leave_balances.availed
                               + (v_row.total_days - coalesce(v_row.lwp_days, 0)),
                  updated_at = now();
  end if;

  -- Attendance write-back. Full days only: a half day has no half-day status in
  -- `staff_attendance_days`, and the employee is still expected for the rest of
  -- it. Types that do not count toward a balance (Duty Leave) are days worked,
  -- so they are not written either.
  if not v_row.is_half_day and v_type.counts_toward_balance then
    v_date := v_row.start_date;
    while v_date <= v_row.end_date loop
      if public.leave_day_class(v_row.school_id, v_date) = 'working' then
        insert into public.staff_attendance_days
          (school_id, staff_id, date, status, remark)
        values
          (v_row.school_id, v_row.staff_id, v_date, 'leave',
           format('%s (approved leave)', v_type.name))
        on conflict (staff_id, date) do update
          set status = 'leave',
              remark = format('%s (approved leave)', v_type.name)
          -- Never over a real punch. See the header.
          where public.staff_attendance_days.punches = 0;
      end if;
      v_date := v_date + 1;
    end loop;
  end if;

  return v_row;
end;
$function$;


-- -----------------------------------------------------------------------------
-- 5. Self-check
--
-- The arithmetic that matters: a request bigger than the balance is refused
-- when the school has not opted in, and split when it has — with the unpaid
-- part charged to nothing. Run against a probe employee and rolled back to the
-- letter.
-- -----------------------------------------------------------------------------
do $$
declare
  v_school uuid; v_staff uuid; v_type uuid; v_user uuid;
  v_keep_allow boolean; v_keep_type uuid;
  v_lwp_type uuid;
  v_avail numeric;
  v_refused boolean := false;
  v_row public.leave_requests;
  v_days integer;
  v_from date;
  v_to   date;
begin
  /*
   * A staff member with a LOGIN, because `submit_leave_request` resolves the
   * applicant from the JWT.
   *
   * The first version of this check ran as postgres and caught the exception
   * from `current_school_id()` being null — so it "proved" a refusal that was
   * really the function declining to run at all. Impersonating the applicant is
   * the only way to exercise the path this migration changed.
   */
  select b.school_id, b.staff_id, b.leave_type_id, st.profile_id,
         b.entitled + b.carried_forward + b.adjusted - b.availed - b.encashed
    into v_school, v_staff, v_type, v_user, v_avail
    from public.staff_leave_balances b
    join public.leave_types t on t.id = b.leave_type_id
    join public.staff st on st.id = b.staff_id
    join public.profiles pr on pr.id = st.profile_id
   where t.counts_toward_balance and t.is_active
     and st.status = 'active'
     -- Not a restricted type: Maternity refuses most applicants on gender
     -- before the balance is ever consulted, which tests nothing about LWP.
     and t.gender_restriction is null
     and t.max_days_per_request is null
     and t.max_consecutive_days is null
   -- `submit_leave_request` gates on `leave_management` before it does anything
   -- else, and the seeded teaching staff do not hold it — picking one of them
   -- makes this check fail on the permission rather than the arithmetic.
   order by (pr.role = 'admin') desc,
            (b.entitled + b.carried_forward + b.adjusted - b.availed - b.encashed) desc
   limit 1;

  if v_user is null then
    raise notice '0520: no staff with a login and a balance — loss of pay installed, self-check skipped';
    return;
  end if;

  select allow_without_balance, lwp_leave_type_id into v_keep_allow, v_keep_type
    from public.leave_settings where school_id = v_school;
  select id into v_lwp_type from public.leave_types
   where school_id = v_school and not is_paid limit 1;

  v_days := ceil(v_avail)::integer + 5;

  /*
   * Inside the plan's own window, at the far end of the leave year.
   *
   * A probe placed 300 days out was refused with "has not been granted to you"
   * — correctly, because since 0518 a plan only grants leave between its
   * effective dates and that date fell past the end of the year. Sitting the
   * probe just inside the close keeps it covered while staying clear of any
   * real request.
   */
  select c.ends_on - v_days - 1, c.ends_on - 1
    into v_from, v_to
    from public.leave_calendars c
   where c.school_id = v_school and c.is_current
   limit 1;

  if v_from is null or v_from <= current_date then
    raise notice '0520: no current leave year with room for a probe — self-check skipped';
    return;
  end if;

  perform set_config('request.jwt.claims',
    json_build_object('sub', v_user::text, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);

  -- ── Switch off: refused ────────────────────────────────────────────────────
  update public.leave_settings set allow_without_balance = false where school_id = v_school;
  begin
    perform public.submit_leave_request(
      v_type, v_from, v_to, false, null, 'zz-0520 probe');
  exception when others then
    v_refused := true;
  end;

  -- ── Switch on, with a type nominated: split ────────────────────────────────
  if v_lwp_type is not null then
    update public.leave_settings
       set allow_without_balance = true, lwp_leave_type_id = v_lwp_type
     where school_id = v_school;

    v_row := public.submit_leave_request(v_type, v_from, v_to, false, null, 'zz-0520 probe');
  end if;

  perform set_config('role', 'postgres', true);
  perform set_config('request.jwt.claims', null, true);

  update public.leave_settings
     set allow_without_balance = v_keep_allow, lwp_leave_type_id = v_keep_type
   where school_id = v_school;
  delete from public.leave_request_approvals
   where leave_request_id in (select id from public.leave_requests where reason = 'zz-0520 probe');
  delete from public.leave_requests where reason = 'zz-0520 probe';

  if not v_refused then
    raise exception '0520 FAILED: a request past the balance was accepted with the switch off';
  end if;

  if v_lwp_type is null then
    raise notice '0520: refusal proved; no unpaid leave type in this school, so the split was not exercised';
    return;
  end if;

  if v_row.id is null then
    raise exception '0520 FAILED: with the switch on, the request was not created at all';
  end if;
  if v_row.lwp_days <= 0 then
    raise exception '0520 FAILED: % day(s) requested against % available recorded no unpaid days',
      v_row.total_days, v_avail;
  end if;
  if v_row.total_days - v_row.lwp_days > greatest(0, v_avail) then
    raise exception '0520 FAILED: charged % day(s) to a balance holding %',
      v_row.total_days - v_row.lwp_days, v_avail;
  end if;

  raise notice '0520: % available, % requested → % charged, % unpaid',
    v_avail, v_row.total_days, v_row.total_days - v_row.lwp_days, v_row.lwp_days;
end $$;

notify pgrst, 'reload schema';
