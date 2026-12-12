-- =============================================================================
-- 0110 — PUBLISH: releasing a result to the family, and taking it back.
--
-- EX-4a of docs/architecture/17-examination-module.md — §6.
--
-- ── The one sentence this migration exists for ────────────────────────────
-- "Report cards become visible to Parent/Student login only after Publish is
-- triggered — never auto-visible on save." That is a row-level security
-- statement, not a screen behaviour, so it is written as one. A parent's
-- SELECT on `exam_marks` returns their child's rows when a publication row says
-- so, and nothing at any other time — no route, no flag in the app, no
-- forgotten `if`.
--
-- ── Why publication is per class-section and not per child ────────────────
-- A school releases a class, looks at the phone calls, and occasionally pulls
-- the whole thing back. Publishing child by child would make "un-publish 5B"
-- forty acts, and would let a class end up half-released with nobody able to
-- see that it had.
--
-- ── Why un-publishing does not delete anything ────────────────────────────
-- §6 asks for un-publish to "re-lock portal visibility until re-published". The
-- row stays and its status changes, so the trail reads: published on the 4th,
-- pulled back on the 5th because a Maths total was wrong, republished on the
-- 7th. Deleting the row would leave a school unable to answer why a parent saw
-- a mark on Tuesday that was gone on Wednesday.
--
-- ── Why the marks lock and the publication are separate ───────────────────
-- 0071's exam lock stops the numbers moving. This stops the family seeing them.
-- A school checks a whole class against frozen numbers before it tells a single
-- parent, which is two states and therefore two mechanisms.
-- =============================================================================

/* -------------------------------------------------------------------------- */
/* 1. The publication                                                         */
/* -------------------------------------------------------------------------- */

create table if not exists public.exam_publications (
  id             uuid primary key default gen_random_uuid(),
  school_id      uuid not null references public.schools(id) on delete cascade,
  exam_id        uuid not null references public.exams(id) on delete cascade,
  class_id       uuid not null references public.classes(id) on delete cascade,

  -- Null means the whole class, for a school that does not release by section.
  section_id     uuid references public.sections(id) on delete cascade,

  -- Which design the family is looking at. Null means "whatever the resolver
  -- picks now", which is the honest answer for a school with one card design.
  template_id    uuid references public.document_templates(id) on delete set null,

  /**
   * published   — visible in the portal
   * unpublished — pulled back. The row stays; only the visibility changes.
   */
  status         text not null default 'published'
                   check (status in ('published', 'unpublished')),

  published_by   uuid references public.profiles(id) on delete set null,
  published_at   timestamptz not null default now(),
  unpublished_by uuid references public.profiles(id) on delete set null,
  unpublished_at timestamptz,
  reason         text,

  /** §6's optional notification, recorded so it cannot be sent twice. */
  notified_at    timestamptz,

  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);

create unique index if not exists uq_exam_publications_section
  on public.exam_publications (exam_id, class_id, section_id) where section_id is not null;
create unique index if not exists uq_exam_publications_class
  on public.exam_publications (exam_id, class_id) where section_id is null;

create index if not exists idx_exam_publications_exam
  on public.exam_publications (exam_id, status);

drop trigger if exists trg_exam_publications_touch on public.exam_publications;
create trigger trg_exam_publications_touch before update on public.exam_publications
  for each row execute function public.touch_updated_at();

/* -------------------------------------------------------------------------- */
/* 2. A result is published, or it is not                                     */
/* -------------------------------------------------------------------------- */

/**
 * Whether one child's result in one assessment is released to their family.
 *
 * `stable` and `security definer` because it is called from an RLS policy: the
 * caller is a parent who has no grant on `exam_publications` at all, and must
 * not need one to be told whether their own child's card is out.
 *
 * A section-level row beats a class-level one, so a school that released 5A and
 * then pulled 5B back gets exactly that.
 */
create or replace function public.exam_result_published(p_exam_id uuid, p_student_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce(
    (select p.status = 'published'
       from public.exam_publications p
       join public.students s on s.id = p_student_id
      where p.exam_id = p_exam_id
        and p.class_id = s.class_id
        and (p.section_id = s.section_id or p.section_id is null)
      order by (p.section_id is not null) desc
      limit 1),
    false)
$$;

revoke all on function public.exam_result_published(uuid, uuid) from public, anon;
grant execute on function public.exam_result_published(uuid, uuid) to authenticated;

/* -------------------------------------------------------------------------- */
/* 3. The family's view                                                       */
/*                                                                            */
/* 0026's `self_select_expr` is the mechanism: a clause OR'd into the SELECT   */
/* policy, ahead of both permission engines, answering "may I read the row     */
/* that is about me". A parent's `profiles.role_id` is null by design (0093),  */
/* so `can_access()` can only ever answer false for them — which is why this   */
/* exception exists at all and why it is deliberately narrow. SELECT only;     */
/* insert, update and delete are untouched, so nobody can widen their own      */
/* access with it.                                                            */
/* -------------------------------------------------------------------------- */

update iam.scope_map
   set self_select_expr =
     'student_id = (select iam.current_student_id())'
     || ' and (select public.exam_result_published(exam_id, student_id))'
 where table_name in ('exam_marks', 'exam_remarks');

select public.apply_tenant_rls('exam_marks', 'exams');
select public.apply_tenant_rls('exam_remarks', 'exams');

/* -------------------------------------------------------------------------- */
/* 4. Publishing, and taking it back                                          */
/* -------------------------------------------------------------------------- */

/**
 * Release one class-section's results, or pull them back.
 *
 * A function rather than two inserts from the app, because publishing has a
 * precondition the app must not be the only thing enforcing: an exam whose
 * marks are still moving cannot be released. §6 — "never auto-visible on save".
 */
create or replace function public.exam_publish(
  p_exam_id     uuid,
  p_class_id    uuid,
  p_section_id  uuid default null,
  p_publish     boolean default true,
  p_reason      text default null,
  p_template_id uuid default null
)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_school uuid := public.current_school_id();
  v_status text;
  v_id     uuid;
begin
  if v_school is null then
    raise exception 'No tenant context';
  end if;
  if not public.can_access('exams', true) then
    raise exception 'Not permitted to publish results';
  end if;

  select e.status into v_status
    from public.exams e where e.id = p_exam_id and e.school_id = v_school;

  if v_status is null then
    raise exception 'That exam no longer exists.';
  end if;

  -- Draft and open both mean the marks can still move. A card released from an
  -- open exam hands a family a number a teacher may change that afternoon.
  if p_publish and v_status in ('draft', 'open') then
    raise exception
      'Marks are still being entered. Close entry on this exam before releasing results.';
  end if;

  select p.id into v_id
    from public.exam_publications p
   where p.exam_id = p_exam_id
     and p.class_id = p_class_id
     and p.section_id is not distinct from p_section_id;

  if v_id is null then
    insert into public.exam_publications
      (school_id, exam_id, class_id, section_id, template_id, status,
       published_by, published_at, reason)
    values
      (v_school, p_exam_id, p_class_id, p_section_id, p_template_id,
       case when p_publish then 'published' else 'unpublished' end,
       auth.uid(), now(), p_reason)
    returning id into v_id;
  elsif p_publish then
    update public.exam_publications
       set status = 'published', published_by = auth.uid(), published_at = now(),
           reason = p_reason, template_id = coalesce(p_template_id, template_id),
           -- Cleared, so the trail reads "published, pulled back, published"
           -- rather than carrying yesterday's withdrawal into today's release.
           unpublished_by = null, unpublished_at = null, notified_at = null
     where id = v_id;
  else
    update public.exam_publications
       set status = 'unpublished', unpublished_by = auth.uid(),
           unpublished_at = now(), reason = p_reason
     where id = v_id;
  end if;

  return v_id;
end $$;

revoke all on function public.exam_publish(uuid, uuid, uuid, boolean, text, uuid) from public, anon;
grant execute on function public.exam_publish(uuid, uuid, uuid, boolean, text, uuid) to authenticated;

/* -------------------------------------------------------------------------- */
/* 5. Row-level security                                                      */
/* -------------------------------------------------------------------------- */

insert into iam.scope_map
  (table_name, resource_path, branch_col, department_col, class_col, section_col,
   owner_col, owner_kind, note)
values
  ('exam_publications', 'academics.exams', null, null, 'class_id', 'section_id', null, null,
   'A release follows the class and section whose results it let out.')
on conflict (table_name) do update
  set resource_path = excluded.resource_path,
      class_col     = excluded.class_col,
      section_col   = excluded.section_col,
      note          = excluded.note;

select public.apply_tenant_rls('exam_publications', 'exams');

/* -------------------------------------------------------------------------- */
/* 6. Verification — by round trip                                            */
/*                                                                            */
/* The claim is "invisible until published, and invisible again when pulled    */
/* back". Resting state proves neither, so the publication is created, the     */
/* answer is checked, it is withdrawn, and the answer is checked again.        */
/* -------------------------------------------------------------------------- */

do $$
declare
  v_school  uuid;
  v_session uuid;
  v_class   uuid;
  v_section uuid;
  v_student uuid;
  v_actor   uuid;
  v_exam    uuid;
  v_pub     uuid;
  v_blocked boolean := false;
  v_policy  text;
begin
  ---------------------------------------------------------------------------
  -- The policy itself must carry the publication test. If a later
  -- `apply_tenant_rls` rerun drops it, every parent sees every mark the moment
  -- it is keyed — the exact regression G5 was built for after 0023.
  ---------------------------------------------------------------------------
  select p.qual into v_policy
    from pg_policies p
   where p.schemaname = 'public' and p.tablename = 'exam_marks'
     and p.policyname = 'exam_marks_select';

  if v_policy is null or v_policy not like '%exam_result_published%' then
    raise exception '0110: the exam_marks read policy does not test publication';
  end if;

  select s.id into v_school from public.schools s limit 1;
  select a.id into v_session from public.academic_sessions a where a.school_id = v_school limit 1;
  select st.id, st.class_id, st.section_id into v_student, v_class, v_section
    from public.students st
   where st.school_id = v_school and st.class_id is not null and st.status = 'active' limit 1;
  select p.id into v_actor
    from public.profiles p where p.school_id = v_school and p.role in ('admin', 'super_admin') limit 1;

  if v_student is null or v_actor is null then
    raise notice '0110: no student or admin to verify against; structure only';
    return;
  end if;

  perform set_config('request.jwt.claims', json_build_object('sub', v_actor::text)::text, true);

  insert into public.exams (school_id, academic_session_id, name, status)
  values (v_school, v_session, '0110 verification exam', 'open') returning id into v_exam;

  ---------------------------------------------------------------------------
  -- An open exam cannot be released.
  ---------------------------------------------------------------------------
  begin
    perform public.exam_publish(v_exam, v_class, v_section, true);
  exception when others then
    v_blocked := true;
  end;
  if not v_blocked then
    raise exception '0110: results were released while marks were still open';
  end if;

  if public.exam_result_published(v_exam, v_student) then
    raise exception '0110: an unreleased result reported as published';
  end if;

  ---------------------------------------------------------------------------
  -- Closed, released, withdrawn, released again.
  ---------------------------------------------------------------------------
  update public.exams set status = 'locked' where id = v_exam;

  v_pub := public.exam_publish(v_exam, v_class, v_section, true);
  if not public.exam_result_published(v_exam, v_student) then
    raise exception '0110: a released result reported as unpublished';
  end if;

  perform public.exam_publish(v_exam, v_class, v_section, false, 'A Maths total was wrong.');
  if public.exam_result_published(v_exam, v_student) then
    raise exception '0110: a withdrawn result was still visible';
  end if;

  if not exists (
    select 1 from public.exam_publications
     where id = v_pub and unpublished_at is not null and reason is not null
  ) then
    raise exception '0110: the withdrawal left no trail';
  end if;

  perform public.exam_publish(v_exam, v_class, v_section, true);
  if not public.exam_result_published(v_exam, v_student) then
    raise exception '0110: a republished result stayed hidden';
  end if;
  if exists (select 1 from public.exam_publications where id = v_pub and unpublished_at is not null) then
    raise exception '0110: republishing kept yesterday''s withdrawal on the row';
  end if;

  -- One row per class-section, however many times it is released.
  if (select count(*) from public.exam_publications where exam_id = v_exam) <> 1 then
    raise exception '0110: releasing twice created two publications';
  end if;

  perform set_config('request.jwt.claims', '', true);
  delete from public.exams where id = v_exam;

  raise notice '0110: verified — policy carries the test, open refuses, publish/withdraw/republish round trip';
end $$;

notify pgrst, 'reload schema';
