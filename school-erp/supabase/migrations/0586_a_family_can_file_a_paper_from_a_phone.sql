-- ─────────────────────────────────────────────────────────────────────────────
-- 0586 — a family can file a paper from a phone
--
-- The phone's Documents screen opened a file picker, kept the chosen file NAME
-- in a Dart map, and told the family "the office will verify it". Nothing was
-- uploaded and no row was touched, so the office never saw it and the family
-- believed they had sent it. That is worse than a button that does nothing.
--
-- Wiring it up ran into the shape this codebase has hit before: the BYTES are
-- the easy half. `student-docs` already admits a guardian, and the probe
-- upload went straight in. The CHECKLIST ROW does not —
-- `student_documents_update` admits only staff holding `students.list/edit`,
-- and a guardian's UPDATE therefore matched zero rows and returned success,
-- which is the silent kind of failure.
--
-- The web does not hit this because it never writes the row from the browser:
-- `recordMyChildsDocument` is a server action that elevates to the service
-- role, having first checked the guardianship, the grant and the path. A
-- Flutter client has no server to elevate on, so that same check has to live
-- somewhere both can call — here.
--
-- Everything below is `recordMyChildsDocument` rewritten in SQL, check for
-- check, deliberately including the two that look redundant:
--
--   • the PATH must be inside this school's and this child's own folder, so a
--     caller posting a path from another family's folder cannot attach their
--     document to this checklist;
--   • the ROW must already exist, because the school decides WHICH documents
--     it asks for, and a family inserting rows of their own would be inventing
--     the checklist rather than answering it.
--
-- `status` lands on 'soft_copy' and not 'collected'. A copy sent from a phone
-- is a copy; somebody at the office still has to see the original, and a
-- checklist that marks itself complete on upload is a checklist that lies.
-- ─────────────────────────────────────────────────────────────────────────────

create or replace function public.record_my_childs_document(
  p_student_id uuid,
  p_document_name text,
  p_path text,
  p_note text default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_school uuid := (select public.current_school_id());
  v_row    uuid;
begin
  if v_school is null then
    raise exception 'No tenant context';
  end if;

  -- Guardianship first: everything after this is about a child that is
  -- already known to be theirs.
  if not (p_student_id = any ((select iam.guardian_student_ids())::uuid[])) then
    raise exception 'That is not one of your children.';
  end if;

  -- The portal grant, in its EDIT form. A family whose school has the
  -- documents page in read-only may look and may not send.
  if not (select public.can_access('parent_documents', true)) then
    raise exception 'Your school has not opened document uploads to families.';
  end if;

  -- The path has to be inside this school's and this child's own folder. The
  -- app built it a moment ago, but this function is a separate door and has
  -- to stand on its own.
  if p_path is null or p_path not like v_school::text || '/' || p_student_id::text || '/%' then
    raise exception 'That file does not belong to this child.';
  end if;

  -- The school's own checklist, answered rather than added to.
  select d.id into v_row
    from public.student_documents d
   where d.student_id = p_student_id
     and d.name       = p_document_name
     and d.school_id  = v_school
   limit 1;

  if v_row is null then
    raise exception 'The school is not asking for that document.';
  end if;

  update public.student_documents
     set file_url    = p_path,
         status      = 'soft_copy',
         uploaded_by = (select auth.uid()),
         note        = coalesce(nullif(btrim(coalesce(p_note, '')), ''), note),
         updated_at  = now()
   where id = v_row;
end;
$$;

comment on function public.record_my_childs_document(uuid, text, text, text) is
  'Points one checklist row at a file a guardian just uploaded — 0586. The SQL '
  'twin of the web''s `recordMyChildsDocument` server action, for clients that '
  'cannot elevate. Checks guardianship, the `parent_documents` edit grant, that '
  'the path is inside this school''s and this child''s folder, and that the row '
  'already exists. Lands on ''soft_copy'': a copy is not a sighted original.';

revoke all on function public.record_my_childs_document(uuid, text, text, text)
  from public, anon;
grant execute on function public.record_my_childs_document(uuid, text, text, text)
  to authenticated;
