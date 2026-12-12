-- 0342 — `my_children()` returned one child once per school the login parents in
--
-- ── The defect ─────────────────────────────────────────────────────────────
-- The child list is built by joining `students` to the caller's `guardians` row
-- to pick up the relation ("mother", "father", "guardian") and the primary flag.
-- That join was written as
--
--     left join public.guardians g
--            on g.profile_id = (select auth.uid()) and g.is_active
--
-- with no predicate tying `g` to the school the student belongs to. `guardians`
-- is a per-tenant table — one row per school a person parents in — so since 0197
-- made one account a parent at more than one school, this join has matched EVERY
-- one of those rows and multiplied each child by the number of them.
--
-- Observed on `admin@gmail.com`, which holds guardian rows in GREEN, OAK and
-- DEMO01: opening the portal on any one of the three showed **one** child listed
-- three times, the hero read "One of your 3 children", and all three rows in the
-- "Your 3 children" panel carried the "Showing" badge — because all three WERE
-- the same student id.
--
-- ── Why `relation` was wrong too, and not merely duplicated ────────────────
-- `guardian_students` is joined on `gs.guardian_id = g.id`, so on the two
-- fan-out rows it found nothing and `gs.relation` came back null — which
-- `coalesce(gs.relation, 'self')` then reports as **'self'**, i.e. the child
-- is their own guardian. Which of the three rows a caller saw was down to row
-- order, so a mother could read as "self" on a page that names the relation.
--
-- ── The fix ────────────────────────────────────────────────────────────────
-- `and g.school_id = s.school_id`. A guardian row describes a relationship
-- inside one tenant, and the only row that can describe THIS student is the one
-- from the same school. Scoping to the student rather than to
-- `current_school_id()` says that directly, and stays correct if this function
-- is ever asked for more than the current school.
--
-- Not a security hole: the WHERE clause already confined the rows to
-- `iam.guardian_student_ids()` AND `current_school_id()`, so no child of another
-- family or another tenant was ever returned. What leaked across the boundary
-- was the JOIN's row count, not its contents.
--
-- Related: 0320 removed a different duplication in the same list (one row per
-- academic year). This is the second, and they were independent.

create or replace function public.my_children()
returns table (
  id uuid, first_name text, last_name text, admission_no text,
  class_name text, section text, section_id uuid, class_id uuid,
  photo_url text, roll_no integer, relation text, is_primary boolean,
  academic_session_id uuid, session_name text, session_start date,
  is_current_session boolean, is_closed boolean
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
    -- `g.school_id = s.school_id` is the fix. Without it a login holding
    -- guardian rows in N schools multiplied every child by N.
    left join public.guardians g
           on g.profile_id = (select auth.uid())
          and g.is_active
          and g.school_id = s.school_id
    left join public.guardian_students gs
           on gs.guardian_id = g.id and gs.student_id = s.id
   where s.id = any ((select iam.guardian_student_ids())::uuid[])
     and s.school_id = (select public.current_school_id())
   -- Newest year first, so a portal with no stored preference opens on the year
   -- a family is actually living in rather than the alphabetically first one.
   order by ases.start_date desc nulls last, s.first_name
$$;

comment on function public.my_children() is
  'The caller''s children in the current school, one row each. The guardians '
  'join is scoped to the student''s own school — `guardians` is per-tenant, and '
  'without that predicate a login parenting at several schools got every child '
  'back once per school, with `relation` falling through to ''self'' on the '
  'spurious rows (0342).';
