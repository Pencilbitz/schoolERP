-- =============================================================================
-- 0605 — a subject remark asks `exam_my_scope()` for a column it actually has
--
-- ── The defect ──────────────────────────────────────────────────────────────
-- 0571 narrowed remarks to the timetable, and its `subject_teacher` branch is:
--
--     v_alloc in (select allocation_id from public.exam_my_scope()
--                 where allocation_id is not null)
--
-- `exam_my_scope()` (0564) returns `table (kind text, id uuid, class_id uuid,
-- section_id uuid)`. There is no `allocation_id` column and there never was —
-- an allocation is the `id` of the rows where `kind = 'allocation'`, which is
-- exactly how 0565 reads the same function one file later.
--
-- So the statement raises `42703 column "allocation_id" does not exist`. It was
-- never caught because PL/pgSQL plans a statement the first time it is
-- reached: the branch is skipped for the service role (`auth.uid()` is null),
-- for administrators and for `exams:approve` holders, so the only caller who
-- ever plans it is the subject teacher the branch exists to AUTHORISE. For
-- them, `guard_exam_remarks_locked` → `exam_may_remark` dies mid-trigger and
-- the save is refused with a raw Postgres sentence — on the web at
-- `/exams/remarks` and on the phone through `exam_save_remark`, because both
-- doors pass through the same trigger.
--
-- A subject teacher has therefore been unable to save a subject remark
-- anywhere in the product since 0571, and the only workaround was for the
-- office to type it for her. 0571's own verification block says it could not
-- exercise the refusal — `auth.uid()` is null inside a migration — which is
-- why it shipped.
--
-- ── What changes ────────────────────────────────────────────────────────────
-- One expression. Everything else in `exam_may_remark` is 0571's, verbatim,
-- including the class-teacher branch and the two carve-outs above it, so this
-- cannot be read as a re-opening of the rule 0571 settled.
-- =============================================================================

begin;

create or replace function public.exam_may_remark(
  p_student_id    uuid,
  p_remark_type   text,
  p_subject_map_id uuid
)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_class   uuid;
  v_section uuid;
  v_alloc   uuid;
begin
  /*
    The service role, and anything else with no JWT. That is a migration or a
    sweep, not a teacher outside their timetable — the same carve-out
    `guard_exam_activity_marks_locked` makes, and for the same reason.
  */
  if auth.uid() is null then return true; end if;

  -- The exam cell and administrators key from paper slips for the whole school.
  if public.is_school_admin() or public.can_do('exams', 'approve') then
    return true;
  end if;

  select class_id, section_id into v_class, v_section
  from public.students
  where id = p_student_id;

  if v_class is null then return false; end if;

  if p_remark_type = 'subject_teacher' then
    /*
      A sentence about one subject belongs to whoever teaches it. The map
      names the allocation; the allocation names the teacher, and
      `exam_my_scope()` has already resolved both the direct `staff_id` and
      any co-teacher seat for the caller.
    */
    if p_subject_map_id is null then return false; end if;

    select class_subject_id into v_alloc
    from public.exam_subject_maps
    where id = p_subject_map_id;

    /*
      0605. This selected an allocation column from `public.exam_my_scope()`
      that the function does not return, so it raised 42703 for every
      caller who reached it — which is only ever the subject teacher, since
      everybody else has already returned true above. The allocation is the
      `id` of the rows where `kind = 'allocation'`: the function returns
      `(kind, id, class_id, section_id)` and nothing else, which is why the
      two branches below read it by those names.
    */
    return v_alloc is not null
       and v_alloc in (select s.id from public.exam_my_scope() s
                       where s.kind = 'allocation' and s.id is not null);
  end if;

  /*
    Everything else is about the child, which is the class teacher's seat —
    their own section, or the class where the roll is not split.
  */
  return v_section in (select section_id from public.exam_my_scope()
                       where section_id is not null)
      or v_class in (select class_id from public.exam_my_scope()
                     where class_id is not null);
end $$;

comment on function public.exam_may_remark(uuid, text, uuid) is
  '0571 — the remark half of 0563''s exam_may_key: a subject remark answers to '
  'the allocation, every other kind to the class-teacher seat. The subject '
  'branch asked exam_my_scope() for a non-existent `allocation_id` and raised '
  '42703 for the only caller who reached it; fixed in 0605.';

-- `create or replace` keeps the existing ACL, but it is re-stated rather than
-- assumed: a function this trigger depends on must not be reachable by anon.
revoke all on function public.exam_may_remark(uuid, text, uuid) from public, anon;
grant execute on function public.exam_may_remark(uuid, text, uuid) to authenticated;

-- ── Verification ────────────────────────────────────────────────────────────
/*
 * This block runs as the OWNER, where `auth.uid()` is null — so calling
 * `exam_may_remark` here returns true at the first carve-out and never reaches
 * the branch being fixed. It cannot prove the authorisation rule, and it is
 * not written as though it could.
 *
 * What it CAN prove is the thing that was actually broken, which was not a
 * rule but a column name:
 *
 *   1. the fixed expression plans and executes — the statement that raised
 *      42703 is run here directly, against the real `exam_my_scope()`;
 *   2. the stored body no longer mentions `allocation_id` anywhere;
 *   3. the trigger that calls it is still attached.
 *
 * (1) is the honest test. A plpgsql body is planned lazily, so merely calling
 * the function proves nothing about a branch the owner cannot enter.
 */
do $$
declare
  v_oid   oid;
  v_probe uuid := gen_random_uuid();
  v_hit   boolean;
begin
  v_oid := to_regprocedure('public.exam_may_remark(uuid, text, uuid)');
  if v_oid is null then
    raise exception '0605: exam_may_remark(uuid, text, uuid) is missing';
  end if;

  if not exists (
    select 1 from pg_proc where oid = v_oid and prosecdef and provolatile = 's'
  ) then
    raise exception '0605: exam_may_remark must stay security definer and stable';
  end if;

  if has_function_privilege('anon', v_oid, 'EXECUTE') then
    raise exception '0605: anon can execute exam_may_remark';
  end if;
  if not has_function_privilege('authenticated', v_oid, 'EXECUTE') then
    raise exception '0605: authenticated cannot execute exam_may_remark';
  end if;

  /*
    (1) The statement itself, run against the real function. The owner has no
    JWT so the scope is empty and the answer is `false`; the assertion is not
    the VALUE, it is that this line parses and executes at all. The broken
    spelling raised 42703 here and the migration would stop on it.
  */
  select (v_probe in (select s.id from public.exam_my_scope() s
                      where s.kind = 'allocation' and s.id is not null))
    into v_hit;
  if v_hit is distinct from false then
    raise exception '0605: the allocation scope answered % for a caller with no session', v_hit;
  end if;

  -- (2) No reader of `exam_my_scope()` may name a column it does not return.
  if pg_get_functiondef(v_oid) like '%allocation_id%' then
    raise exception '0605: exam_may_remark still reads allocation_id';
  end if;

  -- (3) The door this is reached through.
  if not exists (
    select 1 from pg_trigger t
     where t.tgrelid = 'public.exam_remarks'::regclass
       and t.tgname  = 'trg_exam_remarks_locked'
       and not t.tgisinternal
  ) then
    raise exception '0605: trg_exam_remarks_locked is no longer attached';
  end if;

  raise notice '0605 ok — the subject branch of exam_may_remark executes; no allocation_id remains';
end $$;

commit;
