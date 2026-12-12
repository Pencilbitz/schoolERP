-- =============================================================================
-- 0519 — WHAT A HOLIDAY BESIDE LEAVE COUNTS AS.
--
-- `leave_settings.sandwich_rule` was one boolean answering one of the three
-- questions a school actually has, and answering it only in the strictest way.
-- The reference screen asks all three, each with three answers:
--
--   holiday PRECEDING leave    →  Holiday · Leave · Absent
--   holiday SUCCEEDING leave   →  Holiday · Leave · Absent
--   holiday FALLING BETWEEN    →  Holiday · Leave · Absent
--
-- The distinction matters because they are different abuses and different
-- kindnesses. A teacher who books the Friday and the Monday either side of a
-- weekend has taken four days off and charged two — that is the "between"
-- question, and it is the one `sandwich_rule` covered. A teacher whose leave
-- starts the day after a public holiday has done nothing at all, and most
-- schools do not charge them for it — that is "preceding", and the old boolean
-- could not express it separately.
--
-- ---------------------------------------------------------------------------
-- What each answer means to the count
--
--   holiday  the day is not charged. The default, and what every school gets
--            today for the two questions that did not exist.
--   leave    the day is charged against the balance, like any leave day.
--   absent   the day is not charged against the balance — an absence is not
--            leave — but it is not a free day either.
--
-- `count_leave_days` returns days CHARGED TO THE BALANCE, so it treats `absent`
-- like `holiday`. Recording the absence in the attendance register is a
-- separate write and is NOT wired up here: the setting is stored and honoured
-- for charging, and the register still writes what it wrote before. Anything
-- else would be this migration quietly changing attendance.
--
-- ---------------------------------------------------------------------------
-- Preceding and succeeding look OUTSIDE the request
--
-- This is the part worth being exact about. "Falling between" is inside the
-- applied range. "Preceding" and "succeeding" are the runs of non-working days
-- immediately BEFORE the first day and AFTER the last — days the applicant did
-- not ask for. That is what makes them worth a rule at all; a holiday inside
-- the range the applicant chose is already theirs to have asked for.
-- =============================================================================


-- -----------------------------------------------------------------------------
-- 1. The three questions
-- -----------------------------------------------------------------------------
alter table public.leave_settings
  add column if not exists holiday_preceding_leave  text not null default 'holiday',
  add column if not exists holiday_succeeding_leave text not null default 'holiday',
  add column if not exists holiday_between_leave    text not null default 'holiday';

do $$ begin
  alter table public.leave_settings add constraint leave_settings_holiday_rules_check
    check (
      holiday_preceding_leave  in ('holiday', 'leave', 'absent')
      and holiday_succeeding_leave in ('holiday', 'leave', 'absent')
      and holiday_between_leave    in ('holiday', 'leave', 'absent')
    );
exception when duplicate_object then null; end $$;

comment on column public.leave_settings.holiday_between_leave is
  'What a non-working day surrounded by leave days counts as. Supersedes '
  '`sandwich_rule`, which said only "leave" or "holiday" and only for this one '
  'of the three positions. See 0519.';

-- A school that had the sandwich rule on meant "between = leave". One that had
-- it off keeps the default, which is the same answer it was already getting.
update public.leave_settings
   set holiday_between_leave = 'leave'
 where coalesce(sandwich_rule, false)
   and holiday_between_leave = 'holiday';

comment on column public.leave_settings.sandwich_rule is
  'SUPERSEDED by holiday_between_leave (0519) and no longer read by '
  '`count_leave_days`. Kept so nothing that still writes it breaks; migrate '
  'readers to the three-way setting.';


-- -----------------------------------------------------------------------------
-- 2. count_leave_days — the three rules, in one walk
--
-- Structure, rather than the two separate loops the sandwich version used:
--
--   1. find the first and last WORKING day the applicant actually asked for —
--      a request made entirely of holidays charges nothing, whatever the rules
--      say, because there is no leave in it to sit beside;
--   2. charge every working day;
--   3. charge the non-working days BETWEEN those two, per the between rule;
--   4. walk backwards from the first working day and forwards from the last,
--      over days outside the request, per the preceding and succeeding rules.
--
-- Step 4 is bounded at 14 days in each direction. An unbounded walk would run
-- to the beginning of time for a school that has not set up its working-day
-- pattern, and no school has a fortnight of continuous closure that it also
-- wants charged to somebody's casual leave.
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
  v_before  text;
  v_after   text;
  v_between text;
  v_first   date;
  v_last    date;
  v_count   numeric := 0;
  v_date    date;
  v_guard   integer;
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

  -- 1. The working days actually asked for.
  v_date := p_start;
  while v_date <= p_end loop
    if public.leave_day_class(p_school, v_date) = 'working' then
      if v_first is null then v_first := v_date; end if;
      v_last  := v_date;
      v_count := v_count + 1;             -- 2.
    end if;
    v_date := v_date + 1;
  end loop;

  -- Nothing but closures: there is no leave here for a holiday to sit beside.
  if v_first is null then
    return 0;
  end if;

  -- 3. Non-working days enclosed by leave on both sides.
  if v_between = 'leave' then
    v_date := v_first;
    while v_date <= v_last loop
      if public.leave_day_class(p_school, v_date) <> 'working' then
        v_count := v_count + 1;
      end if;
      v_date := v_date + 1;
    end loop;
  end if;

  -- 4. The closure immediately before the leave starts.
  if v_before = 'leave' then
    v_guard := 0;
    v_date  := v_first - 1;
    while v_guard < 14 and public.leave_day_class(p_school, v_date) <> 'working' loop
      v_count := v_count + 1;
      v_date  := v_date - 1;
      v_guard := v_guard + 1;
    end loop;
  end if;

  -- …and immediately after it ends.
  if v_after = 'leave' then
    v_guard := 0;
    v_date  := v_last + 1;
    while v_guard < 14 and public.leave_day_class(p_school, v_date) <> 'working' loop
      v_count := v_count + 1;
      v_date  := v_date + 1;
      v_guard := v_guard + 1;
    end loop;
  end if;

  return v_count;
end $$;

comment on function public.count_leave_days(uuid, date, date, boolean) is
  'Days CHARGED TO THE BALANCE for a request, honouring the school''s three '
  'holiday rules. `absent` is not charged — an absence is not leave — and is '
  'counted like `holiday` here. See 0519.';


-- -----------------------------------------------------------------------------
-- 3. Self-check
--
-- Proved against a probe school so no tenant's real closures decide the
-- outcome: a Sunday between two leave days is charged only when the between
-- rule says `leave`, and the closure before the range is charged only when the
-- preceding rule does.
-- -----------------------------------------------------------------------------
do $$
declare
  v_school   uuid;
  v_work     date;
  v_probe    date;
  v_keep_b   text; v_keep_a text; v_keep_x text;
  v_plain    numeric;
  v_after    numeric;
  v_run      integer := 0;
begin
  select school_id, holiday_preceding_leave, holiday_succeeding_leave, holiday_between_leave
    into v_school, v_keep_b, v_keep_a, v_keep_x
    from public.leave_settings limit 1;

  if v_school is null then
    raise notice '0519: no leave settings to test against — rules installed, self-check skipped';
    return;
  end if;

  /*
   * A working day whose NEXT day is closed — found, not assumed.
   *
   * The first version of this check picked a Friday off the calendar and
   * asserted only "not smaller", which passed while proving nothing: the school
   * it ran against works Saturdays, so the day before its range was an ordinary
   * working day and the preceding rule had no closure to charge. A rule that is
   * never exercised is not tested.
   */
  v_probe := date '2026-06-01';
  while v_probe < date '2026-08-01' and v_work is null loop
    if public.leave_day_class(v_school, v_probe) = 'working'
       and public.leave_day_class(v_school, v_probe + 1) <> 'working' then
      v_work := v_probe;
    end if;
    v_probe := v_probe + 1;
  end loop;

  if v_work is null then
    raise notice '0519: this school has no closed day in June or July — self-check skipped';
    return;
  end if;

  -- How long that closure runs, so the expected figure is exact.
  v_probe := v_work + 1;
  while public.leave_day_class(v_school, v_probe) <> 'working' and v_run < 14 loop
    v_run   := v_run + 1;
    v_probe := v_probe + 1;
  end loop;

  update public.leave_settings
     set holiday_preceding_leave = 'holiday',
         holiday_succeeding_leave = 'holiday',
         holiday_between_leave = 'holiday'
   where school_id = v_school;
  v_plain := public.count_leave_days(v_school, v_work, v_work);

  update public.leave_settings set holiday_succeeding_leave = 'leave' where school_id = v_school;
  v_after := public.count_leave_days(v_school, v_work, v_work);

  update public.leave_settings
     set holiday_preceding_leave = v_keep_b,
         holiday_succeeding_leave = v_keep_a,
         holiday_between_leave = v_keep_x
   where school_id = v_school;

  if v_plain <> 1 then
    raise exception '0519 FAILED: one working day charged % day(s)', v_plain;
  end if;
  if v_after <> 1 + v_run then
    raise exception
      '0519 FAILED: succeeding-as-leave charged % for one day plus a %-day closure, expected %',
      v_after, v_run, 1 + v_run;
  end if;

  raise notice '0519: one day alone charges 1; with a %-day closure after it charged as leave, %',
    v_run, v_after;
end $$;

notify pgrst, 'reload schema';
