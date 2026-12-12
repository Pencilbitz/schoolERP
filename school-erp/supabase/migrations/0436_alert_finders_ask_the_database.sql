-- =============================================================================
-- 0436 — the alert finders stop reading the first thousand rows.
--
-- ── What was wrong ─────────────────────────────────────────────────────────
-- Every finder in `/api/communication/alerts-dispatch` fetched rows and then
-- decided, in TypeScript, which of them mattered. `birthdaysOn` read every
-- active student in the school and compared month-and-day in Node.
-- `monthlyAttendance` read a whole month of the register and tallied it in a
-- Map. `continuousAbsence` read three weeks of it and counted runs by hand.
--
-- PostgREST returns at most a thousand rows. Measured against the load school
-- on 2026-09-17:
--
--   content-range: 0-999/8000
--
-- So the birthday finder at an eight-thousand-child school checked one
-- thousand birthdays — and because none of those queries carried an `order
-- by`, WHICH thousand was unspecified and free to differ between two calls an
-- hour apart. The attendance finders were worse: a month of register rows for
-- twenty-five thousand children is around half a million, of which a thousand
-- arrived, and each child's attendance percentage was computed from that and
-- sent to their family as fact.
--
-- Nothing reported this. A truncated read is a successful read; there is no
-- error, and a fold over the rows that came back cannot know about the ones
-- that did not. It has never fired in production because no real school has a
-- thousand students yet — 296 across the whole estate — which is exactly how a
-- defect survives to meet its first real school.
--
-- ── Why functions rather than pagination ───────────────────────────────────
-- Because `.range()` would fix the symptom and keep the disease: eight round
-- trips to fetch eight thousand children in order to discard 7,978 of them.
-- The question each finder is asking — "whose birthday is it", "who has been
-- away four days running", "what was each child's attendance last month" — is
-- a question the database can answer, and the answer is small. Asking it there
-- turns a half-million-row transfer into a few dozen rows.
--
-- ── Why not SECURITY DEFINER ───────────────────────────────────────────────
-- Same reasoning as 0433, and the same audit finding behind it. Each of these
-- takes a school id from its caller, and a definer function that trusts a
-- school id from its caller is precisely the hole the 2026-09-07 audit found
-- in the fee RPCs. These are granted to `service_role` alone — the sweeper's
-- own client, which already reads every school — and to nobody else, so there
-- is no boundary here to lie to.
--
-- ── Behaviour is preserved, including the odd parts ────────────────────────
-- These return exactly what the TypeScript returned, bug-for-bug where the bug
-- was a decision:
--   * a run is announced when it EQUALS the threshold, not when it exceeds it,
--     so a fortnight's absence is not re-announced every morning;
--   * `holiday` rows break an absence run (any status that is not `absent`
--     does) but are excluded from the monthly denominator;
--   * `late` counts as present in the monthly summary, because the child was
--     there;
--   * a child born on 29 February is greeted in leap years only. That was true
--     before this migration and is left true by it rather than fixed in
--     passing.
-- =============================================================================

/* -------------------------------------------------------------------------- */
/* Birthdays                                                                  */
/* -------------------------------------------------------------------------- */

create or replace function public.alerts_student_birthdays(
  p_school uuid,
  p_on     date
) returns table (id uuid, name text)
language sql
stable
set search_path to ''
as $$
  select s.id,
         pg_catalog.btrim(
           pg_catalog.concat_ws(' ', nullif(s.first_name, ''),
                                     nullif(s.last_name, '')))
    from public.students s
   where s.school_id = p_school
     and s.status = 'active'
     and s.dob is not null
     and pg_catalog.to_char(s.dob, 'MM-DD') = pg_catalog.to_char(p_on, 'MM-DD')
   order by s.id;
$$;

comment on function public.alerts_student_birthdays is
  'Children whose birthday falls on a date. Replaces a read of every active '
  'student in the school, which PostgREST truncated at 1,000 rows.';

create or replace function public.alerts_staff_birthdays(
  p_school uuid,
  p_on     date
) returns table (id uuid, name text)
language sql
stable
set search_path to ''
as $$
  select t.id,
         pg_catalog.btrim(
           pg_catalog.concat_ws(' ', nullif(t.first_name, ''),
                                     nullif(t.last_name, '')))
    from public.staff t
   where t.school_id = p_school
     and t.status = 'active'
     and t.dob is not null
     and pg_catalog.to_char(t.dob, 'MM-DD') = pg_catalog.to_char(p_on, 'MM-DD')
   order by t.id;
$$;

/* -------------------------------------------------------------------------- */
/* Continuous absence                                                         */
/* -------------------------------------------------------------------------- */

/**
 * Children absent every marked day in a run ending yesterday.
 *
 * The window is the same one the TypeScript used — `threshold * 3 + 7` days —
 * and it is a window, not a limit: enough marked days to be sure a run of
 * `threshold` is a run and not the start of the data. Days with no row are not
 * days; a weekend cannot break a run, which is the whole reason this is not a
 * calendar calculation.
 *
 * The leading run is `(first non-absent position) - 1`, or every row if the
 * child has been absent for the entire window — which is what the `coalesce`
 * says. `= p_threshold` rather than `>=`: see the header.
 */
create or replace function public.alerts_continuous_absence(
  p_school    uuid,
  p_threshold integer
) returns table (student_id uuid, days integer, student_name text)
language sql
stable
set search_path to ''
as $$
  with marked as (
    select a.student_id,
           a.status,
           pg_catalog.row_number() over (
             partition by a.student_id
             order by a.date desc, a.id desc
           ) as position
      from public.attendance a
     where a.school_id = p_school
       and a.date >= (current_date
                      - pg_catalog.make_interval(days => p_threshold * 3 + 7))::date
       and a.date <  current_date
  ),
  runs as (
    select m.student_id,
           coalesce(
             pg_catalog.min(m.position) filter (where m.status <> 'absent'),
             pg_catalog.max(m.position) + 1
           ) - 1 as days
      from marked m
     group by m.student_id
  )
  select r.student_id,
         r.days::integer,
         pg_catalog.btrim(
           pg_catalog.concat_ws(' ', nullif(s.first_name, ''),
                                     nullif(s.last_name, '')))
    from runs r
    join public.students s on s.id = r.student_id
   where r.days = p_threshold
   order by r.student_id;
$$;

comment on function public.alerts_continuous_absence is
  'Children whose unbroken absence reaches exactly the threshold. Replaces a '
  'read of three weeks of the whole register, truncated at 1,000 rows.';

/* -------------------------------------------------------------------------- */
/* Last month's register                                                      */
/* -------------------------------------------------------------------------- */

/**
 * One row per child, for a month given as 'YYYY-MM'.
 *
 * `holiday` is not a school day and is out of the denominator — counting it
 * would hand every family a percentage in the seventies and the office a
 * fortnight of phone calls. `late` is present, because the child was there.
 *
 * The month is bounded by a half-open range rather than by `'-01'` to `'-31'`,
 * which is what the TypeScript used and which quietly asks for the 31st of
 * February.
 */
create or replace function public.alerts_monthly_attendance(
  p_school uuid,
  p_month  text
) returns table (
  student_id   uuid,
  student_name text,
  present      integer,
  total        integer,
  percentage   integer
)
language sql
stable
set search_path to ''
as $$
  with tally as (
    select a.student_id,
           pg_catalog.count(*) filter (where a.status <> 'holiday') as total,
           pg_catalog.count(*) filter (where a.status in ('present', 'late')) as present
      from public.attendance a
     where a.school_id = p_school
       and a.date >= (p_month || '-01')::date
       and a.date <  ((p_month || '-01')::date + pg_catalog.make_interval(months => 1))::date
     group by a.student_id
  )
  select t.student_id,
         pg_catalog.btrim(
           pg_catalog.concat_ws(' ', nullif(s.first_name, ''),
                                     nullif(s.last_name, ''))),
         t.present::integer,
         t.total::integer,
         pg_catalog.round(100.0 * t.present / t.total)::integer
    from tally t
    join public.students s on s.id = t.student_id
   where t.total > 0
   order by t.student_id;
$$;

comment on function public.alerts_monthly_attendance is
  'Each child''s attendance for a month, computed in the database. Replaces a '
  'read of ~500,000 register rows at 25,000 students, truncated at 1,000.';

/* -------------------------------------------------------------------------- */
/* Paperwork                                                                  */
/* -------------------------------------------------------------------------- */

/**
 * Only rows the school has actually raised. A required type with no row at all
 * is a different fact — "nobody has asked for it yet" — and announcing it would
 * tell four hundred families about a checklist the office has not started.
 */
create or replace function public.alerts_student_documents_pending(
  p_school uuid
) returns table (id uuid, student_id uuid, student_name text, document text)
language sql
stable
set search_path to ''
as $$
  select d.id,
         d.student_id,
         pg_catalog.btrim(
           pg_catalog.concat_ws(' ', nullif(s.first_name, ''),
                                     nullif(s.last_name, ''))),
         d.name
    from public.student_documents d
    join public.students s on s.id = d.student_id
   where d.school_id = p_school
     and d.status = 'pending'
   order by d.id;
$$;

create or replace function public.alerts_admission_documents_pending(
  p_school uuid
) returns table (
  id             uuid,
  enquiry_id     uuid,
  student_name   text,
  contact        text,
  application_no text,
  document       text
)
language sql
stable
set search_path to ''
as $$
  select d.id,
         d.enquiry_id,
         coalesce(e.student_name, ''),
         coalesce(e.parent_name, ''),
         coalesce(e.application_no, e.enquiry_no, ''),
         d.name
    from public.admission_enquiry_documents d
    join public.admission_enquiries e on e.id = d.enquiry_id
   where d.school_id = p_school
     and d.status = 'pending'
   order by d.id;
$$;

/* -------------------------------------------------------------------------- */
/* Grants                                                                     */
/* -------------------------------------------------------------------------- */

revoke all on function public.alerts_student_birthdays(uuid, date)        from public;
revoke all on function public.alerts_staff_birthdays(uuid, date)          from public;
revoke all on function public.alerts_continuous_absence(uuid, integer)    from public;
revoke all on function public.alerts_monthly_attendance(uuid, text)       from public;
revoke all on function public.alerts_student_documents_pending(uuid)      from public;
revoke all on function public.alerts_admission_documents_pending(uuid)    from public;

grant execute on function public.alerts_student_birthdays(uuid, date)     to service_role;
grant execute on function public.alerts_staff_birthdays(uuid, date)       to service_role;
grant execute on function public.alerts_continuous_absence(uuid, integer) to service_role;
grant execute on function public.alerts_monthly_attendance(uuid, text)    to service_role;
grant execute on function public.alerts_student_documents_pending(uuid)   to service_role;
grant execute on function public.alerts_admission_documents_pending(uuid) to service_role;
