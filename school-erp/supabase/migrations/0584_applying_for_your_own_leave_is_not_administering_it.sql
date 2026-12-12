-- ─────────────────────────────────────────────────────────────────────────────
-- 0584 — applying for your own leave is not administering the module
--
-- A class teacher could not apply for leave. Not on the phone, not on the web,
-- not at all — and the reason was a page key rather than anything about her.
--
-- Three doors were shut:
--
--   • `leave_types` and `leave_settings` both select behind
--     `can_access('leave_management')`, so the apply form could resolve WHICH
--     kinds she had been granted (`my_leave_types()` is a definer) but could
--     not learn what any of them were CALLED, or whether the school allows half
--     days. Five grants and five blank chips.
--   • `submit_leave_request` demanded the same key before it would look at the
--     grant at all.
--   • `starting_role_grants()` (0482) does not give `leave_management` to the
--     Teacher role, so a school created from the template has this state by
--     default. It is not a seeding accident in one tenant.
--
-- The fix keeps the two questions apart, because they are not the same
-- question. ASKING FOR YOUR OWN LEAVE is authorised by the grant HR assigned
-- you: there is no staff argument to any of this, so you cannot ask on anybody
-- else's behalf, and `effective_leave_grant` refuses a type nobody gave you.
-- READING SOMEBODY ELSE'S leave is still the module's key, and
-- `leave_requests_select` / `staff_leave_balances_select` are untouched here.
--
-- So: two caller-scoped definers that serve the apply form without widening any
-- read, and one guard removed from `submit_leave_request` that was never what
-- made it safe.
--
-- The `submit_leave_request` body below was dumped from the LIVE database and
-- patched, so nothing another session has changed since 0515 is reverted.
-- ─────────────────────────────────────────────────────────────────────────────


-- -----------------------------------------------------------------------------
-- 1. my_leave_kinds — what the apply form may offer ME, and what is left
-- -----------------------------------------------------------------------------
--
-- One row per kind this login has actually been granted, carrying the three
-- things a chip has to print: the name, whether there is a balance at all, and
-- how much of it is left.
--
-- Everything it reads is already readable by SOMEBODY; what makes this a
-- definer is that the caller is not that somebody for two of the tables. It
-- leaks nothing in exchange: no arguments, scoped to `current_school_id()` and
-- `iam.current_staff_id()`, and it cannot be asked about another employee.
--
-- The gender restriction is applied HERE rather than on the client, because the
-- client cannot see `staff.gender` either — `staff_select` wants the `staff`
-- page key. The rule is written exactly as `submit_leave_request` writes it, so
-- a kind that is drawn can be submitted and a kind that would be refused is
-- never drawn.
create or replace function public.my_leave_kinds(p_date date default current_date)
returns table (
  leave_type_id         uuid,
  code                  text,
  name                  text,
  color                 text,
  counts_toward_balance boolean,
  entitled              numeric,
  available             numeric
)
language sql
stable security definer
set search_path to ''
as $function$
  with me as (
    select s.id, s.school_id, lower(coalesce(s.gender, '')) as gender
      from public.staff s
     where s.id = (select public.my_staff_id())
  ),
  yr as (
    select public.leave_year_for((select school_id from me), p_date) as leave_year
  )
  select t.id,
         t.code,
         t.name,
         t.color,
         t.counts_toward_balance,
         -- The grant's own number until the ledger has been generated for the
         -- year; after that the ledger wins, because an adjustment lands there
         -- and not on the grant.
         coalesce(b.entitled, g.annual_days)::numeric,
         coalesce(
           b.entitled + b.carried_forward + b.adjusted
             - b.availed - b.opening_availed - b.encashed,
           0
         )::numeric
    from me
    cross join yr
    join public.leave_types t
      on t.school_id = me.school_id
     and t.is_active
    cross join lateral public.effective_leave_grant(me.school_id, me.id, t.id, p_date) g
    left join public.staff_leave_balances b
      on b.school_id = me.school_id
     and b.staff_id = me.id
     and b.leave_type_id = t.id
     and b.leave_year = yr.leave_year
   where g.id is not null
     -- Written as `submit_leave_request` writes it: an unknown gender does not
     -- match a restriction, so Maternity Leave is not offered to a row that
     -- never recorded one. A chip the server would refuse is worse than no
     -- chip, because only one of the two can be acted on.
     and (t.gender_restriction is null
          or lower(t.gender_restriction) = me.gender)
   order by t.sort_order, t.name
$function$;

comment on function public.my_leave_kinds(date) is
  'The kinds of leave granted to the signed-in employee, with what is left of each. Caller-scoped; serves the apply form without the leave_management key.';

revoke all on function public.my_leave_kinds(date) from public, anon;
grant execute on function public.my_leave_kinds(date) to authenticated;


-- -----------------------------------------------------------------------------
-- 2. my_leave_rules — the two school settings an apply form has to obey
-- -----------------------------------------------------------------------------
--
-- `allow_half_day` decides whether the half-day chips are drawn at all, and
-- `min_notice_days` decides the earliest date the picker may offer. Both are
-- one row per school in `leave_settings`, which selects behind the module's
-- key — so without this the form either hides a control the school allows or
-- offers one it does not.
--
-- `configured` is the part a screen cannot work out for itself: false means the
-- school has no `leave_settings` row, which is a different sentence from "you
-- have no grants". One is answered by the office and the other by HR, and a
-- form that cannot tell them apart tells the reader to ask the wrong person.
create or replace function public.my_leave_rules()
returns table (
  configured      boolean,
  allow_half_day  boolean,
  min_notice_days integer,
  leave_year      integer
)
language sql
stable security definer
set search_path to ''
as $function$
  select s.school_id is not null,
         coalesce(s.allow_half_day, true),
         coalesce(s.min_notice_days, 0),
         public.leave_year_for((select public.current_school_id()), current_date)
    from (select (select public.current_school_id()) as school) ctx
    left join public.leave_settings s on s.school_id = ctx.school
$function$;

comment on function public.my_leave_rules() is
  'The half-day and notice rules in force for the signed-in employee''s school, plus whether the module has been configured at all.';

revoke all on function public.my_leave_rules() from public, anon;
grant execute on function public.my_leave_rules() to authenticated;


-- -----------------------------------------------------------------------------
-- 3. submit_leave_request — the grant authorises it, not the page key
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
  /*
   * 0584. The GRANT is the authorisation, not a page key.
   *
   * This used to demand `can_do('leave_management', 'view')`, which is the key
   * HR holds to administer the module — and the product's own starting role
   * template does not give it to a Teacher. So a class teacher could not apply
   * for her own leave anywhere, web or phone, and the refusal she got read
   * "You do not have access to leave management", which is true of the module
   * and beside the point for her own absence.
   *
   * Nothing is loosened by removing it, because the authorisation was always
   * further down and always narrower: there is no `p_staff` argument, so this
   * applies for the CALLER and nobody else, and `effective_leave_grant` below
   * refuses any type that has not been granted to her. A view-holder with no
   * grant was already refused there; a grant-holder without the page key was
   * refused here for no reason.
   *
   * Reading somebody else's leave is a different question and still needs the
   * key — `leave_requests_select` and `staff_leave_balances_select` are
   * untouched.
   */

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

revoke all on function public.submit_leave_request(uuid, date, date, boolean, text, text) from public, anon;
grant execute on function public.submit_leave_request(uuid, date, date, boolean, text, text) to authenticated;
