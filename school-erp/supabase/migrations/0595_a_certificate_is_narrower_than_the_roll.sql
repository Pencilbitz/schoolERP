-- =============================================================================
-- 0595 — a certificate is narrower than the roll
--
-- Five corrections to 0593, all found by reviewing it rather than by anybody
-- hitting them. Four are holes; one is a door that was never opened.
--
-- ── 1. `students:view` is not permission to read a medical certificate ──────
-- `can_decide_student_leave` answered true on `can_do('student_leave','view')
-- OR can_do('students','view')` BEFORE it looked at the row. `students:view` is
-- the roll: the front desk holds it, admissions holds it, every class teacher
-- of every OTHER class holds it. So the predicate was true for a caller who is
-- neither the applicant, nor the named class teacher, nor able to decide the
-- request at all — and through `leave_attachments_select` and
-- `leave_docs_select` that caller could list and sign every child's medical
-- certificate in the school.
--
-- It was written to mirror `student_leave_requests_select`, which does include
-- `students:view`. That mirroring was the mistake: the REQUEST row says a child
-- was off sick, and the DOCUMENT is the doctor's letter about it. The second is
-- not the first, and the function's own comment already claimed the narrower
-- rule ("the class teacher named on it, or the office") while the code did not
-- implement it.
--
-- Now: the named class teacher, or somebody who may actually decide it — which
-- is what `decide_student_leave` itself demands.
--
-- ── 2. `can_do` is not session-scoped ──────────────────────────────────────
-- Both module arms asked `can_do`, which is `0014_rbac.sql`'s original: it
-- joins `profiles p on p.role_id = rp.role_id where p.id = auth.uid()` and
-- never compares that role's school to the session's. That is exactly why 0343
-- introduced `can_access`, on `active_role_id()` / `active_school_id()`. A
-- member of two schools whose `profiles.role_id` is a school-A role carrying
-- `leave_management` got a true answer while standing in school B — the
-- row-scoped arms were correctly bounded and the module arms were not.
--
-- `can_access` has no `approve` notion, so the approve case is expressed as the
-- CONJUNCTION of a session-scoped view and the role's approve bit. The
-- conjunction is what restores the school bound.
--
-- ── 3 & 4. The storage policies had no `pending` gate ──────────────────────
-- `leave_attachments_insert`/`_delete` both require the request to be pending
-- for the applicant. `leave_docs_insert`/`_delete` did not look at `status` at
-- all, and the two have to agree because a signed-in applicant holds the anon
-- key and can call the Storage API directly without going near our screens.
--
--   * insert: she could POST new objects under a decided request's folder. The
--     table refuses the row, so nothing lists them in the app — but
--     `leave_docs_select` still serves them to her and to every approver, and
--     no delete of the application will ever clean them up.
--   * delete: after her leave was approved or refused she could DELETE the
--     object while the row survived (the row delete IS gated). The approver's
--     queue then still draws the paper-clip and the link 404s — she destroys
--     the evidence the decision rested on and leaves the record claiming it is
--     still there.
--
-- ── 5. The office could never attach a child's certificate ─────────────────
-- `student_leave_requests_insert` lets THREE parties file a child's request:
-- the student, a guardian, and staff holding `students:edit`. The attachment
-- policies carried only the guardian shape, so the picker on
-- `/students/[id] → Leave` — the desk where a paper certificate actually
-- arrives — refused every file at the storage call. `iam.guardian_student_ids()`
-- is documented "empty for staff", so no clerk could ever satisfy
-- `student_leave_is_mine`, a school admin included.
-- =============================================================================


-- -----------------------------------------------------------------------------
-- The two decide-predicates, narrowed and session-scoped
-- -----------------------------------------------------------------------------

create or replace function public.can_decide_leave_request(p_request uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  -- The chain arm is row-derived and was always correctly bounded. The module
  -- arm is HR administering leave; `leave_management` is not a key the Teacher
  -- template grants, so `view` is the right breadth here — it just has to be
  -- asked of the ACTIVE school.
  select (select public.can_access('leave_management', false))
      or exists (
           select 1
             from public.leave_request_approvals a
            where a.leave_request_id = p_request
              and a.school_id   = (select public.current_school_id())
              and a.approver_id = (select iam.current_staff_id())
         )
$$;

comment on function public.can_decide_leave_request(uuid) is
  'True when the caller stands somewhere in this request''s approval chain, or administers leave in the ACTIVE school — 0593, session-scoped in 0595.';

revoke all on function public.can_decide_leave_request(uuid) from public, anon;
grant execute on function public.can_decide_leave_request(uuid) to authenticated;


create or replace function public.can_decide_student_leave(p_request uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  -- Deliberately NOT `students:view`. That is the roll, and a doctor's letter
  -- about one child is not the roll. This is the same set `decide_student_leave`
  -- accepts: the class teacher named on the row, or a student-leave
  -- edit/approve holder in the active school.
  select (select public.can_access('student_leave', true))
      or (    (select public.can_access('student_leave', false))
          and (select public.can_do('student_leave', 'approve')))
      or exists (
           select 1
             from public.student_leave_requests r
            where r.id = p_request
              and r.school_id        = (select public.current_school_id())
              and r.class_teacher_id = (select iam.current_staff_id())
         )
$$;

comment on function public.can_decide_student_leave(uuid) is
  'True when the caller is the class teacher named on this request, or may decide student leave in the ACTIVE school — 0593, narrowed off students:view and session-scoped in 0595.';

revoke all on function public.can_decide_student_leave(uuid) from public, anon;
grant execute on function public.can_decide_student_leave(uuid) to authenticated;


-- -----------------------------------------------------------------------------
-- Who may FILE a child's leave, and therefore attach to it
-- -----------------------------------------------------------------------------
--
-- The staff arm of `student_leave_requests_insert`, as its own predicate so the
-- attachment policies cannot drift from it. Session-scoped, where the table's
-- own policy still asks `can_do('students','edit')` — narrower than the thing
-- it mirrors, which is the safe direction.
create or replace function public.can_file_student_leave()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select (select public.can_access('students', true))
      or (select public.can_access('student_leave', true))
$$;

comment on function public.can_file_student_leave() is
  'True when the caller may log a child''s leave on the family''s behalf — the staff arm of student_leave_requests_insert, so the office can attach the certificate handed in at the desk. 0595.';

revoke all on function public.can_file_student_leave() from public, anon;
grant execute on function public.can_file_student_leave() to authenticated;


-- -----------------------------------------------------------------------------
-- The table's insert policy: the office joins the family
-- -----------------------------------------------------------------------------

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
          else (
                 -- the family's own, or the desk that may file it for them
                 (     (select public.student_leave_is_mine(student_leave_request_id))
                   and (select public.can_access('parent_leave', true)))
                 or (select public.can_file_student_leave())
               )
             and exists (
                   select 1 from public.student_leave_requests r
                    where r.id = student_leave_request_id and r.status = 'pending'
                 )
        end
  );


-- -----------------------------------------------------------------------------
-- The storage policies: the same rules, on the bytes
-- -----------------------------------------------------------------------------
--
-- `leave_path_pending` answers "is the request this object belongs to still
-- open", for whichever table the path's second segment names. Written as a
-- function because both policies below need it and a policy is not the place to
-- repeat a two-table lookup.
create or replace function public.leave_path_pending(p_name text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select case (storage.foldername(p_name))[2]
    when 'staff' then exists (
      select 1 from public.leave_requests r
       where r.id = public.leave_path_request(p_name) and r.status = 'pending'
    )
    when 'student' then exists (
      select 1 from public.student_leave_requests r
       where r.id = public.leave_path_request(p_name) and r.status = 'pending'
    )
    else false
  end
$$;

comment on function public.leave_path_pending(text) is
  'True when the leave request named by a leave-docs object path is still awaiting a decision — 0595. Keeps the storage policies in step with leave_attachments'' own pending gate.';

revoke all on function public.leave_path_pending(text) from public, anon;
grant execute on function public.leave_path_pending(text) to authenticated;


drop policy if exists leave_docs_insert on storage.objects;
create policy leave_docs_insert on storage.objects for insert to authenticated
  with check (
    bucket_id = 'leave-docs'
    and (storage.foldername(objects.name))[1] = (select public.current_school_id())::text
    and (
      select case
        when public.leave_path_request(objects.name) is null then false
        -- The bytes may only be added while the application is still open, the
        -- same window the row is allowed in.
        when not public.leave_path_pending(objects.name) then false
        when (storage.foldername(objects.name))[2] = 'staff'
          then public.leave_request_is_mine(public.leave_path_request(objects.name))
        when (storage.foldername(objects.name))[2] = 'student'
          then public.student_leave_is_mine(public.leave_path_request(objects.name))
            or public.can_file_student_leave()
        else false
      end
    )
  );


drop policy if exists leave_docs_delete on storage.objects;
create policy leave_docs_delete on storage.objects for delete to authenticated
  using (
    bucket_id = 'leave-docs'
    and (storage.foldername(objects.name))[1] = (select public.current_school_id())::text
    and (
      select case
        when public.leave_path_request(objects.name) is null then false
        when (storage.foldername(objects.name))[2] = 'staff'
          -- The office may always remove something uploaded in error. The
          -- applicant may only while it is still open — otherwise she could
          -- delete the evidence her approval was granted on and leave the row
          -- behind claiming it is still there.
          then public.can_access('leave_management', true)
            or ( public.leave_request_is_mine(public.leave_path_request(objects.name))
                 and public.leave_path_pending(objects.name) )
        when (storage.foldername(objects.name))[2] = 'student'
          then public.can_access('student_leave', true)
            or ( public.student_leave_is_mine(public.leave_path_request(objects.name))
                 and public.leave_path_pending(objects.name) )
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
  foreach v_fn in array array[
    'public.can_decide_leave_request(uuid)',
    'public.can_decide_student_leave(uuid)',
    'public.can_file_student_leave()',
    'public.leave_path_pending(text)'
  ] loop
    v_oid := to_regprocedure(v_fn);
    if v_oid is null then
      raise exception '0595: % is missing', v_fn;
    end if;
    if has_function_privilege('anon', v_oid, 'EXECUTE') then
      raise exception '0595: anon can execute %', v_fn;
    end if;
  end loop;

  -- The roll is no longer a key to a certificate. Asserted on the source,
  -- because this is the whole point of the migration and a later edit that
  -- re-adds it would otherwise pass unnoticed.
  if pg_get_functiondef(to_regprocedure('public.can_decide_student_leave(uuid)'))
       like '%''students''%' then
    raise exception '0595: can_decide_student_leave still consults the students grant';
  end if;

  -- Both module arms are session-scoped now.
  if pg_get_functiondef(to_regprocedure('public.can_decide_leave_request(uuid)'))
       not like '%can_access(''leave_management''%' then
    raise exception '0595: can_decide_leave_request is not session-scoped';
  end if;

  -- A malformed path answers false rather than raising: a raise inside a policy
  -- is a 500, not a denial.
  if public.leave_path_pending('nope/not/a-uuid/x') then
    raise exception '0595: leave_path_pending accepted a malformed path';
  end if;

  -- Still exactly three policies on each side, and the storage pair now names
  -- the pending gate.
  if (select count(*) from pg_policies
       where schemaname = 'public' and tablename = 'leave_attachments') <> 3 then
    raise exception '0595: expected three policies on leave_attachments';
  end if;
  if (select count(*) from pg_policies
       where schemaname = 'storage' and tablename = 'objects'
         and policyname like 'leave_docs%') <> 3 then
    raise exception '0595: expected three leave-docs storage policies';
  end if;
  if (select count(*) from pg_policies
       where schemaname = 'storage' and tablename = 'objects'
         and policyname in ('leave_docs_insert', 'leave_docs_delete')
         and coalesce(qual, '') || coalesce(with_check, '') like '%leave_path_pending%') <> 2 then
    raise exception '0595: a leave-docs storage policy is missing the pending gate';
  end if;

  raise notice '0595: a certificate is narrower than the roll, and the bytes obey the same window as the row.';
end $$;


-- -----------------------------------------------------------------------------
-- 6. The table's delete policy: the office that may file may also unfile
-- -----------------------------------------------------------------------------
--
-- The same omission as the insert, one policy down. The student branch read
-- `can_do('student_leave','edit')` only, so a clerk holding `students:edit` —
-- the grant that let them attach the scan in the first place, two policies
-- above — could not remove one they had attached to the wrong child. Added as
-- `can_file_student_leave()` so the two policies cannot drift, and the module
-- arms are session-scoped for the reason given at the top of this file.

drop policy if exists leave_attachments_delete on public.leave_attachments;
create policy leave_attachments_delete on public.leave_attachments for delete to authenticated
  using (
    school_id = (select public.current_school_id())
    and case
          when leave_request_id is not null
            then (select public.can_access('leave_management', true))
              or ( (select public.leave_request_is_mine(leave_request_id))
                   and exists (
                         select 1 from public.leave_requests r
                          where r.id = leave_request_id and r.status = 'pending'
                       ) )
          else (select public.can_file_student_leave())
              or ( (select public.student_leave_is_mine(student_leave_request_id))
                   and exists (
                         select 1 from public.student_leave_requests r
                          where r.id = student_leave_request_id and r.status = 'pending'
                       ) )
        end
  );

do $$
begin
  if (select count(*) from pg_policies
       where schemaname = 'public' and tablename = 'leave_attachments') <> 3 then
    raise exception '0595: expected three policies on leave_attachments after the delete rewrite';
  end if;
  -- The office arm must be present on both halves, or the desk can attach a
  -- scan it can never take back.
  if (select coalesce(qual, '') from pg_policies
       where schemaname = 'public' and tablename = 'leave_attachments'
         and policyname = 'leave_attachments_delete') not like '%can_file_student_leave%' then
    raise exception '0595: leave_attachments_delete has no office arm for student leave';
  end if;
  raise notice '0595: the desk can unfile what it filed.';
end $$;
