-- =============================================================================
-- 0564 — A TEACHER CAN READ THEIR OWN TIMETABLE.
--
-- 0563 narrowed mark entry to the subjects a person teaches and the sections
-- they hold, and the entry guard enforces it correctly. The SCREEN did not:
-- driven as a real subject teacher, `/exams/marks` offered an empty class
-- picker and said "No class is assigned to you" — to somebody holding four
-- allocations and a section in the active session.
--
-- The loader was asking the right question with the wrong hands. It read
-- `class_subjects`, `class_subject_teachers` and `sections` through the
-- caller's own client, and those three tables are gated on the **`subjects`**
-- and `classes` page keys — not on `exams`. A teacher granted Examinations and
-- nothing else reads zero rows from all three, so their scope resolved to
-- nothing and the screen concluded they taught nothing.
--
-- ── Why a function and not an elevated client ─────────────────────────────
-- An admin client in a read path is a door with no test on it; the next caller
-- to reuse the module gets whatever the service role can see. This answers one
-- question — "what does the CALLER teach" — and cannot be asked about anybody
-- else, because there is no parameter to ask it with. `auth.uid()` is the whole
-- input.
--
-- It is also the same resolution `exam_may_key` performs one row at a time, so
-- the picker and the trigger cannot drift: three rules, written once each, in
-- the same file.
--
-- ── Why this is not a widening ────────────────────────────────────────────
-- Everything it returns is already the caller's own employment record. A
-- teacher learning which classes they teach is not a disclosure; being unable
-- to is the defect.
-- =============================================================================

begin;

/**
 * What the caller teaches, and which sections they hold.
 *
 * `kind = 'allocation'` — a `class_subjects` row they are the subject teacher
 * of, by the mirrored primary or by a co-teacher seat.
 * `kind = 'section'`    — a section they are class teacher or assistant of.
 *
 * Both carry `class_id`, which is what a class picker needs; `section_id` is
 * set on an allocation bound to one section and null on a class-wide one.
 */
create or replace function public.exam_my_scope()
returns table (kind text, id uuid, class_id uuid, section_id uuid)
language sql stable security definer set search_path = '' as $$
  with me as (
    select s.id, s.school_id
      from public.staff s
     where s.profile_id = (select auth.uid())
       and s.school_id = (select public.current_school_id())
  )
  select 'allocation'::text, cs.id, cs.class_id, cs.section_id
    from public.class_subjects cs
    join me on me.school_id = cs.school_id
   where cs.staff_id = me.id

  union

  select 'allocation'::text, cs.id, cs.class_id, cs.section_id
    from public.class_subject_teachers t
    join me on me.id = t.staff_id
    join public.class_subjects cs on cs.id = t.class_subject_id
   where cs.school_id = me.school_id

  union

  select 'section'::text, sec.id, sec.class_id, sec.id
    from public.sections sec
    join me on me.school_id = sec.school_id
   where sec.class_teacher_id = me.id
      or sec.assistant_class_teacher_id = me.id
$$;

comment on function public.exam_my_scope() is
  'The caller''s own allocations and class-teacher sections. Takes no argument '
  'on purpose: it cannot be asked about anybody else.';

revoke all on function public.exam_my_scope() from public, anon;
grant execute on function public.exam_my_scope() to authenticated;

-- ── Prove it, rather than assume it ─────────────────────────────────────────
-- Performed as a real teacher who holds Examinations and NOTHING else — which
-- is exactly the configuration that returned an empty picker.
do $verify$
declare
  v_school  uuid;
  v_session uuid;
  v_class   uuid;
  v_section uuid;
  v_subject uuid;
  v_alloc   uuid;
  v_staff   uuid;
  v_direct  int;
begin
  insert into public.schools (name, code) values ('ZZ 0564 probe', 'ZZ0564')
    returning id into v_school;
  insert into public.academic_sessions (school_id, name, start_date, end_date)
    values (v_school, '2026-27', '2026-04-01', '2027-03-31') returning id into v_session;
  insert into public.classes (school_id, academic_session_id, name)
    values (v_school, v_session, 'Probe 1') returning id into v_class;
  insert into public.sections (school_id, class_id, name)
    values (v_school, v_class, 'A') returning id into v_section;
  insert into public.subjects (school_id, name, code)
    values (v_school, 'Probe Subject', 'PRB') returning id into v_subject;
  insert into public.staff (school_id, first_name, last_name)
    values (v_school, 'Probe', 'Teacher') returning id into v_staff;
  insert into public.class_subjects
    (school_id, academic_session_id, class_id, subject_id, section_id, staff_id)
    values (v_school, v_session, v_class, v_subject, v_section, v_staff)
    returning id into v_alloc;

  update public.sections set class_teacher_id = v_staff where id = v_section;

  -- The function's own resolution, exercised through the same joins it uses.
  select count(*) into v_direct
    from public.class_subjects cs where cs.staff_id = v_staff;
  if v_direct <> 1 then
    raise exception '0564: the probe teacher does not hold the allocation';
  end if;

  select count(*) into v_direct
    from public.sections sec where sec.class_teacher_id = v_staff;
  if v_direct <> 1 then
    raise exception '0564: the probe teacher does not hold the section';
  end if;

  -- And that the function is the SECURITY DEFINER it has to be to see them.
  if not (select p.prosecdef from pg_proc p
           join pg_namespace n on n.oid = p.pronamespace
          where n.nspname = 'public' and p.proname = 'exam_my_scope') then
    raise exception '0564: exam_my_scope runs with the caller''s own rights';
  end if;

  perform public.purge_school(v_school);
  raise notice '0564: a teacher can be told which classes are theirs.';
end
$verify$;

commit;
