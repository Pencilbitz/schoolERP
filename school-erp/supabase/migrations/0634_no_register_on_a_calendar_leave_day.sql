-- =============================================================================
-- 0634 — a class on leave on the school calendar has no register that day
--
-- ── The rule ────────────────────────────────────────────────────────────────
-- A leave on the school calendar (`holidays.closes_school`) is a day off for
-- the people it names: the whole school when it names nobody, otherwise the
-- classes in `holiday_classes`. Until now the children's register never asked
-- the calendar anything — a working day was simply a day somebody marked — so
-- a teacher could take attendance for Class 1 on the day the calendar sent
-- Class 1 home, and the child's percentage counted a day the school had closed.
--
-- The web now refuses that in its own actions (`src/features/calendar/
-- class-leave.ts`, used by the register's save, "close the day", the bulk
-- upload and the dashboard). This is the same rule one layer lower, for the
-- writer that never comes through those actions: the Flutter register, which
-- upserts straight into `public.attendance`.
--
-- ── What counts as a mark ───────────────────────────────────────────────────
-- `present`, `late` and `absent` — the three that say the register was taken.
-- Left alone, on purpose:
--   * `holiday`  — the day off itself ("Declare a holiday", 0612). Writing it on
--                  a leave day is agreeing with the calendar, not taking a register.
--   * `leave`    — an approved leave application (0093 `decide_student_leave`).
--                  That is the family's request, decided by the office; it is
--                  not a register and must not fail because the class is also off.
--   * `source = 'device'` — a biometric punch. A punch is a fact the gate
--                  recorded, not a mark anybody keyed, and a child who comes in
--                  for an extra class on a leave day did come in.
-- `status` is read AFTER 0627's guard has turned a school's own status name
-- into what it counts as — see the trigger's name below.
--
-- ── An UPDATE that does not change the mark is not a new mark ───────────────
-- Leave can be added to the calendar after a day was marked (the calendar
-- leaves those rows where they are, and the register says "Declare a holiday"
-- converts them). An update that keeps the same status on the same date — a
-- class rename carried onto old rows, a remark corrected, `updated_at` touched —
-- is not taking a register on a leave day, and refusing it would turn a rename
-- into an outage. Only an insert, or an update that changes the status or the
-- date, is asked.
--
-- ── Matching a register to the calendar ─────────────────────────────────────
-- The register files a day under a class NAME and a year; the calendar names
-- classes by id. The match is the name, trimmed and case-folded, among the
-- classes of the register's year — exactly what `calendarLeaveBetween` does,
-- so the phone and the web refuse the same days. A leave naming only
-- departments is about staff and covers no register.
--
-- ── Who is exempt ───────────────────────────────────────────────────────────
-- A statement with no `auth.uid()`: migrations, psql, the service role and the
-- seeds — the same boundary as 0615, for the same reason.
--
-- ── Why security definer ────────────────────────────────────────────────────
-- It reads `holidays`, `holiday_classes` and `classes` for any caller who can
-- write a register. A teacher's own grants may not reach all three; as INVOKER
-- the lookup would quietly find nothing and wave every mark through.
--
-- ── Before applying this ───────────────────────────────────────────────────
-- The verification block at the foot asserts the DDL and REPORTS (asserts
-- nothing about) how many marks already sit on leave days in the last year.
-- Those rows were legal when written and stay as they are: this is a BEFORE
-- trigger and never looks at a row again once it is written.
-- =============================================================================

begin;

create or replace function public.refuse_a_mark_on_a_calendar_leave_day()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_name  text;
  v_whole boolean;
  v_day   text;
  v_class text;
begin
  -- Nobody signed in: migrations, psql, the service role, the seeds.
  if (select auth.uid()) is null then
    return new;
  end if;

  -- Not a register mark: the day off itself, an approved leave, a punch.
  if new.status not in ('present', 'late', 'absent') or new.source = 'device' then
    return new;
  end if;

  -- The same mark on the same day, carried through a rename or a remark edit.
  if tg_op = 'UPDATE'
     and new.status is not distinct from old.status
     and new.date = old.date then
    return new;
  end if;

  select h.name, h.is_school_wide
    into v_name, v_whole
    from public.holidays h
   where h.school_id = new.school_id
     and h.closes_school is true
     and new.date between h.start_date and h.end_date
     and (
       h.is_school_wide
       or exists (
         select 1
           from public.holiday_classes hc
           join public.classes c on c.id = hc.class_id
          where hc.holiday_id = h.id
            and new.class_name is not null
            and lower(btrim(c.name)) = lower(btrim(new.class_name))
            and (new.academic_session_id is null
                 or c.academic_session_id = new.academic_session_id)
       )
     )
   -- Whole-school leave first: it is the answer whatever else is on.
   order by h.is_school_wide desc, h.start_date, h.name
   limit 1;

  if v_name is null then
    return new;
  end if;

  /*
    The sentence `registerLeaveRefusal` writes in class-leave.ts, word for word,
    with the date as the web formats it ("03 Dec 2026"). The phone shows the
    message as it is, so it says what to do about it.
  */
  v_day := to_char(new.date, 'DD Mon YYYY');
  v_class := btrim(new.class_name);
  if v_whole then
    raise exception
      '% is a leave day on the school calendar (%), so attendance is not taken. To take it, change that leave on the calendar.',
      v_day, v_name
      using errcode = '42501';
  end if;
  raise exception
    '% is on leave on % on the school calendar (%), so attendance is not taken for it. To take it, take % off that leave on the calendar.',
    v_class, v_day, v_name, v_class
    using errcode = '42501';
end $$;

comment on function public.refuse_a_mark_on_a_calendar_leave_day() is
  'No register on a calendar leave day (0634): refuses present/late/absent for a '
  'class the school calendar has on leave (closes_school, whole school or via '
  'holiday_classes, matched by class name within the register''s year). Exempt: '
  'no auth.uid(), status holiday/leave, source device, and an UPDATE that keeps '
  'the same status on the same date. The web asks the same question in '
  'src/features/calendar/class-leave.ts.';

/*
  The trigger.

  Named to sort AFTER `trg_attendance_status_type` (0627) and
  `trg_attendance_active_year` (0615). Postgres fires BEFORE triggers on one
  event in name order, and this one has to see the row as those two leave it:
  the school's own status name already resolved into `status`, and a missing
  year already filled in. A name before them would judge a status the guard is
  about to overwrite.

  `before insert or update`, never delete — a row trigger fires on a CASCADE.
*/
drop trigger if exists trg_attendance_upon_calendar_leave on public.attendance;
create trigger trg_attendance_upon_calendar_leave
  before insert or update on public.attendance
  for each row execute function public.refuse_a_mark_on_a_calendar_leave_day();

commit;

-- ── Verification ────────────────────────────────────────────────────────────
do $$
declare
  v_oid oid := to_regprocedure('public.refuse_a_mark_on_a_calendar_leave_day()');
  v_n   bigint;
begin
  if v_oid is null then
    raise exception '0634: public.refuse_a_mark_on_a_calendar_leave_day() is missing';
  end if;

  if not exists (select 1 from pg_proc where oid = v_oid and prosecdef) then
    raise exception '0634: the leave-day trigger function must be security definer — as '
                    'invoker it may not read the calendar and would wave every mark through';
  end if;

  if not exists (
    select 1 from pg_trigger g
     where g.tgrelid = 'public.attendance'::regclass
       and g.tgname = 'trg_attendance_upon_calendar_leave'
       and not g.tgisinternal
  ) then
    raise exception '0634: public.attendance has no leave-day trigger';
  end if;

  -- 8 = DELETE in pg_trigger.tgtype.
  if exists (
    select 1 from pg_trigger g
     where g.tgrelid = 'public.attendance'::regclass
       and g.tgname = 'trg_attendance_upon_calendar_leave'
       and (g.tgtype & 8) <> 0
  ) then
    raise exception '0634: the leave-day trigger fires on DELETE — a cascade from students '
                    'or purge_school() would then be refused';
  end if;

  -- The order the header depends on.
  if exists (
    select 1 from pg_trigger g
     where g.tgrelid = 'public.attendance'::regclass
       and not g.tgisinternal
       and g.tgname in ('trg_attendance_status_type', 'trg_attendance_active_year')
       and g.tgname > 'trg_attendance_upon_calendar_leave'
  ) then
    raise exception '0634: the leave-day trigger would fire before the status or year guard';
  end if;

  -- Reported, not asserted: marks already on a leave day in the last year.
  select count(*)
    into v_n
    from public.attendance a
   where a.date >= current_date - 365
     and a.status in ('present', 'late', 'absent')
     and coalesce(a.source, 'manual') <> 'device'
     and exists (
       select 1
         from public.holidays h
        where h.school_id = a.school_id
          and h.closes_school is true
          and a.date between h.start_date and h.end_date
          and (
            h.is_school_wide
            or exists (
              select 1
                from public.holiday_classes hc
                join public.classes c on c.id = hc.class_id
               where hc.holiday_id = h.id
                 and lower(btrim(c.name)) = lower(btrim(a.class_name))
                 and (a.academic_session_id is null
                      or c.academic_session_id = a.academic_session_id)
            )
          )
     );

  raise notice '0634: in place. % mark(s) from the last year already sit on a calendar '
               'leave day; they stay as they are — "Declare a holiday" on that day '
               'converts them.', v_n;
end $$;
