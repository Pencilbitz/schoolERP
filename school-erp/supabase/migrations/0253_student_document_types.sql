-- =============================================================================
-- 0253 — A student document is not an admission document.
--
-- ── What was wrong ─────────────────────────────────────────────────────────
-- 0102 made `admission_documents` do two jobs. Its comment argued the case:
--
--   "A school configures 'Birth certificate, required, classes I-V' once,
--    under Settings → Admission documents. A second master for student
--    documents would ask it to type the same list twice."
--
-- That is true of the documents the two lists share, and it is the whole
-- argument only if the two lists ARE the same list. They are not. An admission
-- checklist is what an applicant must hand over before a seat is confirmed —
-- birth certificate, transfer certificate, the previous school's report. A
-- student checklist is what an enrolled child's file must hold for as long as
-- they are on the roll, and it keeps growing after admission: the bank
-- passbook for the scholarship, the bus pass undertaking, the medical
-- fitness certificate the sports teacher collects every year.
--
-- Because there was one master, adding "Bank passbook" to a child's file meant
-- adding it to the admission checklist — where it then flagged every applicant
-- at the counter as missing a document nobody had asked them for. A school's
-- only way out was to attach it as a one-off per child, which is the same as
-- not having a checklist. Registrars did the second thing.
--
-- ── What this does ─────────────────────────────────────────────────────────
-- Splits the master in two and keeps the child's file showing both:
--
--   admission_documents      -> collected from APPLICANTS  (admissions grant)
--   student_document_types   -> collected from STUDENTS    (students grant)
--
-- The grants are the second reason for two tables rather than a column. The
-- person who maintains the student list is the office clerk holding
-- `students`, frequently nothing else; `admission_documents` has demanded the
-- `admissions` grant since 0005 and must go on doing so, or a clerk editing
-- their own list would be editing the admission counter's.
--
-- ── Nothing is retyped, and nothing moves ──────────────────────────────────
-- Every existing checklist line stays exactly where it is, on the admission
-- list, still carried forward into a child's file by `confirm_admission`. The
-- new table starts empty: it holds only what a school adds to it from now on.
-- No school is asked to re-enter anything, and no `document_id` changes.
--
-- ── One name belongs to one list ───────────────────────────────────────────
-- `student_documents` is unique on (student_id, name) — 0102's key, and the
-- thing that makes re-scanning a smudged certificate replace rather than
-- duplicate. So a name on both masters would be two checklist lines competing
-- for one row of a child's file, and the file would show the same document
-- twice with one of the two permanently pending. A trigger on each table
-- refuses the collision at the point somebody types it, where it can be
-- explained, rather than at the point a clerk wonders why the birth
-- certificate is listed twice.
--
-- ── The reports keep working, for both lists ───────────────────────────────
-- `student_document_checklist()` (0111) is the one seam every compliance
-- reader goes through, and it is SECURITY DEFINER precisely so a clerk with
-- only `students` can read the master. It now returns the union of the two
-- tables plus a `kind` saying which list a line came from, so the compliance
-- screen counts student documents the day the feature ships rather than in a
-- follow-up nobody writes.
--
-- Idempotent — safe to run repeatedly.
-- =============================================================================

/* -------------------------------------------------------------------------- */
/* 1. The student master                                                      */
/*                                                                            */
/* Deliberately the same shape as `admission_documents`: a school that has     */
/* learnt one of these screens has learnt both, and an empty `class_names`     */
/* means every class on both — the convention 0005, 0225 and 0233 share.       */
/* -------------------------------------------------------------------------- */

create table if not exists public.student_document_types (
  id          uuid primary key default gen_random_uuid(),
  school_id   uuid not null references public.schools(id) on delete cascade,
  name        text not null check (length(btrim(name)) >= 1),
  is_required boolean not null default false,
  -- Classes this is collected for, by NAME rather than by id, so the list
  -- survives a session rollover — 0005's reasoning, unchanged.
  class_names text[] not null default '{}',
  sort_order  int not null default 0,
  created_at  timestamptz not null default now(),
  unique (school_id, name)
);

create index if not exists idx_student_doc_types_school
  on public.student_document_types (school_id, sort_order);

comment on table public.student_document_types is
  'What an enrolled child''s file must hold, as against admission_documents '
  'which is what an APPLICANT hands over. Two lists because they are collected '
  'by different people, from different people, at different times — see 0253.';

/* -------------------------------------------------------------------------- */
/* 2. One name, one list                                                      */
/*                                                                            */
/* SECURITY DEFINER on purpose and unavoidably: the clerk adding a student     */
/* document type holds `students` and usually not `admissions`, so under       */
/* invoker rights the guard would read an empty `admission_documents` and wave */
/* every collision through. It reads two name columns within one school and    */
/* returns nothing, which is the smallest thing that can answer the question.  */
/*                                                                            */
/* Case- and space-insensitive: "Birth Certificate" and "birth certificate "   */
/* are the same document to everybody except a unique index.                   */
/* -------------------------------------------------------------------------- */

create or replace function public.guard_document_name_one_list()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_table_name = 'student_document_types' then
    if exists (
      select 1 from public.admission_documents d
       where d.school_id = new.school_id
         and lower(btrim(d.name)) = lower(btrim(new.name)))
    then
      raise exception
        '“%” is already on the admission checklist. A document belongs to one '
        'list or the other, or it would appear twice on every child''s file.',
        btrim(new.name);
    end if;
  else
    if exists (
      select 1 from public.student_document_types t
       where t.school_id = new.school_id
         and lower(btrim(t.name)) = lower(btrim(new.name)))
    then
      raise exception
        '“%” is already on the student document list. A document belongs to one '
        'list or the other, or it would appear twice on every child''s file.',
        btrim(new.name);
    end if;
  end if;
  return new;
end $$;

comment on function public.guard_document_name_one_list() is
  'Refuses a checklist name already used by the other document master. Definer '
  'because the two lists are edited under different grants — see 0253.';

drop trigger if exists trg_student_doc_types_one_list on public.student_document_types;
create trigger trg_student_doc_types_one_list
  before insert or update of name on public.student_document_types
  for each row execute function public.guard_document_name_one_list();

drop trigger if exists trg_admission_documents_one_list on public.admission_documents;
create trigger trg_admission_documents_one_list
  before insert or update of name on public.admission_documents
  for each row execute function public.guard_document_name_one_list();

/* -------------------------------------------------------------------------- */
/* 3. Who may read and write it                                               */
/*                                                                            */
/* `students`, not `admissions` — that is half the point of the split. No      */
/* class or section column: a document TYPE is school-wide configuration, and  */
/* the per-child rows in `student_documents` already carry the narrowing       */
/* (0102 §5). Same answer `health_medicines` gave in 0164.                     */
/* -------------------------------------------------------------------------- */

insert into iam.scope_map
  (table_name, resource_path, branch_col, department_col, class_col, section_col,
   owner_col, owner_kind, note)
values
  ('student_document_types', 'students.list', null, null, null, null, null, null,
   'School-wide configuration; the per-child rows in student_documents carry the narrowing.')
on conflict (table_name) do update
  set resource_path = excluded.resource_path,
      note          = excluded.note;

select public.apply_tenant_rls('student_document_types', 'students');

/* -------------------------------------------------------------------------- */
/* 4. The checklist, now two lists                                            */
/*                                                                            */
/* Dropped rather than replaced: adding an OUT column changes the row type and */
/* Postgres refuses that in place — 0114's note, same situation. The two       */
/* compliance functions below call this one through a string body, so no       */
/* dependency blocks the drop; both are recreated anyway to carry `kind`.      */
/*                                                                            */
/* Still SECURITY DEFINER, still gated on `students` view, and now gated on it */
/* for both halves: 0111's argument for the first table is exactly the same    */
/* argument for the second.                                                    */
/* -------------------------------------------------------------------------- */

drop function if exists public.student_document_checklist();

create function public.student_document_checklist()
returns table (
  id          uuid,
  name        text,
  is_required boolean,
  class_names text[],
  sort_order  integer,
  -- Which list this line came from. Read by the child's file to say so out
  -- loud, and by the compliance screen to group by it.
  kind        text
)
language sql stable security definer set search_path = public as $$
  select d.id, d.name, d.is_required, d.class_names, d.sort_order, 'admission'::text as kind
    from public.admission_documents d
   where d.school_id = public.current_school_id()
     and public.can_access('students', false)
  union all
  select t.id, t.name, t.is_required, t.class_names, t.sort_order, 'student'::text as kind
    from public.student_document_types t
   where t.school_id = public.current_school_id()
     and public.can_access('students', false)
  -- 'admission' sorts before 'student', which is also the order a document is
  -- met in: what was handed over at the counter, then what accumulated after.
  --
  -- By ORDINAL, not by name. A set operation's ORDER BY may only name output
  -- columns, and every one of these names is also an OUT parameter of the
  -- enclosing function — `kind`, `name`, `sort_order` — which a SQL function
  -- body resolves ambiguously. Positions have neither problem.
  order by 6, 3 desc, 5, 2
$$;

revoke all on function public.student_document_checklist() from public, anon;
grant execute on function public.student_document_checklist() to authenticated;

comment on function public.student_document_checklist() is
  'Both document masters by name only, for anybody holding the students grant. '
  'Carries no per-child data — see 0111 — and a `kind` per row since 0253.';

/* -------------------------------------------------------------------------- */
/* 5. The counts, per list                                                    */
/*                                                                            */
/* 0114's body verbatim but for `kind`, which is carried through the CTE and   */
/* into the grouping so the report reads as two sections rather than one       */
/* alphabetical run in which "Bank passbook" sits between two admission        */
/* documents and nobody can tell why.                                          */
/*                                                                            */
/* Still SECURITY INVOKER. 0111 §"Why the aggregate is SECURITY INVOKER"       */
/* holds unchanged and this migration must not quietly undo it.                */
/* -------------------------------------------------------------------------- */

drop function if exists public.student_document_compliance(uuid, text);

create function public.student_document_compliance(
  p_session_id uuid default null,
  p_class_name text default null
)
returns table (
  document_id   uuid,
  name          text,
  is_required   boolean,
  kind          text,
  applicable    bigint,
  collected     bigint,
  soft_copy     bigint,
  expired       bigint,
  expiring_soon bigint,
  missing       bigint
)
language sql stable set search_path = public as $$
  with scoped as (
    select
      d.id   as document_id,
      d.name,
      d.is_required,
      d.kind,
      d.sort_order,
      s.id   as student_id,
      sd.status,
      sd.expires_on,
      -- One state per student per document, so every count below is a filter
      -- on the same expression and they cannot drift apart.
      case
        when sd.status is null then 'missing'
        when sd.status in ('collected', 'soft_copy')
             and sd.expires_on is not null
             and sd.expires_on < current_date then 'expired'
        when sd.status = 'collected' then 'collected'
        when sd.status = 'soft_copy' then 'soft_copy'
        else 'missing'
      end as state
    from public.student_document_checklist() d
    join public.students s
      on s.status = 'active'
     and not s.promoted
     and (p_session_id is null or s.academic_session_id = p_session_id)
     and (p_class_name is null or s.class_name = p_class_name)
     and (cardinality(d.class_names) = 0 or s.class_name = any (d.class_names))
    left join lateral (
      select x.status, x.expires_on
        from public.student_documents x
       where x.student_id = s.id
         -- Matched on id OR name: `document_id` is nullable by design and
         -- points only at `admission_documents`, so a student-list line is
         -- reached by name alone. That is exact rather than approximate
         -- because §2 forbids the same name on both lists.
         and (x.document_id = d.id or x.name = d.name)
       order by case x.status when 'collected' then 0 when 'soft_copy' then 1 else 2 end
       limit 1
    ) sd on true
  )
  select
    document_id,
    name,
    is_required,
    kind,
    count(student_id),
    count(*) filter (where state = 'collected'),
    count(*) filter (where state = 'soft_copy'),
    count(*) filter (where state = 'expired'),
    -- Valid today, gone within the horizon. Inside `collected`, not beside it.
    count(*) filter (
      where state = 'collected'
        and expires_on is not null
        and expires_on <= current_date + 60
    ),
    count(*) filter (where state = 'missing')
  from scoped
  group by document_id, name, is_required, kind, sort_order
  order by kind, is_required desc, sort_order, name
$$;

revoke all on function public.student_document_compliance(uuid, text) from public, anon;
grant execute on function public.student_document_compliance(uuid, text) to authenticated;

/* -------------------------------------------------------------------------- */
/* 6. The chase list                                                          */
/*                                                                            */
/* 0114's body unchanged. It takes a document id and both masters use          */
/* `gen_random_uuid()`, so it needs no notion of which list the id came from.  */
/* Recreated only because §4 changed the row type of the function it reads.    */
/* -------------------------------------------------------------------------- */

drop function if exists public.students_missing_document(uuid, uuid, text);

create function public.students_missing_document(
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
  current_status text,
  expires_on     date
)
language sql stable set search_path = public as $$
  select
    s.id, s.first_name, s.last_name, s.admission_no, s.class_name, s.section,
    case
      when sd.status is null then 'missing'
      when sd.status in ('collected', 'soft_copy')
           and sd.expires_on is not null
           and sd.expires_on < current_date then 'expired'
      else sd.status
    end,
    sd.expires_on
  from public.student_document_checklist() d
  join public.students s
    on s.status = 'active'
   and not s.promoted
   and (p_session_id is null or s.academic_session_id = p_session_id)
   and (p_class_name is null or s.class_name = p_class_name)
   and (cardinality(d.class_names) = 0 or s.class_name = any (d.class_names))
  left join lateral (
    select x.status, x.expires_on
      from public.student_documents x
     where x.student_id = s.id
       and (x.document_id = d.id or x.name = d.name)
     order by case x.status when 'collected' then 0 when 'soft_copy' then 1 else 2 end
     limit 1
  ) sd on true
  where d.id = p_document_id
    -- Not in hand OR no longer valid. Written as the SAME state expression as
    -- the SELECT above and NOT as `not (status = 'collected' ...)`, which is a
    -- three-valued-logic trap that drops every child with no row at all. See
    -- 0114 for the round trip that caught it.
    and (case
           when sd.status is null then 'missing'
           when sd.status in ('collected', 'soft_copy')
                and sd.expires_on is not null
                and sd.expires_on < current_date then 'expired'
           else sd.status
         end) <> 'collected'
  order by
    -- Expired first: a lapsed certificate is a live problem, a never-collected
    -- one is a standing chore.
    case when sd.expires_on is not null and sd.expires_on < current_date then 0 else 1 end,
    s.class_name, s.section, lower(s.first_name), lower(coalesce(s.last_name, ''))
$$;

revoke all on function public.students_missing_document(uuid, uuid, text) from public, anon;
grant execute on function public.students_missing_document(uuid, uuid, text) to authenticated;

/* -------------------------------------------------------------------------- */
/* 7. Prove it                                                                */
/*                                                                            */
/* The functions themselves cannot be exercised here: every one of them opens  */
/* with `current_school_id()` or `can_access`, both null/false for the         */
/* migration role, so calling them would test the guards and nothing else —    */
/* 0111's note, still true. The trigger CAN be exercised, because it reads     */
/* two tables within one school and needs no session, so it is, against a      */
/* probe school that is purged afterwards through `purge_school()`.            */
/* -------------------------------------------------------------------------- */

do $$
declare
  v_school uuid;
  v_raised boolean := false;
  v_def    text;
begin
  ----------------------------------------------------------------------------
  -- The split itself
  ----------------------------------------------------------------------------
  if to_regclass('public.student_document_types') is null then
    raise exception '0253: student_document_types was not created';
  end if;

  -- It must be readable under `students`, not `admissions`, or the clerk this
  -- whole migration is for still cannot open their own list.
  if not exists (
    select 1 from pg_policies
     where schemaname = 'public'
       and tablename = 'student_document_types'
       and policyname = 'student_document_types_select'
       and qual like '%''students''%')
  then
    raise exception '0253: student_document_types is not gated on the students grant';
  end if;

  ----------------------------------------------------------------------------
  -- The reports
  ----------------------------------------------------------------------------
  -- Both aggregates must stay invoker, or a class teacher counts — and names —
  -- the whole school.
  if exists (
    select 1 from pg_proc
     where proname in ('student_document_compliance', 'students_missing_document')
       and prosecdef)
  then
    raise exception '0253: an aggregate became SECURITY DEFINER — that bypasses the narrowing policies';
  end if;

  -- The checklist helper must stay definer, or it reads empty for exactly the
  -- roles it exists for.
  if not exists (
    select 1 from pg_proc where proname = 'student_document_checklist' and prosecdef) then
    raise exception '0253: student_document_checklist is not SECURITY DEFINER';
  end if;

  -- ...and must still be gated, and must now read BOTH masters, or the split
  -- shipped a list the reports cannot see.
  select pg_get_functiondef(oid) into v_def
    from pg_proc where proname = 'student_document_checklist';
  if v_def not like '%current_school_id()%' or v_def not like '%can_access(%' then
    raise exception '0253: the definer helper lost its tenant or permission guard';
  end if;
  if v_def not like '%student_document_types%' or v_def not like '%admission_documents%' then
    raise exception '0253: student_document_checklist does not read both masters';
  end if;

  -- The index 0102 created for the compliance question must still exist.
  if not exists (select 1 from pg_indexes where indexname = 'idx_student_documents_status') then
    raise exception '0253: idx_student_documents_status is gone — the report it serves is now a scan';
  end if;

  ----------------------------------------------------------------------------
  -- The one-name-one-list guard, exercised in both directions
  ----------------------------------------------------------------------------
  insert into public.schools (name, code)
  values ('0253 probe', '0253PROBE')
  returning id into v_school;

  insert into public.admission_documents (school_id, name) values (v_school, 'Birth certificate');

  -- Same name on the other list, differing only in case and padding.
  begin
    insert into public.student_document_types (school_id, name)
    values (v_school, '  birth CERTIFICATE ');
  exception when others then
    v_raised := true;
  end;
  if not v_raised then
    raise exception '0253: the student list accepted a name already on the admission checklist';
  end if;

  -- And the way round the trigger on the other table has to answer.
  insert into public.student_document_types (school_id, name) values (v_school, 'Bank passbook');
  v_raised := false;
  begin
    insert into public.admission_documents (school_id, name) values (v_school, 'bank passbook');
  exception when others then
    v_raised := true;
  end;
  if not v_raised then
    raise exception '0253: the admission checklist accepted a name already on the student list';
  end if;

  -- A distinct name on each list is the normal case and must go through.
  insert into public.student_document_types (school_id, name, is_required, class_names)
  values (v_school, 'Medical fitness certificate', true, array['I', 'II']);

  -- A school two rows down must be unaffected: the guard is per tenant, not
  -- global. A shared name across schools is not a collision.
  declare
    v_other uuid;
  begin
    insert into public.schools (name, code)
    values ('0253 probe two', '0253PROBE2')
    returning id into v_other;
    insert into public.student_document_types (school_id, name) values (v_other, 'Birth certificate');
    perform public.purge_school(v_other);
  end;

  -- A probe school cannot be plain-deleted: its dependants are spread across
  -- tables this migration knows nothing about. See purge_school().
  perform public.purge_school(v_school);
end $$;

notify pgrst, 'reload schema';
