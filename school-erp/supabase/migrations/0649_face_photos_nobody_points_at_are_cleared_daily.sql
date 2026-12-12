-- =============================================================================
-- 0649 — the face photos nobody points at are cleared away, every night
--
-- ── What is left behind ─────────────────────────────────────────────────────
-- Every face photo is uploaded to the private `face-captures` bucket BEFORE
-- the row that names it is written: the phone uploads beside the check so the
-- two run side by side (0646), the browser does the same, and the door kiosk
-- uploads and then attaches. So a photo can outlive the reason it was taken:
--
--   * a registration or a check the server refused — the photo went up, the
--     row never came (the browser tries to delete it, but 0646 lets a person
--     ADD to their folder, not delete from it, so the attempt is refused);
--   * a look or an automatic sample that rotated out — the row is deleted,
--     the file stays (a REPLACED registration keeps its rows, marked
--     'replaced', so its photos are still named and are not touched here);
--   * a kiosk photo uploaded but never attached to its punch — the route
--     deletes it when the attach fails, unless that delete fails too or the
--     function is stopped between the two;
--   * the office's retention purge, when its storage delete fails after the
--     rows are already gone (features/face/actions.ts says so and moves on).
--
-- Each one is a photograph of somebody's face that no screen can show, no
-- purge can reach and nobody knows is there. Not a lot of space; the wrong
-- thing to keep.
--
-- ── What this does ──────────────────────────────────────────────────────────
-- `face_unreferenced_photos(p_limit)` lists the objects in `face-captures`
-- that NO row in face_enrolments, face_enrolment_samples or face_verifications
-- names, oldest first. pg_cron calls the signed route
-- `/api/attendance/face-photo-sweep` once a night through 0479's signer, and
-- the route deletes what this lists through the Storage API. It has to be the
-- API: Supabase refuses a direct DELETE on storage.objects, and deleting the
-- row would leave the file in the store anyway.
--
-- ── The day of grace ────────────────────────────────────────────────────────
-- Only objects more than a day old are listed. An upload lands seconds before
-- its row, and a photo caught in that gap must not be taken from under a punch
-- being recorded. No client holds a photo back for later — the app has no
-- offline queue (lib/face/face_attendance.dart) — so a day is far more than
-- the gap, and a refused photo is gone the night after.
--
-- ── Who can call it ─────────────────────────────────────────────────────────
-- The service role only. It reads every school's folder, which is exactly what
-- no person may do (0648 holds each person to their school's folder). The
-- route that calls it signs with the alerts sweep's secret, as 0647's does, so
-- nothing new has to go into the vault or onto the deployment.
--
-- Production had no face photos at all when this was written (2026-12-08), so
-- the first night starts from an empty bucket.
-- =============================================================================

begin;

set local lock_timeout = '5s';

/* ── 1. Lookups by path ──────────────────────────────────────────────────── */

-- The sweep asks, for each object, "does any row name this?" three times.
-- Without these that is three scans per object; verifications grow by two
-- rows a working day for every member of staff who punches with a face.
-- Partial: most samples and many checks carry no photo.
create index if not exists face_enrolments_selfie_path_idx
  on public.face_enrolments (selfie_path) where selfie_path is not null;
create index if not exists face_enrolment_samples_selfie_path_idx
  on public.face_enrolment_samples (selfie_path) where selfie_path is not null;
create index if not exists face_verifications_selfie_path_idx
  on public.face_verifications (selfie_path) where selfie_path is not null;

/* ── 2. The list ─────────────────────────────────────────────────────────── */

create or replace function public.face_unreferenced_photos(p_limit integer default 500)
returns setof text
language sql
stable
security definer
set search_path = ''
as $$
  select o.name
    from storage.objects o
   where o.bucket_id = 'face-captures'
     -- The day of grace (see the header). A null time is never old enough.
     and o.created_at < now() - interval '1 day'
     and not exists (select 1 from public.face_enrolments e
                      where e.selfie_path = o.name)
     and not exists (select 1 from public.face_enrolment_samples s
                      where s.selfie_path = o.name)
     and not exists (select 1 from public.face_verifications v
                      where v.selfie_path = o.name)
   order by o.created_at, o.name
   -- The Storage API deletes at most 1,000 paths in one call.
   limit greatest(1, least(coalesce(p_limit, 500), 1000));
$$;

comment on function public.face_unreferenced_photos(integer) is
  'Service role only (0649): face-captures objects more than a day old that no '
  'face_enrolments, face_enrolment_samples or face_verifications row names, '
  'oldest first. Read by /api/attendance/face-photo-sweep, which deletes them '
  'through the Storage API.';

-- Supabase's default privileges hand every new function in `public` to the
-- API roles; this one reads every school's photos.
revoke all on function public.face_unreferenced_photos(integer) from public;
revoke all on function public.face_unreferenced_photos(integer) from anon;
revoke all on function public.face_unreferenced_photos(integer) from authenticated;
grant execute on function public.face_unreferenced_photos(integer) to service_role;

/* ── 3. The clock ────────────────────────────────────────────────────────── */

-- Once a night, 22:11 UTC — 03:41 in India, when nobody is punching. Its own
-- minute, clear of the hourly :17 sweeps and 0647's :23. Re-running this file
-- replaces the job by name rather than adding a second one.
do $$
begin
  if to_regprocedure('cron.schedule(text,text,text)') is not null
     and to_regprocedure('public.dispatch_sweep_now(text,text)') is not null then
    perform cron.schedule(
      'sweep-face-photos',
      '11 22 * * *',
      $job$select public.dispatch_sweep_now('/api/attendance/face-photo-sweep', 'ALERTS_DISPATCH_SECRET')$job$);
  end if;
end $$;

notify pgrst, 'reload schema';

commit;

/*
  ── Does it hold? ──────────────────────────────────────────────────────────
*/
do $$
begin
  if to_regprocedure('public.face_unreferenced_photos(integer)') is null then
    raise exception '0649: face_unreferenced_photos is missing';
  end if;

  if has_function_privilege('anon', 'public.face_unreferenced_photos(integer)', 'execute')
     or has_function_privilege('authenticated', 'public.face_unreferenced_photos(integer)', 'execute') then
    raise exception '0649: a client can list every school''s face photos';
  end if;
  if not has_function_privilege('service_role', 'public.face_unreferenced_photos(integer)', 'execute') then
    raise exception '0649: the sweep route cannot list the photos';
  end if;

  if to_regclass('public.face_enrolments_selfie_path_idx') is null
     or to_regclass('public.face_enrolment_samples_selfie_path_idx') is null
     or to_regclass('public.face_verifications_selfie_path_idx') is null then
    raise exception '0649: a selfie_path index is missing';
  end if;

  -- Nested, not one condition: PL/pgSQL plans an IF's whole expression, and
  -- `cron.job` does not exist where pg_cron is not installed.
  if to_regclass('cron.job') is not null
     and to_regprocedure('public.dispatch_sweep_now(text,text)') is not null then
    if not exists (select 1 from cron.job where jobname = 'sweep-face-photos' and active) then
      raise exception '0649: the face photo sweep is not scheduled';
    end if;
  end if;
end $$;
