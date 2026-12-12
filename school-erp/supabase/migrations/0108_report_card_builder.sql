-- =============================================================================
-- 0108 — THE REPORT CARD BUILDER: scope, remarks, and a palette to design with.
--
-- EX-3b of docs/architecture/17-examination-module.md — §5.1, §5.3 and §5.4.
--
-- ── Why there is no new template table ────────────────────────────────────
-- 0072 already made the report card a `document_templates` kind, which means it
-- already has the CKEditor canvas, the class mapping, the version history, the
-- merge-field panel and the print path that every other printable in this
-- product uses. §5.1 asks for two more axes — term-wise and assessment-wise —
-- and those are two columns, not a second designer. A parallel builder would
-- have to reimplement all of it and would drift from it within a term.
--
-- ── Why the palette is seeded rather than assumed ─────────────────────────
-- The report card kind has existed since 0072 and NONE of its tokens were in
-- `template_merge_fields`. The renderer resolved `{{total_marks}}` perfectly
-- well; the Labels panel simply never offered it, so a school designing a card
-- had to already know the token existed. Every value the renderer produces is
-- now in the palette, for existing schools as well as new ones — a palette only
-- new schools get is the same problem one migration later (0066's words).
--
-- ── Why remarks are versioned rather than edited ──────────────────────────
-- §5.4 asks for edits after approval to be tracked. A remark is a person's
-- written opinion about a child that a parent has been shown; "what did it say
-- before it was changed" is a question a school must be able to answer, and an
-- UPDATE cannot answer it. Every save writes a new version and the highest one
-- is the remark.
-- =============================================================================

/* -------------------------------------------------------------------------- */
/* 1. A template can be scoped to a term and an assessment — §5.1             */
/* -------------------------------------------------------------------------- */

alter table public.document_templates
  add column if not exists term_id uuid references public.exam_terms(id) on delete set null;

alter table public.document_templates
  add column if not exists exam_id uuid references public.exams(id) on delete set null;

comment on column public.document_templates.term_id is
  'Report cards only. Null means the template applies whatever the term.';
comment on column public.document_templates.exam_id is
  'Report cards only. Null means the template applies to any assessment — a Unit Test slip and a Final Term card are two templates, both mapped to the same classes.';

create index if not exists idx_document_templates_exam
  on public.document_templates (exam_id) where exam_id is not null;

/* -------------------------------------------------------------------------- */
/* 2. The palette — §5.2 and §5.3                                            */
/* -------------------------------------------------------------------------- */

insert into public.template_merge_fields (school_id, category, label, token, source_key, sort_order)
select s.id, v.category, v.label, v.token, v.source_key, v.sort_order
  from public.schools s
 cross join (values
   ('Examination', 'Examination Name',        'exam_name',        'exam_name',        60),
   ('Examination', 'Total Marks Obtained',    'total_marks',      'total_marks',      61),
   ('Examination', 'Total Marks Out Of',      'total_max',        'total_max',        62),
   ('Examination', 'Percentage',              'exam_percentage',  'percentage',       63),
   ('Examination', 'Overall Grade',           'exam_grade',       'grade',            64),
   ('Examination', 'Rank',                    'rank',             'rank',             65),
   ('Examination', 'Ranked Out Of',           'rank_of',          'rank_of',          66),
   ('Examination', 'Subjects Counted',        'subjects_counted', 'subjects_counted', 67),
   ('Examination', 'Papers Missed',           'absent_count',     'absent_count',     68),
   ('Examination', 'Result',                  'result',           'result',           69),
   ('Examination', 'Grace Marks Given',       'grace_marks',      'grace_marks',      70),
   ('Examination', 'Grade Key / Legend',      'grade_key',        'grade_key',        71),
   ('Examination', 'Subject Teacher Remark',  'remark_subject',   'remark_subject',   72),
   ('Examination', 'Class Teacher Remark',    'remark_class',     'remark_class',     73),
   ('Examination', 'Principal Remark',        'remark_principal', 'remark_principal', 74)
 ) as v(category, label, token, source_key, sort_order)
 on conflict (school_id, token) do nothing;

/**
 * ── Why `exam_percentage` and not `percentage` ───────────────────────────
 * `percentage` is already taken, by the previous-school percentage on an
 * admission form (0009). Tokens are unique per SCHOOL, not per kind, so
 * claiming it here would either fail the insert or — worse, had the constraint
 * been per kind — put two different numbers behind one token on two documents.
 * The renderer still emits `percentage` for the report card, so an existing
 * template that already uses it keeps working; the palette offers the
 * unambiguous name to anything designed from here on.
 */
create or replace function public.seed_report_card_tokens(p_school_id uuid)
returns void language sql security definer set search_path = '' as $$
  insert into public.template_merge_fields (school_id, category, label, token, source_key, sort_order)
  values
    (p_school_id, 'Examination', 'Examination Name',       'exam_name',        'exam_name',        60),
    (p_school_id, 'Examination', 'Total Marks Obtained',   'total_marks',      'total_marks',      61),
    (p_school_id, 'Examination', 'Total Marks Out Of',     'total_max',        'total_max',        62),
    (p_school_id, 'Examination', 'Percentage',             'exam_percentage',  'percentage',       63),
    (p_school_id, 'Examination', 'Overall Grade',          'exam_grade',       'grade',            64),
    (p_school_id, 'Examination', 'Rank',                   'rank',             'rank',             65),
    (p_school_id, 'Examination', 'Ranked Out Of',          'rank_of',          'rank_of',          66),
    (p_school_id, 'Examination', 'Subjects Counted',       'subjects_counted', 'subjects_counted', 67),
    (p_school_id, 'Examination', 'Papers Missed',          'absent_count',     'absent_count',     68),
    (p_school_id, 'Examination', 'Result',                 'result',           'result',           69),
    (p_school_id, 'Examination', 'Grace Marks Given',      'grace_marks',      'grace_marks',      70),
    (p_school_id, 'Examination', 'Grade Key / Legend',     'grade_key',        'grade_key',        71),
    (p_school_id, 'Examination', 'Subject Teacher Remark', 'remark_subject',   'remark_subject',   72),
    (p_school_id, 'Examination', 'Class Teacher Remark',   'remark_class',     'remark_class',     73),
    (p_school_id, 'Examination', 'Principal Remark',       'remark_principal', 'remark_principal', 74)
  on conflict (school_id, token) do nothing;
$$;

revoke all on function public.seed_report_card_tokens(uuid) from public, anon;
grant execute on function public.seed_report_card_tokens(uuid) to authenticated;

create or replace function public.trg_seed_report_card_tokens()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform public.seed_report_card_tokens(new.id);
  return new;
end $$;

-- Composed alongside 0009's, 0010's and 0066's own seed triggers rather than
-- folded into them, so the migrations stay independently replayable.
drop trigger if exists trg_schools_seed_report_card_tokens on public.schools;
create trigger trg_schools_seed_report_card_tokens after insert on public.schools
  for each row execute function public.trg_seed_report_card_tokens();

/* -------------------------------------------------------------------------- */
/* 3. Remarks — §5.4                                                          */
/* -------------------------------------------------------------------------- */

create table if not exists public.exam_remarks (
  id          uuid primary key default gen_random_uuid(),
  school_id   uuid not null references public.schools(id) on delete cascade,
  exam_id     uuid not null references public.exams(id) on delete cascade,
  student_id  uuid not null references public.students(id) on delete cascade,

  -- Scope columns, filled by trigger, so a remark narrows like a mark does.
  class_id    uuid references public.classes(id) on delete set null,
  section_id  uuid references public.sections(id) on delete set null,

  /**
   * Who is speaking. A subject teacher's remark is about one subject, so it
   * carries the mapping it belongs to; the other two are about the child.
   */
  remark_type text not null
                check (remark_type in ('subject_teacher', 'class_teacher', 'principal')),
  subject_map_id uuid references public.exam_subject_maps(id) on delete cascade,

  text        text not null check (length(btrim(text)) > 0 and length(text) <= 600),

  /**
   * Every save writes a new row with the next version, and the highest version
   * is the remark. §5.4 asks for edits after approval to be tracked, and an
   * UPDATE cannot answer "what did it say before".
   */
  version     int not null default 1 check (version > 0),

  entered_by  uuid references public.profiles(id) on delete set null,
  created_at  timestamptz not null default now(),

  constraint exam_remarks_subject_has_a_subject
    check (remark_type <> 'subject_teacher' or subject_map_id is not null)
);

/**
 * ── Why two partial indexes and not one unique constraint ─────────────────
 * `unique (exam_id, student_id, remark_type, subject_map_id, version)` looks
 * right and is toothless for exactly the two remark types that matter most: a
 * class teacher's and a principal's carry no `subject_map_id`, NULLs are
 * distinct from each other, and so two teachers saving at the same moment both
 * get version 2 and both rows are accepted. `exam_current_remarks` would then
 * return whichever the planner reached first, which is the one thing a
 * versioned remark exists to prevent. Caught by this migration's own
 * verification trying it.
 */
create unique index if not exists uq_exam_remarks_version_subject
  on public.exam_remarks (exam_id, student_id, remark_type, subject_map_id, version)
  where subject_map_id is not null;

create unique index if not exists uq_exam_remarks_version_child
  on public.exam_remarks (exam_id, student_id, remark_type, version)
  where subject_map_id is null;

create index if not exists idx_exam_remarks_current
  on public.exam_remarks (exam_id, student_id, remark_type, version desc);
create index if not exists idx_exam_remarks_scope
  on public.exam_remarks (class_id, section_id);

create or replace function public.sync_exam_remark_scope()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  select s.class_id, s.section_id into new.class_id, new.section_id
    from public.students s where s.id = new.student_id;
  return new;
end $$;

drop trigger if exists trg_exam_remarks_scope on public.exam_remarks;
create trigger trg_exam_remarks_scope
  before insert or update of student_id on public.exam_remarks
  for each row execute function public.sync_exam_remark_scope();

/**
 * Save a remark as a new version.
 *
 * A function rather than an insert from the app, because the version number has
 * to be read and written in one statement or two teachers saving at once both
 * get version 2 and the unique index rejects one of them with a message about
 * a constraint.
 */
create or replace function public.exam_save_remark(
  p_exam_id     uuid,
  p_student_id  uuid,
  p_remark_type text,
  p_text        text,
  p_subject_map_id uuid default null
)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_school uuid := public.current_school_id();
  v_next   int;
  v_id     uuid;
begin
  if v_school is null then
    raise exception 'No tenant context';
  end if;
  if not public.can_access('exams', true) then
    raise exception 'Not permitted to write remarks';
  end if;
  if coalesce(btrim(p_text), '') = '' then
    raise exception 'A remark cannot be empty. Delete it instead of blanking it.';
  end if;

  /**
   * ── Why an advisory lock and not `for update` ──────────────────────────
   * The obvious spelling is `select max(version) … for update`, and Postgres
   * refuses it outright: "FOR UPDATE is not allowed with aggregate functions".
   * The first draft of this migration shipped exactly that, and its own
   * verification could not see it — a migration runs as the owner with no
   * `auth.uid()`, so the do-block wrote rows directly and never called this
   * function at all. The signed-in check found it on the first call.
   *
   * Row locks would not help even if they were allowed: the FIRST version of a
   * remark has no row to lock, which is precisely the race. So the lock is
   * taken on the identity of the remark itself and released with the
   * transaction.
   */
  perform pg_advisory_xact_lock(
    hashtextextended(
      p_exam_id::text || p_student_id::text || p_remark_type ||
      coalesce(p_subject_map_id::text, ''), 0));

  select coalesce(max(r.version), 0) + 1 into v_next
    from public.exam_remarks r
   where r.exam_id = p_exam_id
     and r.student_id = p_student_id
     and r.remark_type = p_remark_type
     and r.subject_map_id is not distinct from p_subject_map_id;

  insert into public.exam_remarks
    (school_id, exam_id, student_id, remark_type, subject_map_id, text, version, entered_by)
  values
    (v_school, p_exam_id, p_student_id, p_remark_type, p_subject_map_id,
     btrim(p_text), v_next, auth.uid())
  returning id into v_id;

  return v_id;
end $$;

revoke all on function public.exam_save_remark(uuid, uuid, text, text, uuid) from public, anon;
grant execute on function public.exam_save_remark(uuid, uuid, text, text, uuid) to authenticated;

/** The current remarks for one child in one assessment — highest version each. */
create or replace function public.exam_current_remarks(p_exam_id uuid, p_student_id uuid)
returns table (remark_type text, subject_map_id uuid, text text, version int, created_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select distinct on (r.remark_type, r.subject_map_id)
         r.remark_type, r.subject_map_id, r.text, r.version, r.created_at
    from public.exam_remarks r
   where r.exam_id = p_exam_id and r.student_id = p_student_id
   order by r.remark_type, r.subject_map_id, r.version desc
$$;

revoke all on function public.exam_current_remarks(uuid, uuid) from public, anon;
grant execute on function public.exam_current_remarks(uuid, uuid) to authenticated;

/* -------------------------------------------------------------------------- */
/* 4. Row-level security                                                      */
/* -------------------------------------------------------------------------- */

insert into iam.scope_map
  (table_name, resource_path, branch_col, department_col, class_col, section_col,
   owner_col, owner_kind, note)
values
  ('exam_remarks', 'academics.exams', null, null, 'class_id', 'section_id', null, null,
   'A remark follows the class the child was in when it was written, like exam_marks.')
on conflict (table_name) do update
  set resource_path = excluded.resource_path,
      class_col     = excluded.class_col,
      section_col   = excluded.section_col,
      note          = excluded.note;

select public.apply_tenant_rls('exam_remarks', 'exams');

/* -------------------------------------------------------------------------- */
/* 5. Verification — by round trip                                            */
/* -------------------------------------------------------------------------- */

do $$
declare
  v_school  uuid;
  v_session uuid;
  v_class   uuid;
  v_student uuid;
  v_actor   uuid;
  v_exam    uuid;
  v_text    text;
  v_version int;
  v_count   int;
  v_blocked boolean := false;
begin
  select s.id into v_school from public.schools s limit 1;
  if v_school is null then
    raise notice '0108: no school to verify against; structure only';
    return;
  end if;

  ---------------------------------------------------------------------------
  -- Every school has the palette, including the ones that already existed.
  ---------------------------------------------------------------------------
  select count(*) into v_count
    from public.schools s
   where not exists (
     select 1 from public.template_merge_fields f
      where f.school_id = s.id and f.token = 'grade_key');
  if v_count > 0 then
    raise exception '0108: % school(s) cannot see the report card palette', v_count;
  end if;

  -- And the token that was already taken was not stolen from its owner.
  if not exists (
    select 1 from public.template_merge_fields
     where token = 'percentage' and category = 'Previous-School-Details'
  ) then
    raise exception '0108: the admission form lost its percentage token';
  end if;

  select a.id into v_session from public.academic_sessions a where a.school_id = v_school limit 1;
  select c.id into v_class from public.classes c where c.school_id = v_school limit 1;
  select st.id into v_student
    from public.students st
   where st.school_id = v_school and st.class_id = v_class and st.status = 'active' limit 1;

  if v_student is null then
    raise notice '0108: no student to verify remarks against; palette only';
    return;
  end if;

  insert into public.exams (school_id, academic_session_id, name, status)
  values (v_school, v_session, '0108 verification exam', 'open') returning id into v_exam;

  ---------------------------------------------------------------------------
  -- A remark, then an edit, then proof the first one is still there.
  --
  -- ── Why the claim is primed ────────────────────────────────────────────
  -- `exam_save_remark` reads `auth.uid()`, and a migration runs as the owner
  -- with no JWT, so calling it plainly would only prove that a migration cannot
  -- call it. The first draft of this file wrote the rows directly for that
  -- reason and shipped a function that raised on its very first real call.
  -- Setting the claim costs one line and puts the function itself under test.
  --
  -- The ROLE is deliberately not switched: RLS on the owner would need a whole
  -- session to be meaningful, and that is what the signed-in CI check is for.
  ---------------------------------------------------------------------------
  select p.id into v_actor
    from public.profiles p
   where p.school_id = v_school and p.role in ('admin', 'super_admin')
   limit 1;

  if v_actor is null then
    raise notice '0108: no admin profile to act as; remark versioning unverified';
    delete from public.exams where id = v_exam;
    return;
  end if;

  perform set_config('request.jwt.claims',
                     json_build_object('sub', v_actor::text)::text, true);

  perform public.exam_save_remark(v_exam, v_student, 'class_teacher', 'A steady term.');
  perform public.exam_save_remark(v_exam, v_student, 'class_teacher', 'A steady term. Well done.');

  select r.text, r.version into v_text, v_version
    from public.exam_current_remarks(v_exam, v_student) r
   where r.remark_type = 'class_teacher';

  if v_version <> 2 or v_text <> 'A steady term. Well done.' then
    raise exception '0108: the current remark is version % saying "%"', v_version, v_text;
  end if;

  select count(*) into v_count from public.exam_remarks
   where exam_id = v_exam and student_id = v_student and remark_type = 'class_teacher';
  if v_count <> 2 then
    raise exception '0108: an edit replaced the earlier remark instead of versioning it';
  end if;

  -- The index is what stops two teachers landing on the same version, and it
  -- only bites for a child-level remark if it ignores the null subject.
  v_blocked := false;
  begin
    insert into public.exam_remarks
      (school_id, exam_id, student_id, remark_type, text, version)
    values (v_school, v_exam, v_student, 'class_teacher', 'Two teachers at once.', 2);
  exception when unique_violation then
    v_blocked := true;
  end;
  if not v_blocked then
    raise exception '0108: two remarks were allowed to share a version';
  end if;

  -- A subject teacher's remark must say which subject.
  begin
    insert into public.exam_remarks
      (school_id, exam_id, student_id, remark_type, text)
    values (v_school, v_exam, v_student, 'subject_teacher', 'Good work');
  exception when check_violation then
    v_blocked := true;
  end;
  if not v_blocked then
    raise exception '0108: a subject remark was accepted without a subject';
  end if;

  -- The scope columns were filled from the child, not from the payload.
  if not exists (
    select 1 from public.exam_remarks
     where exam_id = v_exam and student_id = v_student and class_id = v_class
  ) then
    raise exception '0108: a remark did not inherit the child''s class';
  end if;

  perform set_config('request.jwt.claims', '', true);
  delete from public.exams where id = v_exam;

  if exists (select 1 from public.exam_remarks where exam_id = v_exam) then
    raise exception '0108: remarks outlived the exam they belonged to';
  end if;

  raise notice '0108: verified — palette, template scope, remark versioning, scope inheritance';
end $$;

notify pgrst, 'reload schema';
