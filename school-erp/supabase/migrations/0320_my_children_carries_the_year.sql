-- =============================================================================
-- 0317 — A CHILD HAS A ROW PER YEAR, AND THE PORTAL COULD NOT SEE IT.
--
-- ── The bug this fixes, before the feature it enables ──────────────────────
-- A promotion (0118) does not move a student forward; it COPIES them into a new
-- `students` row under the new session, carrying the guardian links with them.
-- So a child at the school for three years is three rows sharing one admission
-- number, and a parent is linked to all three.
--
-- `my_children()` returns every linked row and says nothing about which year
-- each belongs to. The portal's child switcher therefore lists "Nitya Agarwal"
-- once per year she has been enrolled, with identical names, identical photos
-- and no way to tell them apart — and the portal opens on whichever one sorted
-- first, which is not necessarily this year's. On DEMO today that is two
-- indistinguishable entries for one child.
--
-- ── What the year actually scopes ──────────────────────────────────────────
-- Everything. Attendance rows, fee allocations, marks, leave requests and bus
-- assignments are all keyed on `student_id`, and a student_id IS year-specific.
-- So "show me last year" needs no new filter on any of those screens: it is the
-- act of pointing the portal at the previous year's row. That is the whole
-- design, and it is why this migration only has to add columns.
--
-- ── Drop, not replace ──────────────────────────────────────────────────────
-- The return type changes, and Postgres refuses `create or replace` across a
-- different `returns table (...)`. Nothing but the portal calls this.
-- =============================================================================

drop function if exists public.my_children();

create or replace function public.my_children()
returns table (
  id                  uuid,
  first_name          text,
  last_name           text,
  admission_no        text,
  class_name          text,
  section             text,
  section_id          uuid,
  class_id            uuid,
  photo_url           text,
  roll_no             int,
  relation            text,
  is_primary          boolean,
  academic_session_id uuid,
  session_name        text,
  session_start       date,
  /** True for the school's CURRENT session — what the portal opens on. */
  is_current_session  boolean,
  /**
   * The row is last year's history.
   *
   * `promoted` is set on the row a child was promoted OUT of, so it is the
   * honest "this is a closed record" flag — and it is not the same question as
   * `is_current_session`, because a school that has rolled its active session
   * forward before promoting anybody has rows that are neither.
   */
  is_closed           boolean
)
language sql stable security definer set search_path = '' as $$
  select s.id, s.first_name, s.last_name, s.admission_no,
         s.class_name, s.section, s.section_id, s.class_id,
         s.photo_url, s.roll_no,
         coalesce(gs.relation, 'self'),
         coalesce(gs.is_primary, true),
         s.academic_session_id,
         ases.name,
         ases.start_date,
         coalesce(ases.is_active, false),
         s.promoted
    from public.students s
    left join public.academic_sessions ases
           on ases.id = s.academic_session_id
    left join public.guardians g
           on g.profile_id = (select auth.uid()) and g.is_active
    left join public.guardian_students gs
           on gs.guardian_id = g.id and gs.student_id = s.id
   where s.id = any ((select iam.guardian_student_ids())::uuid[])
     and s.school_id = (select public.current_school_id())
   -- Newest year first, so a portal with no stored preference opens on the year
   -- a family is actually living in rather than the alphabetically first one.
   order by ases.start_date desc nulls last, s.first_name
$$;

comment on function public.my_children() is
  'The children behind the signed-in portal login, one row per child PER '
  'ACADEMIC YEAR — a promotion copies the student row and its guardian links, '
  'so the portal must group by admission number and scope by session. Definer, '
  'but it can only ever return rows iam.guardian_student_ids() already admits, '
  'which is empty for everybody who is not a parent or a student.';

grant execute on function public.my_children() to authenticated;
