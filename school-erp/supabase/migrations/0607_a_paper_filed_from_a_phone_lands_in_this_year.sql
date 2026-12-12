-- =============================================================================
-- 0607 — a paper filed from a phone lands in THIS year
--
-- ── What 0586 promised ──────────────────────────────────────────────────────
-- 0586's header says it in as many words: "Everything below is
-- `recordMyChildsDocument` rewritten in SQL, check for check". The reason is
-- that a Flutter client has no server to elevate on, so the web action's
-- guards had to move somewhere both surfaces could call.
--
-- It is one check short. The web action opens with
--
--     if (session.isReadOnlyYear) return fail('You are looking at another
--       academic year. Switch back to the current year to send a document.')
--
-- and `record_my_childs_document` never looks at the year at all. It checks
-- the tenant, the guardianship, the `parent_documents` edit grant, the path
-- prefix and that the school asked for that document — and then writes against
-- whichever `students` row it was handed.
--
-- ── Why that matters more here than it looks ────────────────────────────────
-- A child is one `students` row PER ACADEMIC YEAR (0320), and the portal has a
-- year switcher. A parent who went back to last year to look up an old report
-- card is holding last year's student id. Photograph a certificate on that
-- screen and the checklist row that gets pointed at the file is the one on a
-- roll the child was promoted off: the office's current checklist still reads
-- "not received", nobody will ever look at the old one, and the family was told
-- it was sent. The web refuses the same act with a sentence naming the year.
--
-- ── How the year is expressed in SQL ────────────────────────────────────────
-- `isReadOnlyYear` is a session concept — "the year this portal is looking at
-- is not the current one". The row-level fact underneath it is simpler and is
-- the one the database can see: `my_children()` computes `is_current_session`
-- as `academic_sessions.is_active`, so "the student row I was handed belongs to
-- the school's active session" is the same question asked of the data instead
-- of the session.
--
-- Written so that only a POSITIVE mismatch refuses. A `students` row with no
-- `academic_session_id` is a real state in old tenants, and the web lets that
-- through as well (`isReadOnlyYear` is false when there is no year to compare)
-- — so a null session is not treated as a closed one. Nothing else about the
-- function changes; every other check is 0586's, verbatim and in its order.
-- =============================================================================

begin;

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
  v_sess   uuid;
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

  /*
    0607. The year, which 0586 left out.

    The child's enrolment row for a PAST (or future) session is a closed
    record: a document attached to it is filed where no clerk will look, and
    the family is told it arrived. Only a session that exists and is not the
    active one refuses — see the header for why a null session is let through.
  */
  select st.academic_session_id into v_sess
    from public.students st
   where st.id = p_student_id;

  if v_sess is not null
     and not exists (select 1 from public.academic_sessions a
                      where a.id = v_sess and a.is_active) then
    raise exception
      'You are looking at another academic year. Switch back to the current year to send a document.';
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
  'the student row belongs to the school''s ACTIVE session (0607 — the web''s '
  'read-only-year refusal, which 0586 omitted), that the path is inside this '
  'school''s and this child''s folder, and that the row already exists. Lands '
  'on ''soft_copy'': a copy is not a sighted original.';

revoke all on function public.record_my_childs_document(uuid, text, text, text)
  from public, anon;
grant execute on function public.record_my_childs_document(uuid, text, text, text)
  to authenticated;

-- ── Verification ────────────────────────────────────────────────────────────
/*
 * As the owner, `auth.uid()` is null and `current_school_id()` with it, so a
 * call to this function raises 'No tenant context' on its first line: the
 * guards cannot be exercised from here, and this block does not pretend to.
 *
 * What it proves is that the DDL applied, that the grants are what they were,
 * and that the new refusal is actually IN the stored body — plus the premise
 * the refusal rests on, which is that `students` carries a session and
 * `academic_sessions` carries `is_active`. A probe family would need an
 * auth.users row to be a guardian of anybody, which a migration has no
 * business minting; the behavioural half is the app driver, signed in as a
 * real parent with the year switcher moved off the current year.
 */
do $$
declare
  v_oid oid;
begin
  v_oid := to_regprocedure('public.record_my_childs_document(uuid, text, text, text)');
  if v_oid is null then
    raise exception '0607: record_my_childs_document is missing';
  end if;
  if not exists (select 1 from pg_proc where oid = v_oid and prosecdef) then
    raise exception '0607: record_my_childs_document must stay security definer';
  end if;
  if has_function_privilege('anon', v_oid, 'EXECUTE') then
    raise exception '0607: anon can execute record_my_childs_document';
  end if;
  if not has_function_privilege('authenticated', v_oid, 'EXECUTE') then
    raise exception '0607: authenticated cannot execute record_my_childs_document';
  end if;
  if pg_get_functiondef(v_oid) not like '%academic_sessions%' then
    raise exception '0607: the year check is not in the function body';
  end if;

  -- The premise. If either column ever moves, the check above silently stops
  -- being the web's rule rather than failing loudly.
  if not exists (
    select 1 from information_schema.columns
     where table_schema = 'public' and table_name = 'students'
       and column_name = 'academic_session_id'
  ) then
    raise exception '0607: students.academic_session_id is gone';
  end if;
  if not exists (
    select 1 from information_schema.columns
     where table_schema = 'public' and table_name = 'academic_sessions'
       and column_name = 'is_active'
  ) then
    raise exception '0607: academic_sessions.is_active is gone';
  end if;

  raise notice '0607 ok — a document filed from a phone has to be for the current year';
end $$;

commit;
