-- 0319 — the parent portal's notice board, which could never show anything.
--
-- `/parent/notices` reads `communications`, and the SELECT policy on that table
-- delegates the family arm of the decision to `notice_visible_to_me()`. That
-- function resolved its subject with `iam.current_student_id()`:
--
--     select s.id from public.students s
--      where s.profile_id = (select auth.uid()) and s.promoted = false
--
-- which is the STUDENT portal's identity — a `students` row pointing at the
-- signed-in profile. A guardian login has no such row: a parent is joined to
-- their children through `guardian_students`, never through `students.profile_id`.
-- So the `exists (...)` found nothing, every audience arm went unevaluated, and
-- the function returned false for every notice in every school.
--
-- The consequence is not a narrowed board but an empty one. No parent, in any
-- tenant, on any school's data, has ever been able to see a notice — the page
-- has only ever rendered "Nothing on the board", including for notices the
-- school explicitly addressed to `parents`. Verified on DEMO 2026-09-05: four
-- sent communications, a parent login reading zero rows.
--
-- ── The fix ────────────────────────────────────────────────────────────────
-- `iam.guardian_student_ids()` already answers exactly the right question. It
-- returns the children a guardian is linked to UNION the student's own row, so
-- swapping it in widens the function to families without narrowing it for
-- students — a student login keeps resolving to itself through the second arm.
--
-- A parent with several children sees a class notice if it is addressed to ANY
-- of them, which is what `= any(...)` gives and what a family expects: the board
-- does not change when the child switcher does, because a notice is the
-- school's, not a child's.
--
-- Staff are untouched. Their arms of `communications_select` sit beside this one
-- in an OR and never enter this function.

create or replace function public.notice_visible_to_me(
  p_channel text,
  p_status text,
  p_audience text,
  p_class_id uuid,
  p_section_id uuid
)
returns boolean
language sql
stable
security definer
set search_path to ''
as $$
  select
    -- A draft is not a notice yet, and a push campaign is not a board item.
    p_channel = 'notice'
    and p_status = 'sent'
    and exists (
      select 1
        from public.students s
       -- Called plainly, not wrapped in `(select ...)`. That wrapper is the
       -- policy-body idiom for forcing an InitPlan; here it only makes the
       -- parser read `any (subquery)` — rows OF uuid[] — which does not
       -- typecheck against a uuid. Inside a `stable` function body there is
       -- nothing to hoist anyway.
       where s.id = any (iam.guardian_student_ids())
         and case p_audience
               when 'all'      then true
               when 'students' then true
               when 'parents'  then true
               -- Staff notices are for staff. Neither a pupil nor a parent is one.
               when 'staff'    then false
               when 'class'    then s.class_id = p_class_id
                                    and (p_section_id is null or s.section_id = p_section_id)
               else false
             end
    )
$$;

comment on function public.notice_visible_to_me(text, text, text, uuid, uuid) is
  'Whether the signed-in family may see this board item. Resolves the subject '
  'through iam.guardian_student_ids(), which covers a student''s own row AND a '
  'guardian''s children — the older iam.current_student_id() covered only the '
  'former, which left every parent with a permanently empty notice board.';

-- ── Proof, as far as a migration can give it ───────────────────────────────
-- This block runs as the owner, for whom `auth.uid()` is null, so it cannot
-- test the policy end to end — see scripts/ci/parent-portal.mjs for the check
-- that signs in. What it CAN assert is that the function no longer mentions the
-- student-only resolver, which is the specific defect being closed.
do $$
begin
  if pg_get_functiondef('public.notice_visible_to_me(text,text,text,uuid,uuid)'::regprocedure)
     like '%current_student_id%' then
    raise exception 'notice_visible_to_me still resolves its subject the student-only way';
  end if;

  if pg_get_functiondef('public.notice_visible_to_me(text,text,text,uuid,uuid)'::regprocedure)
     not like '%guardian_student_ids%' then
    raise exception 'notice_visible_to_me does not consult the guardian link';
  end if;
end $$;
