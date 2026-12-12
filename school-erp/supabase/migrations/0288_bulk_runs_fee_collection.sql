-- =============================================================================
-- 0288 — The upload history learns about fee collection.
--
-- 0256 built `bulk_upload_runs` for students and staff; 0257 widened it to the
-- health register and, more importantly, made the grant a run is read under a
-- function of its `form` rather than a hard-coded module. Fee collection is the
-- next form, and it is the one where that mattering is most obvious: a bulk
-- collection run names how much money a school took in one upload, and the
-- clerk who may import a roll of students must not be able to read it.
--
-- Three changes, and the second is the one that matters:
--
--   1. `form` accepts 'fee_collection'.
--   2. `bulk_run_module` maps it to `fees`, so the existing select and insert
--      policies gate it on the fee grant without either policy being touched.
--   3. The bucket's coarse gate learns `fees`, so the archived workbook can be
--      written and fetched back by somebody holding only that grant.
--
-- Idempotent — safe to run repeatedly.
-- =============================================================================

alter table public.bulk_upload_runs
  drop constraint if exists bulk_upload_runs_form_check;

alter table public.bulk_upload_runs
  add constraint bulk_upload_runs_form_check
  check (form in ('student', 'staff', 'health', 'immunization', 'fee_collection'));

/* -------------------------------------------------------------------------- */
/* The grant a run is read under                                              */
/*                                                                            */
/* Rewritten rather than extended in three policies, on 0257's own reasoning:  */
/* one mapping is one place to add the next form to.                          */
/* -------------------------------------------------------------------------- */

create or replace function public.bulk_run_module(p_form text)
returns text language sql immutable set search_path = '' as $$
  select case p_form
           when 'student' then 'students'
           when 'staff' then 'staff'
           when 'fee_collection' then 'fees'
           else 'health'
         end
$$;

comment on function public.bulk_run_module(text) is
  'Which module grant a bulk_upload_runs row is read and written under. Health '
  'checkups and immunizations answer `health`, never `students` — see 0257. A '
  'fee collection run answers `fees`, because it says what a school took — 0288.';

/* -------------------------------------------------------------------------- */
/* The bucket, same widening                                                  */
/*                                                                            */
/* Still the coarse gate — an object policy cannot see the run row. WHICH      */
/* object a caller may fetch is decided a step earlier by the run's own RLS,   */
/* because the reader takes the path off the row and a request never names one.*/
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
      or (select public.can_access('fees', false))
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
      or (select public.can_access('fees', true))
    )
  );

/* -------------------------------------------------------------------------- */
/* Self-check                                                                 */
/* -------------------------------------------------------------------------- */

do $$
begin
  if public.bulk_run_module('fee_collection') <> 'fees' then
    raise exception '0288: a fee collection run must be read under the fees grant';
  end if;
  if public.bulk_run_module('immunization') <> 'health' then
    raise exception '0288: an immunization run must still be read under the health grant';
  end if;
  if public.bulk_run_module('student') <> 'students' then
    raise exception '0288: a student run must still be read under the students grant';
  end if;
end $$;
