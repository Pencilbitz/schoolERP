-- =============================================================================
-- 0111 — Which children are missing which document.
--
-- ── Why this exists ────────────────────────────────────────────────────────
-- 0102 gave every student a document register and, with it, an index:
--
--   idx_student_documents_status on (school_id, status) where status <> 'collected'
--
-- justified in its own comment by "the compliance question — which children
-- are missing a required document — is asked across the school, not per child".
-- Then 0102 shipped exactly one query, `loadStudentFile`, which is per child.
-- The index served nothing. That is the same furniture this codebase objects
-- to everywhere else — a thing that looks like an answer to a question nobody
-- can ask — and the honest repair is the screen, not deleting the index.
--
-- The question is real. A school is asked it by its board and its inspectors,
-- and the answer "open three thousand records and look" is not one.
--
-- ── Why the aggregate is SECURITY INVOKER ──────────────────────────────────
-- The obvious shape is SECURITY DEFINER, and it is wrong here. These functions
-- read `students` and `student_documents`, both of which carry the narrowing
-- policies 0022–0026 built and 0102 extended. A definer function bypasses RLS,
-- so the moment a tenant flips `iam.rls_rollout` a class teacher opening this
-- report would count — and name — every child in the school.
--
-- Left as invoker, the policies do their own work: the same teacher gets the
-- same report scoped to their sections, with no scope logic restated here to
-- drift out of step with the policies. See [[school-erp-migration-self-verification]].
--
-- ── Why the checklist needs a definer helper anyway ────────────────────────
-- The master list lives in `admission_documents`, whose SELECT policy demands
-- the `admissions` grant. The person who chases a missing birth certificate is
-- the office clerk holding `students`, and frequently nothing else — so under
-- pure invoker rights the report would come back empty for exactly the people
-- it is for, with no error to explain why.
--
-- `student_document_checklist()` is therefore definer, and is the smallest
-- thing that can be: it returns document NAMES and which classes they apply
-- to. No child, no file, no status. It is gated on `students` view rather than
-- left open, so it widens who can read a list of document types and nothing
-- else whatsoever.
-- =============================================================================

/* -------------------------------------------------------------------------- */
/* 1. The checklist, readable by anybody who may see a student                */
/* -------------------------------------------------------------------------- */

create or replace function public.student_document_checklist()
returns table (
  id          uuid,
  name        text,
  is_required boolean,
  class_names text[],
  sort_order  integer
)
language sql stable security definer set search_path = public as $$
  select d.id, d.name, d.is_required, d.class_names, d.sort_order
    from public.admission_documents d
   where d.school_id = public.current_school_id()
     and public.can_access('students', false)
   order by d.is_required desc, d.sort_order, d.name
$$;

revoke all on function public.student_document_checklist() from public, anon;
grant execute on function public.student_document_checklist() to authenticated;

comment on function public.student_document_checklist() is
  'The school''s document checklist by name only, for anybody holding the '
  'students grant. Deliberately carries no per-child data — see 0111.';

/* -------------------------------------------------------------------------- */
/* 2. The counts                                                              */
/*                                                                            */
/* One row per checklist document. `applicable` is how many students that      */
/* document is collected for at all — a document scoped to classes I-V is not  */
/* missing from a child in VIII, and counting it as missing would invent a     */
/* backlog the school does not have.                                          */
/* -------------------------------------------------------------------------- */

create or replace function public.student_document_compliance(
  p_session_id uuid default null,
  p_class_name text default null
)
returns table (
  document_id uuid,
  name        text,
  is_required boolean,
  applicable  bigint,
  collected   bigint,
  soft_copy   bigint,
  missing     bigint
)
language sql stable set search_path = public as $$
  select
    d.id,
    d.name,
    d.is_required,
    count(s.id),
    count(*) filter (where sd.status = 'collected'),
    count(*) filter (where sd.status = 'soft_copy'),
    -- Everything that is not in hand. A row sitting at 'pending' and no row at
    -- all are the same fact to the person doing the chasing.
    count(*) filter (where coalesce(sd.status, 'pending') not in ('collected', 'soft_copy'))
  from public.student_document_checklist() d
  join public.students s
    on s.status = 'active'
   and not s.promoted
   and (p_session_id is null or s.academic_session_id = p_session_id)
   and (p_class_name is null or s.class_name = p_class_name)
   and (cardinality(d.class_names) = 0 or s.class_name = any (d.class_names))
  -- Matched on id OR name: `document_id` is nullable by design (a school must
  -- be able to file a court order nobody put on a list), and 0102's
  -- carry-forward preserves whichever the enquiry had.
  left join lateral (
    select x.status
      from public.student_documents x
     where x.student_id = s.id
       and (x.document_id = d.id or x.name = d.name)
     order by case x.status when 'collected' then 0 when 'soft_copy' then 1 else 2 end
     limit 1
  ) sd on true
  group by d.id, d.name, d.is_required, d.sort_order
  order by d.is_required desc, d.sort_order, d.name
$$;

revoke all on function public.student_document_compliance(uuid, text) from public, anon;
grant execute on function public.student_document_compliance(uuid, text) to authenticated;

/* -------------------------------------------------------------------------- */
/* 3. The names behind one number                                             */
/*                                                                            */
/* A count nobody can open is a count nobody acts on.                         */
/* -------------------------------------------------------------------------- */

create or replace function public.students_missing_document(
  p_document_id uuid,
  p_session_id  uuid default null,
  p_class_name  text default null
)
returns table (
  student_id     uuid,
  first_name     text,
  last_name      text,
  admission_no   text,
  class_name     text,
  section        text,
  current_status text
)
language sql stable set search_path = public as $$
  select
    s.id, s.first_name, s.last_name, s.admission_no, s.class_name, s.section,
    coalesce(sd.status, 'pending')
  from public.student_document_checklist() d
  join public.students s
    on s.status = 'active'
   and not s.promoted
   and (p_session_id is null or s.academic_session_id = p_session_id)
   and (p_class_name is null or s.class_name = p_class_name)
   and (cardinality(d.class_names) = 0 or s.class_name = any (d.class_names))
  left join lateral (
    select x.status
      from public.student_documents x
     where x.student_id = s.id
       and (x.document_id = d.id or x.name = d.name)
     order by case x.status when 'collected' then 0 when 'soft_copy' then 1 else 2 end
     limit 1
  ) sd on true
  where d.id = p_document_id
    and coalesce(sd.status, 'pending') <> 'collected'
  order by s.class_name, s.section, lower(s.first_name), lower(coalesce(s.last_name, ''))
$$;

revoke all on function public.students_missing_document(uuid, uuid, text) from public, anon;
grant execute on function public.students_missing_document(uuid, uuid, text) to authenticated;

/* -------------------------------------------------------------------------- */
/* 4. Prove it                                                                */
/*                                                                            */
/* Statically — every one of these opens with `current_school_id()` or a       */
/* `can_access` call, both null/false for the migration role, so a DO block    */
/* here would be testing the guards. The behaviour is proven by round trip     */
/* through the client, signed in, which is the only context they do anything.  */
/* -------------------------------------------------------------------------- */

do $$
declare
  v_def text;
begin
  -- The aggregate must NOT be definer, or scope narrowing is silently bypassed.
  if exists (
    select 1 from pg_proc
     where proname in ('student_document_compliance', 'students_missing_document')
       and prosecdef)
  then
    raise exception
      '0111: an aggregate is SECURITY DEFINER — that bypasses the narrowing policies '
      'and would show a class teacher the whole school';
  end if;

  -- The checklist helper must BE definer, or it returns nothing for the clerks
  -- this report exists for.
  if not exists (
    select 1 from pg_proc where proname = 'student_document_checklist' and prosecdef)
  then
    raise exception '0111: student_document_checklist is not SECURITY DEFINER — it will read empty for students-only roles';
  end if;

  -- And it must stay gated, or it is an open read of another tenant's list.
  select pg_get_functiondef(oid) into v_def
    from pg_proc where proname = 'student_document_checklist';
  if v_def not like '%current_school_id()%' or v_def not like '%can_access(%' then
    raise exception '0111: the definer helper lost its tenant or permission guard';
  end if;

  -- The index 0102 created for this question must still exist; if it were
  -- dropped, these functions are the thing that got slow.
  if not exists (select 1 from pg_indexes where indexname = 'idx_student_documents_status') then
    raise exception '0111: idx_student_documents_status is gone — the report it serves is now a scan';
  end if;
end $$;

notify pgrst, 'reload schema';
