-- =============================================================================
-- 0526 — AN ABSENCE BESIDE LEAVE REACHES THE REGISTER.
--
-- 0519 gave a school three answers for a holiday sitting beside leave —
-- Holiday, Leave, Absent — and implemented two of them. `absent` was stored,
-- honoured for CHARGING (it costs no balance, because an absence is not leave)
-- and then went no further: the attendance register still recorded the day as
-- the closure it always was. A school that picked Absent got the same outcome
-- as Holiday, and nothing said so.
--
-- ---------------------------------------------------------------------------
-- Why the positions move into their own function first
--
-- Deciding which days sit "before", "between" and "after" a request is fiddly:
-- the boundaries are the first and last WORKING day actually asked for, the
-- outward walks are bounded, and a request made entirely of closures has no
-- position at all. `count_leave_days` already does that work to decide what to
-- charge, and the write-back needs exactly the same list to decide what to
-- mark.
--
-- Copying it would be two implementations of one rule, and they would disagree
-- the first time either was fixed — the school would be charged for a Sunday
-- the register called a holiday. So the walk moves into
-- `leave_boundary_days()`, and both callers ask it.
--
-- `count_leave_days` keeps its behaviour to the day: it counts the working days
-- asked for, plus the boundary days whose rule says `leave`. That is what it
-- did before, said once instead of three times.
-- =============================================================================


-- -----------------------------------------------------------------------------
-- 1. leave_boundary_days — which closures sit beside this request, and where
-- -----------------------------------------------------------------------------
create or replace function public.leave_boundary_days(
  p_school uuid,
  p_start  date,
  p_end    date
)
-- `placement`, not `position`: the latter is a reserved word in Postgres
-- (the `position(x in y)` function) and cannot be an OUT parameter name.
returns table (day date, placement text, rule text)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_before  text;
  v_after   text;
  v_between text;
  v_first   date;
  v_last    date;
  v_date    date;
  v_guard   integer;
begin
  perform public.assert_tenant(p_school);

  select
    coalesce(holiday_preceding_leave,  'holiday'),
    coalesce(holiday_succeeding_leave, 'holiday'),
    coalesce(holiday_between_leave,    'holiday')
    into v_before, v_after, v_between
    from public.leave_settings
   where school_id = p_school;

  v_before  := coalesce(v_before,  'holiday');
  v_after   := coalesce(v_after,   'holiday');
  v_between := coalesce(v_between, 'holiday');

  -- The working days actually asked for bound everything else.
  v_date := p_start;
  while v_date <= p_end loop
    if public.leave_day_class(p_school, v_date) = 'working' then
      if v_first is null then v_first := v_date; end if;
      v_last := v_date;
    end if;
    v_date := v_date + 1;
  end loop;

  -- A request made entirely of closures has no leave in it for a holiday to
  -- sit beside, so it has no boundaries either.
  if v_first is null then
    return;
  end if;

  -- Enclosed by leave on both sides.
  v_date := v_first;
  while v_date <= v_last loop
    if public.leave_day_class(p_school, v_date) <> 'working' then
      day := v_date; placement := 'between'; rule := v_between; return next;
    end if;
    v_date := v_date + 1;
  end loop;

  -- The closure immediately before it starts. Bounded at 14 days: an unbounded
  -- walk runs to the beginning of time for a school with no working-day
  -- pattern set, and no school has a fortnight of continuous closure it also
  -- wants charged to somebody's casual leave.
  v_guard := 0;
  v_date  := v_first - 1;
  while v_guard < 14 and public.leave_day_class(p_school, v_date) <> 'working' loop
    day := v_date; placement := 'preceding'; rule := v_before; return next;
    v_date  := v_date - 1;
    v_guard := v_guard + 1;
  end loop;

  -- …and immediately after it ends.
  v_guard := 0;
  v_date  := v_last + 1;
  while v_guard < 14 and public.leave_day_class(p_school, v_date) <> 'working' loop
    day := v_date; placement := 'succeeding'; rule := v_after; return next;
    v_date  := v_date + 1;
    v_guard := v_guard + 1;
  end loop;

  return;
end $$;

comment on function public.leave_boundary_days(uuid, date, date) is
  'The closures sitting beside a leave request, each with the school''s rule '
  'for that position. One walk, asked by both the day count and the attendance '
  'write-back so they cannot disagree. See 0526.';

grant execute on function public.leave_boundary_days(uuid, date, date) to authenticated;


-- -----------------------------------------------------------------------------
-- 2. count_leave_days — the same answer, from the shared walk
-- -----------------------------------------------------------------------------
create or replace function public.count_leave_days(
  p_school   uuid,
  p_start    date,
  p_end      date,
  p_half_day boolean default false
)
returns numeric
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_count numeric := 0;
  v_date  date;
begin
  perform public.assert_tenant(p_school);

  if p_half_day then
    -- Only ever a single, otherwise-working date; the caller validates the
    -- single-date part before this is trusted for a decision.
    return case
      when public.leave_day_class(p_school, p_start) = 'working' then 0.5
      else 0
    end;
  end if;

  -- The working days asked for.
  v_date := p_start;
  while v_date <= p_end loop
    if public.leave_day_class(p_school, v_date) = 'working' then
      v_count := v_count + 1;
    end if;
    v_date := v_date + 1;
  end loop;

  if v_count = 0 then
    return 0;
  end if;

  -- Plus the closures beside it the school charges as leave. `absent` is not
  -- counted — an absence is not leave — and `holiday` is free.
  select v_count + count(*)
    into v_count
    from public.leave_boundary_days(p_school, p_start, p_end) b
   where b.rule = 'leave';

  return v_count;
end $$;

comment on function public.count_leave_days(uuid, date, date, boolean) is
  'Days CHARGED TO THE BALANCE for a request: the working days asked for, plus '
  'the closures beside it the school charges as leave. See 0519, shared with '
  'the register in 0526.';


-- -----------------------------------------------------------------------------
-- 3. finalize_leave_request — and the register hears about it
--
-- Dumped live and patched at one place: after the leave days are written, the
-- closures the school calls an absence are written too.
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

    /*
     * 0526. The closures the school calls an ABSENCE.
     *
     * 0519 offered Holiday, Leave and Absent for a closure beside leave, and
     * implemented the first two: `absent` cost no balance — correctly, an
     * absence is not leave — and then stopped, leaving the register showing the
     * day as the closure it always was. A school that chose Absent got exactly
     * what Holiday gave it.
     *
     * Marked here, from the same walk that decided the charge, so the register
     * and the balance can never describe one day two ways. `leave` boundary
     * days are deliberately NOT written: they were charged, but the school was
     * shut, and the register records what the day WAS.
     */
    for v_date in
      select b.day
        from public.leave_boundary_days(v_row.school_id, v_row.start_date, v_row.end_date) b
       where b.rule = 'absent'
    loop
      insert into public.staff_attendance_days
        (school_id, staff_id, date, status, remark)
      values
        (v_row.school_id, v_row.staff_id, v_date, 'absent',
         format('Beside %s (counted as absent)', v_type.name))
      on conflict (staff_id, date) do update
        set status = 'absent',
            remark = format('Beside %s (counted as absent)', v_type.name)
        -- Never over a real punch: somebody who came in on the Saturday beside
        -- their leave was present, whatever the rule says.
        where public.staff_attendance_days.punches = 0;
    end loop;
  end if;

  return v_row;
end;
$function$;

-- -----------------------------------------------------------------------------
-- 4. Self-check
--
-- Two claims. First that the refactor changed nothing: the day count for a real
-- range is the same before and after, under each of the three rules. Second
-- that `absent` now reaches the register, which is the whole point.
-- -----------------------------------------------------------------------------
do $$
declare
  v_school uuid;
  v_keep_b text; v_keep_a text; v_keep_x text;
  v_work date; v_probe date; v_run integer := 0;
  v_plain numeric; v_as_leave numeric; v_as_absent numeric;
  v_marked integer;
begin
  select school_id, holiday_preceding_leave, holiday_succeeding_leave, holiday_between_leave
    into v_school, v_keep_b, v_keep_a, v_keep_x
    from public.leave_settings limit 1;

  if v_school is null then
    raise notice '0526: no leave settings — boundary walk installed, self-check skipped';
    return;
  end if;

  -- A working day whose next day is closed, and how long that closure runs.
  v_probe := current_date;
  while v_work is null and v_probe < current_date + 60 loop
    if public.leave_day_class(v_school, v_probe) = 'working'
       and public.leave_day_class(v_school, v_probe + 1) <> 'working' then
      v_work := v_probe;
    end if;
    v_probe := v_probe + 1;
  end loop;

  if v_work is null then
    raise notice '0526: no closure in the next 60 days — self-check skipped';
    return;
  end if;

  v_probe := v_work + 1;
  while public.leave_day_class(v_school, v_probe) <> 'working' and v_run < 14 loop
    v_run := v_run + 1;
    v_probe := v_probe + 1;
  end loop;

  update public.leave_settings
     set holiday_preceding_leave = 'holiday', holiday_succeeding_leave = 'holiday',
         holiday_between_leave = 'holiday'
   where school_id = v_school;
  v_plain := public.count_leave_days(v_school, v_work, v_work);

  update public.leave_settings set holiday_succeeding_leave = 'leave' where school_id = v_school;
  v_as_leave := public.count_leave_days(v_school, v_work, v_work);

  update public.leave_settings set holiday_succeeding_leave = 'absent' where school_id = v_school;
  v_as_absent := public.count_leave_days(v_school, v_work, v_work);

  select count(*) into v_marked
    from public.leave_boundary_days(v_school, v_work, v_work) b
   where b.rule = 'absent';

  update public.leave_settings
     set holiday_preceding_leave = v_keep_b, holiday_succeeding_leave = v_keep_a,
         holiday_between_leave = v_keep_x
   where school_id = v_school;

  if v_plain <> 1 then
    raise exception '0526 FAILED: one working day charged %', v_plain;
  end if;
  if v_as_leave <> 1 + v_run then
    raise exception '0526 FAILED: charged as leave gave %, expected %', v_as_leave, 1 + v_run;
  end if;
  -- The whole distinction: `absent` costs nothing…
  if v_as_absent <> 1 then
    raise exception '0526 FAILED: an absence was charged to the balance — got %', v_as_absent;
  end if;
  -- …and yet names the days, which is what the register will mark.
  if v_marked <> v_run then
    raise exception '0526 FAILED: % day(s) named as absent, expected %', v_marked, v_run;
  end if;

  raise notice
    '0526: a %-day closure charges % as leave, % as absent, and names % day(s) for the register',
    v_run, v_as_leave, v_as_absent, v_marked;
end $$;

notify pgrst, 'reload schema';
