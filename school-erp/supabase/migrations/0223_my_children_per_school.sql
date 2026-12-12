-- =============================================================================
-- 0223 — the child switcher, for a parent who has children at two schools.
--
-- ── What 0222 exposed ──────────────────────────────────────────────────────
-- `my_children()` joins the caller's guardian row to find the RELATION each
-- child stands in ("mother", "guardian"):
--
--     left join public.guardians g
--            on g.profile_id = (select auth.uid()) and g.is_active
--
-- Unqualified by school. That was exact while `idx_guardians_profile` allowed a
-- person exactly one guardian row anywhere; 0222 allows one per school, and the
-- join now matches every one of them. It is `security definer`, so RLS does not
-- narrow it back down.
--
-- The result is not a wrong child — the WHERE clause still admits only this
-- school's students, and only ones this person is attached to. It is the same
-- child TWICE: once through the guardian row that really is attached to them,
-- carrying "Mother", and once through the other school's row, where the
-- `guardian_students` join finds nothing and `coalesce` reports 'self'. A
-- parent of one child at each of two schools would open the portal to a
-- switcher offering the same name twice, one of them claiming to be the child.
--
-- ── The fix ────────────────────────────────────────────────────────────────
-- Join the guardian row belonging to the SAME school as the student. Against
-- `s.school_id` rather than `current_school_id()`, which is the same set given
-- the WHERE clause below and does not depend on it staying that way.
--
-- Nothing changes for a parent at one school: there was one row to match then,
-- and it is the matching one now.
-- =============================================================================

create or replace function public.my_children()
returns table (
  id          uuid,
  first_name  text,
  last_name   text,
  admission_no text,
  class_name  text,
  section     text,
  section_id  uuid,
  class_id    uuid,
  photo_url   text,
  roll_no     integer,
  relation    text,
  is_primary  boolean
)
language sql
stable
security definer
set search_path to ''
as $$
  select s.id, s.first_name, s.last_name, s.admission_no,
         s.class_name, s.section, s.section_id, s.class_id,
         s.photo_url, s.roll_no,
         coalesce(gs.relation, 'self'),
         coalesce(gs.is_primary, true)
    from public.students s
    left join public.guardians g
           on g.profile_id = (select auth.uid())
          and g.is_active
          and g.school_id = s.school_id
    left join public.guardian_students gs
           on gs.guardian_id = g.id and gs.student_id = s.id
   where s.id = any ((select iam.guardian_student_ids())::uuid[])
     and s.school_id = (select public.current_school_id())
   order by s.first_name
$$;

grant execute on function public.my_children() to authenticated;
