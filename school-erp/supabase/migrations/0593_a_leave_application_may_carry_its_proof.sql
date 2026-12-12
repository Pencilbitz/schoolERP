-- =============================================================================
-- 0593 — a leave application may carry its proof
--
-- The medical certificate, the hospital discharge note, the wedding card, the
-- summons. Until now a leave application had nowhere to put any of it: neither
-- `leave_requests` nor `student_leave_requests` has a column for a file, so a
-- parent's certificate was handed in at the office and the request on screen
-- said nothing about it, and a teacher deciding a week of sick leave decided it
-- on the strength of a sentence in a text box.
--
-- ── A row per file, not a column ───────────────────────────────────────────
-- "Multiple documents" is the requirement, so the file cannot be a column on
-- the request. `leave_attachments` follows `ticket_attachments` (0547), which
-- is this app's existing shape for many-documents-on-one-record: label, path,
-- mime, size, who and when.
--
-- One table for both kinds of leave rather than two, because every reader wants
-- the same five fields and the two tables are already asymmetric enough.
-- `leave_request_id` and `student_leave_request_id` are each nullable and
-- exactly one must be set — `num_nonnulls` says that in one line, and a row
-- belonging to neither (or to both) cannot be written at all.
--
-- ── Nothing here is mandatory ──────────────────────────────────────────────
-- Deliberately. `submit_leave_request` is untouched and still accepts a request
-- with no attachment, because a school that wants a certificate asks for one in
-- the reason box today and a server-side rule would refuse applications that
-- are fine. If a type ever needs to demand proof, that is a column on
-- `leave_types` and a check in the submitter — not something this table should
-- imply by existing.
--
-- ── Who may see one ────────────────────────────────────────────────────────
-- The same people who may see the request, and nobody wider. That is the whole
-- of the design, and it is why the four predicates below exist rather than the
-- policies re-deriving it: `leave_requests_select` already lets an applicant
-- read her own rows and `leave_queue_staff` (0585) already decides who is in a
-- chain. Writing either rule a second time here is how the two drift until an
-- attachment outlives the permission on the request that owns it.
--
-- Each predicate takes a REQUEST ID and nothing else. There is no `p_staff` and
-- no `p_school`: the row named by the id carries the authorisation, which is
-- the definer shape that has no hole in it — the same one 0550 settled on.
-- =============================================================================


-- -----------------------------------------------------------------------------
-- 1. The four predicates
-- -----------------------------------------------------------------------------

-- A staff request the caller made herself.
create or replace function public.leave_request_is_mine(p_request uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
      from public.leave_requests r
     where r.id = p_request
       and r.school_id = (select public.current_school_id())
       and r.staff_id  = (select iam.current_staff_id())
  )
$$;

comment on function public.leave_request_is_mine(uuid) is
  'True when the signed-in employee is the applicant on this staff leave request — 0593.';

revoke all on function public.leave_request_is_mine(uuid) from public, anon;
grant execute on function public.leave_request_is_mine(uuid) to authenticated;


-- A staff request the caller has to decide, or administers.
--
-- The chain, not `reporting_head_id`: under a grant with a department-head or
-- HR level the person who acts is not the applicant's reporting head, and
-- reading that column would hide the file from the one person who needs it.
-- Every level counts, decided or not — an approver who has already signed must
-- still be able to open what they signed against.
create or replace function public.can_decide_leave_request(p_request uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select (select public.can_do('leave_management', 'view'))
      or exists (
           select 1
             from public.leave_request_approvals a
            where a.leave_request_id = p_request
              and a.school_id   = (select public.current_school_id())
              and a.approver_id = (select iam.current_staff_id())
         )
$$;

comment on function public.can_decide_leave_request(uuid) is
  'True when the caller stands somewhere in this request''s approval chain, or holds the leave module — 0593.';

revoke all on function public.can_decide_leave_request(uuid) from public, anon;
grant execute on function public.can_decide_leave_request(uuid) to authenticated;


-- A child's request belonging to the caller: the student themself, or a
-- guardian of that student. Written exactly as `student_leave_requests_select`
-- writes it, so the attachment and the request answer the same person.
create or replace function public.student_leave_is_mine(p_request uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
      from public.student_leave_requests r
     where r.id = p_request
       and r.school_id = (select public.current_school_id())
       and (
             r.student_id = (select iam.current_student_id())
          or (    r.student_id = any ((select iam.guardian_student_ids())::uuid[])
              and (select public.can_access('parent_leave', false)))
       )
  )
$$;

comment on function public.student_leave_is_mine(uuid) is
  'True when this student leave request belongs to the signed-in student, or to a child of the signed-in guardian — 0593.';

revoke all on function public.student_leave_is_mine(uuid) from public, anon;
grant execute on function public.student_leave_is_mine(uuid) to authenticated;


-- A child's request the caller decides: the class teacher named on it, or the
-- office. `class_teacher_id` is the authorisation 0585's queue already uses.
create or replace function public.can_decide_student_leave(p_request uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select (select public.can_do('student_leave', 'view'))
      or (select public.can_do('students', 'view'))
      or exists (
           select 1
             from public.student_leave_requests r
            where r.id = p_request
              and r.school_id        = (select public.current_school_id())
              and r.class_teacher_id = (select iam.current_staff_id())
         )
$$;

comment on function public.can_decide_student_leave(uuid) is
  'True when the caller is the class teacher named on this student leave request, or holds the student-leave module — 0593.';

revoke all on function public.can_decide_student_leave(uuid) from public, anon;
grant execute on function public.can_decide_student_leave(uuid) to authenticated;


-- -----------------------------------------------------------------------------
-- 2. The table
-- -----------------------------------------------------------------------------

create table if not exists public.leave_attachments (
  id                       uuid primary key default gen_random_uuid(),
  school_id                uuid not null references public.schools(id) on delete cascade,

  -- Exactly one of these two. A file belongs to a staff application or to a
  -- child's, never to both and never to neither.
  leave_request_id         uuid references public.leave_requests(id) on delete cascade,
  student_leave_request_id uuid references public.student_leave_requests(id) on delete cascade,

  label        text not null,
  storage_path text not null,
  mime_type    text,
  size_bytes   bigint check (size_bytes is null or size_bytes >= 0),
  uploaded_by  uuid references public.profiles(id) on delete set null,
  created_at   timestamptz not null default now(),

  constraint leave_attachments_one_parent
    check (num_nonnulls(leave_request_id, student_leave_request_id) = 1),
  constraint leave_attachments_label_sane
    check (btrim(label) <> '' and length(label) <= 240),
  -- One object, one row. Re-uploading the same path would otherwise show the
  -- reader the same certificate twice.
  constraint leave_attachments_path_unique unique (storage_path)
);

-- The row must point at its OWN object.
--
-- Added after a probe showed the gap: `recordLeaveFile` checks that the path
-- begins with `<school>/<kind>/<request>/` before it writes, but a signed-in
-- caller holds the anon key and can insert straight through PostgREST without
-- going near the action. Nothing cross-tenant was reachable — the insert policy
-- still demands a pending request of the caller's own — but a row could name
-- request A while the bytes sat under request B, which makes the two
-- disagree and leaves an object no delete of A will ever clean up.
--
-- Expressible as a plain CHECK because every value it compares is in the same
-- row: no trigger, and it is enforced for every writer rather than for the one
-- that went through our code. Written as an idempotent ALTER so the migration
-- is correct both on a fresh database and on one that already has the table.
do $$
begin
  if not exists (
    select 1 from pg_constraint
     where conrelid = 'public.leave_attachments'::regclass
       and conname  = 'leave_attachments_path_matches_parent'
  ) then
    alter table public.leave_attachments
      add constraint leave_attachments_path_matches_parent check (
        case
          when leave_request_id is not null
            then storage_path like school_id::text || '/staff/' || leave_request_id::text || '/%'
          else storage_path like school_id::text || '/student/' || student_leave_request_id::text || '/%'
        end
      );
  end if;
end $$;

create index if not exists leave_attachments_staff_request
  on public.leave_attachments (leave_request_id, created_at desc)
  where leave_request_id is not null;

create index if not exists leave_attachments_student_request
  on public.leave_attachments (student_leave_request_id, created_at desc)
  where student_leave_request_id is not null;


-- -----------------------------------------------------------------------------
-- 3. Row-level security
-- -----------------------------------------------------------------------------

alter table public.leave_attachments enable row level security;
alter table public.leave_attachments force row level security;

-- Readable by the applicant and by whoever decides it. The `case` picks the
-- predicate by which column is set, so a staff rule is never asked about a
-- child's request.
drop policy if exists leave_attachments_select on public.leave_attachments;
create policy leave_attachments_select on public.leave_attachments for select to authenticated
  using (
    school_id = (select public.current_school_id())
    and case
          when leave_request_id is not null
            then (select public.leave_request_is_mine(leave_request_id))
              or (select public.can_decide_leave_request(leave_request_id))
          else (select public.student_leave_is_mine(student_leave_request_id))
              or (select public.can_decide_student_leave(student_leave_request_id))
        end
  );

-- Only the applicant attaches, and only while the request is still open.
--
-- An approver is deliberately NOT given insert: a decision is recorded in the
-- note, and a file appearing on somebody else's application after the fact is
-- indistinguishable from one the applicant filed. `uploaded_by` is pinned to
-- the caller for the same reason — a row cannot claim to come from anybody
-- else.
drop policy if exists leave_attachments_insert on public.leave_attachments;
create policy leave_attachments_insert on public.leave_attachments for insert to authenticated
  with check (
    school_id = (select public.current_school_id())
    and uploaded_by = (select auth.uid())
    and case
          when leave_request_id is not null
            then (select public.leave_request_is_mine(leave_request_id))
             and exists (
                   select 1 from public.leave_requests r
                    where r.id = leave_request_id and r.status = 'pending'
                 )
          else (select public.student_leave_is_mine(student_leave_request_id))
             and (select public.can_access('parent_leave', true))
             and exists (
                   select 1 from public.student_leave_requests r
                    where r.id = student_leave_request_id and r.status = 'pending'
                 )
        end
  );

-- Taking one back is the applicant's, while it is still open — plus the office,
-- which has to be able to remove something uploaded in error. No update policy
-- at all: a file somebody has already read is not one that gets swapped for a
-- different file at the same path. Replace means delete and upload again.
drop policy if exists leave_attachments_update on public.leave_attachments;

drop policy if exists leave_attachments_delete on public.leave_attachments;
create policy leave_attachments_delete on public.leave_attachments for delete to authenticated
  using (
    school_id = (select public.current_school_id())
    and case
          when leave_request_id is not null
            then (select public.can_do('leave_management', 'edit'))
              or ( (select public.leave_request_is_mine(leave_request_id))
                   and exists (
                         select 1 from public.leave_requests r
                          where r.id = leave_request_id and r.status = 'pending'
                       ) )
          else (select public.can_do('student_leave', 'edit'))
              or ( (select public.student_leave_is_mine(student_leave_request_id))
                   and exists (
                         select 1 from public.student_leave_requests r
                          where r.id = student_leave_request_id and r.status = 'pending'
                       ) )
        end
  );

grant select, insert, delete on public.leave_attachments to authenticated;


-- -----------------------------------------------------------------------------
-- 4. The bytes
-- -----------------------------------------------------------------------------
--
-- Private, and scoped by the path — the 0548 idiom, for the same reason: a
-- medical certificate is the most private thing this app stores about a child.
--
--     <school_id>/staff/<leave_request_id>/<random>-<filename>
--     <school_id>/student/<student_leave_request_id>/<random>-<filename>
--
-- The second segment names which table the third belongs to, so a policy never
-- has to ask both predicates and a staff id can never be answered by the
-- student rule.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'leave-docs',
  'leave-docs',
  false,
  10485760, -- 10 MB, the ceiling every other document uploader here uses.
  array[
    'application/pdf',
    'image/png', 'image/jpeg', 'image/jpg', 'image/webp',
    -- A certificate photographed on an iPhone is a HEIC. Refusing it produces
    -- a phone call to the office, not a JPEG.
    'image/heic',
    'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  ]
)
on conflict (id) do update set
  public             = excluded.public,
  file_size_limit    = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;


-- The request id out of the path, or null. `::uuid` raises on anything that is
-- not one, and a raise inside a policy is a 500 rather than a denial — `and`
-- does not promise left-to-right evaluation, `case` does.
create or replace function public.leave_path_request(p_name text)
returns uuid
language sql
immutable
set search_path = public
as $$
  select case
    when (storage.foldername(p_name))[3] ~
         '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
    then ((storage.foldername(p_name))[3])::uuid
    else null
  end;
$$;

revoke all on function public.leave_path_request(text) from public, anon;
grant execute on function public.leave_path_request(text) to authenticated;


drop policy if exists leave_docs_select on storage.objects;
create policy leave_docs_select on storage.objects for select to authenticated
  using (
    bucket_id = 'leave-docs'
    and (storage.foldername(objects.name))[1] = (select public.current_school_id())::text
    and (
      select case
        when public.leave_path_request(objects.name) is null then false
        when (storage.foldername(objects.name))[2] = 'staff'
          then public.leave_request_is_mine(public.leave_path_request(objects.name))
            or public.can_decide_leave_request(public.leave_path_request(objects.name))
        when (storage.foldername(objects.name))[2] = 'student'
          then public.student_leave_is_mine(public.leave_path_request(objects.name))
            or public.can_decide_student_leave(public.leave_path_request(objects.name))
        else false
      end
    )
  );

-- Uploading needs the standing to write the row: the applicant, and nobody
-- else. An approver may read every object on a request and add none.
drop policy if exists leave_docs_insert on storage.objects;
create policy leave_docs_insert on storage.objects for insert to authenticated
  with check (
    bucket_id = 'leave-docs'
    and (storage.foldername(objects.name))[1] = (select public.current_school_id())::text
    and (
      select case
        when public.leave_path_request(objects.name) is null then false
        when (storage.foldername(objects.name))[2] = 'staff'
          then public.leave_request_is_mine(public.leave_path_request(objects.name))
        when (storage.foldername(objects.name))[2] = 'student'
          then public.student_leave_is_mine(public.leave_path_request(objects.name))
        else false
      end
    )
  );

-- No update policy, for the reason the table has none.
drop policy if exists leave_docs_update on storage.objects;

drop policy if exists leave_docs_delete on storage.objects;
create policy leave_docs_delete on storage.objects for delete to authenticated
  using (
    bucket_id = 'leave-docs'
    and (storage.foldername(objects.name))[1] = (select public.current_school_id())::text
    and (
      select case
        when public.leave_path_request(objects.name) is null then false
        when (storage.foldername(objects.name))[2] = 'staff'
          then public.can_do('leave_management', 'edit')
            or public.leave_request_is_mine(public.leave_path_request(objects.name))
        when (storage.foldername(objects.name))[2] = 'student'
          then public.can_do('student_leave', 'edit')
            or public.student_leave_is_mine(public.leave_path_request(objects.name))
        else false
      end
    )
  );


/* -------------------------------------------------------------------------- */
/* Self-verification                                                          */
/* -------------------------------------------------------------------------- */
do $$
declare
  v_oid oid;
  v_fn  text;
begin
  if to_regclass('public.leave_attachments') is null then
    raise exception '0593: leave_attachments is missing';
  end if;

  if not exists (
    select 1 from pg_class
     where oid = 'public.leave_attachments'::regclass and relrowsecurity and relforcerowsecurity
  ) then
    raise exception '0593: RLS is not forced on leave_attachments';
  end if;

  if (select count(*) from pg_policies
       where schemaname = 'public' and tablename = 'leave_attachments') <> 3 then
    raise exception '0593: expected exactly three policies on leave_attachments';
  end if;

  -- Every predicate exists, and none of them is reachable by anon. An
  -- attachment rule that anon may evaluate is a rule that leaks which request
  -- ids exist.
  foreach v_fn in array array[
    'public.leave_request_is_mine(uuid)',
    'public.can_decide_leave_request(uuid)',
    'public.student_leave_is_mine(uuid)',
    'public.can_decide_student_leave(uuid)',
    'public.leave_path_request(text)'
  ] loop
    v_oid := to_regprocedure(v_fn);
    if v_oid is null then
      raise exception '0593: % is missing', v_fn;
    end if;
    if has_function_privilege('anon', v_oid, 'EXECUTE') then
      raise exception '0593: anon can execute %', v_fn;
    end if;
  end loop;

  -- A malformed path answers null rather than raising, which is what keeps a
  -- bad object name a denial instead of a 500.
  if public.leave_path_request('nope/not/a-uuid/x') is not null then
    raise exception '0593: leave_path_request accepted a non-uuid segment';
  end if;
  if public.leave_path_request('too/short') is not null then
    raise exception '0593: leave_path_request accepted a short path';
  end if;

  if not exists (
    select 1 from storage.buckets where id = 'leave-docs' and not public
  ) then
    raise exception '0593: leave-docs is missing or is public';
  end if;
  if (select file_size_limit from storage.buckets where id = 'leave-docs') is null then
    raise exception '0593: leave-docs has no size ceiling';
  end if;
  if (select allowed_mime_types from storage.buckets where id = 'leave-docs') is null then
    raise exception '0593: leave-docs accepts any content type';
  end if;

  if (select count(*) from pg_policies
       where schemaname = 'storage' and tablename = 'objects'
         and policyname like 'leave_docs%') <> 3 then
    raise exception '0593: expected exactly three leave-docs storage policies';
  end if;

  -- The one-parent rule actually bites. Written as a live insert because a
  -- CHECK that was dropped in a later edit would otherwise pass unnoticed.
  begin
    insert into public.leave_attachments (school_id, label, storage_path)
    values ((select id from public.schools limit 1), 'zz', 'zz/probe/none');
    raise exception '0593: a row belonging to neither kind of leave was accepted';
  exception
    when check_violation then null;
  end;

  -- And so does the path rule. A row naming one request while its bytes sit
  -- under another is what `recordLeaveFile` refuses in code; this is the same
  -- refusal for every other writer.
  if not exists (
    select 1 from pg_constraint
     where conrelid = 'public.leave_attachments'::regclass
       and conname  = 'leave_attachments_path_matches_parent'
  ) then
    raise exception '0593: the path/parent CHECK is missing';
  end if;

  raise notice '0593: leave attachments are private, path-scoped and parented.';
end $$;
