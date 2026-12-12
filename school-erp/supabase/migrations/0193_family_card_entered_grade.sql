-- =============================================================================
-- 0193 — THE FAMILY'S CARD SHOWS THE GRADE SOMEBODY TYPED.
--
-- EX-5 of docs/architecture/20-examination-engine-v2.md, finishing 0192.
--
-- ── The divergence this closes ────────────────────────────────────────────
-- 0192 let a school key a grade against a subject that has no marks — Art
-- graded Excellent, a co-scholastic row with a rating and no number. The
-- printed card reads `exam_marks.grade` and shows it.
--
-- `my_child_result_lines()` does not return that column, and the parent portal
-- therefore works its line grades out from a percentage — which a grade-only
-- subject does not have. So the same child's Art would read "Excellent" on the
-- paper card and blank in the portal, on the same afternoon.
--
-- That is precisely the failure G13 exists to prevent ("the design the school
-- released is the design the family is handed"), one column lower down. One
-- added column and one added coalesce in the reader closes it.
--
-- Nothing about who may call this changes: the three gates — guardian of this
-- child, `parent_results` page access, and the result actually being published
-- — are the same expressions, untouched.
-- =============================================================================

/**
 * Dropped rather than replaced: adding an OUT parameter changes the row type,
 * and Postgres refuses that under CREATE OR REPLACE. The drop and the create
 * are in one transaction — `db query -f` runs the whole file as one — so there
 * is no moment at which a parent portal could find the function missing.
 */
drop function if exists public.my_child_result_lines(uuid, uuid);

create function public.my_child_result_lines(p_student_id uuid, p_exam_id uuid)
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
  scale_id       uuid,
  /**
   * The grade held against the subject itself (0192) — a grade-only subject's
   * only grade, or a teacher's override of the calculated one. Null means
   * "work it out from the percentage", which is every subject that existed
   * before 0192 and most subjects after it.
   */
  grade          text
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
    map.grade_scale_id,
    m.grade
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
  'One child''s published marks with the four things a report card needs and a '
  'list does not: the subject''s grading scale, its pass mark, whether it counts '
  'toward the total, and any grade entered by hand. Same three gates as '
  'my_child_results().';

/* -------------------------------------------------------------------------- */
/* The legend a family is shown must survive an ordinal scale                 */
/*                                                                            */
/* `my_grade_bands()` already returns `min_percent`/`max_percent`, which 0192  */
/* made nullable. It needs no signature change — but an ordinal band would     */
/* arrive with two nulls and print as a blank range in the grade key at the    */
/* foot of the card. Ordering by `sort_order` first is what makes a rating     */
/* scale read in the sequence the school typed rather than alphabetically.     */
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
   order by s.is_default desc, s.name, b.sort_order, b.min_percent desc nulls last
$$;

revoke all on function public.my_grade_bands() from public, anon;
grant execute on function public.my_grade_bands() to authenticated;

/* -------------------------------------------------------------------------- */
/* Verification                                                               */
/*                                                                            */
/* The gates are the point, so both are asserted: the column is really         */
/* returned, and the function still refuses somebody who is not a guardian.    */
/* Run as the owner, `guardian_student_ids()` is empty and `can_access` is     */
/* false — so the correct result here is NO ROWS, and a row coming back would  */
/* mean a gate had been dropped in the rewrite.                               */
/* -------------------------------------------------------------------------- */

do $$
declare
  v_cols int;
  v_rows int;
  v_student uuid;
  v_exam    uuid;
begin
  select count(*) into v_cols
    from information_schema.routines r
    join information_schema.parameters p
      on p.specific_name = r.specific_name
   where r.routine_name = 'my_child_result_lines'
     and p.parameter_mode = 'OUT'
     and p.parameter_name = 'grade';

  if v_cols = 0 then
    raise exception '0193: my_child_result_lines does not return a grade column';
  end if;

  select em.student_id, em.exam_id into v_student, v_exam
    from public.exam_marks em limit 1;

  if v_student is null then
    raise notice '0193: no marks to probe the gate with; signature checked only';
    return;
  end if;

  select count(*) into v_rows
    from public.my_child_result_lines(v_student, v_exam);

  if v_rows <> 0 then
    raise exception '0193: the family gate was lost — % row(s) came back to a non-guardian', v_rows;
  end if;

  raise notice '0193: verified — grade column present, family gate intact';
end $$;

notify pgrst, 'reload schema';
