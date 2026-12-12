-- =============================================================================
-- 0257 — The upload history learns about the health register.
--
-- 0256 built `bulk_upload_runs` for the two forms that existed: students and
-- staff. The bulk upload now also loads health checkups and immunizations, and
-- both of those are read under a different grant — `health`, not `students`.
--
-- Two changes, and the second is the one that matters:
--
--   1. `form` accepts 'health' and 'immunization'.
--   2. The RLS gate resolves the grant from the row's form. A clerk holding
--      `students` and not `health` must not see that the school imported four
--      hundred medical checkups, let alone download the file: a camp sheet is
--      a list of children's conditions, and 0164's whole argument for a
--      separate `health` grant was that this is not ordinary office data.
--
-- Idempotent — safe to run repeatedly.
-- =============================================================================

alter table public.bulk_upload_runs
  drop constraint if exists bulk_upload_runs_form_check;

alter table public.bulk_upload_runs
  add constraint bulk_upload_runs_form_check
  check (form in ('student', 'staff', 'health', 'immunization'));

/* -------------------------------------------------------------------------- */
/* The grant a run is read under                                              */
/*                                                                            */
/* A function rather than a longer CASE inline, so the select policy, the      */
/* insert policy and the storage policies cannot drift apart — three copies of */
/* one mapping is three chances to add the next form to two of them.          */
/* -------------------------------------------------------------------------- */

create or replace function public.bulk_run_module(p_form text)
returns text language sql immutable set search_path = '' as $$
  select case p_form
           when 'student' then 'students'
           when 'staff' then 'staff'
           else 'health'
         end
$$;

comment on function public.bulk_run_module(text) is
  'Which module grant a bulk_upload_runs row is read and written under. Health '
  'checkups and immunizations answer `health`, never `students` — see 0257.';

drop policy if exists bulk_upload_runs_select on public.bulk_upload_runs;
create policy bulk_upload_runs_select on public.bulk_upload_runs for select to authenticated
  using (
    school_id = (select public.current_school_id())
    and (select public.can_access(public.bulk_run_module(form), false))
  );

drop policy if exists bulk_upload_runs_insert on public.bulk_upload_runs;
create policy bulk_upload_runs_insert on public.bulk_upload_runs for insert to authenticated
  with check (
    school_id = (select public.current_school_id())
    and (select public.can_access(public.bulk_run_module(form), true))
  );

/* -------------------------------------------------------------------------- */
/* The bucket, same widening                                                  */
/*                                                                            */
/* An object policy cannot see the run row, so it stays the coarse gate: hold  */
/* any one of the three grants and you may fetch an object your school owns.   */
/* Which object you may fetch is decided a step earlier, by the run's own RLS  */
/* — `readRunFile` reads the row first and takes the path from it, so a caller */
/* never names a path.                                                        */
/* -------------------------------------------------------------------------- */

drop policy if exists bulk_uploads_select on storage.objects;
create policy bulk_uploads_select on storage.objects for select to authenticated
  using (
    bucket_id = 'bulk-uploads'
    and (storage.foldername(objects.name))[1] = (select public.current_school_id())::text
    and (
      (select public.can_access('students', false))
      or (select public.can_access('staff', false))
      or (select public.can_access('health', false))
    )
  );

drop policy if exists bulk_uploads_insert on storage.objects;
create policy bulk_uploads_insert on storage.objects for insert to authenticated
  with check (
    bucket_id = 'bulk-uploads'
    and (storage.foldername(objects.name))[1] = (select public.current_school_id())::text
    and (
      (select public.can_access('students', true))
      or (select public.can_access('staff', true))
      or (select public.can_access('health', true))
    )
  );

/* -------------------------------------------------------------------------- */
/* Self-check                                                                 */
/* -------------------------------------------------------------------------- */

do $$
begin
  if public.bulk_run_module('immunization') <> 'health' then
    raise exception '0257: an immunization run must be read under the health grant';
  end if;
  if public.bulk_run_module('student') <> 'students' then
    raise exception '0257: a student run must be read under the students grant';
  end if;
end $$;
