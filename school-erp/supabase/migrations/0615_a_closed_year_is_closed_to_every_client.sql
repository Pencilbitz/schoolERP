-- =============================================================================
-- 0615 — a closed year is closed to every client, not only to the browser
--
-- ── The defect ──────────────────────────────────────────────────────────────
-- A teacher switches the year chip to a session that closed eighteen months
-- ago, gets a live Save button on the phone, and keys attendance and marks into
-- it. The web never could; the database never minded.
--
-- `src/lib/academic-year.ts` holds the product's rule — `YEAR_LOCKED_PAGES`,
-- and `isYearLockedPage()` — and its own comment (lines 174-196) says plainly
-- that `requirePage` is the only place the lock is ENFORCED, and that
-- `requirePage` is reached only by a web server action. Nothing below it repeats
-- the question: `apply_tenant_rls` generates `school_id = current_school_id()
-- and can_access(page, …)` with no year term at all (0001_foundation.sql:164-185),
-- and the guards on the marks and attendance tables test the exam's or the
-- register's own status instead. So any client that writes straight to a table
-- or an RPC carries the lock itself or does not have it. The Flutter app did
-- not, for both the register and the marks board.
--
-- ── Where the refusal goes, and why it is derived and not listed ───────────
-- Here, on the tables themselves, as a BEFORE trigger — the one layer that does
-- not depend on which client is asking.
--
-- The answer is derived from `academic_sessions.is_active` alone. It is
-- deliberately NOT a second copy of `YEAR_LOCKED_PAGES`: that set is a list of
-- PAGE KEYS, this is a list of TABLES, and the handoff that asked for this said
-- the two must not be allowed to drift. A table is locked here because it is in
-- this migration's trigger list, and the only question asked of a row is "does
-- its session happen to be the one this school is standing in".
--
-- ── The three tables, and why these three first ────────────────────────────
--   * `attendance`        — carries `academic_session_id` itself.
--   * `exam_marks`        — reaches the year through `exams.academic_session_id`.
--   * `exam_remarks`      — the same, through the same column.
--
-- These are the records the app actually writes and the ones a closed year is
-- supposed to freeze. The fee, admission and student tables are the obvious
-- next candidates and are left alone on purpose: each has write paths (a
-- carry-forward, a promotion, a late receipt against last year's bill) whose
-- legitimacy is a separate question, and a backstop that refuses one of those
-- would be discovered as an outage rather than as a lock.
--
-- ── It cannot refuse anything the browser allows ───────────────────────────
-- That is the test this was written against, and it is what makes it safe to
-- apply. `isYearLockedPage` is true for `attendance` and for `exams`, so
-- `requirePage` already refuses a web write to either whenever a past year is
-- selected. A FUTURE year is no longer refused by the web — but `attendance`
-- carries `attendance_not_future` (`date <= current_date`) and an exam in a
-- session that has not begun has no marks to enter, so there is no legitimate
-- web write this trigger takes away. It states the existing rule one layer
-- lower; it does not invent a stricter one.
--
-- ── A null session is FILLED, not refused ──────────────────────────────────
-- `attendance.academic_session_id` is nullable (0008) and some rows carry null.
-- Refusing null would break the register for them; ignoring null would leave
-- the lock trivially avoidable by simply not sending the column. A BEFORE
-- trigger can do the third thing, which is the right one: stamp the active
-- session on it. A client that omits the year gets this year, which is what it
-- meant, and the dodge closes in the same line.
--
-- ── Why only INSERT and UPDATE, and not DELETE ─────────────────────────────
-- Because a row trigger fires on a CASCADE. `students` deletes its attendance
-- on cascade and `purge_school()` deletes whole tenants, so a BEFORE DELETE
-- arm would refuse the deletion of a student who has a closed year behind her
-- and would take the probe-school teardown with it. Erasing history is a
-- different act from re-writing it and wants a different answer; this migration
-- does not give it one.
--
-- ── Why a caller with no `auth.uid()` is exempt ────────────────────────────
-- Not as a loophole: as the boundary of what the defect is. The defect is a
-- SIGNED-IN person writing into a year the product calls history. A statement
-- with no `auth.uid()` is a migration, a psql session, or the service role —
-- which is this estate's own key, and is what `scripts/seed-running-school`
-- uses to build several years of fixtures on purpose (10-attendance.mjs writes
-- a register per session, past years included). Refusing those would make the
-- seeds unrunnable and would not close one hole, because every client this
-- migration is about holds a user JWT.
--
-- ── Before applying this ───────────────────────────────────────────────────
-- The verification block at the foot COUNTS the rows already in the database
-- that this rule would have refused, and prints them per table. It asserts
-- nothing about that number: a non-zero count is history, not a failure, and
-- the trigger is a BEFORE trigger that never looks at a row again once it is
-- written. It is printed so that whoever applies this knows what the estate
-- looks like rather than being assured.
-- =============================================================================

begin;

create or replace function public.refuse_a_write_outside_the_active_year()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_active  uuid;
  v_row     uuid;
  v_what    text;
  v_closed  text;
  v_current text;
begin
  /*
    Nobody is signed in: a migration, psql, or the service role. See the header
    — this rule is about a person writing into a closed year, and a statement
    with no caller is the estate's own machinery.
  */
  if (select auth.uid()) is null then
    return new;
  end if;

  select a.id, a.name
    into v_active, v_current
    from public.academic_sessions a
   where a.school_id = new.school_id
     and a.is_active
   limit 1;

  /*
    A school with no active session is not a school with everything closed. It
    is a school mid-setup, or one whose flag was never set, and refusing every
    register in it would take a tenant off the air over a configuration gap.
  */
  if v_active is null then
    return new;
  end if;

  if tg_table_name = 'attendance' then
    v_what := 'register';
    if new.academic_session_id is null then
      -- Filled rather than refused — see the header. This is also the only
      -- thing standing between the rule and a client that simply omits the
      -- column.
      new.academic_session_id := v_active;
      return new;
    end if;
    v_row := new.academic_session_id;
  else
    v_what := case tg_table_name
                when 'exam_marks'   then 'mark sheet'
                when 'exam_remarks' then 'remark'
                else tg_table_name
              end;
    select e.academic_session_id
      into v_row
      from public.exams e
     where e.id = new.exam_id;
  end if;

  if v_row is null or v_row = v_active then
    return new;
  end if;

  select a.name into v_closed
    from public.academic_sessions a
   where a.id = v_row;

  /*
    A sentence a person can read, naming both years — because the client that
    meets this is a phone whose year chip is pointing somewhere the user chose
    and has probably forgotten choosing. "Permission denied" would send them to
    the office; this sends them to the chip.
  */
  raise exception
    'The % for % is closed. % is the year this school is running, so switch back to it before saving.',
    v_what, coalesce(v_closed, 'that year'), coalesce(v_current, 'The current year')
    using errcode = '42501';
end $$;

comment on function public.refuse_a_write_outside_the_active_year() is
  'The year lock, one layer below requirePage. apply_tenant_rls generates no '
  'year term, so until 0615 a closed session''s register and marks were '
  'editable by any client that wrote straight to the table — which the Flutter '
  'app did. Exempt for a caller with no auth.uid() (migrations, seeds, the '
  'service role). Fills a null attendance session rather than refusing it.';

/*
  The triggers.

  `before insert or update`, never delete — a row trigger fires on a CASCADE and
  a DELETE arm would refuse deleting a student or purging a tenant.

  `for each row`, and the function is the same one for all three so the rule
  cannot be stated differently on one table than on another.
*/
drop trigger if exists trg_attendance_active_year on public.attendance;
create trigger trg_attendance_active_year
  before insert or update on public.attendance
  for each row execute function public.refuse_a_write_outside_the_active_year();

drop trigger if exists trg_exam_marks_active_year on public.exam_marks;
create trigger trg_exam_marks_active_year
  before insert or update on public.exam_marks
  for each row execute function public.refuse_a_write_outside_the_active_year();

drop trigger if exists trg_exam_remarks_active_year on public.exam_remarks;
create trigger trg_exam_remarks_active_year
  before insert or update on public.exam_remarks
  for each row execute function public.refuse_a_write_outside_the_active_year();

commit;

-- ── Verification ────────────────────────────────────────────────────────────
/*
 * Two halves: the DDL is asserted, the estate is reported.
 *
 * The behavioural half is not exercised here. Every branch turns on
 * `auth.uid()`, and the only honest way to drive it is a real signed-in client
 * against a real closed year — which is the app driver's job. What a mistake in
 * this file would look like IS checkable: a trigger missing from one of the
 * three tables, a DELETE arm sneaking in, or the function losing its definer
 * flag (it reads `academic_sessions`, which a teacher's own grants do not
 * admit, so as INVOKER it would resolve a null active session and wave
 * everything through — a lock that silently never locks).
 */
do $$
declare
  v_oid  oid := to_regprocedure('public.refuse_a_write_outside_the_active_year()');
  v_tbl  text;
  v_trg  text;
  v_n    bigint;
begin
  if v_oid is null then
    raise exception '0615: public.refuse_a_write_outside_the_active_year() is missing';
  end if;

  if not exists (select 1 from pg_proc where oid = v_oid and prosecdef) then
    raise exception '0615: the year-lock trigger function must be security definer — as '
                    'invoker it cannot read academic_sessions, would find no active '
                    'session, and would wave every write through';
  end if;

  for v_tbl, v_trg in
    select * from (values
      ('attendance',   'trg_attendance_active_year'),
      ('exam_marks',   'trg_exam_marks_active_year'),
      ('exam_remarks', 'trg_exam_remarks_active_year')
    ) as t(tbl, trg)
  loop
    if not exists (
      select 1
        from pg_trigger g
       where g.tgrelid = ('public.' || v_tbl)::regclass
         and g.tgname = v_trg
         and not g.tgisinternal
    ) then
      raise exception '0615: % has no year lock', v_tbl;
    end if;

    -- 4 = INSERT, 16 = UPDATE, 8 = DELETE in pg_trigger.tgtype.
    if exists (
      select 1 from pg_trigger g
       where g.tgrelid = ('public.' || v_tbl)::regclass
         and g.tgname = v_trg
         and (g.tgtype & 8) <> 0
    ) then
      raise exception '0615: %''s year lock fires on DELETE — a cascade from students '
                      'or purge_school() would then be refused', v_tbl;
    end if;
  end loop;

  -- ── What the estate already holds ──
  -- Reported, never asserted. These rows are history and the trigger will never
  -- look at them again; the count is here so that applying this is not done
  -- blind.
  select count(*) into v_n
    from public.attendance a
    join public.academic_sessions s on s.id = a.academic_session_id
   where not s.is_active;
  raise notice '0615: % attendance rows sit in a session that is not their school''s active one', v_n;

  select count(*) into v_n
    from public.exam_marks m
    join public.exams e on e.id = m.exam_id
    join public.academic_sessions s on s.id = e.academic_session_id
   where not s.is_active;
  raise notice '0615: % exam marks sit behind a closed year', v_n;

  select count(*) into v_n
    from public.exam_remarks r
    join public.exams e on e.id = r.exam_id
    join public.academic_sessions s on s.id = e.academic_session_id
   where not s.is_active;
  raise notice '0615: % exam remarks sit behind a closed year', v_n;

  select count(*) into v_n from public.attendance where academic_session_id is null;
  raise notice '0615: % attendance rows carry no session at all — new ones will be stamped with the active year', v_n;

  raise notice '0615 ok — the year lock is below the browser now';
end $$;

notify pgrst, 'reload schema';
