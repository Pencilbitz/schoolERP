-- =============================================================================
-- 0290 — The upload history learns about transport fee pricing.
--
-- 0256 built `bulk_upload_runs`; 0257 made the grant a run is read under a
-- function of its `form`; 0288 added fee collection. Transport fee pricing is
-- the next form, and it needs the same three things for the same reasons.
--
-- ── Why a transport price list is worth archiving ──────────────────────────
-- A stop's price is typed once and then charged to every child who boards
-- there for a year. When a parent asks in March why their bill went up in
-- September, the question is not "what is the price now" — the screen answers
-- that — it is "who changed it, when, and what did the sheet they uploaded
-- actually say". Nothing in the product could answer that: the prices live in
-- a JSON blob on `school_settings` that is overwritten in place, so the
-- previous figures are simply gone.
--
-- Keeping the workbook keeps the evidence in the school's own handwriting —
-- their route names, their spelling, the row they left blank — which a
-- reconstruction from the surviving numbers could never give back.
--
-- Three changes, and the second is the one that matters:
--
--   1. `form` accepts 'transport_fee_pricing'.
--   2. `bulk_run_module` maps it to `transport`, so the existing select and
--      insert policies gate it on the transport grant without either policy
--      being touched.
--   3. The bucket's coarse gate learns `transport`, so the archived workbook
--      can be written and fetched back by somebody holding only that grant.
--
-- Deliberately NOT mapped to `fees`. The people who price a route are the
-- transport office, not the counter, and a clerk who may set a bus fare must
-- not thereby be able to read what the school collected on Tuesday — which is
-- exactly what a `fees` mapping would hand them, because the select policy is
-- per row on this one function.
--
-- Idempotent — safe to run repeatedly.
-- =============================================================================

alter table public.bulk_upload_runs
  drop constraint if exists bulk_upload_runs_form_check;

alter table public.bulk_upload_runs
  add constraint bulk_upload_runs_form_check
  check (form in (
    'student', 'staff', 'health', 'immunization',
    'fee_collection', 'transport_fee_pricing'
  ));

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
           when 'transport_fee_pricing' then 'transport'
           else 'health'
         end
$$;

comment on function public.bulk_run_module(text) is
  'Which module grant a bulk_upload_runs row is read and written under. Health '
  'checkups and immunizations answer `health`, never `students` — see 0257. A '
  'fee collection run answers `fees`, because it says what a school took — 0288. '
  'A transport pricing run answers `transport`, NOT `fees`: the transport office '
  'sets bus fares and has no business reading the counter''s takings — 0290.';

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
      or (select public.can_access('transport', false))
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
      or (select public.can_access('transport', true))
    )
  );

/* -------------------------------------------------------------------------- */
/* Self-check                                                                 */
/* -------------------------------------------------------------------------- */

do $$
begin
  if public.bulk_run_module('transport_fee_pricing') <> 'transport' then
    raise exception '0290: a transport pricing run must be read under the transport grant';
  end if;
  if public.bulk_run_module('fee_collection') <> 'fees' then
    raise exception '0290: a fee collection run must still be read under the fees grant';
  end if;
  if public.bulk_run_module('immunization') <> 'health' then
    raise exception '0290: an immunization run must still be read under the health grant';
  end if;
  if public.bulk_run_module('student') <> 'students' then
    raise exception '0290: a student run must still be read under the students grant';
  end if;

  -- The constraint must actually admit the new form, or every insert from the
  -- importer fails at write time with a check violation nobody can read.
  begin
    insert into public.bulk_upload_runs
      (school_id, form, mode, file_name, total_rows)
    values
      ('00000000-0000-0000-0000-000000000000', 'transport_fee_pricing', 'update', 'probe', 0);
    raise exception '0290: the probe insert should have failed on the school FK';
  exception
    when foreign_key_violation then
      null; -- the form passed its check and died on the school, which is right
    when check_violation then
      raise exception '0290: transport_fee_pricing is still refused by the form check';
  end;
end $$;
