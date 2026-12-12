-- =============================================================================
-- 0084 — One spine for every document a school hands over.
--
-- A school issues bonafide certificates, character certificates, transfer
-- certificates, identity cards — for children and for staff — one at a time and
-- a class at a time. Today exactly one of those eight combinations has a record
-- behind it: `student_letters`. Everything else is printed and forgotten, which
-- means "reprint the card we gave her in April" and "what went out for V-B last
-- term" have no answer, and a school that redesigns a template cannot reproduce
-- what the old one said.
--
-- Eight screens over eight tables would drift within a year. So one table
-- records what was issued, to whom, under which number and with which
-- hand-typed values, and every screen is a view of it.
--
-- ── What is deliberately NOT in it ─────────────────────────────────────────
-- The transfer certificate keeps living on `student_exits`, because a TC is not
-- merely a document: it is the end of an approval that checked a balance and
-- recorded who let a debt go. Those are facts about the exit, not about the
-- paper. The register unions the two so an office sees one list, and the view
-- is read-only, which keeps the exit process the only way a TC comes into
-- being.
--
-- ── Typed values, kept ─────────────────────────────────────────────────────
-- Every certificate has lines no table can answer: conduct, the purpose the
-- bonafide is for, "promoted to class", a remark. 0069 printed conduct blank
-- rather than invent a judgement about a child — right, but it left the clerk
-- with a pen. Now the issuer types what the template asks and it is KEPT, keyed
-- by the template's own token, so a reprint says what the original said and a
-- correction is an edit rather than a second certificate with a second number.
--
-- ── Numbers that cannot collide ────────────────────────────────────────────
-- `next_letter_no` (0007) numbered by counting existing rows — `count(*) + 1`.
-- Two clerks issuing at the same moment got the same number, and deleting a
-- letter made the next one reuse a number already on paper in somebody's file.
-- A counter that only ever moves forward replaces it, on the same pattern the
-- admission and receipt series already use.
-- =============================================================================

/* -------------------------------------------------------------------------- */
/* 1. Settings that belong to the student module                              */
/* -------------------------------------------------------------------------- */

create table if not exists public.student_settings (
  school_id              uuid primary key references public.schools(id) on delete cascade,

  /*
   * Whether an exit has to be approved before a certificate can be issued.
   *
   * On by default: every school running today has had approval enforced, and a
   * migration must not quietly remove a control. Switching it off does NOT
   * weaken the database rule that a TC is only issued against an approved exit
   * — the request approves itself, in the same transaction, recorded against
   * whoever raised it. The trail still names a person; it stops pretending two
   * people looked at it.
   */
  exit_approval_required boolean not null default true,
  options                jsonb   not null default '{}'::jsonb,

  created_at             timestamptz not null default now(),
  updated_at             timestamptz not null default now()
);

comment on table public.student_settings is
  'Per-tenant settings for the student module. Separate from school_settings, '
  'which is gated on the settings page — the exit flow must be able to read '
  'its own rule with nothing more than the students grant.';

drop trigger if exists trg_student_settings_touch on public.student_settings;
create trigger trg_student_settings_touch before update on public.student_settings
  for each row execute function public.touch_updated_at();

select public.apply_tenant_rls('student_settings', 'students');

/* -------------------------------------------------------------------------- */
/* 2. Numbers that only move forward                                          */
/* -------------------------------------------------------------------------- */

create table if not exists public.document_counters (
  school_id uuid not null references public.schools(id) on delete cascade,
  -- What is being counted, as one string: 'letter|Bonafide Certificate|V'.
  -- A series per school, per design, per class, which is how schools number
  -- letters and how 0007 numbered them before this.
  series    text not null,
  next      integer not null default 1 check (next >= 1),
  primary key (school_id, series)
);

comment on table public.document_counters is
  'One forward-only counter per numbering series. Replaces counting rows, '
  'which handed the same number to two clerks at once and reused a number '
  'after a deletion. See 0084.';

alter table public.document_counters enable row level security;

-- Read for the tenant; never written except through the definer function below,
-- which is what makes "only forward" a property of the database rather than a
-- convention in the application.
drop policy if exists document_counters_select on public.document_counters;
create policy document_counters_select on public.document_counters
  for select to authenticated
  using (school_id = (select public.current_school_id()));

create or replace function public.next_document_no(
  p_school_id uuid, p_series text, p_prefix text, p_pad int default 3)
returns text language plpgsql security definer set search_path = public as $$
declare
  v_next int;
begin
  insert into public.document_counters (school_id, series)
  values (p_school_id, p_series)
  on conflict (school_id, series) do nothing;

  -- The UPDATE takes the row lock, so two callers queue rather than collide.
  update public.document_counters
     set next = next + 1
   where school_id = p_school_id and series = p_series
  returning next - 1 into v_next;

  return p_prefix || lpad(v_next::text, p_pad, '0');
end $$;

comment on function public.next_document_no(uuid, text, text, int) is
  'The next number in a series, consumed atomically. Definer, because the '
  'counter must move for a caller who may not write the counter table.';

revoke all on function public.next_document_no(uuid, text, text, int) from public, anon;
grant execute on function public.next_document_no(uuid, text, text, int) to authenticated;

/* -------------------------------------------------------------------------- */
/* 3. Bulk runs                                                               */
/* -------------------------------------------------------------------------- */

create table if not exists public.document_batches (
  id            uuid primary key default gen_random_uuid(),
  school_id     uuid not null references public.schools(id) on delete cascade,
  subject_type  text not null check (subject_type in ('student', 'staff')),
  kind          text not null check (kind in ('letter', 'id_card')),
  template_id   uuid references public.document_templates(id) on delete set null,
  template_name text,
  -- What the run covered, in the words the school picked it with.
  scope_label   text,
  count         integer not null default 0,
  created_by    uuid references public.profiles(id) on delete set null,
  created_at    timestamptz not null default now()
);

comment on table public.document_batches is
  'One bulk run: what was covered, which design, how many came out. The '
  'documents themselves are ordinary rows in issued_documents carrying '
  'batch_id, so a bulk certificate and a single one are the same thing to '
  'every screen that reads them.';

/* -------------------------------------------------------------------------- */
/* 4. The register itself                                                     */
/* -------------------------------------------------------------------------- */

create table if not exists public.issued_documents (
  id            uuid primary key default gen_random_uuid(),
  school_id     uuid not null references public.schools(id) on delete cascade,

  /*
   * Exactly one subject, held as two real foreign keys rather than a
   * (type, id) pair. A polymorphic id has no referential integrity: the day a
   * student is deleted, a pair-shaped row becomes a document about nobody, and
   * nothing in the database notices.
   */
  student_id    uuid references public.students(id) on delete cascade,
  staff_id      uuid references public.staff(id) on delete cascade,
  constraint issued_documents_one_subject
    check ((student_id is not null) <> (staff_id is not null)),

  kind          text not null check (kind in ('letter', 'id_card')),
  template_id   uuid references public.document_templates(id) on delete set null,
  template_name text,

  -- Where the person was when it was issued. Snapshotted, because a bonafide
  -- says the child was in Class V and goes on saying so after they move up.
  class_name    text,
  section       text,
  department    text,

  document_no   text,
  -- Values typed by hand at issue time, keyed by the template token they
  -- answer. A reissue re-merges the record and reuses these.
  fields        jsonb not null default '{}'::jsonb,

  batch_id      uuid references public.document_batches(id) on delete set null,
  issued_by     uuid references public.profiles(id) on delete set null,
  issued_at     timestamptz not null default now()
);

comment on table public.issued_documents is
  'Every letter, certificate and identity card issued to a student or a staff '
  'member: who it was for, which design, under which number, and what was '
  'typed on it. Transfer certificates are the one exception — they live on '
  'student_exits, because they are the end of an approval. See 0084.';

create index if not exists idx_issued_documents_school
  on public.issued_documents(school_id, issued_at desc);
create index if not exists idx_issued_documents_student
  on public.issued_documents(student_id, issued_at desc);
create index if not exists idx_issued_documents_staff
  on public.issued_documents(staff_id, issued_at desc);
create index if not exists idx_issued_documents_batch
  on public.issued_documents(batch_id);

/*
 * ── Why these policies are written out rather than generated ───────────────
 * `apply_tenant_rls` binds a table to ONE page key, and this table holds rows
 * about two kinds of person governed by different grants — and, for children,
 * two grants: a school separates "may read the roll" from "may issue letters",
 * and that separation has to survive the two being stored together.
 *
 * So the page key is derived per row: a student's letter answers to
 * student_letters, a student's card to students, and anything about a staff
 * member to staff.
 */
create or replace function public.issued_document_page(p_kind text, p_is_student boolean)
returns text language sql immutable set search_path = '' as $$
  select case
           when not p_is_student then 'staff'
           when p_kind = 'letter' then 'student_letters'
           else 'students'
         end
$$;

grant execute on function public.issued_document_page(text, boolean) to authenticated;

alter table public.issued_documents enable row level security;
alter table public.document_batches enable row level security;

do $$
declare
  t text;
begin
  foreach t in array array['issued_documents', 'document_batches'] loop
    execute format('drop policy if exists %I on public.%I', t || '_select', t);
    execute format('drop policy if exists %I on public.%I', t || '_write',  t);
  end loop;
end $$;

create policy issued_documents_select on public.issued_documents
  for select to authenticated
  using (
    school_id = (select public.current_school_id())
    and (select public.can_access(
           public.issued_document_page(kind, student_id is not null), false)));

create policy issued_documents_write on public.issued_documents
  for all to authenticated
  using (
    school_id = (select public.current_school_id())
    and (select public.can_access(
           public.issued_document_page(kind, student_id is not null), true)))
  with check (
    school_id = (select public.current_school_id())
    and (select public.can_access(
           public.issued_document_page(kind, student_id is not null), true)));

create policy document_batches_select on public.document_batches
  for select to authenticated
  using (
    school_id = (select public.current_school_id())
    and (select public.can_access(
           public.issued_document_page(kind, subject_type = 'student'), false)));

create policy document_batches_write on public.document_batches
  for all to authenticated
  using (
    school_id = (select public.current_school_id())
    and (select public.can_access(
           public.issued_document_page(kind, subject_type = 'student'), true)))
  with check (
    school_id = (select public.current_school_id())
    and (select public.can_access(
           public.issued_document_page(kind, subject_type = 'student'), true)));

/* -------------------------------------------------------------------------- */
/* 5. What was typed on a transfer certificate                                */
/* -------------------------------------------------------------------------- */

alter table public.student_exits
  add column if not exists certificate_fields jsonb not null default '{}'::jsonb;

comment on column public.student_exits.certificate_fields is
  'Values typed by hand when the certificate was issued, keyed by the template '
  'token they answer — conduct, promoted_to, remarks. Kept so a reprint says '
  'what the original said, and so a correction is an edit rather than a second '
  'certificate. See 0084.';

/* -------------------------------------------------------------------------- */
/* 6. The letters already issued come across, numbers and all                 */
/* -------------------------------------------------------------------------- */

insert into public.issued_documents
  (id, school_id, student_id, kind, template_id, template_name,
   class_name, section, document_no, issued_by, issued_at)
select l.id, l.school_id, l.student_id, 'letter', l.template_id, l.template_name,
       l.class_name, l.section, l.letter_no, l.created_by, l.created_at
  from public.student_letters l
 where l.student_id is not null
   and not exists (select 1 from public.issued_documents d where d.id = l.id);

-- And the counters start where those letters left off, so the next number
-- issued is the next one — not one already sitting in a parent's file.
insert into public.document_counters (school_id, series, next)
select d.school_id,
       'letter|' || coalesce(d.template_name, '') || '|' || coalesce(d.class_name, ''),
       count(*) + 1
  from public.issued_documents d
 where d.kind = 'letter'
 group by 1, 2
on conflict (school_id, series) do nothing;

comment on table public.student_letters is
  'Superseded by issued_documents (0084), which holds staff documents and '
  'identity cards as well. Every row has been copied across, keeping its id. '
  'Left in place rather than dropped so a rollback of the application does not '
  'lose the register; it may be dropped once 0084 has been live for a term.';

/* -------------------------------------------------------------------------- */
/* 7. One register over both kinds                                            */
/* -------------------------------------------------------------------------- */

/*
 * `security_invoker` so each half is filtered by the caller's own policies.
 * A definer view over a UNION hands both halves to whoever can read either,
 * which is the kind of leak a union makes easy and quiet.
 *
 * The class and section on a transfer certificate come from the student record
 * rather than a snapshot, because a leaver is not promoted afterwards: the row
 * still says the class they left from. A letter carries its own copy, because
 * the child stays and moves up.
 */
create or replace view public.student_certificates
with (security_invoker = true) as
  select d.id,
         d.kind,
         d.school_id,
         d.student_id,
         d.staff_id,
         d.template_id            as type_id,
         d.template_name          as type_name,
         d.class_name,
         d.section,
         d.document_no            as certificate_no,
         d.issued_at,
         d.issued_by,
         d.batch_id
    from public.issued_documents d
  union all
  select e.id,
         'transfer_certificate'::text,
         e.school_id,
         e.student_id,
         null::uuid,
         null::uuid,
         'Transfer Certificate'::text,
         s.class_name,
         s.section,
         e.tc_no,
         coalesce(e.issued_on::timestamptz, e.requested_at),
         e.issued_by,
         null::uuid
    from public.student_exits e
    join public.students s on s.id = e.student_id
   where e.status = 'issued'
     and e.tc_no is not null;

comment on view public.student_certificates is
  'Every document a school has issued, of every kind, newest first. Read-only '
  'by construction: a transfer certificate is created by the exit process and '
  'nowhere else.';

revoke all on public.student_certificates from public, anon;
grant select on public.student_certificates to authenticated;

/* -------------------------------------------------------------------------- */
/* Self-verification                                                          */
/* -------------------------------------------------------------------------- */
do $$
declare
  v_school  uuid;
  v_session uuid;
  v_student uuid;
  v_staff   uuid;
  v_exit    uuid;
  v_count   int;
  v_kind    text;
  v_no_a    text;
  v_no_b    text;
begin
  insert into public.schools (name, code) values ('zz-probe-0084', 'zzp0084')
    returning id into v_school;
  insert into public.academic_sessions (school_id, name, is_active)
    values (v_school, '2026-27', true) returning id into v_session;

  insert into public.students
    (school_id, academic_session_id, first_name, admission_no, class_name, section)
  values (v_school, v_session, 'Probe Child', 'ZZ0084', 'V', 'B')
    returning id into v_student;

  insert into public.staff (school_id, first_name, status)
  values (v_school, 'Probe Teacher', 'active') returning id into v_staff;

  /* ---- Numbers move forward, and never twice ---------------------------- */
  v_no_a := public.next_document_no(v_school, 'letter|Bonafide|V', 'BON/V/');
  v_no_b := public.next_document_no(v_school, 'letter|Bonafide|V', 'BON/V/');
  if v_no_a = v_no_b then
    raise exception '0084: the same number was issued twice (%)', v_no_a;
  end if;
  if v_no_a <> 'BON/V/001' or v_no_b <> 'BON/V/002' then
    raise exception '0084: the series read % then %', v_no_a, v_no_b;
  end if;

  insert into public.issued_documents
    (school_id, student_id, kind, template_name, class_name, section, document_no, fields)
  values (v_school, v_student, 'letter', 'Bonafide Certificate', 'V', 'B', v_no_a,
          jsonb_build_object('purpose', 'Passport application'));

  insert into public.issued_documents
    (school_id, staff_id, kind, template_name, department, document_no)
  values (v_school, v_staff, 'letter', 'Experience Certificate', 'Science', 'EXP/001');

  -- A document is about a child or a member of staff, never both and never
  -- neither: the constraint is what stops a register of documents about nobody.
  begin
    insert into public.issued_documents (school_id, kind, template_name)
    values (v_school, 'letter', 'Orphan');
    raise exception '0084: a document was issued to nobody';
  exception when others then
    if sqlerrm like '0084:%' then raise; end if;
  end;

  begin
    insert into public.issued_documents
      (school_id, student_id, staff_id, kind, template_name)
    values (v_school, v_student, v_staff, 'letter', 'Both');
    raise exception '0084: a document was issued to a child and a teacher at once';
  exception when others then
    if sqlerrm like '0084:%' then raise; end if;
  end;

  /* ---- The register unions both sources -------------------------------- */
  insert into public.student_exits
    (school_id, student_id, leaving_date, reason, status)
  values (v_school, v_student, current_date, 'Family relocating', 'requested')
    returning id into v_exit;

  -- A requested exit is not a certificate. Listing it as one would have a
  -- school hand over a document that does not exist.
  select count(*) into v_count
    from public.student_certificates where school_id = v_school;
  if v_count <> 2 then
    raise exception '0084: the register holds % rows before the TC was issued, not 2', v_count;
  end if;

  update public.student_exits set status = 'approved' where id = v_exit;
  update public.student_exits
     set status = 'issued', tc_no = 'TC/001', issued_on = current_date,
         certificate_fields = jsonb_build_object('conduct', 'Excellent')
   where id = v_exit;

  select count(*) into v_count
    from public.student_certificates where school_id = v_school;
  if v_count <> 3 then
    raise exception '0084: the register holds % rows after issue, not 3', v_count;
  end if;

  select kind into v_kind
    from public.student_certificates
   where school_id = v_school and certificate_no = 'TC/001';
  if v_kind is distinct from 'transfer_certificate' then
    raise exception '0084: the issued TC came back as kind %', v_kind;
  end if;

  /* ---- What was typed survives, on both kinds --------------------------- */
  if (select certificate_fields ->> 'conduct' from public.student_exits where id = v_exit)
     is distinct from 'Excellent' then
    raise exception '0084: the typed conduct was not kept on the exit';
  end if;
  if (select fields ->> 'purpose' from public.issued_documents
       where student_id = v_student and kind = 'letter' limit 1)
     is distinct from 'Passport application' then
    raise exception '0084: the typed purpose was not kept on the letter';
  end if;

  /* ---- Approval is required until a school says otherwise --------------- */
  insert into public.student_settings (school_id) values (v_school)
    on conflict (school_id) do nothing;
  if not (select exit_approval_required from public.student_settings
           where school_id = v_school) then
    raise exception '0084: approval was not required by default';
  end if;

  delete from public.schools where id = v_school;
  raise notice '0084: the document spine is verified, probe school removed';
end $$;

notify pgrst, 'reload schema';
