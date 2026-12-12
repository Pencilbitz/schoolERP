-- =============================================================================
-- 0650 — face data past its retention goes every night, and a registration
--        in use is not taken from the person using it
--
-- ── What was asked ───────────────────────────────────────────────────────────
-- "Add the nightly purge job." Until now, face data past a school's retention
-- went only when somebody pressed "Purge data past its retention date" on the
-- face settings page. The consent sheet and the privacy policy both say the
-- data is kept for the period the school sets, and pressing a button nobody
-- remembers does not keep that promise.
--
-- ── The registration in use (the user's rule, 2026-12-08) ────────────────────
-- 0646 gives every registration `retain_until = enrolment day + retention`
-- and nothing ever moves it. The manual purge deletes an approved
-- registration on that date even if its owner punched with it this morning.
-- Run nightly, that would sign every member of staff out of face attendance
-- on the anniversary of their registration until they registered again and
-- the office approved them again.
--
-- Asked which rule to use, the user chose "keep while in use":
--
--   * an APPROVED registration is kept while its owner keeps punching. Its
--     `retain_until` is moved to the day of its owner's last successful
--     check (`result = 'match'`, from phone, browser or kiosk — the kiosk
--     writes a face_verifications row too, 0646 §kiosk_punch) plus the
--     school's retention. Never used: counted from the day it was approved.
--     So a registration nobody has used for the retention period goes, which
--     is what happens to the face of somebody who has left.
--   * every other rule is 0174's, unchanged: checks older than the retention
--     go; withdrawn registrations go at once; pending, rejected and replaced
--     ones go on their date.
--
-- `retain_until` is recomputed, not only pushed later: a school that shortens
-- its retention shortens it for registrations already made.
--
-- ── Rows here, files in 0649 ─────────────────────────────────────────────────
-- This deletes ROWS. Postgres cannot reach the bucket, and Supabase refuses a
-- direct DELETE on storage.objects. The photos those rows named are then
-- named by nothing, and 0649's sweep (`sweep-face-photos`, 22:11 UTC) deletes
-- them through the Storage API. This job runs half an hour before it, at
-- 21:41 UTC (03:11 in India), so the rows and their photos go the same night.
-- 0649's day of grace does not hold them back: it is measured from the
-- upload, and anything this deletes was uploaded long before.
--
-- So 0649 must be in production first. This file refuses to run without it,
-- rather than turning photos into orphans with nothing to sweep them.
--
-- ── One body for the button and the clock ─────────────────────────────────────
-- `face_purge_expired_rows(p_school)` does the work, for one school or (null)
-- every school. The button's `purge_expired_face_data()` keeps its name,
-- permission check and return shape (features/face/actions.ts reads it and
-- deletes the photos itself) and now calls it for the caller's school, so
-- the button and the night can never disagree about what has expired.
-- `face_purge_expired_everywhere()` is the clock's entry point and returns
-- counts for cron.job_run_details.
-- =============================================================================

begin;

set local lock_timeout = '5s';

do $$
begin
  if to_regprocedure('public.face_unreferenced_photos(integer)') is null then
    raise exception '0650: apply 0649 first — without its sweep, the photos of the rows this deletes would stay in the bucket with nothing pointing at them';
  end if;
end $$;

/* ── 1. The work ──────────────────────────────────────────────────────────── */

create or replace function public.face_purge_expired_rows(p_school uuid default null)
returns table (purged_school uuid, purged_path text, purged_kind text)
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  -- A registration in use moves its date forward; one unused moves it back,
  -- if the school has shortened its retention.
  update public.face_enrolments e
     set retain_until = k.keep_until
    from (
      select e2.id,
             (coalesce(
                (select max(v.captured_at)
                   from public.face_verifications v
                  where v.school_id = e2.school_id
                    and v.staff_id  = e2.staff_id
                    and v.result    = 'match'),
                e2.decided_at,
                e2.created_at))::date
             + coalesce(fs.retention_days, 365) as keep_until
        from public.face_enrolments e2
        left join public.face_settings fs on fs.school_id = e2.school_id
       where e2.status = 'approved'
         and (p_school is null or e2.school_id = p_school)
    ) k
   where e.id = k.id
     and e.retain_until is distinct from k.keep_until;

  return query
  with expired as (
    select e.id
      from public.face_enrolments e
     where (p_school is null or e.school_id = p_school)
       and (e.status = 'withdrawn'
            or (e.retain_until is not null and e.retain_until < current_date))
  ),
  gone_verifications as (
    delete from public.face_verifications v
     where (p_school is null or v.school_id = p_school)
       and v.captured_at < now() - make_interval(days => coalesce(
             (select fs.retention_days from public.face_settings fs
               where fs.school_id = v.school_id), 365))
    returning v.school_id, v.selfie_path
  ),
  gone_samples as (
    delete from public.face_enrolment_samples s
     using expired x
     where s.enrolment_id = x.id
    returning s.school_id, s.selfie_path
  ),
  gone_enrolments as (
    delete from public.face_enrolments e
     using expired x
     where e.id = x.id
    returning e.school_id, e.selfie_path
  )
  select g.school_id, g.selfie_path, 'verification'::text from gone_verifications g
  union all
  select g.school_id, g.selfie_path, 'sample'::text from gone_samples g
  union all
  select g.school_id, g.selfie_path, 'enrolment'::text from gone_enrolments g;
end;
$$;

comment on function public.face_purge_expired_rows(uuid) is
  'Owner only (0650): deletes face data past its school''s retention for one '
  'school, or every school when null, and returns what went. An approved '
  'registration is kept while its owner keeps matching. Called by '
  'purge_expired_face_data() and face_purge_expired_everywhere().';

revoke all on function public.face_purge_expired_rows(uuid) from public;
revoke all on function public.face_purge_expired_rows(uuid) from anon;
revoke all on function public.face_purge_expired_rows(uuid) from authenticated;
revoke all on function public.face_purge_expired_rows(uuid) from service_role;

/* ── 2. The button ────────────────────────────────────────────────────────── */

-- Same name, permission and return shape as 0174's; the body is now the one
-- above, for the caller's school.
create or replace function public.purge_expired_face_data()
returns table (selfie_path text)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_school uuid := public.current_school_id();
begin
  if v_school is null then
    raise exception 'No school in context' using errcode = '42501';
  end if;
  if not public.can_do('attendance', 'edit') then
    raise exception 'You do not have permission to purge face data' using errcode = '42501';
  end if;

  return query
  select p.purged_path
    from public.face_purge_expired_rows(v_school) p
   where p.purged_path is not null;
end;
$$;

revoke all on function public.purge_expired_face_data() from public, anon;
grant execute on function public.purge_expired_face_data() to authenticated;

/* ── 3. The night ─────────────────────────────────────────────────────────── */

create or replace function public.face_purge_expired_everywhere()
returns jsonb
language sql
volatile
security definer
set search_path = ''
as $$
  with gone as (
    select * from public.face_purge_expired_rows(null)
  )
  select jsonb_build_object(
    'verifications', count(*) filter (where purged_kind = 'verification'),
    'samples',       count(*) filter (where purged_kind = 'sample'),
    'enrolments',    count(*) filter (where purged_kind = 'enrolment'),
    'photos',        count(purged_path),
    'schools',       count(distinct purged_school)
  )
  from gone;
$$;

comment on function public.face_purge_expired_everywhere() is
  'Service role and pg_cron only (0650): face_purge_expired_rows for every '
  'school, nightly at 21:41 UTC as purge-face-data. Returns counts; 0649''s '
  'sweep deletes the photos at 22:11 UTC.';

revoke all on function public.face_purge_expired_everywhere() from public;
revoke all on function public.face_purge_expired_everywhere() from anon;
revoke all on function public.face_purge_expired_everywhere() from authenticated;
grant execute on function public.face_purge_expired_everywhere() to service_role;

-- 21:41 UTC, half an hour before 0649's photo sweep. Its own minute, clear of
-- the hourly :17 and :23 sweeps. Re-running this file replaces the job by
-- name rather than adding a second one.
do $$
begin
  if to_regprocedure('cron.schedule(text,text,text)') is not null then
    perform cron.schedule(
      'purge-face-data',
      '41 21 * * *',
      $job$select public.face_purge_expired_everywhere()$job$);
  end if;
end $$;

notify pgrst, 'reload schema';

commit;

/*
  ── Does it hold? ──────────────────────────────────────────────────────────
*/
do $$
begin
  if to_regprocedure('public.face_purge_expired_rows(uuid)') is null
     or to_regprocedure('public.face_purge_expired_everywhere()') is null
     or to_regprocedure('public.purge_expired_face_data()') is null then
    raise exception '0650: a purge function is missing';
  end if;

  if has_function_privilege('anon', 'public.face_purge_expired_rows(uuid)', 'execute')
     or has_function_privilege('authenticated', 'public.face_purge_expired_rows(uuid)', 'execute')
     or has_function_privilege('anon', 'public.face_purge_expired_everywhere()', 'execute')
     or has_function_privilege('authenticated', 'public.face_purge_expired_everywhere()', 'execute') then
    raise exception '0650: a client can purge every school''s face data';
  end if;
  if not has_function_privilege('authenticated', 'public.purge_expired_face_data()', 'execute') then
    raise exception '0650: the purge button can no longer run';
  end if;

  if pg_get_functiondef('public.purge_expired_face_data()'::regprocedure)
       not like '%face_purge_expired_rows%' then
    raise exception '0650: the purge button still has its own rules';
  end if;

  -- Nested, not one condition: PL/pgSQL plans an IF's whole expression, and
  -- `cron.job` does not exist where pg_cron is not installed.
  if to_regclass('cron.job') is not null then
    if not exists (select 1 from cron.job
                    where jobname = 'purge-face-data' and active
                      and schedule = '41 21 * * *') then
      raise exception '0650: the nightly face purge is not scheduled';
    end if;
  end if;
end $$;
