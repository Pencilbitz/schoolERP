-- =============================================================================
-- 0141 — THE CARD A FAMILY SEES.
--
-- 0140 stamped the design onto the publication. This is what lets the portal
-- actually RENDER that design for one child, and it exists because of a
-- specific trap.
--
-- ── The trap ──────────────────────────────────────────────────────────────
-- The obvious way to give a family a report card is to compute one for them:
-- add up the subjects, work out a percentage, look up a grade. `/parent/results`
-- already did exactly that, in TypeScript, and it was wrong in three ways a
-- parent would notice — it counted co-scholastic subjects into the total, it
-- ignored grace marks, and it knew nothing of the school's pass rules. So the
-- percentage on the portal and the percentage on the printed card could differ
-- for the same child on the same day, and both were produced by this product.
--
-- 0106 settled that argument once: `exam_results` owns the arithmetic. 0140 gave
-- families a doorway onto it (`my_child_result_summary`). What was still missing
-- is the per-subject detail a CARD needs and a list does not — each subject's
-- own grading scale, its pass mark, and whether it counts toward the total.
--
-- ── Why the grade letters are still worked out in TypeScript ──────────────
-- Because they already are, for the printed card, and a second implementation
-- in SQL would be the same failure one level down: two definitions of "which
-- band is 78 percent in" that agree until somebody edits one. These functions
-- hand the family the same INPUTS the staff path reads — the bands, the scale
-- on each subject — and one function in `report-card-print.ts` turns inputs
-- into letters for both audiences.
--
-- Everything here re-applies the same three gates as `my_child_results`: this
-- child is mine, my role may open Results, and the school has released this
-- exam — where released now also means the clock has reached 0140's release
-- time.
-- =============================================================================

/* -------------------------------------------------------------------------- */
/* 1. One child's lines, with what a card needs to draw them                  */
/* -------------------------------------------------------------------------- */

create or replace function public.my_child_result_lines(p_student_id uuid, p_exam_id uuid)
returns table (
  subject        text,
  sort_order     int,
  max_marks      numeric,
  marks_obtained numeric,
  is_absent      boolean,
  pass_marks     numeric,
  /**
   * Whether this subject counts toward the total. The mapping may override what
   * the subject says; without one, `subjects.is_graded` decides, as it has
   * since 0015. Same precedence as the printed card, deliberately.
   */
  graded         boolean,
  /** The scale this subject's grade is read on. Null means the default. */
  scale_id       uuid
)
language sql stable security definer set search_path = '' as $$
  select
    coalesce(mapped.name, direct.name, 'Subject'),
    coalesce(map.sort_order, cs.sort_order, 0),
    m.max_marks,
    m.marks_obtained,
    m.is_absent,
    m.pass_marks,
    coalesce(map.counts_to_total, mapped.is_graded, direct.is_graded, true),
    map.grade_scale_id
  from public.exam_marks m
  left join public.exam_subject_maps map on map.id = m.subject_map_id
  left join public.class_subjects map_cs on map_cs.id = map.class_subject_id
  left join public.subjects mapped on mapped.id = map_cs.subject_id
  left join public.class_subjects cs on cs.id = m.class_subject_id
  left join public.subjects direct on direct.id = cs.subject_id
  where m.student_id = p_student_id
    and m.exam_id = p_exam_id
    and m.school_id = (select public.current_school_id())
    and p_student_id = any ((select iam.guardian_student_ids())::uuid[])
    and (select public.can_access('parent_results', false))
    and (select public.exam_result_published(m.exam_id, m.student_id))
  order by 2, 1
$$;

revoke all on function public.my_child_result_lines(uuid, uuid) from public, anon;
grant execute on function public.my_child_result_lines(uuid, uuid) to authenticated;

comment on function public.my_child_result_lines(uuid, uuid) is
  'One child''s published marks with the three things a report card needs and a '
  'list does not: the subject''s grading scale, its pass mark, and whether it '
  'counts toward the total. Same three gates as my_child_results().';

/* -------------------------------------------------------------------------- */
/* 2. The school's grading scales                                             */
/*                                                                            */
/* Not personal data: this is the legend already printed at the foot of every  */
/* card the school issues. It is a definer function only because `grade_scales`*/
/* and `grade_bands` are gated on a staff page key, and a family that can see  */
/* a grade must be able to see what the grade means.                          */
/* -------------------------------------------------------------------------- */

create or replace function public.my_grade_bands()
returns table (
  scale_id    uuid,
  scale_name  text,
  is_default  boolean,
  grade       text,
  min_percent numeric,
  max_percent numeric
)
language sql stable security definer set search_path = '' as $$
  select s.id, s.name, s.is_default, b.grade, b.min_percent, b.max_percent
    from public.grade_scales s
    join public.grade_bands b on b.scale_id = s.id
   where s.school_id = (select public.current_school_id())
     and (select public.can_access('parent_results', false))
     and cardinality((select iam.guardian_student_ids())) > 0
   order by s.is_default desc, s.name, b.min_percent desc
$$;

revoke all on function public.my_grade_bands() from public, anon;
grant execute on function public.my_grade_bands() to authenticated;

/* -------------------------------------------------------------------------- */
/* 3. Verification                                                            */
/*                                                                            */
/* What a do-block can honestly check here is the shape and the gates, because */
/* it runs as the owner with no guardian in the chair. `iam.guardian_student_  */
/* ids()` returns empty for the owner, so both functions must return NOTHING   */
/* when called from here — and that is a real assertion: a function that       */
/* forgot its ownership clause would return rows to this block.                */
/* -------------------------------------------------------------------------- */

do $$
declare
  v_student uuid;
  v_exam    uuid;
  v_rows    int;
begin
  select m.student_id, m.exam_id into v_student, v_exam
    from public.exam_marks m limit 1;

  if v_student is null then
    raise notice '0141: no marks to verify against; structure only';
    return;
  end if;

  select count(*) into v_rows
    from public.my_child_result_lines(v_student, v_exam);
  if v_rows <> 0 then
    raise exception
      '0141: my_child_result_lines returned rows to a caller who is nobody''s guardian';
  end if;

  select count(*) into v_rows from public.my_grade_bands();
  if v_rows <> 0 then
    raise exception
      '0141: my_grade_bands returned rows to a caller who is nobody''s guardian';
  end if;

  -- And the gates are IN the definitions, not merely implied by an empty result
  -- that some other clause happened to produce.
  if not exists (
    select 1 from pg_proc
     where proname = 'my_child_result_lines' and pronamespace = 'public'::regnamespace
       and prosrc like '%guardian_student_ids%'
       and prosrc like '%exam_result_published%'
  ) then
    raise exception '0141: my_child_result_lines is missing an ownership or publication gate';
  end if;

  raise notice '0141: verified - both functions fail closed for a non-family caller';
end $$;

notify pgrst, 'reload schema';
