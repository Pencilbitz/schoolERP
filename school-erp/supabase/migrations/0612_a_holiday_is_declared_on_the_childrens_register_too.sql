-- =============================================================================
-- 0612 — a holiday is declared on the children's register too
--
-- ── What was missing ────────────────────────────────────────────────────────
-- `holiday` has been a real attendance status since 0008. Every reader knows
-- it: the monthly register prints `H` and counts a "Holidays marked" stat,
-- `attendance_month_facts` excludes it from every percentage, the punch trigger
-- in 0086 refuses to overturn it because it is "the school's own statement",
-- and `MARK_TONE.holiday` has a colour waiting for it on the marking screen.
--
-- Nothing could write one. The staffroom got `markStaffHoliday` and the
-- children's register got nothing, so a school that shut for Deepavali had two
-- options: leave the day unmarked — which reads as "nobody got round to it",
-- the state the month grid paints in grey and the close-the-day sweep is
-- waiting to turn into absences — or mark sixty children present on a day the
-- gates were locked. Both are lies, and the second one is the one that reaches
-- a parent's attendance percentage.
--
-- ── Why a function and not a loop in the action ─────────────────────────────
-- Because the rules are `close_attendance_day`'s rules, and that function
-- already carries them correctly: the school comes from the session rather
-- than the caller, a future date is refused, promotion copies are excluded,
-- and a child admitted in November gets no row for a holiday in October. Doing
-- it in TypeScript would mean re-deriving all four, plus paging `students`
-- past PostgREST's 1,000-row ceiling and chunking the upsert — three new ways
-- to be quietly wrong about a whole school at once.
--
-- ── Why this one UPDATES where the close DOES NOTHING ───────────────────────
-- `close_attendance_day` is answering for silence, so a row that already
-- exists is an answer and it steps back. A holiday is the opposite claim: the
-- office is stating the school was shut, and a register somebody filled in
-- that morning before the announcement is exactly what needs correcting. So an
-- existing hand-marked row is overwritten.
--
-- What it will not overwrite is a row a terminal wrote. `punches > 0` means
-- the hardware saw that child come in, and 0085's direction of trust is not
-- negotiable: the office does not get to tell a device it was wrong. Their day
-- stays as it is, which is also the only record that somebody was here on a
-- holiday. `markStaffHoliday` draws the line in the same place.
--
-- The remark is deliberately left alone. It is a sentence a teacher wrote
-- about a child, and silently deleting authored text to tidy up a status is
-- not this function's business — it is also the only remaining trace of what
-- the day said before the holiday was declared.
-- =============================================================================

begin;

create or replace function public.mark_attendance_holiday(
  p_date        date,
  p_class_name  text default null,
  p_section     text default null,
  p_session_id  uuid default null
)
returns integer language plpgsql security invoker set search_path = '' as $$
declare
  v_school uuid := public.current_school_id();
  v_count  integer;
begin
  if v_school is null then
    raise exception 'No school in context';
  end if;
  -- The same refusal, and the same timezone, as the close. A holiday is a
  -- statement about a day that has happened; next Tuesday belongs on the
  -- school calendar, not in the register.
  if p_date > (now() at time zone 'Asia/Kolkata')::date then
    raise exception 'A day cannot be marked a holiday before it has happened';
  end if;

  insert into public.attendance as a
    (school_id, academic_session_id, student_id, class_name, section, date, status, source, marked_by)
  select s.school_id, s.academic_session_id, s.id, s.class_name, s.section,
         p_date, 'holiday', 'manual', auth.uid()
    from public.students s
   where s.school_id = v_school
     and s.status = 'active'
     and s.promoted = false
     and (p_class_name is null or s.class_name = p_class_name)
     and (p_section is null or s.section = p_section)
     -- 0546's lesson: `class_name` is a string, so a school past its first
     -- year has two UKGs under one name. Without this, declaring a holiday
     -- would file one in next year's register too.
     and (p_session_id is null or s.academic_session_id = p_session_id)
     and (s.date_of_admission is null or s.date_of_admission <= p_date)
  on conflict (student_id, date) do update
     set status     = 'holiday',
         marked_by  = auth.uid(),
         source     = 'manual',
         updated_at = now()
   -- Skipped, not overwritten: a terminal saw this child. `row_count` counts
   -- only the rows actually written, so the caller's number stays honest.
   where a.punches = 0;

  get diagnostics v_count = row_count;
  return v_count;
end $$;

grant execute on function public.mark_attendance_holiday(date, text, text, uuid) to authenticated;

-- -----------------------------------------------------------------------------
-- Self-verification — one candidate, and it takes the year.
--
-- 0178's failure mode, restated because it is cheap to check and invisible
-- until a live screen answers PGRST203: a defaulted parameter creates a second
-- function rather than replacing the first, and PostgREST refuses to choose.
-- -----------------------------------------------------------------------------

do $$
declare
  v_n int;
begin
  select count(*) into v_n
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname = 'mark_attendance_holiday';
  if v_n <> 1 then
    raise exception '0612: mark_attendance_holiday has % overload(s), expected exactly 1.', v_n;
  end if;

  if not exists (
    select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.proname = 'mark_attendance_holiday'
       and 'p_session_id' = any (p.proargnames)
  ) then
    raise exception '0612: mark_attendance_holiday does not take p_session_id.';
  end if;

  -- SECURITY INVOKER is the whole tenancy defence here: the function writes to
  -- `attendance`, and it is RLS on that table — not a check inside the body —
  -- that keeps one school out of another's register.
  if exists (
    select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.proname = 'mark_attendance_holiday'
       and p.prosecdef
  ) then
    raise exception '0612: mark_attendance_holiday must be SECURITY INVOKER.';
  end if;
end;
$$;

commit;

-- PostgREST caches the signatures it will accept; a new function is unknown to
-- it until it reloads.
notify pgrst, 'reload schema';
